/**
 * How long one step of a plan should take, for the master schedule (lib/masterSchedule.js).
 *
 * The same arithmetic as an order line's processing estimate (src/frontend/src/services/processingTimeMath.js,
 * whose factors are the shop's to edit under Admin, Processing Recipes, Time factors), applied to a step:
 *   - the active processing recipe for the step's kind of machine (its work center field names the machine kind,
 *     such as SAW or SHEAR) gives set-up minutes and run minutes per piece;
 *   - pieces are the step's own count (details.qty, entered on the plan); with none, one piece, and the estimate
 *     says the count is not known;
 *   - the size of a piece counts (owner, 2026-12-11: "I increase size of the pieces the run time doesn't change"):
 *     the step's own length and width, else the job's. A recipe timed per foot of cut (unit IN or FT: plasma, laser)
 *     is timed on the piece's outline, 2 x (length + width); one timed per square foot (SQFT: grinding) or per square
 *     inch (SQIN) on length x width; every size is in inches and square inches; any
 *     other (per piece, cut, bend, hole) is multiplied by the size factor of the piece's area in square inches;
 *   - run minutes are scaled by the material, thickness and tolerance factors, the three together capped;
 *   - with no recipe for that kind of machine, the shop's "minutes per unit with no recipe" is used per piece.
 * Pure: tested in test/masterSchedule.test.js. Every figure is marked with where it came from (source):
 *   RECIPE  - from a processing recipe;  TYPICAL - from the shop's no-recipe minutes per unit;
 *   PLANNER - minutes the planner typed in Plan Job, which nothing overwrites.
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

/**
 * How a recipe counts its units, from its unit. Every size is in inches (owner, 2026-12-11: "shouldn't we make it all
 * the same unit of measurement such as sq inches"): CUT_IN = inches of cut (IN: plasma, laser, waterjet), AREA_SQIN =
 * square inches (SQIN: grinding, blasting), PIECE = each, cut, bend or hole. FT and SQFT are read as inches / 12 and
 * square inches / 144, for a recipe saved before the change (migration 20261211090000 turns them into IN and SQIN).
 */
export function recipeMeasure(recipe) {
  const unit = String(recipe?.priceUnit || '').toUpperCase();
  if (unit === 'IN' || unit === 'FT') return 'CUT_IN';
  if (unit === 'SQIN' || unit === 'SQFT') return 'AREA_SQIN';
  return 'PIECE';
}

/** Inches (or square inches) to the recipe's own unit: 1 for IN and SQIN, 1/12 for FT, 1/144 for SQFT. */
export function perRecipeUnit(recipe) {
  const unit = String(recipe?.priceUnit || '').toUpperCase();
  if (unit === 'FT') return 1 / 12;
  if (unit === 'SQFT') return 1 / 144;
  return 1;
}

const positive = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

/** A piece's size: { lengthIn, widthIn, areaSqIn }, each null when not stated (the area needs both sides). */
export function pieceSize(...sources) {
  const pick = (field) => sources.map((s) => positive(s?.[field])).find((v) => v != null) ?? null;
  const lengthIn = pick('lengthIn');
  const widthIn = pick('widthIn');
  const areaSqIn = lengthIn != null && widthIn != null ? lengthIn * widthIn : null;
  return { lengthIn, widthIn, areaSqIn };
}

/** The shop's inches of cut a piece when no size is stated; a factors document saved in feet is read in inches. */
export function defaultCutInches(factors = TIME_FACTOR_DEFAULTS) {
  const inches = positive(factors?.defaultCutInchesPerPiece);
  if (inches != null) return inches;
  const feet = positive(factors?.defaultCutFeetPerPiece);
  return feet != null ? feet * 12 : TIME_FACTOR_DEFAULTS.defaultCutInchesPerPiece;
}

/** The size factor of a piece's area in square inches, from the shop's size bands; 1 when the size is not stated. */
export function sizeFactor(areaSqIn, factors = TIME_FACTOR_DEFAULTS) {
  const t = positive(areaSqIn);
  if (t == null) return 1;
  const bands = Array.isArray(factors?.sizeBands) && factors.sizeBands.length ? factors.sizeBands : TIME_FACTOR_DEFAULTS.sizeBands;
  const band = bands.find((b) => t >= b.min && t < b.max) || (t >= bands[bands.length - 1].max ? bands[bands.length - 1] : null);
  return band ? Number(band.factor) || 1 : 1;
}

/**
 * What one piece is timed in, in inches, for a recipe's measure and the piece's size:
 *   CUT_IN: inches of cut = the outline 2 x (length + width), or the shop's inches of cut a piece when the size is not
 *           stated; AREA_SQIN: square inches = length x width, or 144 when not stated; PIECE: 1, times the size factor
 *           of the piece's area.
 * Returns { perPiece, sizeUsed, sizeFactor }.
 */
