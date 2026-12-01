/**
 * Preventive maintenance, spare parts and reliability (/api/maintenance). Work orders and the asset
 * registry stay in routes/maintenanceOrders.js and routes/assets.js; this adds what runs around them.
 *
 *   GET   /dashboard                       open work orders by priority, overdue PMs, downtime by asset (30 days), MTBF/MTTR, low stock
 *   GET   /pm-templates ; POST ; PATCH /:id
 *   GET   /pm-schedules                    ?status&assetId&due=overdue|due|soon&siteId
 *   POST  /pm-schedules                    { assetId, pmTemplateId, intervalType?, intervalValue?, intervalUnit?, nextDueDate?, nextDueHours? }
 *   PATCH /pm-schedules/:id                interval, next due, status (ACTIVE, SUSPENDED, CANCELLED)
 *   GET   /pm-schedules/:id/history        the schedule's work orders
 *   POST  /pm-schedules/:id/generate       make the PM work order now
 *   POST  /pm-schedules/generate-due       make a work order for every schedule that is due or due within a week
 *   POST  /meter-readings                  { assetId, meterType, reading } a meter reading moves the asset's hours
 *   GET   /parts                           ?search&category&stock=low|out
 *   POST  /parts ; PATCH /parts/:id
 *   GET   /parts/reorder                   parts at or under their reorder point, with how many to order
 *   GET   /parts/:id/transactions
 *   POST  /parts/:id/issue                 { maintenanceOrderId, quantity, notes } to a work order
 *   POST  /parts/:id/receive               { quantity, unitCost, reference, notes }
 *   POST  /parts/:id/adjust                { countedQuantity, reason } a cycle count
 *   GET   /downtime                        ?assetId&days
 *   POST  /downtime ; POST /downtime/:id/end
 *
 * Changes need the maintenance right (maintenance:create/edit/delete), like maintenance orders.
 * A PM schedule moves on when its work order is completed (services/peopleAssets.js completePmForOrder,
 * called from routes/maintenanceOrders.js).
 */
import { Router } from 'express';
import prisma from '../lib/db.js';
import { readFields } from '../lib/fieldRules.js';
import { retryOverlap } from '../lib/numbering.js';
import { downtimeHours, isMeterSchedule, nextCalendarDue, pmDueState, positiveQuantity, reliability, stockState, suggestedOrder } from '../lib/peopleAssetsRules.js';
import { audit, generateDueWorkOrders, generatePmWorkOrder, handle, refuse } from '../services/peopleAssets.js';

const router = Router();
const h = (label, fn) => handle('Maintenance', label, fn);
const n = (v) => (v == null ? null : Number(v));
const OPEN_WO = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'WAITING_PARTS', 'IN_PROGRESS'];
const INTERVAL_TYPES = ['TIME_BASED', 'METER_BASED', 'CONDITION_BASED', 'HYBRID'];
const UNITS = ['DAYS', 'WEEKS', 'MONTHS', 'HOURS', 'CYCLES', 'MILES'];

// ── Templates ──────────────────────────────────────────────────────────────────────────────────
const TEMPLATE_FIELDS = {
  code: { type: 'string', required: true, maxLength: 40 }, name: { type: 'string', required: true, maxLength: 160 }, description: { type: 'string', maxLength: 4000 },
  assetTypeId: { type: 'id' }, intervalType: { type: 'enum', values: INTERVAL_TYPES, required: true }, intervalValue: { type: 'number', min: 1, max: 100000, required: true },
  intervalUnit: { type: 'enum', values: UNITS, required: true }, lotoRequired: { type: 'boolean' }, permitRequired: { type: 'boolean' },
  estimatedHours: { type: 'number', min: 0, max: 1000 }, isActive: { type: 'boolean' },
};
function readTasks(v) {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > 60) refuse(400, 'taskList must be a list of up to 60 steps');
  return v.map((t) => (typeof t === 'string' ? { description: t.trim().slice(0, 500) } : { description: String(t?.description || '').trim().slice(0, 500), minutes: t?.minutes ? Number(t.minutes) : undefined })).filter((t) => t.description);
}

router.get('/pm-templates', h('list PM templates', async (req, res) => {
  const rows = await prisma.pMTemplate.findMany({ where: req.query.active === 'all' ? {} : { isActive: true }, include: { assetType: { select: { id: true, code: true, name: true } }, _count: { select: { pmSchedules: true } } }, orderBy: { name: 'asc' } });
  res.json(rows);
}));

