/**
 * Production quality: inspection plans, in-process inspections with their readings, mill and lab test
 * results, nonconformances (NCR) with material review board sign-off, SPC charts, traceability and the
 * quality dashboard. Mounted at /api/production-quality.
 *
 *   GET  /options                         lists the screens need (defect codes, work centers, active plans...)
 *   GET  /lookup?type=&q=                 find a job, stock item, heat, order or customer by number or name
 *
 *   GET  /plans   GET /plans/:id   POST /plans   PUT /plans/:id   POST /plans/:id/status   DELETE /plans/:id
 *   GET  /records GET /records/:id POST /records
 *   GET  /test-results   POST /test-results
 *
 *   GET  /ncrs    GET /ncrs/:id    POST /ncrs    PATCH /ncrs/:id
 *   POST /ncrs/:id/propose   a disposition is proposed and goes to the material review board
 *   POST /ncrs/:id/mrb       the board signs it off or sends it back (needs the right to release a quality hold)
 *   POST /ncrs/:id/close     POST /ncrs/:id/cancel
 *
 *   GET  /spc/series         every characteristic on every machine, with its state of control and Cpk
 *   GET  /spc/chart          one chart: points, limits (locked or from the baseline), rule violations, capability
 *   GET  /spc/limits/preview what locking would store   POST /spc/limits   lock them; again to recalculate   DELETE /spc/limits/:id
 *   GET  /spc/alerts         the stored rule violations, one row per machine's chart
 *   POST /spc/alerts/acknowledge                        with a note of what was found or done
 *   POST /spc/violations/:id/maintenance-order          a work order for the machine (POST /ncrs takes spcViolationId)
 *   POST /spc/scan           check every machine's chart now (the scheduled run does it each day)
 *   GET  /trace/search       GET /trace     everything that happened to a heat, stock item, job, order or customer
 *   GET  /dashboard
 *
 * Rules are in lib/qualityRules.js (plans, readings, the NCR's steps and what each does to the hold) and
 * lib/spc.js (charts). Material named on an NCR is held with lib/holds.js, the same hold every other
 * screen uses, so held material cannot be sold or shipped until the disposition says so.
 */
import { Router } from 'express';
import prisma from '../lib/db.js';
import { createNumbered, padded } from '../lib/numbering.js';
import { placeHold, releaseHold } from '../lib/holds.js';
import { can } from '../lib/roleStore.js';
import { DEFAULT_BASELINE, lockFrom } from '../lib/spc.js';
import { chartKey, chartOf, checkRecord, clearFeed, isDemoRecord, loadSeries, lockApi, locksFor, scanCharts } from '../services/spcWatch.js';
import {
  FREQUENCIES, STAGES, PLAN_STATUSES, DEFECT_CODES, NCR_SOURCES, SEVERITIES, NCR_STATUSES, DISPOSITIONS, COST_FIELDS,
  cleanPlan, judgeReading, sampleProblem, cleanCosts, costTotal, ncrMove, ncrEditable, holdEffect, releaseScope, firstPassYield,
} from '../lib/qualityRules.js';

const router = Router();
const num = (d) => (d === null || d === undefined ? null : Number(d));
const DAY = 86_400_000;

class Refuse extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const refuse = (status, message) => { throw new Refuse(status, message); };
const handle = (label, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error instanceof Refuse || error?.refuse) return res.status(error.status).json({ error: error.message });
    if (error?.name === 'OutsideBranch') return res.status(403).json({ error: error.message });
    if (error?.code === 'P2003' || error?.code === 'P2025' || error?.name === 'PrismaClientValidationError') return res.status(400).json({ error: 'A field is not valid' });
    console.error(`Production quality: ${label} failed:`, error);
    res.status(500).json({ error: `Failed to ${label}` });
  }
};

const paging = (req, fallback = 50, max = 200) => ({
  take: Math.min(Math.max(parseInt(req.query.limit, 10) || fallback, 1), max),
  skip: Math.max(parseInt(req.query.offset, 10) || 0, 0),
});
const days = (req, fallback, max = 366) => Math.min(Math.max(parseInt(req.query.days, 10) || fallback, 1), max);
const dateOrNull = (v) => { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; };
const oneOf = (value, allowed, what) => {
  const v = String(value || '').toUpperCase();
  if (!allowed.includes(v)) refuse(400, `${what} must be one of: ${allowed.join(', ')}`);
  return v;
};
const fullName = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email : null);

async function people(ids) {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Map();
  const rows = await prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, firstName: true, lastName: true, email: true } });
  return new Map(rows.map((u) => [u.id, fullName(u)]));
}
const byId = async (model, ids, select) => {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Map();
  const rows = await prisma[model].findMany({ where: { id: { in: wanted } }, select: { id: true, ...select } });
  return new Map(rows.map((r) => [r.id, r]));
};
const audit = (req, eventType, resourceType, resourceId, details) => prisma.auditLog.create({
  data: { category: 'WORKFLOW', eventType, action: eventType, userId: req.realUser?.id || req.user?.id || null, resourceType, resourceId, details },
}).catch((e) => console.error('Production quality: audit entry failed:', e?.message));

// ── Lists the screens need ───────────────────────────────────────────────────────────────────────
const pairs = (obj) => Object.entries(obj).map(([value, label]) => ({ value, label }));

router.get('/options', handle('load quality options', async (req, res) => {
  const [workCenters, plans, types] = await Promise.all([
    prisma.workCenter.findMany({ where: { isActive: true }, select: { id: true, code: true, name: true, type: true, locationId: true, location: { select: { name: true } } }, orderBy: [{ code: 'asc' }], take: 1000 }),
    prisma.inspectionPlan.findMany({ where: { status: 'ACTIVE' }, select: { id: true, planNumber: true, name: true, operationType: true }, orderBy: { planNumber: 'asc' } }),
    prisma.workCenterType.findMany({ where: { isActive: true }, select: { id: true, label: true }, orderBy: { label: 'asc' } }),
  ]);
  res.json({
    frequencies: pairs(FREQUENCIES), stages: pairs(STAGES), planStatuses: PLAN_STATUSES,
    defectCodes: pairs(DEFECT_CODES), sources: pairs(NCR_SOURCES), severities: SEVERITIES,
    ncrStatuses: pairs(NCR_STATUSES), dispositions: pairs(DISPOSITIONS),
    testTypes: ['CHEMISTRY', 'MECHANICAL', 'DIMENSIONAL', 'SURFACE', 'COATING', 'OTHER'],
    workCenters: workCenters.map((w) => ({ id: w.id, code: w.code, name: w.name, type: w.type, locationId: w.locationId, branch: w.location?.name || null })),
    operationTypes: types.map((t) => ({ value: t.id, label: t.label })),
    plans,
    canChange: can(req, 'quality:create') && can(req, 'quality:edit'),
    canSignMrb: can(req, 'jobs:releaseQualityHold'),
  });
}));

const LOOKUPS = ['job', 'coil', 'heat', 'order', 'customer'];
async function lookup(type, q, take = 50) { // the list opens with 50 showing and narrows as you type (owner, 2026-12-05)
  const contains = { contains: q, mode: 'insensitive' };
  if (type === 'job') {
    const rows = await prisma.job.findMany({
      where: q ? { jobNumber: contains } : {}, take, orderBy: { createdAt: 'desc' },
      select: { id: true, jobNumber: true, status: true, operationType: true, workCenterId: true, lengthIn: true, widthIn: true, thicknessIn: true, orderId: true,
        order: { select: { orderNumber: true, buyer: { select: { id: true, name: true } } } },
        orderLine: { select: { description: true, lengthIn: true, widthIn: true, thicknessIn: true } } },
    });
    return rows.map((j) => ({
      type, id: j.id, label: j.jobNumber, detail: [j.operationType, j.order?.orderNumber, j.order?.buyer?.name].filter(Boolean).join(' · '),
      status: j.status, operationType: j.operationType, workCenterId: j.workCenterId, orderId: j.orderId, customerId: j.order?.buyer?.id || null,
      lengthIn: num(j.lengthIn ?? j.orderLine?.lengthIn), widthIn: num(j.widthIn ?? j.orderLine?.widthIn), thicknessIn: num(j.thicknessIn ?? j.orderLine?.thicknessIn),
      description: j.orderLine?.description || null,
    }));
  }
  if (type === 'coil') {
    const rows = await prisma.coil.findMany({
      where: q ? { coilNumber: contains } : {}, take, orderBy: { createdAt: 'desc' },
      select: { id: true, coilNumber: true, status: true, heatId: true, heat: { select: { heatNumber: true } }, product: { select: { name: true } }, grade: { select: { name: true } } },
    });
    return rows.map((c) => ({ type, id: c.id, label: c.coilNumber, detail: [c.product?.name, c.grade?.name, c.heat ? `heat ${c.heat.heatNumber}` : null].filter(Boolean).join(' · '), status: c.status, heatId: c.heatId }));
  }
  if (type === 'heat') {
    const rows = await prisma.heat.findMany({ where: q ? { heatNumber: contains } : {}, take, orderBy: { castDate: 'desc' }, select: { id: true, heatNumber: true, grade: { select: { name: true } }, mill: { select: { name: true } } } });
    return rows.map((h) => ({ type, id: h.id, label: h.heatNumber, detail: [h.grade?.name, h.mill?.name].filter(Boolean).join(' · ') }));
  }
  if (type === 'order') {
    const rows = await prisma.order.findMany({ where: { orderType: 'SO', ...(q && { OR: [{ orderNumber: contains }, { poReference: contains }] }) }, take, orderBy: { createdAt: 'desc' }, select: { id: true, orderNumber: true, status: true, poReference: true, buyer: { select: { id: true, name: true } } } });
    return rows.map((o) => ({ type, id: o.id, label: o.orderNumber, detail: [o.buyer?.name, o.poReference ? `PO ${o.poReference}` : null].filter(Boolean).join(' · '), status: o.status, customerId: o.buyer?.id || null }));
  }
  const rows = await prisma.organization.findMany({ where: { type: { notIn: ['MILL', 'SERVICE_CENTER'] }, ...(q && { OR: [{ name: contains }, { code: contains }] }) }, take, orderBy: { name: 'asc' }, select: { id: true, name: true, code: true, city: true, state: true } });
  return rows.map((c) => ({ type: 'customer', id: c.id, label: c.name, detail: [c.code, [c.city, c.state].filter(Boolean).join(', ')].filter(Boolean).join(' · ') }));
}

router.get('/lookup', handle('look that up', async (req, res) => {
  const type = String(req.query.type || '').toLowerCase();
  if (!LOOKUPS.includes(type)) refuse(400, `type must be one of: ${LOOKUPS.join(', ')}`);
  res.json({ data: await lookup(type, String(req.query.q || '').trim().slice(0, 80)) });
}));

// ── Inspection plans ─────────────────────────────────────────────────────────────────────────────
const PLAN_INCLUDE = { characteristics: { orderBy: { sequence: 'asc' } }, _count: { select: { records: true } } };
const characteristicApi = (c) => ({
  id: c.id, sequence: c.sequence, name: c.name, unit: c.unit, basis: c.basis, nominal: num(c.nominal), lsl: num(c.lsl), usl: num(c.usl),
  sampleSize: c.sampleSize, frequency: c.frequency, frequencyN: c.frequencyN, gauge: c.gauge, isActive: c.isActive,
});
const planApi = (p) => ({
  id: p.id, planNumber: p.planNumber, name: p.name, operationType: p.operationType, description: p.description, productId: p.productId, gradeId: p.gradeId,
  status: p.status, revision: p.revision, createdAt: p.createdAt, updatedAt: p.updatedAt, recordCount: p._count?.records ?? 0,
  characteristics: (p.characteristics || []).filter((c) => c.isActive).map(characteristicApi),
});

router.get('/plans', handle('fetch inspection plans', async (req, res) => {
  const where = {};
  if (req.query.status) where.status = oneOf(req.query.status, PLAN_STATUSES, 'status');
  if (req.query.operationType) where.operationType = String(req.query.operationType).toUpperCase();
  if (req.query.q) where.OR = [{ name: { contains: String(req.query.q), mode: 'insensitive' } }, { planNumber: { contains: String(req.query.q), mode: 'insensitive' } }];
  const rows = await prisma.inspectionPlan.findMany({ where, include: PLAN_INCLUDE, orderBy: { planNumber: 'asc' }, take: 500 });
  res.json({ data: rows.map(planApi) });
}));

