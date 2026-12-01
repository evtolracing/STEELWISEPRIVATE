/**
 * Supplier quality rules. Pure: no database.
 *
 *  - who a supplier is and what its approval can be
 *  - an incoming inspection: how many pieces to measure, what to measure against the grade,
 *    the purchase order line and the mill certificate, and what the result is
 *  - what a failed inspection becomes (a nonconformance) and how one is dispositioned
 *  - the monthly scorecard: quality, delivery, SCAR responsiveness, weighted score and grade
 */
export const SUPPLIER_TYPES = ['MILL', 'DISTRIBUTOR'];
export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'CONDITIONAL', 'DISQUALIFIED'];
export const RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH'];
export const CONTACT_DEPARTMENTS = ['QUALITY', 'SALES', 'LOGISTICS', 'ACCOUNTING', 'MANAGEMENT', 'OTHER'];

/**
 * A change of approval status. A conditional approval says what it depends on, and a disqualification
 * says why. Returns null when the change may be made, otherwise the reason.
 */
export function approvalDenial(from, to, reason) {
  if (!APPROVAL_STATUSES.includes(to)) return 'Choose an approval status';
  if (to === 'PENDING') return 'A supplier cannot be put back to "not reviewed". Approve it, approve it with conditions or disqualify it.';
  if (from === to) return `This supplier is already ${to.toLowerCase()}`;
  const said = String(reason || '').trim();
  if (to === 'CONDITIONAL' && said.length < 10) return 'Say what the approval depends on';
  if (to === 'DISQUALIFIED' && said.length < 10) return 'Say why the supplier is disqualified';
  return null;
}

/** How a certificate stands today: VALID, EXPIRING (within 60 days), EXPIRED or NO_DATE. */
export function certificateState(expiryDate, today = new Date()) {
  if (!expiryDate) return 'NO_DATE';
  const days = Math.floor((new Date(expiryDate).getTime() - today.getTime()) / 86400000);
  if (days < 0) return 'EXPIRED';
  return days <= 60 ? 'EXPIRING' : 'VALID';
}

// ── Sampling ────────────────────────────────────────────────────────────────────────────────────
export const SAMPLING_PLANS = {
  FULL: 'Every piece',
  AQL_1_0: 'AQL 1.0 sampling (general level II)',
  AQL_2_5: 'AQL 2.5 sampling (general level II)',
  FIRST_ARTICLE: 'First piece only',
  SKIP_LOT: 'Documents only (skip lot)',
};
// ANSI/ASQ Z1.4 general inspection level II: lot size up to N -> sample size.
const LEVEL_II = [[8, 2], [15, 3], [25, 5], [50, 8], [90, 13], [150, 20], [280, 32], [500, 50], [1200, 80], [3200, 125], [10000, 200], [Infinity, 315]];
// The smallest sample a plan with one acceptance number of zero can use at each AQL (the arrows in the table).
const FLOOR = { AQL_1_0: 13, AQL_2_5: 5 };

/** Pieces to measure out of a lot of `lotPieces`, under a sampling plan. */
export function sampleSize(plan, lotPieces) {
  const lot = Math.max(1, Math.trunc(Number(lotPieces) || 1));
  if (plan === 'FULL') return lot;
  if (plan === 'FIRST_ARTICLE') return 1;
  if (plan === 'SKIP_LOT') return 0;
  if (!FLOOR[plan]) return null;
  const n = LEVEL_II.find(([upTo]) => lot <= upTo)[1];
  return Math.min(lot, Math.max(n, FLOOR[plan]));
}

// ── What is measured ────────────────────────────────────────────────────────────────────────────
const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const round = (v, places) => Math.round(v * 10 ** places) / 10 ** places;

/** Thickness tolerance when the purchase order line gives none: 5% of the size, never under 0.005 in. */
export const defaultThicknessTolerance = (nominal) => Math.max(0.005, round(nominal * 0.05, 4));
export const DEFAULT_WIDTH_TOLERANCE = 0.125;
export const DEFAULT_LENGTH_TOLERANCE = 0.25;

const MECHANICALS = [
  ['tensile', 'Tensile strength', 'psi', 'Tensile (psi)', 'tensileMin', 'tensileMax'],
  ['yield', 'Yield strength', 'psi', 'Yield (psi)', 'yieldMin', 'yieldMax'],
  ['elongation', 'Elongation', '%', 'Elongation (%)', 'elongationMin', null],
  ['hardness', 'Hardness', 'HBW', 'Hardness (HBW)', 'hardnessMin', 'hardnessMax'],
];
export const VISUAL_CHECKS = [
  ['surface', 'Surface: no pits, laminations, heavy scale or rust'],
  ['edges', 'Edges and flatness: no damage, camber or wave beyond the order'],
  ['identity', 'Tag, heat number and size match the paperwork'],
];

