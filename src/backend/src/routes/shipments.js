/**
 * Shipments API.
 *
 *   GET    /api/shipments?status=
 *   GET    /api/shipments/:id
 *   POST   /api/shipments                     { orderId, fromLocationId, items: [{ orderLineId, qtyShipped, weightLb }] }
 *   PUT    /api/shipments/:id                 edit carrier / truck / dates while it has not left
 *   GET    /api/shipments/:id/items
 *   POST   /api/shipments/:id/items           add a line while it has not left
 *   DELETE /api/shipments/:id/items/:itemId
 *   PUT    /api/shipments/:id/dispatch        leaves the dock: order lines, order status and stock are updated
 *   PUT    /api/shipments/:id/deliver         proof of delivery: who received it, or why there is no name
 *   PUT    /api/shipments/:id/lost            { kind: LOST|DESTROYED|REFUSED, reason } — a manager ends a shipment with a problem and credits its invoice
 *   PATCH  /api/shipments/:id/status          { status } — same rules as above. EXCEPTION needs a reason.
 *   GET    /api/shipments/:id/documents       what the pick list, packing list and bill of lading print
 *
 * Branches (Phase 8, N-001 and N-002): a shipment is changed only by the branch it leaves from.
 * That branch may ship an order sold by another branch when the stock reserved for it, or the job
 * that made it, stands at its dock. Stock standing at another branch cannot leave on this shipment.
 */
import { Router } from 'express';
import { atLeastQty } from '../lib/reservationRules.js';
import prisma from '../lib/db.js';
import { createNumbered, padded, retryOverlap } from '../lib/numbering.js';
import {
  SHIPPABLE_ORDER_STATUSES, shipmentMoveError, positiveQty, lineStatusFor, orderStatusFromLines, jobsBlockingShipment,
} from '../lib/workflowRules.js';

import { invoiceShipment, creditInvoice, BillingError } from '../services/billing.js';
import { MONEY_MANAGERS } from '../lib/roleAccess.js';
import { can } from '../lib/roleStore.js';
import { moveJobsWhere } from '../lib/jobHistory.js';
import { recordBusinessEvent, kick } from '../services/webhookService.js';
import { acrossBranches, currentScope } from '../lib/branchScope.js';
import { shipmentDocuments } from '../lib/shippingDocuments.js';
import { recordMovement } from '../services/ledger.js';
import { jobsNotAtDock, locationNames, OPEN_JOB_TRANSFER } from '../lib/jobRouting.js';
const router = Router();

const EDIT_FIELDS = ['carrierId', 'carrierName', 'truckNumber', 'driverName', 'driverPhone', 'scheduledDate', 'totalWeightLb', 'bolNumber', 'notes'];
const OPEN = ['PENDING', 'LOADING'];
const num = (d) => Number(d || 0);
/** The branches this person is held to; null when they work across every branch. */
const myBranches = () => currentScope()?.branches ?? null;

class Refuse extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const refuse = (status, message) => { throw new Refuse(status, message); };
const handle = (label, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error instanceof Refuse || error instanceof BillingError) return res.status(error.status).json({ error: error.message });
    if (error?.busy) return res.status(409).json({ error: error.message, code: 'BUSY' });
    if (error?.code === 'P2003' || error?.name === 'PrismaClientValidationError') return res.status(400).json({ error: 'Shipment has a field that is not valid' });
    console.error(`Shipments: ${label} failed:`, error);
    res.status(500).json({ error: `Failed to ${label}` });
  }
};

function pickEdits(body) {
  const data = {};
  for (const f of EDIT_FIELDS) {
    if (body[f] === undefined) continue;
    if (f === 'scheduledDate' && body[f] !== null) {
      const d = new Date(body[f]);
      if (Number.isNaN(d.getTime())) refuse(400, 'scheduledDate is not a valid date');
      data[f] = d;
    } else if (f === 'totalWeightLb' && body[f] !== null) {
      const n = Number(body[f]);
      if (!Number.isFinite(n) || n < 0) refuse(400, 'totalWeightLb must be zero or more');
      data[f] = n;
    } else data[f] = body[f];
  }
  return data;
}

/** Only the branch a shipment leaves from changes it. The selling branch can read it. */
function ownDock(shipment) {
  const branches = myBranches();
  if (branches && !branches.includes(shipment.fromLocationId)) refuse(403, 'This shipment leaves from another location. Only that location can change it.');
}

/**
 * The order someone is about to ship. Their own branch's order is found as usual. An order sold by
 * another branch is found only when stock reserved for it, or a job for it, stands at a dock of
 * theirs (the one named, when one is named). Anything else stays "not found" (N-002).
 */
async function orderToShip(where, select, fromLocationId) {
  const own = await prisma.order.findFirst({ where, select });
  const branches = myBranches();
  if (own || !branches) return own;
  const docks = fromLocationId ? branches.filter((id) => id === fromLocationId) : branches;
  if (!docks.length) return null;
  return acrossBranches(async () => {
    const order = await prisma.order.findFirst({ where, select: { ...select, id: true } });
    if (!order) return null;
    const [stock, jobs] = await Promise.all([
      prisma.orderLineAllocation.count({ where: { orderLine: { orderId: order.id }, coil: { locationId: { in: docks } } } }),
      // A job is at a dock when its plan says it is there now (it moves with its transfers), or its machine is there.
      prisma.job.count({ where: { orderId: order.id, OR: [{ dispatchJob: { locationId: { in: docks } } }, { workCenter: { locationId: { in: docks } } }] } }),
    ]);
    return stock || jobs ? order : null;
  });
}

