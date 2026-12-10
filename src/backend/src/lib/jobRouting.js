/**
 * A job whose plan crosses locations (owner, 2026-12-10: "if planning includes going to another location then the job
 * needs to move accordingly in transfers and throughout the system and shipped").
 *
 * The rules:
 *   - Each step of a plan is done at a location (DispatchOperation.locationId). A step with none is done wherever the
 *     job is, as every plan made before 2026-12-10 was.
 *   - The job is at one location at a time: DispatchJob.locationId. Only the steps at that location go on machines
 *     there; a step at another location waits for the job (lib/dispatchRun.js skips it).
 *   - When the job's steps at its location are done and its next step is at another location, a job transfer is made
 *     at once (a StockTransfer with jobId, status READY). It shows on Transfers as outgoing at the sending location and
 *     incoming at the other. The sending location ships it (SHIPPED): the stock reserved for the job's order line that
 *     stands there goes in transit with it. The receiving location receives it (RECEIVED): the job is then at the new
 *     location, and its steps there go on that location's machines.
 *   - A step cannot be started while its job is not at the step's location.
 *   - A finished job ships from where it is. When the plan names a different ship-from location, the job transfer to
 *     it is made when the job is ready to ship, and a shipment from anywhere else is refused.
 * The parts without database access are exported for unit tests (test/jobRouting.test.js).
 */
import { acrossBranches } from './branchScope.js';

const refuse = (status, message, code) => { throw Object.assign(new Error(message), { refuse: true, refused: true, status, ...(code && { code }) }); };
const bySequence = (a, b) => a.sequence - b.sequence;
/** Transfers of a job that are not finished yet: waiting at the dock or on the road. */
export const OPEN_JOB_TRANSFER = ['READY', 'SHIPPED'];

/** The location a step is done at: its own, else wherever the job is. */
export const stepLocationId = (step, plan) => step?.locationId || plan?.locationId || null;

/**
 * Where the job must go next after the work at its location, or null when it stays.
 * steps: the plan's steps ({ sequence, status, locationId }); atLocationId: where the job is.
 * Returns { toLocationId, step } for the next open step when that step is elsewhere.
 */
export function nextMove({ steps = [], atLocationId }) {
  const open = steps.filter((s) => s.status !== 'COMPLETE').sort(bySequence);
  if (!open.length) return null;
  const next = open[0];
  const to = next.locationId || atLocationId;
  return to && to !== atLocationId ? { toLocationId: to, step: next } : null;
}

/** Where a finished job must still go before it ships, or null. */
export function shipFromMove({ atLocationId, shipFromLocationId }) {
  return shipFromLocationId && shipFromLocationId !== atLocationId ? { toLocationId: shipFromLocationId } : null;
}

/**
 * Why a step cannot be started now because of where its job is; null when it can.
 * plan: { locationId }; transfer: the job's open transfer, if any; names: { [locationId]: 'Name (CODE)' }.
 */
export function stepLocationError({ step, plan, transfer = null, names = {} }) {
  const at = plan?.locationId;
  const want = stepLocationId(step, plan);
  const name = (id) => names[id] || 'another location';
  if (transfer?.status === 'SHIPPED') return `This job is on its way from ${name(transfer.fromLocationId)} to ${name(transfer.toLocationId)}. Its step can start once ${name(transfer.toLocationId)} receives it on Transfers.`;
  if (want && at && want !== at) {
    return transfer?.status === 'READY' && transfer.toLocationId === want
      ? `This step is done at ${name(want)}. The job is still at ${name(at)}, waiting to be shipped there on transfer ${transfer.transferNumber}.`
      : `This step is done at ${name(want)}, but the job is at ${name(at)}. Transfer the job there first.`;
  }
  return null;
}

/**
 * Reads the locations named on a plan's steps. operations: the request's steps ({ locationId? }); homeId: the plan's
 * location (the first step's location when steps name their own). locations: the active locations [{ id }].
 * Returns { stepLocations: [id per step], firstLocationId } or { error }.
 */
export function readStepLocations(operations = [], homeId, locations = []) {
  const known = new Set(locations.map((l) => l.id));
  const stepLocations = [];
  for (const [i, op] of operations.entries()) {
    const id = op?.locationId == null || op.locationId === '' ? null : String(op.locationId);
    if (id && !known.has(id)) return { error: `Step ${i + 1}: that location is not on file or not in use` };
    stepLocations.push(id || homeId || null);
  }
  return { stepLocations, firstLocationId: stepLocations[0] || homeId || null };
}

/** The locations a plan visits, in order, without repeats next to each other: [A, B, A]. */
export function routeOf(steps = [], plan = null) {
  const out = [];
  for (const s of [...steps].sort(bySequence)) {
    const id = stepLocationId(s, plan);
    if (id && out[out.length - 1] !== id) out.push(id);
  }
  return out;
}

/** The job's transfer that is not finished, if any. */
export function openJobTransfer(db, jobId) {
  return acrossBranches(() => db.stockTransfer.findFirst({ where: { jobId, status: { in: OPEN_JOB_TRANSFER } }, orderBy: { createdAt: 'desc' } }));
}

/** 'Name (CODE)' for each location id. */
export async function locationNames(db, ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return {};
  const rows = await acrossBranches(() => db.location.findMany({ where: { id: { in: list } }, select: { id: true, name: true, code: true } }));
  return Object.fromEntries(rows.map((l) => [l.id, l.code ? `${l.name} (${l.code})` : l.name]));
}

