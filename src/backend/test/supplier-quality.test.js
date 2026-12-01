// Supplier quality and customer quality: the rules, with no database.
//   lib/supplierQualityRules.js   approval, sampling, the inspection plan and its result, nonconformances, the scorecard
//   lib/eightDRules.js            the eight steps of a SCAR and of a CAR
//   lib/customerQualityRules.js   a claim's path, returns from a claim, CARs
// and the things that hold the two modules to the rest of the system: permissions, and the scorecard
// statement the data pack runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  approvalDenial, certificateState, sampleSize, inspectionPlan, judge, applyMeasured, inspectionResult, defectTypeOf, severityOf, describeFailures,
  dispositionDenial, closeSncDenial, releasesHold, releasedOnClose, scoreOf, gradeOf, monthStart, defaultThicknessTolerance, SCORE_WEIGHTS,
} from '../src/lib/supplierQualityRules.js';
import { EIGHT_D, newSteps, addDays, describeSteps, stepsDone, currentStep, completeDenial, reopenDenial, effectivenessDenial, stepsReopenedByFailedCheck, closeDenial } from '../src/lib/eightDRules.js';
import { claimMoveDenial, nextClaimStatuses, returnDenial, editableClaimFields, carStatusFor, carCloseDenial, scarFromCarDenial } from '../src/lib/customerQualityRules.js';
import { SCORECARD_SQL, scorecardSqlFor } from '../src/lib/supplierScorecard.js';
import { permissionFor, PERMISSION_SET, ADDED_IN, CATALOG_VERSION } from '../src/lib/permissionCatalog.js';
import { apiDenial } from '../src/lib/permissions.js';
import { staffWriteDenial } from '../src/lib/roleAccess.js';
import { BUILTIN_DEFAULTS } from '../src/lib/builtinRoleDefaults.js';

const here = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const A36 = { chemistryMin: { Mn: 0.6 }, chemistryMax: { C: 0.26, P: 0.04, S: 0.05, Mn: 1.2 }, tensileMin: 58000, tensileMax: 80000, yieldMin: 36000, elongationMin: 20 };
const HEAT = { chemistry: { C: 0.18, Mn: 0.85, P: 0.02, S: 0.03 }, mechanicalProps: { 'Tensile (psi)': 66000, 'Yield (psi)': 41000, 'Elongation (%)': 24 } };
const ITEM = { thicknessIn: 0.25, widthIn: 48, lengthIn: 96 };

// ── Supplier approval ───────────────────────────────────────────────────────────────────────────
test('a supplier is approved, approved with conditions or disqualified, and the last two say why', () => {
  assert.equal(approvalDenial('PENDING', 'APPROVED', null), null);
  assert.match(approvalDenial('PENDING', 'CONDITIONAL', ''), /depends on/);
  assert.equal(approvalDenial('PENDING', 'CONDITIONAL', 'First three lots inspected in full'), null);
  assert.match(approvalDenial('APPROVED', 'DISQUALIFIED', 'bad'), /why/);
  assert.equal(approvalDenial('APPROVED', 'DISQUALIFIED', 'Three chemistry failures in a quarter'), null);
  assert.match(approvalDenial('APPROVED', 'APPROVED', null), /already/);
  assert.match(approvalDenial('APPROVED', 'PENDING', 'undo'), /cannot be put back/);
  assert.match(approvalDenial('PENDING', 'PREFERRED', null), /Choose/);
});

test('a certificate is valid, expiring within 60 days, or expired', () => {
  const today = new Date('2026-12-01T12:00:00Z');
  assert.equal(certificateState('2027-06-30', today), 'VALID');
  assert.equal(certificateState('2027-01-15', today), 'EXPIRING');
  assert.equal(certificateState('2026-11-30', today), 'EXPIRED');
  assert.equal(certificateState(null, today), 'NO_DATE');
});

// ── Sampling ────────────────────────────────────────────────────────────────────────────────────
test('the sample size follows the plan and never exceeds the lot', () => {
  assert.equal(sampleSize('FULL', 40), 40);
  assert.equal(sampleSize('FIRST_ARTICLE', 40), 1);
  assert.equal(sampleSize('SKIP_LOT', 40), 0);
  assert.equal(sampleSize('AQL_1_0', 1), 1);
  assert.equal(sampleSize('AQL_1_0', 8), 8); // a lot smaller than the smallest sample is inspected in full
  assert.equal(sampleSize('AQL_1_0', 50), 13);
  assert.equal(sampleSize('AQL_1_0', 150), 20);
  assert.equal(sampleSize('AQL_1_0', 1000), 80);
  assert.equal(sampleSize('AQL_2_5', 20), 5);
  assert.equal(sampleSize('AQL_2_5', 500), 50);
  assert.equal(sampleSize('NOT_A_PLAN', 10), null);
  for (const lot of [1, 5, 13, 90, 91, 3200, 50000]) for (const plan of ['AQL_1_0', 'AQL_2_5', 'FULL']) assert.ok(sampleSize(plan, lot) <= lot && sampleSize(plan, lot) >= 1, `${plan} ${lot}`);
});

