/**
 * Run-time estimates as one connected system (owner, 2026-12-10: "fix it all and make it work together").
 * Plan Job shows and saves the same estimate the master schedule plans with; a planner's own minutes are kept; a
 * waiting step's estimate follows its recipe; recipes reach the shop's own kinds of machine; finished steps are
 * compared with their estimates. Each test fails on the code before that change.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { estimateStep, recipeFor, recipeFit, readPlannerMinutes, refreshedEstimate, MAX_STEP_MINUTES } from '../src/lib/stepEstimate.js';
import { estimatePlan } from '../src/lib/planEstimate.js';
import { measuredTimes, median, MIN_MEASURED_STEPS } from '../src/lib/measuredTimes.js';
import { estimateOf } from '../src/lib/capacityPlan.js';
import { minutesText, standardText, ownMinutes, estimateRequest, totalText } from '../../frontend/src/components/jobs/planTime.js';
import { measuredVerdict } from '../../frontend/src/components/processing/measuredText.js';

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SAW = { id: 'r-saw', code: 'SAW-STD', name: 'Standard Saw Cut', workCenter: 'SAW', division: 'METALS', setupMinutes: 5, runMinutesPerUnit: 2.5, minRunMinutes: 0, status: 'ACTIVE', version: 1 };
const BRAKE = { id: 'r-brake', code: 'BRAKE-STD', name: 'Press Brake Bend', workCenter: 'BRAKE', division: 'METALS', setupMinutes: 10, runMinutesPerUnit: 1, minRunMinutes: 0, status: 'ACTIVE', version: 1 };
const PLAS = { id: 'r-plas', code: 'PLAS-SAW-STD', name: 'Plastic Saw Cut', workCenter: 'PLAS-SAW', division: 'PLASTICS', setupMinutes: 3, runMinutesPerUnit: 1, minRunMinutes: 0, status: 'ACTIVE', version: 1 };
const inputs = { recipes: [SAW, BRAKE, PLAS], labels: { PRESS_BRAKE: 'Press Brake', WC7: 'Band Saw', PLASTIC_SAW: 'Plastic Saw' } };

test('a recipe reaches the shop\'s own kind of machine: by its id, else by its words or its name', () => {
  assert.equal(recipeFit(BRAKE, 'BRAKE'), 'EXACT');
  assert.equal(recipeFit(BRAKE, 'PRESS_BRAKE'), 'WORDS', 'a BRAKE recipe times a PRESS_BRAKE type (it used to be timed at the typical minutes)');
  assert.equal(recipeFit(SAW, 'WC7', 'Band Saw'), 'WORDS', 'the kind\'s name counts when its id says nothing');
  assert.equal(recipeFit(SAW, 'SHEAR', 'Shear'), null);
  assert.equal(recipeFit({ workCenter: 'CNC-ROUTER' }, 'ROUTER', 'Router'), null, 'every word of the recipe\'s work center is needed');
  assert.equal(recipeFor(inputs.recipes, 'PRESS_BRAKE', 'METALS', 'Press Brake')?.code, 'BRAKE-STD');
  assert.equal(recipeFor(inputs.recipes, 'PLASTIC_SAW', 'PLASTICS', 'Plastic Saw')?.code, 'PLAS-SAW-STD', 'the same division first');
  assert.equal(recipeFor([{ ...SAW, id: 'words', workCenter: 'SAW' }, { ...SAW, id: 'exact', code: 'BAND', workCenter: 'BAND_SAW' }], 'BAND_SAW', 'METALS')?.id, 'exact', 'the exact work center before a match by words');
  assert.equal(recipeFor([{ ...SAW, status: 'DRAFT' }], 'SAW', 'METALS'), null, 'only an active recipe times a step');
});

test('a step\'s estimate says its set-up, its run and the recipe it came from', () => {
  const e = estimateStep({ requiredWorkCenterType: 'SAW', requiredDivision: 'METALS', details: { qty: 12 } }, { grade: 'A36', thickness: 0.75 }, inputs);
  assert.deepEqual(e, { minutes: 35, source: 'RECIPE', piecesKnown: true, pieces: 12, setupMinutes: 5, runMinutes: 30, factor: 1, measure: 'PIECE', units: 12, sizeKnown: false, sizeFactor: 1, lengthIn: null, widthIn: null, areaSqIn: null, recipe: { id: 'r-saw', code: 'SAW-STD', name: 'Standard Saw Cut' } });
  const none = estimateStep({ requiredWorkCenterType: 'SHEAR', details: { qty: 4 } }, { grade: 'A36' }, inputs);
  assert.deepEqual({ minutes: none.minutes, source: none.source, recipe: none.recipe, setupMinutes: none.setupMinutes }, { minutes: 8, source: 'TYPICAL', recipe: null, setupMinutes: 0 });
});

test('a planner\'s own minutes: whole minutes from 1 to the limit, empty means the standard', () => {
  assert.deepEqual(readPlannerMinutes(''), { value: null });
  assert.deepEqual(readPlannerMinutes(undefined), { value: null });
  assert.deepEqual(readPlannerMinutes('45'), { value: 45 });
  assert.deepEqual(readPlannerMinutes(44.6), { value: 45 });
  for (const bad of [0, -3, 'soon', MAX_STEP_MINUTES + 1]) assert.match(readPlannerMinutes(bad, 'Step 2: the estimated minutes').error, /Step 2: the estimated minutes must be a number of minutes from 1 to 10000/);
});

test('a plan is timed step by step: the standard, or the planner\'s minutes, and the total', () => {
  const plan = estimatePlan([
    { workCenterType: 'SAW', details: { qty: 12 } },
    { workCenterType: 'PRESS_BRAKE', details: { qty: 12 }, estimatedMinutes: 90 },
    { workCenterType: '', details: {} },
  ], { grade: 'A36', thickness: 0.75, division: 'METALS' }, inputs);
  assert.deepEqual(plan.steps.map((s) => [s.minutes, s.source]), [[35, 'RECIPE'], [90, 'PLANNER'], [0, null]]);
  assert.equal(plan.steps[1].standard.minutes, 22, 'the standard is still shown beside the planner\'s minutes');
  assert.equal(plan.totalMinutes, 125);
  assert.match(estimatePlan([{ workCenterType: 'SAW', estimatedMinutes: -1 }], {}, inputs).error, /Step 1/);
});

test('a waiting step\'s estimate follows its recipe; a planner\'s minutes and a worked step keep theirs', () => {
  const computed = { minutes: 50, source: 'RECIPE' };
  assert.deepEqual(refreshedEstimate({ status: 'PENDING', estimatedMinutes: null }, computed), computed, 'no estimate yet');
  assert.deepEqual(refreshedEstimate({ status: 'SCHEDULED', estimatedMinutes: 35, estimateSource: 'RECIPE' }, computed), computed, 'the recipe changed after planning (it used to stay at 35 for good)');
  assert.deepEqual(refreshedEstimate({ status: 'PENDING', estimatedMinutes: 8, estimateSource: 'TYPICAL' }, computed), computed, 'a recipe was added for the kind of machine');
  assert.equal(refreshedEstimate({ status: 'PENDING', estimatedMinutes: 50, estimateSource: 'RECIPE' }, computed), null, 'nothing to write');
  assert.equal(refreshedEstimate({ status: 'PENDING', estimatedMinutes: 90, estimateSource: 'PLANNER' }, computed), null, 'the planner\'s minutes are kept');
  assert.equal(refreshedEstimate({ status: 'IN_PROCESS', estimatedMinutes: 35, estimateSource: 'RECIPE', actualStart: new Date() }, computed), null, 'a step being worked keeps the estimate it is measured against');
  assert.deepEqual(refreshedEstimate({ status: 'IN_PROCESS', estimatedMinutes: null }, computed), computed);
  assert.equal(refreshedEstimate({ status: 'COMPLETE', estimatedMinutes: null }, computed), null);
});

test('finished steps are compared with their estimates, by kind of machine', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
  const step = (kind, est, worked, extra = {}) => ({ kind, division: 'METALS', estimatedMinutes: est, estimateSource: 'RECIPE', workedMinutes: worked, pieces: 10, ...extra });
  const rows = measuredTimes([
    ...Array.from({ length: 6 }, () => step('SAW', 30, 45)),
    step('SAW', 30, 400, { estimateSource: 'PLANNER' }),
    ...Array.from({ length: 5 }, () => step('PRESS_BRAKE', 20, 21)),
    ...Array.from({ length: 3 }, () => step('WC7', 30, 10)),
    ...Array.from({ length: 5 }, () => step('SHEAR', 20, 30, { estimateSource: 'TYPICAL' })),
    step('SAW', 30, 0),
  ], { ...inputs, kinds: ['LASER'] });
  const by = Object.fromEntries(rows.map((r) => [r.kind, r]));
  assert.equal(by.SAW.finished, 7, 'a step with no time recorded is not counted');
  assert.equal(by.SAW.compared, 6, 'a planner\'s own minutes are not held against the recipe');
  assert.equal(by.SAW.ratio, 1.5);
  assert.equal(by.SAW.verdict, 'SLOWER');
  assert.equal(by.SAW.suggestedRunMinutesPerUnit, 4, 'run 2.5 x (45 - 5 set-up) / (30 - 5 set-up)');
  assert.equal(by.PRESS_BRAKE.verdict, 'ON_TARGET');
  assert.equal(by.PRESS_BRAKE.suggestedRunMinutesPerUnit, null);
  assert.equal(by.PRESS_BRAKE.recipe.code, 'BRAKE-STD');
  assert.equal(by.WC7.verdict, 'TOO_FEW', `fewer than ${MIN_MEASURED_STEPS} steps judge nothing`);
  assert.equal(by.SHEAR.verdict, 'NO_RECIPE');
  assert.equal(by.SHEAR.medianMinutesPerPiece, 3);
  assert.deepEqual([by.LASER.finished, by.LASER.verdict], [0, 'NO_RECIPE'], 'a kind of machine with no finished step is still listed');
  const fast = measuredTimes(Array.from({ length: 5 }, () => step('SAW', 30, 15)), inputs)[0];
  assert.deepEqual([fast.verdict, fast.suggestedRunMinutesPerUnit], ['FASTER', 1]);
});

test('the work order optimizer times a planned job from its plan\'s steps', () => {
  assert.deepEqual(estimateOf({}, 45, 125), { minutes: 125, source: 'PLAN_STEPS' });
  assert.deepEqual(estimateOf({}, 45, 0), { minutes: 45, source: 'ROUTING' });
  assert.match(src('../src/routes/optimizationV1.js'), /planMinutes\[j\.id\]/);
});

test('the Plan Job box words its times', () => {
  assert.deepEqual([minutesText(45), minutesText(135), minutesText(120), minutesText(0), minutesText(null)], ['45 min', '2 h 15 min', '2 h', '', '']);
  assert.equal(standardText({ minutes: 35, source: 'RECIPE', piecesKnown: true, pieces: 12, setupMinutes: 5, runMinutes: 30, recipe: { code: 'SAW-STD' } }), 'Standard 35 min: 5 set-up + 30 run for 12 pieces, recipe SAW-STD.');
  assert.match(standardText({ minutes: 2, source: 'TYPICAL', piecesKnown: false, pieces: 1 }), /^Standard 2 min for one piece \(enter the pieces to time the whole step\): the shop's typical minutes, because no processing recipe covers this kind of machine\.$/);
  assert.equal(standardText(null), '');
  assert.deepEqual([ownMinutes('90'), ownMinutes(''), ownMinutes('0'), ownMinutes('x'), ownMinutes('10001'), ownMinutes(undefined)], [90, undefined, undefined, undefined, undefined, undefined]);
  assert.deepEqual(estimateRequest([{ workCenterType: 'SAW', ownMinutes: '90', details: { qty: '3' } }, { workCenterType: '' }], (op) => (op.details ? { qty: Number(op.details.qty) } : undefined)),
    [{ workCenterType: 'SAW', details: { qty: 3 }, estimatedMinutes: 90 }, { workCenterType: '', details: undefined, estimatedMinutes: undefined }]);
  assert.equal(totalText({ totalMinutes: 135 }), 'About 2 h 15 min');
  assert.equal(totalText({ totalMinutes: 0 }), '');
});

test('the Measured times tab words each verdict', () => {
  assert.match(measuredVerdict({ verdict: 'SLOWER', ratio: 1.5, compared: 6 }).text, /50% longer than estimated over 6 steps/);
  assert.match(measuredVerdict({ verdict: 'FASTER', ratio: 0.5, compared: 5 }).text, /50% less time/);
  assert.match(measuredVerdict({ verdict: 'ON_TARGET', ratio: 1.05, compared: 5 }).text, /On target: within 5%/);
  assert.match(measuredVerdict({ verdict: 'NO_RECIPE', medianMinutesPerPiece: 3 }).text, /about 3 min a piece/);
  assert.match(measuredVerdict({ verdict: 'TOO_FEW', compared: 2 }).text, /2 of 5 steps/);
  assert.match(measuredVerdict({ verdict: 'TOO_FEW', compared: 0 }).text, /No step planned from this recipe has finished yet/);
});

test('the pieces of the system are wired together', () => {
  const jobs = src('../src/routes/jobs.js');
  assert.match(jobs, /router\.post\('\/:id\/plan\/estimate'/, 'Plan Job can ask for the time of a plan being made');
  assert.match(jobs, /estimatedMinutes: timed\.steps\[idx\]\.minutes,\s+estimateSource: timed\.steps\[idx\]\.source/, 'a plan is saved with each step\'s estimate and its source');
  assert.match(jobs, /estimateSource: op\.estimateSource \|\| null/, 'a saved plan is read back with its estimates');
  const run = src('../src/lib/masterScheduleRun.js');
  assert.match(run, /refreshedEstimate\(op, estimateStep\(/, 'the master schedule keeps waiting steps\' estimates current');
  assert.match(run, /"estimateSource" IS DISTINCT FROM 'PLANNER'/, 'a plan run never overwrites a planner\'s minutes');
  assert.match(src('../src/lib/templatePlan.js'), /estimateSource: timed\.steps\[i\]\.source/, 'a job planned from a standard process is timed too');
  const dialog = src('../../frontend/src/components/jobs/JobPlanningDialog.jsx');
  assert.match(dialog, /estimateJobPlan\(job\.id/);
  assert.match(dialog, /estimatedMinutes: ownMinutes\(op\.ownMinutes\)/);
  assert.match(dialog, /data-testid="plan-total-time"/);
  const recipes = src('../../frontend/src/pages/Admin/RecipeEditorPage.jsx');
  assert.match(recipes, /getWorkCenterTypes\(true\)/, 'a recipe\'s work center is picked from the shop\'s own kinds of machine');
  assert.match(recipes, /<MeasuredTimesPanel/);
  assert.match(src('../src/routes/processingRecipes.js'), /router\.get\('\/measured'/);
});
