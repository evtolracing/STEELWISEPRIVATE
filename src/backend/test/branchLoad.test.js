import test from 'node:test';
import assert from 'node:assert/strict';
import { branchLoad, branchKeyFor, windowLoad, workingDayFrom } from '../src/lib/branchLoad.js';
import { buildSuggestions } from '../src/routes/demandShaping.js';

const now = new Date('2026-11-23T12:00:00Z');
const at = (h) => new Date(now.getTime() + h * 3600000).toISOString();
const step = (from, to, status = 'PENDING') => ({ status, scheduledStart: from === null ? null : at(from), scheduledEnd: to === null ? null : at(to) });

test('load is the booked hours of the week against the machines\' hours', () => {
  // Two machines: 2 x 10 h x 5 days = 100 hours. 20 hours booked = 0.2, one working day in the queue.
  const out = branchLoad({ machines: 2, now, steps: [step(1, 9), step(24, 36), step(2, 4, 'COMPLETE'), step(null, null)] });
  assert.deepEqual(out, { machines: 2, bookedHours: 18, unscheduledSteps: 1, load: 0.18, queueDays: 0.9 });
});

test('only the part of a step inside the next seven days counts, at no more than ten hours a day', () => {
  // Started 5 hours ago, ends in 5: half of its 10 hours is still ahead.
  assert.equal(branchLoad({ machines: 1, now, steps: [step(-5, 5)] }).bookedHours, 5);
  // Entirely in the past, or beyond the week: nothing.
  assert.equal(branchLoad({ machines: 1, now, steps: [step(-10, -2), step(200, 210)] }).bookedHours, 0);
  // A step booked across three days is on the machine for three working days, not 72 hours.
  assert.equal(branchLoad({ machines: 1, now, steps: [step(0, 72)] }).bookedHours, 30);
  // An end before its start is not a booking.
  assert.equal(branchLoad({ machines: 1, now, steps: [step(5, 2)] }).unscheduledSteps, 1);
});

test('a branch with no machine has no load figure', () => {
  assert.deepEqual(branchLoad({ machines: 0, now, steps: [step(1, 3)] }), { machines: 0, bookedHours: 2, unscheduledSteps: 0, load: null, queueDays: null });
});

test('a branch is found by id, code or name, and a made-up one is not', () => {
  const branches = [{ id: 'id-ct', code: 'CT', name: 'Charlotte' }, { id: 'id-bc', code: 'BC', name: 'Battle Creek' }];
  assert.equal(branchKeyFor(branches, 'id-ct'), 'CT');
  assert.equal(branchKeyFor(branches, 'bc'), 'BC');
  assert.equal(branchKeyFor(branches, 'BATTLE_CREEK'), 'BC');
  assert.equal(branchKeyFor(branches, 'loc-1'), null);
  assert.equal(branchKeyFor(branches, 'JACKSON'), null);
  assert.equal(branchKeyFor(branches, ''), null);
});

const tables = {
  highLoadThreshold: 0.8,
  dateShiftDiscounts: [{ daysLater: 1, pct: 2, label: '+1 day' }, { daysLater: 2, pct: 4, label: '+2 days' }, { daysLater: 3, pct: 5, label: '+3 days' }],
  offPeakWindows: [{ pctOff: 3, daysOut: 5, days: 2 }], nonRushSavings: {},
};
// A quiet off-peak window, as realBranchLoads works it out from the plan.
const quiet = [{ start: '2026-11-30', end: '2026-12-01', load: 0.2 }];
const types = (list) => list.map((s) => s.type);

test('a busy branch is offered a quieter real branch; a branch with no figure is never the answer', () => {
  const branches = {
    CT: { id: 'id-ct', name: 'Charlotte', load: 0.9, queueDays: 4.5, windows: quiet },
    BC: { id: 'id-bc', name: 'Battle Creek', load: 0.3, queueDays: 1.5 },
    PV: { id: 'id-pv', name: 'Potterville', load: null, queueDays: null },
  };
  const out = buildSuggestions({ branchKey: 'CT', lines: [] }, { ...tables, branches }, null, now);
  const alt = out.find((s) => s.type === 'ALT_BRANCH');
  assert.equal(alt.altBranchId, 'id-bc');
  assert.deepEqual(alt.actionPayload, { field: 'location', value: 'BC' });
  assert.match(alt.description, /Battle Creek is at 30% capacity/);
  assert.ok(types(out).includes('OFF_PEAK') && types(out).includes('ALT_DATE'));
});

test('a branch that is not on file, or has no load figure, is not called busy', () => {
  const branches = { CT: { id: 'id-ct', name: 'Charlotte', load: 0.95, queueDays: 4.8, windows: quiet }, PV: { id: 'id-pv', name: 'Potterville', load: null, queueDays: null } };
  // Before this fix an unknown branch was treated as the first branch on the list, busy or not.
  assert.deepEqual(types(buildSuggestions({ branchKey: null, lines: [] }, { ...tables, branches }, null, now)), []);
  assert.deepEqual(types(buildSuggestions({ branchKey: 'PV', lines: [] }, { ...tables, branches }, null, now)), []);
  assert.deepEqual(types(buildSuggestions({ branchKey: 'CT', lines: [] }, { ...tables, branches }, null, now)).sort(), ['ALT_DATE', 'ALT_DATE', 'OFF_PEAK']);
});

// ─── 2026-12-07: demand-shaping gaps ───────────────────────────────────────