/**
 * The characteristics to check on one receipt.
 *   item   the stock item { thicknessIn, widthIn, lengthIn }
 *   grade  the grade { chemistryMin, chemistryMax, tensileMin, ... } or null
 *   heat   the heat { chemistry, mechanicalProps } or null: its certificate values are filled in,
 *          so the inspector confirms the certificate against the grade and overwrites what was tested here
 *   line   the purchase order line { thicknessIn, thkTolerancePlus, ... } or null: its size and tolerance win
 */
export function inspectionPlan({ item = {}, grade = null, heat = null, line = null } = {}) {
  const out = [];
  const dimension = (key, label, nominal, plus, minus, fallback) => {
    const want = num(line?.[key]) ?? num(item?.[key]);
    if (want == null || want <= 0) return;
    const p = num(plus); const m = num(minus);
    const up = p != null && (p > 0 || (m != null && m > 0)) ? p : fallback(want);
    const down = m != null && (m > 0 || (p != null && p > 0)) ? m : fallback(want);
    out.push({ key, kind: 'DIMENSION', label, unit: 'in', nominal: want, min: round(want - down, 4), max: round(want + up, 4), measured: null, result: null });
  };
  dimension('thicknessIn', 'Thickness', null, line?.thkTolerancePlus, line?.thkToleranceMinus, defaultThicknessTolerance);
  dimension('widthIn', 'Width', null, line?.widTolerancePlus, line?.widToleranceMinus, () => DEFAULT_WIDTH_TOLERANCE);
  dimension('lengthIn', 'Length', null, line?.lenTolerancePlus, line?.lenToleranceMinus, () => DEFAULT_LENGTH_TOLERANCE);

  const lo = grade?.chemistryMin && typeof grade.chemistryMin === 'object' ? grade.chemistryMin : {};
  const hi = grade?.chemistryMax && typeof grade.chemistryMax === 'object' ? grade.chemistryMax : {};
  const reported = heat?.chemistry && typeof heat.chemistry === 'object' ? heat.chemistry : {};
  for (const element of [...new Set([...Object.keys(lo), ...Object.keys(hi)])].sort()) {
    const measured = num(reported[element]);
    out.push({ key: `chem:${element}`, kind: 'CHEMISTRY', label: element, unit: '%', nominal: null, min: num(lo[element]), max: num(hi[element]), measured, result: null, ...(measured != null && { source: 'MTR' }) });
  }
  const props = heat?.mechanicalProps && typeof heat.mechanicalProps === 'object' ? heat.mechanicalProps : {};
  for (const [key, label, unit, prop, minField, maxField] of MECHANICALS) {
    const min = num(grade?.[minField]); const max = maxField ? num(grade?.[maxField]) : null;
    if (min == null && max == null) continue;
    const measured = num(props[prop]);
    out.push({ key: `mech:${key}`, kind: 'MECHANICAL', label, unit, nominal: null, min, max, measured, result: null, ...(measured != null && { source: 'MTR' }) });
  }
  for (const [key, label] of VISUAL_CHECKS) out.push({ key: `visual:${key}`, kind: 'VISUAL', label, unit: null, nominal: null, min: null, max: null, measured: null, result: null });
  return out.map(judge);
}

/** One characteristic judged: result PASS, FAIL, or null when nothing is entered yet. */
export function judge(m) {
  if (m.kind === 'VISUAL') {
    const said = String(m.measured ?? '').toUpperCase();
    return { ...m, measured: said === 'PASS' || said === 'FAIL' ? said : null, result: said === 'PASS' || said === 'FAIL' ? said : null };
  }
  const v = num(m.measured);
  if (v == null) return { ...m, measured: null, result: null };
  const low = num(m.min); const high = num(m.max);
  const out = (low != null && v < low - 1e-9) || (high != null && v > high + 1e-9);
  return { ...m, measured: v, result: out ? 'FAIL' : 'PASS' };
}

/**
 * Takes the values a person entered ({ key: value }) into the plan on file. Limits and names are
 * never taken from the sender: only the measured values are.
 */
