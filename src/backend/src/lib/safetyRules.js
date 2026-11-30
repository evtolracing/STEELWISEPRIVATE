/**
 * Safety module rules (2026-12-01). Pure functions: no database, so test/safety.test.js proves each one.
 *
 *   Incidents          the steps an incident moves through, and when it may close
 *   OSHA recordability what makes a case recordable and a DART case (29 CFR 1904.7)
 *   Rates              TRIR and DART per 200,000 hours worked
 *   Corrective actions the steps an action moves through, and when it is overdue
 *   Inspections        score, pass or fail, and when one is overdue
 *   Permits            the sign-offs each kind needs, what must be true before work starts, and lapse
 *   Training           when a completion passes and when it expires
 */

// ── Incidents ───────────────────────────────────────────────────────────────────────────────────
export const INCIDENT_STATUSES = ['DRAFT', 'SUBMITTED', 'TRIAGED', 'INVESTIGATING', 'CAPA_ASSIGNED', 'VERIFICATION', 'CLOSED', 'REOPENED'];
export const INCIDENT_TYPES = ['INJURY', 'ILLNESS', 'NEAR_MISS', 'PROPERTY_DAMAGE', 'ENVIRONMENTAL', 'VEHICLE', 'SECURITY', 'FIRE', 'OTHER'];
export const INCIDENT_SEVERITIES = ['NEAR_MISS', 'FIRST_AID', 'MINOR', 'MODERATE', 'SERIOUS', 'SEVERE', 'FATALITY'];
export const OSHA_CLASSES = ['NOT_RECORDABLE', 'RECORDABLE_OTHER', 'RECORDABLE_RESTRICTED', 'RECORDABLE_DAW', 'FATALITY'];
const INCIDENT_MOVES = {
  DRAFT: ['SUBMITTED'],
  SUBMITTED: ['TRIAGED', 'INVESTIGATING'],
  TRIAGED: ['INVESTIGATING', 'CAPA_ASSIGNED', 'CLOSED'],
  INVESTIGATING: ['CAPA_ASSIGNED', 'VERIFICATION', 'CLOSED'],
  CAPA_ASSIGNED: ['VERIFICATION', 'CLOSED'],
  VERIFICATION: ['CAPA_ASSIGNED', 'CLOSED'],
  CLOSED: ['REOPENED'],
  REOPENED: ['INVESTIGATING', 'CAPA_ASSIGNED', 'VERIFICATION', 'CLOSED'],
};
export const OPEN_INCIDENT = INCIDENT_STATUSES.filter((s) => s !== 'CLOSED');

/** null when an incident may move from one status to the other, otherwise the reason it may not. */
export function incidentMoveError(from, to) {
  if (!INCIDENT_STATUSES.includes(to)) return `Status must be one of: ${INCIDENT_STATUSES.join(', ')}`;
  if (from === to) return `The incident is already ${label(to)}.`;
  if (!(INCIDENT_MOVES[from] || []).includes(to)) return `An incident that is ${label(from)} cannot be moved to ${label(to)}.`;
  return null;
}

/**
 * What still stands in the way of closing an incident. A recordable or serious case needs a finished
 * investigation; every corrective action raised from it must be verified or closed; a recordable case
 * needs its OSHA classification.
 */
export function incidentCloseProblems(incident, { investigation, capas = [] } = {}) {
  const problems = [];
  const serious = ['MODERATE', 'SERIOUS', 'SEVERE', 'FATALITY'].includes(incident.severity);
  if ((incident.oshaRecordable || serious) && !investigation?.completedAt) problems.push('The investigation is not finished.');
  if (incident.oshaRecordable && !incident.oshaClassification) problems.push('A recordable case needs its OSHA classification.');
  const open = capas.filter((c) => !['VERIFIED', 'CLOSED'].includes(c.status));
  if (open.length) problems.push(`${open.length} corrective action${open.length === 1 ? ' is' : 's are'} not verified yet (${open.map((c) => c.capaNumber).join(', ')}).`);
  return problems;
}

