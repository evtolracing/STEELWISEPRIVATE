/**
 * processingTimeMath.js: the arithmetic behind every processing time estimate.
 *
 * Pure functions with no network or browser use, so the server's tests can check them.
 * processingRecipesApi.js holds the recipe and factor caches and passes them in here.
 *
 * How an estimate is made (one processing step on one order line):
 *   1. Find the recipe for the step: same operation type and division, and preferably the
 *      same process (SAW-CUT uses SAW-STD, BRAKE-BEND uses BRAKE-STD, ...).
 *   2. Count the units the recipe is timed per (cuts, bends, holes, feet of cut, square feet,
 *      pieces). Pieces come from the line quantity ONLY when the line is counted in pieces.
 *      A line in pounds, feet or tons does not say how many pieces it is, so it is timed as
 *      one piece and the estimate says the count is not known (this used to time 2,000 lb as
 *      2,000 pieces, which is what made the estimates very high).
 *   3. Run minutes = minutes per unit x units x (material x thickness x tolerance factor),
 *      with the combined factor capped (maxCombinedFactor). Setup is not scaled by material.
 *   4. Total = setup + run (run is at least the recipe's minimum run).
 *   With no recipe, the process's own "minutes each" is used per unit, with no setup.
 *
 * The factors are the shop's to edit (Admin, Processing Recipes, Time factors). The defaults
 * below are typical steel service center figures, not this shop's own time studies.
 */

/** Line units that count pieces. Any other unit (LB, FT, TON, CWT, SQFT, IN) does not say how many pieces. */
export const PIECE_UOMS = ['EA', 'PC', 'PCS', 'PCE', 'EACH', 'SET', 'KIT']

/**
 * Default factors. Kept the same as SETTING_DEFAULTS['processing.timeFactors'] in the server's
 * lib/settings.js (a test checks they match).
 */
export const DEFAULT_TIME_FACTORS = {
  // Material difficulty, 1.0 = mild steel (A36). Applied to run time only.
  material: {
    'A36': 1.0,
    'A572-50': 1.0,
    'A588': 1.05,
    'A514': 1.2,
    'T-1': 1.2,
    'AR400': 1.3,
    'AR500': 1.4,
    '304-SS': 1.35,
    '316-SS': 1.4,
    'HDPE': 0.7,
    'UHMW': 0.7,
    'ACETAL': 0.75,
    'NYLON-6': 0.75,
    'POLYCARBONATE': 0.8,
    DEFAULT: 1.0,
  },
  // Thickness bands in inches, lower bound included, upper bound excluded.
  thicknessBands: [
    { min: 0, max: 0.25, label: 'Thin (under 1/4")', factor: 0.85 },
    { min: 0.25, max: 0.5, label: 'Light (1/4 to 1/2")', factor: 0.95 },
    { min: 0.5, max: 1.0, label: 'Medium (1/2 to 1")', factor: 1.0 },
    { min: 1.0, max: 2.0, label: 'Heavy (1 to 2")', factor: 1.15 },
    { min: 2.0, max: 4.0, label: 'Extra heavy (2 to 4")', factor: 1.35 },
    { min: 4.0, max: 99, label: 'Plate (4" and over)', factor: 1.6 },
  ],
  tolerance: { STANDARD: 1.0, CLOSE: 1.1, TIGHT: 1.25 },
  // Material x thickness x tolerance never goes above this, so the factors cannot stack to 5x.
  maxCombinedFactor: 2.0,
  // Minutes per unit for a process with no recipe and no minutes of its own on file.
  noRecipeMinutesPerUnit: 2,
  // A plasma or laser step timed per foot of cut, when no cut length was entered: feet of cut per piece.
  defaultCutFeetPerPiece: 4,
}

const num = (v, fallback) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

/** Saved factors merged over the defaults, so a missing or bad entry falls back to the default. */
export function normalizeFactors(saved) {
  const d = DEFAULT_TIME_FACTORS
  const s = saved && typeof saved === 'object' ? saved : {}
  const material = { ...d.material }
  if (s.material && typeof s.material === 'object') {
    for (const [k, v] of Object.entries(s.material)) {
      const n = num(v, null)
      if (n != null && n > 0) material[String(k).trim().toUpperCase() === 'DEFAULT' ? 'DEFAULT' : String(k).trim()] = n
    }
  }
  const bands = Array.isArray(s.thicknessBands) && s.thicknessBands.length
    ? s.thicknessBands
      .map((b) => ({ min: num(b.min, 0), max: num(b.max, 99), label: String(b.label || ''), factor: num(b.factor, 1) || 1 }))
      .filter((b) => b.max > b.min)
      .sort((a, b) => a.min - b.min)
    : d.thicknessBands
  const tolerance = { ...d.tolerance }
  if (s.tolerance && typeof s.tolerance === 'object') {
    for (const k of Object.keys(d.tolerance)) {
      const n = num(s.tolerance[k], null)
      if (n != null && n > 0) tolerance[k] = n
    }
  }
  return {
    material,
    thicknessBands: bands.length ? bands : d.thicknessBands,
    tolerance,
    maxCombinedFactor: num(s.maxCombinedFactor, d.maxCombinedFactor) || d.maxCombinedFactor,
    noRecipeMinutesPerUnit: num(s.noRecipeMinutesPerUnit, d.noRecipeMinutesPerUnit),
    defaultCutFeetPerPiece: num(s.defaultCutFeetPerPiece, d.defaultCutFeetPerPiece),
  }
}