// ── The inspection plan ─────────────────────────────────────────────────────────────────────────
test('the plan measures the sizes, the grade chemistry and strength, and three look-overs', () => {
  const plan = inspectionPlan({ item: ITEM, grade: A36, heat: HEAT });
  const by = Object.fromEntries(plan.map((m) => [m.key, m]));
  assert.deepEqual(plan.filter((m) => m.kind === 'DIMENSION').map((m) => m.key), ['thicknessIn', 'widthIn', 'lengthIn']);
  assert.deepEqual([by.thicknessIn.min, by.thicknessIn.max], [0.2375, 0.2625]); // 5% of a quarter inch
  assert.deepEqual([by.widthIn.min, by.widthIn.max], [47.875, 48.125]);
  assert.deepEqual(plan.filter((m) => m.kind === 'CHEMISTRY').map((m) => m.label), ['C', 'Mn', 'P', 'S']);
  assert.deepEqual([by['chem:Mn'].min, by['chem:Mn'].max, by['chem:Mn'].measured, by['chem:Mn'].source, by['chem:Mn'].result], [0.6, 1.2, 0.85, 'MTR', 'PASS']);
  assert.deepEqual(plan.filter((m) => m.kind === 'MECHANICAL').map((m) => m.key), ['mech:tensile', 'mech:yield', 'mech:elongation']); // no hardness limit on this grade
  assert.equal(by['mech:yield'].result, 'PASS');
  assert.equal(plan.filter((m) => m.kind === 'VISUAL').length, 3);
  assert.equal(by.thicknessIn.result, null);
});

test('thin material keeps a tolerance it can be measured to, and the purchase order line wins over the default', () => {
  assert.equal(defaultThicknessTolerance(0.06), 0.005);
  assert.equal(defaultThicknessTolerance(1), 0.05);
  const plan = inspectionPlan({ item: ITEM, line: { thicknessIn: 0.25, thkTolerancePlus: 0.03, thkToleranceMinus: 0.01, widthIn: 48, widTolerancePlus: 0.25, widToleranceMinus: 0 } });
  const by = Object.fromEntries(plan.map((m) => [m.key, m]));
  assert.deepEqual([by.thicknessIn.min, by.thicknessIn.max], [0.24, 0.28]);
  assert.deepEqual([by.widthIn.min, by.widthIn.max], [48, 48.25]); // minus nothing means minus nothing
  assert.deepEqual([by.lengthIn.min, by.lengthIn.max], [95.75, 96.25]); // the line gives no length: the item's, default tolerance
});

test('a bar with no width and a grade with no limits still gets a plan', () => {
  const plan = inspectionPlan({ item: { thicknessIn: 2, widthIn: null, lengthIn: 240 } });
  assert.deepEqual(plan.map((m) => m.key), ['thicknessIn', 'lengthIn', 'visual:surface', 'visual:edges', 'visual:identity']);
});

test('a value is judged against its limits; nothing entered is not a pass', () => {
  assert.equal(judge({ kind: 'DIMENSION', min: 0.24, max: 0.26, measured: 0.25 }).result, 'PASS');
  assert.equal(judge({ kind: 'DIMENSION', min: 0.24, max: 0.26, measured: 0.24 }).result, 'PASS'); // on the limit is inside
  assert.equal(judge({ kind: 'DIMENSION', min: 0.24, max: 0.26, measured: 0.2399 }).result, 'FAIL');
  assert.equal(judge({ kind: 'CHEMISTRY', min: null, max: 0.04, measured: 0.041 }).result, 'FAIL');
  assert.equal(judge({ kind: 'MECHANICAL', min: 36000, max: null, measured: '41000' }).result, 'PASS');
  assert.equal(judge({ kind: 'DIMENSION', min: 0.24, max: 0.26, measured: '' }).result, null);
  assert.equal(judge({ kind: 'DIMENSION', min: 0.24, max: 0.26, measured: 'abc' }).result, null);
  assert.equal(judge({ kind: 'VISUAL', measured: 'pass' }).result, 'PASS');
  assert.equal(judge({ kind: 'VISUAL', measured: 'FAIL' }).result, 'FAIL');
  assert.equal(judge({ kind: 'VISUAL', measured: 'ok' }).result, null);
});