/**
 * Checks requested items against what is still open on the order: ordered,
 * minus already shipped, minus what other shipments still on the dock hold.
 */
async function checkItems(db, orderId, rawItems, ignoreShipmentId) {
  if (!Array.isArray(rawItems)) refuse(400, 'items must be a list');
  const lines = await db.orderLine.findMany({
    where: { orderId },
    include: { shipmentItems: { where: { shipment: { status: { in: OPEN }, ...(ignoreShipmentId && { id: { not: ignoreShipmentId } }) } } } },
  });
  const byId = new Map(lines.map((l) => [l.id, l]));
  const wanted = new Map();
  const items = rawItems.map((raw, i) => {
    const line = byId.get(raw?.orderLineId);
    if (!line) refuse(400, `Item ${i + 1}: that line is not on this order`);
    if (line.lineStatus === 'CANCELLED') refuse(409, `Item ${i + 1}: line ${line.lineNumber} is cancelled`);
    const qty = positiveQty(raw.qtyShipped);
    if (qty === null) refuse(400, `Item ${i + 1}: qtyShipped must be more than zero`);
    let weightLb;
    if (raw.weightLb != null) {
      weightLb = Number(raw.weightLb);
      if (!Number.isFinite(weightLb) || weightLb < 0) refuse(400, `Item ${i + 1}: weightLb must be zero or more`);
    }
    wanted.set(line.id, (wanted.get(line.id) || 0) + qty);
    return { orderLineId: line.id, qtyShipped: qty, ...(weightLb !== undefined && { weightLb }) };
  });
  for (const [lineId, qty] of wanted) {
    const line = byId.get(lineId);
    const onDock = line.shipmentItems.reduce((s, it) => s + num(it.qtyShipped), 0);
    const open = num(line.qtyOrdered) - num(line.qtyShipped) - onDock;
    if (qty > open + 1e-9) {
      refuse(409, `Line ${line.lineNumber}: only ${Math.max(open, 0)} is left to ship (ordered ${num(line.qtyOrdered)}, shipped ${num(line.qtyShipped)}, on other open shipments ${onDock})`);
    }
  }
  return items;
}

const SHIPMENT_STATUSES = ['PENDING', 'LOADING', 'IN_TRANSIT', 'DELIVERED', 'EXCEPTION', 'CANCELLED', 'LOST'];
const LIST_MAX = 200;
// The freight boards: far above any real count of open shipments; the screen says so if it is ever reached.
const BOARD_MAX = 5000;
const BOARD_DELIVERED_DAYS = 8; // the board keeps 7 days by the viewer's clock; one more covers any time zone
// The customer as the shipping desk needs it: who and where, not credit terms or pricing.
const BUYER = { select: { id: true, code: true, name: true, city: true, state: true } };

/** Who did what to a shipment, for the audit log. */
function recordShipmentEvent(db, { shipment, from, to, userId, note }) {
  return db.auditLog.create({
    data: {
      category: 'WORKFLOW', eventType: 'SHIPMENT_STATUS_CHANGED', severity: 'INFO', action: from ? 'UPDATE' : 'CREATE',
      userId: userId || null, resourceType: 'Shipment', resourceId: shipment.id,
      details: { shipmentNumber: shipment.shipmentNumber || null, from: from || null, to, note: note || null },
    },
  });
}

router.get('/', handle('fetch shipments', async (req, res) => {
  const { status } = req.query;
  if (status !== undefined && !SHIPMENT_STATUSES.includes(status)) refuse(400, `status must be one of: ${SHIPMENT_STATUSES.join(', ')}`);
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 60) : '';
  // scope=board: everything the freight boards need and nothing older, so no open shipment is left off for
  // being outside "the newest 200": every shipment not yet delivered or cancelled, the last week's deliveries,
  // and any delivery still missing its proof.
  const board = req.query.scope === 'board';
  if (req.query.scope !== undefined && !board) refuse(400, 'scope must be: board');
  const limit = board ? BOARD_MAX : Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), LIST_MAX);
  const like = { contains: search, mode: 'insensitive' };
  const where = {
    ...(status && { status }),
    AND: [
      ...(search ? [{ OR: [{ shipmentNumber: like }, { bolNumber: like }, { carrierName: like }, { order: { orderNumber: like } }, { order: { buyer: { name: like } } }] }] : []),
      ...(board ? [{ OR: [
        { status: { in: ['PENDING', 'LOADING', 'IN_TRANSIT', 'EXCEPTION', 'LOST'] } },
        { status: 'DELIVERED', deliveredAt: { gte: new Date(Date.now() - BOARD_DELIVERED_DAYS * 86400000) } },
        { status: 'DELIVERED', podCaptured: false, noPodReason: null },
      ] }] : []),
    ],
  };
  const [shipments, total] = await Promise.all([
    prisma.shipment.findMany({
      where,
      include: { order: { select: { id: true, orderNumber: true, status: true, buyer: BUYER } }, fromLocation: { select: { id: true, code: true, name: true } }, ...(board ? {} : { items: true }) }, // the boards show no lines
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: limit,
    }),
    prisma.shipment.count({ where }),
  ]);
  res.set('X-Total-Count', String(total));
  res.json(shipments);
}));

/**
 * Orders with finished work and nothing on the dock yet: a confirmed order with at least one job ready to ship
 * and no open shipment. The Shipment Planner lists these (it showed made-up orders before, 2026-11-22).
 * Held to the person's branches by the branch boundary, like every order list.
 */