export function unitsPerPiece(measure, size, factors = TIME_FACTOR_DEFAULTS) {
  const f = factors && typeof factors === 'object' ? factors : TIME_FACTOR_DEFAULTS;
  const { lengthIn, widthIn, areaSqIn } = size || {};
  if (measure === 'CUT_IN') {
    if (lengthIn && widthIn) return { perPiece: 2 * (lengthIn + widthIn), sizeUsed: true, sizeFactor: 1 };
    return { perPiece: defaultCutInches(f), sizeUsed: false, sizeFactor: 1 };
  }
  if (measure === 'AREA_SQIN') {
    if (areaSqIn) return { perPiece: areaSqIn, sizeUsed: true, sizeFactor: 1 };
    return { perPiece: 144, sizeUsed: false, sizeFactor: 1 };
  }
  const sf = sizeFactor(areaSqIn, f);
  return { perPiece: sf, sizeUsed: areaSqIn != null, sizeFactor: sf };
}

/** Other words a shop may use for the same kind of machine (the Plan Job templates use the same list). */
const SAME_WORK = {
  SLIT: ['SLITTER'], SLITTER: ['SLIT'], GRIND: ['GRINDER'], GRINDER: ['GRIND'], BRAKE: ['BEND', 'PRESSBRAKE'], BEND: ['BRAKE'],
  PACK: ['PACKOUT', 'PACKING', 'PACKAGING'], PACKOUT: ['PACK', 'PACKING', 'PACKAGING'], CTL: ['CUTTOLENGTH'], LEVELER: ['LEVELLER'], LEVELLER: ['LEVELER'],
  WATERJET: ['WJ'], DRILL: ['DRILLING'], DEBURR: ['DEBURRING'], ROLL: ['ROLLING', 'ROLLER'], FURNACE: ['HEATTREAT', 'OVEN'],
  PLAS: ['PLASTIC', 'PLASTICS'], PLASTIC: ['PLAS'], PLASTICS: ['PLAS'],
};

/** The words of a machine kind or recipe work center: "PRESS_BRAKE" -> PRESS, BRAKE, PRESSBRAKE. Upper case. */
export function machineWords(text) {
  const raw = String(text || '').toUpperCase();
  const words = raw.split(/[^A-Z0-9]+/).filter(Boolean);
  const joined = words.join('');
  return [...new Set([...words, ...(joined ? [joined] : [])])];
}

/**
 * How well a recipe's work center names one of the shop's own kinds of machine: 'EXACT' (the same id), 'WORDS' (every
 * word of the recipe's work center is a word of the kind's id or name, counting SAME_WORK, so a BRAKE recipe covers a
 * PRESS_BRAKE type), or null. Until 2026-12-10 only the exact id counted, and the recipe screen offered a fixed list of
 * work centers, so a shop whose types were named otherwise had every step timed at the typical minutes.
 */
export function recipeFit(recipe, kind, label = '') {
  const wc = String(recipe?.workCenter || '').toUpperCase().trim();
  const k = String(kind || '').toUpperCase().trim();
  if (!wc || !k) return null;
  if (wc === k) return 'EXACT';
  const have = new Set([...machineWords(k), ...machineWords(label)].flatMap((w) => [w, ...(SAME_WORK[w] || [])]));
  const need = String(wc).split(/[^A-Z0-9]+/).filter(Boolean);
  return need.length && need.every((w) => have.has(w)) ? 'WORDS' : null;
}

/**
 * The active recipe for a kind of machine and division: an exact work center before a match by words, the same
 * division before another, then the newest version. null when there is none. label: the kind's name, when known.
 */
export function recipeFor(recipes, workCenterType, division, label = '') {
  const fits = (recipes || [])
    .filter((r) => (r.status || 'ACTIVE') === 'ACTIVE')
    .map((r) => ({ r, fit: recipeFit(r, workCenterType, label) }))
    .filter((x) => x.fit);
  if (!fits.length) return null;
  const rank = (x) => (x.fit === 'EXACT' ? 0 : 2) + (!division || !x.r.division || x.r.division === division ? 0 : 1);
  return fits.sort((a, b) => rank(a) - rank(b) || num(b.r.version, 1) - num(a.r.version, 1))[0].r;
}

/** The longest estimate a planner may type for one step, in minutes (about a week of two shifts). */
export const MAX_STEP_MINUTES = 10000;

/** A planner's own minutes for a step: { value } (null when left empty, so the standard is used) or { error }. */
export function readPlannerMinutes(v, what = 'The estimated minutes') {
  if (v === undefined || v === null || v === '') return { value: null };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 1 || n > MAX_STEP_MINUTES) return { error: `${what} must be a number of minutes from 1 to ${MAX_STEP_MINUTES}` };
  return { value: Math.round(n) };
}

