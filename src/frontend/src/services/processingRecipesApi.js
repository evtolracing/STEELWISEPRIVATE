/**
 * processingRecipesApi.js — Processing Recipes & Time Standards Library.
 *
 * Replaces tribal knowledge with editable processing time standards.
 *
 * Recipe Structure:
 *   - Operation type (CUT, FORM, MACHINE, FINISH, HEAT_TREAT, INSPECT)
 *   - Base time (setup + per-unit run time)
 *   - Modifiers (material grade, tolerance class, thickness range)
 *   - Work center assignment
 *
 * Used by:
 *   - Scheduling (total estimated hours per job)
 *   - Promise evaluation (capacity risk scoring)
 *   - Order intake (time preview for CSRs)
 *   - E-commerce (processing time preview for customers)
 *
 * Permission model:
 *   CSR      — read only (view estimates)
 *   MANAGER  — full CRUD on recipes
 *   ADMIN    — full CRUD + publish/deprecate
 *
 * Backed by /api/processing-recipes.
 */

import {
  DEFAULT_TIME_FACTORS,
  normalizeFactors,
  getMaterialFactor as materialFactorOf,
  getThicknessFactor as thicknessFactorOf,
  estimateRecipeTime as estimateRecipeTimeWith,
  findMatchingRecipe as findMatchingRecipeIn,
  riskOf,
} from './processingTimeMath'

const API_BASE = import.meta.env.VITE_API_URL || '/api'

// ─── ENUMS ───────────────────────────────────────────────────────────────────

export const OPERATION_TYPE = {
  CUT:        'CUT',
  FORM:       'FORM',
  MACHINE:    'MACHINE',
  FINISH:     'FINISH',
  HEAT_TREAT: 'HEAT_TREAT',
  INSPECT:    'INSPECT',
}

export const OPERATION_TYPE_LABELS = {
  [OPERATION_TYPE.CUT]:        'Cutting',
  [OPERATION_TYPE.FORM]:       'Forming',
  [OPERATION_TYPE.MACHINE]:    'Machining',
  [OPERATION_TYPE.FINISH]:     'Finishing',
  [OPERATION_TYPE.HEAT_TREAT]: 'Heat Treatment',
  [OPERATION_TYPE.INSPECT]:    'Inspection',
}

export const RECIPE_STATUS = {
  DRAFT:      'DRAFT',
  ACTIVE:     'ACTIVE',
  DEPRECATED: 'DEPRECATED',
}

export const TOLERANCE_CLASS = {
  STANDARD: 'STANDARD',
  CLOSE:    'CLOSE',
  TIGHT:    'TIGHT',
}

// The factors' defaults live in processingTimeMath.js; the shop's saved values are loaded below.
export const TOLERANCE_MULTIPLIER = DEFAULT_TIME_FACTORS.tolerance

/** Material grade difficulty factors (1.0 = baseline mild steel), as shipped. Use getTimeFactors() for the shop's own. */
export const MATERIAL_MODIFIERS = DEFAULT_TIME_FACTORS.material

/** Thickness band factors, as shipped. Use getTimeFactors() for the shop's own. */
export const THICKNESS_BANDS = DEFAULT_TIME_FACTORS.thicknessBands

// ─── RECIPE CACHE ────────────────────────────────────────────────────────────
// The time estimators below are synchronous, so they read active recipes from
// a cache that loads from the backend when this module is first used and is
// refreshed by every recipe list or change. Until it loads, estimates fall
// back to defaults.

let recipeCache = []
let cachePromise = null
let timeFactors = normalizeFactors(null)
let factorsPromise = null

async function fetchJson(url, options, message) {
  const res = await fetch(url, options)
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || message)
  return res.json()
}

/** Reload the active-recipe cache used by the estimators. */
export function refreshRecipeCache() {
  cachePromise = fetchJson(`${API_BASE}/processing-recipes?status=ACTIVE`, undefined, 'Failed to load recipes')
    .then(res => { recipeCache = res.data || []; return recipeCache })
    .catch(() => recipeCache)
  return cachePromise
}

/** Reload the shop's time factors (material, thickness, tolerance) used by the estimators. */
export function refreshTimeFactors() {
  factorsPromise = fetchJson(`${API_BASE}/processing-recipes/time-factors`, undefined, 'Failed to load time factors')
    .then(res => { timeFactors = normalizeFactors(res.data); return timeFactors })
    .catch(() => timeFactors)
  return factorsPromise
}

