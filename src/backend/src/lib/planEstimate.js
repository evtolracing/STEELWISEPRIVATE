/**
 * The time estimate of a plan's steps, as the Plan Job box shows it and as the plan is saved with it. The arithmetic is
 * lib/stepEstimate.js, the same one the master schedule uses, so the minutes a planner sees in Plan Job are the minutes
 * the schedule plans with (until 2026-12-10 the box showed no time at all, and each step got its estimate only later).
 *
 * Each step: the standard (from its recipe, or the shop's typical minutes when no recipe covers its kind of machine),
 * and the planner's own minutes when typed, which then win and are kept (source PLANNER).
 */
import { getSetting } from './settings.js';
import { TIME_FACTOR_KEY } from './processingTimeFactors.js';
import { estimateStep, estimateInputs, readPlannerMinutes } from './stepEstimate.js';

/** Reads what every estimate is made from. */
export function loadEstimateInputs(db) {
  return estimateInputs(db, () => getSetting(TIME_FACTOR_KEY));
}

/**
 * Pure. steps: [{ workCenterType, details, estimatedMinutes }]; material: { grade, thickness, division, lengthIn, widthIn }
 * (the job's size in inches, used for a step that states no length or width of its own).
 * Returns { steps: [{ minutes, source, standard }], totalMinutes } or { error } for a planner's minutes out of range.
 */
export function estimatePlan(steps, material, inputs) {
  const out = [];
  for (const [i, op] of (steps || []).entries()) {
    const own = readPlannerMinutes(op?.estimatedMinutes, `Step ${i + 1}: the estimated minutes`);
    if (own.error) return { error: own.error };
    // A step whose kind of work is not picked yet has no time.
    if (!op?.workCenterType) { out.push({ minutes: 0, source: null, standard: null }); continue; }
    const standard = estimateStep(
      { requiredWorkCenterType: op?.workCenterType, requiredDivision: material?.division || 'METALS', details: op?.details || {} },
      { grade: material?.grade || null, thickness: Number(material?.thickness) || 0, lengthIn: material?.lengthIn ?? null, widthIn: material?.widthIn ?? null },
      inputs,
    );
    out.push(own.value ? { minutes: own.value, source: 'PLANNER', standard } : { minutes: standard.minutes, source: standard.source, standard });
  }
  return { steps: out, totalMinutes: out.reduce((sum, s) => sum + s.minutes, 0) };
}
