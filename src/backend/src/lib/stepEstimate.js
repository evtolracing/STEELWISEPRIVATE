/**
 * How long one step of a plan should take, for the master schedule (lib/masterSchedule.js).
 *
 * The same arithmetic as an order line's processing estimate (src/frontend/src/services/processingTimeMath.js,
 * whose factors are the shop's to edit under Admin, Processing Recipes, Time factors), applied to a step:
 *   - the active processing recipe for the step's kind of machine (its work center field names the machine kind,
 *     such as SAW or SHEAR) gives set-up minutes and run minutes per piece;
 *   - pieces are the step's own count (details.qty, entered on the plan); with none, one piece, and the estimate
 *     says the count is not known;
 *   - run minutes are scaled by the material, thickness and tolerance factors, the three together capped;
 *   - with no recipe for that kind of machine, the shop's "minutes per unit with no recipe" is used per piece.
 * Pure: tested in test/masterSchedule.test.js. Every figure is marked with where it came from (source):
 *   RECIPE  - from a processing recipe;  TYPICAL - from the shop's no-recipe minutes per unit.
 */
import { TIME_FACTOR_DEFAULTS } from './processingTimeFactors.js';

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** The grade as stock writes it ("304/304L", "AR 500") to the key the factors use, as the order-line estimate does. */
export function gradeKey(grade, material) {
  if (!grade) return null;
  const raw = String(grade).trim();
  if (material[raw] != null) return raw;
  const g = raw.toUpperCase().replace(/\s+/g, '');
  if (material[g] != null) return g;
  if (/^304/.test(g)) return '304-SS';
  if (/^316/.test(g)) return '316-SS';
  if (/^A572/.test(g)) return 'A572-50';
  if (/^T-?1$/.test(g)) return 'T-1';
  if (/^AR-?400/.test(g)) return 'AR400';
  if (/^AR-?500/.test(g)) return 'AR500';
  if (/^A36/.test(g)) return 'A36';
  return g;
}

/** Material x thickness x tolerance, capped, from the shop's factors (saved document or the defaults). */
export function combinedFactor({ grade, thickness, tolerance }, factors = TIME_FACTOR_DEFAULTS) {
  const f = factors && typeof factors === 'object' ? factors : TIME_FACTOR_DEFAULTS;
  const material = f.material || TIME_FACTOR_DEFAULTS.material;
  const key = gradeKey(grade, material);
  const mat = grade ? (material[key] ?? material.DEFAULT ?? 1) : 1;
  const t = Number(thickness);
  const band = Number.isFinite(t) && t > 0 ? (f.thicknessBands || TIME_FACTOR_DEFAULTS.thicknessBands).find((b) => t >= b.min && t < b.max) : null;
  const tolClass = /tight/i.test(String(tolerance || '')) ? 'TIGHT' : /close/i.test(String(tolerance || '')) ? 'CLOSE' : 'STANDARD';
  const tol = (f.tolerance || TIME_FACTOR_DEFAULTS.tolerance)[tolClass] ?? 1;
  const raw = mat * (band ? band.factor : 1) * tol;
  const cap = num(f.maxCombinedFactor, TIME_FACTOR_DEFAULTS.maxCombinedFactor);
  return Math.min(raw, cap > 0 ? cap : raw);
}

/** The active recipe for a kind of machine and division, the newest version first; null when there is none. */
export function recipeFor(recipes, workCenterType, division) {
  const kind = String(workCenterType || '').toUpperCase();
  const fits = (recipes || []).filter((r) => (r.status || 'ACTIVE') === 'ACTIVE' && String(r.workCenter || '').toUpperCase() === kind);
  if (!fits.length) return null;
  const sameDivision = fits.filter((r) => !division || !r.division || r.division === division);
  return (sameDivision.length ? sameDivision : fits).sort((a, b) => num(b.version, 1) - num(a.version, 1))[0];
}

/**
 * The estimate for one step. op: { requiredWorkCenterType, requiredDivision, details: { qty, tolerance } };
 * job: { grade, thickness }. Returns { minutes, source, piecesKnown }.
 */
export function estimateStep(op, job, { recipes = [], factors = TIME_FACTOR_DEFAULTS } = {}) {
  const qty = Number(op?.details?.qty);
  const piecesKnown = Number.isInteger(qty) && qty > 0;
  const pieces = piecesKnown ? qty : 1;
  const factor = combinedFactor({ grade: job?.grade, thickness: job?.thickness, tolerance: op?.details?.tolerance }, factors);
  const recipe = recipeFor(recipes, op?.requiredWorkCenterType, op?.requiredDivision);
  if (recipe) {
    const run = Math.max(num(recipe.runMinutesPerUnit, 0) * pieces * factor, num(recipe.minRunMinutes, 0));
    return { minutes: Math.max(1, Math.round(num(recipe.setupMinutes, 0) + run)), source: 'RECIPE', piecesKnown };
  }
  const per = num(factors?.noRecipeMinutesPerUnit, TIME_FACTOR_DEFAULTS.noRecipeMinutesPerUnit);
  return { minutes: Math.max(1, Math.round(per * pieces * factor)), source: 'TYPICAL', piecesKnown };
}