router.post('/pm-templates', h('create a PM template', async (req, res) => {
  const { data, error } = readFields(req.body, TEMPLATE_FIELDS, { creating: true });
  if (error) refuse(400, error);
  data.code = data.code.toUpperCase();
  data.intervalValue = Math.round(data.intervalValue);
  const taskList = readTasks(req.body?.taskList);
  const t = await prisma.pMTemplate.create({ data: { ...data, taskList: taskList || [], triggerOnHours: ['HOURS', 'CYCLES', 'MILES'].includes(data.intervalUnit), triggerOnCalendar: !['HOURS', 'CYCLES', 'MILES'].includes(data.intervalUnit) } });
  await audit(prisma, req, { resourceType: 'PMTemplate', resourceId: t.id, action: 'maintenance.template.create', details: { code: t.code } });
  res.status(201).json(t);
}));

router.patch('/pm-templates/:id', h('update a PM template', async (req, res) => {
  const spec = Object.fromEntries(Object.entries(TEMPLATE_FIELDS).map(([k, v]) => [k, { ...v, required: false }]));
  const { data, error } = readFields(req.body, spec);
  if (error) refuse(400, error);
  const taskList = readTasks(req.body?.taskList);
  if (taskList) data.taskList = taskList;
  if (data.code) data.code = data.code.toUpperCase();
  if (data.intervalValue) data.intervalValue = Math.round(data.intervalValue);
  if (!Object.keys(data).length) refuse(400, 'Nothing to change');
  const t = await prisma.pMTemplate.update({ where: { id: req.params.id }, data });
  await audit(prisma, req, { resourceType: 'PMTemplate', resourceId: t.id, action: 'maintenance.template.update', details: { changed: Object.keys(data) } });
  res.json(t);
}));

// ── Schedules ──────────────────────────────────────────────────────────────────────────────────
const SCHEDULE_INCLUDE = {
  asset: { select: { id: true, assetNumber: true, name: true, currentHours: true, status: true, criticality: true, site: { select: { id: true, code: true, name: true } }, workCenter: { select: { id: true, code: true, name: true } } } },
  pmTemplate: { select: { id: true, code: true, name: true, estimatedHours: true, lotoRequired: true, taskList: true } },
  maintenanceOrders: { where: { status: { in: OPEN_WO } }, select: { id: true, woNumber: true, status: true, scheduledStart: true }, take: 1, orderBy: { createdAt: 'desc' } },
};
function shapeSchedule(s, now = new Date()) {
  const due = pmDueState(s, s.asset, now);
  const { maintenanceOrders, ...rest } = s;
  return { ...rest, dueState: due.state, daysUntil: due.daysUntil, hoursUntil: due.hoursUntil, openWorkOrder: maintenanceOrders?.[0] || null, meterBased: isMeterSchedule(s) };
}

router.get('/pm-schedules', h('list PM schedules', async (req, res) => {
  const { status, assetId, due, siteId, search } = req.query;
  const where = {};
  where.status = status && status !== 'ALL' ? String(status) : status === 'ALL' ? undefined : { in: ['ACTIVE', 'SUSPENDED'] };
  if (assetId) where.assetId = String(assetId);
  if (siteId) where.asset = { siteId: String(siteId) };
  if (search) where.OR = [{ asset: { name: { contains: String(search), mode: 'insensitive' } } }, { asset: { assetNumber: { contains: String(search), mode: 'insensitive' } } }, { pmTemplate: { name: { contains: String(search), mode: 'insensitive' } } }];
  const rows = await prisma.pMSchedule.findMany({ where, include: SCHEDULE_INCLUDE, orderBy: [{ nextDueDate: 'asc' }] });
  const now = new Date();
  let out = rows.map((s) => shapeSchedule(s, now));
  if (due === 'overdue') out = out.filter((s) => s.dueState === 'OVERDUE');
  if (due === 'due') out = out.filter((s) => ['DUE', 'OVERDUE'].includes(s.dueState));
  if (due === 'soon') out = out.filter((s) => s.dueState === 'DUE_SOON');
  res.json(out);
}));

router.post('/pm-schedules/generate-due', h('generate due work orders', async (req, res) => {
  const { made, skipped } = await generateDueWorkOrders({ userId: req.user.id });
  await audit(prisma, req, { resourceType: 'PMSchedule', action: 'maintenance.pm.generate_due', details: { made: made.map((m) => m.woNumber), skipped: skipped.length } });
  res.status(made.length ? 201 : 200).json({ made: made.map((m) => ({ id: m.id, woNumber: m.woNumber, title: m.title })), skipped });
}));