test('only measured values are taken from a form: limits on file cannot be widened by the sender', () => {
  const plan = inspectionPlan({ item: ITEM, grade: A36, heat: HEAT });
  const after = applyMeasured(plan, { thicknessIn: 0.2, 'chem:C': 0.3, 'visual:surface': 'PASS', min: 0, madeUp: 1 });
  const by = Object.fromEntries(after.map((m) => [m.key, m]));
  assert.equal(after.length, plan.length);
  assert.deepEqual([by.thicknessIn.min, by.thicknessIn.measured, by.thicknessIn.result], [0.2375, 0.2, 'FAIL']);
  assert.deepEqual([by['chem:C'].measured, by['chem:C'].result, by['chem:C'].source], [0.3, 'FAIL', 'MEASURED']); // tested here: no longer the certificate's value
  assert.equal(by['chem:Mn'].source, 'MTR');
  assert.equal(by['visual:surface'].result, 'PASS');
});

// ── The result of an inspection ─────────────────────────────────────────────────────────────────
const filled = (over = {}) => applyMeasured(inspectionPlan({ item: ITEM, grade: A36, heat: HEAT }), { thicknessIn: 0.251, widthIn: 48.02, lengthIn: 96.1, 'visual:surface': 'PASS', 'visual:edges': 'PASS', 'visual:identity': 'PASS', ...over });

test('an inspection is not finished until every size and look-over is entered and the certificate is compared', () => {
  const blank = inspectionResult({ measurements: inspectionPlan({ item: ITEM, grade: A36, heat: HEAT }), samplingPlan: 'AQL_1_0' });
  assert.equal(blank.ready, false);
  assert.deepEqual(blank.missing, ['Thickness', 'Width', 'Length', 'Surface: no pits, laminations, heavy scale or rust', 'Edges and flatness: no damage, camber or wave beyond the order', 'Tag, heat number and size match the paperwork', 'Mill certificate check']);
  const noMtr = inspectionResult({ measurements: filled(), samplingPlan: 'AQL_1_0', mtrChecked: false });
  assert.deepEqual(noMtr.missing, ['Mill certificate check']);
  const done = inspectionResult({ measurements: filled(), samplingPlan: 'AQL_1_0', mtrChecked: true, mtrMatches: true });
  assert.deepEqual([done.ready, done.result, done.failures.length], [true, 'PASSED', 0]);
  // Material with no heat (shelf goods) has no certificate to compare.
  assert.equal(inspectionResult({ measurements: filled(), samplingPlan: 'FULL', hasHeat: false }).ready, true);
});

test('chemistry the certificate does not report may stay empty: it is not tested here by default', () => {
  const plan = applyMeasured(inspectionPlan({ item: ITEM, grade: A36, heat: { chemistry: {}, mechanicalProps: {} } }), { thicknessIn: 0.25, widthIn: 48, lengthIn: 96, 'visual:surface': 'PASS', 'visual:edges': 'PASS', 'visual:identity': 'PASS' });
  const out = inspectionResult({ measurements: plan, samplingPlan: 'AQL_1_0', mtrChecked: true, mtrMatches: true });
  assert.deepEqual([out.ready, out.result], [true, 'PASSED']);
});

test('anything outside its limits fails the lot, and so does a certificate that does not match', () => {
  const thin = inspectionResult({ measurements: filled({ thicknessIn: 0.23 }), samplingPlan: 'AQL_1_0', mtrChecked: true, mtrMatches: true });
  assert.deepEqual([thin.result, thin.failures.map((f) => f.key)], ['FAILED', ['thicknessIn']]);
  const soft = inspectionResult({ measurements: filled({ 'mech:yield': 34500 }), samplingPlan: 'AQL_1_0', mtrChecked: true, mtrMatches: true });
  assert.deepEqual([soft.result, soft.failures[0].kind], ['FAILED', 'MECHANICAL']);
  const wrongPaper = inspectionResult({ measurements: filled(), samplingPlan: 'AQL_1_0', mtrChecked: true, mtrMatches: false });
  assert.deepEqual([wrongPaper.result, wrongPaper.failures[0].kind], ['FAILED', 'DOCUMENTATION']);
  const rusty = inspectionResult({ measurements: filled({ 'visual:surface': 'FAIL' }), samplingPlan: 'AQL_1_0', mtrChecked: true, mtrMatches: true });
  assert.equal(rusty.result, 'FAILED');
});

test('a documents-only inspection needs the certificate compared and nothing measured', () => {
  const plan = inspectionPlan({ item: ITEM, grade: A36, heat: HEAT });
  assert.deepEqual(inspectionResult({ measurements: plan, samplingPlan: 'SKIP_LOT', mtrChecked: false }).missing, ['Mill certificate check']);
  assert.equal(inspectionResult({ measurements: plan, samplingPlan: 'SKIP_LOT', mtrChecked: true, mtrMatches: true }).result, 'PASSED');
  // The certificate's own numbers are still judged: a heat that reports chemistry outside the grade fails on paper.
  const bad = inspectionPlan({ item: ITEM, grade: A36, heat: { ...HEAT, chemistry: { ...HEAT.chemistry, C: 0.31 } } });
  assert.equal(inspectionResult({ measurements: bad, samplingPlan: 'SKIP_LOT', mtrChecked: true, mtrMatches: true }).result, 'FAILED');
  assert.equal(inspectionResult({ measurements: plan, samplingPlan: 'SKIP_LOT', hasHeat: false }).ready, false);
});