/**
 * Makes the job's transfer to toLocationId, waiting at its dock (READY), unless one is already open. Inside the
 * caller's transaction, with the job locked by the caller. The number follows the job: TRF-JOB-00078-1-1.
 */
export async function prepareJobTransfer(tx, { jobId, toLocationId, userId, why }) {
  return acrossBranches(async () => {
    const plan = await tx.dispatchJob.findUnique({ where: { jobId }, select: { locationId: true, jobNumber: true } });
    if (!plan || !toLocationId || plan.locationId === toLocationId) return null;
    const open = await tx.stockTransfer.findFirst({ where: { jobId, status: { in: OPEN_JOB_TRANSFER } } });
    if (open) return open;
    const made = await tx.stockTransfer.count({ where: { jobId } });
    const by = userId || (await tx.job.findUnique({ where: { id: jobId }, select: { createdById: true } }))?.createdById;
    if (!by) return null;
    const transfer = await tx.stockTransfer.create({ data: {
      transferNumber: `TRF-${plan.jobNumber}-${made + 1}`, fromLocationId: plan.locationId, toLocationId, status: 'READY', jobId,
      notes: why ? String(why).slice(0, 1000) : null, createdById: by,
    } });
    await tx.auditLog.create({ data: {
      category: 'WORKFLOW', eventType: 'JOB_TRANSFER_READY', action: 'CREATE', userId: userId || null, resourceType: 'StockTransfer', resourceId: transfer.id,
      details: { transferNumber: transfer.transferNumber, jobId, jobNumber: plan.jobNumber, from: plan.locationId, to: toLocationId, why: why || null },
    } });
    return transfer;
  });
}

/**
 * After a step is finished: when the job's next step is at another location, its transfer is made. Returns the
 * transfer or null. Inside the caller's transaction.
 */
export async function moveAfterStep(tx, { jobId, userId }) {
  const plan = await tx.dispatchJob.findUnique({ where: { jobId }, select: { locationId: true, operations: { select: { sequence: true, status: true, locationId: true, name: true } } } });
  if (!plan) return null;
  const move = nextMove({ steps: plan.operations, atLocationId: plan.locationId });
  if (!move) return null;
  return prepareJobTransfer(tx, { jobId, toLocationId: move.toLocationId, userId, why: `Next step ${move.step.sequence} (${move.step.name}) is done there` });
}

/** When a job is ready to ship and its plan names another ship-from location, its transfer there is made. */
export async function moveToShipFrom(tx, { jobId, userId }) {
  const plan = await tx.dispatchJob.findUnique({ where: { jobId }, select: { locationId: true, shipFromLocationId: true } });
  const move = plan && shipFromMove({ atLocationId: plan.locationId, shipFromLocationId: plan.shipFromLocationId });
  if (!move) return null;
  return prepareJobTransfer(tx, { jobId, toLocationId: move.toLocationId, userId, why: 'The job ships from there' });
}

/**
 * The stock items that travel with a job: those reserved for its order line that stand at the sending location and
 * are not already on the road.
 */
export async function stockForJob(tx, { jobId, fromLocationId }) {
  const job = await tx.job.findUnique({ where: { id: jobId }, select: { orderLineId: true } });
  if (!job?.orderLineId) return [];
  const held = await tx.orderLineAllocation.findMany({ where: { orderLineId: job.orderLineId }, select: { coilId: true } });
  if (!held.length) return [];
  const rows = await tx.inventory.findMany({ where: { coilId: { in: [...new Set(held.map((h) => h.coilId))] }, locationId: fromLocationId, status: { not: 'IN_TRANSIT' }, qtyOnHand: { gt: 0 } }, select: { coilId: true } });
  return rows.map((r) => r.coilId);
}

/**
 * When a job transfer is received: the job is now at the receiving location, and its waiting steps there go on that
 * location's machines (the job was started at the first location, so its steps are placed as a started job's are).
 * Inside the caller's transaction. Returns what was placed.
 */
export async function arriveJob(tx, { transfer, place }) {
  await tx.dispatchJob.updateMany({ where: { jobId: transfer.jobId }, data: { locationId: transfer.toLocationId } });
  // A job that arrives at its ship-from location has no steps there: nothing to place.
  return place ? place(tx, transfer.toLocationId, { jobId: transfer.jobId }) : null;
}

/** Why a shipment from a location cannot carry a job; null when it can. jobs: [{ jobNumber, locationId, transfer }]. */
export function jobsNotAtDock(jobs = [], fromLocationId, names = {}) {
  const name = (id) => names[id] || 'another location';
  for (const j of jobs) {
    if (j.transfer?.status === 'SHIPPED') return `Job ${j.jobNumber} is on its way from ${name(j.transfer.fromLocationId)} to ${name(j.transfer.toLocationId)}. It ships once it is received there.`;
    if (j.transfer?.status === 'READY') return `Job ${j.jobNumber} is waiting at ${name(j.transfer.fromLocationId)} to be transferred to ${name(j.transfer.toLocationId)} (${j.transfer.transferNumber}). Ship the transfer, and ship the order from ${name(j.transfer.toLocationId)} once it arrives.`;
    if (j.locationId && j.locationId !== fromLocationId) return `Job ${j.jobNumber} is at ${name(j.locationId)}, not at the location this shipment leaves from. Ship it from ${name(j.locationId)}, or transfer it here first.`;
  }
  return null;
}