router.post('/pm-schedules', h('create a PM schedule', async (req, res) => {
  const { data, error } = readFields(req.body, {
    assetId: { type: 'id', required: true }, pmTemplateId: { type: 'id' }, intervalType: { type: 'enum', values: INTERVAL_TYPES }, intervalValue: { type: 'number', min: 1, max: 100000 },
    intervalUnit: { type: 'enum', values: UNITS }, nextDueDate: { type: 'date' }, nextDueHours: { type: 'number', min: 0, max: 10000000 }, overdueThresholdDays: { type: 'number', min: 0, max: 365 },
  }, { creating: true });
  if (error) refuse(400, error);
  const [asset, template] = await Promise.all([
    prisma.asset.findUnique({ where: { id: data.assetId }, select: { id: true, name: true, currentHours: true, isActive: true } }),
    data.pmTemplateId ? prisma.pMTemplate.findUnique({ where: { id: data.pmTemplateId } }) : null,
  ]);
  if (!asset || !asset.isActive) refuse(404, 'Asset not found');
  if (data.pmTemplateId && !template) refuse(404, 'PM template not found');
  if (template) {
    const dup = await prisma.pMSchedule.findFirst({ where: { assetId: asset.id, pmTemplateId: template.id, status: { in: ['ACTIVE', 'SUSPENDED'] } }, select: { id: true } });
    if (dup) refuse(409, `${asset.name} already has a ${template.name} schedule.`);
  }
  const intervalValue = Math.round(data.intervalValue ?? template?.intervalValue ?? 0);
  const intervalUnit = data.intervalUnit || template?.intervalUnit || 'DAYS';
  const intervalType = data.intervalType || template?.intervalType || (['HOURS', 'CYCLES', 'MILES'].includes(intervalUnit) ? 'METER_BASED' : 'TIME_BASED');
  if (!(intervalValue > 0)) refuse(400, 'Give the interval (or pick a template that has one)');
  const s = { intervalType, intervalValue, intervalUnit };
  const now = new Date();
  const meter = isMeterSchedule(s);
  const row = await prisma.pMSchedule.create({ data: {
    assetId: asset.id, pmTemplateId: template?.id || null, ...s, overdueThresholdDays: data.overdueThresholdDays ?? null,
    nextDueDate: data.nextDueDate || (meter && intervalType !== 'HYBRID' ? null : nextCalendarDue(now, intervalValue, meter ? 'DAYS' : intervalUnit)),
    nextDueHours: data.nextDueHours ?? (meter ? Number(asset.currentHours || 0) + intervalValue : null),
  }, include: SCHEDULE_INCLUDE });
  await prisma.asset.update({ where: { id: asset.id }, data: { nextPMDueDate: row.nextDueDate } }).catch(() => {});
  await audit(prisma, req, { resourceType: 'PMSchedule', resourceId: row.id, action: 'maintenance.pm.create', details: { assetId: asset.id, templateId: template?.id } });
  res.status(201).json(shapeSchedule(row));
}));

router.patch('/pm-schedules/:id', h('update a PM schedule', async (req, res) => {
  const { data, error } = readFields(req.body, {
    intervalType: { type: 'enum', values: INTERVAL_TYPES }, intervalValue: { type: 'number', min: 1, max: 100000 }, intervalUnit: { type: 'enum', values: UNITS },
    nextDueDate: { type: 'date' }, nextDueHours: { type: 'number', min: 0, max: 10000000 }, status: { type: 'enum', values: ['ACTIVE', 'SUSPENDED', 'CANCELLED'] },
    overdueThresholdDays: { type: 'number', min: 0, max: 365 },
  });
  if (error) refuse(400, error);
  if (data.intervalValue) data.intervalValue = Math.round(data.intervalValue);
  if (!Object.keys(data).length) refuse(400, 'Nothing to change');
  const found = await prisma.pMSchedule.findUnique({ where: { id: req.params.id } });
  if (!found) refuse(404, 'PM schedule not found');
  if (found.status === 'CANCELLED') refuse(409, 'A cancelled schedule cannot be changed. Make a new one.');
  const row = await prisma.pMSchedule.update({ where: { id: found.id }, data, include: SCHEDULE_INCLUDE });
  await audit(prisma, req, { resourceType: 'PMSchedule', resourceId: row.id, action: 'maintenance.pm.update', details: { changed: Object.keys(data), status: data.status } });
  res.json(shapeSchedule(row));
}));