// ── Nonconformances ─────────────────────────────────────────────────────────────────────────────
test('a failed inspection names its defect and its severity', () => {
  const f = (kind) => ({ kind, label: 'x', measured: 1, min: 2, max: 3, unit: 'in' });
  assert.equal(defectTypeOf([f('DIMENSION')]), 'DIMENSIONAL');
  assert.equal(defectTypeOf([f('VISUAL'), f('DIMENSION')]), 'DIMENSIONAL');
  assert.equal(defectTypeOf([f('DIMENSION'), f('CHEMISTRY')]), 'CHEMISTRY');
  assert.equal(defectTypeOf([f('DOCUMENTATION')]), 'DOCUMENTATION');
  assert.equal(defectTypeOf([f('VISUAL')]), 'SURFACE');
  assert.equal(defectTypeOf([]), 'OTHER');
  assert.equal(severityOf([f('DIMENSION')]), 'MAJOR');
  assert.equal(severityOf([f('DIMENSION'), f('MECHANICAL')]), 'CRITICAL');
  assert.equal(describeFailures([{ kind: 'DIMENSION', label: 'Thickness', measured: 0.23, min: 0.2375, max: 0.2625, unit: 'in' }, { kind: 'MECHANICAL', label: 'Yield strength', measured: 34500, min: 36000, max: null, unit: 'psi' }]),
    'Thickness 0.23 in is outside 0.2375 to 0.2625. Yield strength 34500 psi is outside at least 36000');
});

test('a disposition needs a reason, and only "use as is" lets the material go', () => {
  const open = { status: 'OPEN', disposition: 'PENDING' };
  assert.match(dispositionDenial(open, 'KEEP', 'because we said so'), /Choose/);
  assert.match(dispositionDenial(open, 'SCRAP', 'no'), /why/);
  assert.equal(dispositionDenial(open, 'SCRAP', 'Lamination through the full thickness'), null);
  assert.equal(dispositionDenial({ status: 'DISPOSITIONED', disposition: 'REWORK' }, 'SCRAP', 'Rework did not bring it into size'), null); // a disposition can be changed until closed
  assert.match(dispositionDenial({ status: 'CLOSED' }, 'SCRAP', 'Lamination through the full thickness'), /closed/);
  assert.deepEqual(['USE_AS_IS', 'REWORK', 'RETURN_TO_VENDOR', 'SCRAP'].map(releasesHold), [true, false, false, false]);
  assert.deepEqual(['USE_AS_IS', 'REWORK', 'RETURN_TO_VENDOR', 'SCRAP'].map(releasedOnClose), [false, true, false, false]);
  assert.match(closeSncDenial(open), /disposition/);
  assert.equal(closeSncDenial({ status: 'DISPOSITIONED' }), null);
  assert.match(closeSncDenial({ status: 'CLOSED' }), /already closed/);
});

// ── The eight steps ─────────────────────────────────────────────────────────────────────────────
const done = (n) => newSteps(new Date('2026-11-01T00:00:00Z')).map((s) => ({ ...s, completedAt: s.step <= n ? new Date('2026-11-10') : null }));