test('a later ship date is offered only when the branch is busy, not on every order with a date', () => {
  const branches = { CT: { id: 'id-ct', name: 'Charlotte', load: 0.3, queueDays: 1.5, windows: quiet } };
  // Before this fix a requested date alone brought a "ship a day later, save 2%" tip, busy or not.
  assert.deepEqual(types(buildSuggestions({ branchKey: 'CT', requestedDate: '2026-11-24', lines: [] }, { ...tables, branches }, null, now)), []);
  const busy = { CT: { ...branches.CT, load: 0.9 } };
  const dates = buildSuggestions({ branchKey: 'CT', requestedDate: '2026-11-24', lines: [] }, { ...tables, branches: busy }, null, now).filter((s) => s.type === 'ALT_DATE');
  assert.deepEqual(dates.map((s) => s.actionPayload.value), ['2026-11-26', '2026-11-27']);
  assert.ok(dates.every((s) => s.savingsPct > 0));
});

test('an off-peak slot is offered only when the plan shows it quiet, with its real dates', () => {
  const base = { id: 'id-ct', name: 'Charlotte', load: 0.9, queueDays: 4.5 };
  const off = (windows) => buildSuggestions({ branchKey: 'CT', lines: [] }, { ...tables, branches: { CT: { ...base, windows } } }, null, now).find((s) => s.type === 'OFF_PEAK');
  // Before this fix the slot was offered as "open capacity" with nothing checked.
  assert.equal(off(undefined), undefined);
  assert.equal(off([{ start: '2026-11-30', end: '2026-12-01', load: 0.85 }]), undefined);
  assert.equal(off([{ start: '2026-11-30', end: '2026-12-01', load: null }]), undefined);
  const tip = off(quiet);
  assert.deepEqual(tip.actionPayload, { field: 'requestedDate', value: '2026-11-30' });
  assert.match(tip.description, /20% booked Mon, Nov 30 – Tue, Dec 1/);
  // A slot before the date already asked for is no later ship date and is not offered.
  const later = buildSuggestions({ branchKey: 'CT', requestedDate: '2026-12-05', lines: [] }, { ...tables, branches: { CT: { ...base, windows: quiet } } }, null, now);
  assert.equal(later.find((s) => s.type === 'OFF_PEAK'), undefined);
});

test('an open order is shown to open, with no discount and no claim of a merge', () => {
  const out = buildSuggestions({ branchKey: null, lines: [] }, { ...tables, branches: {} }, { id: 'ord-1', orderNumber: 'SO-1001', promisedDate: '2026-11-26T00:00:00Z' }, now);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'CONSOLIDATE');
  assert.equal(out[0].savingsAmount, 0);
  assert.equal(out[0].savingsPct, 0);
  assert.deepEqual(out[0].actionPayload, { field: 'openOrder', value: 'ord-1' });
});

test('moving from rush is suggested with no discount unless the owner sets one; the old pctOff is not read', () => {
  const rush = { RUSH: { downTo: 'STANDARD', discountPct: 0, pctOff: 12, label: 'Rush → Standard' } };
  const [tip] = buildSuggestions({ branchKey: null, priority: 'RUSH', lines: [{ lineTotal: 1000 }] }, { ...tables, nonRushSavings: rush, branches: {} }, null, now);
  assert.equal(tip.type, 'NON_RUSH');
  assert.equal(tip.savingsPct, 0);
  assert.equal(tip.savingsAmount, 0);
  assert.doesNotMatch(tip.headline, /Save/);
  const set = buildSuggestions({ branchKey: null, priority: 'RUSH', lines: [{ lineTotal: 1000 }] }, { ...tables, nonRushSavings: { RUSH: { ...rush.RUSH, discountPct: 5 } }, branches: {} }, null, now);
  assert.equal(set[0].savingsPct, 5);
  assert.equal(set[0].savingsAmount, 50);
});

test('online checkout is offered only the branch tip, the one it can act on', () => {
  const branches = {
    CT: { id: 'id-ct', name: 'Charlotte', load: 0.9, queueDays: 4.5, windows: quiet },
    BC: { id: 'id-bc', name: 'Battle Creek', load: 0.3, queueDays: 1.5 },
  };
  assert.deepEqual(types(buildSuggestions({ branchKey: 'CT', source: 'ECOMMERCE', lines: [] }, { ...tables, branches }, null, now)), ['ALT_BRANCH']);
});

test('an off-peak window\'s load is its booked hours against the machines\' hours for those working days', () => {
  // now is Monday 23 Nov; 5 days out is Saturday 28 Nov, so the window starts Monday 30 Nov.
  assert.equal(workingDayFrom(now, 5).toISOString().slice(0, 10), '2026-11-30');
  const mon = Date.parse('2026-11-30T08:00:00Z');
  const step2 = (h0, h1) => ({ status: 'PENDING', scheduledStart: new Date(mon + h0 * 3600000).toISOString(), scheduledEnd: new Date(mon + h1 * 3600000).toISOString() });
  // Two machines x 10 h x 2 days = 40 hours; 8 hours booked = 0.2.
  assert.deepEqual(windowLoad({ machines: 2, now, daysOut: 5, days: 2, steps: [step2(0, 4), step2(24, 28), step2(72, 80)] }), { start: '2026-11-30', end: '2026-12-01', load: 0.2 });
  assert.equal(windowLoad({ machines: 0, now, daysOut: 5, days: 2, steps: [] }).load, null);
});
