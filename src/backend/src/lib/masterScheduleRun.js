/**
 * Running the master schedule of a location: read the facts, plan (lib/masterSchedule.js), save what changed.
 *
 * When it runs (owner, 2026-12-09: placing work and re-planning start on Auto):
 *   - after anything that changes the work: a job planned, started, held, finished or given a new priority, a pin
 *     set or taken off, a step started, paused, finished or moved, Run Dispatch, a machine's record changed
 *     (replanAfterJob / replanQuietly, called by those routes once their change is saved);
 *   - when a machine's list or the Master Schedule screen is read and the plan is older than FRESH_MS (ensureFresh),
 *     so time passing (a ship date coming closer, a step running long) is never more than that out of date;
 *   - from the scheduled run, for every location (replanAll);
 *   - when a person presses Re-plan now on the Master Schedule screen.
 * The Autopilot switches (AppSetting autopilot.modes) say whether waiting steps are put on machines without anyone
 * pressing Run Dispatch (placeWork) and whether the plan is redone by itself (schedule). With schedule OFF the plan
 * changes only on Re-plan now.
 *
 * Writes touch only the plan's own columns (place, start by, planned start and end, plan status, estimate), in a
 * few statements per run, and leave updatedAt alone, so a plan run never looks like someone edited a record.
 * One run at a time per location (an advisory lock in the run's transaction).
 *
 * A plan run always gives way to people's own saves (gate of 2026-12-09: with the run waiting on rows that a step
 * start held, and the step start waiting for the run's placing lock, the database broke the tie by failing the step
 * start). The run takes its lock only if it is free, waits at most LOCK_WAIT_MS for any row, and on a busy row gives
 * up and is tried again shortly (replanSoon), so the run is never the one a save waits on for long. Steps of a job
 * that is not started yet are not put on machines by the autopilot: they wait until the job is moved to In Process,
 * as the owner decided on 2026-12-05 (D-046); Run Dispatch still places them when a person presses it.
 */
import prisma from './db.js';
import { getSetting, putSetting } from './settings.js';
import { TIME_FACTOR_KEY } from './processingTimeFactors.js';
import { minutesPerDay } from './capacityPlan.js';
import { SCHEDULABLE_JOB_STATUSES } from './dispatchPlan.js';
import { placeWaitingSteps } from './dispatchRun.js';
import { planLocation, planChanges } from './masterSchedule.js';
import { estimateStep, estimateInputs, refreshedEstimate } from './stepEstimate.js';
import { expediteAtRiskJobs } from './jobPriority.js';

export const AUTOPILOT_KEY = 'autopilot.modes';
// expedite (owner, 2026-12-10: "yes do that run them", on making "Expedite all at-risk jobs" run by itself): every job
// still in production that is overdue or due within 8 hours is raised without anyone accepting a suggestion.
export const AUTOPILOT_DEFAULTS = { placeWork: 'AUTO', schedule: 'AUTO', expedite: 'AUTO' };
export const AUTOPILOT_CHOICES = { placeWork: ['AUTO', 'MANUAL'], schedule: ['AUTO', 'MANUAL'], expedite: ['AUTO', 'MANUAL'] };
/** A plan older than this is redone when a machine's list or the Master Schedule is read. */
export const FRESH_MS = Number(process.env.MASTER_SCHEDULE_FRESH_MS) > 0 ? Number(process.env.MASTER_SCHEDULE_FRESH_MS) : 30_000;
/** The longest a plan run waits for a row or lock that someone else holds before it gives way (milliseconds). */
export const LOCK_WAIT_MS = Number(process.env.MASTER_SCHEDULE_LOCK_WAIT_MS) > 0 ? Math.floor(Number(process.env.MASTER_SCHEDULE_LOCK_WAIT_MS)) : 50;
const LAST_KEY = (locationId) => `masterSchedule.lastPlanned:${locationId}`;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** True for an error that only means a row or lock was busy: a lock wait that ran out, a deadlock, a write conflict. */
export function isBusyError(e) {
  const codes = [e?.code, e?.meta?.code].map((c) => String(c || ''));
  if (codes.some((c) => ['55P03', '40P01', '40001', 'P2034'].includes(c))) return true;
  return /lock timeout|deadlock detected|write conflict or a deadlock|could not serialize/i.test(String(e?.message || ''));
}