test('there are eight steps, each due later than the one before', () => {
  const steps = newSteps(new Date('2026-11-01T15:30:00Z'));
  assert.equal(steps.length, 8);
  assert.deepEqual(EIGHT_D.map((d) => d.code), ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8']);
  assert.equal(steps[0].dueDate.toISOString(), '2026-11-03T00:00:00.000Z');
  for (let i = 1; i < steps.length; i += 1) assert.ok(steps[i].dueDate > steps[i - 1].dueDate);
  assert.equal(addDays('2026-12-31T23:00:00Z', 1).toISOString(), '2027-01-01T00:00:00.000Z');
});

test('the steps are signed off in order, each with a sentence', () => {
  assert.equal(completeDenial(done(0), 1, 'Quality manager and the mill metallurgist'), null);
  assert.match(completeDenial(done(0), 2, 'Describing the problem first'), /D1 \(Team\) comes first/);
  assert.match(completeDenial(done(3), 5, 'Skipping the root cause'), /D4 \(Root cause\) comes first/);
  assert.match(completeDenial(done(3), 3, 'Doing containment again'), /already signed off/);
  assert.match(completeDenial(done(3), 4, 'short'), /Say what was done for D4/);
  assert.match(completeDenial(done(3), 9, 'There is no ninth step'), /no such step/);
  assert.equal(completeDenial(done(3), 4, 'Roll gap drifted after a roll change'), null);
  assert.match(completeDenial(done(3), 4, 'Roll gap drifted after a roll change', { open: false, notOpenReason: 'Issue the SCAR to the supplier first' }), /Issue the SCAR/);
});

test('progress is counted from D1 with no gap, and only the last step signed off can be reopened', () => {
  assert.equal(stepsDone(done(5)), 5);
  assert.equal(currentStep(done(5)), 6);
  assert.equal(currentStep(done(8)), null);
  const gap = done(2).map((s) => (s.step === 5 ? { ...s, completedAt: new Date() } : s));
  assert.equal(stepsDone(gap), 2);
  assert.equal(reopenDenial(done(5), 5), null);
  assert.match(reopenDenial(done(5), 3), /Only the last step signed off \(D5\)/);
  assert.match(reopenDenial(done(0), 1), /No step/);
  assert.match(reopenDenial(done(5), 5, { open: false }), /closed/);
});

test('a step past its due date shows as overdue until it is signed off', () => {
  const shown = describeSteps(done(2), new Date('2026-11-20T00:00:00Z'));
  assert.deepEqual(shown.map((s) => s.done), [true, true, false, false, false, false, false, false]);
  assert.deepEqual(shown.map((s) => s.overdue), [false, false, true, true, false, false, false, false]); // D3 due the 6th, D4 the 15th, D5 the 22nd
  assert.equal(describeSteps([]).length, 8);
});

test('the effectiveness check comes after D6, and a failed check sends the work back to the root cause', () => {
  assert.match(effectivenessDenial(done(5), 'EFFECTIVE', 'Next three lots inspected in full'), /D6/);
  assert.match(effectivenessDenial(done(6), 'MAYBE', 'Next three lots inspected in full'), /effective or not/);
  assert.match(effectivenessDenial(done(6), 'EFFECTIVE', 'ok'), /what was checked/);
  assert.equal(effectivenessDenial(done(6), 'EFFECTIVE', 'Next three lots inspected in full, all in size'), null);
  assert.deepEqual(stepsReopenedByFailedCheck(), [4, 5, 6, 7, 8]);
});

test('closing needs all eight steps and an effective check', () => {
  assert.match(closeDenial(done(7), 'EFFECTIVE'), /D8 \(Closure\) is not signed off/);
  assert.match(closeDenial(done(8), null), /effectiveness check/);
  assert.match(closeDenial(done(8), 'NOT_EFFECTIVE'), /effectiveness check/);
  assert.equal(closeDenial(done(8), 'EFFECTIVE'), null);
});

// ── The scorecard ───────────────────────────────────────────────────────────────────────────────
test('the score weighs quality 50, delivery 30 and SCAR responsiveness 20', () => {
  assert.deepEqual(SCORE_WEIGHTS, { quality: 50, delivery: 30, responsiveness: 20 });
  const s = scoreOf({ qtyReceivedLb: 500000, qtyRejectedLb: 10000, lotsInspected: 20, lotsRejected: 1, deliveries: 20, onTimeDeliveries: 18, scarsDue: 2, scarsOnTime: 1 });
  assert.deepEqual([s.ppm, s.rejectionRatePct, s.qualityScore, s.onTimePct, s.scarResponsePct], [20000, 5, 80, 90, 50]);
  assert.equal(s.weightedScore, 77); // 80*0.5 + 90*0.3 + 50*0.2
  assert.equal(s.grade, 'C');
  const perfect = scoreOf({ qtyReceivedLb: 100000, lotsInspected: 8, deliveries: 8, onTimeDeliveries: 8, scarsDue: 1, scarsOnTime: 1 });
  assert.deepEqual([perfect.weightedScore, perfect.grade], [100, 'A']);
});

test('a part with nothing to measure is left out, and a month with nothing at all has no scorecard', () => {
  const noScar = scoreOf({ qtyReceivedLb: 500000, qtyRejectedLb: 10000, deliveries: 10, onTimeDeliveries: 9 });
  assert.equal(noScar.scarResponsePct, null);
  assert.equal(noScar.weightedScore, 83.75); // (80*50 + 90*30) / 80
  assert.equal(noScar.grade, 'B');
  const onlyDelivery = scoreOf({ deliveries: 4, onTimeDeliveries: 3 });
  assert.deepEqual([onlyDelivery.qualityScore, onlyDelivery.weightedScore, onlyDelivery.grade], [null, 75, 'C']);
  // No weight received (pieces only): the share of lots rejected stands in for PPM.
  const byLots = scoreOf({ lotsInspected: 4, lotsRejected: 1 });
  assert.deepEqual([byLots.ppm, byLots.qualityScore], [null, 75]);
  assert.equal(scoreOf({}), null);
  // More rejected than received in the month (material received the month before) cannot go below zero.
  assert.equal(scoreOf({ qtyReceivedLb: 1000, qtyRejectedLb: 5000 }).qualityScore, 0);
  assert.deepEqual([95, 90, 89.99, 80, 70, 60, 59.99, 0].map(gradeOf), ['A', 'A', 'B', 'B', 'C', 'D', 'F', 'F']);
});

test('a month is written YYYY-MM', () => {
  assert.equal(monthStart('2026-11').toISOString(), '2026-11-01T00:00:00.000Z');
  assert.equal(monthStart('2026-11-17').toISOString(), '2026-11-01T00:00:00.000Z');
  assert.equal(monthStart('2026-13'), null);
  assert.equal(monthStart('November'), null);
});

test('the scorecard statement scores with the weights and grade floors of scoreOf, and the data pack runs the same statement', () => {
  assert.match(SCORECARD_SQL, /quality, 0\) \* 50 \+ COALESCE\(on_time_pct, 0\) \* 30 \+ COALESCE\(scar_pct, 0\) \* 20/);
  assert.match(SCORECARD_SQL, /score >= 90 THEN 'A' WHEN score >= 80 THEN 'B' WHEN score >= 70 THEN 'C' WHEN score >= 60 THEN 'D' ELSE 'F'/);
  assert.match(SCORECARD_SQL, /100 - ppm \/ 1000/);
  const pack = readFileSync(here('../prisma/data-pack/supplier-quality.sql'), 'utf8');
  const inPack = scorecardSqlFor("(date_trunc('month', now()) - interval '3 months')::date", "date_trunc('month', now())::date");
  assert.ok(!inPack.includes('$1') && !inPack.includes('$2'));
  assert.ok(pack.includes(inPack), 'prisma/data-pack/supplier-quality.sql no longer runs the scorecard statement of lib/supplierScorecard.js');
});

