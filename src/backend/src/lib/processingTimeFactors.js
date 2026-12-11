/**
 * Processing time factors: the shop's material, thickness and tolerance factors for run-time
 * estimates, saved as the AppSetting 'processing.timeFactors'. The estimate arithmetic is in
 * src/frontend/src/services/processingTimeMath.js, whose DEFAULT_TIME_FACTORS must match
 * TIME_FACTOR_DEFAULTS here (test/processingTimes.test.js checks it).
 *
 * Defaults are typical steel service center figures, not this shop's own time studies:
 * stainless and abrasion-resistant plate cut and form slower than mild steel; thick
 * sections and tight tolerances add time; the three together are capped.
 */

export const TIME_FACTOR_KEY = 'processing.timeFactors';

export const TIME_FACTOR_DEFAULTS = {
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
  thicknessBands: [
    { min: 0, max: 0.25, label: 'Thin (under 1/4")', factor: 0.85 },
    { min: 0.25, max: 0.5, label: 'Light (1/4 to 1/2")', factor: 0.95 },
    { min: 0.5, max: 1.0, label: 'Medium (1/2 to 1")', factor: 1.0 },
    { min: 1.0, max: 2.0, label: 'Heavy (1 to 2")', factor: 1.15 },
    { min: 2.0, max: 4.0, label: 'Extra heavy (2 to 4")', factor: 1.35 },
    { min: 4.0, max: 99, label: 'Plate (4" and over)', factor: 1.6 },
  ],
  tolerance: { STANDARD: 1.0, CLOSE: 1.1, TIGHT: 1.25 },
  maxCombinedFactor: 2.0,
  noRecipeMinutesPerUnit: 2,
  // A plasma or laser step with no size stated: inches of cut a piece.
  defaultCutInchesPerPiece: 48,
  // Piece size bands by the piece's area in square inches (length x width), for work timed per piece, cut, bend or
  // hole: a bigger piece takes longer to load, square, cut and unload. Not part of the cap above. Work timed per foot
  // of cut, square foot or square inch counts its size in its units instead. A piece with no length and width stated
  // is 1.0. Owner, 2026-12-11: "I increase size of the pieces the run time doesn't change"; "it should be square
  // inches on smaller pieces".
  sizeBands: [
    { min: 0, max: 144, label: 'Small (under 144 sq in)', factor: 0.9 },
    { min: 144, max: 1152, label: 'Medium (144 to 1,152 sq in)', factor: 1.0 },
    { min: 1152, max: 4608, label: 'Large (1,152 to 4,608 sq in)', factor: 1.15 },
    { min: 4608, max: 18432, label: 'Very large (4,608 to 18,432 sq in; a 4 x 8 sheet is 4,608)', factor: 1.3 },
    { min: 18432, max: 10000000, label: 'Oversize (18,432 sq in and over)', factor: 1.5 },
  ],
};

const FACTOR_MIN = 0.1;
const FACTOR_MAX = 5;

function factor(v, what) {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || !Number.isFinite(n)) return { error: `${what} must be a number` };
  if (n < FACTOR_MIN || n > FACTOR_MAX) return { error: `${what} must be between ${FACTOR_MIN} and ${FACTOR_MAX}` };
  return { value: Math.round(n * 1000) / 1000 };
}

function minutes(v, what, max) {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || !Number.isFinite(n) || n < 0 || n > max) return { error: `${what} must be a number from 0 to ${max}` };
  return { value: Math.round(n * 100) / 100 };
}

/**
 * Check a whole factors document as sent by the Time factors screen.
 * Returns { data } with every field filled (missing fields keep the default) or { error }.
 */
export function readTimeFactors(body = {}) {
  const d = TIME_FACTOR_DEFAULTS;
  const out = {};

  const mat = body.material ?? d.material;
  if (!mat || typeof mat !== 'object' || Array.isArray(mat)) return { error: 'material must be a list of grade factors' };
  const material = {};
  for (const [rawKey, v] of Object.entries(mat)) {
    const key = String(rawKey).trim();
    if (!key || key.length > 40) return { error: 'Each grade needs a name of up to 40 characters' };
    const f = factor(v, `The factor for ${key}`);
    if (f.error) return f;
    material[key.toUpperCase() === 'DEFAULT' ? 'DEFAULT' : key] = f.value;
  }
  if (Object.keys(material).length > 200) return { error: 'At most 200 grades can have their own factor' };
  if (material.DEFAULT == null) material.DEFAULT = 1.0;
  out.material = material;

  const thick = readBands(body.thicknessBands ?? d.thicknessBands, 'thicknessBands', 'Thickness', 99, 999);
  if (thick.error) return thick;
  out.thicknessBands = thick.bands;

  const tol = body.tolerance ?? d.tolerance;
  out.tolerance = {};
  for (const k of Object.keys(d.tolerance)) {
    const f = factor(tol?.[k] ?? d.tolerance[k], `The ${k.toLowerCase()} tolerance factor`);
    if (f.error) return f;
    out.tolerance[k] = f.value;
  }

  const cap = factor(body.maxCombinedFactor ?? d.maxCombinedFactor, 'The most the factors can add up to');
  if (cap.error) return cap;
  if (cap.value < 1) return { error: 'The most the factors can add up to must be 1 or more' };
  out.maxCombinedFactor = cap.value;

  const per = minutes(body.noRecipeMinutesPerUnit ?? d.noRecipeMinutesPerUnit, 'Minutes per unit with no recipe', 240);
  if (per.error) return per;
  out.noRecipeMinutesPerUnit = per.value;

  // Inches, like every size. A document from before 2026-12-11 sent feet of cut; it is read as inches.
  const savedInches = body.defaultCutInchesPerPiece ?? (body.defaultCutFeetPerPiece != null && body.defaultCutFeetPerPiece !== '' ? Number(body.defaultCutFeetPerPiece) * 12 : undefined);
  const inches = minutes(savedInches ?? d.defaultCutInchesPerPiece, 'Inches of cut per piece', 12000);
  if (inches.error) return inches;
  out.defaultCutInchesPerPiece = inches.value;

  const size = readBands(body.sizeBands ?? d.sizeBands, 'sizeBands', 'Size', 10000000, 10000000);
  if (size.error) return size;
  out.sizeBands = size.bands;

  return { data: out };
}

/** One list of bands ({ min, max, label, factor }, inches): { bands } sorted, or { error }. */
function readBands(bands, field, what, maxFrom, maxTo) {
  if (!Array.isArray(bands) || bands.length === 0 || bands.length > 20) return { error: `${field} must list 1 to 20 bands` };
  const checked = [];
  for (const [i, b] of bands.entries()) {
    const lo = minutes(b?.min, `${what} band ${i + 1} from`, maxFrom);
    if (lo.error) return lo;
    const hi = minutes(b?.max, `${what} band ${i + 1} to`, maxTo);
    if (hi.error) return hi;
    if (hi.value <= lo.value) return { error: `${what} band ${i + 1} must end above where it starts` };
    const f = factor(b?.factor, `The factor for ${what.toLowerCase()} band ${i + 1}`);
    if (f.error) return f;
    checked.push({ min: lo.value, max: hi.value, label: String(b?.label || '').slice(0, 60), factor: f.value });
  }
  checked.sort((a, b) => a.min - b.min);
  for (let i = 1; i < checked.length; i += 1) {
    if (checked[i].min < checked[i - 1].max) return { error: `${what} bands must not overlap` };
  }
  return { bands: checked };
}
