/**
 * Run times count the size of the piece, with every size in inches (owner, 2026-12-11: "I increase size of the pieces
 * the run time doesn't change"; "it should be square inches on smaller pieces"; "shouldn't we make it all the same unit
 * of measurement such as sq inches"). Until then length and width were never read by any estimate. Each test here
 * fails on the code before that change.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { estimateStep, recipeMeasure, perRecipeUnit, pieceSize, sizeFactor, unitsPerPiece, defaultCutInches } from '../src/lib/stepEstimate.js';
import { estimatePlan } from '../src/lib/planEstimate.js';
import { TIME_FACTOR_DEFAULTS, readTimeFactors } from '../src/lib/processingTimeFactors.js';
import { measuredTimes } from '../src/lib/measuredTimes.js';
import { estimateLine, normalizeFactors, toInches, DEFAULT_TIME_FACTORS } from '../../frontend/src/services/processingTimeMath.js';
import { sizeText, standardText } from '../../frontend/src/components/jobs/planTime.js';

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SAW = { id: 'r-saw', code: 'SAW-STD', name: 'Saw', operationType: 'CUT', workCenter: 'SAW', division: 'METALS', setupMinutes: 5, runMinutesPerUnit: 2.5, minRunMinutes: 0, priceUnit: 'CUT', status: 'ACTIVE', version: 1 };
const PLASMA = { id: 'r-pl', code: 'PLASMA-STD', name: 'Plasma', operationType: 'CUT', workCenter: 'PLASMA', division: 'METALS', setupMinutes: 10, runMinutesPerUnit: 0.0208, minRunMinutes: 0, priceUnit: 'IN', status: 'ACTIVE', version: 1 };
const GRIND = { id: 'r-gr', code: 'GRIND-STD', name: 'Grind', operationType: 'FINISH', workCenter: 'GRINDER', division: 'METALS', setupMinutes: 15, runMinutesPerUnit: 0.0417, minRunMinutes: 0, priceUnit: 'SQIN', status: 'ACTIVE', version: 1 };
const inputs = { recipes: [SAW, PLASMA, GRIND], factors: TIME_FACTOR_DEFAULTS, labels: {} };
const step = (kind, details) => estimateStep({ requiredWorkCenterType: kind, requiredDivision: 'METALS', details }, { grade: 'A36', thickness: 0.75 }, inputs);

test('a bigger piece takes longer on work timed per piece or cut (size factor of its square inches)', () => {
  const small = step('SAW', { qty: 10, lengthIn: 10, widthIn: 10 });
  const sheet = step('SAW', { qty: 10, lengthIn: 96, widthIn: 48 });
  const huge = step('SAW', { qty: 10, lengthIn: 240, widthIn: 96 });
  assert.ok(small.minutes < sheet.minutes && sheet.minutes < huge.minutes, `${small.minutes} < ${sheet.minutes} < ${huge.minutes}`);
  assert.equal(small.areaSqIn, 100);
  assert.equal(small.sizeFactor, 0.9);
  assert.equal(sheet.sizeFactor, 1.3, 'a 4 x 8 sheet is 4,608 sq in, the start of the very large band');
});

test('the size bands are in square inches, and a piece with no size stated is x1', () => {
  assert.equal(sizeFactor(100), 0.9, 'under 144 sq in is small');
  assert.equal(sizeFactor(144), 1.0);
  assert.equal(sizeFactor(4607), 1.15);
  assert.equal(sizeFactor(4608), 1.3);
  assert.equal(sizeFactor(1e9), 1.5, 'past the last band uses the last band');
  assert.equal(sizeFactor(null), 1);
  assert.equal(step('SAW', { qty: 10 }).sizeFactor, 1);
  assert.equal(step('SAW', { qty: 10 }).minutes, 30, 'no size: the same 5 + 10 x 2.5 as before');
});

test('plasma and laser are timed on the inches of cut around the piece', () => {
  const e = step('PLASMA', { qty: 4, lengthIn: 12, widthIn: 6 });
  assert.equal(e.measure, 'CUT_IN');
  assert.equal(e.units, 144, '4 pieces x 2 x (12 + 6) = 144 inches of cut');
  assert.equal(e.minutes, Math.round(10 + 0.0208 * 144));
  const bigger = step('PLASMA', { qty: 4, lengthIn: 48, widthIn: 24 });
  assert.ok(bigger.minutes > e.minutes);
  const none = step('PLASMA', { qty: 4 });
  assert.equal(none.units, 4 * 48, 'no size: the shop\'s inches of cut a piece (48)');
  assert.equal(none.sizeKnown, false);
});

test('grinding is timed on square inches, so a small piece is timed exactly', () => {
  const tiny = step('GRINDER', { qty: 10, lengthIn: 6, widthIn: 6 });
  assert.equal(tiny.measure, 'AREA_SQIN');
  assert.equal(tiny.units, 360, '10 pieces x 36 sq in');
  assert.equal(tiny.minutes, Math.round(15 + 0.0417 * 360));
  const plate = step('GRINDER', { qty: 10, lengthIn: 24, widthIn: 24 });
  assert.ok(plate.minutes > tiny.minutes + 100, `${plate.minutes} vs ${tiny.minutes}`);
});

test('recipes saved in feet or square feet are read in inches until the update converts them', () => {
  assert.equal(recipeMeasure({ priceUnit: 'IN' }), 'CUT_IN');
  assert.equal(recipeMeasure({ priceUnit: 'FT' }), 'CUT_IN');
  assert.equal(recipeMeasure({ priceUnit: 'SQIN' }), 'AREA_SQIN');
  assert.equal(recipeMeasure({ priceUnit: 'SQFT' }), 'AREA_SQIN');
  assert.equal(recipeMeasure({ priceUnit: 'BEND' }), 'PIECE');
  assert.equal(perRecipeUnit({ priceUnit: 'SQFT' }), 1 / 144);
  assert.equal(perRecipeUnit({ priceUnit: 'FT' }), 1 / 12);
  const oldGrind = { ...GRIND, id: 'old', runMinutesPerUnit: 6, priceUnit: 'SQFT' };
  const e = estimateStep({ requiredWorkCenterType: 'GRINDER', details: { qty: 1, lengthIn: 24, widthIn: 12 } }, { grade: 'A36', thickness: 0.75 }, { recipes: [oldGrind] });
  assert.equal(e.minutes, 15 + 12, '2 sq ft at 6 min a sq ft');
});

test('the step\'s own length and width win over the job\'s, side by side', () => {
  assert.deepEqual(pieceSize({ lengthIn: 30 }, { lengthIn: 96, widthIn: 48 }), { lengthIn: 30, widthIn: 48, areaSqIn: 1440 });
  assert.deepEqual(pieceSize({}, {}), { lengthIn: null, widthIn: null, areaSqIn: null });
  const e = estimateStep({ requiredWorkCenterType: 'SAW', details: { qty: 2, lengthIn: 6 } }, { grade: 'A36', thickness: 0.75, lengthIn: 96, widthIn: 4 }, inputs);
  assert.equal(e.areaSqIn, 24, 'a 6" cut length off 4" wide bar');
  const plan = estimatePlan([{ workCenterType: 'SAW', details: { qty: 2 } }], { grade: 'A36', thickness: 0.75, lengthIn: 240, widthIn: 96 }, inputs);
  assert.equal(plan.steps[0].standard.sizeFactor, 1.5, 'Plan Job passes the job\'s size to the estimate');
});

test('the order-line estimate uses the same size rule as Plan Job and the schedule', () => {
  const kinds = [['SAW', 'CUT'], ['PLASMA', 'CUT'], ['GRINDER', 'FINISH']];
  for (const [kind, type] of kinds) {
    for (const [L, W] of [[6, 6], [12, 6], [48, 24], [96, 48], [240, 96], [null, null]]) {
      const server = estimateStep({ requiredWorkCenterType: kind, requiredDivision: 'METALS', details: { qty: 5, lengthIn: L, widthIn: W } }, { grade: 'A36', thickness: 0.75 }, inputs);
      const recipe = inputs.recipes.find((r) => r.workCenter === kind);
      const line = estimateLine([{ code: recipe.code.replace(/-STD$/, ''), type, machines: [] }], { division: 'METALS', qty: 5, uom: 'EA', materialGrade: 'A36', thickness: 0.75, lengthIn: L, widthIn: W }, { recipes: [{ ...recipe, applicableMaterials: [], applicableForms: [], thicknessMin: 0, thicknessMax: 99 }], factors: DEFAULT_TIME_FACTORS });
      assert.ok(Math.abs(line.totalMinutes - server.minutes) <= 1, `${kind} ${L}x${W}: order line ${line.totalMinutes}, plan ${server.minutes}`);
    }
  }
  assert.equal(toInches(2, 'ft'), 24);
  assert.equal(toInches(254, 'mm'), 10);
  assert.equal(toInches('', 'in'), null);
});

test('the time factors carry size bands, and inches of cut (a document saved in feet is read in inches)', () => {
  assert.deepEqual(readTimeFactors({}).data.sizeBands, TIME_FACTOR_DEFAULTS.sizeBands);
  assert.equal(readTimeFactors({ defaultCutFeetPerPiece: 5 }).data.defaultCutInchesPerPiece, 60);
  assert.equal(readTimeFactors({}).data.defaultCutInchesPerPiece, 48);
  assert.equal(defaultCutInches({ defaultCutFeetPerPiece: 3 }), 36);
  assert.equal(normalizeFactors({ defaultCutFeetPerPiece: 3 }).defaultCutInchesPerPiece, 36);
  assert.match(readTimeFactors({ sizeBands: [{ min: 0, max: 100, factor: 1 }, { min: 50, max: 200, factor: 1.2 }] }).error, /Size bands must not overlap/);
  assert.match(readTimeFactors({ sizeBands: [{ min: 0, max: 100, factor: 9 }] }).error, /size band 1/);
  const saved = readTimeFactors({ sizeBands: [{ min: 0, max: 500, label: 'Any', factor: 1.2 }] }).data;
  assert.equal(unitsPerPiece('PIECE', { areaSqIn: 100 }, saved).sizeFactor, 1.2, 'the shop\'s own bands are used');
});

test('Plan Job says what the size did, in inches', () => {
  const e = step('SAW', { qty: 10, lengthIn: 96, widthIn: 24 });
  assert.equal(sizeText(e), '96 x 24 in, 2,304 sq in a piece, size factor x1.15');
  assert.match(standardText(e), /^Standard \d+ min: 5 set-up \+ \d+ run for 10 pieces, 96 x 24 in, 2,304 sq in a piece, size factor x1\.15, recipe SAW-STD\.$/);
  assert.equal(sizeText(step('PLASMA', { qty: 1, lengthIn: 12, widthIn: 6 })), '12 x 6 in, 36 in of cut a piece');
  assert.equal(sizeText(step('GRINDER', { qty: 2, lengthIn: 6, widthIn: 6 })), '6 x 6 in, 36 sq in a piece');
  assert.match(sizeText(step('SAW', { qty: 1 })), /size not stated/);
});

test('every place that times a step passes the size, and Plan Job re-times on a size change', () => {
  const dialog = src('../../frontend/src/components/jobs/JobPlanningDialog.jsx');
  assert.match(dialog, /const timedKey = JSON\.stringify\(\[operations\.map\(\(op\) => \[op\.workCenterType, op\.details\?\.qty, op\.details\?\.lengthIn, op\.details\?\.widthIn,[^\n]*widthIn, lengthIn, division\]\)/);
  assert.match(dialog, /widthIn: widthIn \? parseFloat\(widthIn\) : undefined, lengthIn: lengthIn \? parseFloat\(lengthIn\) : undefined,\n      \}, \{ signal: stop\.signal \}\)/);
  assert.match(src('../src/lib/masterScheduleRun.js'), /estimateStep\(op, \{ grade: dj\.grade, thickness: Number\(dj\.thickness \|\| 0\), lengthIn: dj\.job\?\.lengthIn/);
  assert.match(src('../src/routes/jobs.js'), /lengthIn: size\(lengthIn, onFile\.lengthIn\), widthIn: size\(widthIn, onFile\.widthIn\)/);
  assert.match(src('../src/lib/templatePlan.js'), /lengthIn: Number\(known\.lengthIn\) > 0/);
  assert.match(src('../src/lib/stepEstimate.js'), /priceUnit: true/, 'the recipe\'s unit is read');
});

test('the update turns feet and square feet into inches once, inches before feet', () => {
  const sql = src('../prisma/migrations/20261211090000_processing_units_inches/migration.sql');
  assert.match(sql, /IF NOT EXISTS \(SELECT 1 FROM "AppSetting" WHERE "key" = 'processing\.unitsInInches'\)/);
  const inAt = sql.indexOf(`WHERE upper("priceUnit") = 'IN'`);
  const ftAt = sql.indexOf(`WHERE upper("priceUnit") = 'FT'`);
  assert.ok(inAt > 0 && ftAt > inAt, 'IN recipes are converted before FT ones become IN');
  assert.match(sql, /"priceUnit" = 'SQIN', "runMinutesPerUnit" = "runMinutesPerUnit" \/ 144\.0, "pricePerUnit" = "pricePerUnit" \/ 144/);
  assert.match(src('../prisma/upgrades/sql-editor/20261211090000_processing_units_inches.sql'), /processing\.unitsInInches/);
});

test('a run time suggested from the floor keeps small per-inch figures', () => {
  const steps = Array.from({ length: 6 }, () => ({ kind: 'PLASMA', division: 'METALS', estimatedMinutes: 20, estimateSource: 'RECIPE', workedMinutes: 30, pieces: 1 }));
  const [row] = measuredTimes(steps, { recipes: [PLASMA], kinds: ['PLASMA'] });
  assert.equal(row.verdict, 'SLOWER');
  assert.ok(row.suggestedRunMinutesPerUnit > 0.0208 && row.suggestedRunMinutesPerUnit < 0.1, String(row.suggestedRunMinutesPerUnit));
  assert.notEqual(row.suggestedRunMinutesPerUnit, 0.04, 'not rounded to two places');
});
