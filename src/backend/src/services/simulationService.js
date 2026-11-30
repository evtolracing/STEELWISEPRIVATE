/**
 * Executive > Simulation: a what-if model on the company's own records.
 *
 * loadBaseline() reads what is true today (open jobs, work center capacity, the last 90 days of orders and jobs,
 * open order value, stock) and lib/simulationModel.js works out what a set of changes would do to it.
 * Nothing is filled in: what is not on file is counted and listed with the result.
 */
import pkg from '@prisma/client';
import prisma from '../lib/db.js';
import { minutesPerDay } from '../lib/capacityPlan.js';
import { runModel, changesError, HORIZONS, SHIFT_MINUTES, DEFAULT_JOB_MINUTES, WORKING_DAYS_PER_WEEK, workingDays } from '../lib/simulationModel.js';

const { Prisma } = pkg;

export const DEMAND_DAYS = 90;
const DAY = 86400000;
const OPEN_JOB_STATUSES = ['ORDERED', 'SCHEDULED', 'IN_PROCESS', 'WAITING_QC', 'PACKAGING', 'ON_HOLD'];
const OPEN_ORDER_STATUSES = ['CONFIRMED', 'PARTIAL'];
const SOLD_ORDER_STATUSES = ['PENDING', 'CONFIRMED', 'PARTIAL', 'COMPLETE', 'HOLD'];
const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const unitClass = (u) => {
  const s = String(u || '').toUpperCase();
  if (['LB', 'LBS'].includes(s)) return 'LB';
  if (['EA', 'EACH', 'PC', 'PCS', 'PIECE', 'PIECES'].includes(s)) return 'EA';
  return s || 'EA';
};
const categoryOf = (product) => product?.category || product?.division || 'Not categorized';

export class SimulationError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function requireDb() {
  if (!prisma) throw new SimulationError(503, 'Database is not configured');
  return prisma;
}

const minutesBetween = (a, b) => (a && b ? (new Date(b).getTime() - new Date(a).getTime()) / 60000 : null);
/** The kind of work center a job needs: the one it is on, else its next planned step, else its operation. */
function poolOf(job) {
  if (job.workCenter?.type) return String(job.workCenter.type).toUpperCase();
  const step = (job.dispatchJob?.operations || []).find((o) => !['COMPLETE', 'COMPLETED', 'CANCELLED'].includes(o.status)) || job.dispatchJob?.operations?.[0];
  if (step?.requiredWorkCenterType) return String(step.requiredWorkCenterType).toUpperCase();
  return job.operationType ? String(job.operationType).toUpperCase() : null;
}
/** A job's own time on file: its scheduled window, else the scheduled windows of its planned steps. null when neither. */
function ownMinutes(job) {
  const own = minutesBetween(job.scheduledStart, job.scheduledEnd);
  if (own > 0 && own <= 14 * 1440) return own;
  const steps = (job.dispatchJob?.operations || []).map((o) => minutesBetween(o.scheduledStart, o.scheduledEnd)).filter((m) => m > 0);
  return steps.length ? steps.reduce((s, m) => s + m, 0) : null;
}

const JOB_SELECT = {
  id: true, status: true, workCenterId: true, operationType: true, scheduledStart: true, scheduledEnd: true, actualStart: true, actualEnd: true,
  orderId: true, orderLineId: true, createdAt: true,
  workCenter: { select: { type: true, locationId: true } },
  order: { select: { promisedDate: true, requiredDate: true, locationId: true } },
  orderLine: { select: { product: { select: { category: true, division: true } } } },
  dispatchJob: { select: { dueDate: true, operations: { select: { requiredWorkCenterType: true, scheduledStart: true, scheduledEnd: true, status: true }, orderBy: { sequence: 'asc' } } } },
};
const jobsAt = (locationId) => (locationId ? { OR: [{ workCenter: { locationId } }, { workCenterId: null, order: { locationId } }, { dispatchJob: { locationId } }] } : {});

/**
 * The company (or one branch) as it stands now, in the shape the model reads.
 * Held to the caller's branches by the branch boundary like every other read.
 */
