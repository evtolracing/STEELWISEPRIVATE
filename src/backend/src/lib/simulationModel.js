/**
 * The what-if model behind Executive > Simulation. Pure functions: the service reads the company's records into a
 * "baseline" and this file works out what a set of changes would do to it. The same sum is run twice, once with no
 * changes and once with them, so the two columns on the screen always come from the same method.
 *
 * How it works, in plain words:
 *   - Work centers of one kind (saws, lasers ...) are a pool. A pool has working minutes a day.
 *   - The jobs open today are that pool's queue, soonest promise first.
 *   - New work arrives each working day at the rate it arrived over the last 90 days.
 *   - Day by day over the horizon each pool works off its queue with the minutes it has.
 *   - A job is on time when it is finished by the day it was promised; new work is on time when it is finished
 *     within the promised lead time.
 *   - Revenue is the open order value that gets finished plus new orders at the recent rate, for the share of new
 *     work the plant keeps up with. Margin uses only revenue whose material cost is on file.
 *
 * The changes (levers):
 *   { type: 'DEMAND', category: 'ALL' | <category>, pct }          more or less new work and new orders
 *   { type: 'SHIFT', workCenterType: 'ALL' | <type>, shifts, costPerShiftDay? }   add (+) or remove (-) shifts on each machine of the kind
 *   { type: 'MACHINE_DOWN', workCenterId, days }                    one machine does no work for the first N working days
 *   { type: 'PRICE', pct }                                          selling prices on new orders
 *   { type: 'LEAD_TIME', days }                                     promise new orders N working days later (+) or sooner (-)
 */
export const CHANGE_TYPES = ['DEMAND', 'SHIFT', 'MACHINE_DOWN', 'PRICE', 'LEAD_TIME'];
export const HORIZONS = [30, 60, 90];
export const SHIFT_MINUTES = 480;
export const DEFAULT_JOB_MINUTES = 60;
export const DEFAULT_LEAD_DAYS = 5;
export const WORKING_DAYS_PER_WEEK = 5;
const UNASSIGNED = 'UNASSIGNED';

const round = (n, places = 1) => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10 ** places) / 10 ** places);
const sum = (list, f) => list.reduce((s, x) => s + (f(x) || 0), 0);
export const workingDays = (calendarDays) => Math.round((calendarDays * WORKING_DAYS_PER_WEEK) / 7);

/**
 * What is wrong with a list of changes, or null. A change that names a category, a kind of work center or a
 * machine that is not in today's records is not an error: a saved scenario outlives them. It does nothing, and
 * the result says so.
 */
export function changesError(changes) {
  if (!Array.isArray(changes)) return 'changes must be a list';
  if (changes.length > 40) return 'A scenario holds at most 40 changes';
  const pctOk = (v, lo, hi) => Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi;
  for (const [i, c] of changes.entries()) {
    const at = `Change ${i + 1}`;
    if (!c || typeof c !== 'object' || !CHANGE_TYPES.includes(c.type)) return `${at}: the kind of change must be one of ${CHANGE_TYPES.join(', ')}`;
    if (c.type === 'DEMAND') {
      if (!pctOk(c.pct, -100, 500)) return `${at}: the demand change is a percentage from -100 to 500`;
      if (typeof c.category !== 'string' || !c.category.trim()) return `${at}: pick a category, or all categories`;
    }
    if (c.type === 'SHIFT') {
      if (!Number.isInteger(Number(c.shifts)) || Number(c.shifts) === 0 || Math.abs(Number(c.shifts)) > 2) return `${at}: add or remove one or two shifts`;
      if (typeof c.workCenterType !== 'string' || !c.workCenterType.trim()) return `${at}: pick a kind of work center, or all of them`;
      if (c.costPerShiftDay !== undefined && c.costPerShiftDay !== null && c.costPerShiftDay !== '' && !pctOk(c.costPerShiftDay, 0, 1e6)) return `${at}: the cost of a shift for a day must be zero or more`;
    }
    if (c.type === 'MACHINE_DOWN') {
      if (!Number.isInteger(Number(c.days)) || Number(c.days) < 1 || Number(c.days) > 90) return `${at}: a machine is down for 1 to 90 working days`;
      if (typeof c.workCenterId !== 'string' || !c.workCenterId) return `${at}: pick the machine that is down`;
    }
    if (c.type === 'PRICE' && !pctOk(c.pct, -50, 100)) return `${at}: the price change is a percentage from -50 to 100`;
    if (c.type === 'LEAD_TIME' && (!Number.isInteger(Number(c.days)) || Math.abs(Number(c.days)) > 60)) return `${at}: the lead time change is a whole number of working days from -60 to 60`;
  }
  return null;
}