router.get('/plans/:id', handle('fetch inspection plan', async (req, res) => {
  const plan = await prisma.inspectionPlan.findUnique({ where: { id: req.params.id }, include: PLAN_INCLUDE });
  if (!plan) refuse(404, 'Inspection plan not found');
  res.json(planApi(plan));
}));

const characteristicData = (c, i) => ({ sequence: i + 1, name: c.name, unit: c.unit, basis: c.basis, nominal: c.nominal, lsl: c.lsl, usl: c.usl, sampleSize: c.sampleSize, frequency: c.frequency, frequencyN: c.frequencyN, gauge: c.gauge, isActive: true });

router.post('/plans', handle('create inspection plan', async (req, res) => {
  const clean = cleanPlan(req.body || {});
  if (clean.error) refuse(400, clean.error);
  const p = clean.value;
  const plan = await createNumbered({
    count: () => prisma.inspectionPlan.count(),
    format: padded('IP', 4),
    create: (planNumber) => prisma.inspectionPlan.create({
      data: { planNumber, name: p.name, operationType: p.operationType, description: p.description, productId: p.productId, gradeId: p.gradeId, status: 'ACTIVE', createdById: req.user.id, characteristics: { create: p.characteristics.map(characteristicData) } },
      include: PLAN_INCLUDE,
    }),
  });
  await audit(req, 'INSPECTION_PLAN_CREATED', 'InspectionPlan', plan.id, { planNumber: plan.planNumber, name: plan.name });
  res.status(201).json(planApi(plan));
}));

router.put('/plans/:id', handle('save inspection plan', async (req, res) => {
  const clean = cleanPlan(req.body || {});
  if (clean.error) refuse(400, clean.error);
  const p = clean.value;
  const plan = await prisma.$transaction(async (tx) => {
    const found = await tx.inspectionPlan.findUnique({ where: { id: req.params.id }, include: { characteristics: { include: { _count: { select: { measurements: true } } } } } });
    if (!found) refuse(404, 'Inspection plan not found');
    const existing = new Map(found.characteristics.map((c) => [c.id, c]));
    const kept = new Set();
    for (let i = 0; i < p.characteristics.length; i++) {
      const c = p.characteristics[i];
      const data = characteristicData(c, i);
      if (c.id) {
        if (!existing.has(c.id)) refuse(400, `"${c.name}" does not belong to this plan`);
        kept.add(c.id);
        await tx.inspectionCharacteristic.update({ where: { id: c.id }, data });
      } else {
        await tx.inspectionCharacteristic.create({ data: { ...data, planId: found.id } });
      }
    }
    // A characteristic that already has readings keeps them: it is switched off, not deleted.
    for (const c of found.characteristics) {
      if (kept.has(c.id) || !c.isActive) continue;
      if (c._count.measurements) await tx.inspectionCharacteristic.update({ where: { id: c.id }, data: { isActive: false } });
      else await tx.inspectionCharacteristic.delete({ where: { id: c.id } });
    }
    return tx.inspectionPlan.update({
      where: { id: found.id },
      data: { name: p.name, operationType: p.operationType, description: p.description, productId: p.productId, gradeId: p.gradeId, revision: { increment: 1 } },
      include: PLAN_INCLUDE,
    });
  });
  await audit(req, 'INSPECTION_PLAN_CHANGED', 'InspectionPlan', plan.id, { planNumber: plan.planNumber, revision: plan.revision });
  res.json(planApi(plan));
}));

router.post('/plans/:id/status', handle('change the plan', async (req, res) => {
  const status = oneOf(req.body?.status, PLAN_STATUSES, 'status');
  const found = await prisma.inspectionPlan.findUnique({ where: { id: req.params.id }, select: { id: true, status: true } });
  if (!found) refuse(404, 'Inspection plan not found');
  const plan = await prisma.inspectionPlan.update({ where: { id: found.id }, data: { status }, include: PLAN_INCLUDE });
  await audit(req, 'INSPECTION_PLAN_STATUS', 'InspectionPlan', plan.id, { planNumber: plan.planNumber, from: found.status, to: status });
  res.json(planApi(plan));
}));

router.delete('/plans/:id', handle('delete inspection plan', async (req, res) => {
  const found = await prisma.inspectionPlan.findUnique({ where: { id: req.params.id }, include: { _count: { select: { records: true } } } });
  if (!found) refuse(404, 'Inspection plan not found');
  if (found._count.records) refuse(409, `${found.planNumber} has ${found._count.records} inspection${found._count.records === 1 ? '' : 's'} recorded against it. Retire it instead.`);
  await prisma.inspectionPlan.delete({ where: { id: found.id } });
  await audit(req, 'INSPECTION_PLAN_DELETED', 'InspectionPlan', found.id, { planNumber: found.planNumber, name: found.name });
  res.json({ deleted: true });
}));

// ── Inspection records ───────────────────────────────────────────────────────────────────────────
const RECORD_INCLUDE = {
  plan: { select: { id: true, planNumber: true, name: true, operationType: true } },
  measurements: { orderBy: [{ characteristicId: 'asc' }, { sampleNo: 'asc' }], include: { characteristic: true } },
};

async function recordsApi(rows) {
  const [jobs, centers, coils, heats, names, ncrs] = await Promise.all([
    byId('job', rows.map((r) => r.jobId), { jobNumber: true, order: { select: { orderNumber: true, buyer: { select: { name: true } } } } }),
    byId('workCenter', rows.map((r) => r.workCenterId), { code: true, name: true }),
    byId('coil', rows.map((r) => r.coilId), { coilNumber: true }),
    byId('heat', rows.map((r) => r.heatId), { heatNumber: true }),
    people(rows.map((r) => r.inspectedById)),
    byId('nonconformance', rows.map((r) => r.ncrId), { ncrNumber: true, status: true }),
  ]);
  return rows.map((r) => {
    const groups = new Map();
    for (const m of r.measurements || []) {
      if (!groups.has(m.characteristicId)) groups.set(m.characteristicId, { characteristic: characteristicApi(m.characteristic), target: num(m.target), readings: [] });
      groups.get(m.characteristicId).readings.push({ sampleNo: m.sampleNo, reading: num(m.reading), value: num(m.value), inSpec: m.inSpec });
    }
    const job = jobs.get(r.jobId);
    return {
      id: r.id, recordNumber: r.recordNumber, demo: isDemoRecord(r.id), stage: r.stage, result: r.result, inspectedAt: r.inspectedAt, pieceNumber: r.pieceNumber, notes: r.notes,
      plan: r.plan, planRevision: r.planRevision,
      job: job ? { id: job.id, jobNumber: job.jobNumber, orderNumber: job.order?.orderNumber || null, customer: job.order?.buyer?.name || null } : null,
      workCenter: centers.get(r.workCenterId) || null, coil: coils.get(r.coilId) || null, heat: heats.get(r.heatId) || null,
      inspector: names.get(r.inspectedById) || null, ncr: ncrs.get(r.ncrId) || null,
      readingCount: (r.measurements || []).length, outOfSpec: (r.measurements || []).filter((m) => !m.inSpec).length,
      characteristics: [...groups.values()].sort((a, b) => a.characteristic.sequence - b.characteristic.sequence),
    };
  });
}

router.get('/records', handle('fetch inspections', async (req, res) => {
  const { take, skip } = paging(req);
  const where = {};
  if (req.query.result) where.result = oneOf(req.query.result, ['PASS', 'FAIL'], 'result');
  if (req.query.stage) where.stage = oneOf(req.query.stage, Object.keys(STAGES), 'stage');
  for (const f of ['workCenterId', 'planId', 'jobId', 'coilId']) if (req.query[f]) where[f] = String(req.query[f]);
  const from = dateOrNull(req.query.from); const to = dateOrNull(req.query.to);
  if (from || to) where.inspectedAt = { ...(from && { gte: from }), ...(to && { lt: new Date(to.getTime() + DAY) }) };
  const q = String(req.query.q || '').trim();
  if (q) {
    const jobs = await prisma.job.findMany({ where: { jobNumber: { contains: q, mode: 'insensitive' } }, select: { id: true }, take: 200 });
    where.OR = [{ recordNumber: { contains: q, mode: 'insensitive' } }, ...(jobs.length ? [{ jobId: { in: jobs.map((j) => j.id) } }] : [])];
  }
  const [rows, total, passed] = await Promise.all([
    prisma.inspectionRecord.findMany({ where, take, skip, orderBy: [{ inspectedAt: 'desc' }, { recordNumber: 'desc' }], include: RECORD_INCLUDE }),
    prisma.inspectionRecord.count({ where }),
    prisma.inspectionRecord.count({ where: { ...where, result: 'PASS' } }),
  ]);
  res.json({ data: await recordsApi(rows), meta: { total, limit: take, offset: skip, passed, failed: total - passed, firstPassYield: firstPassYield(passed, total) } });
}));

router.get('/records/:id', handle('fetch inspection', async (req, res) => {
  const row = await prisma.inspectionRecord.findUnique({ where: { id: req.params.id }, include: RECORD_INCLUDE });
  if (!row) refuse(404, 'Inspection not found');
  res.json((await recordsApi([row]))[0]);
}));

router.post('/records', handle('save inspection', async (req, res) => {
  const body = req.body || {};
  const plan = await prisma.inspectionPlan.findUnique({ where: { id: String(body.planId || '') }, include: { characteristics: { where: { isActive: true }, orderBy: { sequence: 'asc' } } } });
  if (!plan) refuse(400, 'Choose an inspection plan');
  if (plan.status !== 'ACTIVE') refuse(409, `${plan.planNumber} is ${plan.status.toLowerCase()} and cannot be inspected against`);
  const stage = oneOf(body.stage || 'IN_PROCESS', Object.keys(STAGES), 'stage');
  const [job, center, coil] = await Promise.all([
    body.jobId ? prisma.job.findUnique({ where: { id: String(body.jobId) }, select: { id: true, jobNumber: true, workCenterId: true, order: { select: { locationId: true } } } }) : null,
    body.workCenterId ? prisma.workCenter.findUnique({ where: { id: String(body.workCenterId) }, select: { id: true, locationId: true } }) : null,
    body.coilId ? prisma.coil.findUnique({ where: { id: String(body.coilId) }, select: { id: true, heatId: true, locationId: true } }) : null,
  ]);
  if (body.jobId && !job) refuse(404, 'Job not found');
  if (body.workCenterId && !center) refuse(404, 'Work center not found');
  if (body.coilId && !coil) refuse(404, 'Stock item not found');
  let pieceNumber = null;
  if (body.pieceNumber !== undefined && body.pieceNumber !== null && body.pieceNumber !== '') {
    pieceNumber = Number(body.pieceNumber);
    if (!Number.isInteger(pieceNumber) || pieceNumber < 1) refuse(400, 'The piece number is a whole number from 1');
  }
  let inspectedAt = new Date();
  if (body.inspectedAt) {
    inspectedAt = dateOrNull(body.inspectedAt);
    if (!inspectedAt) refuse(400, 'The inspection time is not a date');
    if (inspectedAt.getTime() > Date.now() + 5 * 60_000) refuse(400, 'An inspection cannot be dated in the future');
  }

  const given = new Map((Array.isArray(body.readings) ? body.readings : []).map((r) => [r?.characteristicId, r]));
  for (const id of given.keys()) if (!plan.characteristics.some((c) => c.id === id)) refuse(400, 'A reading is for a characteristic that is not on this plan');
  const measurements = []; const failures = [];
  for (const c of plan.characteristics) {
    const entry = given.get(c.id);
    const values = (Array.isArray(entry?.values) ? entry.values : []).filter((v) => v !== '' && v !== null && v !== undefined);
    const problem = sampleProblem(c, values.length);
    if (problem) refuse(400, problem);
    values.forEach((reading, i) => {
      const judged = judgeReading(c, reading, entry.target);
      if (judged.error) refuse(400, judged.error);
      measurements.push({ characteristicId: c.id, sampleNo: i + 1, reading: Number(reading), target: c.basis === 'DEVIATION' ? Number(entry.target) : null, value: judged.value, inSpec: judged.inSpec });
      if (!judged.inSpec) failures.push({ characteristicId: c.id, name: c.name, sampleNo: i + 1, reading: Number(reading), value: judged.value, unit: c.unit });
    });
  }
  if (!measurements.length) refuse(400, 'Enter at least one reading');

  const row = await createNumbered({
    count: () => prisma.inspectionRecord.count(),
    format: padded('IR', 6),
    create: (recordNumber) => prisma.inspectionRecord.create({
      data: {
        recordNumber, planId: plan.id, planRevision: plan.revision, stage, jobId: job?.id || null,
        workCenterId: center?.id || job?.workCenterId || null,
        locationId: center?.locationId || job?.order?.locationId || coil?.locationId || req.user.homeLocationId || null,
        coilId: coil?.id || null, heatId: coil?.heatId || null, pieceNumber, result: failures.length ? 'FAIL' : 'PASS',
        inspectedById: req.user.id, inspectedAt, notes: String(body.notes || '').trim().slice(0, 2000) || null,
        measurements: { create: measurements },
      },
      include: RECORD_INCLUDE,
    }),
  });
  await audit(req, 'INSPECTION_RECORDED', 'InspectionRecord', row.id, { recordNumber: row.recordNumber, result: row.result, plan: plan.planNumber, job: job?.jobNumber || null, outOfSpec: failures.length });
  // The readings go on their machine's control chart at once: a rule they break is stored and alerted on.
  // The inspection is saved whatever happens here, so a failure is logged and not passed on.
  const spc = await checkRecord(row.id).catch((error) => { console.error('Production quality: SPC check failed:', error?.message); return null; });
  const chars = new Map(plan.characteristics.map((c) => [c.id, c.name]));
  res.status(201).json({
    ...(await recordsApi([row]))[0], failures,
    spcViolations: spc ? spc.stored.map((v) => ({ characteristicId: v.characteristicId, characteristic: chars.get(v.characteristicId) || null, chart: v.chart, rule: v.rule, value: Number(v.value) })) : null,
  });
}));