export async function loadBaseline({ locationId = null, horizonDays = 30, now = new Date() } = {}) {
  const db = requireDb();
  if (!HORIZONS.includes(Number(horizonDays))) throw new SimulationError(400, `The horizon is one of: ${HORIZONS.join(', ')} days`);
  const since = new Date(now.getTime() - DEMAND_DAYS * DAY);
  const location = locationId ? await db.location.findUnique({ where: { id: String(locationId) }, select: { id: true, code: true, name: true } }) : null;
  if (locationId && !location) throw new SimulationError(404, 'That branch is not on file');
  const at = location?.id || null;
  const orderAt = at ? { locationId: at } : {};

  const [workCenters, openJobsRaw, recentJobsRaw, soldLines, openOrders, stockRows] = await Promise.all([
    db.workCenter.findMany({ where: { isActive: true, ...(at && { locationId: at }) }, select: { id: true, code: true, name: true, type: true, capacity: true, locationId: true }, orderBy: { code: 'asc' } }),
    db.job.findMany({ where: { status: { in: OPEN_JOB_STATUSES }, ...jobsAt(at) }, select: JOB_SELECT, take: 20000 }),
    db.job.findMany({ where: { createdAt: { gte: since }, status: { not: 'CANCELLED' }, ...jobsAt(at) }, select: JOB_SELECT, take: 20000 }),
    db.orderLine.findMany({
      where: { lineStatus: { not: 'CANCELLED' }, order: { orderType: 'SO', status: { in: SOLD_ORDER_STATUSES }, orderDate: { gte: since }, ...orderAt } },
      select: { qtyOrdered: true, unit: true, extendedPrice: true, productId: true, product: { select: { category: true, division: true } }, order: { select: { id: true, orderDate: true, promisedDate: true } } },
      take: 50000,
    }),
    db.order.findMany({
      where: { orderType: 'SO', status: { in: OPEN_ORDER_STATUSES }, ...orderAt },
      select: { id: true, lines: { where: { lineStatus: { in: ['OPEN', 'PARTIAL'] } }, select: { qtyOrdered: true, qtyShipped: true, unit: true, extendedPrice: true, productId: true } } },
      take: 20000,
    }),
    db.inventory.findMany({
      where: { status: 'ACTIVE', ...(at && { locationId: at }) },
      select: { qtyAvailable: true, unit: true, unitCost: true, coil: { select: { productId: true, form: true, product: { select: { category: true, division: true } } } } },
      take: 100000,
    }),
  ]);

  // Material cost of one unit of a product, from the stock on file (branch stock when a branch is chosen).
  const costSums = new Map();
  for (const row of stockRows) {
    if (row.unitCost === null || !row.coil?.productId) continue;
    const key = `${row.coil.productId}|${unitClass(row.unit)}`;
    const c = costSums.get(key) || costSums.set(key, { total: 0, n: 0 }).get(key);
    c.total += num(row.unitCost); c.n += 1;
  }
  const costOf = (productId, unit) => { const c = productId ? costSums.get(`${productId}|${unitClass(unit)}`) : null; return c ? c.total / c.n : null; };

  // Work centers and their minutes a day.
  let defaultCapacity = 0;
  const centers = workCenters.map((w) => {
    const onFile = minutesPerDay(w.capacity);
    if (onFile === null) defaultCapacity += 1;
    return { id: w.id, code: w.code, name: w.name, type: w.type ? String(w.type).toUpperCase() : 'UNASSIGNED', minutesPerDay: onFile ?? SHIFT_MINUTES, capacityOnFile: onFile !== null };
  });

  // Average time of finished jobs by kind of work center, for jobs with no time of their own.
  const finished = new Map();
  for (const j of recentJobsRaw) {
    const m = minutesBetween(j.actualStart, j.actualEnd);
    if (!(m > 0 && m <= 1440)) continue;
    const key = poolOf(j) || 'UNASSIGNED';
    const f = finished.get(key) || finished.set(key, { total: 0, n: 0 }).get(key);
    f.total += m; f.n += 1;
  }
  const counts = { jobsWithOwnTime: 0, jobsWithAverageTime: 0, jobsWithDefaultTime: 0, defaultCapacity, recentJobs: recentJobsRaw.length };
  const minutesFor = (job, count) => {
    const own = ownMinutes(job);
    if (own) { if (count) counts.jobsWithOwnTime += 1; return own; }
    const avg = finished.get(poolOf(job) || 'UNASSIGNED');
    if (avg) { if (count) counts.jobsWithAverageTime += 1; return avg.total / avg.n; }
    if (count) counts.jobsWithDefaultTime += 1;
    return DEFAULT_JOB_MINUTES;
  };

  // Open order value, and how much of it waits on jobs.
  const openValueOf = (line) => num(line.extendedPrice) * Math.max(0, 1 - (num(line.qtyOrdered) > 0 ? num(line.qtyShipped) / num(line.qtyOrdered) : 0));
  const orderValue = new Map();
  const open = { count: openOrders.length, value: 0, costedValue: 0, cost: 0, jobValue: 0 };
  for (const o of openOrders) {
    let value = 0;
    for (const line of o.lines) {
      const v = openValueOf(line);
      value += v;
      const unitCost = costOf(line.productId, line.unit);
      if (unitCost !== null && v > 0) { open.costedValue += v; open.cost += unitCost * Math.max(0, num(line.qtyOrdered) - num(line.qtyShipped)); }
    }
    orderValue.set(o.id, value);
    open.value += value;
  }
  const jobsPerOrder = new Map();
  for (const j of openJobsRaw) if (j.orderId && orderValue.has(j.orderId)) jobsPerOrder.set(j.orderId, (jobsPerOrder.get(j.orderId) || 0) + 1);
  for (const [orderId] of jobsPerOrder) open.jobValue += orderValue.get(orderId);

  const toWorkingDays = (date) => (date ? Math.floor(((new Date(date).getTime() - now.getTime()) / DAY) * (WORKING_DAYS_PER_WEEK / 7)) : null);
  const openJobs = openJobsRaw.map((j) => ({
    id: j.id,
    type: poolOf(j),
    minutes: minutesFor(j, true),
    dueInDays: toWorkingDays(j.order?.promisedDate || j.dispatchJob?.dueDate || j.order?.requiredDate),
    category: categoryOf(j.orderLine?.product),
    value: j.orderId && jobsPerOrder.has(j.orderId) ? orderValue.get(j.orderId) / jobsPerOrder.get(j.orderId) : 0,
  }));

  // New work a working day, by kind of work center and category.
  const perDay = workingDays(DEMAND_DAYS);
  const arrivalMap = new Map();
  for (const j of recentJobsRaw) {
    const type = poolOf(j) || 'UNASSIGNED';
    const category = categoryOf(j.orderLine?.product);
    const key = `${type}|${category}`;
    const a = arrivalMap.get(key) || arrivalMap.set(key, { type, category, minutes: 0, jobs: 0 }).get(key);
    a.minutes += minutesFor(j, false); a.jobs += 1;
  }
  const arrivals = [...arrivalMap.values()].map((a) => ({ type: a.type, category: a.category, minutesPerDay: a.minutes / perDay, jobsPerDay: a.jobs / perDay }));
  const processed = new Set(arrivals.map((a) => a.category));

  // What was sold in the period, by category.
  const demandMap = new Map();
  const useMap = new Map();
  const leadSeen = new Map();
  let revenueAll = 0;
  let costedAll = 0;
  for (const line of soldLines) {
    const category = categoryOf(line.product);
    const d = demandMap.get(category) || demandMap.set(category, { category, revenue: 0, costedRevenue: 0, cost: 0, lines: 0 }).get(category);
    const revenue = num(line.extendedPrice);
    d.revenue += revenue; d.lines += 1; revenueAll += revenue;
    const unitCost = costOf(line.productId, line.unit);
    if (unitCost !== null && revenue > 0) { d.costedRevenue += revenue; d.cost += unitCost * num(line.qtyOrdered); costedAll += revenue; }
    const useKey = `${category}|${unitClass(line.unit)}`;
    useMap.set(useKey, (useMap.get(useKey) || 0) + num(line.qtyOrdered));
    if (line.order?.promisedDate && line.order?.orderDate && !leadSeen.has(line.order.id)) {
      const days = ((new Date(line.order.promisedDate).getTime() - new Date(line.order.orderDate).getTime()) / DAY) * (WORKING_DAYS_PER_WEEK / 7);
      if (days >= 0 && days <= 180) leadSeen.set(line.order.id, days);
    }
  }
  const demand = [...demandMap.values()].map((d) => ({ ...d, processed: processed.has(d.category) })).sort((a, b) => b.revenue - a.revenue);
  // A category with jobs but no priced lines is still a lever.
  for (const category of processed) if (!demandMap.has(category)) demand.push({ category, revenue: 0, costedRevenue: 0, cost: 0, lines: 0, processed: true });
  const leadTimeDays = leadSeen.size ? Math.max(1, Math.round([...leadSeen.values()].reduce((s, d) => s + d, 0) / leadSeen.size)) : null;

  // Stock available now, by category and unit.
  const stockMap = new Map();
  for (const row of stockRows) {
    const category = categoryOf(row.coil?.product) === 'Not categorized' && row.coil?.form ? String(row.coil.form) : categoryOf(row.coil?.product);
    const unit = unitClass(row.unit);
    const key = `${category}|${unit}`;
    const s = stockMap.get(key) || stockMap.set(key, { category, unit, available: 0, items: 0 }).get(key);
    s.available += num(row.qtyAvailable); s.items += 1;
  }
  const stock = [...stockMap.values()].map((s) => ({ ...s, dailyUse: (useMap.get(`${s.category}|${s.unit}`) || 0) / DEMAND_DAYS })).sort((a, b) => a.category.localeCompare(b.category) || a.unit.localeCompare(b.unit));

  const notes = [];
  if (!centers.length) notes.push('No active work center is on file here, so nothing can be worked off and throughput is zero.');
  if (!recentJobsRaw.length) notes.push(`No job was created in the last ${DEMAND_DAYS} days, so no new work arrives in the model.`);
  if (!soldLines.length) notes.push(`No sales order was entered in the last ${DEMAND_DAYS} days, so revenue is open orders only.`);
  const unpooled = [...new Set(openJobs.filter((j) => !j.type || !centers.some((c) => c.type === j.type)).map((j) => j.type || 'no kind of work'))];
  if (unpooled.length && centers.length) notes.push(`Open jobs for ${unpooled.slice(0, 4).join(', ')} have no work center of that kind here; they are placed on the work centers with the shortest queue.`);

  return {
    asOf: now.toISOString(),
    location,
    horizonDays: Number(horizonDays),
    demandDays: DEMAND_DAYS,
    workCenters: centers,
    openJobs,
    arrivals,
    demand,
    openOrders: open,
    stock,
    leadTimeDays,
    counts: { ...counts, costCoveragePct: revenueAll > 0 && costedAll > 0 ? Math.round((costedAll / revenueAll) * 100) : null },
    notes,
  };
}