/** The levers of a list of changes, added up. */
function leversOf(changes, baseline) {
  const demand = new Map();
  let demandAll = 0;
  const shifts = new Map();
  let shiftsAll = 0;
  let shiftCost = 0;
  const down = new Map();
  let pricePct = 0;
  let leadDays = 0;
  const ignored = [];
  for (const c of changes) {
    if (c.type === 'DEMAND') {
      if (c.category === 'ALL') demandAll += Number(c.pct);
      else {
        demand.set(c.category, (demand.get(c.category) || 0) + Number(c.pct));
        if (!baseline.demand.some((d) => d.category === c.category)) ignored.push(`No order or job in the last ${baseline.demandDays} days was for "${c.category}", so the demand change for it does nothing.`);
      }
    } else if (c.type === 'SHIFT') {
      const n = Number(c.shifts);
      if (c.workCenterType === 'ALL') shiftsAll += n; else shifts.set(c.workCenterType, (shifts.get(c.workCenterType) || 0) + n);
      const machines = baseline.workCenters.filter((w) => c.workCenterType === 'ALL' || w.type === c.workCenterType).length;
      if (!machines) ignored.push(`There is no active work center of the kind "${c.workCenterType}" here, so the shift change for it does nothing.`);
      // Added shifts cost money; removed shifts save it.
      if (Number(c.costPerShiftDay) > 0) shiftCost += n * Number(c.costPerShiftDay) * machines;
    } else if (c.type === 'MACHINE_DOWN') {
      if (baseline.workCenters.some((w) => w.id === c.workCenterId)) down.set(c.workCenterId, Math.max(down.get(c.workCenterId) || 0, Number(c.days)));
      else ignored.push('A machine named in this scenario is no longer on file here, so its downtime is left out.');
    } else if (c.type === 'PRICE') pricePct += Number(c.pct);
    else if (c.type === 'LEAD_TIME') leadDays += Number(c.days);
  }
  return { demand, demandAll, shifts, shiftsAll, shiftCost, down, pricePct, leadDays, ignored };
}

const demandFactor = (levers, category) => Math.max(0, 1 + (levers.demandAll + (levers.demand.get(category) || 0)) / 100);

/**
 * One pass over the horizon. Returns the figures for one column of the screen.
 * baseline: see services/simulationService.js loadBaseline(). levers: leversOf(...).
 */
