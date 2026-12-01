/**
 * Business rules for training, the contractor portal and preventive maintenance (people and assets).
 * Pure functions: no database. The routes (routes/training.js, routes/contractors.js,
 * routes/maintenance.js) call them and test/people-assets.test.js holds them to the rules below.
 */

const DAY = 24 * 60 * 60 * 1000;
export const EXPIRY_WARNING_DAYS = 30;

const asDate = (v) => (v == null || v === '' ? null : v instanceof Date ? v : new Date(v));
const num = (v) => (v == null || v === '' ? 0 : Number(v));

/** The date a number of months after another, kept on the last day of a shorter month (Jan 31 + 1 month = Feb 28). */
export function addMonths(date, months) {
  const d = new Date(asDate(date).getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}
export const addDays = (date, days) => new Date(asDate(date).getTime() + days * DAY);
export const daysBetween = (from, to) => Math.floor((asDate(to).getTime() - asDate(from).getTime()) / DAY);

// ── Training ────────────────────────────────────────────────────────────────────────────────────

/** When a certificate earned on completedAt runs out: never, when the course has no validity period. */
export function certificateExpiry(completedAt, validityMonths) {
  if (!validityMonths || Number(validityMonths) <= 0) return null;
  return addMonths(completedAt, Number(validityMonths));
}

/** VALID, EXPIRING (within the warning window), EXPIRED, or NO_EXPIRY for a certificate. */
export function certificateStatus(expiresAt, now = new Date(), warnDays = EXPIRY_WARNING_DAYS) {
  const e = asDate(expiresAt);
  if (!e) return 'NO_EXPIRY';
  if (e.getTime() <= asDate(now).getTime()) return 'EXPIRED';
  if (e.getTime() - asDate(now).getTime() <= warnDays * DAY) return 'EXPIRING';
  return 'VALID';
}

/** A score passes when the course has no passing score or the score reaches it. */
export function scorePasses(score, passingScore) {
  if (passingScore == null || passingScore === '') return true;
  if (score == null || score === '') return false;
  return Number(score) >= Number(passingScore);
}

const CLOSED_ASSIGNMENT = new Set(['COMPLETED', 'WAIVED', 'CANCELLED']);
/** What an assignment is now: a stored open assignment past its due date is OVERDUE. */
export function assignmentStatus(a, now = new Date()) {
  if (!a) return null;
  if (a.completion || a.status === 'COMPLETED') return 'COMPLETED';
  if (CLOSED_ASSIGNMENT.has(a.status)) return a.status;
  if (asDate(a.dueDate) && asDate(a.dueDate).getTime() < asDate(now).getTime()) return 'OVERDUE';
  return a.status || 'ASSIGNED';
}
export const isOpenAssignment = (a) => !a.completion && !CLOSED_ASSIGNMENT.has(a.status);

/**
 * A person's standing on one course, from their newest completion and their open assignment:
 * VALID, EXPIRING, EXPIRED, OVERDUE (assigned, past due, never done), ASSIGNED, or NONE.
 */
export function courseStanding({ completion, assignment } = {}, now = new Date()) {
  if (completion && completion.passed !== false) {
    const s = certificateStatus(completion.expiresAt, now);
    return s === 'NO_EXPIRY' ? 'VALID' : s;
  }
  if (assignment) return assignmentStatus(assignment, now) === 'OVERDUE' ? 'OVERDUE' : 'ASSIGNED';
  return 'NONE';
}
/** A person is compliant when no required course is missing, expired or overdue. */
export const isCompliant = (standings) => standings.every((s) => s === 'VALID' || s === 'EXPIRING' || s === 'NA');

// ── Contractors and visitors ───────────────────────────────────────────────────────────────────

/** VALID, EXPIRING, EXPIRED or MISSING for a contractor company's certificate of insurance. */
export function insuranceStatus(expiresAt, now = new Date(), warnDays = EXPIRY_WARNING_DAYS) {
  if (!asDate(expiresAt)) return 'MISSING';
  const s = certificateStatus(expiresAt, now, warnDays);
  return s;
}

/**
 * The reasons a contractor worker may not be checked in, as sentences. Empty when they may.
 * A contractor works on site only for an approved company with current insurance, after the site
 * orientation, with site training that has not run out, and with site access approved.
 */
export function checkInBlockers({ company, worker } = {}, now = new Date()) {
  const out = [];
  if (!company) return ['The contractor company is not on file.'];
  if (company.isActive === false) out.push(`${company.companyName} is switched off.`);
  if (company.approvalStatus !== 'APPROVED') out.push(`${company.companyName} is not approved (${String(company.approvalStatus || 'PENDING').toLowerCase()}).`);
  const ins = insuranceStatus(company.insuranceExpiresAt, now);
  if (ins === 'MISSING') out.push(`${company.companyName} has no certificate of insurance on file.`);
  if (ins === 'EXPIRED') out.push(`${company.companyName}'s insurance expired on ${asDate(company.insuranceExpiresAt).toISOString().slice(0, 10)}.`);
  if (worker) {
    const name = `${worker.firstName} ${worker.lastName}`;
    if (worker.isActive === false) out.push(`${name} is switched off.`);
    if (!worker.orientationCompletedAt) out.push(`${name} has not completed the site orientation.`);
    if (worker.siteTrainingExpires && asDate(worker.siteTrainingExpires).getTime() <= asDate(now).getTime()) out.push(`${name}'s site training expired on ${asDate(worker.siteTrainingExpires).toISOString().slice(0, 10)}.`);
    if (!worker.siteAccessApproved) out.push(`${name} has no site access approval.`);
  }
  return out;
}

export const VISITOR_TYPES = ['CONTRACTOR', 'VISITOR', 'VENDOR', 'DRIVER'];
export const COMPANY_STATUSES = ['PENDING', 'APPROVED', 'SUSPENDED', 'REJECTED'];

/** Hours a person has been on site (to now while still signed in), one decimal. */
export function hoursOnSite(signedInAt, signedOutAt, now = new Date()) {
  const end = asDate(signedOutAt) || asDate(now);
  return Math.max(0, Math.round(((end.getTime() - asDate(signedInAt).getTime()) / 3600000) * 10) / 10);
}

// ── Preventive maintenance ─────────────────────────────────────────────────────────────────────

export const CALENDAR_UNITS = ['DAYS', 'WEEKS', 'MONTHS'];
export const METER_UNITS = ['HOURS', 'CYCLES', 'MILES'];

/** The next calendar due date after a PM was done on `from`. */
export function nextCalendarDue(from, intervalValue, intervalUnit = 'DAYS') {
  const n = Number(intervalValue);
  if (!from || !(n > 0)) return null;
  const unit = String(intervalUnit || 'DAYS').toUpperCase();
  if (unit === 'MONTHS') return addMonths(from, n);
  if (unit === 'WEEKS') return addDays(from, 7 * n);
  return addDays(from, n);
}

/** True for a schedule counted by a meter (hours, cycles or miles) rather than the calendar. */
export const isMeterSchedule = (s) => s.intervalType === 'METER_BASED' || METER_UNITS.includes(String(s.intervalUnit || '').toUpperCase());

/** Where a schedule stands. { state: NOT_DUE | DUE_SOON | DUE | OVERDUE | INACTIVE, daysUntil, hoursUntil } */
export function pmDueState(schedule, asset = {}, now = new Date(), { soonDays = 7, soonHours = 25 } = {}) {
  if (schedule.status && schedule.status !== 'ACTIVE') return { state: 'INACTIVE', daysUntil: null, hoursUntil: null };
  let daysUntil = null;
  let hoursUntil = null;
  if (schedule.nextDueDate) daysUntil = daysBetween(now, schedule.nextDueDate);
  if (schedule.nextDueHours != null && asset.currentHours != null) hoursUntil = Math.round((num(schedule.nextDueHours) - num(asset.currentHours)) * 10) / 10;
  const overdueBy = schedule.overdueThresholdDays ?? 0;
  let state = 'NOT_DUE';
  if ((daysUntil != null && daysUntil < -overdueBy) || (hoursUntil != null && hoursUntil < 0)) state = 'OVERDUE';
  else if ((daysUntil != null && daysUntil <= 0) || (hoursUntil != null && hoursUntil <= 0)) state = 'DUE';
  else if ((daysUntil != null && daysUntil <= soonDays) || (hoursUntil != null && hoursUntil <= soonHours)) state = 'DUE_SOON';
  return { state, daysUntil, hoursUntil };
}
export const needsWorkOrder = (dueState) => dueState.state === 'DUE' || dueState.state === 'OVERDUE' || dueState.state === 'DUE_SOON';

/** A schedule's next due point after its work order was completed at `completedAt` with the meter at `hours`. */
export function advanceSchedule(schedule, completedAt, hours) {
  const out = { lastCompletedDate: asDate(completedAt) };
  if (isMeterSchedule(schedule)) {
    if (hours != null) {
      out.lastCompletedHours = num(hours);
      out.nextDueHours = num(hours) + Number(schedule.intervalValue);
    }
    if (schedule.intervalType === 'HYBRID' || !hours) out.nextDueDate = schedule.nextDueDate ?? null;
  } else {
    out.nextDueDate = nextCalendarDue(completedAt, schedule.intervalValue, schedule.intervalUnit || 'DAYS');
  }
  return out;
}

/**
 * Mean time between failures and mean time to repair from breakdown records over a period.
 *   events: [{ startTime, endTime | durationMinutes }] (the failures)
 *   periodHours: hours the asset was expected to run in the period
 * MTBF = (period - downtime) / failures; MTTR = downtime / failures. Null with no failures.
 */
export function reliability(events, periodHours) {
  const failures = events.length;
  const downHours = events.reduce((t, e) => t + downtimeHours(e), 0);
  if (!failures) return { failures: 0, downtimeHours: 0, mtbfHours: null, mttrHours: null };
  const up = Math.max(0, periodHours - downHours);
  return {
    failures,
    downtimeHours: Math.round(downHours * 10) / 10,
    mtbfHours: Math.round((up / failures) * 10) / 10,
    mttrHours: Math.round((downHours / failures) * 100) / 100,
  };
}
/** Hours of one downtime record: its duration, or start to end, or start to now while it is still open. */
export function downtimeHours(e, now = new Date()) {
  if (e.durationMinutes != null) return Number(e.durationMinutes) / 60;
  const end = asDate(e.endTime) || asDate(now);
  return Math.max(0, (end.getTime() - asDate(e.startTime).getTime()) / 3600000);
}

// ── Spare parts ────────────────────────────────────────────────────────────────────────────────

/** OUT (none on hand), LOW (at or under the reorder point), OVER (above the maximum) or OK. */
export function stockState(part) {
  const onHand = num(part.quantityOnHand);
  if (onHand <= 0) return 'OUT';
  if (part.reorderPoint != null && onHand <= Number(part.reorderPoint)) return 'LOW';
  if (part.maxQuantity != null && onHand > Number(part.maxQuantity)) return 'OVER';
  return 'OK';
}
/** How many to order: up to the maximum (or the reorder quantity), less what is on hand and on order. */
export function suggestedOrder(part) {
  const onHand = num(part.quantityOnHand);
  const onOrder = num(part.quantityOnOrder);
  if (part.reorderPoint == null || onHand + onOrder > Number(part.reorderPoint)) return 0;
  if (part.maxQuantity != null) return Math.max(0, Number(part.maxQuantity) - onHand - onOrder);
  return Math.max(0, Number(part.reorderQuantity || 0));
}
/** A positive quantity of at most 1,000,000, or null. */
export function positiveQuantity(v) {
  const n = typeof v === 'string' ? Number(v.trim()) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 1e6 ? n : null;
}