export function applyMeasured(plan, entered = {}) {
  return plan.map((m) => (Object.prototype.hasOwnProperty.call(entered, m.key)
    ? judge({ ...m, measured: entered[m.key], ...(m.source === 'MTR' && num(entered[m.key]) !== num(m.measured) ? { source: 'MEASURED' } : {}) })
    : judge(m)));
}

/**
 * The result of an inspection.
 *   { ready, missing, failures, result }
 * ready    every size and every look-over is entered, and the certificate was compared (or the lot has no heat).
 *          Chemistry and mechanical values with nothing on the certificate may stay empty: they are not tested here by default.
 * result   FAILED when anything is outside its limits or the certificate does not match; otherwise PASSED.
 */
export function inspectionResult({ measurements = [], samplingPlan, hasHeat = true, mtrChecked = false, mtrMatches = null }) {
  const judged = measurements.map(judge);
  const docsOnly = samplingPlan === 'SKIP_LOT';
  const missing = docsOnly ? [] : judged.filter((m) => m.result == null && (m.kind === 'DIMENSION' || m.kind === 'VISUAL')).map((m) => m.label);
  if (hasHeat && (!mtrChecked || mtrMatches == null)) missing.push('Mill certificate check');
  if (docsOnly && !hasHeat) missing.push('A heat with a mill certificate (a documents-only inspection needs one)');
  const failures = judged.filter((m) => m.result === 'FAIL').map((m) => ({ key: m.key, kind: m.kind, label: m.label, measured: m.measured, min: m.min, max: m.max, unit: m.unit }));
  if (hasHeat && mtrChecked && mtrMatches === false) failures.push({ key: 'mtr', kind: 'DOCUMENTATION', label: 'Mill certificate does not match the material', measured: null, min: null, max: null, unit: null });
  return { ready: missing.length === 0, missing, failures, result: failures.length ? 'FAILED' : 'PASSED' };
}

// ── Nonconformances ─────────────────────────────────────────────────────────────────────────────
export const DEFECT_TYPES = ['DIMENSIONAL', 'CHEMISTRY', 'MECHANICAL', 'SURFACE', 'DOCUMENTATION', 'DAMAGE', 'WRONG_MATERIAL', 'OTHER'];
export const SEVERITIES = ['MINOR', 'MAJOR', 'CRITICAL'];
export const DISPOSITIONS = ['USE_AS_IS', 'RETURN_TO_VENDOR', 'SCRAP', 'REWORK'];
const KIND_DEFECT = { DIMENSION: 'DIMENSIONAL', CHEMISTRY: 'CHEMISTRY', MECHANICAL: 'MECHANICAL', VISUAL: 'SURFACE', DOCUMENTATION: 'DOCUMENTATION' };

/** The defect type of a failed inspection: chemistry and mechanicals outrank size, size outranks looks and paperwork. */
export function defectTypeOf(failures = []) {
  const kinds = new Set(failures.map((f) => f.kind));
  for (const k of ['CHEMISTRY', 'MECHANICAL', 'DIMENSION', 'VISUAL', 'DOCUMENTATION']) if (kinds.has(k)) return KIND_DEFECT[k];
  return 'OTHER';
}
/** Wrong chemistry or strength is critical: the material is not the grade. Everything else starts as major. */
export const severityOf = (failures = []) => (failures.some((f) => f.kind === 'CHEMISTRY' || f.kind === 'MECHANICAL') ? 'CRITICAL' : 'MAJOR');

const shown = (v) => (v == null ? '' : String(v));
/** The sentence a failed inspection writes into its nonconformance. */
export function describeFailures(failures = []) {
  return failures.map((f) => {
    if (f.kind === 'DOCUMENTATION') return f.label;
    if (f.kind === 'VISUAL') return `Failed the look-over: ${f.label}`;
    const limits = f.min != null && f.max != null ? `${shown(f.min)} to ${shown(f.max)}` : f.min != null ? `at least ${shown(f.min)}` : `at most ${shown(f.max)}`;
    return `${f.label} ${shown(f.measured)}${f.unit ? ` ${f.unit}` : ''} is outside ${limits}`;
  }).join('. ');
}

/**
 * What a disposition does to the hold on the stock item:
 *   USE_AS_IS         the material is accepted: the hold is released
 *   REWORK            stays on hold until the nonconformance is closed (the rework is done and checked)
 *   RETURN_TO_VENDOR  stays on hold: it must not be sold or cut while it waits to go back
 *   SCRAP             stays on hold until it is written off from the stock screen
 */
