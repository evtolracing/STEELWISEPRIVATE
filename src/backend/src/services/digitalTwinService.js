/**
 * Executive > Digital Twin: one branch's plant as it stands now, read from the records the floor writes.
 *
 *   Work centers   the job running on each, how many jobs wait for it, minutes worked today against the minutes it
 *                  has in a day (from the time clock), and whether it is down (an open downtime record, a machine
 *                  taken out of service, or maintenance work under way on a machine at that work center).
 *   Stock          what is on hand, available, allocated and on hold, by category.
 *   Trucks         shipments leaving or delivered today; purchase orders due and transfers on their way in.
 *
 * "Today" is the branch's own day (its time zone). Nothing is filled in.
 */
import prisma from '../lib/db.js';
import { minutesPerDay } from '../lib/capacityPlan.js';
import { currentScope } from '../lib/branchScope.js';

const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const refuse = (status, message) => Object.assign(new Error(message), { status });
const DOWN_ASSET = ['OUT_OF_SERVICE', 'MAINTENANCE', 'SAFETY_HOLD', 'QUALITY_HOLD'];
const QUEUED_JOB = ['ORDERED', 'SCHEDULED'];
const QUEUED_STEP = ['PENDING', 'SCHEDULED', 'READY'];

/** The instant a calendar day starts in a time zone. Pure. */
export function startOfDayIn(timeZone, now = new Date()) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(now);
  } catch {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
  const p = Object.fromEntries(parts.filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]));
  const sinceMidnight = ((p.hour * 60 + p.minute) * 60 + p.second) * 1000 + now.getMilliseconds();
  return new Date(now.getTime() - sinceMidnight);
}

/** Minutes of clock entries that fall inside [from, to]. An entry still open counts up to `to`. Pure. */
export function minutesWithin(logs, from, to) {
  let ms = 0;
  for (const log of logs) {
    const start = Math.max(new Date(log.startAt).getTime(), from.getTime());
    const end = Math.min(log.endAt ? new Date(log.endAt).getTime() : to.getTime(), to.getTime());
    if (end > start) ms += end - start;
  }
  return Math.round(ms / 60000);
}

/** What a work center is doing, from the facts read for it. Pure. */
export function stateOf({ isActive, down, running, queue }) {
  if (isActive === false) return 'OFFLINE';
  if (down) return 'DOWN';
  if (running) return 'RUNNING';
  return queue > 0 ? 'WAITING' : 'IDLE';
}

/** Minutes worked today as a share of the day's minutes; null when the work center has no minutes a day on file. Pure. */
export const utilizationPct = (workedMinutes, perDay) => (perDay ? Math.min(100, Math.round((workedMinutes / perDay) * 100)) : null);

