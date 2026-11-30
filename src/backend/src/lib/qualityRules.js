/**
 * Production quality rules: inspection plans, judging a reading, and the life of a nonconformance (NCR).
 * Pure functions, shared by routes/productionQuality.js and its tests.
 *
 * A characteristic is charted one of two ways:
 *   VALUE      the reading itself is judged against the limits (burr height: at most 0.010 in)
 *   DEVIATION  the reading minus the target of the piece is judged (cut length: every job has its own
 *              length, so the limits are the tolerance around it: -0.030 to +0.030 in). This is what lets
 *              one chart follow a machine across jobs of different sizes.
 *
 * An NCR goes OPEN -> MRB_REVIEW (a disposition is proposed) -> DISPOSITIONED (the material review board
 * signed it) -> CLOSED. The board can send it back to OPEN. An OPEN one can be cancelled.
 * Material named on an NCR is put on quality hold; what the signed disposition does to the hold:
 *   USE_AS_IS, SELL_SECONDARY   released at sign-off
 *   REWORK                      released when the NCR is closed (the rework was checked)
 *   SCRAP, RETURN               stays on hold until stock writes it off or sends it back
 */

export const FREQUENCIES = {
  FIRST_PIECE: 'First piece',
  EVERY_N: 'Every N pieces',
  LAST_PIECE: 'Last piece',
  EVERY_PIECE: 'Every piece',
  EACH_SETUP: 'Each set-up',
};
export const STAGES = { FIRST_PIECE: 'First piece', IN_PROCESS: 'In process', LAST_PIECE: 'Last piece', FINAL: 'Final' };
export const PLAN_STATUSES = ['DRAFT', 'ACTIVE', 'RETIRED'];
export const BASES = ['VALUE', 'DEVIATION'];

export const DEFECT_CODES = {
  DIM_LENGTH: 'Length out of tolerance',
  DIM_WIDTH: 'Width out of tolerance',
  DIM_THICKNESS: 'Thickness out of tolerance',
  SQUARENESS: 'Out of square',
  FLATNESS: 'Flatness or bow',
  CAMBER: 'Camber',
  BURR: 'Excess burr',
  SURFACE: 'Surface defect (scratch, pit, stain)',
  EDGE: 'Edge damage',
  RUST: 'Rust or corrosion',
  HANDLING: 'Handling damage',
  WRONG_MATERIAL: 'Wrong material or grade',
  WRONG_QTY: 'Wrong quantity',
  PACKAGING: 'Packaging or labelling',
  PAPERWORK: 'Certificate or paperwork',
  OTHER: 'Other',
};
export const NCR_SOURCES = { IN_PROCESS: 'In process', FINAL: 'Final inspection', CUSTOMER: 'Customer', RECEIVING: 'Receiving' };
export const SEVERITIES = ['MINOR', 'MAJOR', 'CRITICAL'];
export const NCR_STATUSES = { OPEN: 'Open', MRB_REVIEW: 'Waiting for MRB', DISPOSITIONED: 'Dispositioned', CLOSED: 'Closed', CANCELLED: 'Cancelled' };
export const DISPOSITIONS = {
  USE_AS_IS: 'Use as is',
  REWORK: 'Rework',
  SCRAP: 'Scrap',
  RETURN: 'Return to supplier',
  SELL_SECONDARY: 'Sell as secondary',
};
export const COST_FIELDS = ['costScrap', 'costRework', 'costSorting', 'costOther'];

const text = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const numberOrNull = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

/** A characteristic as it may be saved, or { error }. */
export function cleanCharacteristic(raw, index = 0) {
  const where = `Characteristic ${index + 1}`;
  const name = text(raw?.name, 120);
  if (!name) return { error: `${where}: give it a name` };
  const unit = text(raw?.unit, 20) || 'in';
  const basis = text(raw?.basis || 'VALUE').toUpperCase();
  if (!BASES.includes(basis)) return { error: `${where}: basis must be VALUE or DEVIATION` };
  const nominal = numberOrNull(raw?.nominal); const lsl = numberOrNull(raw?.lsl); const usl = numberOrNull(raw?.usl);
  if ([nominal, lsl, usl].some(Number.isNaN)) return { error: `${where} (${name}): nominal and limits must be numbers` };
  if (lsl === null && usl === null) return { error: `${where} (${name}): give at least one limit` };
  if (lsl !== null && usl !== null && lsl >= usl) return { error: `${where} (${name}): the lower limit must be below the upper limit` };
  const target = basis === 'DEVIATION' ? 0 : nominal;
  if (target !== null && ((lsl !== null && target < lsl) || (usl !== null && target > usl))) {
    return { error: `${where} (${name}): the nominal is outside its own limits` };
  }
  const sampleSize = raw?.sampleSize === undefined || raw?.sampleSize === '' ? 1 : Number(raw.sampleSize);
  if (!Number.isInteger(sampleSize) || sampleSize < 1 || sampleSize > 10) return { error: `${where} (${name}): sample size is a whole number from 1 to 10` };
  const frequency = text(raw?.frequency || 'FIRST_PIECE').toUpperCase();
  if (!FREQUENCIES[frequency]) return { error: `${where} (${name}): frequency must be one of ${Object.keys(FREQUENCIES).join(', ')}` };
  let frequencyN = null;
  if (frequency === 'EVERY_N') {
    frequencyN = Number(raw?.frequencyN);
    if (!Number.isInteger(frequencyN) || frequencyN < 2 || frequencyN > 100000) return { error: `${where} (${name}): say every how many pieces (2 or more)` };
  }
  return { value: { name, unit, basis, nominal: basis === 'DEVIATION' ? 0 : nominal, lsl, usl, sampleSize, frequency, frequencyN, gauge: text(raw?.gauge, 80) || null } };
}

