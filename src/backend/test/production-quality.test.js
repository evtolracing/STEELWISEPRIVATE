import test from 'node:test';
import assert from 'node:assert/strict';
import { CONSTANTS, RULES, capability, capabilityGrade, controlChart, stdev, usualSize, westernElectric } from '../src/lib/spc.js';
import {
  cleanCharacteristic, cleanCosts, cleanPlan, costTotal, firstPassYield, holdEffect, judgeReading, ncrEditable, ncrMove, releaseScope, sampleProblem,
} from '../src/lib/qualityRules.js';
import { apiRoleDenial } from '../src/lib/roleAccess.js';
import { permissionFor } from '../src/lib/permissionCatalog.js';
import { BRANCH_OWNED, scopedArgs } from '../src/lib/branchScope.js';

const close = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);
const groups = (rows) => rows.map((values, i) => ({ key: `g${i}`, at: new Date(2026, 8, 1 + i), label: `IR-${i}`, values }));

// ── SPC ──────────────────────────────────────────────────────────────────────────────────────────
test('X-bar and R limits follow the textbook constants', () => {
  // Five subgroups of five: the classic worked example layout.
  const data = groups([[10, 12, 11, 13, 9], [11, 10, 12, 11, 11], [9, 10, 11, 10, 10], [12, 11, 13, 12, 12], [10, 11, 10, 9, 10]]);
  const chart = controlChart(data, { baseline: 'all' });
  assert.equal(chart.type, 'XBAR_R');
  assert.equal(chart.n, 5);
  const xBarBar = (11 + 11 + 10 + 12 + 10) / 5; const rBar = (4 + 2 + 2 + 2 + 2) / 5;
  close(chart.primary.center, xBarBar);
  close(chart.primary.ucl, xBarBar + CONSTANTS[5].A2 * rBar);
  close(chart.primary.lcl, xBarBar - CONSTANTS[5].A2 * rBar);
  close(chart.secondary.center, rBar);
  close(chart.secondary.ucl, CONSTANTS[5].D4 * rBar);
  assert.equal(chart.secondary.lcl, 0);
  assert.equal(chart.points.length, 5);
  assert.deepEqual(chart.points[0].readings, [10, 12, 11, 13, 9]);
});

test('single readings get an I and MR chart', () => {
  const chart = controlChart(groups([[10], [12], [11], [13], [10], [11]]), { baseline: 'all' });
  assert.equal(chart.type, 'I_MR');
  const mrBar = (2 + 1 + 2 + 3 + 1) / 5; const mean = 67 / 6;
  close(chart.primary.center, mean);
  close(chart.primary.ucl, mean + 2.66 * mrBar);
  close(chart.secondary.ucl, 3.267 * mrBar);
  assert.equal(chart.points[0].range, null);
  close(chart.points[1].range, 2);
});

test('too few inspections give no limits and say why', () => {
  const chart = controlChart(groups([[1, 2], [2, 3], [1, 3]]));
  assert.equal(chart.type, 'NONE');
  assert.equal(chart.inControl, null);
  assert.match(chart.reason, /At least 5 inspections/);
  assert.equal(controlChart([]).type, 'NONE');
});

test('subgroups of an odd size are left out and counted', () => {
  const rows = [[1, 2, 3], [2, 3, 4], [1, 2, 3], [2, 2, 2], [3, 2, 1], [1, 2]];
  assert.equal(usualSize(groups(rows)), 3);
  const chart = controlChart(groups(rows), { baseline: 'all' });
  assert.equal(chart.subgroupCount, 5);
  assert.equal(chart.skipped, 1);
});

test('Western Electric rule 1: a point beyond 3 sigma', () => {
  const flags = westernElectric([0, 0.5, -0.5, 3.5, 0], 0, 1);
  assert.deepEqual(flags[3], [1]);
  assert.deepEqual(flags[0], []);
});

test('Western Electric rule 2: two of three beyond 2 sigma on the same side', () => {
  const flags = westernElectric([0, 2.5, 0.2, 2.4, 0], 0, 1);
  assert.ok(flags[3].includes(2));
  // Opposite sides do not count together.
  assert.ok(!westernElectric([0, 2.5, -2.5, 0], 0, 1).flat().includes(2));
});