// ── Mill and lab test results (TestResult) ───────────────────────────────────────────────────────
const TEST_TYPES = ['CHEMISTRY', 'MECHANICAL', 'DIMENSIONAL', 'SURFACE', 'COATING', 'OTHER'];
const testApi = (t) => ({
  id: t.id, testType: t.testType, testDate: t.testDate, passFail: t.passFail, certNumber: t.certNumber, labId: t.labId, notes: t.notes,
  results: Array.isArray(t.results) ? t.results : Object.entries(t.results || {}).map(([name, value]) => ({ name, value: value?.value ?? value, unit: value?.unit ?? null, min: value?.min ?? null, max: value?.max ?? null })),
  heat: t.heat ? { id: t.heat.id, heatNumber: t.heat.heatNumber, grade: t.heat.grade?.name || null } : null,
  coil: t.coil ? { id: t.coil.id, coilNumber: t.coil.coilNumber } : null,
  testedBy: fullName(t.testedBy),
});
const TEST_INCLUDE = { heat: { select: { id: true, heatNumber: true, grade: { select: { name: true } } } }, coil: { select: { id: true, coilNumber: true } }, testedBy: { select: { firstName: true, lastName: true, email: true } } };

router.get('/test-results', handle('fetch test results', async (req, res) => {
  const { take, skip } = paging(req);
  const where = {};
  if (req.query.heatId) where.heatId = String(req.query.heatId);
  if (req.query.testType) where.testType = oneOf(req.query.testType, TEST_TYPES, 'testType');
  if (req.query.passFail) where.passFail = oneOf(req.query.passFail, ['PASS', 'FAIL', 'CONDITIONAL'], 'passFail');
  const q = String(req.query.q || '').trim();
  if (q) where.OR = [{ heat: { heatNumber: { contains: q, mode: 'insensitive' } } }, { certNumber: { contains: q, mode: 'insensitive' } }, { coil: { coilNumber: { contains: q, mode: 'insensitive' } } }];
  const [rows, total] = await Promise.all([
    prisma.testResult.findMany({ where, take, skip, orderBy: [{ testDate: 'desc' }, { createdAt: 'desc' }], include: TEST_INCLUDE }),
    prisma.testResult.count({ where }),
  ]);
  res.json({ data: rows.map(testApi), meta: { total, limit: take, offset: skip } });
}));

router.post('/test-results', handle('save test result', async (req, res) => {
  const body = req.body || {};
  const testType = oneOf(body.testType, TEST_TYPES, 'testType');
  const coil = body.coilId ? await prisma.coil.findUnique({ where: { id: String(body.coilId) }, select: { id: true, heatId: true } }) : null;
  if (body.coilId && !coil) refuse(404, 'Stock item not found');
  const heatId = body.heatId ? String(body.heatId) : coil?.heatId;
  if (!heatId) refuse(400, 'Choose the heat the test belongs to');
  const heat = await prisma.heat.findUnique({ where: { id: heatId }, select: { id: true } });
  if (!heat) refuse(404, 'Heat not found');
  if (coil && coil.heatId !== heat.id) refuse(409, 'That stock item is not from this heat');
  const testDate = body.testDate ? dateOrNull(body.testDate) : new Date();
  if (!testDate) refuse(400, 'The test date is not a date');
  if (testDate.getTime() > Date.now() + DAY) refuse(400, 'A test cannot be dated in the future');
  if (!Array.isArray(body.results) || !body.results.length) refuse(400, 'Enter at least one result');
  if (body.results.length > 60) refuse(400, 'A test holds at most 60 results');
  const seen = new Set();
  const results = body.results.map((r, i) => {
    const name = String(r?.name || '').trim().slice(0, 60);
    if (!name) refuse(400, `Result ${i + 1}: say what was measured`);
    if (seen.has(name.toLowerCase())) refuse(400, `"${name}" is listed twice`);
    seen.add(name.toLowerCase());
    const value = Number(r.value);
    if (r.value === '' || r.value === null || r.value === undefined || !Number.isFinite(value)) refuse(400, `${name}: the result is not a number`);
    const limit = (v, what) => { if (v === '' || v === null || v === undefined) return null; const n = Number(v); if (!Number.isFinite(n)) refuse(400, `${name}: the ${what} is not a number`); return n; };
    const min = limit(r.min, 'minimum'); const max = limit(r.max, 'maximum');
    if (min !== null && max !== null && min > max) refuse(400, `${name}: the minimum is above the maximum`);
    return { name, value, unit: String(r.unit || '').trim().slice(0, 20) || null, min, max, pass: (min === null || value >= min) && (max === null || value <= max) };
  });
  const allPass = results.every((r) => r.pass);
  // The verdict follows the limits. A person may only make it stricter or mark it conditional, never pass a failed reading.
  let passFail = allPass ? 'PASS' : 'FAIL';
  if (body.passFail) {
    const asked = oneOf(body.passFail, ['PASS', 'FAIL', 'CONDITIONAL'], 'passFail');
    if (asked === 'PASS' && !allPass) refuse(409, `This test cannot be passed: ${results.filter((r) => !r.pass).map((r) => r.name).join(', ')} ${results.filter((r) => !r.pass).length === 1 ? 'is' : 'are'} outside the limits. Record it as failed or conditional.`);
    passFail = asked;
  }
  const row = await prisma.testResult.create({
    data: {
      heatId: heat.id, coilId: coil?.id || null, testType, testDate, results, passFail,
      certNumber: String(body.certNumber || '').trim().slice(0, 80) || null, labId: String(body.labId || '').trim().slice(0, 120) || null,
      notes: String(body.notes || '').trim().slice(0, 2000) || null, testedById: req.user.id,
    },
    include: TEST_INCLUDE,
  });
  await audit(req, 'TEST_RESULT_RECORDED', 'TestResult', row.id, { heat: row.heat?.heatNumber, testType, passFail });
  res.status(201).json(testApi(row));
}));

// ── Nonconformances ──────────────────────────────────────────────────────────────────────────────
const OPEN_NCR = ['OPEN', 'MRB_REVIEW', 'DISPOSITIONED'];
const costsOf = (n) => Object.fromEntries([...COST_FIELDS, 'costTotal'].map((f) => [f, num(n[f]) || 0]));

async function ncrsApi(rows, { detail = false } = {}) {
  const [jobs, coils, heats, orders, customers, centers, names, holds, records] = await Promise.all([
    byId('job', rows.map((r) => r.jobId), { jobNumber: true, status: true }),
    byId('coil', rows.map((r) => r.coilId), { coilNumber: true, status: true }),
    byId('heat', rows.map((r) => r.heatId), { heatNumber: true }),
    byId('order', rows.map((r) => r.orderId), { orderNumber: true }),
    byId('organization', rows.map((r) => r.customerId), { name: true }),
    byId('workCenter', rows.map((r) => r.workCenterId), { code: true, name: true }),
    people(rows.flatMap((r) => [r.raisedById, r.proposedById, r.mrbById, r.closedById])),
    byId('qCHold', rows.map((r) => r.qcHoldId), { status: true, holdType: true, holdDate: true, resolvedDate: true, disposition: true }),
    byId('inspectionRecord', rows.map((r) => r.inspectionRecordId), { recordNumber: true }),
  ]);
  const history = detail && rows.length ? await prisma.auditLog.findMany({ where: { resourceType: 'Nonconformance', resourceId: { in: rows.map((r) => r.id) } }, orderBy: { timestamp: 'asc' }, select: { resourceId: true, eventType: true, timestamp: true, userId: true, details: true } }) : [];
  const historyNames = history.length ? await people(history.map((h) => h.userId)) : new Map();
  return rows.map((n) => ({
    id: n.id, ncrNumber: n.ncrNumber, source: n.source, status: n.status, severity: n.severity, defectCode: n.defectCode, defect: DEFECT_CODES[n.defectCode] || n.defectCode,
    title: n.title, description: n.description, qtyAffected: num(n.qtyAffected), unit: n.unit,
    job: jobs.get(n.jobId) || null, coil: coils.get(n.coilId) || null, heat: heats.get(n.heatId) || null, order: orders.get(n.orderId) || null,
    customer: customers.get(n.customerId) || null, workCenter: centers.get(n.workCenterId) || null, inspection: records.get(n.inspectionRecordId) || null,
    disposition: n.disposition, dispositionNotes: n.dispositionNotes, proposedBy: names.get(n.proposedById) || null, proposedAt: n.proposedAt,
    mrbBy: names.get(n.mrbById) || null, mrbAt: n.mrbAt, mrbNotes: n.mrbNotes,
    ...costsOf(n), rootCause: n.rootCause, correctiveAction: n.correctiveAction, carReference: n.carReference,
    hold: holds.get(n.qcHoldId) || null,
    raisedBy: names.get(n.raisedById) || null, raisedAt: n.raisedAt, closedBy: names.get(n.closedById) || null, closedAt: n.closedAt, closeNotes: n.closeNotes,
    ageDays: Math.max(Math.floor(((n.closedAt || new Date()).getTime() - n.raisedAt.getTime()) / DAY), 0),
    ...(detail && { history: history.filter((h) => h.resourceId === n.id).map((h) => ({ event: h.eventType, at: h.timestamp, by: historyNames.get(h.userId) || null, details: h.details })) }),
  }));
}