router.get('/ready-orders', handle('list orders ready to ship', async (req, res) => {
  // An order sold at another location is listed here too when a job of it is ready at one of this person's docks: the
  // job ships from where it is (lib/jobRouting.js). Until 2026-12-10 only the selling location saw it.
  const branches = myBranches();
  const where = {
    orderType: 'SO', status: { in: SHIPPABLE_ORDER_STATUSES },
    jobs: { some: { status: 'READY_TO_SHIP' } },
    shipments: { none: { status: { in: OPEN } } },
    ...(branches && { OR: [{ locationId: { in: branches } }, { jobs: { some: { status: 'READY_TO_SHIP', dispatchJob: { locationId: { in: branches } } } } }] }),
  };
  const orders = await acrossBranches(() => prisma.order.findMany({
    where,
    select: {
      id: true, orderNumber: true, status: true, promisedDate: true, requiredDate: true, shipToCity: true, shipToState: true,
      buyer: BUYER, location: { select: { id: true, code: true, name: true } },
      jobs: { select: { jobNumber: true, status: true, dispatchJob: { select: { locationId: true } }, transfers: { where: { status: { in: OPEN_JOB_TRANSFER } }, select: { status: true, toLocationId: true }, take: 1 } } },
    },
    orderBy: [{ promisedDate: { sort: 'asc', nulls: 'last' } }, { orderNumber: 'asc' }],
    take: BOARD_MAX,
  }));
  const names = await locationNames(prisma, orders.flatMap((o) => o.jobs.map((j) => j.dispatchJob?.locationId)));
  res.json(orders.map(({ jobs, ...o }) => {
    const ready = jobs.filter((j) => j.status === 'READY_TO_SHIP');
    // Where the ready jobs are now, so the dock that ships them is plain.
    const at = [...new Set(ready.filter((j) => !j.transfers.length).map((j) => j.dispatchJob?.locationId).filter(Boolean))];
    return {
      ...o,
      jobsReady: ready.length,
      jobsStillOpen: jobs.filter((j) => !['READY_TO_SHIP', 'SHIPPED', 'COMPLETED', 'CANCELLED'].includes(j.status)).length,
      jobsInTransfer: ready.filter((j) => j.transfers.length).length,
      readyAt: at.map((id) => ({ id, name: names[id] || null })),
    };
  }));
}));

/**
 * What can still be shipped on an order: each line with what is left after
 * what has shipped and what other open shipments already hold, and anything
 * that would stop it going out. The New shipment form is built from this.
 */
router.get('/shippable', handle('look up what can ship', async (req, res) => {
  const orderNumber = typeof req.query.orderNumber === 'string' ? req.query.orderNumber.trim() : '';
  if (!orderNumber) refuse(400, 'orderNumber is required');
  const order = await orderToShip({ orderNumber: { equals: orderNumber, mode: 'insensitive' } }, {
    id: true, orderNumber: true, status: true, locationId: true, buyer: BUYER,
    lines: { orderBy: { lineNumber: 'asc' }, include: { shipmentItems: { where: { shipment: { status: { in: OPEN } } } } } },
  });
  if (!order) refuse(404, `Order ${orderNumber} is not on file`);
  // Every job on the order counts, whichever branch runs it.
  const jobs = await acrossBranches(() => prisma.job.findMany({ where: { orderId: order.id }, select: { jobNumber: true, status: true, orderLineId: true, workCenter: { select: { locationId: true } }, dispatchJob: { select: { locationId: true } } } }));
  const lines = order.lines.filter((l) => l.lineStatus !== 'CANCELLED').map((l) => {
    const onDock = l.shipmentItems.reduce((sum, it) => sum + num(it.qtyShipped), 0);
    const open = Math.max(0, num(l.qtyOrdered) - num(l.qtyShipped) - onDock);
    return {
      orderLineId: l.id, lineNumber: l.lineNumber, description: l.description, unit: l.unit,
      qtyOrdered: num(l.qtyOrdered), qtyShipped: num(l.qtyShipped), qtyOnOpenShipments: onDock, qtyOpen: open,
      waitingOn: jobsBlockingShipment(jobs, [l.id]) ? jobs.filter((j) => (!j.orderLineId || j.orderLineId === l.id) && !['READY_TO_SHIP', 'SHIPPED', 'COMPLETED', 'CANCELLED'].includes(j.status)).map((j) => j.jobNumber) : [],
    };
  });
  const canShip = SHIPPABLE_ORDER_STATUSES.includes(order.status);
  const branches = myBranches();
  const atMine = (id) => !branches || branches.includes(id);
  res.json({
    orderId: order.id, orderNumber: order.orderNumber, status: order.status, customer: order.buyer, lines,
    soldByAnotherBranch: Boolean(branches && order.locationId && !branches.includes(order.locationId)),
    suggestedLocationId: jobs.map((j) => j.dispatchJob?.locationId || j.workCenter?.locationId).find((id) => id && atMine(id)) || null,
    reason: canShip ? (lines.some((l) => l.qtyOpen > 0) ? null : 'Everything on this order has shipped or is already on a shipment.') : `Order ${order.orderNumber} is ${String(order.status).toLowerCase()}. Only confirmed orders can be shipped.`,
  });
}));

/**
 * Where each job that is ready to ship stands with shipping: the open shipment it is planned on, or none yet.
 * The Packaging Queue, Staging and the shop-floor shipping screen show this, so all of them point at the same
 * shipment the Shipping screen and the Shipment Planner work on. Held to the person's branches like every job list.
 */