test('Western Electric rule 3: four of five beyond 1 sigma on the same side', () => {
  const flags = westernElectric([1.2, 1.5, 0.2, 1.3, 1.4], 0, 1);
  assert.ok(flags[4].includes(3));
  assert.ok(!westernElectric([1.2, -1.5, 0.2, 1.3, 1.4], 0, 1).flat().includes(3));
});

test('Western Electric rule 4: eight in a row on one side of the center', () => {
  const flags = westernElectric([0.1, 0.2, 0.1, 0.3, 0.2, 0.1, 0.2, 0.1, 0.2], 0, 1);
  assert.deepEqual(flags[6], []);
  assert.ok(flags[7].includes(4));
  assert.ok(flags[8].includes(4));
  // A point on the other side breaks the run.
  assert.ok(!westernElectric([0.1, 0.2, 0.1, -0.3, 0.2, 0.1, 0.2, 0.1], 0, 1).flat().includes(4));
  assert.equal(Object.keys(RULES).length, 4);
});

test('limits come from the baseline, so a later shift is flagged and does not widen them', () => {
  const steady = Array.from({ length: 25 }, (_, i) => [10 + ((i * 7) % 5 - 2) * 0.01, 10 - ((i * 3) % 5 - 2) * 0.01, 10 + ((i * 11) % 5 - 2) * 0.01]);
  const shifted = Array.from({ length: 10 }, (_, i) => [10.2 + ((i * 7) % 5 - 2) * 0.01, 10.2, 10.2 - ((i * 3) % 5 - 2) * 0.01]);
  const chart = controlChart(groups([...steady, ...shifted]), { baseline: 25 });
  assert.equal(chart.baselineCount, 25);
  assert.equal(chart.inControl, false);
  assert.ok(chart.violations.every((v) => v.index >= 25), 'the steady baseline has no violations');
  assert.ok(chart.violations.some((v) => v.rule === 1 && v.index === 25), 'the first shifted point is beyond the limit');
  assert.ok(chart.points[24].inBaseline && !chart.points[25].inBaseline);
  // Judged against limits made from every point, the same shift hides: that is what the baseline is for.
  const naive = controlChart(groups([...steady, ...shifted]), { baseline: 'all' });
  assert.ok(naive.primary.ucl > chart.primary.ucl);
});

test('"in control" speaks of the latest 25 inspections: a shift that was corrected stays in the history only', () => {
  const noise = (i, j) => Math.sin(i * 12.9898 + j * 78.233) * 0.01;
  const at = (center) => (_, i) => [center + noise(i, 1), center + noise(i, 2), center + noise(i, 3)];
  const rows = [...Array.from({ length: 25 }, at(10)), ...Array.from({ length: 6 }, at(10.3)), ...Array.from({ length: 30 }, (x, i) => at(10)(x, i + 3))];
  const chart = controlChart(groups(rows), { baseline: 25 });
  assert.ok(chart.violations.some((v) => v.index >= 25 && v.index <= 30), 'the old shift is in the history');
  assert.equal(chart.recentViolations, chart.violations.filter((v) => v.index >= rows.length - 25).length);
  assert.equal(chart.inControl, chart.recentViolations === 0);
  // The same shift at the end of the run is today's trouble.
  const now = controlChart(groups([...Array.from({ length: 40 }, at(10)), ...Array.from({ length: 6 }, at(10.3))]), { baseline: 25 });
  assert.equal(now.inControl, false);
  assert.ok(now.recentViolations > 0);
});

test('a steady process is in control', () => {
  const steady = Array.from({ length: 30 }, (_, i) => [5 + Math.sin(i * 12.9898) * 0.02, 5 + Math.sin(i * 78.233) * 0.02, 5 + Math.sin(i * 37.719) * 0.02, 5 + Math.sin(i * 4.581) * 0.02]);
  const chart = controlChart(groups(steady), { baseline: 25 });
  assert.equal(chart.violations.filter((v) => v.rule === 1).length, 0);
});