router.get('/ncrs', handle('fetch NCRs', async (req, res) => {
  const { take, skip } = paging(req);
  const where = {};
  if (req.query.status === 'ALL_OPEN') where.status = { in: OPEN_NCR };
  else if (req.query.status) where.status = oneOf(req.query.status, Object.keys(NCR_STATUSES), 'status');
  if (req.query.source) where.source = oneOf(req.query.source, Object.keys(NCR_SOURCES), 'source');
  if (req.query.severity) where.severity = oneOf(req.query.severity, SEVERITIES, 'severity');
  if (req.query.defectCode) where.defectCode = oneOf(req.query.defectCode, Object.keys(DEFECT_CODES), 'defectCode');
  for (const f of ['workCenterId', 'jobId', 'coilId', 'heatId', 'orderId', 'customerId']) if (req.query[f]) where[f] = String(req.query[f]);
  const q = String(req.query.q || '').trim();
  if (q) {
    const contains = { contains: q, mode: 'insensitive' };
    const [jobs, coils, customers] = await Promise.all([
      prisma.job.findMany({ where: { jobNumber: contains }, select: { id: true }, take: 100 }),
      prisma.coil.findMany({ where: { coilNumber: contains }, select: { id: true }, take: 100 }),
      prisma.organization.findMany({ where: { name: contains }, select: { id: true }, take: 100 }),
    ]);
    where.OR = [
      { ncrNumber: contains }, { title: contains }, { description: contains },
      ...(jobs.length ? [{ jobId: { in: jobs.map((x) => x.id) } }] : []),
      ...(coils.length ? [{ coilId: { in: coils.map((x) => x.id) } }] : []),
      ...(customers.length ? [{ customerId: { in: customers.map((x) => x.id) } }] : []),
    ];
  }
  const [rows, total, byStatus, openCost] = await Promise.all([
    prisma.nonconformance.findMany({ where, take, skip, orderBy: [{ raisedAt: 'desc' }, { ncrNumber: 'desc' }] }),
    prisma.nonconformance.count({ where }),
    prisma.nonconformance.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.nonconformance.aggregate({ where: { status: { in: OPEN_NCR } }, _sum: { costTotal: true } }),
  ]);
  const counts = Object.fromEntries(Object.keys(NCR_STATUSES).map((s) => [s, 0]));
  for (const g of byStatus) counts[g.status] = g._count._all;
  res.json({ data: await ncrsApi(rows), meta: { total, limit: take, offset: skip }, summary: { counts, open: OPEN_NCR.reduce((s, k) => s + counts[k], 0), openCost: num(openCost._sum.costTotal) || 0 } });
}));

router.get('/ncrs/:id', handle('fetch NCR', async (req, res) => {
  const row = await prisma.nonconformance.findUnique({ where: { id: req.params.id } });
  if (!row) refuse(404, 'NCR not found');
  res.json((await ncrsApi([row], { detail: true }))[0]);
}));

const qtyOrNull = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) refuse(400, 'The quantity affected must be more than zero');
  return n;
};
const cleanText = (v, max) => String(v ?? '').trim().slice(0, max) || null;

/** Puts the NCR's material on hold. An item already on hold gets a second hold row for this NCR. */
async function holdFor(tx, ncr, coilId, userId) {
  const reason = `${ncr.ncrNumber}: ${ncr.title}`;
  const coil = await tx.coil.findUnique({ where: { id: coilId }, select: { status: true } });
  if (!coil) refuse(404, 'Stock item not found');
  if (['SHIPPED', 'CONSUMED'].includes(coil.status)) return null; // nothing left on the floor to hold
  const hold = coil.status === 'HOLD'
    ? await tx.qCHold.create({ data: { coilId, holdType: 'QUALITY', holdReason: reason, holdById: userId } })
    : await placeHold(tx, { coilId, holdType: 'QUALITY', reason, userId });
  await tx.qCHold.update({ where: { id: hold.id }, data: { ncrId: ncr.id } });
  return hold;
}

/** Releases the NCR's hold, leaving the item held when something else also holds it. Returns what was done. */
async function releaseFor(tx, ncr, userId, notes, disposition = 'USE_AS_IS') {
  if (!ncr.coilId) return 'NONE';
  const active = await tx.qCHold.findMany({ where: { coilId: ncr.coilId, status: 'ACTIVE' }, select: { id: true, ncrId: true } });
  const scope = releaseScope(active, ncr.id);
  if (scope === 'NONE') return scope;
  const mine = active.filter((h) => h.ncrId === ncr.id).map((h) => h.id);
  if (scope === 'ITEM') await releaseHold(tx, { coilId: ncr.coilId, notes, userId });
  await tx.qCHold.updateMany({ where: { id: { in: mine } }, data: { status: 'RELEASED', disposition, resolvedDate: new Date(), resolvedById: userId, resolutionNotes: notes } });
  return scope;
}

router.post('/ncrs', handle('raise NCR', async (req, res) => {
  const body = req.body || {};
  const source = oneOf(body.source, Object.keys(NCR_SOURCES), 'source');
  const severity = oneOf(body.severity || 'MINOR', SEVERITIES, 'severity');
  const defectCode = oneOf(body.defectCode, Object.keys(DEFECT_CODES), 'defectCode');
  const title = cleanText(body.title, 200);
  if (!title) refuse(400, 'Say in a few words what is wrong');
  const costs = cleanCosts(body);
  if (costs.error) refuse(400, costs.error);
  const qtyAffected = qtyOrNull(body.qtyAffected);

  const record = body.inspectionRecordId ? await prisma.inspectionRecord.findUnique({ where: { id: String(body.inspectionRecordId) } }) : null;
  if (body.inspectionRecordId && !record) refuse(404, 'Inspection not found');
  if (record?.ncrId) refuse(409, 'That inspection already has an NCR');
  const jobId = body.jobId || record?.jobId || null;
  const coilId = body.coilId || record?.coilId || null;
  const [job, coil, order, center] = await Promise.all([
    jobId ? prisma.job.findUnique({ where: { id: String(jobId) }, select: { id: true, orderId: true, workCenterId: true, order: { select: { buyerId: true, locationId: true } } } }) : null,
    coilId ? prisma.coil.findUnique({ where: { id: String(coilId) }, select: { id: true, heatId: true, locationId: true } }) : null,
    body.orderId ? prisma.order.findUnique({ where: { id: String(body.orderId) }, select: { id: true, buyerId: true, locationId: true } }) : null,
    (body.workCenterId || record?.workCenterId) ? prisma.workCenter.findUnique({ where: { id: String(body.workCenterId || record.workCenterId) }, select: { id: true, locationId: true } }) : null,
  ]);
  if (jobId && !job) refuse(404, 'Job not found');
  if (coilId && !coil) refuse(404, 'Stock item not found');
  if (body.orderId && !order) refuse(404, 'Order not found');
  if (body.workCenterId && !center) refuse(404, 'Work center not found');
  const heatId = body.heatId || coil?.heatId || record?.heatId || null;
  if (body.heatId && !(await prisma.heat.findUnique({ where: { id: String(body.heatId) }, select: { id: true } }))) refuse(404, 'Heat not found');
  const customerId = body.customerId || order?.buyerId || job?.order?.buyerId || null;
  if (body.customerId && !(await prisma.organization.findUnique({ where: { id: String(body.customerId) }, select: { id: true } }))) refuse(404, 'Customer not found');
  if (source === 'CUSTOMER' && !customerId) refuse(400, 'A customer NCR names the customer or the order');
  // Raised from an SPC alert: the NCR answers every unanswered violation of that machine's chart.
  const violation = body.spcViolationId ? await prisma.spcViolation.findUnique({ where: { id: String(body.spcViolationId) } }) : null;
  if (body.spcViolationId && !violation) refuse(404, 'Alert not found');
  if (violation?.ncrId) refuse(409, 'That alert already has an NCR');

  const data = {
    source, severity, defectCode, title, description: cleanText(body.description, 4000), qtyAffected, unit: cleanText(body.unit, 10) || 'EA',
    jobId: job?.id || null, coilId: coil?.id || null, heatId, orderId: order?.id || job?.orderId || null, customerId,
    workCenterId: center?.id || job?.workCenterId || null,
    locationId: center?.locationId || coil?.locationId || order?.locationId || job?.order?.locationId || record?.locationId || req.user.homeLocationId || null,
    inspectionRecordId: record?.id || null, carReference: cleanText(body.carReference, 80),
    ...costs.value, raisedById: req.user.id,
  };
  data.costTotal = costTotal(data);
  const wantsHold = body.placeHold !== false && Boolean(coil);
  let held = false;
  const ncr = await createNumbered({
    count: () => prisma.nonconformance.count(),
    format: padded('NCR', 5),
    create: (ncrNumber) => prisma.$transaction(async (tx) => {
      const made = await tx.nonconformance.create({ data: { ...data, ncrNumber } });
      if (record) await tx.inspectionRecord.update({ where: { id: record.id }, data: { ncrId: made.id } });
      if (violation) {
        await tx.spcViolation.updateMany({ where: { OR: [{ id: violation.id }, { characteristicId: violation.characteristicId, workCenterKey: violation.workCenterKey, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, ncrId: null, maintenanceOrderId: null }] }, data: { ncrId: made.id, status: 'ACTIONED' } });
      }
      if (!wantsHold) return made;
      const hold = await holdFor(tx, made, coil.id, req.user.id);
      held = Boolean(hold);
      return hold ? tx.nonconformance.update({ where: { id: made.id }, data: { qcHoldId: hold.id } }) : made;
    }),
  });
  if (violation) await clearFeed(violation.characteristicId, violation.workCenterId, req.user.id).catch(() => 0);
  await audit(req, 'NCR_RAISED', 'Nonconformance', ncr.id, { ncrNumber: ncr.ncrNumber, source, defectCode, held, spcViolationId: violation?.id || null });
  res.status(201).json({ ...(await ncrsApi([ncr], { detail: true }))[0], held });
}));

router.patch('/ncrs/:id', handle('save NCR', async (req, res) => {
  const body = req.body || {};
  const found = await prisma.nonconformance.findUnique({ where: { id: req.params.id } });
  if (!found) refuse(404, 'NCR not found');
  if (!ncrEditable(found.status)) refuse(409, `This NCR is ${NCR_STATUSES[found.status].toLowerCase()} and cannot be changed`);
  const data = {};
  if (body.title !== undefined) { data.title = cleanText(body.title, 200); if (!data.title) refuse(400, 'Say in a few words what is wrong'); }
  if (body.description !== undefined) data.description = cleanText(body.description, 4000);
  if (body.severity !== undefined) data.severity = oneOf(body.severity, SEVERITIES, 'severity');
  if (body.defectCode !== undefined) data.defectCode = oneOf(body.defectCode, Object.keys(DEFECT_CODES), 'defectCode');
  if (body.qtyAffected !== undefined) data.qtyAffected = qtyOrNull(body.qtyAffected);
  if (body.unit !== undefined) data.unit = cleanText(body.unit, 10) || 'EA';
  if (body.rootCause !== undefined) data.rootCause = cleanText(body.rootCause, 4000);
  if (body.correctiveAction !== undefined) data.correctiveAction = cleanText(body.correctiveAction, 4000);
  if (body.carReference !== undefined) data.carReference = cleanText(body.carReference, 80);
  const costs = cleanCosts(body);
  if (costs.error) refuse(400, costs.error);
  Object.assign(data, costs.value);
  if (Object.keys(costs.value).length) data.costTotal = costTotal({ ...found, ...costs.value });
  if (!Object.keys(data).length) refuse(400, 'Nothing to change');
  const ncr = await prisma.nonconformance.update({ where: { id: found.id }, data });
  await audit(req, 'NCR_CHANGED', 'Nonconformance', ncr.id, { ncrNumber: ncr.ncrNumber, fields: Object.keys(data) });
  res.json((await ncrsApi([ncr], { detail: true }))[0]);
}));

/** One step of the NCR's life, claimed so that two people pressing at once cannot both win. */
async function step(req, action, build) {
  const result = await prisma.$transaction(async (tx) => {
    const found = await tx.nonconformance.findUnique({ where: { id: req.params.id } });
    if (!found) refuse(404, 'NCR not found');
    const move = ncrMove(found.status, action);
    if (move.error) refuse(409, move.error);
    const { data, after } = await build(found, tx);
    const claimed = await tx.nonconformance.updateMany({ where: { id: found.id, status: found.status }, data: { ...data, status: move.to } });
    if (!claimed.count) refuse(409, 'This NCR was just changed by someone else. Reload and try again.');
    const ncr = await tx.nonconformance.findUnique({ where: { id: found.id } });
    const extra = after ? await after(ncr, tx) : {};
    return { ncr, extra, from: found.status };
  });
  return result;
}

