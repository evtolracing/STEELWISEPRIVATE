// The ship-date promise is worked out on the server from the branch's saved rule and the server's clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { evaluatePromise, capacityCaution, addDays, localNow, overrideInput } from '../src/lib/promise.js';
import { ruleFor } from '../src/lib/cutoffRules.js';

const branch = { id: 'loc-1', code: 'JAX', name: 'Jackson', timezone: 'America/Detroit' };
const saved = (over = {}, extra = {}) => ruleFor(branch, {
  divisionRules: { METALS: { cutoffLocal: '15:30', nextDayEnabled: true, shipDays: [1, 2, 3, 4, 5], pickupSameDayEnabled: false, ...over } },
  blackoutWindows: [], ...extra,
});
// Wednesday 2026-12-09. Detroit is five hours behind UTC in December.
const at = (hhmm) => new Date(`2026-12-09T${hhmm}:00-05:00`);

test('a branch whose rule was never saved promises nothing', () => {
  const r = evaluatePromise(ruleFor(branch, undefined), { division: 'METALS' }, at('09:00'));
  assert.equal(r.status, 'YELLOW');
  assert.deepEqual(r.reasons, ['NO_RULES']);
  assert.equal(r.earliestShipDate, null);
  assert.match(r.message, /Jackson/);
  assert.equal(evaluatePromise(null, {}, at('09:00')).status, 'YELLOW');
});

test('before the cut-off, next day is offered; at the cut-off minute it is not', () => {
  const before = evaluatePromise(saved(), { division: 'METALS' }, at('15:29'));
  assert.equal(before.status, 'GREEN');
  assert.equal(before.message, 'Next-day available');
  assert.equal(before.requestedShipDate, '2026-12-10');
  assert.equal(before.earliestShipDate, '2026-12-10');
  assert.equal(before.cutoffMet, true);
  const after = evaluatePromise(saved(), { division: 'METALS' }, at('15:30'));
  assert.equal(after.status, 'RED');
  assert.ok(after.reasons.includes('CUTOFF_PASSED'));
  assert.equal(after.earliestShipDate, '2026-12-11');
  assert.match(after.message, /Fri 12-11/);
});

test('the clock is the branch clock, not the clock of whoever asks', () => {
  // 20:10 UTC is 15:10 in Detroit (before a 15:30 cut-off) but 12:10 in Los Angeles.
  const now = new Date('2026-12-09T20:10:00Z');
  assert.equal(localNow('America/Detroit', now).iso, '2026-12-09T15:10:00');
  assert.equal(evaluatePromise(saved({ cutoffLocal: '15:00' }), {}, now).status, 'RED');
  const west = ruleFor({ ...branch, timezone: 'America/Los_Angeles' }, { divisionRules: { METALS: { cutoffLocal: '15:00', nextDayEnabled: true, shipDays: [1, 2, 3, 4, 5] } } });
  assert.equal(evaluatePromise(west, {}, now).status, 'GREEN');
  // Late evening UTC is still the same calendar day at the branch.
  assert.equal(localNow('America/Detroit', new Date('2026-12-10T03:30:00Z')).date, '2026-12-09');
});

test('weekends and closed periods are skipped when finding the first ship day', () => {
  const fri = new Date('2026-12-11T10:00:00-05:00');
  const r = evaluatePromise(saved(), { requestedShipDate: '2026-12-12' }, fri);
  assert.equal(r.status, 'RED');
  assert.ok(r.reasons.includes('NON_SHIP_DAY'));
  assert.equal(r.earliestShipDate, '2026-12-14');
  assert.deepEqual(r.suggestedDates, ['2026-12-14', '2026-12-15', '2026-12-16']);
  const shut = saved({}, { blackoutWindows: [{ start: '2026-12-10', end: '2026-12-11', reason: 'Inventory count' }] });
  const c = evaluatePromise(shut, { requestedShipDate: '2026-12-10' }, at('09:00'));
  assert.equal(c.status, 'RED');
  assert.ok(c.reasons.includes('BLACKOUT_WINDOW'));
  assert.ok(c.reasons.includes('BLACKOUT: Inventory count'));
  assert.equal(c.earliestShipDate, '2026-12-14');
});