// ── OSHA recordability (29 CFR 1904.7) ─────────────────────────────────────────────────────────
export const TREATMENTS = ['NONE', 'FIRST_AID', 'MEDICAL_TREATMENT', 'EMERGENCY_ROOM', 'HOSPITALIZED'];

/**
 * Whether a work injury or illness is recordable, and its column on the OSHA 300 log. Recordable:
 * death, days away from work, restricted work or job transfer, medical treatment beyond first aid,
 * or loss of consciousness. First aid only (and near misses, property damage) is not.
 */
export function oshaClassify({ type, treatmentType, daysAway = 0, daysRestricted = 0, death = false, lostConsciousness = false, hospitalized = false } = {}) {
  if (!['INJURY', 'ILLNESS'].includes(type)) return { recordable: false, classification: 'NOT_RECORDABLE' };
  if (death) return { recordable: true, classification: 'FATALITY' };
  if (Number(daysAway) > 0) return { recordable: true, classification: 'RECORDABLE_DAW' };
  if (Number(daysRestricted) > 0) return { recordable: true, classification: 'RECORDABLE_RESTRICTED' };
  if (hospitalized || lostConsciousness || ['MEDICAL_TREATMENT', 'EMERGENCY_ROOM', 'HOSPITALIZED'].includes(treatmentType)) {
    return { recordable: true, classification: 'RECORDABLE_OTHER' };
  }
  return { recordable: false, classification: 'NOT_RECORDABLE' };
}

/** A DART case: days away, restricted or transferred (a fatality counts toward TRIR only). */
export const isDartCase = (incident) => ['RECORDABLE_DAW', 'RECORDABLE_RESTRICTED'].includes(incident.oshaClassification)
  || (incident.oshaRecordable && (Number(incident.daysAwayFromWork) > 0 || Number(incident.daysRestricted) > 0));

// ── Rates ───────────────────────────────────────────────────────────────────────────────────────
const round2 = (n) => Math.round(n * 100) / 100;
/** TRIR and DART per 200,000 hours (100 full-time workers for a year). null when no hours are on file. */
export function incidentRates({ recordables = 0, dartCases = 0, hours = 0 }) {
  const h = Number(hours) || 0;
  if (h <= 0) return { trir: null, dart: null, hours: 0 };
  return { trir: round2((recordables * 200000) / h), dart: round2((dartCases * 200000) / h), hours: h };
}

export function daysSince(date, now = new Date()) {
  if (!date) return null;
  return Math.max(0, Math.floor((startOfDay(now) - startOfDay(new Date(date))) / 86400000));
}
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

// ── Corrective actions ──────────────────────────────────────────────────────────────────────────
export const CAPA_STATUSES = ['DRAFT', 'ASSIGNED', 'IN_PROGRESS', 'PENDING_VERIFICATION', 'VERIFIED', 'CLOSED', 'OVERDUE', 'ESCALATED'];
export const CAPA_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
export const CAPA_SOURCES = ['INCIDENT', 'INSPECTION', 'AUDIT', 'OBSERVATION', 'MANAGEMENT_REVIEW', 'REGULATORY', 'OTHER'];
export const VERIFICATION_RESULTS = ['EFFECTIVE', 'PARTIALLY_EFFECTIVE', 'NOT_EFFECTIVE'];
export const CAPA_DONE = ['VERIFIED', 'CLOSED'];
const CAPA_MOVES = {
  DRAFT: ['ASSIGNED'],
  ASSIGNED: ['IN_PROGRESS', 'PENDING_VERIFICATION', 'ESCALATED'],
  IN_PROGRESS: ['PENDING_VERIFICATION', 'ESCALATED'],
  OVERDUE: ['IN_PROGRESS', 'PENDING_VERIFICATION', 'ESCALATED'],
  ESCALATED: ['IN_PROGRESS', 'PENDING_VERIFICATION'],
  PENDING_VERIFICATION: ['VERIFIED', 'IN_PROGRESS'],
  VERIFIED: ['CLOSED'],
  CLOSED: [],
};
export function capaMoveError(from, to) {
  if (!CAPA_STATUSES.includes(to)) return `Status must be one of: ${CAPA_STATUSES.join(', ')}`;
  if (!(CAPA_MOVES[from] || []).includes(to)) return `A corrective action that is ${label(from)} cannot be moved to ${label(to)}.`;
  return null;
}
/** Overdue: past its due date and not yet done. */
export const capaOverdue = (capa, now = new Date()) => !CAPA_DONE.includes(capa.status) && capa.status !== 'PENDING_VERIFICATION' && new Date(capa.dueDate) < now;
/** The status after a verification: effective (fully or partly) is verified, not effective goes back to work. */
export const statusAfterVerification = (result) => (result === 'NOT_EFFECTIVE' ? 'IN_PROGRESS' : 'VERIFIED');
/** Default days to complete an action by priority. */
export const CAPA_DAYS = { CRITICAL: 3, HIGH: 14, MEDIUM: 30, LOW: 60 };