/** Resolves once the recipe cache and the time factors have loaded (for callers that can wait). */
export function recipesReady() {
  return Promise.all([cachePromise || refreshRecipeCache(), factorsPromise || refreshTimeFactors()]).then(([r]) => r)
}

/** The recipes and factors the estimators use right now. */
export function getRecipeCache() { return recipeCache }
export function getTimeFactors() { return timeFactors }

if (typeof window !== 'undefined') { refreshRecipeCache(); refreshTimeFactors() }

const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

// ─── CRUD ────────────────────────────────────────────────────────────────────

/** List all recipes with optional filters */
export async function listRecipes({ division, operationType, status, search } = {}) {
  const params = new URLSearchParams()
  if (division) params.set('division', division)
  if (operationType) params.set('operationType', operationType)
  if (status) params.set('status', status)
  if (search) params.set('search', search)
  return fetchJson(`${API_BASE}/processing-recipes?${params}`, undefined, 'Failed to list recipes')
}

/** Get a single recipe by ID */
export async function getRecipe(id) {
  return fetchJson(`${API_BASE}/processing-recipes/${encodeURIComponent(id)}`, undefined, 'Failed to get recipe')
}

/** Create a new recipe (starts as DRAFT) */
export async function createRecipe(payload) {
  const res = await fetchJson(`${API_BASE}/processing-recipes`, json('POST', payload), 'Failed to create recipe')
  refreshRecipeCache()
  return res
}

/** Update an existing recipe (bumps its version) */
export async function updateRecipe(id, payload) {
  const res = await fetchJson(`${API_BASE}/processing-recipes/${encodeURIComponent(id)}`, json('PUT', payload), 'Failed to update recipe')
  refreshRecipeCache()
  return res
}