/** What the screen offers in its pickers, taken from the baseline. */
function optionsOf(baseline) {
  return {
    horizons: HORIZONS,
    categories: baseline.demand.map((d) => d.category).sort(),
    workCenterTypes: [...new Set(baseline.workCenters.map((w) => w.type))].sort(),
    workCenters: baseline.workCenters.map((w) => ({ id: w.id, code: w.code, name: w.name, type: w.type })),
  };
}

const facts = (baseline) => ({
  asOf: baseline.asOf,
  location: baseline.location,
  workCenters: baseline.workCenters.length,
  openJobs: baseline.openJobs.length,
  openOrders: baseline.openOrders.count,
  openOrderValue: Math.round(baseline.openOrders.value),
  recentJobs: baseline.counts.recentJobs,
  recentRevenue: Math.round(baseline.demand.reduce((s, d) => s + d.revenue, 0)),
  demandDays: baseline.demandDays,
  leadTimeDays: baseline.leadTimeDays,
  costCoveragePct: baseline.counts.costCoveragePct,
});

/** Today's position with no changes, and what the pickers offer. */
export async function getBaseline(query = {}) {
  const baseline = await loadBaseline({ locationId: query.locationId || null, horizonDays: Number(query.horizonDays) || 30 });
  const branches = await requireDb().location.findMany({ where: { isBranch: true, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { name: 'asc' } });
  return { ...runModel(baseline, []), facts: facts(baseline), options: { ...optionsOf(baseline), branches } };
}

/** Works out a set of changes against today's records. Saves the result on the scenario when one is named. */
export async function runSimulation({ scenarioId = null, changes, locationId = null, horizonDays = 30 }, userId = null) {
  const db = requireDb();
  let scenario = null;
  if (scenarioId) {
    scenario = await db.simulationScenario.findUnique({ where: { id: String(scenarioId) } });
    if (!scenario || scenario.status === 'ARCHIVED') throw new SimulationError(404, 'Scenario not found');
  }
  const list = changes ?? scenario?.changes ?? [];
  const baseline = await loadBaseline({ locationId: locationId ?? scenario?.locationId ?? null, horizonDays: Number(horizonDays ?? scenario?.horizonDays) || 30 });
  const error = changesError(list, baseline);
  if (error) throw new SimulationError(400, error);
  const result = { ...runModel(baseline, list), facts: facts(baseline), ranAt: new Date().toISOString() };
  if (scenario) {
    await db.simulationScenario.update({
      where: { id: scenario.id },
      data: { changes: list, locationId: baseline.location?.id || null, horizonDays: baseline.horizonDays, results: result, baseline: result.baseline, status: 'READY' },
    });
    await db.auditLog.create({ data: { category: 'WORKFLOW', eventType: 'SIMULATION_RUN', severity: 'INFO', action: 'UPDATE', userId, resourceType: 'SimulationScenario', resourceId: scenario.id, details: { name: scenario.name, changes: list.length, horizonDays: baseline.horizonDays } } }).catch(() => {});
  }
  return { scenarioId: scenario?.id || null, ...result };
}

async function toApi(rows) {
  const db = requireDb();
  const userIds = [...new Set(rows.map((r) => r.createdById).filter(Boolean))];
  const locationIds = [...new Set(rows.map((r) => r.locationId).filter(Boolean))];
  const [users, locations] = await Promise.all([
    userIds.length ? db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [],
    locationIds.length ? db.location.findMany({ where: { id: { in: locationIds } }, select: { id: true, code: true, name: true } }) : [],
  ]);
  const nameOf = (u) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email : null);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description || '',
    status: row.status,
    changes: Array.isArray(row.changes) ? row.changes : [],
    locationId: row.locationId,
    location: locations.find((l) => l.id === row.locationId) || null,
    horizonDays: row.horizonDays,
    results: row.results && typeof row.results === 'object' && row.results.projected ? row.results : null,
    createdBy: nameOf(users.find((u) => u.id === row.createdById)),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

/** Saved scenarios, newest first. They are shared: leadership sees each other's. */
export async function getScenarios() {
  const rows = await requireDb().simulationScenario.findMany({ where: { status: { not: 'ARCHIVED' } }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: 200 });
  return toApi(rows);
}

function scenarioFields(body, { partial = false } = {}) {
  const data = {};
  if (!partial || body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) throw new SimulationError(400, 'A scenario needs a name');
    data.name = body.name.trim().slice(0, 120);
  }
  if (body.description !== undefined) data.description = body.description ? String(body.description).trim().slice(0, 1000) : null;
  if (body.changes !== undefined) {
    const error = changesError(body.changes);
    if (error) throw new SimulationError(400, error);
    data.changes = body.changes;
  }
  if (body.horizonDays !== undefined) {
    if (!HORIZONS.includes(Number(body.horizonDays))) throw new SimulationError(400, `The horizon is one of: ${HORIZONS.join(', ')} days`);
    data.horizonDays = Number(body.horizonDays);
  }
  if (body.locationId !== undefined) data.locationId = body.locationId ? String(body.locationId) : null;
  return data;
}

