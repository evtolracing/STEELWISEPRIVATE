/**
 * The ship-date promise, worked out on the server (2026-12-07). Before this the same sums ran in the browser,
 * on the clock of whatever computer the person was using, behind a switch named "mock".
 *
 * It answers one question for one branch and one division: can this order ship on the day asked for, and if
 * not, what is the first day it can. It reads the branch's saved cut-off rule (lib/cutoffRules.js) and the
 * server's clock in the branch's own time zone. A branch whose rule was never saved promises nothing.
 *
 * The answer: { status: GREEN | YELLOW | RED, message, cutoffLocal, cutoffMet, nowLocal, requestedShipDate,
 *   earliestShipDate, suggestedDates, reasons, locationId, division, pickupSameDayEnabled, capacityNote }
 *
 * Capacity is a caution, never a refusal: a large or heavily processed order turns a GREEN answer YELLOW and
 * says why. The limits below are the shop's rule of thumb until real machine load is read here.
 */
export const CAPACITY_LIMITS = { quantity: 50, weightLb: 5000, steps: 2, hoursReview: 8, hoursCaution: 4 };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n) => String(n).padStart(2, '0');

/** The date and time in a time zone, as the wall clock there shows it. */
export function localNow(timezone, now = new Date()) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(now);
  } catch {
    return localNow('America/Detroit', now);
  }
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, hour: Number(p.hour), minute: Number(p.minute), iso: `${date}T${p.hour}:${p.minute}:${p.second}` };
}

/** Calendar arithmetic on a YYYY-MM-DD day, free of any time zone. */
export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
const weekday = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const dayName = (day) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][weekday(day)];
const closedOn = (day, windows) => windows.find((w) => day >= w.start && day <= w.end) || null;
const shipsOn = (day, shipDays, windows) => shipDays.includes(weekday(day)) && !closedOn(day, windows);

function firstShipDays(from, shipDays, windows, count) {
  const out = [];
  for (let i = 0, d = from; i < 90 && out.length < count; i += 1, d = addDays(d, 1)) if (shipsOn(d, shipDays, windows)) out.push(d);
  return out;
}

/** What the order's size says about capacity. Accepts the names the screens have used for the same things. */
export function capacityCaution(items) {
  if (!items || typeof items !== 'object') return null;
  const num = (...keys) => { for (const k of keys) { const n = Number(items[k]); if (Number.isFinite(n) && n > 0) return n; } return 0; };
  const hours = num('processingHours');
  const steps = num('processingStepsCount', 'processingSteps');
  const qty = num('totalQty');
  const weight = num('totalWeight', 'estimatedWeight');
  if (hours > CAPACITY_LIMITS.hoursReview) return `Processing needs about ${hours} hours. Check the schedule before promising this date.`;
  if (hours > CAPACITY_LIMITS.hoursCaution) return `Processing needs about ${hours} hours and may need extra lead time.`;
  if (steps > CAPACITY_LIMITS.steps) return `${steps} processing steps may need extra lead time.`;
  if (qty > CAPACITY_LIMITS.quantity) return `A quantity of ${qty} may need a look at the schedule.`;
  if (weight > CAPACITY_LIMITS.weightLb) return `A heavy order (${Math.round(weight)} lb) may need special handling.`;
  return null;
}

/**
 * @param rule   one branch's cut-off rule as ruleFor() gives it, or null when the store does not sell from it
 * @param ask    { division, requestedShipDate, itemsSummary }
 * @param now    the moment to judge from (tests pass their own)
 */
