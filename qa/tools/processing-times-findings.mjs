// Processing run-time estimates (Eli, 2026-12-07: "the manufacturing times are very high, how are they calculated").
// Adds the findings of that trace to findings.json with their fix and the check that fails without it.
// Safe to run again: an entry already present is replaced, never duplicated. No other finding is touched.
//   node qa/tools/processing-times-findings.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILE = path.join(root, 'qa/enterprise-excellence/findings.json');
const reg = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const TEST = 'src/backend/test/processingTimes.test.js';
const base = { discovered: '2026-12-07', source: 'qa/phase-reports/processing-times-2026-12-07.md', module: 'Order entry and processing recipes', workflow: 'Order entry, processing time estimate', phase: 'Processing times, 2026-12-07', dependencies: '' };

const found = [
  { id: 'AB-001', severity: 'P1', category: 'Wrong calculation',
    where: 'services/timeEstimationHelper.js (estimateFromIntakeSteps, extractUnitCount); CSR Intake line items',
    actual: 'The line quantity was used as the number of pieces whatever its unit. Material lines default to pounds, so 2,000 LB with one saw cut was timed as 2,000 cuts (about 166 hours); with no recipe, 15 to 60 minutes a piece times the pounds',
    expected: 'Pieces are taken from the quantity only when the line counts pieces; otherwise the estimate says the count is not known',
    impact: 'Every processing estimate on a line sold by weight or length was many times too high, and capacity risk showed HIGH',
    correction: 'processingTimeMath.js piecesOf(): pieces only for EA, PC, PCS, PCE, EACH, SET, KIT or no unit. Order entry passes the line unit. The estimate says when the piece count is not known',
    requiredTests: `${TEST} "a line sold by the pound is not timed as that many pieces"` },
  { id: 'AB-002', severity: 'P2', category: 'Unrealistic defaults',
    where: 'seeds/demo/processingRecipes.js, seeds/demo/intakeSetup.js; live ProcessingRecipe and ProcessingOperation rows',
    actual: 'Demo time standards several times typical: 6 min per press brake bend, 4 min per drilled hole, 20 min per square foot ground, 8 min per plasma unit, 5 min per deburr; per-process minutes of 15 (saw), 30 (plasma), 45 (roll), 60 (grind)',
    expected: 'Typical steel service center figures, editable by the shop',
    impact: 'Estimates and the order-entry "~N min" figures far above real shop times',
    correction: 'New figures in the seeds and in migration 20261207040000_realistic_processing_times, which changes a row only while it still holds the old demo figures',
    requiredTests: `${TEST} "the shipped recipe times are within typical service center ranges" and "the database update changes only rows still on the old demo figures"; SQL Editor file run twice on a copy` },
  { id: 'AB-003', severity: 'P2', category: 'Wrong calculation',
    where: 'services/processingRecipesApi.js (estimateRecipeTime, MATERIAL_MODIFIERS, THICKNESS_BANDS, TOLERANCE_MULTIPLIER)',
    actual: 'Material (up to x1.7), thickness (up to x2.0) and tolerance (up to x1.6) factors stacked without a limit (up to x5.4) and the material factor also multiplied set-up. They were written into the code with no screen to change them',
    expected: 'Moderate factors, set-up not multiplied, a cap on the three together, editable by the shop',
    impact: 'Thick, tight-tolerance or stainless work estimated several times too long, with no way for the shop to correct it',
    correction: 'Factors saved as the setting processing.timeFactors (lib/processingTimeFactors.js, checked on save, audit logged), edited under Admin > Processing Recipes > Time factors; capped together at x2.0 by default; set-up not multiplied',
    requiredTests: `${TEST} "material, thickness and tolerance together are capped" and "saved factors are checked"; qa/sim/ui-processing-times.cjs (10 checks)` },
  { id: 'AB-004', severity: 'P3', category: 'Wrong calculation',
    where: 'services/processingRecipesApi.js findMatchingRecipe; timeEstimationHelper.js extractUnitCount',
    actual: 'A step took any recipe of the same operation type (a plasma step could be timed as a saw cut, a grind as a deburr). Machine minutes typed on a CNC route step were treated as a count and multiplied by 10 min each (40 min became 400). Bends and holes per piece were not multiplied by the pieces',
    expected: 'Each process uses its own recipe; typed machine minutes are the run time; per-piece counts scale with pieces',
    impact: 'Estimates for the wrong machine, or ten times too long for routed parts',
    correction: 'Recipe matched to the process by code or work center first; machine minutes used as entered; bends, holes, cut length and area are per piece',
    requiredTests: `${TEST} "each process uses its own recipe", "machine minutes entered on a step are the run time", "bends and holes entered per piece are multiplied"` },
];

for (const f of found) {
  const entry = {
    ...base, ...f, evidence: f.where, cause: '', status: 'VERIFIED FIXED',
    statusNote: 'Fixed on branch claude/project-thread-8xhzxv (2026-12-07). Not merged; the database update is the owner\'s to apply.',
    verification: f.requiredTests,
  };
  const i = reg.findings.findIndex((x) => x.id === f.id);
  if (i >= 0) reg.findings[i] = entry; else reg.findings.push(entry);
}
fs.writeFileSync(FILE, `${JSON.stringify(reg, null, 1)}\n`);
console.log(`${found.length} processing time findings recorded; ${reg.findings.length} findings in all`);