/** The Autopilot switches, each one of its allowed values (a value not allowed reads as its default). */
export async function autopilotModes(db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: AUTOPILOT_KEY } }).catch(() => null);
  const saved = row?.value && typeof row.value === 'object' ? row.value : {};
  const out = {};
  for (const [k, allowed] of Object.entries(AUTOPILOT_CHOICES)) out[k] = allowed.includes(saved[k]) ? saved[k] : AUTOPILOT_DEFAULTS[k];
  return out;
}

/** Checks the switches a person sends. { data } or { error }. */
export function readAutopilotModes(body, current = AUTOPILOT_DEFAULTS) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Send the switches to change' };
  const data = { ...current };
  for (const [k, v] of Object.entries(body)) {
    if (!AUTOPILOT_CHOICES[k]) return { error: `There is no switch called ${k}` };
    const value = String(v || '').toUpperCase();
    if (!AUTOPILOT_CHOICES[k].includes(value)) return { error: `${k} must be ${AUTOPILOT_CHOICES[k].join(' or ')}` };
    data[k] = value;
  }
  return { data };
}

/** Minutes already clocked on a step: closed entries, plus the open one up to now. */
export function workedMinutes(logs = [], now = Date.now()) {
  return Math.round(logs.reduce((sum, l) => {
    const start = new Date(l.startAt).getTime();
    const end = l.endAt ? new Date(l.endAt).getTime() : now;
    return sum + Math.max(0, end - start);
  }, 0) / 60000);
}

/**
 * Plans one location and saves the result. by: 'change' | 'read' | 'schedule' | 'person'. Returns a summary:
 * { locationId, placed, moved, late, newlyLate: [jobNumbers], estimated, notes, ran: true } or { ran: false, why }.
 */
