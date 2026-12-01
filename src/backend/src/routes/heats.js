import { Router } from 'express';
import prisma from '../lib/db.js';
import { readFields } from '../lib/fieldRules.js';
import { can } from '../lib/roleStore.js';

const router = Router();

const STATUSES = ['ACTIVE', 'CONSUMED', 'ARCHIVED'];
// What a person may set on a heat. Who created it comes from the sign-in, never the request.
const FIELDS = {
  heatNumber: { type: 'string', required: true, maxLength: 60 },
  millId: { type: 'id', required: true },
  gradeId: { type: 'id', required: true },
  castDate: { type: 'date', required: true },
  meltType: { type: 'enum', values: ['BOF', 'EAF', 'AOD'] },
  castType: { type: 'enum', values: ['CONTINUOUS', 'INGOT'] },
  chemistry: { type: 'json' },
  mechanicalProps: { type: 'json' },
  totalWeightLb: { type: 'number', min: 0, max: 100000000 },
  status: { type: 'enum', values: STATUSES },
};
const partyName = { select: { id: true, code: true, name: true } };
const gradeName = { select: { id: true, code: true, name: true, family: true } };

/** Looks up the mill and grade a heat names. Returns a message when one does not exist. */
async function referenceError(data) {
  if (data.millId && !(await prisma.organization.findUnique({ where: { id: data.millId }, select: { id: true } }))) return 'That mill does not exist';
  if (data.gradeId && !(await prisma.grade.findUnique({ where: { id: data.gradeId }, select: { id: true } }))) return 'That grade does not exist';
  return null;
}

// GET /api/heats?search=&status=&gradeId=&millId=&limit=&offset=
router.get('/', async (req, res) => {
  try {
    const { gradeId, millId, status } = req.query;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80) : '';
    if (status && !STATUSES.includes(status)) return res.status(400).json({ error: `status must be one of ${STATUSES.join(', ')}` });
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const where = {
      ...(typeof gradeId === 'string' && gradeId && { gradeId }),
      ...(typeof millId === 'string' && millId && { millId }),
      ...(status && { status }),
      ...(search && { OR: [
        { heatNumber: { contains: search, mode: 'insensitive' } },
        { grade: { code: { contains: search, mode: 'insensitive' } } },
        { mill: { name: { contains: search, mode: 'insensitive' } } },
      ] }),
    };
    const [heats, total] = await Promise.all([
      prisma.heat.findMany({
        where, include: { grade: gradeName, mill: partyName, _count: { select: { coils: true, testResults: true } } },
        orderBy: [{ castDate: 'desc' }, { heatNumber: 'asc' }], take: limit, skip: offset,
      }),
      prisma.heat.count({ where }),
    ]);
    res.set('X-Total-Count', String(total));
    res.json(heats.map(({ _count, ...h }) => ({ ...h, unitCount: _count.coils, testCount: _count.testResults, hasMtr: Boolean(h.mtrDocumentId) })));
  } catch (error) {
    console.error('Heats: list failed:', error);
    res.status(500).json({ error: 'Failed to fetch heats' });
  }
});

// GET /api/heats/mills: the mills a heat can be recorded against.
router.get('/mills', async (_req, res) => {
  try {
    res.json(await prisma.organization.findMany({ where: { type: 'MILL' }, select: { id: true, code: true, name: true }, orderBy: { name: 'asc' }, take: 500 }));
  } catch (error) {
    console.error('Heats: mills failed:', error);
    res.status(500).json({ error: 'Failed to fetch mills' });
  }
});