// ── Inspections ─────────────────────────────────────────────────────────────────────────────────
export const INSPECTION_STATUSES = ['SCHEDULED', 'IN_PROGRESS', 'PENDING_REVIEW', 'COMPLETED', 'OVERDUE', 'CANCELLED'];
export const DEFECT_SEVERITIES = ['MINOR', 'MODERATE', 'MAJOR', 'CRITICAL'];
export const DEFECT_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'DEFERRED'];
export const INSPECTION_OPEN = ['SCHEDULED', 'IN_PROGRESS', 'OVERDUE'];
/** The checklist items of a template: sections [{ title, items: [{ ref, text }] }]. */
export const templateItems = (sections) => (Array.isArray(sections) ? sections : []).flatMap((s) => (Array.isArray(s?.items) ? s.items : []).map((i) => ({ ...i, section: s.title })));

/**
 * Score: items passed out of items answered pass or fail (not applicable leaves the item out).
 * Passed: score at or above the threshold (100 when the template has none) and no critical defect.
 */
export function inspectionResult(responses = [], { threshold, defects = [] } = {}) {
  const answered = responses.filter((r) => r && (r.result === 'PASS' || r.result === 'FAIL'));
  const ok = answered.filter((r) => r.result === 'PASS').length;
  const score = answered.length ? Math.round((ok / answered.length) * 100) : null;
  const need = threshold == null ? 100 : Number(threshold);
  const critical = defects.some((d) => d.severity === 'CRITICAL');
  return { score, passed: score != null && score >= need && !critical };
}
/** Missing answers: every template item needs PASS, FAIL or NA; every FAIL needs a defect. */
export function inspectionAnswerProblems(items, responses = [], defects = []) {
  const byRef = new Map(responses.map((r) => [r.ref, r]));
  const problems = [];
  const unanswered = items.filter((i) => !['PASS', 'FAIL', 'NA'].includes(byRef.get(i.ref)?.result));
  if (unanswered.length) problems.push(`${unanswered.length} checklist item${unanswered.length === 1 ? ' has' : 's have'} no answer.`);
  const failedRefs = responses.filter((r) => r.result === 'FAIL').map((r) => r.ref);
  const withDefect = new Set(defects.map((d) => d.questionRef));
  const bare = failedRefs.filter((ref) => !withDefect.has(ref));
  if (bare.length) problems.push(`Each failed item needs a defect written up (${bare.join(', ')}).`);
  return problems;
}
export const inspectionOverdue = (i, now = new Date()) => ['SCHEDULED', 'IN_PROGRESS', 'OVERDUE'].includes(i.status) && new Date(i.scheduledDate) < startOfToday(now);
const startOfToday = (now) => new Date(now.getFullYear(), now.getMonth(), now.getDate());