test('capability: Cp, Cpk, Pp and Ppk', () => {
  const values = [9.8, 10.0, 10.2, 9.9, 10.1, 10.0, 9.9, 10.1];
  const sigmaOverall = stdev(values);
  const c = capability({ values, lsl: 9.4, usl: 10.6, sigmaWithin: 0.1 });
  close(c.cp, 1.2 / 0.6);
  close(c.cpk, 0.6 / 0.3);
  close(c.pp, 1.2 / (6 * sigmaOverall), 2e-3);
  assert.equal(c.outOfSpec, 0);
  // Off centre: Cpk falls below Cp.
  const off = capability({ values: values.map((v) => v + 0.3), lsl: 9.4, usl: 10.6, sigmaWithin: 0.1 });
  close(off.cp, 2);
  close(off.cpk, 1);
});

test('capability with one limit only (burr height) has Cpk and no Cp', () => {
  const c = capability({ values: [0.002, 0.003, 0.004, 0.003, 0.012], lsl: null, usl: 0.01, sigmaWithin: 0.001 });
  assert.equal(c.cp, null);
  assert.equal(c.pp, null);
  assert.ok(c.cpk !== null && c.ppk !== null);
  assert.equal(c.outOfSpec, 1);
  assert.equal(c.outOfSpecPct, 20);
  assert.equal(capability({ values: [1, 2], lsl: null, usl: null, sigmaWithin: 1 }).cpk, null);
  assert.equal(capability({ values: [], lsl: 0, usl: 1, sigmaWithin: 1 }).mean, null);
});

test('capability grades', () => {
  assert.equal(capabilityGrade(1.5), 'CAPABLE');
  assert.equal(capabilityGrade(1.33), 'CAPABLE');
  assert.equal(capabilityGrade(1.1), 'MARGINAL');
  assert.equal(capabilityGrade(0.8), 'NOT_CAPABLE');
  assert.equal(capabilityGrade(null), 'NOT_RATED');
});

// ── Plans and readings ───────────────────────────────────────────────────────────────────────────
const length = { name: 'Cut length', unit: 'in', basis: 'DEVIATION', lsl: -0.03, usl: 0.03, sampleSize: 3, frequency: 'EVERY_N', frequencyN: 25 };
const burr = { name: 'Burr height', unit: 'in', basis: 'VALUE', nominal: 0, usl: 0.01, sampleSize: 1, frequency: 'FIRST_PIECE' };

test('a characteristic is checked before it is saved', () => {
  assert.equal(cleanCharacteristic(length).value.nominal, 0, 'a deviation is charted around zero');
  assert.equal(cleanCharacteristic(burr).value.lsl, null);
  assert.match(cleanCharacteristic({ ...burr, name: ' ' }).error, /name/);
  assert.match(cleanCharacteristic({ ...burr, usl: undefined }).error, /at least one limit/);
  assert.match(cleanCharacteristic({ ...length, lsl: 0.05 }).error, /below the upper limit/);
  assert.match(cleanCharacteristic({ ...burr, nominal: 0.02 }).error, /outside its own limits/);
  assert.match(cleanCharacteristic({ ...burr, sampleSize: 11 }).error, /1 to 10/);
  assert.match(cleanCharacteristic({ ...burr, sampleSize: 2.5 }).error, /1 to 10/);
  assert.match(cleanCharacteristic({ ...length, frequencyN: 1 }).error, /every how many/);
  assert.match(cleanCharacteristic({ ...burr, frequency: 'SOMETIMES' }).error, /frequency/);
  assert.match(cleanCharacteristic({ ...burr, usl: 'wide' }).error, /numbers/);
  assert.match(cleanCharacteristic({ ...burr, basis: 'GUESS' }).error, /basis/);
});

test('a plan needs a name, a kind of work and characteristics with different names', () => {
  const ok = cleanPlan({ name: 'Saw cut', operationType: 'saw', characteristics: [length, burr] });
  assert.equal(ok.value.operationType, 'SAW');
  assert.equal(ok.value.characteristics.length, 2);
  assert.match(cleanPlan({ operationType: 'SAW', characteristics: [burr] }).error, /name/);
  assert.match(cleanPlan({ name: 'x', characteristics: [burr] }).error, /kind of work/);
  assert.match(cleanPlan({ name: 'x', operationType: 'SAW', characteristics: [] }).error, /at least one/);
  assert.match(cleanPlan({ name: 'x', operationType: 'SAW', characteristics: [burr, { ...burr, name: 'burr HEIGHT' }] }).error, /twice/);
  assert.match(cleanPlan({ name: 'x', operationType: 'SAW', characteristics: [burr, { ...burr, name: '' }] }).error, /Characteristic 2/);
});