/**
 * Who supplied a stock item, as the receiving list names it: the seller on the purchase order it was received
 * against, otherwise the mill of its heat. Either counts only when it is a supplier (a mill or a distributor):
 * a heat can name a customer's own company as its maker, and that is no supplier to raise a nonconformance against.
 * Each argument is { id, type } or null. Returns the supplier's id, or null when neither is a supplier.
 */
export function itemSupplierId(poSeller, heatMill) {
  for (const org of [poSeller, heatMill]) if (org?.id && SUPPLIER_TYPES.includes(org.type)) return org.id;
  return null;
}

export const releasesHold = (disposition) => disposition === 'USE_AS_IS';
export const releasedOnClose = (disposition) => disposition === 'REWORK';

/** May this disposition be recorded? null when it may. */
export function dispositionDenial(snc, disposition, notes) {
  if (!DISPOSITIONS.includes(disposition)) return 'Choose a disposition: use as is, return to vendor, scrap or rework';
  if (snc.status === 'CLOSED') return 'This nonconformance is closed';
  if (String(notes || '').trim().length < 10) return 'Say why this disposition was chosen';
  return null;
}
export function closeSncDenial(snc) {
  if (snc.status === 'CLOSED') return 'This nonconformance is already closed';
  if (snc.status !== 'DISPOSITIONED') return 'Decide the disposition before closing';
  return null;
}

// ── SCAR ────────────────────────────────────────────────────────────────────────────────────────
export const SCAR_OPEN = ['ISSUED', 'RESPONDED', 'VERIFYING'];
/** Days a supplier has to answer a SCAR, by severity. */
export const RESPONSE_DAYS = { CRITICAL: 5, MAJOR: 10, MINOR: 15 };
/** Days after the corrective action is in place before its effectiveness is checked. */
export const EFFECTIVENESS_DAYS = 30;

// ── Scorecard ───────────────────────────────────────────────────────────────────────────────────
export const SCORE_WEIGHTS = { quality: 50, delivery: 30, responsiveness: 20 };
export const GRADE_FLOORS = [['A', 90], ['B', 80], ['C', 70], ['D', 60], ['F', 0]];
export const gradeOf = (score) => GRADE_FLOORS.find(([, floor]) => score >= floor)[0];
const round2 = (v) => Math.round(v * 100) / 100;

/**
 * One supplier's month.
 *   quality         100 less one point for every 1,000 PPM rejected by weight (2% rejected = 80). With no
 *                   weight received, the share of lots rejected is used instead.
 *   delivery        the share of purchase order receipts that arrived on or before the promised date
 *   responsiveness  the share of SCAR answers due in the month that came on time
 * A part with nothing to measure is left out and the other weights carry the score. With nothing at
 * all to measure there is no scorecard (null).
 * The same arithmetic is written in SQL in lib/supplierScorecard.js; a check holds the two together.
 */
export function scoreOf({ qtyReceivedLb = 0, qtyRejectedLb = 0, lotsInspected = 0, lotsRejected = 0, deliveries = 0, onTimeDeliveries = 0, scarsDue = 0, scarsOnTime = 0 }) {
  const ppm = qtyReceivedLb > 0 ? round2(Math.min(qtyRejectedLb / qtyReceivedLb, 1) * 1e6) : null;
  const rejectionRatePct = lotsInspected > 0 ? round2((lotsRejected / lotsInspected) * 100) : null;
  const qualityScore = ppm != null ? round2(Math.max(0, 100 - ppm / 1000)) : rejectionRatePct != null ? round2(100 - rejectionRatePct) : null;
  const onTimePct = deliveries > 0 ? round2((onTimeDeliveries / deliveries) * 100) : null;
  const scarResponsePct = scarsDue > 0 ? round2((scarsOnTime / scarsDue) * 100) : null;
  const parts = [[qualityScore, SCORE_WEIGHTS.quality], [onTimePct, SCORE_WEIGHTS.delivery], [scarResponsePct, SCORE_WEIGHTS.responsiveness]].filter(([v]) => v != null);
  if (!parts.length) return null;
  const weightedScore = round2(parts.reduce((s, [v, w]) => s + v * w, 0) / parts.reduce((s, [, w]) => s + w, 0));
  return { ppm, rejectionRatePct, qualityScore, onTimePct, deliveryScore: onTimePct, scarResponsePct, responsivenessScore: scarResponsePct, weightedScore, grade: gradeOf(weightedScore) };
}

/** The first day of a month given as "2026-11" (or a date in it). null when it is not a month. */
export function monthStart(text) {
  const m = /^(\d{4})-(\d{2})/.exec(String(text || ''));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
}