router.get('/pm-schedules/:id/history', h('read a PM history', async (req, res) => {
  const rows = await prisma.maintenanceOrder.findMany({ where: { pmScheduleId: req.params.id }, select: { id: true, woNumber: true, status: true, priority: true, scheduledStart: true, completedAt: true, actualHours: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 50 });
  res.json(rows);
}));

router.post('/pm-schedules/:id/generate', h('generate a work order', async (req, res) => {
  const mo = await generatePmWorkOrder(req.params.id, { userId: req.user.id });
  await audit(prisma, req, { resourceType: 'MaintenanceOrder', resourceId: mo.id, action: 'maintenance.pm.generate', details: { woNumber: mo.woNumber, scheduleId: req.params.id } });
  res.status(201).json(mo);
}));

// ── Meter readings ─────────────────────────────────────────────────────────────────────────────
router.post('/meter-readings', h('record a meter reading', async (req, res) => {
  const { data, error } = readFields(req.body, { assetId: { type: 'id', required: true }, meterType: { type: 'enum', values: ['HOURS', 'CYCLES', 'MILES', 'UNITS_PRODUCED'], required: true }, reading: { type: 'number', min: 0, max: 100000000, required: true }, notes: { type: 'string', maxLength: 500 } }, { creating: true });
  if (error) refuse(400, error);
  const asset = await prisma.asset.findUnique({ where: { id: data.assetId }, select: { id: true, currentHours: true, currentCycles: true, currentMiles: true } });
  if (!asset) refuse(404, 'Asset not found');
  const current = { HOURS: asset.currentHours, CYCLES: asset.currentCycles, MILES: asset.currentMiles }[data.meterType];
  if (current != null && data.reading < Number(current)) refuse(422, `A meter only goes up: the last reading was ${Number(current)}.`);
  const reading = await prisma.$transaction(async (tx) => {
    const r = await tx.meterReading.create({ data: { assetId: asset.id, meterType: data.meterType, reading: data.reading, recordedBy: req.user.id, source: 'MANUAL', notes: data.notes || null } });
    const field = { HOURS: 'currentHours', CYCLES: 'currentCycles', MILES: 'currentMiles' }[data.meterType];
    if (field) await tx.asset.update({ where: { id: asset.id }, data: { [field]: field === 'currentCycles' ? Math.round(data.reading) : data.reading } });
    return r;
  });
  res.status(201).json(reading);
}));

// ── Parts ──────────────────────────────────────────────────────────────────────────────────────
const PART_FIELDS = {
  partNumber: { type: 'string', required: true, maxLength: 60 }, name: { type: 'string', required: true, maxLength: 200 }, description: { type: 'string', maxLength: 2000 },
  category: { type: 'string', maxLength: 60 }, manufacturer: { type: 'string', maxLength: 120 }, reorderPoint: { type: 'number', min: 0, max: 1000000 },
  reorderQuantity: { type: 'number', min: 0, max: 1000000 }, maxQuantity: { type: 'number', min: 0, max: 1000000 }, unitOfMeasure: { type: 'string', maxLength: 20 },
  unitCost: { type: 'number', min: 0, max: 10000000 }, storageLocation: { type: 'string', maxLength: 120 }, binNumber: { type: 'string', maxLength: 40 },
  assetId: { type: 'id' }, assetTypeCode: { type: 'string', maxLength: 40 }, isActive: { type: 'boolean' },
};
const shapePart = (p) => ({ ...p, quantityOnHand: n(p.quantityOnHand), quantityReserved: n(p.quantityReserved), quantityOnOrder: n(p.quantityOnOrder), unitCost: n(p.unitCost), lastPurchasePrice: n(p.lastPurchasePrice), stockState: stockState(p), suggestedOrder: suggestedOrder(p), stockValue: Math.round(Number(p.quantityOnHand || 0) * Number(p.unitCost || 0) * 100) / 100 });
const ints = (d) => { for (const k of ['reorderPoint', 'reorderQuantity', 'maxQuantity']) if (d[k] != null) d[k] = Math.round(d[k]); return d; };
function checkMinMax(d) { if (d.reorderPoint != null && d.maxQuantity != null && d.maxQuantity < d.reorderPoint) refuse(400, 'The maximum cannot be below the reorder point (the minimum)'); }

router.get('/parts', h('list parts', async (req, res) => {
  const { search, category, stock } = req.query;
  const where = { isActive: req.query.active === 'false' ? false : true };
  if (category) where.category = String(category);
  if (search) where.OR = [{ partNumber: { contains: String(search), mode: 'insensitive' } }, { name: { contains: String(search), mode: 'insensitive' } }, { manufacturer: { contains: String(search), mode: 'insensitive' } }];
  const rows = await prisma.sparePart.findMany({ where, include: { asset: { select: { id: true, assetNumber: true, name: true } } }, orderBy: { partNumber: 'asc' } });
  let out = rows.map(shapePart);
  if (stock === 'low') out = out.filter((p) => p.stockState === 'LOW' || p.stockState === 'OUT');
  if (stock === 'out') out = out.filter((p) => p.stockState === 'OUT');
  const categories = [...new Set((await prisma.sparePart.findMany({ where: { isActive: true }, select: { category: true }, distinct: ['category'] })).map((r) => r.category).filter(Boolean))].sort();
  res.json({ parts: out, categories });
}));

router.get('/parts/reorder', h('list parts to reorder', async (req, res) => {
  const rows = await prisma.sparePart.findMany({ where: { isActive: true, reorderPoint: { not: null } }, orderBy: { partNumber: 'asc' } });
  res.json(rows.map(shapePart).filter((p) => p.suggestedOrder > 0).map((p) => ({ ...p, orderValue: Math.round(p.suggestedOrder * Number(p.unitCost || 0) * 100) / 100 })));
}));

router.post('/parts', h('add a part', async (req, res) => {
  const { data, error } = readFields(req.body, PART_FIELDS, { creating: true });
  if (error) refuse(400, error);
  ints(data); checkMinMax(data);
  data.partNumber = data.partNumber.toUpperCase();
  const opening = req.body?.quantityOnHand == null || req.body.quantityOnHand === '' ? 0 : Number(req.body.quantityOnHand);
  if (!(Number.isFinite(opening) && opening >= 0)) refuse(400, 'The opening quantity must be zero or more');
  const part = await prisma.$transaction(async (tx) => {
    const p = await tx.sparePart.create({ data: { ...data, quantityOnHand: opening } });
    if (opening > 0) await tx.sparePartTransaction.create({ data: { sparePartId: p.id, transactionType: 'ADJUST', quantity: opening, unitCost: data.unitCost ?? null, referenceType: 'ADJUSTMENT', notes: 'Opening balance', performedBy: req.user.id } });
    return p;
  });
  await audit(prisma, req, { resourceType: 'SparePart', resourceId: part.id, action: 'maintenance.part.create', details: { partNumber: part.partNumber, opening } });
  res.status(201).json(shapePart(part));
}));

router.patch('/parts/:id', h('update a part', async (req, res) => {
  const spec = Object.fromEntries(Object.entries(PART_FIELDS).map(([k, v]) => [k, { ...v, required: false }]));
  const { data, error } = readFields(req.body, spec);
  if (error) refuse(400, error);
  if (!Object.keys(data).length) refuse(400, 'Nothing to change');
  ints(data);
  const found = await prisma.sparePart.findUnique({ where: { id: req.params.id } });
  if (!found) refuse(404, 'Part not found');
  checkMinMax({ reorderPoint: data.reorderPoint ?? found.reorderPoint, maxQuantity: data.maxQuantity ?? found.maxQuantity });
  if (data.partNumber) data.partNumber = data.partNumber.toUpperCase();
  const part = await prisma.sparePart.update({ where: { id: found.id }, data });
  await audit(prisma, req, { resourceType: 'SparePart', resourceId: part.id, action: 'maintenance.part.update', details: { changed: Object.keys(data) } });
  res.json(shapePart(part));
}));

router.get('/parts/:id/transactions', h('list part movements', async (req, res) => {
  const rows = await prisma.sparePartTransaction.findMany({ where: { sparePartId: req.params.id }, orderBy: { performedAt: 'desc' }, take: 200 });
  const userIds = [...new Set(rows.map((r) => r.performedBy))];
  const moIds = [...new Set(rows.filter((r) => r.referenceType === 'MAINTENANCE_ORDER' && r.referenceId).map((r) => r.referenceId))];
  const [users, orders] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }),
    prisma.maintenanceOrder.findMany({ where: { id: { in: moIds } }, select: { id: true, woNumber: true } }),
  ]);
  const who = Object.fromEntries(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`]));
  const wo = Object.fromEntries(orders.map((o) => [o.id, o.woNumber]));
  res.json(rows.map((r) => ({ ...r, quantity: n(r.quantity), unitCost: n(r.unitCost), performedByName: who[r.performedBy] || r.performedBy, woNumber: wo[r.referenceId] || null })));
}));

router.post('/parts/:id/issue', h('issue a part', async (req, res) => {
  const qty = positiveQuantity(req.body?.quantity);
  if (!qty) refuse(400, 'Give a quantity above zero');
  const moId = req.body?.maintenanceOrderId;
  if (!moId) refuse(400, 'Pick the work order the part is for');
  const result = await retryOverlap(() => prisma.$transaction(async (tx) => {
    const [part, mo] = await Promise.all([tx.sparePart.findUnique({ where: { id: req.params.id } }), tx.maintenanceOrder.findUnique({ where: { id: String(moId) }, select: { id: true, woNumber: true, status: true } })]);
    if (!part) refuse(404, 'Part not found');
    if (!mo) refuse(404, 'Work order not found');
    if (!OPEN_WO.includes(mo.status)) refuse(409, `Work order ${mo.woNumber} is ${mo.status.toLowerCase().replace('_', ' ')}: parts are issued to open work orders only.`);
    // Taken only when that many are on the shelf: two people issuing the last one cannot both have it.
    const took = await tx.sparePart.updateMany({ where: { id: part.id, quantityOnHand: { gte: qty } }, data: { quantityOnHand: { decrement: qty } } });
    if (!took.count) refuse(422, `Only ${Number(part.quantityOnHand)} ${part.unitOfMeasure.toLowerCase()} of ${part.partNumber} on hand.`);
    const t = await tx.sparePartTransaction.create({ data: { sparePartId: part.id, transactionType: 'ISSUE', quantity: qty, unitCost: part.unitCost, referenceType: 'MAINTENANCE_ORDER', referenceId: mo.id, notes: req.body?.notes ? String(req.body.notes).slice(0, 500) : null, performedBy: req.user.id } });
    const line = await tx.maintenanceOrderPart.findFirst({ where: { maintenanceOrderId: mo.id, sparePartId: part.id } });
    if (line) {
      const used = Number(line.quantityUsed) + qty;
      await tx.maintenanceOrderPart.update({ where: { id: line.id }, data: { quantityUsed: used, quantityRequired: Math.max(Number(line.quantityRequired), used), issuedAt: new Date(), issuedBy: req.user.id } });
    } else {
      await tx.maintenanceOrderPart.create({ data: { maintenanceOrderId: mo.id, sparePartId: part.id, partNumber: part.partNumber, partDescription: part.name, quantityRequired: qty, quantityUsed: qty, unitCost: part.unitCost, issuedAt: new Date(), issuedBy: req.user.id } });
    }
    return { transaction: t, part: await tx.sparePart.findUnique({ where: { id: part.id } }), woNumber: mo.woNumber };
  }));
  await audit(prisma, req, { resourceType: 'SparePart', resourceId: req.params.id, action: 'maintenance.part.issue', details: { quantity: qty, maintenanceOrderId: moId } });
  res.status(201).json({ ...result, part: shapePart(result.part) });
}));

router.post('/parts/:id/receive', h('receive a part', async (req, res) => {
  const qty = positiveQuantity(req.body?.quantity);
  if (!qty) refuse(400, 'Give a quantity above zero');
  const cost = req.body?.unitCost == null || req.body.unitCost === '' ? null : Number(req.body.unitCost);
  if (cost != null && !(Number.isFinite(cost) && cost >= 0)) refuse(400, 'unitCost must be zero or more');
  const result = await retryOverlap(() => prisma.$transaction(async (tx) => {
    const part = await tx.sparePart.findUnique({ where: { id: req.params.id } });
    if (!part) refuse(404, 'Part not found');
    const onOrder = Math.max(0, Number(part.quantityOnOrder) - qty);
    const updated = await tx.sparePart.update({ where: { id: part.id }, data: { quantityOnHand: { increment: qty }, quantityOnOrder: onOrder, ...(cost != null && { lastPurchasePrice: cost, lastPurchaseDate: new Date(), unitCost: cost }) } });
    const t = await tx.sparePartTransaction.create({ data: { sparePartId: part.id, transactionType: 'RECEIVE', quantity: qty, unitCost: cost ?? part.unitCost, referenceType: 'PURCHASE', referenceId: req.body?.reference ? String(req.body.reference).slice(0, 80) : null, notes: req.body?.notes ? String(req.body.notes).slice(0, 500) : null, performedBy: req.user.id } });
    return { transaction: t, part: updated };
  }));
  await audit(prisma, req, { resourceType: 'SparePart', resourceId: req.params.id, action: 'maintenance.part.receive', details: { quantity: qty, unitCost: cost } });
  res.status(201).json({ ...result, part: shapePart(result.part) });
}));

router.post('/parts/:id/adjust', h('adjust a part count', async (req, res) => {
  const counted = req.body?.countedQuantity == null || req.body.countedQuantity === '' ? NaN : Number(req.body.countedQuantity);
  if (!(Number.isFinite(counted) && counted >= 0 && counted <= 1e6)) refuse(400, 'Give the counted quantity (zero or more)');
  const reason = String(req.body?.reason || '').trim();
  if (!reason) refuse(400, 'Say why the count changed');
  const result = await retryOverlap(() => prisma.$transaction(async (tx) => {
    const part = await tx.sparePart.findUnique({ where: { id: req.params.id } });
    if (!part) refuse(404, 'Part not found');
    const diff = counted - Number(part.quantityOnHand);
    if (diff === 0) refuse(409, 'The count matches what is on file. Nothing changed.');
    const updated = await tx.sparePart.update({ where: { id: part.id }, data: { quantityOnHand: counted } });
    const t = await tx.sparePartTransaction.create({ data: { sparePartId: part.id, transactionType: 'ADJUST', quantity: diff, unitCost: part.unitCost, referenceType: 'ADJUSTMENT', notes: reason.slice(0, 500), performedBy: req.user.id } });
    return { transaction: t, part: updated };
  }));
  await audit(prisma, req, { resourceType: 'SparePart', resourceId: req.params.id, action: 'maintenance.part.adjust', details: { counted, reason } });
  res.status(201).json({ ...result, part: shapePart(result.part) });
}));

// ── Downtime ───────────────────────────────────────────────────────────────────────────────────
const DOWNTIME_TYPES = ['BREAKDOWN', 'PLANNED_MAINTENANCE', 'CORRECTIVE', 'SETUP_CHANGEOVER', 'QUALITY_HOLD', 'SAFETY_HOLD', 'NO_WORK', 'OTHER'];
router.get('/downtime', h('list downtime', async (req, res) => {
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  const where = { startTime: { gte: new Date(Date.now() - days * 86400000) } };
  if (req.query.assetId) where.assetId = String(req.query.assetId);
  const rows = await prisma.downtimeRecord.findMany({ where, include: { asset: { select: { id: true, assetNumber: true, name: true } }, maintenanceOrders: { select: { id: true, woNumber: true, status: true } } }, orderBy: { startTime: 'desc' }, take: 500 });
  res.json(rows.map((r) => ({ ...r, hours: Math.round(downtimeHours(r) * 10) / 10 })));
}));

router.post('/downtime', h('record downtime', async (req, res) => {
  const { data, error } = readFields(req.body, { assetId: { type: 'id', required: true }, type: { type: 'enum', values: DOWNTIME_TYPES, required: true }, startTime: { type: 'date', required: true }, endTime: { type: 'date' }, reasonCode: { type: 'string', maxLength: 40 }, reasonDescription: { type: 'string', maxLength: 500 }, symptoms: { type: 'string', maxLength: 2000 } }, { creating: true });
  if (error) refuse(400, error);
  if (data.endTime && data.endTime < data.startTime) refuse(400, 'Downtime cannot end before it starts');
  const asset = await prisma.asset.findUnique({ where: { id: data.assetId }, select: { id: true } });
  if (!asset) refuse(404, 'Asset not found');
  const row = await prisma.downtimeRecord.create({ data: { ...data, durationMinutes: data.endTime ? Math.round((data.endTime - data.startTime) / 60000) : null, reportedBy: req.user.id } });
  await audit(prisma, req, { resourceType: 'DowntimeRecord', resourceId: row.id, action: 'maintenance.downtime.create', details: { assetId: data.assetId, type: data.type } });
  res.status(201).json(row);
}));

router.post('/downtime/:id/end', h('end downtime', async (req, res) => {
  const found = await prisma.downtimeRecord.findUnique({ where: { id: req.params.id } });
  if (!found) refuse(404, 'Downtime record not found');
  if (found.endTime) refuse(409, 'This downtime has already ended.');
  const end = req.body?.endTime ? new Date(req.body.endTime) : new Date();
  if (Number.isNaN(end.getTime()) || end < found.startTime) refuse(400, 'The end must be after the start');
  const row = await prisma.downtimeRecord.update({ where: { id: found.id }, data: { endTime: end, durationMinutes: Math.round((end - found.startTime) / 60000), resolvedBy: req.user.id, resolutionNotes: req.body?.resolutionNotes ? String(req.body.resolutionNotes).slice(0, 2000) : null } });
  res.json(row);
}));

// ── Dashboard ──────────────────────────────────────────────────────────────────────────────────
router.get('/dashboard', h('read the maintenance dashboard', async (req, res) => {
  const now = new Date();
  const days = Math.min(365, Math.max(7, Number(req.query.days) || 30));
  const since = new Date(now.getTime() - days * 86400000);
  const [openOrders, schedules, downtime, parts, closedOrders] = await Promise.all([
    prisma.maintenanceOrder.findMany({ where: { status: { in: OPEN_WO } }, select: { id: true, woNumber: true, title: true, type: true, priority: true, status: true, scheduledStart: true, createdAt: true, asset: { select: { id: true, assetNumber: true, name: true } } }, orderBy: { createdAt: 'desc' } }),
    prisma.pMSchedule.findMany({ where: { status: 'ACTIVE' }, include: SCHEDULE_INCLUDE }),
    prisma.downtimeRecord.findMany({ where: { OR: [{ startTime: { gte: since } }, { endTime: null }] }, include: { asset: { select: { id: true, assetNumber: true, name: true, criticality: true } } } }),
    prisma.sparePart.findMany({ where: { isActive: true } }),
    prisma.maintenanceOrder.findMany({ where: { status: { in: ['COMPLETED', 'VERIFIED', 'CLOSED'] }, completedAt: { gte: since } }, select: { id: true, type: true, actualHours: true, actualStart: true, actualEnd: true, completedAt: true } }),
  ]);
  const PRIORITIES = ['EMERGENCY', 'HIGH', 'NORMAL', 'LOW', 'SCHEDULED'];
  const byPriority = Object.fromEntries(PRIORITIES.map((p) => [p, 0]));
  for (const o of openOrders) byPriority[o.priority] = (byPriority[o.priority] || 0) + 1;
  const shaped = schedules.map((s) => shapeSchedule(s, now));
  const overduePMs = shaped.filter((s) => s.dueState === 'OVERDUE').sort((a, b) => (a.daysUntil ?? 0) - (b.daysUntil ?? 0));
  const dueSoon = shaped.filter((s) => ['DUE', 'DUE_SOON'].includes(s.dueState));
  // Downtime hours per asset in the period (an open record counts to now), and reliability from breakdowns.
  const periodHours = days * 24;
  const perAsset = {};
  for (const d of downtime) {
    const start = d.startTime < since ? since : d.startTime;
    const hours = downtimeHours({ startTime: start, endTime: d.endTime, durationMinutes: d.startTime < since ? null : d.durationMinutes }, now);
    const a = (perAsset[d.assetId] = perAsset[d.assetId] || { asset: d.asset, hours: 0, breakdownHours: 0, events: 0, breakdowns: [] });
    a.hours += hours; a.events += 1;
    if (d.type === 'BREAKDOWN') { a.breakdowns.push({ ...d, startTime: start, durationMinutes: d.startTime < since ? null : d.durationMinutes }); a.breakdownHours += hours; }
  }
  const downtimeByAsset = Object.values(perAsset).map((a) => ({ asset: a.asset, hours: Math.round(a.hours * 10) / 10, events: a.events, ...reliability(a.breakdowns, periodHours) })).sort((x, y) => y.hours - x.hours);
  const allBreakdowns = Object.values(perAsset).flatMap((a) => a.breakdowns);
  const assetCount = await prisma.asset.count({ where: { isActive: true } });
  const fleet = reliability(allBreakdowns, periodHours * Math.max(1, assetCount));
  const repairHours = closedOrders.filter((o) => ['BREAKDOWN', 'CORRECTIVE'].includes(o.type) && o.actualHours != null).map((o) => Number(o.actualHours));
  const shapedParts = parts.map(shapePart);
  const lowStock = shapedParts.filter((p) => p.stockState === 'LOW' || p.stockState === 'OUT').sort((a, b) => a.quantityOnHand - b.quantityOnHand);
  const pmClosed = closedOrders.filter((o) => o.type === 'PM').length;
  res.json({
    periodDays: days,
    stats: {
      openWorkOrders: openOrders.length, emergency: byPriority.EMERGENCY, overduePMs: overduePMs.length, dueSoonPMs: dueSoon.length, activeSchedules: shaped.length,
      downtimeHours: Math.round(downtimeByAsset.reduce((t, a) => t + a.hours, 0) * 10) / 10, breakdowns: fleet.failures,
      mtbfHours: fleet.mtbfHours, mttrHours: fleet.mttrHours, avgWorkOrderRepairHours: repairHours.length ? Math.round((repairHours.reduce((t, x) => t + x, 0) / repairHours.length) * 10) / 10 : null,
      completedWorkOrders: closedOrders.length, pmCompleted: pmClosed,
      pmCompliance: pmClosed + overduePMs.length ? Math.round((pmClosed / (pmClosed + overduePMs.length)) * 100) : null,
      lowStockParts: lowStock.length, partsValue: Math.round(shapedParts.reduce((t, p) => t + p.stockValue, 0)),
    },
    byPriority, openOrders: openOrders.slice(0, 15), overduePMs: overduePMs.slice(0, 15), dueSoonPMs: dueSoon.slice(0, 15),
    downtimeByAsset: downtimeByAsset.slice(0, 15), lowStock: lowStock.slice(0, 15),
  });
}));

export default router;