router.get('/job-plans', handle('read shipment plans of jobs', async (req, res) => {
  const jobs = await prisma.job.findMany({
    where: { status: 'READY_TO_SHIP', orderId: { not: null } },
    select: { id: true, jobNumber: true, orderId: true, orderLineId: true, order: { select: { orderNumber: true } } },
    take: 1000,
  });
  const shipments = await acrossBranches(() => openShipmentsOf([...new Set(jobs.map((j) => j.orderId))]));
  res.json(jobs.map((j) => ({ jobId: j.id, orderId: j.orderId, orderNumber: j.order?.orderNumber || null, shipment: planOfJob(j, shipments) })));
}));

router.get('/:id', handle('fetch shipment', async (req, res) => {
  const shipment = await prisma.shipment.findUnique({
    where: { id: req.params.id },
    include: {
      order: { select: { id: true, orderNumber: true, status: true, poReference: true, buyer: BUYER, lines: { select: { id: true, lineNumber: true, description: true, unit: true, qtyOrdered: true, qtyShipped: true, lineStatus: true } } } },
      fromLocation: { select: { id: true, code: true, name: true, city: true, state: true } },
      items: { include: { orderLine: { select: { id: true, lineNumber: true, description: true, unit: true, qtyOrdered: true, qtyShipped: true } } } },
      stops: { orderBy: { stopNumber: 'asc' } },
    },
  });
  if (!shipment) refuse(404, 'Shipment not found');
  const [invoices, rows] = await Promise.all([
    prisma.invoice.findMany({ where: { shipmentId: shipment.id }, select: { id: true, invoiceNumber: true, status: true, totalAmount: true, kind: true }, orderBy: { createdAt: 'asc' } }),
    prisma.auditLog.findMany({
      where: { resourceType: 'Shipment', resourceId: shipment.id, eventType: 'SHIPMENT_STATUS_CHANGED' },
      orderBy: { timestamp: 'asc' }, take: 100,
      include: { user: { select: { firstName: true, lastName: true, email: true } } },
    }),
  ]);
  const history = rows.map((r) => ({
    timestamp: r.timestamp, from: r.details?.from || null, to: r.details?.to || null, note: r.details?.note || null,
    by: r.user ? [r.user.firstName, r.user.lastName].filter(Boolean).join(' ') || r.user.email : null,
  }));
  res.json({ ...shipment, invoices, history });
}));

router.post('/', handle('create shipment', async (req, res) => {
  const body = req.body || {};
  if (!body.orderId || !body.fromLocationId) refuse(400, 'orderId and fromLocationId are required');
  const branches = myBranches();
  if (branches && !branches.includes(String(body.fromLocationId))) refuse(403, 'That record belongs to another location.');
  const [order, location] = await Promise.all([
    orderToShip({ id: String(body.orderId) }, { id: true, status: true, orderNumber: true }, String(body.fromLocationId)),
    prisma.location.findUnique({ where: { id: String(body.fromLocationId) }, select: { id: true } }),
  ]);
  if (!order) refuse(404, 'Order not found');
  if (!location) refuse(400, 'Ship-from location not found');
  if (!SHIPPABLE_ORDER_STATUSES.includes(order.status)) {
    refuse(409, `Order ${order.orderNumber} is ${order.status}. Only confirmed orders can be shipped.`);
  }
  const edits = pickEdits(body);

  // The dock was checked above; the order may belong to the branch that sold it.
  const shipment = await acrossBranches(() => createNumbered({
    count: () => prisma.shipment.count(),
    format: padded('SHP'),
    create: (shipmentNumber) => prisma.$transaction(async (tx) => {
      // Checked inside the transaction so two shipments can't both take the last of a line.
      const items = await checkItems(tx, order.id, body.items ?? []);
      return tx.shipment.create({
        data: { ...edits, shipmentNumber, orderId: order.id, fromLocationId: location.id, items: { create: items } },
        include: { order: true, fromLocation: true, items: true },
      });
    }, { isolationLevel: 'Serializable' }),
  }));
  await recordShipmentEvent(prisma, { shipment, from: null, to: shipment.status, userId: req.user?.id });
  res.status(201).json(shipment);
}));

async function openShipment(id) {
  const shipment = await prisma.shipment.findUnique({ where: { id }, include: { items: true } });
  if (!shipment) refuse(404, 'Shipment not found');
  ownDock(shipment);
  if (!OPEN.includes(shipment.status)) refuse(409, `This shipment is ${shipment.status} and can no longer be changed`);
  return shipment;
}

router.put('/:id', handle('update shipment', async (req, res) => {
  const shipment = await openShipment(req.params.id);
  const data = pickEdits(req.body || {});
  if (!Object.keys(data).length) refuse(400, 'Nothing to update');
  res.json(await prisma.shipment.update({ where: { id: shipment.id }, data, include: { items: true } }));
}));

router.get('/:id/items', handle('fetch shipment items', async (req, res) => {
  const shipment = await prisma.shipment.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!shipment) refuse(404, 'Shipment not found');
  res.json(await prisma.shipmentItem.findMany({ where: { shipmentId: shipment.id }, include: { orderLine: true }, orderBy: { createdAt: 'asc' } }));
}));

router.post('/:id/items', handle('add shipment item', async (req, res) => {
  const shipment = await openShipment(req.params.id);
  const item = await acrossBranches(() => retryOverlap(() => prisma.$transaction(async (tx) => {
    const [checked] = await checkItems(tx, shipment.orderId, [req.body || {}]);
    return tx.shipmentItem.create({ data: { ...checked, shipmentId: shipment.id } });
  }, { isolationLevel: 'Serializable' })));
  res.status(201).json(item);
}));