router.post('/ncrs/:id/propose', handle('propose a disposition', async (req, res) => {
  const body = req.body || {};
  const disposition = oneOf(body.disposition, Object.keys(DISPOSITIONS), 'disposition');
  const notes = cleanText(body.dispositionNotes, 2000);
  if (!notes) refuse(400, 'Say why this disposition is right');
  const costs = cleanCosts(body);
  if (costs.error) refuse(400, costs.error);
  const { ncr } = await step(req, 'propose', async (found) => ({
    data: { disposition, dispositionNotes: notes, proposedById: req.user.id, proposedAt: new Date(), mrbById: null, mrbAt: null, mrbNotes: null, ...costs.value, costTotal: costTotal({ ...found, ...costs.value }) },
  }));
  await audit(req, 'NCR_DISPOSITION_PROPOSED', 'Nonconformance', ncr.id, { ncrNumber: ncr.ncrNumber, disposition, notes });
  res.json((await ncrsApi([ncr], { detail: true }))[0]);
}));

router.post('/ncrs/:id/mrb', handle('record the MRB decision', async (req, res) => {
  if (!can(req, 'jobs:releaseQualityHold')) refuse(403, 'A disposition is signed off by the quality manager, the production manager or a manager above them');
  const decision = oneOf(req.body?.decision, ['APPROVE', 'SEND_BACK'], 'decision');
  const notes = cleanText(req.body?.notes, 2000);
  if (decision === 'SEND_BACK' && !notes) refuse(400, 'Say why it is sent back');
  const action = decision === 'APPROVE' ? 'approve' : 'sendBack';
  const { ncr, extra } = await step(req, action, async () => ({
    data: decision === 'APPROVE' ? { mrbById: req.user.id, mrbAt: new Date(), mrbNotes: notes } : { mrbNotes: notes, mrbById: null, mrbAt: null },
    after: async (now, tx) => {
      if (decision !== 'APPROVE') return {};
      const effect = holdEffect('approve', now.disposition);
      if (effect === 'RELEASE') return { hold: await releaseFor(tx, now, req.user.id, `${now.ncrNumber}: ${DISPOSITIONS[now.disposition]} signed off by the material review board`, now.disposition) };
      // The material stays held; the hold now says what is to happen to it.
      if (now.qcHoldId) await tx.qCHold.updateMany({ where: { id: now.qcHoldId, status: 'ACTIVE' }, data: { disposition: now.disposition } });
      return { hold: 'KEPT' };
    },
  }));
  await audit(req, decision === 'APPROVE' ? 'NCR_MRB_SIGNED' : 'NCR_MRB_SENT_BACK', 'Nonconformance', ncr.id, { ncrNumber: ncr.ncrNumber, disposition: ncr.disposition, notes, hold: extra.hold || null });
  res.json({ ...(await ncrsApi([ncr], { detail: true }))[0], holdOutcome: extra.hold || null });
}));

router.post('/ncrs/:id/close', handle('close NCR', async (req, res) => {
  const body = req.body || {};
  const rootCause = cleanText(body.rootCause, 4000); const correctiveAction = cleanText(body.correctiveAction, 4000);
  const { ncr, extra } = await step(req, 'close', async (found) => {
    if (!(rootCause || found.rootCause)) refuse(400, 'Record the root cause before closing');
    if (!(correctiveAction || found.correctiveAction)) refuse(400, 'Record what was done about it before closing');
    return {
      data: { closedById: req.user.id, closedAt: new Date(), closeNotes: cleanText(body.closeNotes, 2000), ...(rootCause && { rootCause }), ...(correctiveAction && { correctiveAction }), ...(body.carReference !== undefined && { carReference: cleanText(body.carReference, 80) }) },
      after: async (now, tx) => (holdEffect('close', now.disposition) === 'RELEASE' ? { hold: await releaseFor(tx, now, req.user.id, `${now.ncrNumber}: rework checked and accepted`, 'REWORK') } : {}),
    };
  });
  await audit(req, 'NCR_CLOSED', 'Nonconformance', ncr.id, { ncrNumber: ncr.ncrNumber, hold: extra.hold || null });
  res.json({ ...(await ncrsApi([ncr], { detail: true }))[0], holdOutcome: extra.hold || null });
}));

router.post('/ncrs/:id/cancel', handle('cancel NCR', async (req, res) => {
  const reason = cleanText(req.body?.reason, 2000);
  if (!reason) refuse(400, 'Say why the NCR is cancelled');
  const { ncr, extra } = await step(req, 'cancel', async () => ({
    data: { closedById: req.user.id, closedAt: new Date(), closeNotes: reason },
    after: async (now, tx) => ({ hold: await releaseFor(tx, now, req.user.id, `${now.ncrNumber} cancelled: ${reason}`) }),
  }));
  await audit(req, 'NCR_CANCELLED', 'Nonconformance', ncr.id, { ncrNumber: ncr.ncrNumber, reason, hold: extra.hold || null });
  res.json({ ...(await ncrsApi([ncr], { detail: true }))[0], holdOutcome: extra.hold || null });
}));

// ── SPC ──────────────────────────────────────────────────────────────────────────────────────────
// Readings come from services/spcWatch.js. A chart with locked limits (SpcControlLimit) is judged against
// them whatever the period; otherwise its limits come from the first `baseline` inspections of the period.
// A machine's violations are stored (SpcViolation): they raise an alert when found, and are acknowledged or
// answered by an NCR or a maintenance work order here. Inspections from the data pack are marked `demo`.
const baselineOf = (req) => (req.query.baseline === 'all' ? 0 : Math.min(Math.max(parseInt(req.query.baseline, 10) || DEFAULT_BASELINE, 5), 200));
const VIOLATION_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'ACTIONED'];
const CHART_CHARACTERISTIC = { name: true, unit: true, basis: true, lsl: true, usl: true, nominal: true, sequence: true, plan: { select: { planNumber: true, name: true, operationType: true } } };

async function seriesSummary({ since, baseline }) {
  const series = await loadSeries({ since });
  const [chars, centers, locks] = await Promise.all([
    byId('inspectionCharacteristic', series.map((s) => s.characteristicId), CHART_CHARACTERISTIC),
    byId('workCenter', series.map((s) => s.workCenterId), { code: true, name: true }),
    locksFor(series),
  ]);
  return series.map((s) => {
    const c = chars.get(s.characteristicId);
    const lock = locks.get(chartKey(s.characteristicId, s.workCenterId));
    const chart = chartOf(s.subgroups, c, { baseline, lock });
    return {
      characteristicId: s.characteristicId, workCenterId: s.workCenterId,
      characteristic: c?.name || 'Characteristic', unit: c?.unit || '', plan: c?.plan || null,
      workCenter: centers.get(s.workCenterId) || null,
      chartType: chart.type, subgroupSize: chart.n, subgroups: chart.subgroupCount, readings: chart.capability.n,
      inControl: chart.inControl, violations: chart.violations.length, recentViolations: chart.recentViolations || 0, lastViolationAt: chart.lastViolationAt || null,
      rulesBroken: [...new Set(chart.violations.map((v) => v.rule))].sort(),
      cp: chart.capability.cp, cpk: chart.capability.cpk, pp: chart.capability.pp, ppk: chart.capability.ppk, grade: chart.capability.grade || 'NOT_RATED',
      outOfSpec: chart.capability.outOfSpec, lastAt: s.subgroups[s.subgroups.length - 1]?.at || null,
      locked: Boolean(chart.locked), demoInspections: s.subgroups.filter((g) => g.demo).length, inspections: s.subgroups.length,
    };
  }).sort((a, b) => Number(a.inControl !== false) - Number(b.inControl !== false) || (a.cpk ?? 99) - (b.cpk ?? 99) || a.characteristic.localeCompare(b.characteristic));
}

router.get('/spc/series', handle('work out the SPC list', async (req, res) => {
  const window = days(req, 90);
  const data = await seriesSummary({ since: new Date(Date.now() - window * DAY), baseline: baselineOf(req) });
  const openAlerts = await prisma.spcViolation.count({ where: { status: 'OPEN' } });
  res.json({ data, meta: {
    days: window, outOfControl: data.filter((s) => s.inControl === false).length, notCapable: data.filter((s) => s.grade === 'NOT_CAPABLE').length,
    inspections: data.reduce((t, s) => t + s.inspections, 0), demoInspections: data.reduce((t, s) => t + s.demoInspections, 0), openAlerts,
  } });
}));

async function chartRequest(req) {
  const characteristicId = String(req.query.characteristicId || req.body?.characteristicId || '');
  if (!characteristicId) refuse(400, 'Choose a characteristic');
  const c = await prisma.inspectionCharacteristic.findUnique({ where: { id: characteristicId }, include: { plan: { select: { id: true, planNumber: true, name: true, operationType: true } } } });
  if (!c) refuse(404, 'Characteristic not found');
  const rawCenter = req.query.workCenterId ?? req.body?.workCenterId;
  const workCenterId = rawCenter ? String(rawCenter) : null;
  const center = workCenterId ? await prisma.workCenter.findUnique({ where: { id: workCenterId }, select: { id: true, code: true, name: true } }) : null;
  if (workCenterId && !center) refuse(404, 'Work center not found');
  return { c, workCenterId, center };
}

/** The readings of one chart over the period, every machine's together in time order when none is chosen. */
async function chartSubgroups(characteristicId, workCenterId, window) {
  const all = await loadSeries({ since: new Date(Date.now() - window * DAY), characteristicId, workCenterId });
  return all.flatMap((s) => s.subgroups).sort((a, b) => a.at - b.at || a.label.localeCompare(b.label));
}

router.get('/spc/chart', handle('work out the chart', async (req, res) => {
  const { c, workCenterId, center } = await chartRequest(req);
  const window = days(req, 90);
  const subgroups = await chartSubgroups(c.id, workCenterId, window);
  const lock = await prisma.spcControlLimit.findUnique({ where: { characteristicId_workCenterKey: { characteristicId: c.id, workCenterKey: workCenterId || '' } } });
  const chart = chartOf(subgroups, c, { baseline: baselineOf(req), lock });
  const [jobs, lockedBy, alerts] = await Promise.all([
    byId('job', subgroups.map((g) => g.jobId), { jobNumber: true }),
    people([lock?.lockedById]),
    prisma.spcViolation.findMany({ where: { characteristicId: c.id, ...(workCenterId && { workCenterKey: workCenterId }) }, select: { inspectionRecordId: true, chart: true, rule: true, status: true, ncrId: true, maintenanceOrderId: true } }),
  ]);
  const jobOf = new Map(subgroups.map((g) => [g.key, jobs.get(g.jobId)?.jobNumber || null]));
  const demoOf = new Map(subgroups.map((g) => [g.key, g.demo]));
  const stored = new Map(alerts.map((a) => [`${a.inspectionRecordId}|${a.chart}|${a.rule}`, a]));
  res.json({
    characteristic: { ...characteristicApi(c), plan: c.plan }, workCenter: center, days: window,
    ...chart,
    points: chart.points.map((p) => ({ ...p, job: jobOf.get(p.key), demo: demoOf.get(p.key) || false })),
    violations: chart.violations.map((v) => ({ ...v, alert: stored.get(`${v.key}|${v.chart}|${v.rule}`) || null })),
    lock: lock ? { ...lockApi(lock), lockedBy: lockedBy.get(lock.lockedById) || null } : null,
    demoInspections: subgroups.filter((g) => g.demo).length,
    canChange: can(req, 'quality:create') && can(req, 'quality:edit'),
  });
}));

/**
 * Locks a chart's limits from its baseline (the first 25 or 50 inspections of the period, or all of them).
 * Locking again recalculates and replaces them; the audit log keeps what was replaced. A baseline whose own
 * points break a rule is not a stable process: it is refused unless the person says they mean it.
 */
async function proposedLock(c, workCenterId, input) {
  const window = Math.min(Math.max(parseInt(input.days, 10) || 90, 1), 366);
  const baseline = input.baseline === 'all' ? 0 : Math.min(Math.max(parseInt(input.baseline, 10) || DEFAULT_BASELINE, 5), 200);
  return lockFrom(chartOf(await chartSubgroups(c.id, workCenterId, window), c, { baseline }));
}

/** What locking would store, before anything is stored: the limits and how many baseline points break a rule. */
router.get('/spc/limits/preview', handle('work out the limits', async (req, res) => {
  const { c, workCenterId } = await chartRequest(req);
  const lock = await proposedLock(c, workCenterId, req.query);
  if (lock.error) return res.json({ error: lock.error, flagged: 0 });
  res.json({ ...lock.value, flagged: lock.flagged });
}));