function project(baseline, levers) {
  const days = workingDays(baseline.horizonDays);
  const leadDays = Math.max(1, (baseline.leadTimeDays || DEFAULT_LEAD_DAYS) + levers.leadDays);

  // The pools: minutes a day for each day of the horizon.
  const pools = new Map();
  for (const w of baseline.workCenters) {
    const key = w.type || UNASSIGNED;
    const pool = pools.get(key) || pools.set(key, { type: key, machines: 0, perDay: Array(days).fill(0), queue: [], arrivals: 0, arrivalsByCategory: [] }).get(key);
    const extra = (levers.shiftsAll + (levers.shifts.get(key) || 0)) * SHIFT_MINUTES;
    const minutes = Math.min(1440, Math.max(0, w.minutesPerDay + extra));
    const downDays = levers.down.get(w.id) || 0;
    pool.machines += 1;
    for (let d = 0; d < days; d += 1) pool.perDay[d] += d < downDays ? 0 : minutes;
  }
  const ensure = (key) => pools.get(key) || pools.set(key, { type: key, machines: 0, perDay: Array(days).fill(0), queue: [], arrivals: 0, arrivalsByCategory: [] }).get(key);

  // Open jobs join the queue of their kind of work center. A job with no kind goes to the pool that would reach it soonest.
  const pending = [...baseline.openJobs].sort((a, b) => (a.dueInDays ?? 1e9) - (b.dueInDays ?? 1e9));
  for (const job of pending.filter((j) => j.type && pools.has(j.type))) pools.get(job.type).queue.push({ ...job });
  for (const job of pending.filter((j) => !(j.type && pools.has(j.type)))) {
    const open = [...pools.values()].filter((p) => p.perDay.some((m) => m > 0));
    const target = open.length
      ? open.reduce((best, p) => (sum(p.queue, (q) => q.minutes) / Math.max(1, Math.max(...p.perDay)) < sum(best.queue, (q) => q.minutes) / Math.max(1, Math.max(...best.perDay)) ? p : best))
      : ensure(job.type || UNASSIGNED);
    target.queue.push({ ...job });
  }
  for (const p of pools.values()) p.queue.sort((a, b) => (a.dueInDays ?? 1e9) - (b.dueInDays ?? 1e9));

  // New work each working day, by pool and category.
  for (const a of baseline.arrivals) {
    const pool = pools.has(a.type) ? pools.get(a.type) : null;
    if (!pool) continue;
    const minutes = a.minutesPerDay * demandFactor(levers, a.category);
    const jobs = a.jobsPerDay * demandFactor(levers, a.category);
    pool.arrivalsByCategory.push({ category: a.category, minutes, jobs });
    pool.arrivals += minutes;
  }

  let jobsDone = 0;
  let dueDone = 0;
  let dueOnTime = 0;
  let dueOpen = 0;
  let openValueDone = 0;
  let arrived = 0;
  let arrivedDone = 0;
  let newJobs = 0;
  let newJobsDone = 0;
  let newOnTime = 0;
  let worked = 0;
  let available = 0;
  const poolRows = [];
  for (const pool of pools.values()) {
    const queueStart = sum(pool.queue, (q) => q.minutes);
    const newWork = []; // { day, minutes, jobs, left }
    let poolWorked = 0;
    const jobsPerMinute = pool.arrivals > 0 ? sum(pool.arrivalsByCategory, (c) => c.jobs) / pool.arrivals : 0;
    for (let d = 0; d < days; d += 1) {
      let cap = pool.perDay[d];
      available += cap;
      while (cap > 0 && pool.queue.length) {
        const job = pool.queue[0];
        const take = Math.min(cap, job.minutes);
        job.minutes -= take; cap -= take; poolWorked += take;
        if (job.minutes <= 1e-9) {
          pool.queue.shift();
          jobsDone += 1;
          openValueDone += job.value || 0;
          // A job already past its promise is late however soon it is finished.
          if (job.dueInDays !== null && job.dueInDays !== undefined) { dueDone += 1; if (job.dueInDays >= 0 && d <= job.dueInDays) dueOnTime += 1; }
        }
      }
      if (pool.arrivals > 0) newWork.push({ day: d, left: pool.arrivals, minutes: pool.arrivals });
      while (cap > 0 && newWork.length) {
        const lot = newWork[0];
        const take = Math.min(cap, lot.left);
        lot.left -= take; cap -= take; poolWorked += take;
        if (lot.left <= 1e-9) {
          newWork.shift();
          const jobs = lot.minutes * jobsPerMinute;
          newJobs += jobs; newJobsDone += jobs; arrivedDone += lot.minutes;
          if (d - lot.day < leadDays) newOnTime += jobs;
        }
      }
    }
    // Work left at the end: what is still in the queue is late if it was due inside the horizon.
    for (const job of pool.queue) if (job.dueInDays !== null && job.dueInDays !== undefined && job.dueInDays < days) dueOpen += 1;
    const partDone = sum(newWork, (l) => l.minutes - l.left);
    arrivedDone += partDone;
    newJobsDone += partDone * jobsPerMinute;
    // New work still waiting longer than the promise is late.
    const lateWaiting = sum(newWork.filter((l) => days - l.day >= leadDays), (l) => l.minutes) * jobsPerMinute;
    newJobs += lateWaiting;
    arrived += pool.arrivals * days;
    worked += poolWorked;
    const queueEnd = sum(pool.queue, (q) => q.minutes) + sum(newWork, (l) => l.left);
    const lastDay = pool.perDay[days - 1] || 0;
    const capTotal = sum(pool.perDay, (m) => m);
    poolRows.push({
      type: pool.type,
      machines: pool.machines,
      minutesPerDay: round(capTotal / Math.max(days, 1), 0),
      queueMinutesNow: round(queueStart, 0),
      newMinutesPerDay: round(pool.arrivals, 0),
      queueMinutesAtEnd: round(queueEnd, 0),
      backlogDaysAtEnd: lastDay > 0 ? round(queueEnd / lastDay, 1) : queueEnd > 0 ? null : 0,
      utilizationPct: capTotal > 0 ? round((poolWorked / capTotal) * 100, 0) : null,
      noCapacity: capTotal === 0 && (queueStart > 0 || pool.arrivals > 0),
    });
  }

  const keepUp = arrived > 0 ? Math.min(1, arrivedDone / arrived) : 1;
  const totalQueueEnd = sum(poolRows, (p) => p.queueMinutesAtEnd);
  const lastDayCap = sum([...pools.values()], (p) => p.perDay[days - 1] || 0);
  const judged = dueDone + dueOpen + newJobs;
  const weeks = days / WORKING_DAYS_PER_WEEK;

  // Money. New orders at the recent rate, scaled by the demand and price levers and by the share of new work kept up with.
  const priceFactor = 1 + levers.pricePct / 100;
  let newRevenue = 0;
  let costedRevenue = 0;
  let cost = 0;
  for (const d of baseline.demand) {
    const f = demandFactor(levers, d.category) * (baseline.horizonDays / baseline.demandDays) * (d.processed ? keepUp : 1);
    newRevenue += d.revenue * f * priceFactor;
    costedRevenue += d.costedRevenue * f * priceFactor;
    cost += d.cost * f;
  }
  // Open orders with no job ship from stock; those with jobs ship as their jobs are finished.
  const open = baseline.openOrders;
  const openRevenue = Math.max(0, open.value - open.jobValue) + Math.min(open.jobValue, openValueDone);
  const openShare = open.value > 0 ? Math.min(1, openRevenue / open.value) : 0;
  const openCosted = baseline.openOrders.costedValue * openShare;
  const openCost = baseline.openOrders.cost * openShare;
  const shiftCost = levers.shiftCost * days;
  const marginBase = costedRevenue + openCosted;
  const marginDollars = marginBase > 0 ? marginBase - cost - openCost - shiftCost : null;

  return {
    throughputJobsPerWeek: round((jobsDone + newJobsDone) / Math.max(weeks, 1e-9), 1),
    onTimePct: judged > 0 ? round(((dueOnTime + newOnTime) / judged) * 100, 1) : null,
    backlogDays: lastDayCap > 0 ? round(totalQueueEnd / lastDayCap, 1) : totalQueueEnd > 0 ? null : 0,
    utilizationPct: available > 0 ? round((worked / available) * 100, 0) : null,
    revenue: round(openRevenue + newRevenue, 0),
    marginPct: marginDollars === null ? null : round((marginDollars / marginBase) * 100, 1),
    marginDollars: marginDollars === null ? null : round(marginDollars, 0),
    addedShiftCost: round(shiftCost, 0),
    newWorkKeptUpPct: round(keepUp * 100, 0),
    promisedLeadDays: leadDays,
    pools: poolRows.sort((a, b) => a.type.localeCompare(b.type)),
    stock: baseline.stock.map((s) => {
      const use = s.dailyUse * demandFactor(levers, s.category);
      const cover = use > 0 ? s.available / use : null;
      return { category: s.category, unit: s.unit, available: round(s.available, 0), dailyUse: round(use, 1), daysOfCover: cover === null ? null : round(cover, 0), runsOutInHorizon: cover !== null && cover < baseline.horizonDays };
    }),
  };
}