router.delete('/:id/items/:itemId', handle('remove shipment item', async (req, res) => {
  const shipment = await openShipment(req.params.id);
  const removed = await prisma.shipmentItem.deleteMany({ where: { id: req.params.itemId, shipmentId: shipment.id } });
  if (!removed.count) refuse(404, 'Item not found on this shipment');
  res.json({ success: true });
}));

/**
 * Takes shipped quantity out of the stock reserved for the line. Everything that ships must come
 * off a reserved stock item, so that the item, its heat and the balance are always on record
 * (owner decision of 2026-11-13, G-019). A shipment with less reserved than it carries is refused.
 */
async function consumeReserved(tx, shipment, item, userId) {
  let left = num(item.qtyShipped);
  const allocations = await tx.orderLineAllocation.findMany({ where: { orderLineId: item.orderLineId }, orderBy: { allocatedAt: 'asc' } });
  for (const a of allocations) {
    if (left <= 1e-9) break;
    const take = Math.min(left, num(a.qtyAllocated));
    if (take <= 0) continue;
    const held = await tx.coil.findUnique({ where: { id: a.coilId }, select: { coilNumber: true, status: true, qcStatus: true, unitCost: true, inventory: { select: { status: true, locationId: true, location: { select: { name: true, code: true } } } } } });
    // What leaves this dock must be standing at this dock (N-001). Otherwise the other branch's
    // balance falls for a truck that left from here.
    if (held?.inventory && held.inventory.locationId !== shipment.fromLocationId) {
      const at = held.inventory.location ? `${held.inventory.location.name} (${held.inventory.location.code})` : 'another location';
      refuse(409, `Stock item ${held.coilNumber} reserved for this shipment is at ${at}, not at the location this shipment leaves from. Transfer it here, or ship it from ${at}.`);
    }
    if (held?.inventory?.status === 'IN_TRANSIT') {
      refuse(409, `Stock item ${held.coilNumber} reserved for this shipment is still on its way from another location. Receive the transfer first.`);
    }
    if (held && (held.status === 'HOLD' || ['FAILED', 'HOLD'].includes(held.qcStatus))) {
      refuse(409, `Stock item ${held.coilNumber} reserved for this shipment is on hold. Release the hold, or reserve other stock, before shipping.`);
    }
    const moved = await tx.inventory.updateMany({
      where: { coilId: a.coilId, qtyOnHand: atLeastQty(take), qtyAllocated: atLeastQty(take) },
      data: { qtyOnHand: { decrement: take }, qtyAllocated: { decrement: take }, lastMovement: new Date() },
    });
    if (!moved.count) refuse(409, 'The stock reserved for this shipment is no longer on hand. Check the inventory record before shipping.');
    if (take + 1e-9 >= num(a.qtyAllocated)) await tx.orderLineAllocation.delete({ where: { id: a.id } });
    else await tx.orderLineAllocation.update({ where: { id: a.id }, data: { qtyAllocated: { decrement: take } } });
    const inv = await tx.inventory.findUnique({ where: { coilId: a.coilId }, select: { qtyOnHand: true, locationId: true, unit: true } });
    const shipMove = await tx.materialMovement.create({
      data: {
        coilId: a.coilId, movementType: 'SHIP', fromLocationId: inv.locationId, qtyMoved: take, unit: inv.unit,
        orderId: shipment.orderId, shipmentId: shipment.id, createdById: userId,
        // The cost of what was sold is fixed here, at the item's cost on file (N-017). Empty when there is none.
        orderLineId: item.orderLineId, unitCost: held?.unitCost ?? null,
      },
    });
    await recordMovement(tx, shipMove, { userId });
    if (num(inv.qtyOnHand) <= 1e-9) await tx.coil.update({ where: { id: a.coilId }, data: { status: 'SHIPPED' } });
    else if (!(await tx.orderLineAllocation.count({ where: { coilId: a.coilId } }))) {
      await tx.coil.updateMany({ where: { id: a.coilId, status: 'ALLOCATED' }, data: { status: 'AVAILABLE' } });
    }
    left -= take;
  }
  if (left > 1e-6) {
    const line = await tx.orderLine.findUnique({ where: { id: item.orderLineId }, select: { lineNumber: true } });
    const short = Math.round(left * 10000) / 10000;
    refuse(409, `Line ${line?.lineNumber ?? ''} has ${short.toLocaleString()} more on this shipment than is reserved for it. Reserve the stock that is going out on the order first, so the item and its heat are recorded.`.replace('  ', ' '));
  }
}