test('a reading is judged against the limits; a deviation is judged against the tolerance around the target', () => {
  assert.deepEqual(judgeReading(burr, 0.008), { value: 0.008, inSpec: true });
  assert.deepEqual(judgeReading(burr, 0.01), { value: 0.01, inSpec: true }, 'on the limit is inside');
  assert.equal(judgeReading(burr, 0.011).inSpec, false);
  assert.deepEqual(judgeReading(length, 48.02, 48), { value: 0.02, inSpec: true });
  assert.deepEqual(judgeReading(length, 47.96, 48), { value: -0.04, inSpec: false });
  assert.match(judgeReading(length, 48.02).error, /target/);
  assert.match(judgeReading(burr, 'thick').error, /not a number/);
  assert.match(judgeReading(burr, '').error, /not a number/);
});

test('an inspection gives the number of readings the plan asks for, or none', () => {
  assert.equal(sampleProblem(length, 3), null);
  assert.equal(sampleProblem(length, 0), null, 'a characteristic may be skipped this time');
  assert.match(sampleProblem(length, 2), /asks for 3 readings \(2 given\)/);
  assert.match(sampleProblem(burr, 2), /asks for 1 reading \(2 given\)/);
});

// ── NCR ──────────────────────────────────────────────────────────────────────────────────────────
test('an NCR moves open -> MRB -> dispositioned -> closed and nowhere else', () => {
  assert.deepEqual(ncrMove('OPEN', 'propose'), { to: 'MRB_REVIEW' });
  assert.deepEqual(ncrMove('MRB_REVIEW', 'approve'), { to: 'DISPOSITIONED' });
  assert.deepEqual(ncrMove('MRB_REVIEW', 'sendBack'), { to: 'OPEN' });
  assert.deepEqual(ncrMove('DISPOSITIONED', 'close'), { to: 'CLOSED' });
  assert.deepEqual(ncrMove('OPEN', 'cancel'), { to: 'CANCELLED' });
  assert.match(ncrMove('OPEN', 'approve').error, /cannot be signed off/);
  assert.match(ncrMove('OPEN', 'close').error, /cannot be closed/);
  assert.match(ncrMove('MRB_REVIEW', 'cancel').error, /cannot be cancelled/);
  assert.match(ncrMove('DISPOSITIONED', 'propose').error, /cannot be given a disposition/);
  assert.match(ncrMove('CLOSED', 'close').error, /is closed/);
  assert.match(ncrMove('CANCELLED', 'propose').error, /is cancelled/);
  assert.ok(ncrMove('OPEN', 'vanish').error);
  assert.equal(ncrEditable('DISPOSITIONED'), true);
  assert.equal(ncrEditable('CLOSED'), false);
  assert.equal(ncrEditable('CANCELLED'), false);
});

test('what a signed disposition does to the held material', () => {
  assert.equal(holdEffect('approve', 'USE_AS_IS'), 'RELEASE');
  assert.equal(holdEffect('approve', 'SELL_SECONDARY'), 'RELEASE');
  assert.equal(holdEffect('approve', 'REWORK'), 'KEEP', 'reworked material stays held until the rework is checked');
  assert.equal(holdEffect('approve', 'SCRAP'), 'KEEP');
  assert.equal(holdEffect('approve', 'RETURN'), 'KEEP');
  assert.equal(holdEffect('close', 'REWORK'), 'RELEASE');
  assert.equal(holdEffect('close', 'SCRAP'), 'NONE', 'scrap never comes back for sale');
  assert.equal(holdEffect('close', 'RETURN'), 'NONE');
  assert.equal(holdEffect('cancel', null), 'RELEASE');
  assert.equal(holdEffect('propose', 'USE_AS_IS'), 'NONE', 'a proposal alone releases nothing');
});

