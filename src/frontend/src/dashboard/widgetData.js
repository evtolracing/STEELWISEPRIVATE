/**
 * How the My Dashboard widgets read what the server sends. Plain functions, so the backend tests
 * can check them: an empty or missing answer is an empty list, never invented rows.
 */

/** BOM health: each processing recipe with the pricing and routing facts it is missing. */
export function recipeHealth(recipe) {
  const warnings = []
  if (!recipe.workCenter) warnings.push('work center')
  if (recipe.pricePerUnit == null || Number(recipe.pricePerUnit) <= 0) warnings.push('price')
  if (!Number(recipe.runMinutesPerUnit)) warnings.push('run time')
  if (!(recipe.applicableMaterials || []).length) warnings.push('materials')
  return { id: recipe.id, recipeName: recipe.name || recipe.code, status: recipe.status, version: recipe.version, warnings, warningsCount: warnings.length }
}

/** The recipes for the BOM health widget: not the retired ones, the unfinished first. */
export function bomHealthRows(answer) {
  const rows = Array.isArray(answer) ? answer : (answer?.data || [])
  return rows.filter((r) => r.status !== 'DEPRECATED').map(recipeHealth)
    .sort((a, b) => b.warningsCount - a.warningsCount || String(a.recipeName).localeCompare(String(b.recipeName)))
}

// The server grades each job OVERDUE, CRITICAL, HIGH or MEDIUM; the widget groups them as hot, at risk and safe.
const RISK = { OVERDUE: 'HOT', CRITICAL: 'HOT', HIGH: 'AT_RISK', MEDIUM: 'AT_RISK' }

/** SLA risk rows from GET /api/v1/jobs/sla-risk. */
export function slaRiskRows(answer) {
  const raw = Array.isArray(answer) ? answer : (answer?.jobs || [])
  return raw.map((j) => ({
    ...j,
    risk: j.risk || RISK[j.riskLevel] || 'SAFE',
    hoursUntilDue: j.hoursUntilDue ?? j.hoursRemaining,
    customerName: j.customerName && j.customerName !== 'Unknown' ? j.customerName : (j.orderNumber || ''),
  }))
}

/** Transfer rows from GET /api/v1/inventory/transfers: branch codes and the amount moved. */
export function transferRows(answer, limit = 8) {
  const raw = Array.isArray(answer) ? answer : (answer?.transfers || [])
  return raw.slice(0, limit).map((t) => ({
    ...t,
    from: t.fromLocation?.code || t.fromLocation?.name || t.fromLocationId,
    to: t.toLocation?.code || t.toLocation?.name || t.toLocationId,
    amount: t.items != null ? `${t.items} items` : [t.quantity != null ? Number(t.quantity).toLocaleString('en-US') : null, t.catalogItem?.unit, t.materialCode].filter(Boolean).join(' '),
  }))
}

/** The shipping panel: today's counts with the shipment list folded in. */
export function shippingPanel(summary, shipments) {
  const list = Array.isArray(shipments) ? shipments : (shipments?.shipments || shipments?.data || [])
  return { ...(summary || {}), shipments: list }
}