router.post('/spc/limits', handle('lock the control limits', async (req, res) => {
  const body = req.body || {};
  const { c, workCenterId, center } = await chartRequest(req);
  const reason = cleanText(body.reason, 500);
  const lock = await proposedLock(c, workCenterId, body);
  if (lock.error) refuse(409, lock.error);
  if (lock.flagged && body.override !== true) {
    return res.status(409).json({ error: `${lock.flagged} point${lock.flagged === 1 ? '' : 's'} in the baseline break${lock.flagged === 1 ? 's' : ''} a rule, so the process was not stable then. Pick a calmer period, or lock anyway and say why.`, flagged: lock.flagged });
  }
  if (lock.flagged && !reason) refuse(400, 'Say why these limits are locked although the baseline has flagged points');
  const key = { characteristicId: c.id, workCenterKey: workCenterId || '' };
  const before = await prisma.spcControlLimit.findUnique({ where: { characteristicId_workCenterKey: key } });
  const data = { ...lock.value, workCenterId, reason, lockedById: req.user.id, lockedAt: new Date() };
  const row = await prisma.spcControlLimit.upsert({ where: { characteristicId_workCenterKey: key }, create: { ...key, ...data }, update: data });
  await audit(req, before ? 'SPC_LIMITS_RECALCULATED' : 'SPC_LIMITS_LOCKED', 'SpcControlLimit', row.id, {
    characteristic: c.name, workCenter: center?.code || 'every machine', baseline: lock.value.baselineCount, flaggedInBaseline: lock.flagged, reason,
    limits: lockApi(row), replaced: before ? lockApi(before) : null,
  });
  res.status(before ? 200 : 201).json({ lock: lockApi(row), replaced: Boolean(before), flaggedInBaseline: lock.flagged });
}));

router.delete('/spc/limits/:id', handle('unlock the control limits', async (req, res) => {
  const row = await prisma.spcControlLimit.findUnique({ where: { id: req.params.id } });
  if (!row) refuse(404, 'Those limits are not locked');
  await prisma.spcControlLimit.delete({ where: { id: row.id } });
  await audit(req, 'SPC_LIMITS_UNLOCKED', 'SpcControlLimit', row.id, { characteristicId: row.characteristicId, workCenterId: row.workCenterId, limits: lockApi(row) });
  res.json({ unlocked: true });
}));

/** Open (or all) violations grouped by chart: one row per machine and characteristic, newest first. */
router.get('/spc/alerts', handle('load the SPC alerts', async (req, res) => {
  const status = req.query.status === 'ALL' ? null : req.query.status ? oneOf(req.query.status, VIOLATION_STATUSES, 'status') : 'OPEN';
  const rows = await prisma.spcViolation.findMany({
    where: { ...(status && { status }), ...(req.query.characteristicId && { characteristicId: String(req.query.characteristicId) }), ...(req.query.workCenterId && { workCenterKey: String(req.query.workCenterId) }) },
    orderBy: [{ pointAt: 'desc' }], take: 2000,
    select: { id: true, characteristicId: true, workCenterId: true, inspectionRecordId: true, chart: true, rule: true, value: true, pointAt: true, detectedAt: true, detectedBy: true, status: true, demo: true, note: true, acknowledgedById: true, acknowledgedAt: true, ncrId: true, maintenanceOrderId: true, limitsLocked: true, record: { select: { recordNumber: true, jobId: true } } },
  });
  const groups = new Map();
  for (const v of rows) {
    const key = chartKey(v.characteristicId, v.workCenterId);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(v);
  }
  const list = [...groups.values()];
  const [chars, centers, ncrs, orders, names, assets, jobs] = await Promise.all([
    byId('inspectionCharacteristic', list.map((g) => g[0].characteristicId), { name: true, unit: true, plan: { select: { planNumber: true, name: true } } }),
    byId('workCenter', list.map((g) => g[0].workCenterId), { code: true, name: true }),
    byId('nonconformance', rows.map((v) => v.ncrId), { ncrNumber: true, status: true }),
    byId('maintenanceOrder', rows.map((v) => v.maintenanceOrderId), { woNumber: true, status: true }),
    people(rows.map((v) => v.acknowledgedById)),
    prisma.asset.findMany({ where: { workCenterId: { in: [...new Set(list.map((g) => g[0].workCenterId).filter(Boolean))] } }, select: { id: true, assetNumber: true, name: true, workCenterId: true, status: true }, orderBy: { assetNumber: 'asc' } }),
    byId('job', rows.map((v) => v.record?.jobId), { jobNumber: true }),
  ]);
  const data = list.map((g) => {
    const latest = g[0];
    const ncr = g.map((v) => ncrs.get(v.ncrId)).find(Boolean) || null;
    const order = g.map((v) => orders.get(v.maintenanceOrderId)).find(Boolean) || null;
    const acked = g.find((v) => v.acknowledgedAt);
    return {
      key: chartKey(latest.characteristicId, latest.workCenterId), latestViolationId: latest.id,
      characteristicId: latest.characteristicId, workCenterId: latest.workCenterId,
      characteristic: chars.get(latest.characteristicId)?.name || 'Characteristic', unit: chars.get(latest.characteristicId)?.unit || '', plan: chars.get(latest.characteristicId)?.plan || null,
      workCenter: centers.get(latest.workCenterId) || null,
      count: g.length, inspections: new Set(g.map((v) => v.inspectionRecordId)).size, rules: [...new Set(g.map((v) => v.rule))].sort(),
      firstAt: g[g.length - 1].pointAt, lastAt: latest.pointAt, detectedAt: latest.detectedAt,
      status: g.some((v) => v.status === 'OPEN') ? 'OPEN' : g.some((v) => v.status === 'ACKNOWLEDGED') ? 'ACKNOWLEDGED' : 'ACTIONED',
      demo: g.every((v) => v.demo), limitsLocked: latest.limitsLocked,
      inspection: latest.record?.recordNumber || null, job: jobs.get(latest.record?.jobId)?.jobNumber || null, jobId: latest.record?.jobId || null,
      note: acked?.note || null, acknowledgedBy: names.get(acked?.acknowledgedById) || null, acknowledgedAt: acked?.acknowledgedAt || null,
      ncr: ncr ? { id: g.find((v) => ncrs.get(v.ncrId)).ncrId, ...ncr } : null,
      maintenanceOrder: order ? { id: g.find((v) => orders.get(v.maintenanceOrderId)).maintenanceOrderId, ...order } : null,
      assets: assets.filter((a) => a.workCenterId === latest.workCenterId).map((a) => ({ id: a.id, assetNumber: a.assetNumber, name: a.name, status: a.status })),
      violations: g.slice(0, 50).map((v) => ({ id: v.id, chart: v.chart, rule: v.rule, value: num(v.value), at: v.pointAt, inspection: v.record?.recordNumber || null, status: v.status })),
    };
  }).sort((a, b) => Number(a.demo) - Number(b.demo) || new Date(b.lastAt) - new Date(a.lastAt));
  res.json({ data, meta: { status: status || 'ALL', charts: data.length, violations: rows.length, demoCharts: data.filter((d) => d.demo).length } });
}));

/** The open violations of one machine's chart: what an acknowledgement, an NCR or a work order answers. */
const unanswered = (characteristicId, workCenterId) => ({ characteristicId, workCenterKey: workCenterId || '', status: { in: ['OPEN', 'ACKNOWLEDGED'] }, ncrId: null, maintenanceOrderId: null });

router.post('/spc/alerts/acknowledge', handle('acknowledge the alert', async (req, res) => {
  const body = req.body || {};
  const characteristicId = String(body.characteristicId || '');
  if (!characteristicId) refuse(400, 'Choose a chart');
  const workCenterId = body.workCenterId ? String(body.workCenterId) : null;
  const note = cleanText(body.note, 1000);
  if (!note) refuse(400, 'Say what was found or done, so the next person knows');
  const done = await prisma.spcViolation.updateMany({ where: { characteristicId, workCenterKey: workCenterId || '', status: 'OPEN' }, data: { status: 'ACKNOWLEDGED', acknowledgedById: req.user.id, acknowledgedAt: new Date(), note } });
  if (!done.count) refuse(409, 'There is no open alert on that chart');
  await clearFeed(characteristicId, workCenterId, req.user.id);
  await audit(req, 'SPC_ALERT_ACKNOWLEDGED', 'InspectionCharacteristic', characteristicId, { workCenterId, violations: done.count, note });
  res.json({ acknowledged: done.count });
}));

const MO_PRIORITIES = ['EMERGENCY', 'HIGH', 'NORMAL', 'LOW'];
/** A maintenance work order for the machine whose chart broke a rule (QUALITY_RELATED, linked to the violation). */
router.post('/spc/violations/:id/maintenance-order', handle('raise the maintenance work order', async (req, res) => {
  if (!can(req, 'maintenance:create')) refuse(403, 'Raising a maintenance work order needs the right to create maintenance orders');
  const body = req.body || {};
  const v = await prisma.spcViolation.findUnique({ where: { id: req.params.id }, include: { characteristic: { select: { name: true } }, record: { select: { recordNumber: true } } } });
  if (!v) refuse(404, 'Alert not found');
  if (!v.workCenterId) refuse(409, 'This chart is not for one machine');
  if (v.maintenanceOrderId) refuse(409, 'This alert already has a maintenance work order');
  const center = await prisma.workCenter.findUnique({ where: { id: v.workCenterId }, select: { code: true, name: true } });
  const assets = await prisma.asset.findMany({ where: { workCenterId: v.workCenterId }, select: { id: true, assetNumber: true, name: true } });
  if (!assets.length) refuse(409, `No asset is registered for ${center?.code || 'this machine'}. Add it under Maintenance > Assets, then raise the work order.`);
  const asset = body.assetId ? assets.find((a) => a.id === String(body.assetId)) : assets.length === 1 ? assets[0] : null;
  if (!asset) refuse(400, body.assetId ? 'That asset is not on this machine' : 'Choose which asset on this machine needs the work');
  const priority = oneOf(body.priority || (v.rule === 1 ? 'HIGH' : 'NORMAL'), MO_PRIORITIES, 'priority');
  const title = cleanText(body.title, 200) || `SPC: ${v.characteristic?.name || 'measurement'} out of control on ${center?.code || 'machine'}`.slice(0, 200);
  const description = cleanText(body.description, 4000) || `Raised from the SPC chart. Inspection ${v.record?.recordNumber || ''} broke rule ${v.rule} on the ${v.chart} chart.`;
  const { woNumberFormat } = await import('../services/peopleAssets.js');
  const order = await createNumbered({
    count: () => prisma.maintenanceOrder.count(),
    format: woNumberFormat,
    create: (woNumber) => prisma.$transaction(async (tx) => {
      const made = await tx.maintenanceOrder.create({ data: { woNumber, assetId: asset.id, type: 'QUALITY_RELATED', priority, title, description, status: 'PENDING_APPROVAL', spcViolationId: v.id, ncrId: v.ncrId || null, createdBy: req.user.id } });
      await tx.spcViolation.updateMany({ where: { OR: [{ id: v.id }, unanswered(v.characteristicId, v.workCenterId)] }, data: { maintenanceOrderId: made.id, status: 'ACTIONED' } });
      return made;
    }),
  });
  await clearFeed(v.characteristicId, v.workCenterId, req.user.id).catch(() => 0);
  await audit(req, 'SPC_MAINTENANCE_ORDER_RAISED', 'MaintenanceOrder', order.id, { woNumber: order.woNumber, spcViolationId: v.id, asset: asset.assetNumber, priority });
  res.status(201).json({ id: order.id, woNumber: order.woNumber, status: order.status, priority: order.priority, asset });
}));

/** Checks every machine's chart now (the scheduled run does the same each day). */
router.post('/spc/scan', handle('check the charts', async (req, res) => {
  res.json(await scanCharts());
}));

// ── Dashboard ────────────────────────────────────────────────────────────────────────────────────
const weekStart = (d) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };

