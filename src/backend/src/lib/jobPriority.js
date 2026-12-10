/**
 * A job's priority, and expediting a job.
 *
 * The job keeps its priority as a number from 1 (low) to 5 (hot). Once it is planned, its plan (DispatchJob) carries
 * the same priority as a word, and the Shop Floor queues and places steps by that word. So a priority change is saved
 * on both, or the Shop Floor never sees it.
 *
 * Expediting raises the priority. It never changes the job's stage (owner, 2026-12-07: an expedited job "skipped to
 * Waiting QC and never went to the shop floor"; an expedite puts the job ahead on the shop floor, it does not skip it).
 */

const TO_DISPATCH = { 1: 'NORMAL', 2: 'NORMAL', 3: 'NORMAL', 4: 'RUSH', 5: 'HOT' };
export const HOT = 5;
export const RUSH = 4;

/** The word a plan carries for a job priority number. */
export function dispatchPriorityFor(priority) {
  return TO_DISPATCH[Number(priority)] || 'NORMAL';
}

/** Jobs that can still be expedited: everything not yet ready to ship, finished or cancelled. */
export const EXPEDITABLE_STATUSES = ['ORDERED', 'SCHEDULED', 'IN_PROCESS', 'WAITING_QC', 'PACKAGING', 'ON_HOLD'];

/**
 * The priority after one expedite: one step up, at least rush and at most hot. Priorities 1 to 3 all reach the Shop Floor
 * as NORMAL, so a step from 1 to 2 would be an expedite nobody on the floor could see.
 */
export function expeditedPriority(priority) {
  const now = Number(priority) || 3;
  return Math.min(HOT, Math.max(RUSH, Math.max(1, now) + 1));
}

/** Work still in production, where an expedite moves it up the Shop Floor. A job in inspection, packing or on hold is not on the floor. */
export const EXPEDITE_SUGGESTED_FOR = ['ORDERED', 'SCHEDULED', 'IN_PROCESS'];

/** Hours ahead the Ops Cockpit looks: due within 3 hours (or overdue) is hot, within 8 is at risk. */
export const HOT_WITHIN_HOURS = 3;
export const AT_RISK_WITHIN_HOURS = 8;

/** 'hot', 'atRisk' or null for a job, by its scheduled end. A job has no other due time; one with no end is not rated. */
export function promiseRisk(job, now = new Date()) {
  const end = job?.scheduledEnd;
  if (!end) return null;
  const hours = (new Date(end) - new Date(now)) / 3600000;
  if (hours <= HOT_WITHIN_HOURS) return 'hot';
  if (hours <= AT_RISK_WITHIN_HOURS) return 'atRisk';
  return null;
}

/** The priority an at-risk job is brought up to when every at-risk job is expedited: hot ones to HOT, the rest to RUSH. */
export function atRiskPriority(risk) {
  return risk === 'hot' ? HOT : risk === 'atRisk' ? RUSH : null;
}

/** Save a job's priority and carry it to the job's plan. db is a transaction. */
export async function setJobPriority(db, jobId, priority) {
  await db.job.update({ where: { id: jobId }, data: { priority } });
  await db.dispatchJob.updateMany({ where: { jobId }, data: { priority: dispatchPriorityFor(priority) } });
}

/**
 * Expedite a job, inside a transaction. Only its priority changes: never its status.
 * With atLeast, the job is brought up to that priority instead of one step (never lowered), so doing it twice changes nothing.
 * Returns { action: 'expedited', jobNumber, newPriority, status } or { action: 'not expedited', jobNumber, reason }.
 */
export async function expediteJobTx(tx, jobId, { atLeast } = {}) {
  await tx.$queryRaw`SELECT id FROM "Job" WHERE id = ${jobId} FOR UPDATE`;
  const job = await tx.job.findUnique({ where: { id: jobId }, select: { id: true, jobNumber: true, status: true, priority: true } });
  if (!job) return { action: 'not expedited', jobNumber: null, reason: 'the job is not on file' };
  if (!EXPEDITABLE_STATUSES.includes(job.status)) {
    return { action: 'not expedited', jobNumber: job.jobNumber, reason: `the job is ${job.status.toLowerCase().replace(/_/g, ' ')}` };
  }
  if ((Number(job.priority) || 3) >= HOT) {
    // Already hot: still make sure the plan says so, which older jobs may not.
    await setJobPriority(tx, job.id, HOT);
    return { action: 'expedited', jobNumber: job.jobNumber, newPriority: HOT, status: job.status, alreadyHot: true };
  }
  const current = Number(job.priority) || 3;
  const newPriority = atLeast ? Math.min(HOT, Math.max(current, atLeast)) : expeditedPriority(current);
  await setJobPriority(tx, job.id, newPriority);
  return { action: 'expedited', jobNumber: job.jobNumber, newPriority, status: job.status, ...(newPriority === current ? { alreadyAt: true } : {}) };
}

/**
 * Expedite every at-risk job still in production (owner, 2026-12-10: "WE NEED TO MAKE SURE ALL AT RISK JOBS ARE
 * EXPEDIDTED"). The list is read from the database now, not taken from the page. Overdue jobs and jobs due within
 * 3 hours become HOT, jobs due within 8 hours at least RUSH; no priority is lowered. A job already there is left alone,
 * so running it again changes nothing. Each job is its own transaction, and each change is in the audit log
 * (JOB_EXPEDITED, with who: a person's id, or none and by 'autopilot').
 * Returns the jobs it raised: [{ action: 'expedited', jobNumber, newPriority, status }].
 */
export async function expediteAtRiskJobs(prisma, now = new Date(), { by = 'person', userId = null } = {}) {
  const cutoff = new Date(new Date(now).getTime() + AT_RISK_WITHIN_HOURS * 3600000);
  const jobs = await prisma.job.findMany({
    where: { status: { in: EXPEDITE_SUGGESTED_FOR }, scheduledEnd: { lte: cutoff }, priority: { lt: HOT } },
    select: { id: true, scheduledEnd: true, priority: true, dispatchJob: { select: { locationId: true } } },
    orderBy: [{ scheduledEnd: 'asc' }, { id: 'asc' }],
  });
  const results = [];
  for (const job of jobs) {
    const atLeast = atRiskPriority(promiseRisk(job, now));
    if (!atLeast || (Number(job.priority) || 3) >= atLeast) continue;
    const r = await prisma.$transaction((tx) => expediteJobTx(tx, job.id, { atLeast }));
    if (r.action !== 'expedited' || r.alreadyAt || r.alreadyHot) continue;
    results.push(r);
    await prisma.auditLog.create({
      data: {
        category: 'WORKFLOW', eventType: 'JOB_EXPEDITED', severity: 'INFO', action: 'UPDATE', userId,
        resourceType: 'Job', resourceId: job.id,
        details: { jobNumber: r.jobNumber, priority: r.newPriority, from: Number(job.priority) || 3, status: r.status, by, reason: 'at risk of missing its end time', ...(job.dispatchJob?.locationId ? { locationId: job.dispatchJob.locationId } : {}) },
      },
    }).catch((e) => console.error(JSON.stringify({ level: 'error', msg: 'expedite_audit_failed', kind: e?.name || 'Error' })));
  }
  return results;
}