export async function replanLocation(locationId, { by = 'change', userId = null, db = prisma, now = new Date() } = {}) {
  if (!locationId) return { ran: false, why: 'no location' };
  const modes = await autopilotModes(db);
  if (by !== 'person' && modes.schedule !== 'AUTO' && modes.placeWork !== 'AUTO') return { ran: false, why: 'autopilot is off' };
  const inputs = await estimateInputs(db, () => getSetting(TIME_FACTOR_KEY));

  let result;
  try {
    result = await db.$transaction(async (tx) => {
    // Give way to people's saves: wait only briefly for any row or lock, and run only if no other run of this location is going.
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${LOCK_WAIT_MS}ms'`);
    const [{ got }] = await tx.$queryRaw`SELECT pg_try_advisory_xact_lock(hashtext(${'master-schedule:' + locationId})) AS got`;
    if (!got) return { busy: true };
    // Waiting steps of started jobs are put on a machine first, when that switch is on.
    const placing = modes.placeWork === 'AUTO' ? await placeWaitingSteps(tx, locationId, { startedOnly: true }) : { assigned: [] };
    const planIt = by === 'person' || modes.schedule === 'AUTO';
    if (!planIt) return { placed: placing.assigned.length, moved: 0, late: null, newlyLate: [], estimated: 0, notes: [] };

    const [dispatchJobs, workCenters] = await Promise.all([
      tx.dispatchJob.findMany({
        where: { locationId, job: { status: { in: SCHEDULABLE_JOB_STATUSES } } },
        select: {
          id: true, jobId: true, jobNumber: true, dueDate: true, grade: true, thickness: true,
          pinnedAt: true, pinUntil: true, plannedFinish: true, scheduleStatus: true,
          job: { select: { status: true, priority: true, lengthIn: true, widthIn: true } },
          operations: {
            select: {
              id: true, sequence: true, name: true, status: true, assignedWorkCenterId: true, requiredWorkCenterType: true, requiredDivision: true,
              details: true, estimatedMinutes: true, estimateSource: true, actualStart: true, queueRank: true, startBy: true, scheduledStart: true, scheduledEnd: true,
              timeLogs: { select: { startAt: true, endAt: true } },
            },
          },
        },
      }),
      tx.workCenter.findMany({ where: { locationId }, select: { id: true, name: true, type: true, capacity: true, isActive: true } }),
    ]);

    // A step with no estimate gets one now, and a waiting step's estimate follows its recipe, the shop's factors and its
    // own details (refreshedEstimate). A planner's own minutes, and the estimate of a step being worked or done, are kept.
    const estimates = [];
    for (const dj of dispatchJobs) {
      for (const op of dj.operations) {
        const e = refreshedEstimate(op, estimateStep(op, { grade: dj.grade, thickness: Number(dj.thickness || 0), lengthIn: dj.job?.lengthIn == null ? null : Number(dj.job.lengthIn), widthIn: dj.job?.widthIn == null ? null : Number(dj.job.widthIn) }, inputs));
        if (!e) continue;
        op.estimatedMinutes = e.minutes;
        op.estimateSource = e.source;
        estimates.push({ id: op.id, minutes: e.minutes, source: e.source });
      }
    }
    if (estimates.length) {
      // A planner's minutes saved while this run was reading are never overwritten.
      await tx.$executeRaw`UPDATE "DispatchOperation" AS o SET "estimatedMinutes" = v.m, "estimateSource" = v.s
        FROM jsonb_to_recordset(${JSON.stringify(estimates.map((e) => ({ id: e.id, m: e.minutes, s: e.source })))}::jsonb) AS v(id text, m int, s text)
        WHERE o.id = v.id AND (o."estimatedMinutes" IS NULL OR o."estimateSource" IS DISTINCT FROM 'PLANNER')`;
    }

    const nowT = now.getTime();
    const plan = planLocation({
      now: nowT,
      workCenters: workCenters.map((w) => ({ id: w.id, name: w.name, type: w.type, isActive: w.isActive, minutesPerDay: minutesPerDay(w.capacity) })),
      jobs: dispatchJobs.map((dj) => ({
        id: dj.id, jobId: dj.jobId, jobNumber: dj.jobNumber, jobStatus: dj.job?.status, priority: dj.job?.priority,
        dueDate: dj.dueDate, pinnedAt: dj.pinnedAt, pinUntil: dj.pinUntil,
        operations: dj.operations.map((o) => ({ ...o, workedMinutes: o.status === 'IN_PROCESS' ? workedMinutes(o.timeLogs, nowT) : 0 })),
      })),
    });
    const savedSteps = {};
    const savedJobs = {};
    for (const dj of dispatchJobs) {
      savedJobs[dj.id] = { plannedFinish: dj.plannedFinish, scheduleStatus: dj.scheduleStatus };
      for (const o of dj.operations) savedSteps[o.id] = { queueRank: o.queueRank, startBy: o.startBy, scheduledStart: o.scheduledStart, scheduledEnd: o.scheduledEnd };
    }
    const changes = planChanges(plan, savedSteps, savedJobs);
    for (let i = 0; i < changes.steps.length; i += 2000) {
      const part = changes.steps.slice(i, i + 2000);
      // One JSON list per statement: an array parameter whose first value is empty (a step not on a machine) is
      // sent in a form PostgreSQL refuses ("improper binary format"), found 2026-12-09.
      await tx.$executeRaw`UPDATE "DispatchOperation" AS o
        SET "queueRank" = v.r, "startBy" = v.sb, "scheduledStart" = v.ss, "scheduledEnd" = v.se
        FROM jsonb_to_recordset(${JSON.stringify(part.map((s) => ({ id: s.id, r: s.queueRank, sb: s.startBy, ss: s.scheduledStart, se: s.scheduledEnd })))}::jsonb) AS v(id text, r int, sb timestamp, ss timestamp, se timestamp)
        WHERE o.id = v.id`;
    }
    if (changes.jobs.length) {
      await tx.$executeRaw`UPDATE "DispatchJob" AS j SET "plannedFinish" = v.f, "scheduleStatus" = v.s
        FROM jsonb_to_recordset(${JSON.stringify(changes.jobs.map((j) => ({ id: j.id, f: j.plannedFinish, s: j.scheduleStatus })))}::jsonb) AS v(id text, f timestamp, s text)
        WHERE j.id = v.id`;
    }
    const numbers = new Map(dispatchJobs.map((dj) => [dj.id, dj.jobNumber]));
    return {
      placed: placing.assigned.length,
      moved: changes.steps.filter((s) => s.moved).length,
      late: plan.summary.late,
      newlyLate: changes.newlyLate.map((id) => numbers.get(id)).filter(Boolean),
      estimated: estimates.length,
      notes: plan.notes,
    };
    }, { timeout: 60000, maxWait: 5000 });
  } catch (e) {
    if (isBusyError(e)) return { ran: false, why: 'busy' };
    throw e;
  }
  if (result.busy) return { ran: false, why: 'busy' };

  // Stamped after the run's own writes, so the steps it just put on machines do not read as a later change.
  await putSetting(LAST_KEY(locationId), { at: new Date().toISOString(), by }).catch(() => {});
  // The activity list: one row for a run that put work on machines, changed an order or found a job newly late.
  if (result.placed || result.newlyLate.length || (by !== 'read' && result.moved)) {
    await db.auditLog.create({
      data: {
        category: 'WORKFLOW', eventType: 'AUTOPILOT_REPLAN', severity: result.newlyLate.length ? 'WARNING' : 'INFO', action: 'UPDATE',
        userId, resourceType: 'Location', resourceId: locationId,
        details: { by, placed: result.placed, moved: result.moved, late: result.late, newlyLate: result.newlyLate.slice(0, 25), estimated: result.estimated },
      },
    }).catch((e) => console.error(JSON.stringify({ level: 'error', msg: 'autopilot_audit_failed', kind: e?.name || 'Error' })));
  }
  return { ran: true, locationId, ...result };
}