router.get('/dashboard', handle('load the quality dashboard', async (req, res) => {
  const window = days(req, 30);
  const since = new Date(Date.now() - window * DAY);
  const [records, ncrs, openNcrs, finals, activeHolds, measurements, series] = await Promise.all([
    prisma.inspectionRecord.findMany({ where: { inspectedAt: { gte: since } }, select: { result: true, inspectedAt: true, workCenterId: true } }),
    prisma.nonconformance.findMany({ where: { raisedAt: { gte: since }, status: { not: 'CANCELLED' } }, select: { defectCode: true, workCenterId: true, costTotal: true, source: true, status: true, raisedAt: true } }),
    prisma.nonconformance.findMany({ where: { status: { in: OPEN_NCR } }, orderBy: { raisedAt: 'asc' } }),
    prisma.jobInspection.groupBy({ by: ['status'], where: { completedAt: { gte: since }, status: { in: ['PASSED', 'FAILED', 'CONDITIONAL'] } }, _count: { _all: true } }),
    prisma.qCHold.count({ where: { status: 'ACTIVE', ncrId: { not: null } } }),
    prisma.inspectionMeasurement.groupBy({ by: ['inSpec'], where: { record: { inspectedAt: { gte: since } } }, _count: { _all: true } }),
    seriesSummary({ since: new Date(Date.now() - Math.max(window, 90) * DAY), baseline: DEFAULT_BASELINE }),
  ]);
  const [spcAlertsOpen, spcAlertsOpenDemo] = await Promise.all([
    prisma.spcViolation.count({ where: { status: 'OPEN', demo: false } }),
    prisma.spcViolation.count({ where: { status: 'OPEN', demo: true } }),
  ]);
  const passed = records.filter((r) => r.result === 'PASS').length;
  const centers = await byId('workCenter', [...records.map((r) => r.workCenterId), ...ncrs.map((n) => n.workCenterId)], { code: true, name: true });
  const centerName = (id) => { const c = centers.get(id); return c ? `${c.code} · ${c.name}` : 'No work center'; };

  const tally = (rows, keyOf, labelOf) => {
    const map = new Map();
    for (const r of rows) {
      const key = keyOf(r) || '';
      if (!map.has(key)) map.set(key, { key, label: labelOf(key), count: 0, cost: 0 });
      const row = map.get(key); row.count += 1; row.cost += Number(r.costTotal) || 0;
    }
    return [...map.values()].map((r) => ({ ...r, cost: Math.round(r.cost * 100) / 100 })).sort((a, b) => b.count - a.count || b.cost - a.cost);
  };
  const weeks = new Map();
  for (const r of records) {
    const w = weekStart(r.inspectedAt);
    if (!weeks.has(w)) weeks.set(w, { week: w, inspected: 0, passed: 0, ncrs: 0 });
    const row = weeks.get(w); row.inspected += 1; if (r.result === 'PASS') row.passed += 1;
  }
  for (const n of ncrs) { const w = weekStart(n.raisedAt); if (!weeks.has(w)) weeks.set(w, { week: w, inspected: 0, passed: 0, ncrs: 0 }); weeks.get(w).ncrs += 1; }
  const byCenter = new Map();
  for (const r of records) {
    const key = r.workCenterId || '';
    if (!byCenter.has(key)) byCenter.set(key, { key, label: centerName(key), inspected: 0, passed: 0 });
    const row = byCenter.get(key); row.inspected += 1; if (r.result === 'PASS') row.passed += 1;
  }
  const finalCount = (s) => finals.find((f) => f.status === s)?._count._all || 0;
  const reads = (flag) => measurements.find((m) => m.inSpec === flag)?._count._all || 0;
  const mrb = openNcrs.filter((n) => n.status === 'MRB_REVIEW');
  res.json({
    days: window,
    kpis: {
      inspections: records.length, passed, failed: records.length - passed, firstPassYield: firstPassYield(passed, records.length),
      readings: reads(true) + reads(false), readingsOutOfSpec: reads(false),
      finalInspections: { passed: finalCount('PASSED'), failed: finalCount('FAILED'), conditional: finalCount('CONDITIONAL'), firstPassYield: firstPassYield(finalCount('PASSED'), finalCount('PASSED') + finalCount('FAILED') + finalCount('CONDITIONAL')) },
      ncrsRaised: ncrs.length, costOfPoorQuality: Math.round(ncrs.reduce((s, n) => s + (Number(n.costTotal) || 0), 0) * 100) / 100,
      openNcrs: openNcrs.length, openMrb: mrb.length, materialOnHold: activeHolds,
      outOfControl: series.filter((s) => s.inControl === false).length, chartsWatched: series.filter((s) => s.inControl !== null).length,
      spcAlertsOpen, spcAlertsOpenDemo,
    },
    yieldByWeek: [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week)).map((w) => ({ ...w, firstPassYield: firstPassYield(w.passed, w.inspected) })),
    yieldByWorkCenter: [...byCenter.values()].map((c) => ({ ...c, firstPassYield: firstPassYield(c.passed, c.inspected) })).sort((a, b) => (a.firstPassYield ?? 101) - (b.firstPassYield ?? 101)),
    ncrByDefect: tally(ncrs, (n) => n.defectCode, (k) => DEFECT_CODES[k] || k),
    ncrByWorkCenter: tally(ncrs, (n) => n.workCenterId, centerName),
    ncrBySource: tally(ncrs, (n) => n.source, (k) => NCR_SOURCES[k] || k),
    openMrb: await ncrsApi(mrb.slice(0, 25)),
    oldestOpen: await ncrsApi(openNcrs.filter((n) => n.status !== 'MRB_REVIEW').slice(0, 10)),
    outOfControl: series.filter((s) => s.inControl === false).slice(0, 25),
    leastCapable: series.filter((s) => s.cpk !== null).sort((a, b) => a.cpk - b.cpk).slice(0, 8),
  });
}));

// ── Traceability ─────────────────────────────────────────────────────────────────────────────────
router.get('/trace/search', handle('search', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  if (q.length < 2) return res.json({ data: [] });
  const type = String(req.query.type || 'all').toLowerCase();
  const types = type === 'all' ? LOOKUPS : LOOKUPS.includes(type) ? [type] : refuse(400, `type must be all or one of: ${LOOKUPS.join(', ')}`);
  const found = await Promise.all(types.map((t) => lookup(t, q, type === 'all' ? 6 : 20)));
  res.json({ data: found.flat().map(({ type: t, id, label, detail, status }) => ({ type: t, id, label, detail, status: status || null })) });
}));

const CAP = 200;
const uniq = (xs) => [...new Set(xs.filter(Boolean))];

