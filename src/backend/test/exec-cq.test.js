import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseMethod, movingAverage, holt, holtRun, dampedPath, wape, backtest, forecastSeries, weekStart, HORIZONS,
} from '../src/services/forecastService.js';
import { agingBucket, deliveredOnTime, openLineValue, marginFrom, assessRisks } from '../src/services/cockpitService.js';
import { tierFor, approvalDenial, CREDIT_REASONS } from '../src/lib/creditApproval.js';
import { cleanDecision, NEXT_STATUS, DECISION_STATUSES, DecisionError } from '../src/services/decisionService.js';
import { returnStage } from '../src/routes/returns.js';
import { apiRoleDenial } from '../src/lib/roleAccess.js';

// ── Forecast ─────────────────────────────────────────────────────────────────────────────────────

test('the forecast method follows the weeks of history', () => {
  assert.equal(chooseMethod(3), 'INSUFFICIENT_HISTORY');
  assert.equal(chooseMethod(6), 'MOVING_AVERAGE');
  assert.equal(chooseMethod(15), 'MOVING_AVERAGE');
  assert.equal(chooseMethod(16), 'HOLT');
  assert.equal(chooseMethod(103), 'HOLT');
  assert.equal(chooseMethod(104), 'HOLT_WINTERS');
  assert.deepEqual(HORIZONS, { '4W': 4, '13W': 13, '26W': 26 });
});

test('the moving average is the mean of the last four weeks, flat', () => {
  const r = movingAverage([10, 20, 30, 40, 50, 60], 3);
  assert.deepEqual(r.forecast, [45, 45, 45]);
  assert.equal(r.params.window, 4);
});

test('Holt on a steady series forecasts that level', () => {
  const y = Array(30).fill(100);
  const r = holt(y, 5);
  for (const v of r.forecast) assert.ok(Math.abs(v - 100) < 0.01, `got ${v}`);
  assert.ok(r.sigma < 0.01);
});

test('Holt follows a rising series upward but the damped trend does not run away', () => {
  const y = Array.from({ length: 40 }, (_, i) => 100 + 5 * i);
  const r = holt(y, 26);
  assert.ok(r.forecast[0] > y[y.length - 1] - 10, 'starts near the last week');
  assert.ok(r.forecast[25] > r.forecast[0], 'keeps rising');
  // With damping 0.9 the trend adds at most 9 x trend in total.
  assert.ok(r.forecast[25] < y[y.length - 1] + 5 * 10 + 20, `damped: ${r.forecast[25]}`);
});

test('the damped path adds phi + phi^2 + ... of the trend', () => {
  const p = dampedPath(100, 10, 3, 0.5);
  assert.deepEqual(p, [105, 107.5, 108.75]);
  const r = holtRun([5, 5, 5, 5, 5], 0.5, 0.1);
  assert.equal(r.errors.length, 4);
  assert.ok(r.errors.every((e) => e === 0));
});

test('WAPE is the sum of the misses over the sum ordered, and null with nothing ordered', () => {
  assert.equal(wape([100, 100], [90, 120]), 15);
  assert.equal(wape([0, 0], [5, 5]), null);
  assert.equal(wape([100], [-50]), 100, 'a negative forecast counts as zero');
});

test('a series forecast gives P10 <= P50 <= P90, never below zero, with a back-test', () => {
  const y = [0, 0, ...Array.from({ length: 30 }, (_, i) => 1000 + (i % 3) * 200)];
  const s = forecastSeries(y, 13);
  assert.equal(s.historyWeeks, 30, 'weeks before the first order are not history');
  assert.equal(s.method, 'HOLT');
  assert.equal(s.forecast.length, 13);
  for (const f of s.forecast) { assert.ok(f.p10 <= f.p50 && f.p50 <= f.p90); assert.ok(f.p10 >= 0); }
  assert.ok(s.forecast[12].p90 - s.forecast[12].p10 > s.forecast[0].p90 - s.forecast[0].p10, 'the band widens with the horizon');
  assert.equal(typeof s.wape, 'number');
  assert.equal(backtest([1, 2, 3]), null);
  const few = forecastSeries([5, 5], 4);
  assert.equal(few.method, 'INSUFFICIENT_HISTORY');
  assert.deepEqual(few.forecast, []);
});

test('weeks start on Monday', () => {
  const w = weekStart(new Date('2026-11-26T15:00:00Z'));
  assert.equal(w.getUTCDay() === 1 || w.getDay() === 1, true);
});