async function dispatch(id, body, userId) {
  const shipment = await prisma.shipment.findUnique({ where: { id }, include: { items: true, order: { select: { status: true, orderNumber: true, buyerId: true, buyer: { select: { name: true, isActive: true } } } } } });
  if (!shipment) refuse(404, 'Shipment not found');
  ownDock(shipment);
  const why = shipmentMoveError(shipment.status, 'IN_TRANSIT');
  if (why) refuse(409, why);
  const resuming = shipment.status === 'EXCEPTION';
  if (!resuming) {
    if (!shipment.items.length) refuse(409, 'Add what is being shipped before dispatching');
    if (!SHIPPABLE_ORDER_STATUSES.includes(shipment.order.status)) {
      refuse(409, `Order ${shipment.order.orderNumber} is ${shipment.order.status}, so this shipment cannot go out`);
    }
    // A closed account takes no new business (J-002), and a shipment is a new invoice (N-005).
    if (shipment.order.buyer && shipment.order.buyer.isActive === false) {
      refuse(409, `${shipment.order.buyer.name}'s account is closed, so nothing more can ship to it. Reopen the account, or cancel the order.`);
    }
    const jobs = await acrossBranches(() => prisma.job.findMany({ where: { orderId: shipment.orderId }, select: { id: true, jobNumber: true, status: true, orderLineId: true, dispatchJob: { select: { locationId: true } }, transfers: { where: { status: { in: OPEN_JOB_TRANSFER } }, take: 1 } } }));
    const blocked = jobsBlockingShipment(jobs, shipment.items.map((i) => i.orderLineId));
    if (blocked) refuse(409, blocked);
    // A job leaves from where it is: not from another location, and not while it is on its way (lib/jobRouting.js).
    const lineIds = new Set(shipment.items.map((i) => i.orderLineId));
    const going = jobs.filter((j) => j.status === 'READY_TO_SHIP' && (!j.orderLineId || lineIds.has(j.orderLineId)))
      .map((j) => ({ jobNumber: j.jobNumber, locationId: j.dispatchJob?.locationId || null, transfer: j.transfers[0] || null }));
    if (going.some((j) => j.transfer || (j.locationId && j.locationId !== shipment.fromLocationId))) {
      const names = await locationNames(prisma, [shipment.fromLocationId, ...going.flatMap((j) => [j.locationId, j.transfer?.fromLocationId, j.transfer?.toLocationId])]);
      const away = jobsNotAtDock(going, shipment.fromLocationId, names);
      if (away) refuse(409, away);
    }
  }
  const edits = pickEdits(body);

  // The dock is this person's (checked above). The order lines, the stock record and the jobs are
  // updated whichever branch sold the order.
  return acrossBranches(() => retryOverlap(() => prisma.$transaction(async (tx) => {
    // Only one dispatch can win.
    const claimed = await tx.shipment.updateMany({
      where: { id, status: shipment.status },
      data: { ...edits, status: 'IN_TRANSIT', ...(!resuming && { shippedAt: new Date() }) },
    });
    if (!claimed.count) refuse(409, 'This shipment was just changed by someone else. Reload and try again.');
    await recordShipmentEvent(tx, { shipment, from: shipment.status, to: 'IN_TRANSIT', userId });
    if (!resuming) {
      for (const item of shipment.items) {
        const line = await tx.orderLine.update({ where: { id: item.orderLineId }, data: { qtyShipped: { increment: item.qtyShipped } } });
        if (num(line.qtyShipped) > num(line.qtyOrdered) + 1e-9) refuse(409, `Line ${line.lineNumber} would ship more than was ordered`);
        await tx.orderLine.update({ where: { id: line.id }, data: { lineStatus: lineStatusFor(num(line.qtyOrdered), num(line.qtyShipped)) } });
        await consumeReserved(tx, shipment, item, userId);
      }
      const lines = await tx.orderLine.findMany({ where: { orderId: shipment.orderId }, select: { id: true, lineStatus: true } });
      // Jobs that were ready to ship go with the material once their line has fully shipped.
      const gone = lines.filter((l) => l.lineStatus === 'COMPLETE').map((l) => l.id);
      const allGone = lines.every((l) => ['COMPLETE', 'CANCELLED'].includes(l.lineStatus));
      await moveJobsWhere(
        tx,
        { orderId: shipment.orderId, status: 'READY_TO_SHIP', OR: [{ orderLineId: { in: gone } }, ...(allGone ? [{ orderLineId: null }] : [])] },
        'SHIPPED',
        { note: `Left on shipment ${shipment.shipmentNumber}`, via: 'shipment', userId },
      );
      const status = orderStatusFromLines(lines.map((l) => l.lineStatus));
      if (status) await tx.order.update({ where: { id: shipment.orderId }, data: { status } });
    }
    // Partners are told in the same save: the event exists if and only if the dispatch does.
    if (!resuming) {
      await recordBusinessEvent(tx, 'shipment.dispatched', shipment.id, { shipmentId: shipment.id, shipmentNumber: shipment.shipmentNumber, orderId: shipment.orderId, orderNumber: shipment.order.orderNumber, status: 'IN_TRANSIT' }, { customerOrgId: shipment.order.buyerId, carrierOrgId: edits.carrierId || shipment.carrierId });
    }
    return tx.shipment.findUnique({ where: { id }, include: { items: true, order: { select: { id: true, status: true } } } });
  })));
}

export async function moveShipment(id, to, extra, userId, note) { return move(id, to, extra, userId, note); }

async function move(id, to, extra = {}, userId = null, note = null) {
  const shipment = await prisma.shipment.findUnique({ where: { id }, select: { id: true, status: true, shipmentNumber: true, orderId: true, carrierId: true, fromLocationId: true, order: { select: { buyerId: true, orderNumber: true } } } });
  if (!shipment) refuse(404, 'Shipment not found');
  ownDock(shipment);
  const why = shipmentMoveError(shipment.status, to);
  if (why) refuse(409, why);
  // A problem on the road is recorded with what the problem is (N-003).
  if (to === 'EXCEPTION' && !note) refuse(400, 'Say what the problem is. It is kept in the shipment\'s history.');
  // The move, who made it and the event for partners are one save.
  await prisma.$transaction(async (tx) => {
    const changed = await tx.shipment.updateMany({ where: { id, status: shipment.status }, data: { ...extra, status: to } });
    if (!changed.count) refuse(409, 'This shipment was just changed by someone else. Reload and try again.');
    const pod = extra.podSignature ? `Signed for by ${extra.podSignature}` : extra.noPodReason ? `No signature: ${extra.noPodReason}` : null;
    await recordShipmentEvent(tx, { shipment, from: shipment.status, to, userId, note: [note, pod].filter(Boolean).join('. ') || null });
    const event = { DELIVERED: 'shipment.delivered', EXCEPTION: 'shipment.exception' }[to];
    if (event) {
      const key = to === 'DELIVERED' ? shipment.id : `${shipment.id}:${Date.now()}`;
      await recordBusinessEvent(tx, event, key, { shipmentId: shipment.id, shipmentNumber: shipment.shipmentNumber, orderId: shipment.orderId, orderNumber: shipment.order?.orderNumber || null, status: to }, { customerOrgId: shipment.order?.buyerId, carrierOrgId: shipment.carrierId });
    }
  });
  kick();
  return prisma.shipment.findUnique({ where: { id }, include: { items: true } });
}

