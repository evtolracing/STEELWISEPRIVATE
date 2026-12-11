/**
 * The words of the Plan Job box's time estimates. Pure, so it is unit tested (backend test/planEstimate.test.js).
 * The figures come from the server (POST /api/jobs/:id/plan/estimate), the same ones the master schedule plans with.
 */

/** 45 -> "45 min"; 135 -> "2 h 15 min"; 120 -> "2 h". Nothing for no figure. */
export function minutesText(minutes) {
  const m = Math.round(Number(minutes))
  if (!Number.isFinite(m) || m <= 0) return ''
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
}

const inches = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })

/**
 * What the size did to a step's time, in words, with every size in inches: "48 x 96 in, 4,608 sq in a piece, size
 * factor x1.15" (per piece, cut, bend or hole), "288 in of cut a piece" (plasma, laser), "4,608 sq in a piece" (grinding).
 * '' when the estimate carries no size facts (an older server).
 */
export function sizeText(standard) {
  if (!standard || !standard.measure) return ''
  const pieces = standard.pieces > 0 ? standard.pieces : 1
  const each = standard.units > 0 ? standard.units / pieces : 0
  const dims = standard.lengthIn && standard.widthIn ? `${inches(standard.lengthIn)} x ${inches(standard.widthIn)} in` : ''
  if (standard.measure === 'CUT_IN') {
    return standard.sizeKnown ? `${dims}, ${inches(each)} in of cut a piece` : `${inches(each)} in of cut a piece, a typical figure (enter the length and width to time the outline)`
  }
  if (standard.measure === 'AREA_SQIN') {
    return standard.sizeKnown ? `${dims}, ${inches(each)} sq in a piece` : '144 sq in a piece, a typical figure (enter the length and width to time the area)'
  }
  if (!standard.sizeKnown) return 'size not stated, so no size factor (enter the length and width)'
  return `${dims}, ${inches(standard.areaSqIn)} sq in a piece, size factor x${standard.sizeFactor}`
}

/**
 * Where a step's standard time comes from, in a sentence: "Standard 32 min: 8 set-up + 24 run for 12 pieces, 48 x 96 in,
 * 4,608 sq in a piece, size factor x1.15, recipe SAW-STD." With no recipe it says so, and with no piece count it says the
 * time is for one piece.
 */
export function standardText(standard) {
  if (!standard || !(standard.minutes > 0)) return ''
  const pieces = standard.piecesKnown ? `${standard.pieces} ${standard.pieces === 1 ? 'piece' : 'pieces'}` : 'one piece (enter the pieces to time the whole step)'
  const size = sizeText(standard)
  const sized = size ? `${pieces}, ${size}` : pieces
  if (standard.source === 'RECIPE') {
    const recipe = standard.recipe?.code || standard.recipe?.name || 'on file'
    return `Standard ${minutesText(standard.minutes)}: ${standard.setupMinutes} set-up + ${standard.runMinutes} run for ${sized}, recipe ${recipe}.`
  }
  return `Standard ${minutesText(standard.minutes)} for ${sized}: the shop's typical minutes, because no processing recipe covers this kind of machine.`
}

/** A planner's own minutes as typed: a whole number from 1 to 10000, else nothing (the standard is used). */
export function ownMinutes(text) {
  const n = Number(text)
  return String(text ?? '').trim() !== '' && Number.isFinite(n) && n >= 1 && n <= 10000 ? Math.round(n) : undefined
}

/** What is asked of the server for the steps as they stand: only steps with a kind of work are timed. */
export function estimateRequest(operations = [], detailsOf = () => undefined) {
  return operations.map((op) => ({ workCenterType: op.workCenterType || '', details: detailsOf(op), estimatedMinutes: ownMinutes(op.ownMinutes) }))
}

/** The job's total: "About 2 h 15 min" and how many of the steps are the planner's own or timed with no recipe. */
export function totalText(estimate) {
  if (!estimate || !(estimate.totalMinutes > 0)) return ''
  return `About ${minutesText(estimate.totalMinutes)}`
}