// ── Customer claims ─────────────────────────────────────────────────────────────────────────────
const claim = (over = {}) => ({ status: 'TRIAGE', claimedAmount: 1800, orderId: 'o1', returnOrderId: null, ...over });

test('a claim goes from triage to investigating, to a decision, to closed', () => {
  assert.deepEqual(nextClaimStatuses('TRIAGE'), ['INVESTIGATING', 'ACCEPTED', 'REJECTED']);
  assert.deepEqual(nextClaimStatuses('CLOSED'), []);
  assert.equal(claimMoveDenial(claim(), 'INVESTIGATING'), null);
  assert.match(claimMoveDenial(claim(), 'CLOSED'), /cannot be moved to closed/); // not before it is decided
  assert.match(claimMoveDenial(claim({ status: 'CLOSED' }), 'INVESTIGATING'), /closed cannot be moved/);
  assert.match(claimMoveDenial(claim(), 'TRIAGE'), /already in triage/);
  assert.match(claimMoveDenial(claim(), 'PAID'), /no such status/);
  assert.equal(claimMoveDenial(claim({ status: 'ACCEPTED' }), 'CLOSED'), null);
  assert.equal(claimMoveDenial(claim({ status: 'REJECTED' }), 'CLOSED'), null);
});

test('accepting needs an amount no higher than was claimed and what was found; rejecting needs the reason', () => {
  const c = claim({ status: 'INVESTIGATING' });
  assert.match(claimMoveDenial(c, 'ACCEPTED', { notes: 'Thickness confirmed under size on two sheets' }), /amount approved/);
  assert.match(claimMoveDenial(c, 'ACCEPTED', { approvedAmount: -5, notes: 'Thickness confirmed under size on two sheets' }), /amount approved/);
  assert.match(claimMoveDenial(c, 'ACCEPTED', { approvedAmount: 2500, notes: 'Thickness confirmed under size on two sheets' }), /cannot be more than the 1800.00 claimed/);
  assert.match(claimMoveDenial(c, 'ACCEPTED', { approvedAmount: 1800, notes: 'ok' }), /what was found/);
  assert.equal(claimMoveDenial(c, 'ACCEPTED', { approvedAmount: 1800, notes: 'Thickness confirmed under size on two sheets' }), null);
  assert.equal(claimMoveDenial(c, 'ACCEPTED', { approvedAmount: 0, notes: 'Settled by replacing the two sheets' }), null);
  assert.match(claimMoveDenial(c, 'REJECTED', { notes: '' }), /why the claim is rejected/);
  assert.equal(claimMoveDenial(c, 'REJECTED', { notes: 'Damage happened after delivery was signed for clean' }), null);
});