/** When the plan of a location was last made: { at, by } or null. */
export async function lastPlanned(locationId, db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: LAST_KEY(locationId) } }).catch(() => null);
  return row?.value || null;
}

/**
 * True when a job or step of the location was saved after `since`: work that reached the plan some other way than the
 * routes that re-plan after a change (an import, a database repair, a screen added later). A plan run writes no
 * updatedAt, so its own writes never count.
 */
export async function changedSince(locationId, since, db = prisma) {
  const after = { gt: since };
  const [op, dj, job] = await Promise.all([
    db.dispatchOperation.findFirst({ where: { dispatchJob: { locationId }, updatedAt: after }, select: { id: true } }),
    db.dispatchJob.findFirst({ where: { locationId, updatedAt: after }, select: { id: true } }),
    db.job.findFirst({ where: { dispatchJob: { locationId }, updatedAt: after }, select: { id: true } }),
  ]);
  return Boolean(op || dj || job);
}

let expediting = null;
let lastExpedite = 0;
/**
 * With the expedite switch on Auto, raises every at-risk job still in production (lib/jobPriority.js
 * expediteAtRiskJobs). At most once per FRESH_MS in this server copy unless force is set, one run at a time.
 * Never throws. Returns the jobs raised, or null when it did not run.
 */
export async function autoExpediteAtRisk({ db = prisma, now = new Date(), force = false } = {}) {
  try {
    if (expediting) return await expediting;
    if (!force && Date.now() - lastExpedite < FRESH_MS) return null;
    const modes = await autopilotModes(db);
    if (modes.expedite !== 'AUTO') return null;
    lastExpedite = Date.now();
    expediting = expediteAtRiskJobs(db, now, { by: 'autopilot' });
    return await expediting;
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: 'auto_expedite_failed', kind: e?.name || 'Error', detail: String(e?.message || '').slice(0, 200) }));
    return null;
  } finally {
    expediting = null;
  }
}

/** Redoes the plan when it is older than FRESH_MS, or when something was saved since and the schedule is on Auto. Never throws: a list still shows. */
export async function ensureFresh(locationId, { db = prisma, now = new Date() } = {}) {
  try {
    if (!locationId) return null;
    // At-risk jobs are raised first, so the plan made next already puts them ahead.
    await autoExpediteAtRisk({ db, now });
    const modes = await autopilotModes(db);
    if (modes.schedule !== 'AUTO' && modes.placeWork !== 'AUTO') return null;
    // A run of this location already going in this server copy is waited for, then looked at again.
    if (running.has(locationId)) await running.get(locationId).promise;
    const last = await lastPlanned(locationId, db);
    if (last?.at && now.getTime() - new Date(last.at).getTime() < FRESH_MS && !(await changedSince(locationId, new Date(last.at), db))) return null;
    return await replanSoon(locationId, { by: 'read', db, now });
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: 'master_schedule_failed', locationId, kind: e?.name || 'Error', detail: String(e?.message || '').slice(0, 200) }));
    return null;
  }
}

/** Re-plan after a change. Never throws: the change itself is already saved and must still be reported as done. */
export async function replanQuietly(locationId, opts = {}) {
  try { return await replanLocation(locationId, { by: 'change', ...opts }); } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: 'master_schedule_failed', locationId, kind: e?.name || 'Error', detail: String(e?.message || '').slice(0, 200) }));
    return null;
  }
}

