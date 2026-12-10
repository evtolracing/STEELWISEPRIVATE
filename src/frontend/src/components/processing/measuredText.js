/**
 * The words of the Measured times tab. Pure, so it is unit tested (backend test/planEstimate.test.js).
 * row: one row of GET /api/processing-recipes/measured.
 */
export function measuredVerdict(row = {}) {
  const pct = row.ratio == null ? null : Math.round(Math.abs(row.ratio - 1) * 100)
  switch (row.verdict) {
    case 'NO_RECIPE':
      return {
        color: 'warning.main',
        text: row.medianMinutesPerPiece != null
          ? `No recipe covers this kind of machine, so its steps are timed at the shop's typical minutes. Finished steps took about ${row.medianMinutesPerPiece} min a piece.`
          : "No recipe covers this kind of machine, so its steps are timed at the shop's typical minutes.",
      }
    case 'ON_TARGET':
      return { color: 'success.main', text: `On target: within ${pct}% of the estimate over ${row.compared} steps.` }
    case 'SLOWER':
      return { color: 'error.main', text: `Steps took ${pct}% longer than estimated over ${row.compared} steps.` }
    case 'FASTER':
      return { color: 'info.main', text: `Steps took ${pct}% less time than estimated over ${row.compared} steps.` }
    default:
      return { color: 'text.secondary', text: row.compared ? `${row.compared} of 5 steps needed to judge the recipe.` : 'No step planned from this recipe has finished yet.' }
  }
}