router.get('/trace', handle('trace that', async (req, res) => {
  const type = String(req.query.type || '').toLowerCase();
  const id = String(req.query.id || '');
  if (!LOOKUPS.includes(type) || !id) refuse(400, `Give a type (${LOOKUPS.join(', ')}) and an id`);
  let subject; let coilIds = []; let orderIds = []; let jobIds = []; let heatIds = []; let lineIds = null;

  if (type === 'heat') {
    const heat = await prisma.heat.findUnique({ where: { id }, select: { id: true, heatNumber: true, grade: { select: { name: true } }, mill: { select: { name: true } } } });
    if (!heat) refuse(404, 'Heat not found');
    subject = { type, id, label: `Heat ${heat.heatNumber}`, detail: [heat.grade?.name, heat.mill?.name].filter(Boolean).join(' · ') };
    heatIds = [id];
    coilIds = (await prisma.coil.findMany({ where: { heatId: id }, select: { id: true }, take: CAP })).map((c) => c.id);
  } else if (type === 'coil') {
    const coil = await prisma.coil.findUnique({ where: { id }, select: { id: true, coilNumber: true, heatId: true, parentCoilId: true, product: { select: { name: true } } } });
    if (!coil) refuse(404, 'Stock item not found');
    subject = { type, id, label: `Stock item ${coil.coilNumber}`, detail: coil.product?.name || '' };
    const children = await prisma.coil.findMany({ where: { parentCoilId: id }, select: { id: true }, take: CAP });
    coilIds = uniq([id, coil.parentCoilId, ...children.map((c) => c.id)]);
    heatIds = uniq([coil.heatId]);
  } else if (type === 'job') {
    const job = await prisma.job.findUnique({ where: { id }, select: { id: true, jobNumber: true, orderId: true, orderLineId: true, operationType: true } });
    if (!job) refuse(404, 'Job not found');
    subject = { type, id, label: `Job ${job.jobNumber}`, detail: job.operationType || '' };
    jobIds = [id]; orderIds = uniq([job.orderId]); lineIds = job.orderLineId ? [job.orderLineId] : null;
  } else if (type === 'order') {
    const order = await prisma.order.findUnique({ where: { id }, select: { id: true, orderNumber: true, buyer: { select: { name: true } } } });
    if (!order) refuse(404, 'Order not found');
    subject = { type, id, label: `Order ${order.orderNumber}`, detail: order.buyer?.name || '' };
    orderIds = [id];
  } else {
    const customer = await prisma.organization.findUnique({ where: { id }, select: { id: true, name: true, code: true } });
    if (!customer) refuse(404, 'Customer not found');
    subject = { type, id, label: customer.name, detail: customer.code };
    orderIds = (await prisma.order.findMany({ where: { buyerId: id, orderType: 'SO' }, select: { id: true }, orderBy: { createdAt: 'desc' }, take: 60 })).map((o) => o.id);
  }

  // From material to the orders it went to, or from orders to the material they drew.
  if (coilIds.length) {
    const [allocations, moves, workOrders] = await Promise.all([
      prisma.orderLineAllocation.findMany({ where: { coilId: { in: coilIds } }, select: { orderLine: { select: { id: true, orderId: true } } }, take: 2000 }),
      prisma.materialMovement.findMany({ where: { coilId: { in: coilIds }, orderId: { not: null } }, select: { orderId: true }, take: 2000 }),
      prisma.workOrder.findMany({ where: { sourceCoilId: { in: coilIds } }, select: { jobId: true, salesOrderId: true }, take: 2000 }),
    ]);
    orderIds = uniq([...orderIds, ...allocations.map((a) => a.orderLine.orderId), ...moves.map((m) => m.orderId), ...workOrders.map((w) => w.salesOrderId)]).slice(0, CAP);
    jobIds = uniq([...jobIds, ...workOrders.map((w) => w.jobId)]);
    lineIds = uniq(allocations.map((a) => a.orderLine.id));
  } else if (orderIds.length) {
    const [allocations, moves, workOrders] = await Promise.all([
      prisma.orderLineAllocation.findMany({ where: { orderLine: lineIds ? { id: { in: lineIds } } : { orderId: { in: orderIds } } }, select: { coilId: true }, take: 2000 }),
      prisma.materialMovement.findMany({ where: { orderId: { in: orderIds } }, select: { coilId: true }, take: 2000 }),
      prisma.workOrder.findMany({ where: { OR: [{ salesOrderId: { in: orderIds } }, ...(jobIds.length ? [{ jobId: { in: jobIds } }] : [])] }, select: { sourceCoilId: true }, take: 2000 }),
    ]);
    coilIds = uniq([...allocations.map((a) => a.coilId), ...moves.map((m) => m.coilId), ...workOrders.map((w) => w.sourceCoilId)]).slice(0, CAP);
  }
  if (orderIds.length && type !== 'job') {
    const jobs = await prisma.job.findMany({ where: { orderId: { in: orderIds }, ...(coilIds.length && lineIds?.length && ['heat', 'coil'].includes(type) && { OR: [{ orderLineId: { in: lineIds } }, { orderLineId: null }] }) }, select: { id: true }, take: CAP });
    jobIds = uniq([...jobIds, ...jobs.map((j) => j.id)]);
  }

  const any = (ids) => (ids.length ? { in: ids } : { in: ['-'] });
  const [coils, orders, jobs, movements, shipments, finals, records, ncrs, holds, tests, events] = await Promise.all([
    prisma.coil.findMany({ where: { id: any(coilIds) }, select: { id: true, coilNumber: true, status: true, qcStatus: true, heatId: true, form: true, netWeightLb: true, createdAt: true, heat: { select: { heatNumber: true } }, product: { select: { name: true } }, grade: { select: { name: true } }, location: { select: { name: true } } } }),
    prisma.order.findMany({ where: { id: any(orderIds) }, select: { id: true, orderNumber: true, status: true, orderDate: true, poReference: true, buyer: { select: { id: true, name: true } } }, orderBy: { orderDate: 'desc' } }),
    prisma.job.findMany({ where: { id: any(jobIds) }, select: { id: true, jobNumber: true, status: true, operationType: true, actualStart: true, actualEnd: true, scheduledStart: true, createdAt: true, orderId: true, workCenter: { select: { code: true, name: true } }, dispatchJob: { select: { operations: { orderBy: { sequence: 'asc' }, select: { id: true, sequence: true, name: true, status: true, actualStart: true, actualEnd: true, assignedWorkCenter: { select: { code: true, name: true } } } } } } } }),
    prisma.materialMovement.findMany({ where: { coilId: any(coilIds) }, select: { id: true, movementType: true, qtyMoved: true, unit: true, createdAt: true, coilId: true, orderId: true, shipmentId: true, reasonCode: true, notes: true, fromLocation: { select: { name: true } }, toLocation: { select: { name: true } } }, orderBy: { createdAt: 'asc' }, take: 1000 }),
    prisma.shipment.findMany({ where: { orderId: any(orderIds), ...(lineIds?.length && ['heat', 'coil', 'job'].includes(type) && { items: { some: { orderLineId: { in: lineIds } } } }) }, select: { id: true, shipmentNumber: true, status: true, shippedAt: true, deliveredAt: true, scheduledDate: true, createdAt: true, carrierName: true, bolNumber: true, orderId: true, totalWeightLb: true } }),
    prisma.jobInspection.findMany({ where: { jobId: any(jobIds) }, select: { id: true, inspectionNumber: true, status: true, overallResult: true, inspectionType: true, disposition: true, completedAt: true, createdAt: true, jobId: true } }),
    prisma.inspectionRecord.findMany({ where: { OR: [{ jobId: any(jobIds) }, { coilId: any(coilIds) }, ...(type === 'heat' ? [{ heatId: id }] : [])] }, select: { id: true, recordNumber: true, result: true, stage: true, inspectedAt: true, jobId: true, coilId: true, plan: { select: { name: true } } }, orderBy: { inspectedAt: 'asc' }, take: 1000 }),
    prisma.nonconformance.findMany({ where: { OR: [{ jobId: any(jobIds) }, { coilId: any(coilIds) }, { orderId: any(orderIds) }, ...(type === 'heat' ? [{ heatId: id }] : []), ...(type === 'customer' ? [{ customerId: id }] : [])] }, orderBy: { raisedAt: 'asc' }, take: 500 }),
    prisma.qCHold.findMany({ where: { coilId: any(coilIds) }, select: { id: true, coilId: true, holdType: true, holdReason: true, holdDate: true, status: true, resolvedDate: true, disposition: true } }),
    prisma.testResult.findMany({ where: { OR: [{ coilId: any(coilIds) }, { heatId: any(uniq([...heatIds])) }] }, select: { id: true, testType: true, testDate: true, passFail: true, certNumber: true, heatId: true, coilId: true } }),
    prisma.traceEvent.findMany({ where: { orderId: any(orderIds) }, select: { id: true, eventType: true, eventCategory: true, actorName: true, occurredAt: true, orderId: true, previousState: true, newState: true }, orderBy: { occurredAt: 'asc' }, take: 500 }),
  ]);
  heatIds = uniq([...heatIds, ...coils.map((c) => c.heatId)]);
  const heats = await prisma.heat.findMany({ where: { id: any(heatIds) }, select: { id: true, heatNumber: true, castDate: true, status: true, mtrDocumentId: true, grade: { select: { name: true } }, mill: { select: { name: true } } } });

  const coilNo = new Map(coils.map((c) => [c.id, c.coilNumber]));
  const orderNo = new Map(orders.map((o) => [o.id, o.orderNumber]));
  const jobNo = new Map(jobs.map((j) => [j.id, j.jobNumber]));
  const MOVE_WORDS = { RECEIVE: 'Received', SHIP: 'Shipped', TRANSFER: 'Transferred', ADJUST: 'Stock corrected', PROCESS: 'Processed', CONSUME: 'Consumed', SCRAP: 'Scrapped', COUNT: 'Counted' };
  const timeline = [];
  const add = (at, kind, title, detail, ref) => { if (at) timeline.push({ at, kind, title, detail: detail || '', ref: ref || null }); };
  for (const h of heats) add(h.castDate, 'HEAT', `Heat ${h.heatNumber} cast`, [h.grade?.name, h.mill?.name].filter(Boolean).join(' · '), { type: 'heat', id: h.id });
  for (const t of tests) add(t.testDate, 'TEST', `${t.testType.charAt(0)}${t.testType.slice(1).toLowerCase()} test: ${t.passFail.toLowerCase()}`, [t.certNumber ? `cert ${t.certNumber}` : null, t.coilId ? coilNo.get(t.coilId) : null].filter(Boolean).join(' · '));
  for (const m of movements) add(m.createdAt, 'MOVEMENT', `${MOVE_WORDS[m.movementType] || m.movementType} ${Number(m.qtyMoved)} ${m.unit}`, [coilNo.get(m.coilId), m.fromLocation?.name && m.toLocation?.name ? `${m.fromLocation.name} to ${m.toLocation.name}` : (m.toLocation?.name || m.fromLocation?.name), m.orderId ? orderNo.get(m.orderId) : null, m.notes].filter(Boolean).join(' · '), { type: 'coil', id: m.coilId });
  for (const o of orders) add(o.orderDate, 'ORDER', `Order ${o.orderNumber} entered`, [o.buyer?.name, o.poReference ? `PO ${o.poReference}` : null].filter(Boolean).join(' · '), { type: 'order', id: o.id });
  for (const j of jobs) {
    add(j.actualStart || j.scheduledStart || j.createdAt, 'JOB', `Job ${j.jobNumber} ${j.actualStart ? 'started' : 'planned'}`, [j.operationType, j.workCenter ? `${j.workCenter.code} ${j.workCenter.name}` : null].filter(Boolean).join(' · '), { type: 'job', id: j.id });
    for (const op of j.dispatchJob?.operations || []) add(op.actualEnd || op.actualStart, 'OPERATION', `${j.jobNumber} step ${op.sequence}: ${op.name} ${op.actualEnd ? 'finished' : 'started'}`, op.assignedWorkCenter ? `${op.assignedWorkCenter.code} ${op.assignedWorkCenter.name}` : '', { type: 'job', id: j.id });
    if (j.actualEnd) add(j.actualEnd, 'JOB', `Job ${j.jobNumber} finished`, '', { type: 'job', id: j.id });
  }
  for (const r of records) add(r.inspectedAt, 'INSPECTION', `Inspection ${r.recordNumber}: ${r.result === 'PASS' ? 'passed' : 'failed'}`, [r.plan?.name, STAGES[r.stage], r.jobId ? jobNo.get(r.jobId) : null, r.coilId ? coilNo.get(r.coilId) : null].filter(Boolean).join(' · '));
  for (const f of finals) add(f.completedAt || f.createdAt, 'INSPECTION', `Final inspection ${f.inspectionNumber}: ${String(f.overallResult || f.status).toLowerCase()}`, [jobNo.get(f.jobId), f.disposition && f.disposition !== 'PENDING' ? f.disposition.toLowerCase().replace(/_/g, ' ') : null].filter(Boolean).join(' · '));
  for (const h of holds) {
    add(h.holdDate, 'HOLD', `Hold placed (${h.holdType.toLowerCase().replace(/_/g, ' ')})`, [coilNo.get(h.coilId), h.holdReason].filter(Boolean).join(' · '), { type: 'coil', id: h.coilId });
    if (h.resolvedDate) add(h.resolvedDate, 'HOLD', `Hold ${h.status.toLowerCase()}`, [coilNo.get(h.coilId), h.disposition ? h.disposition.toLowerCase().replace(/_/g, ' ') : null].filter(Boolean).join(' · '), { type: 'coil', id: h.coilId });
  }
  for (const n of ncrs) {
    add(n.raisedAt, 'NCR', `${n.ncrNumber} raised: ${n.title}`, [DEFECT_CODES[n.defectCode], NCR_SOURCES[n.source]].filter(Boolean).join(' · '), { type: 'ncr', id: n.id });
    if (n.mrbAt) add(n.mrbAt, 'NCR', `${n.ncrNumber} dispositioned: ${DISPOSITIONS[n.disposition] || n.disposition}`, 'Signed off by the material review board', { type: 'ncr', id: n.id });
    if (n.closedAt) add(n.closedAt, 'NCR', `${n.ncrNumber} ${n.status === 'CANCELLED' ? 'cancelled' : 'closed'}`, '', { type: 'ncr', id: n.id });
  }
  for (const s of shipments) {
    add(s.shippedAt || s.scheduledDate || s.createdAt, 'SHIPMENT', `Shipment ${s.shipmentNumber} ${s.shippedAt ? 'left' : 'planned'}`, [orderNo.get(s.orderId), s.carrierName, s.bolNumber ? `BOL ${s.bolNumber}` : null].filter(Boolean).join(' · '), { type: 'order', id: s.orderId });
    if (s.deliveredAt) add(s.deliveredAt, 'SHIPMENT', `Shipment ${s.shipmentNumber} delivered`, orderNo.get(s.orderId) || '', { type: 'order', id: s.orderId });
  }
  for (const e of events) add(e.occurredAt, 'TAG', e.eventType.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), [orderNo.get(e.orderId), e.actorName].filter(Boolean).join(' · '));
  timeline.sort((a, b) => new Date(a.at) - new Date(b.at));

  const customers = new Map();
  for (const o of orders) if (o.buyer) customers.set(o.buyer.id, { id: o.buyer.id, name: o.buyer.name, orders: (customers.get(o.buyer.id)?.orders || 0) + 1 });
  res.json({
    subject,
    counts: { heats: heats.length, stockItems: coils.length, orders: orders.length, jobs: jobs.length, inspections: records.length + finals.length, ncrs: ncrs.length, shipments: shipments.length, customers: customers.size },
    heats: heats.map((h) => ({ id: h.id, heatNumber: h.heatNumber, castDate: h.castDate, status: h.status, grade: h.grade?.name || null, mill: h.mill?.name || null, hasMtr: Boolean(h.mtrDocumentId) })),
    stockItems: coils.map((c) => ({ id: c.id, coilNumber: c.coilNumber, status: c.status, qcStatus: c.qcStatus, heatNumber: c.heat?.heatNumber || null, product: c.product?.name || null, grade: c.grade?.name || null, branch: c.location?.name || null, weightLb: num(c.netWeightLb) })),
    orders: orders.map((o) => ({ id: o.id, orderNumber: o.orderNumber, status: o.status, orderDate: o.orderDate, customer: o.buyer?.name || null, poReference: o.poReference })),
    jobs: jobs.map((j) => ({ id: j.id, jobNumber: j.jobNumber, status: j.status, operationType: j.operationType, workCenter: j.workCenter ? `${j.workCenter.code} · ${j.workCenter.name}` : null, order: orderNo.get(j.orderId) || null, steps: (j.dispatchJob?.operations || []).length })),
    inspections: [
      ...records.map((r) => ({ id: r.id, number: r.recordNumber, kind: STAGES[r.stage] || r.stage, result: r.result, at: r.inspectedAt, job: jobNo.get(r.jobId) || null, plan: r.plan?.name || null })),
      ...finals.map((f) => ({ id: f.id, number: f.inspectionNumber, kind: 'Final (QC)', result: f.overallResult || f.status, at: f.completedAt || f.createdAt, job: jobNo.get(f.jobId) || null, plan: null })),
    ].sort((a, b) => new Date(a.at) - new Date(b.at)),
    ncrs: await ncrsApi(ncrs),
    shipments: shipments.map((s) => ({ id: s.id, shipmentNumber: s.shipmentNumber, status: s.status, shippedAt: s.shippedAt, deliveredAt: s.deliveredAt, carrier: s.carrierName, bolNumber: s.bolNumber, order: orderNo.get(s.orderId) || null, weightLb: num(s.totalWeightLb) })),
    customers: [...customers.values()],
    timeline,
    limited: coils.length >= CAP || orders.length >= CAP || jobs.length >= CAP,
  });
}));

export default router;