const LOST_KINDS = { LOST: 'Lost in transit', DESTROYED: 'Destroyed in transit', REFUSED: 'Refused by the customer and not coming back' };

/**
 * A load that never arrives (N-027, owner decision 10). A manager's decision, never automatic:
 * the shipment has a problem on record, the manager says which kind and what happened, and in one
 * save the shipment ends as LOST and whatever is not yet credited on its invoice is credited.
 * The stock left the books when the truck did, so nothing is moved a second time; the cost of
 * what was lost stays on the order as a sale with no revenue. Material that does come back is a
 * return, not this.
 */
async function markLost(id, body, user, allowed = MONEY_MANAGERS.has(user?.role)) {
  if (!allowed) refuse(403, 'Recording a lost load credits its invoice and needs a manager.');
  const kind = String(body.kind || '').toUpperCase();
  if (!LOST_KINDS[kind]) refuse(400, `kind must be one of: ${Object.keys(LOST_KINDS).join(', ')}`);
  const reason = podText(body.reason, 'reason', 300);
  if (!reason) refuse(400, 'Say what happened. It is kept in the shipment\'s history and on the credit.');
  const shipment = await prisma.shipment.findUnique({ where: { id }, select: { id: true, status: true, shipmentNumber: true, orderId: true } });
  if (!shipment) refuse(404, 'Shipment not found');
  if (shipment.status === 'LOST') refuse(409, 'This shipment is already recorded as lost.');
  if (shipment.status !== 'EXCEPTION') refuse(409, 'Only a shipment with a problem on record can be ended as lost. Report the problem first.');
  // The invoice belongs to the branch that sold the order.
  const invoice = await acrossBranches(() => prisma.invoice.findFirst({ where: { shipmentId: id, kind: 'INVOICE', status: { not: 'CANCELLED' } }, select: { id: true, totalAmount: true, credits: { where: { status: { not: 'CANCELLED' } }, select: { totalAmount: true } } } }));
  if (!invoice) refuse(409, 'This shipment has no invoice. Raise it from the invoices page first, so the credit has something to stand against.');
  const note = `${LOST_KINDS[kind]}. ${reason}`;
  const end = async (tx) => {
    const changed = await tx.shipment.updateMany({ where: { id, status: 'EXCEPTION' }, data: { status: 'LOST' } });
    if (!changed.count) refuse(409, 'This shipment was just changed by someone else. Reload and try again.');
    await recordShipmentEvent(tx, { shipment, from: 'EXCEPTION', to: 'LOST', userId: user.id, note });
  };
  const left = Math.round((Number(invoice.totalAmount) + invoice.credits.reduce((a, c) => a + Number(c.totalAmount), 0)) * 100) / 100;
  let credit = null;
  if (left > 0.005) credit = await acrossBranches(() => creditInvoice(invoice.id, { reason: `Shipment ${shipment.shipmentNumber}: ${note}`, rest: true }, user.id, { before: end }));
  else await prisma.$transaction(end);
  const now = await prisma.shipment.findUnique({ where: { id }, include: { items: true } });
  return { ...now, credit: credit && { id: credit.id, invoiceNumber: credit.invoiceNumber, totalAmount: credit.totalAmount }, ...(!credit && { creditNote: 'Its invoice was already credited in full, so no further credit was issued.' }) };
}

function podText(value, name, max) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') refuse(400, `${name} must be text`);
  const text = value.trim();
  if (text.length > max) refuse(400, `${name} is too long (${max} characters at most)`);
  return text || undefined;
}

/**
 * Proof of delivery (N-004): the name of who received it, or a picture of the signed receipt. Where
 * there is neither, the person recording the delivery says why (left at the gate, driver did not
 * get a name). A carrier's own system reporting the delivery is its own reason. Nothing is filled in.
 */
export function deliver(id, body, userId, note = null, { reportedByCarrier = false } = {}) {
  const podSignature = podText(body.podSignature, 'podSignature', 200);
  const podImageUrl = podText(body.podImageUrl, 'podImageUrl', 2000);
  if (podImageUrl && !/^(https:\/\/|\/api\/documents\/)/.test(podImageUrl)) refuse(400, 'podImageUrl must be an https address or a stored document');
  let noPodReason;
  if (!podSignature && !podImageUrl) {
    noPodReason = podText(body.noPodReason, 'noPodReason', 300) || (reportedByCarrier ? 'Reported delivered by the carrier\'s system, with no name' : undefined);
    if (!noPodReason || noPodReason.length < 3) refuse(400, 'Give the name of the person who received it, or say why there is no name.');
  }
  return move(id, 'DELIVERED', {
    deliveredAt: new Date(),
    podCaptured: Boolean(podSignature || podImageUrl),
    ...(podSignature !== undefined && { podSignature }),
    ...(podImageUrl !== undefined && { podImageUrl }),
    ...(noPodReason !== undefined && { noPodReason }),
  }, userId, note);
}

/**
 * Dispatch, then bill what left the dock. Billing never undoes a dispatch: if it
 * fails the shipment still goes, and the order can be invoiced from the invoices page.
 */
