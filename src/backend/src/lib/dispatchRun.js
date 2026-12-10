/**
 * Putting a branch's waiting steps on machines, inside the caller's transaction.
 *
 * Run Dispatch on the Shop Floor places every waiting step of the branch. A job that is started (moved to
 * In Process) places its own waiting steps the same way, so it is in a machine's queue at once: until
 * 2026-12-05 a started job stayed off every machine until someone pressed Run Dispatch, and the floor never
 * saw it (owner, 2026-12-05: "the planned jobs that i move to in process are not showing up on the shop
 * floor waiting on a machine"). The rules of who goes where are in dispatchPlan.js.
 */
import { lockedOut } from './workCenterGuard.js';
import { planAssignments, SCHEDULABLE_JOB_STATUSES } from './dispatchPlan.js';

/**
 * Place the waiting steps of a branch, or of one job only (jobId: the production job's id), or of started jobs only (startedOnly).
 * What is already queued at each machine counts in both cases, so one job does not pile onto a busy machine.
 * Returns { assigned: [rows placed, with queuedBehind], plan: { unassigned, notChecked } }.
 */
export async function placeWaitingSteps(tx, branchId, { jobId, startedOnly = false } = {}) {
  // One placing at a time per branch: two people starting jobs together would otherwise both place onto the same free machine.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'dispatch-run:' + branchId}))`;
  // startedOnly (the autopilot): only jobs moved to In Process; a planned job's steps wait until it starts (D-046).
  const jobWhere = { locationId: branchId, job: { status: { in: startedOnly ? ['IN_PROCESS'] : SCHEDULABLE_JOB_STATUSES } }, ...(jobId ? { jobId } : {}) };
  const [workCenters, operators, dispatchJobs, loadRows] = await Promise.all([
    tx.workCenter.findMany({ where: { locationId: branchId }, select: { id: true, code: true, name: true, type: true, capabilities: true, capacity: true, isActive: true } }),
    tx.operator.findMany({
      where: { homeLocationId: branchId },
      select: { id: true, isActive: true, status: true, homeLocationId: true, homeWorkCenterId: true, maxThicknessInches: true, skills: { select: { workCenterTypeId: true, skillLevel: true, expiresAt: true, isActive: true } } },
    }),
    tx.dispatchJob.findMany({ where: jobWhere, include: { operations: true, job: { select: { status: true } } } }),
    // What is already queued at each work center, counting only steps of jobs that are still open.
    tx.dispatchOperation.groupBy({
      by: ['assignedWorkCenterId'],
      where: { status: { in: ['SCHEDULED', 'IN_PROCESS'] }, assignedWorkCenterId: { not: null }, dispatchJob: { locationId: branchId, job: { status: { in: SCHEDULABLE_JOB_STATUSES } } } },
      _count: true,
    }),
  ]);
  // A machine locked out for maintenance, or on a safety or quality hold, is given no work.
  const locked = await lockedOut(tx, workCenters.map((wc) => wc.id));
  const usable = workCenters.filter((wc) => !locked[wc.id]);
  const plan = planAssignments({
    // A step done at another location (lib/jobRouting.js) is not placed here: it waits for the job to arrive there,
    // and a later step here waits behind it.
    jobs: dispatchJobs.map((dj) => ({ id: dj.id, jobNumber: dj.jobNumber, priority: dj.priority, dueDate: dj.dueDate, jobStatus: dj.job?.status, operations: dj.operations.map((o) => ({ ...o, ...(o.locationId && o.locationId !== branchId && o.status !== 'COMPLETE' && { status: 'ELSEWHERE' }), thickness: Number(o.thickness || 0) })) })),
    workCenters: usable, operators, branchId,
    loads: Object.fromEntries(loadRows.map((r) => [r.assignedWorkCenterId, r._count])),
  });
  // Only a step that is still waiting is placed. A start time is written only when nothing is ahead of it:
  // the engine does not know how long steps take, so it does not state a time for a queued step.
  // Steps going to the same work center and operator are written together, so a branch with
  // thousands of waiting steps is a handful of writes, not one per step.
  const now = new Date();
  const groups = new Map();
  for (const a of plan.assignments) {
    const key = `${a.workCenterId}|${a.operatorId || ''}|${a.queuedBehind === 0 ? 1 : 0}`;
    if (!groups.has(key)) groups.set(key, { workCenterId: a.workCenterId, operatorId: a.operatorId, first: a.queuedBehind === 0, ids: [] });
    groups.get(key).ids.push(a.operationId);
  }
  for (const g of groups.values()) {
    for (let i = 0; i < g.ids.length; i += 5000) {
      await tx.dispatchOperation.updateMany({
        where: { id: { in: g.ids.slice(i, i + 5000) }, status: 'PENDING', assignedWorkCenterId: null },
        data: { assignedWorkCenterId: g.workCenterId, assignedOperatorId: g.operatorId, status: 'SCHEDULED', scheduledStart: g.first ? now : null },
      });
    }
  }
  // What was actually placed is read back: a step another screen took in the meantime is not reported as placed.
  const behind = new Map(plan.assignments.map((a) => [a.operationId, a]));
  const assigned = [];
  const ids = plan.assignments.map((a) => a.operationId);
  for (let i = 0; i < ids.length; i += 5000) {
    const rows = await tx.dispatchOperation.findMany({ where: { id: { in: ids.slice(i, i + 5000) }, status: 'SCHEDULED' } });
    for (const row of rows) {
      const a = behind.get(row.id);
      if (row.assignedWorkCenterId !== a.workCenterId) continue;
      assigned.push({ ...row, thickness: Number(row.thickness || 0), queuedBehind: a.queuedBehind });
    }
  }
  for (const reason of Object.values(locked)) plan.notChecked.push(`${reason}, so it was given no work`);
  const names = Object.fromEntries(workCenters.map((wc) => [wc.id, wc.name]));
  return { assigned: assigned.map((row) => ({ ...row, workCenterName: names[row.assignedWorkCenterId] || null })), plan };
}

/**
 * When a job is started, its waiting steps go on machines. Called inside the move's transaction, after the move.
 * Returns what placeWaitingSteps returns with the job's steps after placing, or null when the job has no plan.
 */
export async function placeStartedJob(tx, jobId) {
  const plan = await tx.dispatchJob.findUnique({ where: { jobId }, select: { id: true, locationId: true } });
  if (!plan?.locationId) return null;
  const result = await placeWaitingSteps(tx, plan.locationId, { jobId });
  // The job's steps as they stand now, so the screen that started it can say where its next step is.
  const steps = await tx.dispatchOperation.findMany({
    where: { dispatchJobId: plan.id }, orderBy: { sequence: 'asc' },
    select: { id: true, sequence: true, name: true, status: true, assignedWorkCenterId: true, assignedWorkCenter: { select: { name: true } } },
  });
  return { ...result, steps: steps.map(({ assignedWorkCenter, ...s }) => ({ ...s, workCenterName: assignedWorkCenter?.name || null })) };
}
