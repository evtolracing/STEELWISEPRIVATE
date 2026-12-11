/**
 * Measured times: how long finished steps really took against the estimate each one carried, by kind of machine.
 * This is what tells a shop whether a processing recipe's minutes are right, and by how much to change them
 * (owner, 2026-12-10: the estimates must "work together" with the floor; until then nothing compared the two).
 *
 * Nothing here changes a recipe: the screen shows the comparison and a suggested run time, and a person decides.
 * Pure: tested in test/planEstimate.test.js.
 */
import { recipeFor } from './stepEstimate.js';

/** Fewer finished steps than this say too little to judge a recipe by. */
export const MIN_MEASURED_STEPS = 5;
/** Within this share of the estimate, a recipe is on target. */
export const ON_TARGET = 0.15;

export function median(values) {
  const list = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!list.length) return null;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

const round = (v, places = 2) => (v == null ? null : Math.round(v * 10 ** places) / 10 ** places);

/**
 * steps: finished steps [{ kind, division, estimatedMinutes, estimateSource, workedMinutes, pieces }], where pieces is
 * the step's own count or null. recipes: active recipes. labels: { [kindId]: name }. kinds: every kind of machine the
 * shop has, so one with no finished step is still listed.
 * Returns one row per kind: {
 *   kind, label, recipe: { id, code, name, setupMinutes, runMinutesPerUnit } | null,
 *   finished: steps finished with time recorded, compared: those that carried a recipe's estimate,
 *   medianMinutes: median time recorded, ratio: median of time recorded / estimate (1.2 = took 20% longer),
 *   verdict: 'NO_RECIPE' | 'TOO_FEW' | 'ON_TARGET' | 'SLOWER' | 'FASTER',
 *   suggestedRunMinutesPerUnit: the recipe's run time scaled to what was measured (only when SLOWER or FASTER),
 *   medianMinutesPerPiece: for a kind with no recipe, the median time per piece of steps whose pieces are known }
 */
export function measuredTimes(steps = [], { recipes = [], labels = {}, kinds = [] } = {}) {
  const byKind = new Map();
  const rowOf = (kind, division) => {
    if (!byKind.has(kind)) byKind.set(kind, { kind, division: division || null, all: [] });
    return byKind.get(kind);
  };
  for (const k of kinds) rowOf(String(k));
  for (const s of steps) {
    const worked = Number(s?.workedMinutes);
    if (!s?.kind || !(worked >= 1)) continue;
    rowOf(String(s.kind), s.division).all.push({ ...s, workedMinutes: worked });
  }
  const rows = [];
  for (const { kind, division, all } of byKind.values()) {
    const recipe = recipeFor(recipes, kind, division, labels[kind] || '');
    const compared = all.filter((s) => s.estimateSource === 'RECIPE' && Number(s.estimatedMinutes) > 0);
    const row = {
      kind, label: labels[kind] || kind,
      recipe: recipe ? { id: recipe.id || null, code: recipe.code || null, name: recipe.name || null, setupMinutes: Number(recipe.setupMinutes) || 0, runMinutesPerUnit: Number(recipe.runMinutesPerUnit) || 0 } : null,
      finished: all.length, compared: compared.length,
      medianMinutes: round(median(all.map((s) => s.workedMinutes)), 0),
      ratio: null, verdict: 'TOO_FEW', suggestedRunMinutesPerUnit: null, medianMinutesPerPiece: null,
    };
    if (!recipe) {
      row.verdict = 'NO_RECIPE';
      const perPiece = all.filter((s) => Number(s.pieces) > 0).map((s) => s.workedMinutes / Number(s.pieces));
      if (perPiece.length >= MIN_MEASURED_STEPS) row.medianMinutesPerPiece = round(median(perPiece));
    } else if (compared.length >= MIN_MEASURED_STEPS) {
      row.ratio = round(median(compared.map((s) => s.workedMinutes / Number(s.estimatedMinutes))));
      row.verdict = row.ratio > 1 + ON_TARGET ? 'SLOWER' : row.ratio < 1 - ON_TARGET ? 'FASTER' : 'ON_TARGET';
      if (row.verdict !== 'ON_TARGET' && row.recipe.runMinutesPerUnit > 0) {
        // Set-up is taken as the recipe says, and the run part of each step is compared with the run part of its estimate.
        const setup = row.recipe.setupMinutes;
        const runScale = median(compared.filter((s) => Number(s.estimatedMinutes) > setup).map((s) => Math.max(0.1, s.workedMinutes - setup) / (Number(s.estimatedMinutes) - setup)));
        row.suggestedRunMinutesPerUnit = round(Math.max(0.0001, row.recipe.runMinutesPerUnit * (runScale ?? row.ratio)), 4);
      }
    }
    rows.push(row);
  }
  return rows.sort((a, b) => b.finished - a.finished || a.label.localeCompare(b.label));
}