test('releasing an NCR never frees material that something else still holds', () => {
  assert.equal(releaseScope([{ id: 'h1', ncrId: 'n1' }], 'n1'), 'ITEM');
  assert.equal(releaseScope([{ id: 'h1', ncrId: 'n1' }, { id: 'h2', ncrId: null }], 'n1'), 'ROW');
  assert.equal(releaseScope([{ id: 'h1', ncrId: 'n1' }, { id: 'h2', ncrId: 'n2' }], 'n1'), 'ROW');
  assert.equal(releaseScope([{ id: 'h2', ncrId: 'n2' }], 'n1'), 'NONE');
  assert.equal(releaseScope([], 'n1'), 'NONE');
});

test('cost of poor quality adds its parts and refuses bad amounts', () => {
  assert.equal(costTotal({ costScrap: '120.50', costRework: 80, costSorting: null, costOther: 10 }), 210.5);
  assert.deepEqual(cleanCosts({ costScrap: '12.345', costRework: '' }).value, { costScrap: 12.35, costRework: 0 });
  assert.deepEqual(cleanCosts({}).value, {});
  assert.ok(cleanCosts({ costScrap: -1 }).error);
  assert.ok(cleanCosts({ costOther: 'lots' }).error);
});

test('first pass yield', () => {
  assert.equal(firstPassYield(47, 50), 94);
  assert.equal(firstPassYield(2, 3), 66.7);
  assert.equal(firstPassYield(0, 0), null);
});

// ── Access ───────────────────────────────────────────────────────────────────────────────────────
test('quality staff and the production manager change production quality records; everyone else reads', () => {
  for (const role of ['QC_MANAGER', 'QC_INSPECTOR', 'PRODUCTION_MANAGER', 'ADMIN', 'COO']) {
    assert.equal(apiRoleDenial({ role }, '/api/production-quality/ncrs', 'POST'), null, role);
  }
  for (const role of ['OPERATOR_SAW', 'CSR', 'BUYER', 'SHIPPING_COORDINATOR', 'AUDITOR', 'DATA_ANALYST']) {
    assert.ok(apiRoleDenial({ role }, '/api/production-quality/ncrs', 'POST'), `${role} must not raise an NCR`);
    assert.equal(apiRoleDenial({ role }, '/api/production-quality/dashboard', 'GET'), null, `${role} may read`);
  }
  assert.ok(apiRoleDenial({ role: 'CUSTOMER_BUYER', customerId: 'c1' }, '/api/production-quality/dashboard', 'GET'));
  assert.equal(permissionFor('/api/production-quality/records', 'POST'), 'quality:create');
  assert.equal(permissionFor('/api/production-quality/ncrs/n1', 'PATCH'), 'quality:edit');
  assert.equal(permissionFor('/api/production-quality/plans/p1', 'DELETE'), 'quality:delete');
  assert.equal(permissionFor('/api/production-quality/spc/series', 'GET'), null);
});

test('inspections and NCRs stay inside the branch; ones with no branch are seen by all', () => {
  const scope = { branches: ['b1'], home: 'b1', bypass: 0 };
  for (const model of ['InspectionRecord', 'Nonconformance', 'InspectionMeasurement']) assert.ok(BRANCH_OWNED[model], model);
  const read = scopedArgs('Nonconformance', 'findMany', { where: { status: 'OPEN' } }, scope);
  assert.deepEqual(read.where.AND, [{ OR: [{ locationId: { in: ['b1'] } }, { locationId: null }] }]);
  assert.throws(() => scopedArgs('Nonconformance', 'create', { data: { locationId: 'b2' } }, scope), /another location/);
  assert.throws(() => scopedArgs('InspectionRecord', 'create', { data: { locationId: 'b2' } }, scope), /another location/);
  const readings = scopedArgs('InspectionMeasurement', 'findMany', {}, scope);
  assert.deepEqual(readings.where.AND, [{ record: { OR: [{ locationId: { in: ['b1'] } }, { locationId: null }] } }]);
  assert.deepEqual(scopedArgs('Nonconformance', 'findMany', { where: {} }, { branches: null, home: null, bypass: 0 }), { where: {} });
});
