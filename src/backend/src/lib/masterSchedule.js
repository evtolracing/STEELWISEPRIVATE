/**
 * The master schedule: the order of the work on every machine of a location, and when each step is planned
 * to start and finish (owner, 2026-12-09: "schedule the jobs for the master schedule, run the shop floor, keep
 * every job at the top of the machine's job list by due date with the ability to manager override job priority").
 *
 * Pure functions, so every rule here is unit tested (test/masterSchedule.test.js). lib/masterScheduleRun.js reads
 * the facts from the database, calls planLocation and saves what changed.
 *
 * How a machine's list is ordered (owner's decisions of 2026-12-09):
 *   1. the step being worked;
 *   2. steps of jobs a manager pinned to the top, the earliest pin first (a pin can carry an end date);
 *   3. job priority, 5 (hot) down to 1 (low). Most jobs are 3, so for most of the list the next rule decides;
 *   4. the "start by" time: the latest the step can start and its job still ship on its date. It is worked back
 *      from the ship date through every step still to do, so a job with four steps left comes ahead of a job due
 *      a day sooner with one short step left;
 *   5. then the ship date, the job number and the step number, so the order is the same every time.
 * The step that is next up on a machine keeps that place when the list is worked out again, unless a job is pinned
 * or given a higher priority ahead of it: an operator is never handed a different next job only because the plan
 * was redone (plan risk "a schedule that jumps around").
 *
 * Time. A machine works the minutes a day on its record (shiftCapacityMinutesPerDay or hoursPerDay). No shift
 * calendar is on file, so a machine's working minutes are spread evenly over the day: a machine of 480 minutes a
 * day takes three clock minutes for each working minute. A machine with no minutes a day on file is timed as if
 * it ran around the clock, and the plan says so in its notes. A step with no time estimate takes no time and is
 * marked, so nothing is invented.
 */

const DAY = 1440;
const MS = 60000;
/** The statuses of a step that still has to be done. */
export const OPEN_STEP = new Set(['PENDING', 'SCHEDULED', 'IN_PROCESS']);
/** Less slack than this (clock minutes) between planned finish and the ship date: at risk. */
export const AT_RISK_MINUTES = 240;

const time = (v) => (v == null || v === '' ? null : new Date(v).getTime());
const iso = (t) => (t == null || !Number.isFinite(t) ? null : new Date(t).toISOString());

/** Clock minutes a machine of `perDay` working minutes a day takes for `minutes` of work. */
export function clockMinutes(minutes, perDay) {
  const m = Math.max(0, Number(minutes) || 0);
  if (!(Number(perDay) > 0)) return m;
  return m * (DAY / Math.min(Number(perDay), DAY));
}

/** True while a job's pin holds: it was pinned and its end date, when it has one, is still ahead. */
export function pinHolds(job, now) {
  if (!job?.pinnedAt) return false;
  const until = time(job.pinUntil);
  return until == null || until > now;
}

/** A job's priority as a number from 1 (low) to 5 (hot); 3 when none is on file. */
export function priorityNumber(p) {
  const n = Number(p);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 3;
}

/**
 * Minutes of work left on a step: its estimate less the time already clocked on it (a started step keeps at least
 * one minute, so it is never planned as finished before it is). null when the step has no estimate.
 */
export function minutesLeft(op) {
  const est = Number(op.estimatedMinutes);
  if (!(est > 0)) return null;
  if (op.status !== 'IN_PROCESS') return est;
  return Math.max(1, est - (Number(op.workedMinutes) || 0));
}

/**
 * The "start by" time of each open step of one job: the latest moment it can start and the job still ship on its
 * date, working back from the ship date through the steps still to do, each on its machine's day.
 * perDayOf(op): the working minutes a day of the machine the step is on (or of its kind, when it has none yet).
 * Returns { [operationId]: epoch ms }, empty when the job has no ship date.
 */
