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

/** The word a plan carries for a job priority number. */
export function dispatchPriorityFor(priority) {
  return TO_DISPATCH[Number(priority)] || 'NORMAL';
}

/** Jobs that can still be expedited: everything not yet ready to ship, finished or cancelled. */
export const EXPEDITABLE_STATUSES = ['ORDERED', 'SCHEDULED', 'IN_PROCESS', 'WAITING_QC', 'PACKAGING', 'ON_HOLD'];

/** The priority after one expedite: one step up, at most hot. */
export function expeditedPriority(priority) {
  const now = Number(priority) || 3;
  return Math.min(HOT, Math.max(1, now) + 1);
}

/** Save a job's priority and carry it to the job's plan. db is a transaction. */
export async function setJobPriority(db, jobId, priority) {
  await db.job.update({ where: { id: jobId }, data: { priority } });
  await db.dispatchJob.updateMany({ where: { jobId }, data: { priority: dispatchPriorityFor(priority) } });
}

/**
 * Expedite a job, inside a transaction. Only its priority changes: never its status.
 * Returns { action: 'expedited', jobNumber, newPriority, status } or { action: 'not expedited', jobNumber, reason }.
 */
export async function expediteJobTx(tx, jobId) {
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
  const newPriority = expeditedPriority(job.priority);
  await setJobPriority(tx, job.id, newPriority);
  return { action: 'expedited', jobNumber: job.jobNumber, newPriority, status: job.status };
}