export function evaluatePromise(rule, ask = {}, now = new Date()) {
  const division = String(ask.division || 'METALS').toUpperCase();
  const requested = DAY.test(String(ask.requestedShipDate || '')) ? ask.requestedShipDate : null;
  if (!rule || rule.isSet === false) {
    return {
      status: 'YELLOW',
      message: rule ? `Cut-off times are not set for ${rule.locationName} yet. Confirm the date with the location.` : 'This location has no cut-off rule. Confirm the date with the location.',
      cutoffLocal: null, cutoffMet: null, nowLocal: localNow(rule?.timezone || 'America/Detroit', now).iso,
      requestedShipDate: requested, earliestShipDate: null, suggestedDates: [], reasons: ['NO_RULES'],
      locationId: rule?.locationId || null, division, pickupSameDayEnabled: false, capacityNote: null,
    };
  }
  const div = rule.divisionRules?.[division] || rule.divisionRules?.METALS;
  const windows = rule.blackoutWindows || [];
  const clock = localNow(rule.timezone, now);
  const today = clock.date;
  const tomorrow = addDays(today, 1);
  const [ch, cm] = String(div.cutoffLocal || '15:00').split(':').map(Number);
  const cutoffPassed = clock.hour > ch || (clock.hour === ch && clock.minute >= cm);
  const reqDate = requested || tomorrow;

  // The first day an order placed now can ship: tomorrow when next-day is on and the cut-off is not past.
  const nextDayOpen = div.nextDayEnabled && !cutoffPassed;
  const [earliestShipDate, ...more] = firstShipDays(nextDayOpen ? tomorrow : addDays(tomorrow, 1), div.shipDays, windows, 3);
  const suggestedDates = earliestShipDate ? [earliestShipDate, ...more] : [];
  const sameDayOpen = div.pickupSameDayEnabled && !cutoffPassed && shipsOn(today, div.shipDays, windows);

  const reasons = [];
  const closed = closedOn(reqDate, windows);
  if (reqDate < today) reasons.push('DATE_IN_PAST');
  else if (reqDate === today) { if (!div.pickupSameDayEnabled) reasons.push('SAME_DAY_NOT_AVAILABLE'); else if (cutoffPassed) reasons.push('CUTOFF_PASSED'); }
  else if (reqDate === tomorrow) { if (!div.nextDayEnabled) reasons.push('NEXT_DAY_DISABLED'); else if (cutoffPassed) reasons.push('CUTOFF_PASSED'); }
  if (reqDate >= today && !div.shipDays.includes(weekday(reqDate))) reasons.push('NON_SHIP_DAY');
  if (closed) { reasons.push('BLACKOUT_WINDOW'); if (closed.reason) reasons.push(`BLACKOUT: ${closed.reason}`); }
  const capacityNote = capacityCaution(ask.itemsSummary);
  if (capacityNote) reasons.push('CAPACITY_RISK');

  const earliestText = earliestShipDate ? `earliest ship ${dayName(earliestShipDate)} ${earliestShipDate.slice(5)}` : 'no ship day is open in the next 90 days';
  const dateOk = reasons.every((r) => r === 'CAPACITY_RISK') && (reqDate === today ? sameDayOpen : true);
  let status; let message;
  if (reasons.includes('DATE_IN_PAST')) { status = 'RED'; message = 'The date asked for is in the past'; }
  else if (reasons.includes('CUTOFF_PASSED')) { status = 'RED'; message = `Cut-off passed, ${earliestText}`; }
  else if (reasons.includes('NON_SHIP_DAY') || reasons.includes('BLACKOUT_WINDOW')) { status = 'RED'; message = `Date unavailable, ${earliestText}`; }
  else if (reasons.includes('SAME_DAY_NOT_AVAILABLE')) { status = 'RED'; message = `Same-day is not offered, ${earliestText}`; }
  else if (reasons.includes('NEXT_DAY_DISABLED')) { status = 'YELLOW'; message = `Next-day shipping is not offered for this division, ${earliestText}`; }
  else if (!dateOk) { status = 'YELLOW'; message = `Confirm this date with the location, ${earliestText}`; }
  else if (capacityNote) { status = 'YELLOW'; message = 'Capacity caution: review before promising'; }
  else { status = 'GREEN'; message = reqDate === tomorrow ? 'Next-day available' : reqDate === today ? 'Same-day available' : 'Ships on the date asked for'; }

  return {
    status, message, cutoffLocal: div.cutoffLocal, cutoffMet: !cutoffPassed, nowLocal: clock.iso,
    requestedShipDate: reqDate, earliestShipDate: earliestShipDate || null, suggestedDates, reasons,
    locationId: rule.locationId, division, pickupSameDayEnabled: Boolean(div.pickupSameDayEnabled), capacityNote,
  };
}

/** One "the clerk did not take the suggested branch" record, checked and trimmed for the audit log. */
export function overrideInput(body) {
  const text = (v, n = 120) => (v == null ? null : String(v).trim().slice(0, n) || null);
  const selectedLocationId = text(body?.selectedLocationId);
  if (!selectedLocationId) return { error: 'Say which location was chosen' };
  const score = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  const context = ['CSR_INTAKE', 'ECOMMERCE_CHECKOUT', 'POS'].includes(body?.context) ? body.context : 'UNKNOWN';
  return {
    data: {
      context, selectedLocationId, selectedLocationName: text(body.selectedLocationName),
      recommendedLocationId: text(body.recommendedLocationId), recommendedLocationName: text(body.recommendedLocationName),
      recommendedScore: score(body.recommendedScore), selectedScore: score(body.selectedScore),
      reason: text(body.reason, 500), division: text(body.meta?.division, 40), orderId: text(body.meta?.orderId),
    },
  };
}