export function startByTimes(job, perDayOf) {
  const due = time(job.dueDate);
  if (due == null) return {};
  const open = job.operations.filter((o) => OPEN_STEP.has(o.status)).sort((a, b) => b.sequence - a.sequence);
  const out = {};
  let t = due;
  for (const op of open) {
    t -= clockMinutes(minutesLeft(op) || 0, perDayOf(op)) * MS;
    out[op.id] = t;
  }
  return out;
}

/** Orders two steps on the same machine, by the rules at the top of this file. a, b: { op, job, startBy }. */
export function compareSteps(a, b, now) {
  const running = (x) => (x.op.status === 'IN_PROCESS' ? 0 : 1);
  if (running(a) !== running(b)) return running(a) - running(b);
  if (running(a) === 0) return (time(a.op.actualStart) ?? 0) - (time(b.op.actualStart) ?? 0) || String(a.op.id).localeCompare(String(b.op.id));
  const pa = pinHolds(a.job, now);
  const pb = pinHolds(b.job, now);
  if (pa !== pb) return pa ? -1 : 1;
  if (pa && pb) {
    const d = time(a.job.pinnedAt) - time(b.job.pinnedAt);
    if (d) return d;
  }
  const pr = priorityNumber(b.job.priority) - priorityNumber(a.job.priority);
  if (pr) return pr;
  const sa = a.startBy ?? Number.MAX_SAFE_INTEGER;
  const sb = b.startBy ?? Number.MAX_SAFE_INTEGER;
  if (sa !== sb) return sa - sb;
  const da = time(a.job.dueDate) ?? Number.MAX_SAFE_INTEGER;
  const db = time(b.job.dueDate) ?? Number.MAX_SAFE_INTEGER;
  if (da !== db) return da - db;
  return String(a.job.jobNumber || '').localeCompare(String(b.job.jobNumber || ''), undefined, { numeric: true }) || a.op.sequence - b.op.sequence;
}

/** True when `a` may take the next-up place from the step that holds it: a pin the held step lacks, or a higher priority. */
export function mayPass(a, held, now) {
  if (pinHolds(a.job, now) && !pinHolds(held.job, now)) return true;
  if (pinHolds(held.job, now)) return false;
  return priorityNumber(a.job.priority) > priorityNumber(held.job.priority);
}

/**
 * The plan of one location.
 *  jobs: [{ id, jobId, jobNumber, jobStatus, priority (1-5), dueDate, pinnedAt, pinUntil,
 *           operations: [{ id, sequence, name, status, assignedWorkCenterId, requiredWorkCenterType,
 *                          estimatedMinutes, workedMinutes, actualStart, queueRank }] }]
 *  workCenters: [{ id, name, type, minutesPerDay (or null), isActive }]
 * Returns {
 *   steps: { [operationId]: { queueRank, startBy, plannedStart, plannedEnd } } for every open step on a machine,
 *          and { startBy } for open steps not on a machine yet;
 *   jobs: { [dispatchJobId]: { plannedFinish, scheduleStatus, slackMinutes } };
 *   machines: [{ id, name, steps: [operationId in order], loadMinutes, clearsAt }];
 *   notes: [text]
 * }
 */