/** Delete a recipe (soft — sets status to DEPRECATED) */
export async function deleteRecipe(id) {
  const res = await fetchJson(`${API_BASE}/processing-recipes/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Failed to delete recipe')
  refreshRecipeCache()
  return res
}

/** Activate a draft recipe */
export async function activateRecipe(id) {
  const res = await fetchJson(`${API_BASE}/processing-recipes/${encodeURIComponent(id)}/activate`, { method: 'POST' }, 'Failed to activate recipe')
  refreshRecipeCache()
  return res
}

/** List routing templates (each step carries its recipe) */
export async function listRoutingTemplates({ division } = {}) {
  const params = division ? `?division=${encodeURIComponent(division)}` : ''
  return fetchJson(`${API_BASE}/processing-recipes/routing-templates${params}`, undefined, 'Failed to list routing templates')
}

/** Finished steps against their estimates, by kind of machine: { data: rows, days, steps } */
export async function getMeasuredTimes(days = 90) {
  return fetchJson(`${API_BASE}/processing-recipes/measured?days=${encodeURIComponent(days)}`, undefined, 'Failed to load measured times')
}

/** Get the shop's time factors: { data, defaults, isDefault } */
export async function getTimeFactorsSetting() {
  return fetchJson(`${API_BASE}/processing-recipes/time-factors`, undefined, 'Failed to load time factors')
}

/** Save the shop's time factors; returns the saved values. */
export async function saveTimeFactors(payload) {
  const res = await fetchJson(`${API_BASE}/processing-recipes/time-factors`, json('PUT', payload), 'Failed to save time factors')
  timeFactors = normalizeFactors(res.data)
  return res
}

/** The processes offered at order entry, with their minutes each. */
export async function listProcessMinutes() {
  return fetchJson(`${API_BASE}/processing-recipes/operations`, undefined, 'Failed to load processes')
}

/** Change a process's minutes each (used when no recipe fits it). */
export async function updateProcessMinutes(id, estimatedMinutes) {
  return fetchJson(`${API_BASE}/processing-recipes/operations/${encodeURIComponent(id)}`, json('PUT', { estimatedMinutes }), 'Failed to save minutes')
}

// ─── TIME ESTIMATION ENGINE ──────────────────────────────────────────────────

/** Thickness band factor for a thickness in inches, from the shop's factors. */
export function getThicknessFactor(thickness) {
  return thicknessFactorOf(thickness, timeFactors)
}

/** Material difficulty factor for a grade, from the shop's factors. */
export function getMaterialFactor(grade) {
  return materialFactorOf(grade, timeFactors)
}

/**
 * Estimate processing time for a single recipe + parameters (see processingTimeMath.js).
 * @returns {{ setupMinutes: number, runMinutes: number, totalMinutes: number, factors: Object }}
 */
export function estimateRecipeTime(params) {
  return estimateRecipeTimeWith({ ...params, factors: timeFactors })
}

/**
 * Estimate total time for a sequence of processing steps (routing).
 *
 * @param {Array} steps - Array of { recipe, unitCount, materialGrade, thickness, toleranceClass }
 * @returns {{ steps: Array, totalSetupMinutes: number, totalRunMinutes: number, totalMinutes: number, formattedTotal: string }}
 */
export function estimateRoutingTime(steps = []) {
  let totalSetup = 0
  let totalRun = 0
  const detailed = steps.map((step, i) => {
    const est = estimateRecipeTime(step)
    totalSetup += est.setupMinutes
    totalRun += est.runMinutes
    return {
      seq: i + 1,
      recipeName: step.recipe?.name || 'Unknown',
      recipeCode: step.recipe?.code || '??',
      ...est,
    }
  })

  const totalMinutes = totalSetup + totalRun

  return {
    steps: detailed,
    totalSetupMinutes: totalSetup,
    totalRunMinutes: totalRun,
    totalMinutes,
    formattedTotal: formatMinutes(totalMinutes),
  }
}

/** Find the best matching active recipe for a given operation request (process: the intake process, optional). */
export function findMatchingRecipe(params) {
  return findMatchingRecipeIn(recipeCache, params)
}

/**
 * Quick estimate for promise evaluation — total minutes for a list of processing steps.
 * Used by promiseApi capacity risk scoring.
 *
 * @param {Array} processingSteps - Array of { operationType, unitCount, materialGrade, thickness, division }
 * @returns {{ totalMinutes: number, totalHours: number, stepEstimates: Array, capacityRisk: string }}
 */
export function estimateForPromise(processingSteps = [], division = 'METALS') {
  const stepEstimates = processingSteps.map(step => {
    const recipe = findMatchingRecipe({
      operationType: step.operationType || step.type || OPERATION_TYPE.CUT,
      division: step.division || division,
      materialGrade: step.materialGrade,
      form: step.form,
      thickness: step.thickness,
    })
    if (!recipe) {
      return { recipeName: 'Unknown', totalMinutes: Math.round(timeFactors.noRecipeMinutesPerUnit * (step.unitCount || 1)), estimated: false }
    }
    const est = estimateRecipeTime({
      recipe,
      unitCount: step.unitCount || 1,
      materialGrade: step.materialGrade,
      thickness: step.thickness,
      toleranceClass: step.toleranceClass,
    })
    return { recipeName: recipe.name, recipeCode: recipe.code, ...est, estimated: true }
  })

  const totalMinutes = stepEstimates.reduce((sum, s) => sum + (s.totalMinutes || 0), 0)
  const totalHours = +(totalMinutes / 60).toFixed(1)

  return { totalMinutes, totalHours, stepEstimates, capacityRisk: riskOf(totalHours) }
}

// ─── HELPERS ─────────────────────────────────────────────────────────────────

/** Format minutes to human-readable string */
export function formatMinutes(minutes) {
  if (!minutes || minutes <= 0) return '0 min'
  if (minutes < 60) return `${Math.round(minutes)} min`
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}


// ── Standard process templates (owner, 2026-12-10): what sales picks on an order line so the job skips planning ──
/** Every template, with each step's kind of work and location and whether it can go straight to the machines at locationId. */
export async function listProcessTemplates({ locationId } = {}) {
  const params = locationId ? `?locationId=${encodeURIComponent(locationId)}` : ''
  return fetchJson(`${API_BASE}/processing-recipes/process-templates${params}`, undefined, 'Failed to load the standard processes')
}
export async function saveProcessTemplate(id, payload) {
  return fetchJson(`${API_BASE}/processing-recipes/process-templates${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, 'The standard process was not saved')
}
export async function listOrderProcesses() {
  return fetchJson(`${API_BASE}/processing-recipes/operations`, undefined, 'Failed to load the processes')
}
