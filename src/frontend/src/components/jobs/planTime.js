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

/**
 * Where a step's standard time comes from, in a sentence: "Standard 32 min: 8 set-up + 24 run for 12 pieces, recipe
 * SAW-STD." With no recipe it says so, and with no piece count it says the time is for one piece.
 */
export function standardText(standard) {
  if (!standard || !(standard.minutes > 0)) return ''
  const pieces = standard.piecesKnown ? `${standard.pieces} ${standard.pieces === 1 ? 'piece' : 'pieces'}` : 'one piece (enter the pieces to time the whole step)'
  if (standard.source === 'RECIPE') {
    const recipe = standard.recipe?.code || standard.recipe?.name || 'on file'
    return `Standard ${minutesText(standard.minutes)}: ${standard.setupMinutes} set-up + ${standard.runMinutes} run for ${pieces}, recipe ${recipe}.`
  }
  return `Standard ${minutesText(standard.minutes)} for ${pieces}: the shop's typical minutes, because no processing recipe covers this kind of machine.`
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
