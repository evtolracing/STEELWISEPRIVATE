// Processing run-time estimates (Eli, 2026-12-07: "the manufacturing times are very high").
// The arithmetic is src/frontend/src/services/processingTimeMath.js; the saved factors are
// checked by src/lib/processingTimeFactors.js; the shipped times are the demo seeds and the
// migration 20261207160000_realistic_processing_times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_TIME_FACTORS, estimateLine, estimateRecipeTime, findMatchingRecipe, normalizeFactors, piecesOf, gradeKey,
} from '../../frontend/src/services/processingTimeMath.js';
import { TIME_FACTOR_DEFAULTS, readTimeFactors, TIME_FACTOR_KEY } from '../src/lib/processingTimeFactors.js';
import { SETTING_DEFAULTS } from '../src/lib/settings.js';
import { demoRecipes } from '../src/seeds/demo/processingRecipes.js';
import { demoProcesses } from '../src/seeds/demo/intakeSetup.js';

const recipes = demoRecipes;
const op = (code) => demoProcesses.find((o) => o.code === code);
const step = (code, params = {}) => ({ ...op(code), params });
const line = (steps, context) => estimateLine(steps, { division: 'METALS', ...context }, { recipes, factors: DEFAULT_TIME_FACTORS });

test('the screen and the server ship the same default factors', () => {
  assert.deepEqual(DEFAULT_TIME_FACTORS, TIME_FACTOR_DEFAULTS);
  assert.deepEqual(SETTING_DEFAULTS[TIME_FACTOR_KEY], TIME_FACTOR_DEFAULTS);
});

test('a line sold by the pound is not timed as that many pieces', () => {
  // Before the fix 2,000 LB with a saw cut was timed as 2,000 cuts: about 166 hours.
  const est = line([step('SAW-CUT')], { qty: 2000, uom: 'LB', materialGrade: 'A36' });
  assert.equal(est.pieceCountKnown, false);
  assert.ok(est.totalMinutes <= 15, `2,000 LB with one saw cut took ${est.totalMinutes} min`);
  assert.equal(est.steps[0].countKnown, false);
  assert.equal(piecesOf(2000, 'LB'), null);
  assert.equal(piecesOf(12, 'EA'), 12);
  assert.equal(piecesOf(12, undefined), 12);
});

test('pieces scale the run time and set-up is counted once', () => {
  const est = line([step('SAW-CUT')], { qty: 10, uom: 'EA', materialGrade: 'A36', thickness: 0.75 });
  // SAW-STD: 5 min set-up + 2.5 min a cut x 10 cuts x 1.0
  assert.equal(est.steps[0].recipeCode, 'SAW-STD');
  assert.equal(est.steps[0].setupMinutes, 5);
  assert.equal(est.steps[0].runMinutes, 25);
  assert.equal(est.totalMinutes, 30);
});

test('bends and holes entered per piece are multiplied by the pieces', () => {
  const est = line([step('BRAKE-BEND', { bends: 4 }), step('DRILL', { holeQty: 6 })], { qty: 10, uom: 'EA', materialGrade: 'A36', thickness: 0.25 });
  assert.equal(est.steps[0].units, 40);
  assert.equal(est.steps[1].units, 60);
  // 40 bends at 0.75 x 0.95 = 28.5 -> 29 + 15 set-up; 60 holes at 0.75 x 0.95 = 42.75 -> 43 + 10 set-up
  assert.equal(est.steps[0].totalMinutes, 44);
  assert.equal(est.steps[1].totalMinutes, 53);
});

test('material, thickness and tolerance together are capped, and do not touch set-up', () => {
  const recipe = recipes.find((r) => r.code === 'SAW-STD');
  const est = estimateRecipeTime({ recipe, unitCount: 10, materialGrade: '316-SS', thickness: 5, toleranceClass: 'TIGHT', factors: DEFAULT_TIME_FACTORS });
  // 1.4 x 1.6 x 1.25 = 2.8, capped at 2.0 (before: 1.7 x 2.0 x 1.6 = 5.44, and set-up x 1.7)
  assert.equal(est.factors.combined, 2);
  assert.equal(est.factors.capped, true);
  assert.equal(est.setupMinutes, 5);
  assert.equal(est.runMinutes, 50);
});

test('stock grades as written are matched to their factor', () => {
  assert.equal(gradeKey('304/304L'), '304-SS');
  assert.equal(gradeKey('316L'), '316-SS');
  assert.equal(gradeKey('AR 500'), 'AR500');
  assert.equal(gradeKey('A572 Gr 50'), 'A572-50');
});

test('each process uses its own recipe, not another of the same type', () => {
  const pick = (code) => findMatchingRecipe(recipes, { operationType: op(code).type, division: op(code).division, materialGrade: 'A36', form: 'PLATE', thickness: 0.5, process: op(code) }).code;
  assert.equal(pick('PLASMA'), 'PLASMA-STD');
  assert.equal(pick('SHEAR'), 'SHEAR-STD');
  assert.equal(pick('SAW-CUT'), 'SAW-STD');
  assert.equal(pick('GRIND'), 'GRIND-STD');
  assert.equal(pick('DEBURR'), 'DEBURR-STD');
  assert.equal(pick('BRAKE-BEND'), 'BRAKE-STD');
});

