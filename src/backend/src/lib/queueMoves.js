/**
 * Moving waiting work from one machine to another, the way the Shop Floor sees it (AI audit, 2026-12-07).
 *
 * The Shop Floor queues are the planned steps (DispatchOperation.assignedWorkCenterId), not the machine named on the
 * job (Job.workCenterId). Until this, the Ops Cockpit "Rebalance" and the AI schedule's "Apply" changed only the job's
 * machine: the steps stayed in the old machine's queue, so the floor never saw the move. Here a move changes both.
 *
 * Only a step that has not started moves (PENDING or SCHEDULED). A step being worked, or finished, stays where it is.
 * Each step must suit the new machine by the same rules as Run Dispatch (dispatchPlan.workCenterMismatch).
 */
import { workCenterMismatch } from './dispatchPlan.js';
import { lockedOut } from './workCenterGuard.js';
import { PAST_PRODUCTION, CLOSED_JOB_STATUSES } from './productionRules.js';

export const NOT_STARTED_STEP = ['PENDING', 'SCHEDULED'];
const NOT_STARTED_JOB = ['ORDERED', 'SCHEDULED'];

/** Why work cannot go from `from` to `to`; null when it can. lockedReason from workCenterGuard.lockedOut. */
export function machineSwapError(from, to, lockedReason = null) {
  if (!to) return 'the target work center is not at your location or is not on file';
  if (to.isActive === false) return 'the target work center is offline';
  if (lockedReason) return `the target work center cannot take work: ${lockedReason}`;
  if (from) {
    if (to.type !== from.type) return 'the target is a different kind of work center';
    if (to.locationId !== from.locationId) return 'the target is at another location';
  }
  return null;
}

/**
 * The steps of these jobs that would move to `to`. steps: [{ id, status, assignedWorkCenterId, requiredWorkCenterType, ... }].
 * fromId: only steps queued at that machine (a rebalance); otherwise every waiting step of the machine's kind (an apply).
 */
export function stepsToMove(steps, to, { fromId = null } = {}) {
  return steps.filter((s) => NOT_STARTED_STEP.includes(s.status)
    && (fromId ? s.assignedWorkCenterId === fromId : s.requiredWorkCenterType === to.type)
    && s.assignedWorkCenterId !== to.id
    && !workCenterMismatch(to, { ...s, thickness: Number(s.thickness || 0) }));
}

/**
 * Move one job's waiting work to `to`, inside the caller's transaction. Returns { steps: n moved, job: true when the
 * job's own machine changed }. A step moved this way is in the new machine's queue (status SCHEDULED), like a machine
 * picked in Plan Job; its operator and start time are cleared, because they were for the old machine.
 */
export async function moveJobWork(tx, jobId, to, { fromId = null, jobData = {} } = {}) {
  const job = await tx.job.findUnique({ where: { id: jobId }, select: { id: true, status: true, workCenterId: true } });
  if (!job || CLOSED_JOB_STATUSES.includes(job.status) || PAST_PRODUCTION.includes(job.status)) return { steps: 0, job: false };
  const steps = await tx.dispatchOperation.findMany({ where: { dispatchJob: { jobId } } });
  const ids = stepsToMove(steps, to, { fromId }).map((s) => s.id);
  let moved = 0;
  if (ids.length) {
    moved = (await tx.dispatchOperation.updateMany({
      where: { id: { in: ids }, status: { in: NOT_STARTED_STEP } },
      data: { assignedWorkCenterId: to.id, assignedOperatorId: null, scheduledStart: null, status: 'SCHEDULED' },
    })).count;
  }
  // The job's own machine follows when the job has not started and was on the old machine (or the caller says so).
  const takeJob = NOT_STARTED_JOB.includes(job.status) && (fromId ? job.workCenterId === fromId : true);
  let jobMoved = false;
  if (takeJob) {
    jobMoved = (await tx.job.updateMany({ where: { id: jobId, status: { in: NOT_STARTED_JOB } }, data: { workCenterId: to.id, ...jobData } })).count > 0;
  }
  return { steps: moved, job: jobMoved };
}

/**
 * Ops Cockpit "Rebalance <busy> bottleneck": move up to `limit` jobs' waiting work from the busy machine to the target.
 * Hottest first. Work centers are read through the caller's branch limits. Returns the result lines the cockpit shows.
 */
export async function rebalance(db, { fromCode, toCode, limit = 2 }) {
  const [from, to] = await Promise.all([
    db.workCenter.findFirst({ where: { code: fromCode } }),
    db.workCenter.findFirst({ where: { code: toCode } }),
  ]);
  if (!from) return [{ action: 'not reassigned', from: fromCode, to: toCode, reason: 'the busy work center is not at your location or is not on file' }];
  const locked = to ? await lockedOut(db, [to.id]) : {};
  const why = machineSwapError(from, to, to ? locked[to.id] : null);
  if (why) return [{ action: 'not reassigned', from: fromCode, to: toCode, reason: why }];

  // Jobs with a step waiting in the busy machine's queue, and unplanned jobs that name the busy machine.
  const [queued, named] = await Promise.all([
    db.dispatchOperation.findMany({
      where: { assignedWorkCenterId: from.id, status: { in: NOT_STARTED_STEP }, dispatchJob: { job: { status: { in: ['ORDERED', 'SCHEDULED', 'IN_PROCESS'] } } } },
      select: { dispatchJob: { select: { jobId: true } } },
    }),
    db.job.findMany({ where: { workCenterId: from.id, status: { in: NOT_STARTED_JOB } }, select: { id: true } }),
  ]);
  const ids = [...new Set([...queued.map((q) => q.dispatchJob.jobId), ...named.map((j) => j.id)])];
  if (!ids.length) return [{ action: 'not reassigned', from: fromCode, to: toCode, reason: 'nothing is waiting at the busy work center' }];
  const jobs = await db.job.findMany({ where: { id: { in: ids } }, orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }], select: { id: true, jobNumber: true } });

  const results = [];
  for (const job of jobs) {
    if (results.length >= limit) break;
    const r = await db.$transaction((tx) => moveJobWork(tx, job.id, to, { fromId: from.id }));
    if (!r.steps && !r.job) continue;
    results.push({ action: 'reassigned', jobNumber: job.jobNumber, from: fromCode, to: toCode, stepsMoved: r.steps });
  }
  if (!results.length) results.push({ action: 'not reassigned', from: fromCode, to: toCode, reason: `no waiting step at ${fromCode} can be done at ${toCode}` });
  return results;
}