/** A plan as it may be saved, or { error }. */
export function cleanPlan(raw) {
  const name = text(raw?.name, 160);
  if (!name) return { error: 'Give the plan a name' };
  const operationType = text(raw?.operationType, 40).toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  if (!operationType) return { error: 'Say which kind of work the plan is for' };
  if (!Array.isArray(raw?.characteristics) || !raw.characteristics.length) return { error: 'A plan needs at least one characteristic' };
  if (raw.characteristics.length > 30) return { error: 'A plan holds at most 30 characteristics' };
  const characteristics = [];
  const seen = new Set();
  for (let i = 0; i < raw.characteristics.length; i++) {
    const c = cleanCharacteristic(raw.characteristics[i], i);
    if (c.error) return c;
    const key = c.value.name.toLowerCase();
    if (seen.has(key)) return { error: `"${c.value.name}" is listed twice` };
    seen.add(key);
    characteristics.push({ ...c.value, id: raw.characteristics[i]?.id || null });
  }
  return { value: { name, operationType, description: text(raw?.description, 1000) || null, productId: raw?.productId || null, gradeId: raw?.gradeId || null, characteristics } };
}

/**
 * Judges one reading. Returns { value, inSpec } or { error }.
 * value is what is charted: the reading, or the reading minus the target for a DEVIATION characteristic.
 */
export function judgeReading(characteristic, reading, target = null) {
  const r = Number(reading);
  if (reading === '' || reading === null || reading === undefined || !Number.isFinite(r)) return { error: `${characteristic.name}: a reading is not a number` };
  let value = r;
  if (characteristic.basis === 'DEVIATION') {
    const t = Number(target);
    if (target === '' || target === null || target === undefined || !Number.isFinite(t)) return { error: `${characteristic.name}: give the target of this piece` };
    value = Number((r - t).toFixed(6));
  }
  const lsl = characteristic.lsl === null || characteristic.lsl === undefined ? null : Number(characteristic.lsl);
  const usl = characteristic.usl === null || characteristic.usl === undefined ? null : Number(characteristic.usl);
  const inSpec = (lsl === null || value >= lsl - 1e-9) && (usl === null || value <= usl + 1e-9);
  return { value, inSpec };
}

/** How many readings an inspection owes for a characteristic: the plan's sample size, exactly. */
export function sampleProblem(characteristic, count) {
  if (count === 0) return null; // not measured this time
  return count === characteristic.sampleSize ? null : `${characteristic.name}: the plan asks for ${characteristic.sampleSize} reading${characteristic.sampleSize === 1 ? '' : 's'} (${count} given)`;
}

export const costTotal = (ncr) => COST_FIELDS.reduce((s, f) => s + (Number(ncr?.[f]) || 0), 0);

/** Costs as they may be saved, or { error }. Only the fields present are returned. */
export function cleanCosts(raw) {
  const out = {};
  for (const f of COST_FIELDS) {
    if (raw?.[f] === undefined) continue;
    const n = raw[f] === '' || raw[f] === null ? 0 : Number(raw[f]);
    if (!Number.isFinite(n) || n < 0 || n > 100_000_000) return { error: 'A cost is an amount of zero or more' };
    out[f] = Math.round(n * 100) / 100;
  }
  return { value: out };
}

const MOVES = {
  propose: { from: ['OPEN'], to: 'MRB_REVIEW' },
  approve: { from: ['MRB_REVIEW'], to: 'DISPOSITIONED' },
  sendBack: { from: ['MRB_REVIEW'], to: 'OPEN' },
  close: { from: ['DISPOSITIONED'], to: 'CLOSED' },
  cancel: { from: ['OPEN'], to: 'CANCELLED' },
};
const MOVE_WORDS = { propose: 'given a disposition', approve: 'signed off', sendBack: 'sent back', close: 'closed', cancel: 'cancelled' };

/** { to } when the step is allowed from this status, otherwise { error }. */
export function ncrMove(status, action) {
  const move = MOVES[action];
  if (!move) return { error: 'Unknown step' };
  if (!move.from.includes(status)) return { error: `This NCR is ${(NCR_STATUSES[status] || status).toLowerCase()} and cannot be ${MOVE_WORDS[action]}` };
  return { to: move.to };
}
export const ncrEditable = (status) => !['CLOSED', 'CANCELLED'].includes(status);

/** What a step does to the NCR's hold: 'RELEASE', 'KEEP' or 'NONE'. */
export function holdEffect(action, disposition) {
  if (action === 'cancel') return 'RELEASE';
  if (action === 'approve') return ['USE_AS_IS', 'SELL_SECONDARY'].includes(disposition) ? 'RELEASE' : 'KEEP';
  if (action === 'close') return disposition === 'REWORK' ? 'RELEASE' : 'NONE';
  return 'NONE';
}

/**
 * How to release an NCR's hold when the stock item may carry other holds.
 *   holds: the item's ACTIVE holds [{ id, ncrId }]
 * 'ITEM'  the NCR's hold is the only one: the item comes off hold.
 * 'ROW'   something else also holds the item: only this NCR's hold row is released, the item stays held.
 * 'NONE'  the NCR has no active hold on it.
 */
export function releaseScope(holds, ncrId) {
  const mine = holds.filter((h) => h.ncrId === ncrId);
  if (!mine.length) return 'NONE';
  return holds.length === mine.length ? 'ITEM' : 'ROW';
}

/** First pass yield in percent (one decimal), or null with nothing inspected. */
export const firstPassYield = (passed, total) => (total > 0 ? Math.round((passed / total) * 1000) / 10 : null);