test('machine minutes entered on a step are the run time, not a count to multiply', () => {
  const est = estimateLine([step('PLAS-ROUTE', { minutes: 40 })], { division: 'PLASTICS', qty: 1, uom: 'EA' }, { recipes, factors: DEFAULT_TIME_FACTORS });
  assert.equal(est.steps[0].runMinutes, 40); // before the fix: 40 x 10 = 400
  assert.equal(est.totalMinutes, 52);
});

test('with no recipe the process minutes each are used, not 15 min a piece', () => {
  const est = estimateLine([step('SAW-CUT')], { division: 'METALS', qty: 20, uom: 'EA' }, { recipes: [], factors: DEFAULT_TIME_FACTORS });
  assert.equal(est.totalMinutes, 60); // 3 min each x 20
  const none = estimateLine([{ code: 'X', type: 'CUT' }], { qty: 20, uom: 'EA' }, { recipes: [], factors: DEFAULT_TIME_FACTORS });
  assert.equal(none.totalMinutes, 40); // 2 min a unit x 20
});

test('a typical order line now lands in a believable range', () => {
  // 25 pieces of 1/2" A36 plate: shear, drill 4 holes each, deburr.
  const est = line([step('SHEAR'), step('DRILL', { holeQty: 4 }), step('DEBURR')], { qty: 25, uom: 'EA', materialGrade: 'A36', thickness: 0.5, form: 'PLATE' });
  assert.ok(est.totalMinutes >= 60 && est.totalMinutes <= 180, `got ${est.totalMinutes} min`);
});

test('the shipped recipe times are within typical service center ranges', () => {
  const ceiling = { SAW: 5, SHEAR: 1, PLASMA: 1, BRAKE: 1.5, DRILL: 1.5, DEBURR: 2, GRINDER: 10, 'QA-BENCH': 1 };
  for (const r of recipes) {
    if (ceiling[r.workCenter] != null) assert.ok(r.runMinutesPerUnit <= ceiling[r.workCenter], `${r.code} runs ${r.runMinutesPerUnit} min a unit`);
  }
  for (const o of demoProcesses) assert.ok(o.estimatedMinutes <= 10, `${o.code} is ${o.estimatedMinutes} min each`);
});

test('the database update changes only rows still on the old demo figures, to the seeded figures', () => {
  const sql = readFileSync(new URL('../prisma/migrations/20261207160000_realistic_processing_times/migration.sql', import.meta.url), 'utf8');
  // Recipes timed per inch or square inch were seeded per foot or square foot then (update 20261211090000 converted them).
  const then = (r) => (r.priceUnit === 'SQIN' ? Math.round(r.runMinutesPerUnit * 144 * 100) / 100 : r.priceUnit === 'IN' ? Math.round(r.runMinutesPerUnit * 12 * 100) / 100 : r.runMinutesPerUnit);
  for (const r of recipes.filter((x) => x.code !== 'STRESS-REL')) {
    const re = new RegExp(`SET "setupMinutes" = ${r.setupMinutes}, "runMinutesPerUnit" = ${then(r)}, "minRunMinutes" = ${r.minRunMinutes},[\\s\\S]*?WHERE "code" = '${r.code}' AND "setupMinutes" = `);
    assert.match(sql, re, r.code);
  }
  for (const o of demoProcesses) {
    assert.match(sql, new RegExp(`SET "estimatedMinutes" = ${o.estimatedMinutes}, "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = '${o.code}' AND "estimatedMinutes" = \\d+;`), o.code);
  }
  assert.doesNotMatch(sql, /DELETE|DROP|TRUNCATE/);
});

test('saved factors are checked before they are kept', () => {
  assert.deepEqual(readTimeFactors({}).data, TIME_FACTOR_DEFAULTS);
  assert.match(readTimeFactors({ material: { A36: -1 } }).error, /between/);
  assert.match(readTimeFactors({ material: { A36: 'x' } }).error, /number/);
  assert.match(readTimeFactors({ thicknessBands: [{ min: 0, max: 1, factor: 1 }, { min: 0.5, max: 2, factor: 1 }] }).error, /overlap/);
  assert.match(readTimeFactors({ maxCombinedFactor: 0.5 }).error, /1 or more/);
  const ok = readTimeFactors({ material: { '304/304L': '1.5' }, tolerance: { TIGHT: 1.4 } }).data;
  assert.equal(ok.material['304/304L'], 1.5);
  assert.equal(ok.material.DEFAULT, 1);
  assert.equal(ok.tolerance.TIGHT, 1.4);
  assert.equal(ok.tolerance.STANDARD, 1);
  // A bad saved value on the screen side falls back to the default instead of breaking estimates.
  assert.equal(normalizeFactors({ tolerance: { TIGHT: 'x' } }).tolerance.TIGHT, 1.25);
});

test('order entry passes the line unit to the estimate, and the factor routes come before /:id', () => {
  const page = readFileSync(new URL('../../frontend/src/pages/Orders/CSRIntakePage.jsx', import.meta.url), 'utf8');
  assert.match(page, /uom=\{line\.uom\}/);
  const routes = readFileSync(new URL('../src/routes/processingRecipes.js', import.meta.url), 'utf8');
  assert.ok(routes.indexOf("router.put('/time-factors'") < routes.indexOf("router.put('/:id'"));
  assert.ok(routes.indexOf("router.put('/operations/:id'") < routes.indexOf("router.put('/:id'"));
});