// ── Permits ─────────────────────────────────────────────────────────────────────────────────────
export const PERMIT_TYPES = ['LOTO', 'HOT_WORK', 'ELECTRICAL', 'CONFINED_SPACE', 'EXCAVATION', 'ELEVATED_WORK', 'CRANE_LIFT', 'OTHER'];
export const PERMIT_STATUSES = ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'ACTIVE', 'SUSPENDED', 'COMPLETED', 'EXPIRED', 'CANCELLED'];
export const PERMIT_LIVE = ['APPROVED', 'ACTIVE', 'SUSPENDED'];
/** Who must sign before work starts, by kind of permit. */
export const REQUIRED_SIGNOFFS = {
  LOTO: ['AUTHORIZED_EMPLOYEE', 'SUPERVISOR'],
  HOT_WORK: ['PERMIT_ISSUER', 'FIRE_WATCH'],
  ELECTRICAL: ['QUALIFIED_PERSON', 'SUPERVISOR'],
  CONFINED_SPACE: ['ENTRY_SUPERVISOR', 'ATTENDANT', 'ENTRANT'],
  EXCAVATION: ['COMPETENT_PERSON', 'SUPERVISOR'],
  ELEVATED_WORK: ['COMPETENT_PERSON', 'SUPERVISOR'],
  CRANE_LIFT: ['LIFT_DIRECTOR', 'SUPERVISOR'],
  OTHER: ['SUPERVISOR'],
};
export const SIGNOFF_TYPES = [...new Set([...Object.values(REQUIRED_SIGNOFFS).flat(), 'CLOSEOUT'])];
const PERMIT_MOVES = {
  DRAFT: ['PENDING_REVIEW', 'CANCELLED'],
  PENDING_REVIEW: ['APPROVED', 'DRAFT', 'CANCELLED'],
  APPROVED: ['ACTIVE', 'CANCELLED', 'EXPIRED'],
  ACTIVE: ['SUSPENDED', 'COMPLETED', 'EXPIRED'],
  SUSPENDED: ['ACTIVE', 'COMPLETED', 'CANCELLED', 'EXPIRED'],
  COMPLETED: [], EXPIRED: [], CANCELLED: [],
};
export function permitMoveError(from, to) {
  if (!PERMIT_STATUSES.includes(to)) return `Status must be one of: ${PERMIT_STATUSES.join(', ')}`;
  if (!(PERMIT_MOVES[from] || []).includes(to)) return `A permit that is ${label(from)} cannot be moved to ${label(to)}.`;
  return null;
}
/** What must be true before work under a permit can start. */
export function permitActivationProblems(permit, signoffs = [], now = new Date()) {
  const problems = [];
  const signed = new Set(signoffs.map((s) => s.signoffType));
  const missing = (REQUIRED_SIGNOFFS[permit.type] || []).filter((t) => !signed.has(t));
  if (missing.length) problems.push(`Still to sign: ${missing.map(label).join(', ')}.`);
  if (!permit.validFrom || !permit.validTo) problems.push('The permit needs a start and an end time.');
  else {
    if (new Date(permit.validFrom) > now) problems.push('The permit is not valid yet.');
    if (new Date(permit.validTo) <= now) problems.push('The permit has run out.');
  }
  if (permit.type === 'HOT_WORK') {
    const h = permit.hotWorkData || {};
    if (!h.combustiblesCleared) problems.push('Combustibles must be cleared from the work area.');
    if (h.fireWatchRequired !== false && !h.fireWatcherName && !h.fireWatcherId) problems.push('Name the fire watch.');
  }
  if (permit.type === 'CONFINED_SPACE') {
    const c = permit.confinedSpaceData || {};
    const tests = Array.isArray(c.atmosphereTestResults) ? c.atmosphereTestResults : [];
    if (!tests.length) problems.push('Record an atmosphere test before entry.');
    else if (!atmosphereSafe(tests[tests.length - 1])) problems.push('The last atmosphere test is outside safe limits.');
    if (!c.entryAttendantName && !c.entryAttendantId) problems.push('Name the entry attendant.');
  }
  if (permit.type === 'LOTO') {
    const l = permit.lotoData || {};
    if (!(Array.isArray(l.energySources) && l.energySources.length)) problems.push('List the energy sources to isolate.');
    if (!l.tryStartCompleted) problems.push('Do the try-start (zero energy check) first.');
  }
  if (permit.type === 'ELECTRICAL') {
    const e = permit.electricalData || {};
    if (e.workType === 'ENERGIZED' && !e.secondPersonRequired) problems.push('Energized work needs a second qualified person.');
  }
  return problems;
}
/** OSHA 1910.146 limits: oxygen 19.5 to 23.5 %, flammable gas under 10 % LEL, H2S under 10 ppm, CO under 35 ppm. */
export function atmosphereSafe(t = {}) {
  const o2 = Number(t.oxygen);
  if (!(o2 >= 19.5 && o2 <= 23.5)) return false;
  if (t.lel != null && Number(t.lel) >= 10) return false;
  if (t.h2s != null && Number(t.h2s) >= 10) return false;
  if (t.co != null && Number(t.co) >= 35) return false;
  return true;
}
/** Closing a lockout needs every lock off. */
export function permitCloseProblems(permit) {
  if (permit.type === 'LOTO' && permit.lotoData && !permit.lotoData.allLocksRemoved) return ['Every lock must be removed before the lockout is closed.'];
  return [];
}
/** A permit past its end time that has not been closed has lapsed. */
export const permitLapsed = (permit, now = new Date()) => ['APPROVED', 'ACTIVE', 'SUSPENDED'].includes(permit.status) && permit.validTo && new Date(permit.validTo) < now;