// GET /api/heats/provenance/:identifier: the provenance of one stock item or one heat, from the records:
// the heat and its mill, the mill and lab tests, every movement of the stock and the trace events written
// against it. The identifier is a stock item number (coil, bar, sheet) or a heat number.
router.get('/provenance/:identifier', async (req, res) => {
  try {
    const key = String(req.params.identifier || '').trim().slice(0, 80);
    if (!key) return res.status(400).json({ error: 'Enter a stock item number or a heat number' });
    const located = { select: { id: true, code: true, name: true, city: true, state: true } };
    let coil = await prisma.coil.findFirst({
      where: { coilNumber: { equals: key, mode: 'insensitive' } },
      include: { grade: gradeName, location: located, owner: partyName, product: { select: { id: true, sku: true, name: true } }, parentCoil: { select: { id: true, coilNumber: true } } },
    });
    const heatId = coil?.heatId || (await prisma.heat.findFirst({ where: { heatNumber: { equals: key, mode: 'insensitive' } }, select: { id: true } }))?.id;
    if (!coil && !heatId) return res.status(404).json({ error: `No stock item or heat numbered ${key}` });
    const heat = heatId ? await prisma.heat.findUnique({
      where: { id: heatId },
      include: { grade: gradeName, mill: partyName, mtrDocument: { select: { id: true, fileName: true, createdAt: true } }, testResults: { orderBy: { testDate: 'asc' } }, coils: { select: { id: true, coilNumber: true }, orderBy: { coilNumber: 'asc' }, take: 500 } },
    }) : null;
    // A heat alone stands for all of its stock; a stock item stands for itself and the pieces cut from it.
    const coilIds = coil ? [coil.id, ...(await prisma.coil.findMany({ where: { parentCoilId: coil.id }, select: { id: true } })).map((c) => c.id)] : (heat?.coils || []).map((c) => c.id);
    const [movements, traceEvents] = await Promise.all([
      coilIds.length ? prisma.materialMovement.findMany({
        where: { coilId: { in: coilIds } }, orderBy: { createdAt: 'asc' }, take: 500,
        select: {
          id: true, coilId: true, movementType: true, qtyMoved: true, unit: true, reasonCode: true, notes: true, createdAt: true,
          fromLocation: located, toLocation: located, createdBy: { select: { firstName: true, lastName: true } },
          workOrder: { select: { id: true, woNumber: true } },
          shipment: { select: { id: true, shipmentNumber: true, carrierName: true, order: { select: { orderNumber: true, buyer: partyName } } } },
          order: { select: { orderNumber: true, buyer: partyName } },
        },
      }) : [],
      coilIds.length || heat ? prisma.traceEvent.findMany({
        where: { OR: [...(coilIds.length ? [{ resourceType: 'Coil', resourceId: { in: coilIds } }] : []), ...(heat ? [{ resourceType: 'Heat', resourceId: heat.id }] : [])] },
        orderBy: { occurredAt: 'asc' }, take: 500,
      }) : [],
    ]);
    const where = (l) => (l ? [l.name || l.code, [l.city, l.state].filter(Boolean).join(', ')].filter(Boolean).join(', ') : null);
    const person = (u) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ') : null);
    const numberOf = new Map((heat?.coils || []).map((c) => [c.id, c.coilNumber]));
    if (coil) numberOf.set(coil.id, coil.coilNumber);
    const MOVE = { RECEIVE: ['RECEIVED', 'Received'], SHIP: ['SHIPPED', 'Shipped'], TRANSFER: ['TRANSFERRED', 'Transferred'], ADJUST: ['ADJUSTED', 'Quantity adjusted'], PROCESS: ['PROCESSED', 'Processed'], CONSUME: ['PROCESSED', 'Consumed in processing'], SCRAP: ['SCRAPPED', 'Scrapped'], COUNT: ['COUNTED', 'Counted'] };
    const journey = [];
    if (heat) journey.push({ id: `heat-${heat.id}`, type: 'CREATED', title: `Heat ${heat.heatNumber} cast`, location: heat.mill?.name || null, actor: heat.mill?.name || null, timestamp: heat.castDate, description: [heat.grade?.code, heat.meltType, heat.castType].filter(Boolean).join(' · ') || undefined });
    for (const t of heat?.testResults || []) journey.push({ id: `test-${t.id}`, type: 'TESTED', title: `${t.testType.charAt(0)}${t.testType.slice(1).toLowerCase()} test: ${t.passFail}`, timestamp: t.testDate, description: [t.certNumber && `Certificate ${t.certNumber}`, t.notes].filter(Boolean).join(' · ') || undefined });
    for (const m of movements) {
      const [type, verb] = MOVE[m.movementType] || ['MOVED', m.movementType];
      const buyer = m.shipment?.order?.buyer || m.order?.buyer;
      journey.push({
        id: `move-${m.id}`, type, title: `${verb}${numberOf.get(m.coilId) && coilIds.length > 1 ? ` (${numberOf.get(m.coilId)})` : ''}`,
        location: where(m.toLocation) || where(m.fromLocation), actor: person(m.createdBy), timestamp: m.createdAt,
        description: [`${Number(m.qtyMoved).toLocaleString('en-US')} ${m.unit}`, m.workOrder && `Work order ${m.workOrder.woNumber}`, m.shipment && `Shipment ${m.shipment.shipmentNumber}`, buyer && `for ${buyer.name}`, m.reasonCode, m.notes].filter(Boolean).join(' · '),
      });
    }
    for (const e of traceEvents) journey.push({ id: `event-${e.id}`, type: e.eventType, title: e.eventType.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()), actor: e.actorName || null, timestamp: e.occurredAt, description: [e.previousState && e.newState && `${e.previousState} to ${e.newState}`].filter(Boolean).join(' ') || undefined });
    journey.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

    const certificates = [
      ...(heat?.mtrDocument ? [{ id: `mtr-${heat.mtrDocument.id}`, name: 'Mill test report', type: 'MTR', issuer: heat.mill?.name || null, date: heat.mtrDocument.createdAt, documentId: heat.mtrDocument.id, verified: true }] : []),
      ...(heat?.testResults || []).map((t) => ({ id: t.id, name: `${t.testType.charAt(0)}${t.testType.slice(1).toLowerCase()} test${t.certNumber ? ` ${t.certNumber}` : ''}`, type: t.testType, issuer: heat.mill?.name || null, date: t.testDate, result: t.passFail, verified: t.passFail === 'PASS' })),
    ];
    const lastShip = [...movements].reverse().find((m) => m.movementType === 'SHIP');
    const firstReceipt = movements.find((m) => m.movementType === 'RECEIVE');
    const unit = coil ? {
      id: coil.id, unitNumber: coil.coilNumber, unitTag: coil.coilNumber, heatNumber: heat?.heatNumber || null,
      grade: coil.grade?.code || heat?.grade?.code || null, form: coil.form,
      dimensions: [coil.thicknessIn && `${Number(coil.thicknessIn)}" thick`, coil.widthIn && `${Number(coil.widthIn)}" wide`, coil.lengthIn && `${Number(coil.lengthIn)}" long`].filter(Boolean).join(' x ') || null,
      weight: Number(coil.netWeightLb), status: coil.status, qualityStatus: coil.qcStatus,
      ownerName: coil.owner?.name || null, currentOwner: coil.owner?.name || null, location: where(coil.location), parentUnit: coil.parentCoil?.coilNumber || null,
    } : {
      id: heat.id, unitNumber: heat.heatNumber, unitTag: heat.heatNumber, heatNumber: heat.heatNumber, grade: heat.grade?.code || null, form: 'HEAT',
      weight: heat.totalWeightLb != null ? Number(heat.totalWeightLb) : null, status: heat.status, stockItems: heat.coils.length,
    };
    res.json({
      kind: coil ? 'STOCK_ITEM' : 'HEAT',
      unit,
      heat: heat ? { id: heat.id, heatNumber: heat.heatNumber, castDate: heat.castDate, mill: heat.mill, grade: heat.grade, chemistry: heat.chemistry, mechanicalProps: heat.mechanicalProps, stockItems: heat.coils.length } : null,
      certificates,
      journey,
      summary: {
        origin: heat?.mill?.name || null,
        receivedAt: firstReceipt ? where(firstReceipt.toLocation) : null,
        currentLocation: coil ? where(coil.location) : null,
        deliveredTo: (lastShip?.shipment?.order?.buyer || lastShip?.order?.buyer)?.name || null,
      },
    });
  } catch (error) {
    console.error('Heats: provenance failed:', error);
    res.status(500).json({ error: 'Failed to look up provenance' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const heat = await prisma.heat.findUnique({
      where: { id: req.params.id },
      include: {
        grade: true, mill: partyName, testResults: { orderBy: { testDate: 'desc' } },
        coils: {
          select: { id: true, coilNumber: true, form: true, status: true, qcStatus: true, netWeightLb: true, thicknessIn: true, widthIn: true, lengthIn: true, parentCoilId: true, createdAt: true, location: { select: { id: true, code: true, name: true } } },
          orderBy: { coilNumber: 'asc' },
        },
      },
    });
    if (!heat) return res.status(404).json({ error: 'Heat not found' });
    res.json(heat);
  } catch (error) {
    console.error('Heats: read failed:', error);
    res.status(500).json({ error: 'Failed to fetch heat' });
  }
});

router.post('/', async (req, res) => {
  try {
    const { data, error } = readFields(req.body, FIELDS, { creating: true });
    if (error) return res.status(400).json({ error });
    const missing = await referenceError(data);
    if (missing) return res.status(400).json({ error: missing });
    if (await prisma.heat.findUnique({ where: { heatNumber: data.heatNumber }, select: { id: true } })) return res.status(409).json({ error: `Heat ${data.heatNumber} already exists` });
    const heat = await prisma.heat.create({ data: { ...data, createdById: req.user.id }, include: { grade: gradeName, mill: partyName } });
    res.status(201).json(heat);
  } catch (error) {
    if (error?.code === 'P2002') return res.status(409).json({ error: 'A heat with that number already exists' });
    console.error('Heats: create failed:', error);
    res.status(500).json({ error: 'Failed to create heat' });
  }
});

// The heat number is the traceability key printed on mill certificates: it is not changed once stock hangs off it.
router.put('/:id', async (req, res) => {
  try {
    const before = await prisma.heat.findUnique({ where: { id: req.params.id }, include: { _count: { select: { coils: true } } } });
    if (!before) return res.status(404).json({ error: 'Heat not found' });
    const { data, error } = readFields(req.body, FIELDS);
    if (error) return res.status(400).json({ error });
    if (!Object.keys(data).length) return res.status(400).json({ error: 'Nothing to change' });
    if (data.heatNumber && data.heatNumber !== before.heatNumber) {
      if (before._count.coils) return res.status(409).json({ error: 'This heat has stock on it, so its number cannot be changed.' });
      if (await prisma.heat.findUnique({ where: { heatNumber: data.heatNumber }, select: { id: true } })) return res.status(409).json({ error: `Heat ${data.heatNumber} already exists` });
    }
    const missing = await referenceError(data);
    if (missing) return res.status(400).json({ error: missing });
    const heat = await prisma.heat.update({ where: { id: before.id }, data, include: { grade: gradeName, mill: partyName } });
    res.json(heat);
  } catch (error) {
    if (error?.code === 'P2002') return res.status(409).json({ error: 'A heat with that number already exists' });
    console.error('Heats: update failed:', error);
    res.status(500).json({ error: 'Failed to update heat' });
  }
});

router.get('/:heatNumber/trace', async (req, res) => {
  try {
    const heat = await prisma.heat.findUnique({
      where: { heatNumber: req.params.heatNumber },
      include: {
        grade: true,
        mill: partyName,
        coils: {
          include: {
            childCoils: { select: { id: true, coilNumber: true, status: true, form: true, netWeightLb: true } },
            location: { select: { id: true, code: true, name: true } },
          },
        },
        testResults: true,
      },
    });
    if (!heat) return res.status(404).json({ error: 'Heat not found' });
    // What stock cost us goes only to the roles that buy or manage money.
    if (!can(req, 'inventory:viewCost')) heat.coils = heat.coils.map(({ unitCost, landedCost, ...coil }) => coil);
    // Forward trace: where the heat went. Every pound that ships is taken from a named stock
    // item (a dispatch is refused otherwise), and a piece cut on a work order carries the heat
    // of its source, so the shipping movements of this heat's items are the full answer.
    const shipped = heat.coils.length ? await prisma.materialMovement.findMany({
      where: { movementType: 'SHIP', shipmentId: { not: null }, coilId: { in: heat.coils.map((c) => c.id) } },
      orderBy: { createdAt: 'asc' },
      select: {
        coilId: true, qtyMoved: true, unit: true, createdAt: true,
        shipment: { select: { id: true, shipmentNumber: true, status: true, shippedAt: true, deliveredAt: true, order: { select: { id: true, orderNumber: true, buyer: { select: { id: true, code: true, name: true } } } } } },
      },
    }) : [];
    const numberOf = new Map(heat.coils.map((c) => [c.id, c.coilNumber]));
    heat.shipments = shipped.map((m) => ({
      shipmentId: m.shipment.id, shipmentNumber: m.shipment.shipmentNumber, status: m.shipment.status, shippedAt: m.shipment.shippedAt, deliveredAt: m.shipment.deliveredAt,
      orderId: m.shipment.order?.id || null, orderNumber: m.shipment.order?.orderNumber || null,
      customerId: m.shipment.order?.buyer?.id || null, customerCode: m.shipment.order?.buyer?.code || null, customerName: m.shipment.order?.buyer?.name || null,
      coilId: m.coilId, coilNumber: numberOf.get(m.coilId) || null, quantity: Number(m.qtyMoved), unit: m.unit,
    }));
    heat.customers = [...new Map(heat.shipments.filter((x) => x.customerId).map((x) => [x.customerId, { id: x.customerId, code: x.customerCode, name: x.customerName }])).values()];
    res.json(heat);
  } catch (error) {
    console.error('Heats: trace failed:', error);
    res.status(500).json({ error: 'Failed to trace heat' });
  }
});

export default router;