async function checkLocation(locationId) {
  if (!locationId) return;
  const found = await requireDb().location.findUnique({ where: { id: locationId }, select: { id: true } });
  if (!found) throw new SimulationError(400, 'That branch is not on file');
}

export async function createScenario(userId, body = {}) {
  const data = scenarioFields(body);
  await checkLocation(data.locationId);
  const row = await requireDb().simulationScenario.create({ data: { ...data, changes: data.changes || [], createdById: userId || null } });
  await requireDb().auditLog.create({ data: { category: 'WORKFLOW', eventType: 'SIMULATION_SCENARIO_SAVED', severity: 'INFO', action: 'CREATE', userId: userId || null, resourceType: 'SimulationScenario', resourceId: row.id, details: { name: row.name } } }).catch(() => {});
  return (await toApi([row]))[0];
}

/** Changes a scenario. A change to its levers, branch or horizon clears the old result: it no longer describes it. */
export async function updateScenario(id, body = {}, userId = null) {
  const db = requireDb();
  const before = await db.simulationScenario.findUnique({ where: { id: String(id) } });
  if (!before || before.status === 'ARCHIVED') throw new SimulationError(404, 'Scenario not found');
  const data = scenarioFields(body, { partial: true });
  if (body.status !== undefined) {
    if (body.status !== 'ARCHIVED') throw new SimulationError(400, 'A scenario can be archived; its other states are set by running it');
    data.status = 'ARCHIVED';
  }
  if (!Object.keys(data).length) throw new SimulationError(400, 'Nothing to update');
  await checkLocation(data.locationId);
  const stale = ['changes', 'horizonDays', 'locationId'].some((k) => data[k] !== undefined && JSON.stringify(data[k]) !== JSON.stringify(before[k]));
  if (stale && data.status !== 'ARCHIVED') Object.assign(data, { results: Prisma.DbNull, baseline: Prisma.DbNull, status: 'DRAFT' });
  const row = await db.simulationScenario.update({ where: { id: before.id }, data });
  await db.auditLog.create({ data: { category: 'WORKFLOW', eventType: data.status === 'ARCHIVED' ? 'SIMULATION_SCENARIO_ARCHIVED' : 'SIMULATION_SCENARIO_SAVED', severity: 'INFO', action: 'UPDATE', userId, resourceType: 'SimulationScenario', resourceId: row.id, details: { name: row.name, changed: Object.keys(data) } } }).catch(() => {});
  return (await toApi([row]))[0];
}