test('a decision can be reopened with a reason, unless a return was opened on it', () => {
  assert.match(claimMoveDenial(claim({ status: 'ACCEPTED' }), 'INVESTIGATING', {}), /why the decision is being reopened/);
  assert.equal(claimMoveDenial(claim({ status: 'REJECTED' }), 'INVESTIGATING', { notes: 'Customer sent photos of the mill tag' }), null);
  assert.match(claimMoveDenial(claim({ status: 'ACCEPTED', returnOrderId: 'r1' }), 'INVESTIGATING', { notes: 'Customer sent photos of the mill tag' }), /return has been opened/);
});

test('a return is opened only for an accepted claim that names its order, and only once', () => {
  assert.match(returnDenial(claim({ status: 'INVESTIGATING' })), /once the claim is accepted/);
  assert.match(returnDenial(claim({ status: 'ACCEPTED', orderId: null })), /names no sales order/);
  assert.match(returnDenial(claim({ status: 'ACCEPTED', returnOrderId: 'r1' })), /already has a return/);
  assert.equal(returnDenial(claim({ status: 'ACCEPTED' })), null);
});

test('a decided claim keeps what was decided on, and a closed claim cannot be changed', () => {
  assert.ok(editableClaimFields('TRIAGE').includes('claimedAmount'));
  assert.ok(!editableClaimFields('ACCEPTED').includes('claimedAmount'));
  assert.ok(!editableClaimFields('ACCEPTED').includes('description'));
  assert.ok(editableClaimFields('ACCEPTED').includes('investigationNotes'));
  assert.deepEqual(editableClaimFields('CLOSED'), []);
});

// ── CARs ────────────────────────────────────────────────────────────────────────────────────────
test('a CAR shows how far its steps have come, and closes only with its root cause, its actions and its check done', () => {
  assert.deepEqual([0, 1, 5, 6, 8].map(carStatusFor), ['OPEN', 'IN_PROGRESS', 'IN_PROGRESS', 'VERIFICATION', 'VERIFICATION']);
  const car = { status: 'VERIFICATION', rootCause: 'Slitter knife clearance set for a thinner gauge' };
  assert.match(carCloseDenial({ ...car, rootCause: ' ' }, []), /root cause/);
  assert.match(carCloseDenial(car, [{ completedAt: null }, { completedAt: new Date() }]), /1 action is not finished/);
  assert.match(carCloseDenial(car, [{ completedAt: null }, { completedAt: null }]), /2 actions are not finished/);
  assert.equal(carCloseDenial(car, [{ completedAt: new Date() }]), null);
  assert.match(carCloseDenial({ ...car, status: 'CLOSED' }, []), /is closed/);
});

test('a supplier SCAR is raised from a CAR only when the root cause is the mill, and once', () => {
  assert.match(scarFromCarDenial({ status: 'IN_PROGRESS', rootCauseCategory: 'PROCESSING', scarId: null }), /root cause is the mill/);
  assert.match(scarFromCarDenial({ status: 'IN_PROGRESS', rootCauseCategory: 'MILL', scarId: 's1' }), /already has a supplier SCAR/);
  assert.match(scarFromCarDenial({ status: 'CLOSED', rootCauseCategory: 'MILL', scarId: null }), /is closed/);
  assert.equal(scarFromCarDenial({ status: 'IN_PROGRESS', rootCauseCategory: 'MILL', scarId: null }), null);
});

// ── Permissions ─────────────────────────────────────────────────────────────────────────────────
test('each request of the two modules needs its own permission, and the decisions need their own', () => {
  assert.equal(permissionFor('/api/supplier-quality/inspections', 'POST'), 'supplierQuality:create');
  assert.equal(permissionFor('/api/supplier-quality/inspections/i1', 'PUT'), 'supplierQuality:edit');
  assert.equal(permissionFor('/api/supplier-quality/contacts/c1', 'DELETE'), 'supplierQuality:delete');
  assert.equal(permissionFor('/api/supplier-quality/suppliers/s1/approval', 'POST'), 'supplierQuality:approve');
  assert.equal(permissionFor('/api/customer-quality/claims', 'POST'), 'customerQuality:create');
  assert.equal(permissionFor('/api/customer-quality/claims/c1/decision', 'POST'), 'customerQuality:decide');
  assert.equal(permissionFor('/api/customer-quality/claims/c1/status', 'POST'), 'customerQuality:create');
  assert.equal(permissionFor('/api/customer-quality/cars/c1/actions/a1', 'DELETE'), 'customerQuality:delete');
  for (const p of ['supplierQuality:create', 'supplierQuality:edit', 'supplierQuality:delete', 'supplierQuality:approve', 'customerQuality:create', 'customerQuality:edit', 'customerQuality:delete', 'customerQuality:decide']) {
    assert.ok(PERMISSION_SET.has(p), p);
    assert.equal(ADDED_IN[p], 4, `${p} joined the catalog in version 4, so a role saved earlier gets its built-in default for it`);
  }
  assert.ok(CATALOG_VERSION >= 4);
});