async function dispatchAndInvoice(id, body, userId) {
  const shipment = await dispatch(id, body, userId);
  kick();
  let invoice = null;
  let invoiceWarning = null;
  try {
    // The invoice belongs to the branch that sold the order, whoever loaded the truck.
    invoice = await acrossBranches(() => invoiceShipment(id, userId));
  } catch (error) {
    // The shipment has left and stays left. The missing invoice is put on record, said in the
    // answer, and listed in the integration report until it is raised (finding H-006).
    console.error(JSON.stringify({ level: 'error', msg: 'invoice_not_raised', shipmentId: id, reason: String(error?.message || error).slice(0, 300) }));
    invoiceWarning = 'The shipment has left, but its invoice could not be raised. Raise it from the invoices page.';
    await prisma.auditLog.create({ data: { category: 'FINANCIAL', eventType: 'INVOICE_NOT_RAISED', severity: 'ERROR', action: 'CREATE', userId: userId || null, resourceType: 'Shipment', resourceId: id, details: { shipmentNumber: shipment.shipmentNumber || null, orderId: shipment.orderId || shipment.order?.id || null, reason: String(error?.message || error).slice(0, 300) } } }).catch(() => {});
  }
  return { ...shipment, invoice: invoice && { id: invoice.id, invoiceNumber: invoice.invoiceNumber, totalAmount: invoice.totalAmount }, ...(invoiceWarning && { invoiceWarning, warning: invoiceWarning }) };
}

/**
 * The shipment a job is planned on, from the open shipments of its order: the one that carries the job's order
 * line, or for a job with no line, any open shipment of its order. null when none is planned. Pure.
 * shipments: [{ id, shipmentNumber, status, orderId, lineIds }]
 */
export function planOfJob(job, shipments = []) {
  if (!job?.orderId) return null;
  const found = shipments.find((s) => s.orderId === job.orderId && (!job.orderLineId || (s.lineIds || []).includes(job.orderLineId)));
  return found ? { id: found.id, shipmentNumber: found.shipmentNumber, status: found.status } : null;
}

/** Why an order's job cannot be shipped from a job screen, in words that say where to go next. Pure. */
export function jobShipRefusal(job, plan) {
  const name = `Job ${job.jobNumber}`;
  if (plan) return `${name} is on shipment ${plan.shipmentNumber}, which has not left yet. Dispatch that shipment on the Shipping screen and the job is marked shipped with it.`;
  return `No shipment is planned for job ${job.jobNumber} yet. Plan it on the Shipment Planner. The job is marked shipped when its shipment is dispatched.`;
}

const openShipmentsOf = async (orderIds) => (orderIds.length ? (await prisma.shipment.findMany({
  where: { orderId: { in: orderIds }, status: { in: OPEN } },
  select: { id: true, shipmentNumber: true, status: true, orderId: true, items: { select: { orderLineId: true } } },
  orderBy: { createdAt: 'asc' },
})).map(({ items, ...sh }) => ({ ...sh, lineIds: items.map((it) => it.orderLineId) })) : []);

/**
 * "Ship" pressed on a job, on any screen that lists jobs. A job for a customer order leaves on a shipment that was
 * planned and is dispatched on the Shipping screen, where the carrier, the load and the paperwork are (owner,
 * 2026-11-25: "shipping orders are able to be marked shipped while the shipment hasnt been planned"). So this
 * never makes or dispatches a shipment: it refuses with where to go. Returns null for a job with no order, and
 * for an order job whose line has nothing left to ship (it went out already).
 */
export async function shipForJob(job) {
  if (!job.orderId) return null;
  const [order, shipments] = await acrossBranches(() => Promise.all([
    prisma.order.findUnique({ where: { id: job.orderId }, select: { lines: { where: job.orderLineId ? { id: job.orderLineId } : {}, select: { qtyOrdered: true, qtyShipped: true, lineStatus: true } } } }),
    openShipmentsOf([job.orderId]),
  ]));
  if (!order) return null;
  const plan = planOfJob(job, shipments);
  const left = order.lines.filter((l) => l.lineStatus !== 'CANCELLED').some((l) => num(l.qtyOrdered) - num(l.qtyShipped) > 1e-9);
  if (!plan && !left) return null;
  refuse(409, jobShipRefusal(job, plan));
}

router.put('/:id/dispatch', handle('dispatch', async (req, res) => {
  res.json(await dispatchAndInvoice(req.params.id, req.body || {}, req.user.id));
}));

router.put('/:id/deliver', handle('mark delivered', async (req, res) => {
  res.json(await deliver(req.params.id, req.body || {}, req.user?.id));
}));

router.put('/:id/lost', handle('record a lost load', async (req, res) => {
  res.json(await markLost(req.params.id, req.body || {}, req.user, can(req, 'logistics:markLost')));
}));

router.patch('/:id/status', handle('update shipment status', async (req, res) => {
  const { status, ...rest } = req.body || {};
  if (status === 'IN_TRANSIT') return res.json(await dispatchAndInvoice(req.params.id, rest, req.user.id));
  if (status === 'DELIVERED') return res.json(await deliver(req.params.id, rest, req.user?.id));
  res.json(await move(req.params.id, status, {}, req.user?.id, podText(rest.reason ?? rest.note, 'reason', 300) || null));
}));

router.get('/:id/documents', handle('read shipping documents', async (req, res) => {
  const docs = await shipmentDocuments(req.params.id);
  if (!docs) refuse(404, 'Shipment not found');
  res.json(docs);
}));

export default router;
