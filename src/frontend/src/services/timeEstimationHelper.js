/**
 * timeEstimationHelper.js — Utility for calculating processing time estimates.
 *
 * Bridges the gap between:
 *   - intakeProcessingApi operations (order intake / CSR / POS)
 *   - processingRecipesApi recipes (standards library)
 *   - promiseApi capacity risk scoring
 *
 * Provides a unified interface for any part of the app to ask:
 *   "Given these processing steps on this material, how long will it take?"
 */

import {
  OPERATION_TYPE,
  findMatchingRecipe,
  estimateRecipeTime,
  estimateRoutingTime,
  estimateForPromise,
  formatMinutes,
  getThicknessFactor,
  getMaterialFactor,
  TOLERANCE_MULTIPLIER,
  TOLERANCE_CLASS,
  THICKNESS_BANDS,
  MATERIAL_MODIFIERS,
} from './processingRecipesApi'

import { estimateLine } from './processingTimeMath'
import { getRecipeCache, getTimeFactors } from './processingRecipesApi'

/**
 * Estimate total processing time for an array of intake processing steps
 * (the shape that comes from ProcessingMenuBuilder / intakeProcessingApi).
 * The arithmetic is in processingTimeMath.js (estimateLine).
 *
 * @param {Array} intakeSteps - Steps from order line: [{ code, type, params, estimatedMinutes, machines }]
 * @param {Object} context - { materialGrade, thickness, toleranceClass, division, qty, uom, form }
 *   qty counts pieces only when uom is a piece unit (EA, PC, ...) or not given.
 * @returns {{ steps, totalMinutes, totalHours, formattedTotal, capacityRisk, usingRecipeStandards, pieceCountKnown, pieces }}
 */
export function estimateFromIntakeSteps(intakeSteps = [], context = {}) {
  const est = estimateLine(intakeSteps, { toleranceClass: TOLERANCE_CLASS.STANDARD, ...context }, { recipes: getRecipeCache(), factors: getTimeFactors() })
  return { ...est, formattedTotal: formatMinutes(est.totalMinutes) }
}

/**
 * Build a promise-compatible items summary from order lines.
 * Enhanced version that uses recipe time standards instead of step count.
 *
 * @param {Array} orderLines - [{ qty, weight, processes: [...], productGrade, thickness }]
 * @param {string} division
 * @returns {{ totalQty: number, totalWeight: number, processingStepsCount: number, estimatedProcessingMinutes: number, estimatedProcessingHours: number, capacityRisk: string }}
 */
export function buildItemsSummary(orderLines = [], division = 'METALS') {
  let totalQty = 0
  let totalWeight = 0
  let processingStepsCount = 0
  let totalEstMinutes = 0

  orderLines.forEach(line => {
    totalQty += line.qty || 0
    totalWeight += line.weight || line.totalWeight || 0
    const steps = line.processes || line.processingSteps || []
    processingStepsCount += steps.length

    if (steps.length > 0) {
      const est = estimateFromIntakeSteps(steps, {
        materialGrade: line.productGrade || line.grade || line.materialGrade,
        thickness: line.thickness,
        division,
        qty: line.qty || 1,
        uom: line.uom,
        form: line.form,
      })
      totalEstMinutes += est.totalMinutes
    }
  })

  const totalHours = +(totalEstMinutes / 60).toFixed(1)
  let capacityRisk = 'LOW'
  if (totalHours > 8) capacityRisk = 'HIGH'
  else if (totalHours > 4) capacityRisk = 'MEDIUM'

  return {
    totalQty,
    totalWeight,
    processingStepsCount,
    estimatedProcessingMinutes: totalEstMinutes,
    estimatedProcessingHours: totalHours,
    capacityRisk,
  }
}

/**
 * Quick estimate for a single operation type (for ecommerce preview).
 *
 * @param {string} operationType - CUT, FORM, MACHINE, FINISH
 * @param {Object} context - { materialGrade, thickness, division, unitCount, toleranceClass }
 * @returns {{ totalMinutes: number, formattedTime: string, recipeName: string, breakdown: Object } | null}
 */
export function quickEstimate(operationType, context = {}) {
  const {
    materialGrade = null,
    thickness = null,
    division = 'METALS',
    unitCount = 1,
    toleranceClass = TOLERANCE_CLASS.STANDARD,
    form = null,
  } = context

  const recipe = findMatchingRecipe({ operationType, division, materialGrade, form, thickness })
  if (!recipe) return null

  const est = estimateRecipeTime({ recipe, unitCount, materialGrade, thickness, toleranceClass })
  return {
    totalMinutes: est.totalMinutes,
    formattedTime: formatMinutes(est.totalMinutes),
    recipeName: recipe.name,
    recipeCode: recipe.code,
    breakdown: est,
  }
}

// ─── RE-EXPORTS for convenience ──────────────────────────────────────────────

export {
  OPERATION_TYPE,
  TOLERANCE_CLASS,
  TOLERANCE_MULTIPLIER,
  THICKNESS_BANDS,
  MATERIAL_MODIFIERS,
  formatMinutes,
  getThicknessFactor,
  getMaterialFactor,
  findMatchingRecipe,
  estimateRecipeTime,
  estimateRoutingTime,
  estimateForPromise,
}