export async function digitalTwin(locationId = null, now = new Date()) {
  const db = prisma;
  if (!db) throw refuse(503, 'Database is not configured');
  const mine = currentScope()?.branches ?? null;
  const allBranches = await db.location.findMany({
    where: { isBranch: true, isActive: true, ...(mine && { id: { in: mine } }) },
    select: { id: true, code: true, name: true, city: true, state: true, timezone: true, _count: { select: { workCenters: true } } },
    orderBy: { name: 'asc' },
  });
  const branches = allBranches.map(({ _count, ...b }) => ({ ...b, workCenters: _count.workCenters }));
  if (!branches.length) return { asOf: now.toISOString(), branches: [], branch: null, workCenters: [], stock: [], outbound: [], inbound: [], totals: null };
  const branch = locationId ? branches.find((b) => b.id === locationId) : [...branches].sort((a, b) => b.workCenters - a.workCenters)[0];
  if (!branch) throw refuse(404, 'That location is not on file, or it is not one of yours');

  const dayStart = startOfDayIn(branch.timezone || 'America/Detroit', now);
  const dayEnd = new Date(dayStart.getTime() + 86400000);

  const centers = await db.workCenter.findMany({ where: { locationId: branch.id }, select: { id: true, code: true, name: true, type: true, capacity: true, isActive: true }, orderBy: { code: 'asc' } });
  const ids = centers.map((c) => c.id);
  const [jobs, steps, logs, assets, stockRows, outboundRows, purchaseOrders, transfers] = await Promise.all([
    ids.length ? db.job.findMany({
      where: { workCenterId: { in: ids }, status: { in: [...QUEUED_JOB, 'IN_PROCESS'] } },
      select: { id: true, jobNumber: true, status: true, workCenterId: true, actualStart: true, operationType: true, order: { select: { orderNumber: true, promisedDate: true, buyer: { select: { name: true } } } } },
      orderBy: [{ actualStart: 'asc' }, { createdAt: 'asc' }], take: 5000,
    }) : [],
    ids.length ? db.dispatchOperation.findMany({
      where: { assignedWorkCenterId: { in: ids }, status: { in: [...QUEUED_STEP, 'IN_PROCESS'] }, dispatchJob: { job: { status: { in: [...QUEUED_JOB, 'IN_PROCESS'] } } } },
      select: { id: true, name: true, status: true, assignedWorkCenterId: true, actualStart: true, dispatchJob: { select: { jobId: true, jobNumber: true, customerName: true, dueDate: true } } },
      orderBy: [{ actualStart: 'asc' }, { createdAt: 'asc' }], take: 5000,
    }) : [],
    ids.length ? db.dispatchTimeLog.findMany({
      where: { workCenterId: { in: ids }, startAt: { lt: dayEnd }, OR: [{ endAt: null }, { endAt: { gte: dayStart } }] },
      select: { workCenterId: true, startAt: true, endAt: true, status: true }, take: 20000,
    }) : [],
    ids.length ? db.asset.findMany({
      where: { workCenterId: { in: ids }, isActive: true },
      select: {
        id: true, assetNumber: true, name: true, status: true, statusReason: true, workCenterId: true,
        downtimeRecords: { where: { endTime: null }, select: { id: true, type: true, startTime: true, reasonDescription: true }, orderBy: { startTime: 'desc' }, take: 1 },
        maintenanceOrders: { where: { status: 'IN_PROGRESS' }, select: { id: true, woNumber: true, title: true, actualStart: true }, take: 1 },
      },
    }) : [],
    db.inventory.findMany({
      where: { locationId: branch.id, status: 'ACTIVE' },
      select: { qtyOnHand: true, qtyAvailable: true, qtyAllocated: true, qtyOnHold: true, qtyInTransit: true, unit: true, coil: { select: { form: true, product: { select: { category: true, division: true } } } } },
      take: 100000,
    }),
    db.shipment.findMany({
      where: { fromLocationId: branch.id, OR: [
        { status: { in: ['PENDING', 'LOADING'] }, scheduledDate: { lt: dayEnd } },
        { status: { in: ['PENDING', 'LOADING'] }, scheduledDate: null },
        { shippedAt: { gte: dayStart, lt: dayEnd } },
        { deliveredAt: { gte: dayStart, lt: dayEnd } },
      ] },
      select: { id: true, shipmentNumber: true, status: true, scheduledDate: true, shippedAt: true, deliveredAt: true, carrierName: true, totalWeightLb: true, items: { select: { weightLb: true } }, order: { select: { orderNumber: true, shipToCity: true, shipToState: true, buyer: { select: { name: true, city: true, state: true } } } } },
      orderBy: [{ scheduledDate: 'asc' }, { createdAt: 'asc' }], take: 200,
    }),
    db.order.findMany({
      where: { orderType: 'PO', locationId: branch.id, status: { in: ['CONFIRMED', 'PARTIAL'] }, OR: [{ promisedDate: { lt: dayEnd } }, { promisedDate: null, requiredDate: { lt: dayEnd } }] },
      select: { id: true, orderNumber: true, status: true, promisedDate: true, requiredDate: true, seller: { select: { name: true } }, lines: { select: { qtyOrdered: true, qtyReceived: true, unit: true } } },
      orderBy: [{ promisedDate: 'asc' }], take: 200,
    }),
    db.stockTransfer.findMany({
      where: { toLocationId: branch.id, status: 'SHIPPED' },
      select: { id: true, transferNumber: true, status: true, shippedAt: true, carrier: true, fromLocation: { select: { code: true, name: true } }, _count: { select: { lines: true } } },
      orderBy: { shippedAt: 'asc' }, take: 200,
    }),
  ]);

  const workCenters = centers.map((c) => {
    const ownJobs = jobs.filter((j) => j.workCenterId === c.id);
    const ownSteps = steps.filter((s) => s.assignedWorkCenterId === c.id);
    const runningStep = ownSteps.find((s) => s.status === 'IN_PROCESS');
    const runningJob = ownJobs.find((j) => j.status === 'IN_PROCESS');
    const running = runningJob
      ? { jobId: runningJob.id, jobNumber: runningJob.jobNumber, customer: runningJob.order?.buyer?.name || null, orderNumber: runningJob.order?.orderNumber || null, step: runningJob.operationType || null, since: runningJob.actualStart, due: runningJob.order?.promisedDate || null }
      : runningStep
        ? { jobId: runningStep.dispatchJob?.jobId || null, jobNumber: runningStep.dispatchJob?.jobNumber || null, customer: runningStep.dispatchJob?.customerName || null, orderNumber: null, step: runningStep.name, since: runningStep.actualStart, due: runningStep.dispatchJob?.dueDate || null }
        : null;
    const waiting = new Set([
      ...ownJobs.filter((j) => QUEUED_JOB.includes(j.status)).map((j) => j.id),
      ...ownSteps.filter((s) => QUEUED_STEP.includes(s.status)).map((s) => s.dispatchJob?.jobId).filter(Boolean),
    ]);
    if (running?.jobId) waiting.delete(running.jobId);
    const ownAssets = assets.filter((a) => a.workCenterId === c.id);
    const downAsset = ownAssets.find((a) => a.downtimeRecords.length || a.maintenanceOrders.length || DOWN_ASSET.includes(a.status));
    const down = downAsset ? {
      asset: `${downAsset.assetNumber} ${downAsset.name}`,
      reason: downAsset.downtimeRecords[0]?.reasonDescription || downAsset.maintenanceOrders[0]?.title || downAsset.statusReason || String(downAsset.status).replace(/_/g, ' ').toLowerCase(),
      since: downAsset.downtimeRecords[0]?.startTime || downAsset.maintenanceOrders[0]?.actualStart || null,
      workOrder: downAsset.maintenanceOrders[0]?.woNumber || null,
    } : null;
    const perDay = minutesPerDay(c.capacity);
    const worked = minutesWithin(logs.filter((l) => l.workCenterId === c.id), dayStart, now);
    return {
      id: c.id, code: c.code, name: c.name, type: c.type, isActive: c.isActive,
      state: stateOf({ isActive: c.isActive, down, running, queue: waiting.size }),
      running, queueDepth: waiting.size, down,
      minutesPerDay: perDay, workedMinutesToday: worked, utilizationPct: utilizationPct(worked, perDay),
    };
  });

  const stockMap = new Map();
  for (const row of stockRows) {
    const category = row.coil?.product?.category || (row.coil?.form ? String(row.coil.form) : row.coil?.product?.division) || 'Not categorized';
    const unit = String(row.unit || 'LB').toUpperCase();
    const key = `${category}|${unit}`;
    const s = stockMap.get(key) || stockMap.set(key, { category, unit, items: 0, onHand: 0, available: 0, allocated: 0, onHold: 0, inTransit: 0 }).get(key);
    s.items += 1; s.onHand += num(row.qtyOnHand); s.available += num(row.qtyAvailable); s.allocated += num(row.qtyAllocated); s.onHold += num(row.qtyOnHold); s.inTransit += num(row.qtyInTransit);
  }
  const stock = [...stockMap.values()].map((s) => ({ ...s, onHand: Math.round(s.onHand), available: Math.round(s.available), allocated: Math.round(s.allocated), onHold: Math.round(s.onHold), inTransit: Math.round(s.inTransit) }))
    .sort((a, b) => a.category.localeCompare(b.category) || a.unit.localeCompare(b.unit));

  const outbound = outboundRows.map((s) => {
    const weight = s.items.reduce((sum, it) => sum + num(it.weightLb), 0) || num(s.totalWeightLb) || null;
    return {
      id: s.id, shipmentNumber: s.shipmentNumber, status: s.status, scheduledDate: s.scheduledDate, shippedAt: s.shippedAt, deliveredAt: s.deliveredAt,
      late: ['PENDING', 'LOADING'].includes(s.status) && !!s.scheduledDate && new Date(s.scheduledDate) < dayStart,
      carrier: s.carrierName, weightLb: weight, orderNumber: s.order?.orderNumber || null, customer: s.order?.buyer?.name || null,
      deliverTo: [s.order?.shipToCity || s.order?.buyer?.city, s.order?.shipToState || s.order?.buyer?.state].filter(Boolean).join(', ') || null,
    };
  });
  const inbound = [
    ...purchaseOrders.map((po) => {
      const due = po.promisedDate || po.requiredDate;
      return { id: po.id, kind: 'PURCHASE_ORDER', number: po.orderNumber, from: po.seller?.name || null, status: po.status, due, late: !!due && new Date(due) < dayStart, lines: po.lines.length, openLines: po.lines.filter((l) => num(l.qtyReceived) < num(l.qtyOrdered)).length };
    }),
    ...transfers.map((t) => ({ id: t.id, kind: 'TRANSFER', number: t.transferNumber, from: t.fromLocation ? `${t.fromLocation.code} ${t.fromLocation.name}` : null, status: 'IN_TRANSIT', due: null, shippedAt: t.shippedAt, late: false, lines: t._count.lines, openLines: t._count.lines, carrier: t.carrier })),
  ];

  const active = workCenters.filter((w) => w.isActive);
  const measured = active.filter((w) => w.utilizationPct !== null);
  return {
    asOf: now.toISOString(),
    dayStart: dayStart.toISOString(),
    branches,
    branch,
    workCenters,
    stock,
    outbound,
    inbound,
    totals: {
      workCenters: active.length,
      running: active.filter((w) => w.state === 'RUNNING').length,
      waiting: active.filter((w) => w.state === 'WAITING').length,
      idle: active.filter((w) => w.state === 'IDLE').length,
      down: active.filter((w) => w.state === 'DOWN').length,
      jobsWaiting: active.reduce((s, w) => s + w.queueDepth, 0),
      utilizationPct: measured.length ? Math.round(measured.reduce((s, w) => s + w.utilizationPct, 0) / measured.length) : null,
      outboundToday: outbound.length,
      inboundToday: inbound.length,
    },
  };
}