/**
 * The estimate for one step. op: { requiredWorkCenterType, requiredDivision, details: { qty, lengthIn, widthIn, tolerance } };
 * job: { grade, thickness, lengthIn, widthIn } (the job's size, used where the step states none); labels: { [typeId]: name }
 * for matching recipes by words.
 * Returns { minutes, source, piecesKnown, pieces, setupMinutes, runMinutes, factor, measure, units, sizeKnown,
 * sizeFactor, lengthIn, widthIn, areaSqIn, recipe: { id, code, name } | null }.
 */
export function estimateStep(op, job, { recipes = [], factors = TIME_FACTOR_DEFAULTS, labels = {} } = {}) {
  const qty = Number(op?.details?.qty);
  const piecesKnown = Number.isInteger(qty) && qty > 0;
  const pieces = piecesKnown ? qty : 1;
  const factor = combinedFactor({ grade: job?.grade, thickness: job?.thickness, tolerance: op?.details?.tolerance }, factors);
  const recipe = recipeFor(recipes, op?.requiredWorkCenterType, op?.requiredDivision, labels?.[op?.requiredWorkCenterType] || '');
  const rounded = Math.round(factor * 1000) / 1000;
  const size = pieceSize(op?.details, job);
  const measure = recipe ? recipeMeasure(recipe) : 'PIECE';
  const each = unitsPerPiece(measure, size, factors);
  const units = each.perPiece * pieces * (recipe ? perRecipeUnit(recipe) : 1);
  const sizeInfo = {
    measure, units: Math.round(units * 100) / 100, sizeKnown: each.sizeUsed, sizeFactor: Math.round(each.sizeFactor * 1000) / 1000,
    lengthIn: size.lengthIn, widthIn: size.widthIn, areaSqIn: size.areaSqIn == null ? null : Math.round(size.areaSqIn * 100) / 100,
  };
  if (recipe) {
    const setup = num(recipe.setupMinutes, 0);
    const run = Math.max(num(recipe.runMinutesPerUnit, 0) * units * factor, num(recipe.minRunMinutes, 0));
    const minutes = Math.max(1, Math.round(setup + run));
    return {
      minutes, source: 'RECIPE', piecesKnown, pieces, setupMinutes: Math.round(setup), runMinutes: minutes - Math.round(setup), factor: rounded,
      ...sizeInfo, recipe: { id: recipe.id || null, code: recipe.code || null, name: recipe.name || null },
    };
  }
  const per = num(factors?.noRecipeMinutesPerUnit, TIME_FACTOR_DEFAULTS.noRecipeMinutesPerUnit);
  const minutes = Math.max(1, Math.round(per * units * factor));
  return { minutes, source: 'TYPICAL', piecesKnown, pieces, setupMinutes: 0, runMinutes: minutes, factor: rounded, ...sizeInfo, recipe: null };
}

/**
 * The estimate a step should carry now, or null when it keeps the one it has. A step's estimate follows its recipe, the
 * shop's factors and its own details while the step is waiting: a recipe or a piece count changed after planning now
 * reaches the schedule (until 2026-12-10 an estimate, once written, never changed). Kept as they are: a planner's own
 * minutes (PLANNER), and a step being worked or done, whose estimate is what its actual time is measured against.
 */
export function refreshedEstimate(op, computed) {
  const has = Number(op?.estimatedMinutes) > 0;
  if (has && op.estimateSource === 'PLANNER') return null;
  const waiting = ['PENDING', 'SCHEDULED'].includes(op?.status) && !op?.actualStart;
  if (has && !waiting) return null;
  if (!['PENDING', 'SCHEDULED', 'IN_PROCESS'].includes(op?.status)) return null;
  if (has && Number(op.estimatedMinutes) === computed.minutes && op.estimateSource === computed.source) return null;
  return { minutes: computed.minutes, source: computed.source };
}

/**
 * What every estimate is made from, read once: the active recipes, the shop's time factors and the names of its kinds
 * of machine. db: Prisma client or transaction. getFactors: () => the saved factors document (or null).
 */
export async function estimateInputs(db, getFactors) {
  const [recipes, factors, types] = await Promise.all([
    db.processingRecipe.findMany({ where: { status: 'ACTIVE' }, select: { id: true, code: true, name: true, workCenter: true, division: true, setupMinutes: true, runMinutesPerUnit: true, minRunMinutes: true, priceUnit: true, version: true, status: true } }),
    Promise.resolve().then(getFactors).catch(() => null),
    db.workCenterType.findMany({ select: { id: true, label: true } }).catch(() => []),
  ]);
  return { recipes, factors: factors || TIME_FACTOR_DEFAULTS, labels: Object.fromEntries(types.map((t) => [t.id, t.label || ''])) };
}