const NO_LEVERS = { demand: new Map(), demandAll: 0, shifts: new Map(), shiftsAll: 0, shiftCost: 0, down: new Map(), pricePct: 0, leadDays: 0, ignored: [] };
const KPI = ['throughputJobsPerWeek', 'onTimePct', 'backlogDays', 'utilizationPct', 'revenue', 'marginPct', 'marginDollars'];

/** The baseline column, the scenario column, the difference, and everything the figures assume. */
export function runModel(baseline, changes = []) {
  const levers = leversOf(changes, baseline);
  const base = project(baseline, NO_LEVERS);
  const scenario = project(baseline, levers);
  const delta = Object.fromEntries(KPI.map((k) => [k, base[k] === null || scenario[k] === null ? null : round(scenario[k] - base[k], k === 'revenue' || k === 'marginDollars' ? 0 : 1)]));
  return { horizonDays: baseline.horizonDays, workingDays: workingDays(baseline.horizonDays), baseline: base, projected: scenario, delta, assumptions: assumptionsOf(baseline, levers, changes), notes: [...baseline.notes, ...new Set(levers.ignored)] };
}

/** Every assumption behind the figures, in sentences a reader can check. */
export function assumptionsOf(baseline, levers, changes) {
  const out = [
    `The horizon is ${baseline.horizonDays} days, counted as ${workingDays(baseline.horizonDays)} working days (${WORKING_DAYS_PER_WEEK} a week).`,
    `Capacity is the working minutes a day on file for each of the ${baseline.workCenters.length} active work centers${baseline.counts.defaultCapacity ? `; ${baseline.counts.defaultCapacity} with none on file are counted at one ${SHIFT_MINUTES / 60}-hour shift` : ''}.`,
    `The queue is the ${baseline.openJobs.length} jobs open now, soonest promised date first.`,
    baseline.counts.jobsWithOwnTime === baseline.openJobs.length
      ? 'Every open job has its own scheduled time on file.'
      : `${baseline.counts.jobsWithOwnTime} open jobs have their own scheduled time; ${baseline.counts.jobsWithAverageTime} use the average time of finished jobs on the same kind of work center; ${baseline.counts.jobsWithDefaultTime} use ${DEFAULT_JOB_MINUTES} minutes because no time is on file.`,
    `New work arrives each working day at the rate jobs were created in the last ${baseline.demandDays} days (${baseline.counts.recentJobs} jobs).`,
    baseline.leadTimeDays
      ? `New orders are promised in ${baseline.leadTimeDays} working days, the average of confirmed orders in the last ${baseline.demandDays} days.`
      : `New orders are promised in ${DEFAULT_LEAD_DAYS} working days; recent orders carry no promised date to measure it from.`,
    `Revenue is the value still open on confirmed orders (${baseline.openOrders.count} orders) that gets finished in the horizon, plus new orders at the rate of the last ${baseline.demandDays} days.`,
    baseline.counts.costCoveragePct === null
      ? 'No material cost is on file for the products sold, so margin cannot be worked out.'
      : `Margin is selling price less material cost, for the ${baseline.counts.costCoveragePct}% of revenue whose stock has a unit cost on file. Labor, freight and overhead are not in it.`,
    'Stock cover is what is available now divided by daily use over the same period; receipts on order are not added.',
  ];
  if (levers.pricePct !== 0) out.push('A price change applies to new orders only, and volume stays as it is. Add a demand change to model volume lost or won by the new price.');
  if (changes.some((c) => c.type === 'SHIFT')) out.push(`One shift is ${SHIFT_MINUTES / 60} hours on each machine of the kind chosen. ${levers.shiftCost ? 'The cost entered for a shift is taken off margin.' : 'No cost was entered for the shift, so margin does not include its labor.'}`);
  if (levers.down.size) out.push('A machine that is down does no work for the first days of the horizon; its queue waits or is worked by the other machines of its kind.');
  if (levers.leadDays !== 0) out.push('A lead time change moves the promise on new orders only; orders already promised keep their date.');
  return out;
}
