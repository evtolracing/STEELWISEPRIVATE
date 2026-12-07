// SPC alerts and locked limits (2026-12-07, owner: "do a full fix on all of it so it works great").
// Each test here fails on the code before that change: there were no locked limits, no stored violations,
// no alert and no mark on data-pack readings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { controlChart, lockFrom, recentKeys, usableLock, violationsAt } from '../src/lib/spc.js';
import { ALERT_KINDS } from '../src/lib/alerts.js';
import { BRANCH_OWNED, scopedArgs } from '../src/lib/branchScope.js';
import { permissionFor } from '../src/lib/permissionCatalog.js';
import { alertOn, chartKey, isDemoRecord } from '../src/services/spcWatch.js';

const groups = (rows, from = 1) => rows.map((values, i) => ({ key: `g${i}`, at: new Date(Date.UTC(2026, 8, from + i)), label: `IR-${i}`, values: [].concat(values) }));
// Twenty steady single readings around 10, then a step up to 11.5 for eight readings.
const steady = [10, 10.2, 9.9, 10.1, 9.8, 10, 10.3, 9.7, 10.1, 10, 9.9, 10.2, 10, 9.8, 10.1, 10, 10.2, 9.9, 10, 10.1];
const shifted = [...steady, 11.5, 11.6, 11.4, 11.5, 11.7, 11.5, 11.6, 11.4];

test('locked limits judge every later point, whatever period is shown', () => {
  const base = controlChart(groups(steady), { baseline: 'all' });
  const { value } = lockFrom(base);
  const lock = usableLock({ ...value, type: value.chartType, primary: { center: value.centerLine, lcl: value.lcl, ucl: value.ucl }, secondary: { center: value.rangeCenter, lcl: value.rangeLcl, ucl: value.rangeUcl } });
  assert.ok(lock, 'a lock made from a chart is usable');
  // Only the last four points are shown (a short period): without a lock they are too few for limits at all.
  const shortWindow = groups(shifted).slice(-4);
  assert.equal(controlChart(shortWindow, { baseline: 'all' }).type, 'NONE');
  const judged = controlChart(shortWindow, { locked: lock });
  assert.equal(judged.type, 'I_MR');
  assert.equal(judged.locked, true);
  assert.equal(judged.primary.ucl, base.primary.ucl);
  assert.ok(judged.violations.some((v) => v.rule === 1), 'the shifted readings break rule 1 against the locked limits');
  assert.equal(judged.inControl, false);
});

test('a period that starts after a shift hides it unless the limits are locked', () => {
  // The process ran at 10, then moved to 11.5 and stayed there. Looking at the last 30 days only,
  // limits from the period's own first 25 inspections are worked out from the shifted readings.
  const after = steady.map((v) => Number((v + 1.5).toFixed(2))).concat(steady.slice(0, 10).map((v) => Number((v + 1.5).toFixed(2))));
  const window = groups(after, 40);
  const sliding = controlChart(window, { baseline: 25 });
  assert.equal(sliding.inControl, true, 'the sliding baseline takes the shift as normal');
  const { value } = lockFrom(controlChart(groups(steady), { baseline: 'all' }));
  const locked = controlChart(window, { locked: value });
  assert.equal(locked.inControl, false, 'locked limits still see the shift');
  assert.ok(locked.violations.filter((v) => v.rule === 1).length >= 20);
});

test('a baseline with flagged points is reported, so locking it needs a reason', () => {
  const chart = controlChart(groups(shifted), { baseline: 'all' });
  const lock = lockFrom(chart);
  assert.ok(lock.flagged > 0);
  assert.equal(lockFrom(controlChart(groups(steady), { baseline: 'all' })).flagged, 0);
  assert.match(lockFrom(controlChart(groups([1, 2]))).error, /At least 5 inspections/);
});

test('a malformed lock is ignored, not trusted', () => {
  assert.equal(usableLock(null), null);
  assert.equal(usableLock({ chartType: 'I_MR', n: 3, centerLine: 1, lcl: 0, ucl: 2, rangeCenter: 1, rangeLcl: 0, rangeUcl: 2 }), null, 'I-MR is for single readings');
  assert.equal(usableLock({ chartType: 'XBAR_R', n: 4, centerLine: 1, lcl: 2, ucl: 0, rangeCenter: 1, rangeLcl: 0, rangeUcl: 2 }), null, 'limits upside down');
  assert.equal(usableLock({ chartType: 'XBAR_R', n: 4, centerLine: 'x', lcl: 0, ucl: 2, rangeCenter: 1, rangeLcl: 0, rangeUcl: 2 }), null);
  const ok = usableLock({ chartType: 'XBAR_R', n: 4, centerLine: '1', lcl: '0.5', ucl: '1.5', rangeCenter: '0.4', rangeLcl: '0', rangeUcl: '0.9', baselineCount: 25 });
  assert.deepEqual(ok.primary, { center: 1, lcl: 0.5, ucl: 1.5 });
  // Subgroups of another size than the lock are left out and counted, not judged against the wrong limits.
  const chart = controlChart(groups([[1, 1.1, 0.9, 1], [1, 1, 1, 1], [1.2, 1.1]]), { locked: ok });
  assert.equal(chart.subgroupCount, 2);
  assert.equal(chart.skipped, 1);
});

