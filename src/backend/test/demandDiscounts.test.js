import test from 'node:test';
import assert from 'node:assert/strict';
import { tipHolds, discountFor, discountLines, subtotalOf, discountWording } from '../src/lib/demandDiscounts.js';

const tip = (suggestionId, type, pct, value) => ({ suggestionId, type, pct, value });

test('a date tip holds while the ship date is on or after the date taken', () => {
  const t = tip('a', 'ALT_DATE', 4, '2026-12-10');
  assert.equal(tipHolds(t, { requestedDate: '2026-12-10' }), true);
  assert.equal(tipHolds(t, { requestedDate: new Date('2026-12-14T00:00:00Z') }), true);
  assert.equal(tipHolds(t, { requestedDate: '2026-12-09' }), false);
  assert.equal(tipHolds(t, { requestedDate: null }), false);
});

test('a priority tip holds at or below the priority taken; a branch tip only at that branch', () => {
  const t = tip('b', 'NON_RUSH', 0, 'STANDARD');
  assert.equal(tipHolds(t, { priority: 'STANDARD' }), true);
  assert.equal(tipHolds(t, { priority: 'RUSH' }), false);
  assert.equal(tipHolds(tip('c', 'ALT_BRANCH', 0, 'BC'), { branchKey: 'BC' }), true);
  assert.equal(tipHolds(tip('c', 'ALT_BRANCH', 0, 'BC'), { branchKey: 'CT' }), false);
  assert.equal(tipHolds(tip('d', 'CONSOLIDATE', 0, 'x'), {}), false);
});

test('the best date tip and the best priority tip count, together no more than the cap', () => {
  const tips = [tip('a', 'ALT_DATE', 4, '2026-12-10'), tip('b', 'OFF_PEAK', 5, '2026-12-14'), tip('c', 'NON_RUSH', 8, 'STANDARD')];
  const order = { requestedDate: '2026-12-14', priority: 'STANDARD' };
  const out = discountFor(tips, order, 10);
  assert.equal(out.pct, 10); // 5 + 8 = 13, capped at 10
  assert.deepEqual(out.applied.map((t) => t.suggestionId).sort(), ['b', 'c']);
  assert.equal(out.taken.length, 3);
  // A sooner date: only the tip whose date still holds counts.
  const sooner = discountFor(tips, { requestedDate: '2026-12-11', priority: 'RUSH' }, 10);
  assert.equal(sooner.pct, 4);
  assert.deepEqual(sooner.dropped.map((t) => t.suggestionId).sort(), ['b', 'c']);
  // A tip with no discount (rush to standard, owner's decision 2026-12-07) is taken but takes nothing off.
  const free = discountFor([tip('n', 'NON_RUSH', 0, 'STANDARD')], { priority: 'STANDARD' });
  assert.equal(free.pct, 0);
  assert.equal(free.taken.length, 1);
  assert.equal(free.applied.length, 0);
});

test('the discount comes off each line once, from its price before the discount', () => {
  const lines = [{ extendedPrice: 1000 }, { extendedPrice: 333.33 }, { extendedPrice: null }];
  const once = discountLines(lines, 4);
  assert.deepEqual(once.map((l) => [l.extendedPrice, l.priceBeforeDiscount, l.discountPct]), [[960, 1000, 4], [320, 333.33, 4], [null, null, null]]);
  // Applying again (an edit that keeps the tip) does not take 4% off twice.
  const again = discountLines(once, 4);
  assert.deepEqual(again.map((l) => l.extendedPrice), [960, 320, null]);
  // The tip let go: the price goes back.
  const back = discountLines(once, 0);
  assert.deepEqual(back.map((l) => [l.extendedPrice, l.priceBeforeDiscount, l.discountPct]), [[1000, null, null], [333.33, null, null], [null, null, null]]);
  assert.equal(subtotalOf(once.slice(0, 2)), 1280);
  assert.equal(subtotalOf(once), null);
});

test('an invoice line says what was taken off', () => {
  assert.equal(discountWording('Bar 1in', 4), 'Bar 1in (less 4% scheduling discount)');
  assert.equal(discountWording('Bar 1in', null), 'Bar 1in');
});