test('next-day switched off: tomorrow is not promised and the first day offered is the day after', () => {
  const r = evaluatePromise(saved({ nextDayEnabled: false }), {}, at('09:00'));
  assert.equal(r.status, 'YELLOW');
  assert.ok(r.reasons.includes('NEXT_DAY_DISABLED'));
  assert.equal(r.earliestShipDate, '2026-12-11');
  const later = evaluatePromise(saved({ nextDayEnabled: false }), { requestedShipDate: '2026-12-15' }, at('09:00'));
  assert.equal(later.status, 'GREEN');
  assert.equal(later.message, 'Ships on the date asked for');
  assert.deepEqual(later.reasons, []);
});

test('same day only where the branch offers it, and a past date is refused', () => {
  assert.ok(evaluatePromise(saved(), { requestedShipDate: '2026-12-09' }, at('09:00')).reasons.includes('SAME_DAY_NOT_AVAILABLE'));
  const pickup = evaluatePromise(saved({ pickupSameDayEnabled: true }), { requestedShipDate: '2026-12-09' }, at('09:00'));
  assert.equal(pickup.status, 'GREEN');
  assert.equal(pickup.message, 'Same-day available');
  const past = evaluatePromise(saved(), { requestedShipDate: '2026-12-01' }, at('09:00'));
  assert.equal(past.status, 'RED');
  assert.deepEqual(past.reasons, ['DATE_IN_PAST']);
  // A date that is not a date is ignored, never trusted.
  assert.equal(evaluatePromise(saved(), { requestedShipDate: 'tomorrow' }, at('09:00')).requestedShipDate, '2026-12-10');
});

test('a big order is a caution, never a refusal', () => {
  const r = evaluatePromise(saved(), { itemsSummary: { totalQty: 80 } }, at('09:00'));
  assert.equal(r.status, 'YELLOW');
  assert.deepEqual(r.reasons, ['CAPACITY_RISK']);
  assert.match(r.capacityNote, /80/);
  assert.equal(capacityCaution({ totalQty: 5, estimatedWeight: 100, processingSteps: 1 }), null);
  assert.match(capacityCaution({ processingSteps: 3 }), /3 processing steps/);
  assert.match(capacityCaution({ estimatedWeight: 6000 }), /6000 lb/);
  assert.match(capacityCaution({ processingHours: 9.5 }), /9.5 hours/);
  assert.equal(capacityCaution({ totalQty: 'many' }), null);
});

test('calendar days roll over months and years', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
});

test('a branch-choice record needs the branch that was chosen', () => {
  assert.ok(overrideInput({}).error);
  const ok = overrideInput({ context: 'CSR_INTAKE', selectedLocationId: 'b', recommendedLocationId: 'a', recommendedScore: 91, selectedScore: 'x', meta: { division: 'METALS', orderId: 'o1' }, extra: 'dropped' });
  assert.equal(ok.data.context, 'CSR_INTAKE');
  assert.equal(ok.data.recommendedScore, 91);
  assert.equal(ok.data.selectedScore, null);
  assert.equal(ok.data.orderId, 'o1');
  assert.equal(ok.data.extra, undefined);
  assert.equal(overrideInput({ context: 'nonsense', selectedLocationId: 'b' }).data.context, 'UNKNOWN');
});

test('the screens ask the server: no promise rules and no mock switch are left in the browser', () => {
  const read = (p) => fs.readFileSync(new URL(`../../frontend/src/${p}`, import.meta.url), 'utf8');
  const api = read('services/promiseApi.js');
  assert.match(api, /\/ecom\/promise\/evaluate/);
  for (const gone of ['USE_MOCK', '__USE_MOCK_RULES__', 'getLocationCutoffRules', 'CAPACITY_RISK_STUB', 'new Date(']) assert.ok(!api.replace(/new Date\(\)\.toISOString\(\)/g, '').includes(gone), `${gone} is still in promiseApi.js`);
  const hook = read('hooks/useFulfillmentOverride.js');
  assert.match(hook, /\/ecom\/fulfillment-overrides/);
  assert.ok(!hook.includes('USE_MOCK'));
});