const running = new Map();

/**
 * Re-plan a location soon, at most one run at a time per location in this server copy: a call while a run is going
 * asks for one more run after it (several calls make one), and a run that gave way to a busy row is tried again a few
 * times. Resolves with the last run's summary. Never throws.
 */
export function replanSoon(locationId, opts = {}) {
  if (!locationId) return Promise.resolve(null);
  const current = running.get(locationId);
  if (current) { current.again = { ...opts }; return current.promise; }
  const entry = { again: null };
  entry.promise = (async () => {
    let options = opts;
    let tries = 0;
    try {
      for (;;) {
        const r = await replanQuietly(locationId, options);
        if (r?.why === 'busy' && tries < 4) { tries += 1; await pause(60 * tries); continue; }
        if (entry.again) { options = entry.again; entry.again = null; tries = 0; continue; }
        return r;
      }
    } finally {
      running.delete(locationId);
    }
  })();
  running.set(locationId, entry);
  return entry.promise;
}

/** A person's Re-plan now: waits for a run already going, then tries until it gets through (about 3 seconds at most). */
export async function replanNow(locationId, opts = {}) {
  if (running.has(locationId)) await running.get(locationId).promise;
  for (let tries = 0; ; tries += 1) {
    const r = await replanLocation(locationId, { ...opts, by: 'person' });
    if (r?.why !== 'busy' || tries >= 15) return r;
    await pause(200);
  }
}

/** Re-plan the location a production job (or a step of it) is planned at, after a change to it. */
export async function replanAfterJob({ jobId, operationId } = {}, opts = {}) {
  const db = opts.db || prisma;
  const where = operationId ? { operations: { some: { id: String(operationId) } } } : jobId ? { jobId: String(jobId) } : null;
  if (!where) return null;
  const dj = await Promise.resolve().then(() => db.dispatchJob.findFirst({ where, select: { locationId: true } })).catch(() => null);
  return dj?.locationId ? replanSoon(dj.locationId, opts) : null;
}

/** Re-plan the location of a machine, after its record changed. */
export async function replanAfterMachine(workCenterId, opts = {}) {
  const db = opts.db || prisma;
  const wc = await Promise.resolve().then(() => db.workCenter.findUnique({ where: { id: String(workCenterId) }, select: { locationId: true } })).catch(() => null);
  return wc?.locationId ? replanSoon(wc.locationId, opts) : null;
}

/** Every location with open planned work, from the scheduled run. At most budgetMs of work. */
export async function replanAll({ db = prisma, budgetMs = 20_000 } = {}) {
  const started = Date.now();
  const rows = await db.dispatchJob.findMany({ where: { job: { status: { in: SCHEDULABLE_JOB_STATUSES } } }, distinct: ['locationId'], select: { locationId: true } });
  const done = [];
  for (const { locationId } of rows) {
    if (Date.now() - started > budgetMs) break;
    const r = await replanQuietly(locationId, { by: 'schedule', db });
    if (r?.ran) done.push({ locationId, placed: r.placed, late: r.late, newlyLate: r.newlyLate.length });
  }
  return { locations: rows.length, planned: done.length, results: done };
}

/**
 * Express middleware for a router whose changing requests name a job or a step first (/:id/...): once such a
 * request has succeeded, the answer goes out at once and the plan of that job's location is redone just after it
 * (replanSoon). The next read of a machine's list or the Master Schedule waits for that run, or redoes the plan
 * itself when the change is newer than the plan (ensureFresh), so the list never shows the plan from before it.
 * Until 2026-12-09 the answer waited for the re-plan, and step starts missed their speed limit under load.
 * kind: 'job' (production job id) or 'step' (step id).
 */
export function replanAfterChanges(kind) {
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const id = (/^\/([A-Za-z0-9_-]{1,64})(?:\/|$)/.exec(req.path) || [])[1];
    if (!id) return next();
    const send = res.json.bind(res);
    let done = false;
    res.json = (body) => {
      if (!done && res.statusCode < 400) {
        done = true;
        const target = kind === 'step' ? { operationId: id } : { jobId: id };
        const userId = req.user?.id || null;
        setImmediate(() => { replanAfterJob(target, { userId }).catch(() => null); });
      }
      return send(body);
    };
    next();
  };
}
