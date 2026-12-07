/**
 * Status rules for orders, jobs and shipments, in one place so the API and the
 * tests agree. Pure functions: no database access.
 */

// Sales order. PARTIAL and COMPLETE are set by shipping, never by hand.
const ORDER_MOVES = {
  DRAFT: ['PENDING', 'CONFIRMED', 'HOLD', 'CANCELLED'],
  PENDING: ['CONFIRMED', 'HOLD', 'CANCELLED', 'DRAFT'],
  CONFIRMED: ['HOLD', 'CANCELLED'],
  HOLD: ['PENDING', 'CONFIRMED', 'CANCELLED'],
  PARTIAL: [], // some of it has shipped: finish shipping it
  COMPLETE: [],
  CANCELLED: [],
};
export const ORDER_STATUSES = Object.keys(ORDER_MOVES);
export const SHIPPABLE_ORDER_STATUSES = ['CONFIRMED', 'PARTIAL'];

/** null when the move is allowed, otherwise the reason. */
export function orderMoveError(from, to) {
  if (!ORDER_STATUSES.includes(to)) return `Unknown order status "${to}"`;
  if (from === to) return null;
  if (to === 'PARTIAL' || to === 'COMPLETE') return `Orders become ${to} when their shipments go out, not by hand`;
  if (from === 'CANCELLED') return 'A cancelled order cannot be reopened';
  if (from === 'COMPLETE') return 'A completed order cannot be changed';
  if (from === 'PARTIAL') return 'Part of this order has shipped, so it can no longer be cancelled or put on hold here';
  return ORDER_MOVES[from]?.includes(to) ? null : `An order cannot go from ${from} to ${to}`;
}

// Shop-floor job. The boards let people drag jobs between columns, so most
// moves are allowed; what is blocked is finishing work that never started,
// un-starting work that is ready or gone, and changing finished jobs.
export const JOB_STATUSES = ['ORDERED', 'SCHEDULED', 'IN_PROCESS', 'WAITING_QC', 'PACKAGING', 'READY_TO_SHIP', 'SHIPPED', 'COMPLETED', 'CANCELLED', 'ON_HOLD'];
const NOT_STARTED = ['ORDERED', 'SCHEDULED'];
const DONE = ['SHIPPED', 'COMPLETED'];

export function jobMoveError(from, to) {
  if (!JOB_STATUSES.includes(to)) return `Invalid status. Must be one of: ${JOB_STATUSES.join(', ')}`;
  if (from === to) return null;
  if (from === 'CANCELLED') return 'A cancelled job cannot be changed';
  if (from === 'COMPLETED') return 'A completed job cannot be changed';
  if (from === 'SHIPPED') return to === 'COMPLETED' ? null : 'A shipped job can only be completed';
  if (NOT_STARTED.includes(from) && DONE.includes(to)) return `A job that has not started cannot be marked ${to}`;
  if (['READY_TO_SHIP'].includes(from) && NOT_STARTED.includes(to)) return `A job that is ready to ship cannot go back to ${to}`;
  return null;
}

/**
 * A job moved by hand (a board, the job screen, the assistant) cannot be sent past production before it has
 * started: work that never ran has nothing to inspect or pack, and sending it on skips the Shop Floor entirely
 * (owner, 2026-12-07: an expedited job "skipped to Waiting QC and never went to the shop floor").
 * Moves made by the work itself are not hand moves and do not use this: the last step finished at its machine,
 * or the work order that cut the job completed.
 */
const SKIPS_PRODUCTION = ['WAITING_QC', 'PACKAGING', 'READY_TO_SHIP'];
export function handMoveError(from, to) {
  const why = jobMoveError(from, to);
  if (why) return why;
  if (NOT_STARTED.includes(from) && SKIPS_PRODUCTION.includes(to)) {
    return `A job that has not started cannot go to ${to.toLowerCase().replace(/_/g, ' ')}. Start it so its steps go on the Shop Floor; it goes to inspection when its steps are finished.`;
  }
  return null;
}

/**
 * Jobs and shipments.
 *  - Material cannot leave the dock while a job that makes it is unfinished.
 *    Order lines with no job (stock sales) ship freely.
 *  - A job tied to an order is marked SHIPPED by the shipment, not by hand.
 */
export const UNFINISHED_JOB_STATUSES = ['ORDERED', 'SCHEDULED', 'IN_PROCESS', 'WAITING_QC', 'PACKAGING', 'ON_HOLD'];

/** null when the lines can ship, otherwise why not. jobs: [{ jobNumber, status, orderLineId }] for the order. */
export function jobsBlockingShipment(jobs, shippedLineIds) {
  const lines = new Set(shippedLineIds);
  const blocking = jobs.filter((j) => UNFINISHED_JOB_STATUSES.includes(j.status) && (!j.orderLineId || lines.has(j.orderLineId)));
  if (!blocking.length) return null;
  const names = blocking.slice(0, 3).map((j) => `${j.jobNumber} (${j.status.toLowerCase().replace(/_/g, ' ')})`).join(', ');
  return `This shipment cannot go out yet: ${names}${blocking.length > 3 ? ` and ${blocking.length - 3} more` : ''} ${blocking.length === 1 ? 'is' : 'are'} not finished. Finish or cancel the job first.`;
}

const SHIPMENT_MOVES = {
  PENDING: ['LOADING', 'IN_TRANSIT', 'CANCELLED'],
  LOADING: ['IN_TRANSIT', 'PENDING', 'CANCELLED'],
  IN_TRANSIT: ['DELIVERED', 'EXCEPTION'],
  EXCEPTION: ['IN_TRANSIT', 'DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
  // Ended as lost by a manager (N-027). Reached only through its own step, never by a plain status change.
  LOST: [],
};
export function shipmentMoveError(from, to) {
  if (!(to in SHIPMENT_MOVES)) return `Unknown shipment status "${to}"`;
  if (to === 'LOST') return 'A shipment is recorded as lost by a manager, with what happened, from the shipment screen';
  if (from === to) return `Shipment is already ${to}`;
  return SHIPMENT_MOVES[from]?.includes(to) ? null : `A shipment cannot go from ${from} to ${to}`;
}

/** A positive, finite number, or null. */
export function positiveQty(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
}

/** Line status from ordered and shipped quantities. */
export function lineStatusFor(ordered, shipped) {
  if (shipped <= 0) return 'OPEN';
  return shipped + 1e-9 >= ordered ? 'COMPLETE' : 'PARTIAL';
}

/** Order status after a shipment goes out, from its lines' statuses. */
export function orderStatusFromLines(lineStatuses) {
  const live = lineStatuses.filter((s) => s !== 'CANCELLED');
  if (live.length && live.every((s) => s === 'COMPLETE')) return 'COMPLETE';
  return live.some((s) => s === 'COMPLETE' || s === 'PARTIAL') ? 'PARTIAL' : null;
}