// ── Cockpit figures ──────────────────────────────────────────────────────────────────────────────

test('receivables age from the due date', () => {
  const asOf = new Date('2026-11-30T12:00:00');
  assert.equal(agingBucket(null, asOf), 'current');
  assert.equal(agingBucket(new Date('2026-12-05'), asOf), 'current');
  assert.equal(agingBucket(new Date('2026-11-20T12:00:00'), asOf), 'd1_30');
  assert.equal(agingBucket(new Date('2026-10-15T12:00:00'), asOf), 'd31_60');
  assert.equal(agingBucket(new Date('2026-09-15T12:00:00'), asOf), 'd61_90');
  assert.equal(agingBucket(new Date('2026-01-15T12:00:00'), asOf), 'd90plus');
});

test('on time means delivered by the end of the promised day', () => {
  assert.equal(deliveredOnTime({ order: { promisedDate: '2026-11-10T00:00:00' }, deliveredAt: '2026-11-10T22:00:00' }), true);
  assert.equal(deliveredOnTime({ order: { promisedDate: '2026-11-10T00:00:00' }, deliveredAt: '2026-11-11T08:00:00' }), false);
  assert.equal(deliveredOnTime({ order: {}, deliveredAt: '2026-11-11' }), null);
  assert.equal(deliveredOnTime({ order: { requiredDate: '2026-11-10' } }), null);
});

test('open line value is the unshipped share of the extended price', () => {
  assert.equal(openLineValue({ qtyOrdered: 10, qtyShipped: 4, extendedPrice: 1000 }), 600);
  assert.equal(openLineValue({ qtyOrdered: 10, qtyShipped: 12, extendedPrice: 1000 }), 0);
  assert.equal(openLineValue({ qtyOrdered: 0, qtyShipped: 0, extendedPrice: 1000 }), 0);
});

test('margin is measured on costed sales only and says how much was costed', () => {
  const m = marginFrom({ revenue: 1000, costedRevenue: 500, cost: 400 });
  assert.equal(m.marginPct, 20);
  assert.equal(m.coveragePct, 50);
  assert.equal(marginFrom({ revenue: 0, costedRevenue: 0, cost: 0 }).marginPct, null);
});

const calm = () => ({
  service: { lateCount: 0, late: [], onTimePct: 98, valueLate: 0 },
  receivables: { pastDuePct: 5, pastDue: 0, buckets: { d90plus: 0 }, topOverdue: [] },
  inventory: { slowMovingPct: 5 },
  approvals: { oldestHours: null, total: 0, creditRequests: 0, creditRequestAmount: 0 },
  safety: { activeStopWork: 0, activeQualityHolds: 0 },
  backlog: { openOrders: 50 },
  margin: { changePts: 0 },
  throughput: { byWorkCenter: [] },
});

test('a calm business has a low risk score and no actions', () => {
  const r = assessRisks(calm());
  assert.equal(r.score, 0);
  assert.equal(r.level, 'LOW');
  assert.deepEqual(r.actions, []);
});

test('risks add up, rank by weight and point to the screen where they are handled', () => {
  const t = calm();
  t.safety.activeStopWork = 1;
  t.service = { lateCount: 10, late: [{ orderNumber: 'SO-1' }], onTimePct: 70, valueLate: 5000 };
  t.approvals = { oldestHours: 100, total: 3, creditRequests: 2, creditRequestAmount: 900 };
  const r = assessRisks(t);
  assert.equal(r.score, 30 + 25 + 15 + 10);
  assert.equal(r.level, 'HIGH');
  assert.equal(r.risks[0].category, 'SAFETY');
  assert.equal(r.actions[0].link, '/safety');
  assert.ok(r.actions.some((a) => a.link === '/customer-quality/credits'));
  assert.ok(r.actions.length <= 4);
  assert.match(r.actions.find((a) => a.category === 'SERVICE').action, /SO-1/);
});

// ── Credit approval ──────────────────────────────────────────────────────────────────────────────

test('credit request tiers by amount', () => {
  assert.equal(tierFor(1000).tier, 1);
  assert.equal(tierFor(1000.01).tier, 2);
  assert.equal(tierFor(10000).tier, 2);
  assert.equal(tierFor(10000.01).tier, 3);
  assert.ok(CREDIT_REASONS.QUALITY_CLAIM);
});