export function planLocation({ jobs, workCenters, now = Date.now() }) {
  const nowT = typeof now === 'number' ? now : new Date(now).getTime();
  const wcById = new Map(workCenters.map((w) => [w.id, w]));
  // A step not on a machine yet is timed at the working day of the machines of its kind (the most minutes among them).
  const perDayOfType = {};
  for (const w of workCenters) if (w.type && Number(w.minutesPerDay) > 0) perDayOfType[w.type] = Math.max(perDayOfType[w.type] || 0, Number(w.minutesPerDay));
  const perDayOf = (op) => (op.assignedWorkCenterId ? wcById.get(op.assignedWorkCenterId)?.minutesPerDay : perDayOfType[op.requiredWorkCenterType]) || null;

  const steps = {};
  const byMachine = new Map();
  const notes = [];
  let untimed = 0;
  for (const job of jobs) {
    const startBy = startByTimes(job, perDayOf);
    for (const op of job.operations) {
      if (!OPEN_STEP.has(op.status)) continue;
      if (minutesLeft(op) == null) untimed += 1;
      steps[op.id] = { queueRank: null, startBy: startBy[op.id] ?? null, plannedStart: null, plannedEnd: null };
      if (!op.assignedWorkCenterId || op.status === 'PENDING') continue;
      if (!byMachine.has(op.assignedWorkCenterId)) byMachine.set(op.assignedWorkCenterId, []);
      byMachine.get(op.assignedWorkCenterId).push({ op, job, startBy: startBy[op.id] ?? null });
    }
  }

  // Each machine's list, in order, with the next-up step held in its place.
  const lists = new Map();
  for (const [wcId, list] of byMachine) {
    list.sort((a, b) => compareSteps(a, b, nowT));
    const running = list.filter((x) => x.op.status === 'IN_PROCESS');
    const waiting = list.filter((x) => x.op.status !== 'IN_PROCESS');
    // The step that was next up: the waiting step with the lowest saved place on this machine.
    const ranked = waiting.filter((x) => Number.isInteger(x.op.queueRank));
    const held = ranked.length ? ranked.reduce((m, x) => (x.op.queueRank < m.op.queueRank ? x : m)) : null;
    if (held && waiting[0] !== held && !mayPass(waiting[0], held, nowT)) {
      waiting.splice(waiting.indexOf(held), 1);
      waiting.unshift(held);
    }
    lists.set(wcId, [...running, ...waiting]);
  }

  // Forward in time: a step starts when its machine is free and the job's step before it is planned to finish.
  const end = {}; // operationId -> planned end
  const free = new Map([...lists.keys()].map((id) => [id, nowT]));
  const heads = new Map([...lists.keys()].map((id) => [id, 0]));
  const prevOf = (x) => x.job.operations.filter((o) => o.sequence < x.op.sequence && OPEN_STEP.has(o.status)).sort((a, b) => b.sequence - a.sequence)[0] || null;
  const remaining = () => [...lists].filter(([id, l]) => heads.get(id) < l.length);
  while (remaining().length) {
    let best = null;
    for (const [id, l] of remaining()) {
      const x = l[heads.get(id)];
      const prev = prevOf(x);
      // A step whose earlier step is waiting on another machine waits for it; one not on any machine yet does not hold it up.
      const blocked = prev && prev.status !== 'PENDING' && prev.assignedWorkCenterId && end[prev.id] === undefined;
      const ready = Math.max(free.get(id), prev && end[prev.id] !== undefined ? end[prev.id] : nowT);
      const cand = { id, x, ready, blocked };
      if (!best || (best.blocked && !blocked) || (best.blocked === blocked && ready < best.ready)) best = cand;
    }
    // Every head waits on another: the first one goes (it cannot be helped by waiting), so the loop always ends.
    const { id, x } = best;
    const start = best.blocked ? Math.max(free.get(id), nowT) : best.ready;
    const finish = start + clockMinutes(minutesLeft(x.op) || 0, wcById.get(id)?.minutesPerDay) * MS;
    end[x.op.id] = finish;
    free.set(id, finish);
    heads.set(id, heads.get(id) + 1);
    Object.assign(steps[x.op.id], { queueRank: heads.get(id), plannedStart: iso(start), plannedEnd: iso(finish) });
  }
  for (const s of Object.values(steps)) s.startBy = iso(s.startBy);

  // Each job: when it is planned to finish, and whether that makes its ship date.
  const jobOut = {};
  let late = 0;
  for (const job of jobs) {
    const open = job.operations.filter((o) => OPEN_STEP.has(o.status));
    const due = time(job.dueDate);
    const allPlaced = open.length > 0 && open.every((o) => end[o.id] !== undefined);
    const finish = allPlaced ? Math.max(...open.map((o) => end[o.id])) : null;
    let scheduleStatus;
    let slack = null;
    if (!open.length) scheduleStatus = 'DONE';
    else if (due == null) scheduleStatus = 'NO_DATE';
    // A job not started yet has its steps put on machines when it is moved to In Process (D-046).
    else if (!allPlaced) scheduleStatus = due < nowT ? 'LATE' : job.jobStatus && job.jobStatus !== 'IN_PROCESS' ? 'NOT_STARTED' : 'NOT_ON_MACHINES';
    else {
      slack = Math.round((due - finish) / MS);
      scheduleStatus = slack < 0 ? 'LATE' : slack < AT_RISK_MINUTES ? 'AT_RISK' : 'ON_TIME';
    }
    if (scheduleStatus === 'LATE') late += 1;
    jobOut[job.id] = { plannedFinish: iso(finish), scheduleStatus, slackMinutes: slack };
  }

  const machines = [...lists].map(([id, l]) => ({
    id, name: wcById.get(id)?.name || null,
    steps: l.map((x) => x.op.id),
    loadMinutes: Math.round(l.reduce((sum, x) => sum + (minutesLeft(x.op) || 0), 0)),
    clearsAt: iso(free.get(id)),
  }));
  if (untimed) notes.push(`${untimed} step${untimed === 1 ? ' has' : 's have'} no time estimate on file, so ${untimed === 1 ? 'it is' : 'they are'} planned as taking no time.`);
  const noDay = [...lists.keys()].filter((id) => !(Number(wcById.get(id)?.minutesPerDay) > 0)).length;
  if (noDay) notes.push(`${noDay} machine${noDay === 1 ? ' has' : 's have'} no working minutes a day on file, so ${noDay === 1 ? 'it is' : 'they are'} planned as running around the clock.`);
  const noDate = Object.values(jobOut).filter((j) => j.scheduleStatus === 'NO_DATE').length;
  if (noDate) notes.push(`${noDate} job${noDate === 1 ? ' has' : 's have'} no ship date, so ${noDate === 1 ? 'it goes' : 'they go'} after the dated work of the same priority.`);
  return { steps, jobs: jobOut, machines, notes, summary: { late, untimed, machines: lists.size } };
}