// ── Observations ────────────────────────────────────────────────────────────────────────────────
export const OBSERVATION_TYPES = ['SAFE_BEHAVIOR', 'AT_RISK_BEHAVIOR', 'HAZARD', 'POSITIVE_RECOGNITION'];
export const OBSERVATION_CATEGORIES = ['PPE', 'BODY_MECHANICS', 'HOUSEKEEPING', 'TOOLS_EQUIPMENT', 'PROCEDURE_COMPLIANCE', 'COMMUNICATION', 'LINE_OF_FIRE', 'EYES_ON_TASK', 'OTHER'];
export const isAtRisk = (type) => type === 'AT_RISK_BEHAVIOR' || type === 'HAZARD';

/** Weekly counts of safe and at-risk observations for the last `weeks` weeks, oldest first (weeks start Monday). */
export function weeklyTrend(observations, weeks = 12, now = new Date()) {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const buckets = Array.from({ length: weeks }, (_, i) => {
    const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (weeks - 1 - i));
    return { weekStart: start.toISOString().slice(0, 10), start: start.getTime(), safe: 0, atRisk: 0 };
  });
  for (const o of observations) {
    const t = new Date(o.observedAt).getTime();
    for (let i = buckets.length - 1; i >= 0; i--) {
      if (t >= buckets[i].start) {
        if (i === buckets.length - 1 || t < buckets[i + 1].start) { if (isAtRisk(o.type)) buckets[i].atRisk++; else buckets[i].safe++; }
        break;
      }
    }
  }
  return buckets.map(({ start, ...b }) => b);
}

// ── Training ────────────────────────────────────────────────────────────────────────────────────
export const TRAINING_STATUSES = ['ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'ESCALATED', 'WAIVED', 'CANCELLED'];
export function trainingExpiry(completedAt, validityMonths) {
  if (!validityMonths) return null;
  const d = new Date(completedAt);
  return new Date(d.getFullYear(), d.getMonth() + Number(validityMonths), d.getDate());
}
export const trainingPassed = (score, passingScore) => (passingScore == null || score == null ? true : Number(score) >= Number(passingScore));
export const trainingOverdue = (a, now = new Date()) => ['ASSIGNED', 'IN_PROGRESS', 'OVERDUE', 'ESCALATED'].includes(a.status) && new Date(a.dueDate) < now;

// ── Numbers ─────────────────────────────────────────────────────────────────────────────────────
/** INC-2026-0007: a series of its own each year. */
export const yearNumber = (prefix, year = new Date().getFullYear()) => (n) => `${prefix}-${year}-${String(n).padStart(4, '0')}`;

export function label(code) {
  return String(code || '').toLowerCase().replace(/_/g, ' ');
}