test('who may approve a credit request', () => {
  assert.equal(approvalDenial({ amount: 500, requesterId: 'a' }, { id: 'b', role: 'AR_SPECIALIST' }), null);
  assert.ok(approvalDenial({ amount: 5000, requesterId: 'a' }, { id: 'b', role: 'AR_SPECIALIST' }));
  assert.equal(approvalDenial({ amount: 5000, requesterId: 'a' }, { id: 'b', role: 'BRANCH_MANAGER' }), null);
  assert.ok(approvalDenial({ amount: 50000, requesterId: 'a' }, { id: 'b', role: 'BRANCH_MANAGER' }));
  assert.equal(approvalDenial({ amount: 50000, requesterId: 'a' }, { id: 'b', role: 'CFO' }), null);
  assert.match(approvalDenial({ amount: 10, requesterId: 'a' }, { id: 'a', role: 'SUPER_ADMIN' }), /Someone else/);
  assert.ok(approvalDenial({ amount: 10 }, null));
});

test('deciding a credit request is a manager action; reading it follows invoice access', () => {
  assert.ok(apiRoleDenial({ role: 'CSR' }, '/api/returns/credit-requests/x/approve', 'POST'));
  assert.ok(apiRoleDenial({ role: 'CSR' }, '/api/returns/credit-requests/x/reject', 'POST'));
  assert.equal(apiRoleDenial({ role: 'BRANCH_MANAGER' }, '/api/returns/credit-requests/x/approve', 'POST'), null);
  assert.equal(apiRoleDenial({ role: 'CFO' }, '/api/returns/credit-requests', 'GET'), null);
  assert.ok(apiRoleDenial({ role: 'OPERATOR_SAW' }, '/api/returns/credit-requests', 'GET'));
});

test('recording an inspection follows the right to receive a return', () => {
  assert.ok(apiRoleDenial({ role: 'AR_SPECIALIST' }, '/api/returns/x/inspect', 'POST'));
  assert.equal(apiRoleDenial({ role: 'CSR' }, '/api/returns/x/inspect', 'POST'), null);
  assert.equal(apiRoleDenial({ role: 'SUPER_ADMIN' }, '/api/returns/x/inspect', 'POST'), null);
});

// ── Returns ─────────────────────────────────────────────────────────────────────────────────────

test('the stage of a return', () => {
  assert.equal(returnStage({ status: 'PENDING' }), 'AUTHORIZED');
  assert.equal(returnStage({ status: 'CANCELLED', credits: 1 }), 'CANCELLED');
  assert.equal(returnStage({ status: 'COMPLETE', heldLines: 1, credits: 1 }), 'INSPECTION');
  assert.equal(returnStage({ status: 'COMPLETE', creditNotIssued: true }), 'CREDIT_PENDING');
  assert.equal(returnStage({ status: 'COMPLETE', credits: 2 }), 'CREDITED');
  assert.equal(returnStage({ status: 'COMPLETE' }), 'CLOSED');
});

// ── Decisions ───────────────────────────────────────────────────────────────────────────────────

test('a decision needs a title and a known type, and cannot be dated in the future', () => {
  assert.throws(() => cleanDecision({ type: 'PRICING' }), (e) => e instanceof DecisionError && e.status === 400);
  assert.throws(() => cleanDecision({ title: 'x', type: 'NOPE' }), DecisionError);
  assert.throws(() => cleanDecision({ title: 'x', type: 'PRICING', decidedAt: new Date(Date.now() + 86_400_000).toISOString() }), /future/);
  const d = cleanDecision({ title: '  Raise prices ', type: 'pricing', conditions: ['a', '', ' b '], predictedOutcome: { margin: '$1,000', '': 'x' } });
  assert.equal(d.title, 'Raise prices');
  assert.equal(d.type, 'PRICING');
  assert.deepEqual(d.conditions, ['a', 'b']);
  assert.deepEqual(d.predictedOutcome, { margin: '$1,000' });
  assert.deepEqual(cleanDecision({ description: 'only this' }, { partial: true }), { description: 'only this' });
});

test('decision status moves forward only; executed, rejected and cancelled are final', () => {
  assert.deepEqual(Object.keys(NEXT_STATUS).sort(), [...DECISION_STATUSES].sort());
  assert.ok(NEXT_STATUS.PENDING.includes('APPROVED'));
  assert.ok(!NEXT_STATUS.APPROVED.includes('PENDING'));
  for (const s of ['EXECUTED', 'REJECTED', 'CANCELLED']) assert.deepEqual(NEXT_STATUS[s], []);
});