/**
 * What changed between the saved plan and a new one, so only those rows are written.
 * saved: { [operationId]: { queueRank, startBy, scheduledStart, scheduledEnd } } and { [dispatchJobId]: { plannedFinish, scheduleStatus } }.
 */
export function planChanges(plan, savedSteps, savedJobs) {
  const same = (a, b) => (a == null && b == null) || (a != null && b != null && new Date(a).getTime() === new Date(b).getTime());
  const steps = [];
  for (const [id, s] of Object.entries(plan.steps)) {
    const was = savedSteps[id] || {};
    if (was.queueRank !== s.queueRank || !same(was.startBy, s.startBy) || !same(was.scheduledStart, s.plannedStart) || !same(was.scheduledEnd, s.plannedEnd)) {
      steps.push({ id, queueRank: s.queueRank, startBy: s.startBy, scheduledStart: s.plannedStart, scheduledEnd: s.plannedEnd, moved: was.queueRank !== s.queueRank });
    }
  }
  const jobs = [];
  const newlyLate = [];
  for (const [id, j] of Object.entries(plan.jobs)) {
    const was = savedJobs[id] || {};
    if (was.scheduleStatus !== j.scheduleStatus || !same(was.plannedFinish, j.plannedFinish)) jobs.push({ id, ...j });
    if (j.scheduleStatus === 'LATE' && was.scheduleStatus !== 'LATE') newlyLate.push(id);
  }
  return { steps, jobs, newlyLate };
}