/** Grade as written on stock ("304/304L", "AR 500", "a572 gr 50") to the key the factors use. */
export function gradeKey(grade, material = DEFAULT_TIME_FACTORS.material) {
  if (!grade) return null
  const raw = String(grade).trim()
  if (material[raw] != null) return raw
  const g = raw.toUpperCase().replace(/\s+/g, '')
  if (material[g] != null) return g
  if (/^304/.test(g)) return '304-SS'
  if (/^316/.test(g)) return '316-SS'
  if (/^A572/.test(g)) return 'A572-50'
  if (/^T-?1$/.test(g)) return 'T-1'
  if (/^AR-?400/.test(g)) return 'AR400'
  if (/^AR-?500/.test(g)) return 'AR500'
  if (/^A36/.test(g)) return 'A36'
  return g
}

export function getMaterialFactor(grade, factors = DEFAULT_TIME_FACTORS) {
  if (!grade) return 1.0
  const key = gradeKey(grade, factors.material)
  return factors.material[key] ?? factors.material.DEFAULT ?? 1.0
}

export function getThicknessFactor(thickness, factors = DEFAULT_TIME_FACTORS) {
  const t = Number(thickness)
  if (!Number.isFinite(t) || t <= 0) return 1.0
  const band = factors.thicknessBands.find((b) => t >= b.min && t < b.max)
  return band ? band.factor : 1.0
}

export function getToleranceFactor(toleranceClass, factors = DEFAULT_TIME_FACTORS) {
  return factors.tolerance[toleranceClass] ?? 1.0
}

/** Pieces on a line: the quantity when the line counts pieces (or has no unit), else null (not known). */
export function piecesOf(qty, uom) {
  const q = Number(qty)
  if (!Number.isFinite(q) || q <= 0) return null
  if (!uom || PIECE_UOMS.includes(String(uom).toUpperCase())) return q
  return null
}

const posNum = (v) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Units a step is timed per, from what was entered on the step.
 * Bends, holes, pierces, cut length and area are per piece; "number of cuts" is the total.
 * Returns { units, countKnown, machineMinutes } where machineMinutes is set when the person
 * entered the machine minutes themselves (that is the run time, used as is).
 */
export function unitsFor(step = {}, pieces, { recipe = null, factors = DEFAULT_TIME_FACTORS } = {}) {
  const p = step.params || {}
  const known = pieces != null
  const each = known ? pieces : 1
  if (posNum(p.minutes)) return { units: posNum(p.minutes), countKnown: true, machineMinutes: posNum(p.minutes) }
  if (posNum(p.qty)) return { units: posNum(p.qty), countKnown: true }
  if (posNum(p.holeQty)) return { units: posNum(p.holeQty) * each, countKnown: known }
  if (posNum(p.bends)) return { units: posNum(p.bends) * each, countKnown: known }
  if (posNum(p.cutInches)) return { units: (posNum(p.cutInches) / 12) * each, countKnown: known }
  if (posNum(p.sqft)) return { units: posNum(p.sqft) * each, countKnown: known }
  const unit = String(recipe?.priceUnit || '').toUpperCase()
  if (unit === 'IN' || unit === 'FT') return { units: factors.defaultCutFeetPerPiece * each, countKnown: false }
  return { units: each, countKnown: known }
}

/** Run minutes, set-up minutes and the factors used, for one recipe and a number of units. */
export function estimateRecipeTime({ recipe, unitCount = 1, materialGrade, thickness, toleranceClass, machineMinutes = null, factors = DEFAULT_TIME_FACTORS }) {
  if (!recipe) return { setupMinutes: 0, runMinutes: 0, totalMinutes: 0, factors: {} }
  const tolClass = toleranceClass || recipe.toleranceClass || 'STANDARD'
  const matFactor = getMaterialFactor(materialGrade, factors)
  const thickFactor = getThicknessFactor(thickness, factors)
  const tolFactor = getToleranceFactor(tolClass, factors)
  const raw = matFactor * thickFactor * tolFactor
  const combined = Math.min(raw, factors.maxCombinedFactor || raw)

  const setupMinutes = Math.round(num(recipe.setupMinutes, 0))
  const rawRun = machineMinutes != null ? machineMinutes : num(recipe.runMinutesPerUnit, 0) * num(unitCount, 1) * combined
  const runMinutes = Math.max(Math.round(rawRun), Math.round(num(recipe.minRunMinutes, 0)))
  return {
    setupMinutes,
    runMinutes,
    totalMinutes: setupMinutes + runMinutes,
    factors: {
      material: matFactor,
      thickness: thickFactor,
      tolerance: tolFactor,
      combined: machineMinutes != null ? 1 : +combined.toFixed(3),
      capped: machineMinutes == null && raw > combined,
      materialGrade: materialGrade || 'DEFAULT',
      thicknessIn: thickness || 0,
      toleranceClass: tolClass,
    },
  }
}