test('the built-in roles: quality and the warehouse keep supplier records, quality and sales keep claims, managers decide', () => {
  const holders = (p) => Object.keys(BUILTIN_DEFAULTS).filter((r) => BUILTIN_DEFAULTS[r].grants.includes(p));
  const access = (role) => ({ audience: 'STAFF', grants: BUILTIN_DEFAULTS[role].grants });
  for (const role of ['QC_MANAGER', 'QC_INSPECTOR', 'BUYER', 'INVENTORY_MANAGER', 'RECEIVING_CLERK']) assert.equal(apiDenial(access(role), '/api/supplier-quality/inspections', 'POST'), null, role);
  for (const role of ['CSR', 'SALES_REP', 'OPERATOR_SAW', 'DATA_ANALYST', 'AUDITOR', 'MAINTENANCE_MANAGER']) assert.ok(apiDenial(access(role), '/api/supplier-quality/inspections', 'POST'), role);
  for (const role of ['QC_MANAGER', 'QC_INSPECTOR', 'CSR', 'SALES_REP']) assert.equal(apiDenial(access(role), '/api/customer-quality/claims', 'POST'), null, role);
  for (const role of ['BUYER', 'RECEIVING_CLERK', 'OPERATOR_SAW', 'DATA_ANALYST', 'AUDITOR']) assert.ok(apiDenial(access(role), '/api/customer-quality/claims', 'POST'), role);
  // The two decisions: an inspector or a buyer cannot approve a supplier, a CSR cannot accept a claim.
  assert.ok(!holders('supplierQuality:approve').includes('QC_INSPECTOR') && !holders('supplierQuality:approve').includes('BUYER'));
  assert.ok(holders('supplierQuality:approve').includes('QC_MANAGER'));
  assert.ok(!holders('customerQuality:decide').includes('CSR') && !holders('customerQuality:decide').includes('QC_INSPECTOR'));
  for (const role of ['QC_MANAGER', 'SALES_DIRECTOR', 'CREDIT_MANAGER']) assert.ok(holders('customerQuality:decide').includes(role), role);
  // The old rule and the permissions agree on who is told no.
  assert.match(staffWriteDenial('QC_INSPECTOR', '/api/supplier-quality/suppliers/s1/approval', 'POST'), /quality manager/);
  assert.match(staffWriteDenial('CSR', '/api/customer-quality/claims/c1/decision', 'POST'), /quality manager, the sales director or the credit manager/);
  // Reading is open to staff as for the other working areas; customer logins are held to the store.
  assert.equal(apiDenial(access('OPERATOR_SAW'), '/api/supplier-quality/suppliers', 'GET'), null);
  assert.ok(apiDenial({ audience: 'CUSTOMER', grants: ['*'], customerId: 'c1' }, '/api/customer-quality/claims', 'GET'));
});

test('a nonconformance raised by hand names the supplier the receiving list names: the PO seller, else a mill heat', async () => {
  const { itemSupplierId } = await import('../src/lib/supplierQualityRules.js');
  const mill = { id: 'mill', type: 'MILL' }; const dist = { id: 'dist', type: 'DISTRIBUTOR' }; const fab = { id: 'fab', type: 'FABRICATOR' };
  assert.equal(itemSupplierId(dist, mill), 'dist');
  assert.equal(itemSupplierId(null, mill), 'mill');
  // A heat whose maker on file is a customer company: the PO seller is the supplier (ui-supplier-quality found
  // "Supplier not found" here), and with no PO there is no supplier to name.
  assert.equal(itemSupplierId(mill, fab), 'mill');
  assert.equal(itemSupplierId(null, fab), null);
  assert.equal(itemSupplierId(fab, null), null);
});

test('a CAR raises its SCAR with the mill only when the claim\'s heat was made by a mill or a distributor', async () => {
  const src = readFileSync(here('../src/routes/customerQuality.js'), 'utf8');
  // The CAR lists each claim's supplier mill (millId) and the SCAR route takes only supplier-type makers; before,
  // a heat made by a customer company made the screen send the request and get a 400 (ui-supplier-quality, CARs).
  assert.match(src, /return Object\.fromEntries\(heats\.map\(\(h\) => \[h\.id, itemSupplierId\(null, h\.mill\)\]\)/);
  assert.match(src, /millId: millOf\[c\.claim\.heatId\]/);
  assert.match(src, /Object\.values\(await supplierMillsOfHeats\(row\.claims/);
  const page = readFileSync(here('../../frontend/src/pages/CustomerQuality/CARManagementPage.jsx'), 'utf8');
  assert.match(page, /\.some\(\(c\) => c\.millId\) \? raiseScar\(\)/);
});
