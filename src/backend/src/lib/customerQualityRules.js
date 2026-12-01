/**
 * Customer quality rules: a claim's path and what each move needs. Pure: no database.
 *
 *   TRIAGE -> INVESTIGATING -> ACCEPTED or REJECTED -> CLOSED
 *
 * A claim can be decided straight from triage when the answer is plain. A decision can be taken
 * back to investigating while the claim is still open and has no return against it. A closed claim
 * stays closed.
 */
export const CLAIM_STATUSES = ['TRIAGE', 'INVESTIGATING', 'ACCEPTED', 'REJECTED', 'CLOSED'];
export const CLAIM_DEFECTS = ['DIMENSIONAL', 'SURFACE', 'CHEMISTRY', 'MECHANICAL', 'WRONG_MATERIAL', 'SHORT_SHIP', 'DAMAGE', 'DOCUMENTATION', 'LATE_DELIVERY', 'OTHER'];
export const CLAIM_PRIORITIES = ['LOW', 'NORMAL', 'HIGH'];

const MOVES = {
  TRIAGE: ['INVESTIGATING', 'ACCEPTED', 'REJECTED'],
  INVESTIGATING: ['ACCEPTED', 'REJECTED'],
  ACCEPTED: ['INVESTIGATING', 'CLOSED'],
  REJECTED: ['INVESTIGATING', 'CLOSED'],
  CLOSED: [],
};
export const nextClaimStatuses = (status) => MOVES[status] || [];

const text = (v) => String(v || '').trim();
const LABEL = { TRIAGE: 'in triage', INVESTIGATING: 'being investigated', ACCEPTED: 'accepted', REJECTED: 'rejected', CLOSED: 'closed' };

/**
 * May the claim move to `to`? Returns null when it may, otherwise the reason.
 *   input: { approvedAmount, notes }
 */
export function claimMoveDenial(claim, to, input = {}) {
  if (!CLAIM_STATUSES.includes(to)) return 'There is no such status';
  if (claim.status === to) return `This claim is already ${LABEL[to]}`;
  if (!nextClaimStatuses(claim.status).includes(to)) return `A claim that is ${LABEL[claim.status]} cannot be moved to ${LABEL[to]}`;
  if (to === 'ACCEPTED') {
    const amount = Number(input.approvedAmount);
    if (input.approvedAmount == null || input.approvedAmount === '' || !Number.isFinite(amount) || amount < 0) return 'Give the amount approved (zero when the claim is settled by replacing the material)';
    if (amount > Number(claim.claimedAmount || 0) + 0.005) return `The amount approved cannot be more than the ${Number(claim.claimedAmount || 0).toFixed(2)} claimed. Change the claimed amount first if the customer raised it.`;
    if (text(input.notes).length < 10) return 'Say what was found and what is being accepted';
  }
  if (to === 'REJECTED' && text(input.notes).length < 10) return 'Say why the claim is rejected: the customer will be told this';
  if (to === 'INVESTIGATING' && claim.status !== 'TRIAGE') {
    if (claim.returnOrderId) return 'A return has been opened for this claim, so the decision stands. Cancel the return first.';
    if (text(input.notes).length < 10) return 'Say why the decision is being reopened';
  }
  return null;
}

/** May a return (RMA) be opened for the claim? null when it may. */
export function returnDenial(claim) {
  if (claim.status !== 'ACCEPTED') return 'A return can be opened once the claim is accepted';
  if (!claim.orderId) return 'This claim names no sales order, so there is nothing to return against. Add the order to the claim first.';
  if (claim.returnOrderId) return 'This claim already has a return';
  return null;
}

/** Which fields of a claim may still be changed in each status. A decided claim keeps what was decided on. */
export function editableClaimFields(status) {
  if (status === 'TRIAGE' || status === 'INVESTIGATING') return ['defectType', 'description', 'qtyAffected', 'unit', 'claimedAmount', 'priority', 'contactName', 'contactEmail', 'contactPhone', 'assignedToId', 'investigationNotes', 'orderId', 'invoiceId', 'shipmentId', 'coilId'];
  if (status === 'ACCEPTED' || status === 'REJECTED') return ['assignedToId', 'investigationNotes', 'contactName', 'contactEmail', 'contactPhone'];
  return [];
}

// ── Corrective action requests ──────────────────────────────────────────────────────────────────
export const CAR_STATUSES = ['OPEN', 'IN_PROGRESS', 'VERIFICATION', 'CLOSED', 'CANCELLED'];
export const CAR_SOURCES = ['CUSTOMER_CLAIM', 'INTERNAL', 'AUDIT', 'SUPPLIER'];
export const ROOT_CAUSE_CATEGORIES = ['MILL', 'PROCESSING', 'HANDLING', 'SHIPPING', 'ORDER_ENTRY', 'OTHER'];
export const ACTION_TYPES = ['CONTAINMENT', 'CORRECTIVE', 'PREVENTIVE'];
export const CAR_LIVE = ['OPEN', 'IN_PROGRESS', 'VERIFICATION'];

/**
 * The status a live CAR shows, from how far its eight steps have come:
 * nothing signed off = OPEN, D1 to D5 = IN_PROGRESS, D6 onward = VERIFICATION.
 */
export function carStatusFor(stepsDone) {
  if (stepsDone >= 6) return 'VERIFICATION';
  return stepsDone >= 1 ? 'IN_PROGRESS' : 'OPEN';
}

/** May a CAR be closed? Every action finished, on top of the eight steps and the check (lib/eightDRules.js). */
export function carCloseDenial(car, actions = []) {
  if (!CAR_LIVE.includes(car.status)) return `This corrective action is ${car.status.toLowerCase()}`;
  if (!text(car.rootCause)) return 'Record the root cause before closing';
  const open = actions.filter((a) => !a.completedAt).length;
  if (open) return `${open} action${open === 1 ? ' is' : 's are'} not finished yet`;
  return null;
}

/** May a supplier SCAR be raised from this CAR? Only when the root cause is the mill. null when it may. */
export function scarFromCarDenial(car) {
  if (!CAR_LIVE.includes(car.status)) return `This corrective action is ${car.status.toLowerCase()}`;
  if (car.scarId) return 'This corrective action already has a supplier SCAR';
  if (car.rootCauseCategory !== 'MILL') return 'A supplier SCAR is raised when the root cause is the mill. Set the root cause category to Mill first.';
  return null;
}