const baseCode = (code) => String(code || '').toUpperCase().replace(/-STD$/, '')
const machineBase = (m) => String(m || '').toUpperCase().replace(/-?\d+$/, '')

/** Does this recipe belong to this process (by code or by work center)? */
export function recipeFitsProcess(recipe, process = {}) {
  const pc = String(process.code || '').toUpperCase()
  const rc = baseCode(recipe.code)
  if (pc && rc && (pc === rc || pc.startsWith(`${rc}-`) || rc.startsWith(`${pc}-`))) return true
  const wc = String(recipe.workCenter || '').toUpperCase()
  return !!wc && Array.isArray(process.machines) && process.machines.some((m) => machineBase(m) === wc)
}

/** The best active recipe for a step; null when there is none for its operation type and division. */
export function findMatchingRecipe(recipes, { operationType, division, materialGrade, form, thickness, process = null }) {
  const active = (recipes || []).filter((r) => r.status === 'ACTIVE' && r.operationType === operationType && r.division === division)
  if (active.length === 0) return null
  const list = (v) => (Array.isArray(v) ? v : [])
  const scored = active.map((recipe) => {
    let score = 0
    if (process && recipeFitsProcess(recipe, process)) score += 10
    if (list(recipe.applicableMaterials).length === 0 || list(recipe.applicableMaterials).includes(materialGrade)) score += 3
    if (list(recipe.applicableForms).length === 0 || list(recipe.applicableForms).includes(form)) score += 2
    if (thickness != null && thickness >= recipe.thicknessMin && thickness <= recipe.thicknessMax) score += 2
    else if (thickness == null) score += 1
    return { recipe, score }
  })
  scored.sort((a, b) => b.score - a.score)
  return scored[0].recipe
}

const INTAKE_TYPES = ['CUT', 'FORM', 'MACHINE', 'FINISH', 'HEAT_TREAT', 'INSPECT']

/** Capacity risk from total hours on one line or order. */
export function riskOf(totalHours) {
  if (totalHours > 8) return 'HIGH'
  if (totalHours > 4) return 'MEDIUM'
  return 'LOW'
}

/**
 * Estimate every processing step on one order line.
 * context: { materialGrade, thickness, toleranceClass, division, qty, uom, form }
 */
export function estimateLine(steps = [], context = {}, { recipes = [], factors = DEFAULT_TIME_FACTORS } = {}) {
  const { materialGrade = null, thickness = null, toleranceClass = 'STANDARD', division = 'METALS', qty = 1, uom = null, form = null } = context
  const pieces = piecesOf(qty, uom)
  const stepEstimates = steps.map((step, i) => {
    const opType = INTAKE_TYPES.includes(step.type) ? step.type : 'CUT'
    const recipe = findMatchingRecipe(recipes, { operationType: opType, division, materialGrade, form, thickness, process: step })
    const { units, countKnown, machineMinutes } = unitsFor(step, pieces, { recipe, factors })
    if (recipe) {
      const est = estimateRecipeTime({ recipe, unitCount: units, materialGrade, thickness, toleranceClass, machineMinutes, factors })
      return { seq: i + 1, code: step.code, name: step.name || recipe.name, recipeName: recipe.name, recipeCode: recipe.code, usingRecipe: true, units: +units.toFixed(2), countKnown, ...est }
    }
    const perUnit = posNum(step.estimatedMinutes) ?? factors.noRecipeMinutesPerUnit
    const runMinutes = Math.round(machineMinutes != null ? machineMinutes : perUnit * units)
    return {
      seq: i + 1, code: step.code, name: step.name || step.code, recipeName: null, recipeCode: null, usingRecipe: false,
      units: +units.toFixed(2), countKnown, setupMinutes: 0, runMinutes, totalMinutes: runMinutes,
      factors: { material: 1, thickness: 1, tolerance: 1, combined: 1 },
    }
  })
  const totalMinutes = stepEstimates.reduce((sum, s) => sum + s.totalMinutes, 0)
  const totalHours = +(totalMinutes / 60).toFixed(1)
  return {
    steps: stepEstimates,
    totalMinutes,
    totalHours,
    capacityRisk: riskOf(totalHours),
    usingRecipeStandards: stepEstimates.some((s) => s.usingRecipe),
    pieceCountKnown: pieces != null,
    pieces,
  }
}