/** The scenarios named, each worked out against today's records, side by side. */
export async function compareScenarios(scenarioIds) {
  const ids = [...new Set(scenarioIds.map(String))];
  if (ids.length < 2 || ids.length > 6) throw new SimulationError(400, 'Pick two to six scenarios to compare');
  const rows = await requireDb().simulationScenario.findMany({ where: { id: { in: ids }, status: { not: 'ARCHIVED' } } });
  if (rows.length !== ids.length) throw new SimulationError(404, 'One of those scenarios is not on file');
  const baselines = new Map();
  const out = [];
  for (const id of ids) {
    const row = rows.find((r) => r.id === id);
    const key = `${row.locationId || ''}|${row.horizonDays}`;
    if (!baselines.has(key)) baselines.set(key, await loadBaseline({ locationId: row.locationId, horizonDays: row.horizonDays }));
    const baseline = baselines.get(key);
    const changes = Array.isArray(row.changes) ? row.changes : [];
    const error = changesError(changes, baseline);
    const result = error ? null : runModel(baseline, changes);
    out.push({ id: row.id, name: row.name, horizonDays: row.horizonDays, location: baseline.location, changes: changes.length, error, baseline: result?.baseline || null, projected: result?.projected || null, delta: result?.delta || null });
  }
  return { asOf: new Date().toISOString(), scenarios: out };
}

export default { loadBaseline, getBaseline, runSimulation, getScenarios, createScenario, updateScenario, compareScenarios };