test('violations are picked for the inspection just recorded, and for the latest 25', () => {
  const chart = controlChart(groups(shifted), { baseline: 20 });
  const last = chart.points[chart.points.length - 1].key;
  const mine = violationsAt(chart, [last]);
  assert.ok(mine.length > 0 && mine.every((v) => v.key === last));
  assert.equal(recentKeys(chart, 5).length, 5);
  assert.deepEqual(violationsAt(chart, []), []);
});

test('data-pack inspections are recognised by their ids', () => {
  assert.equal(isDemoRecord('pqdp-ir-saw-1-03-0'), true);
  assert.equal(isDemoRecord('7d1c2e44-0000-4000-8000-000000000000'), false);
  assert.equal(isDemoRecord(null), false);
  assert.equal(chartKey('c1', null), 'c1|');
});

/** A stand-in for the database calls alertOn makes. */
function fakeDb() {
  const events = [];
  return {
    events,
    inspectionCharacteristic: { findMany: async () => [{ id: 'c1', name: 'Cut length', unit: 'in', lsl: null, usl: null }] },
    workCenter: { findMany: async () => [{ id: 'w1', code: 'SAW-01', name: 'Saw 1', locationId: 'b1' }] },
    exceptionEvent: {
      findFirst: async ({ where }) => events.find((e) => !e.acknowledged && e.workCenterId === where.workCenterId && e.message.startsWith(where.message.startsWith)) || null,
      create: async ({ data }) => { events.push({ ...data, acknowledged: false }); return data; },
    },
  };
}
const violation = (over) => ({ characteristicId: 'c1', workCenterId: 'w1', inspectionRecordId: 'r1', chart: 'I', rule: 1, demo: false, ...over });

test('a new violation raises one alert per chart and one entry on the shop-floor feed', async () => {
  const db = fakeDb(); const raised = [];
  const raise = async (kind, details, opts) => { raised.push({ kind, details, key: opts.key }); return { stored: true }; };
  const out = await alertOn([violation(), violation({ rule: 2 }), violation({ inspectionRecordId: 'r2', rule: 4 })], { db, raise });
  assert.equal(out.length, 1);
  assert.equal(raised.length, 1);
  assert.equal(raised[0].kind, 'SPC_OUT_OF_CONTROL');
  assert.deepEqual(raised[0].details.rules, [1, 2, 4]);
  assert.equal(raised[0].details.inspections, 2);
  assert.equal(db.events.length, 1);
  assert.equal(db.events[0].severity, 'CRITICAL', 'rule 1 is a point beyond the limit');
  assert.match(db.events[0].message, /^Cut length on SAW-01 is out of control/);
  // A second batch while the first entry is unacknowledged does not add another feed entry.
  await alertOn([violation({ inspectionRecordId: 'r3', rule: 3 })], { db, raise });
  assert.equal(db.events.length, 1);
  assert.ok(ALERT_KINDS.SPC_OUT_OF_CONTROL, 'the alert kind is known to the alert channel');
});

test('data-pack readings and charts of every machine together never page anyone', async () => {
  const db = fakeDb(); const raised = [];
  const raise = async (kind) => { raised.push(kind); return { stored: true }; };
  assert.deepEqual(await alertOn([violation({ demo: true }), violation({ workCenterId: null })], { db, raise }), []);
  assert.equal(raised.length, 0);
  assert.equal(db.events.length, 0);
});

test('an alert that cannot be written does not break the inspection that raised it', async () => {
  const db = { ...fakeDb(), workCenter: { findMany: async () => { throw new Error('database gone'); } } };
  const quiet = console.error; console.error = () => {};
  try { assert.deepEqual(await alertOn([violation()], { db, raise: async () => ({}) }), []); } finally { console.error = quiet; }
});

test('SPC violations are seen by the branch of their inspection; the new routes need the quality rights', () => {
  assert.ok(BRANCH_OWNED.SpcViolation);
  const read = scopedArgs('SpcViolation', 'findMany', { where: { status: 'OPEN' } }, { branches: ['b1'], home: 'b1', bypass: 0 });
  assert.deepEqual(read.where.AND, [{ record: { OR: [{ locationId: { in: ['b1'] } }, { locationId: null }] } }]);
  assert.equal(permissionFor('/api/production-quality/spc/limits', 'POST'), 'quality:create');
  assert.equal(permissionFor('/api/production-quality/spc/limits/abc', 'DELETE'), 'quality:delete');
  assert.equal(permissionFor('/api/production-quality/spc/alerts/acknowledge', 'POST'), 'quality:create');
  assert.equal(permissionFor('/api/production-quality/spc/violations/abc/maintenance-order', 'POST'), 'quality:create');
  assert.equal(permissionFor('/api/production-quality/spc/alerts', 'GET'), null);
});
