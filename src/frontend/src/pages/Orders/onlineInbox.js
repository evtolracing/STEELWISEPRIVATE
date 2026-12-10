/**
 * Online inbox wording: what accepting a web order did, and where an accepted order stands on its way to the Order Board.
 */

/** Where an accepted web order stands (the server's board field). */
export const BOARD_STATE = {
  'on-board': 'on the Order Board',
  'needs-work-orders': 'not on the Order Board yet',
  'credit-hold': 'on credit hold: a manager releases it before it goes on the Order Board',
}

/** The message after Accept: the sales order's number and whether it reached the Order Board. */
export function acceptMessage(res = {}) {
  const so = res.internalOrderNumber || 'The sales order'
  if (res.creditHold) return { severity: 'warning', text: `${so} was created and is on credit hold. ${res.warning || 'A manager releases it before it goes on the Order Board.'}` }
  if (res.workOrdersError) return { severity: 'warning', text: `${so} was created, but its work orders were not: ${res.workOrdersError}. Use Put on the Order Board to try again.` }
  const n = Array.isArray(res.workOrders) ? res.workOrders.length : 0
  if (n) return { severity: 'success', text: `${so} was created. ${n === 1 ? '1 work order is' : `${n} work orders are`} under New Orders on the Order Board.` }
  return { severity: 'success', text: `${so} was created.` }
}

/** A web order the bulk accept can take: still open, with a customer account (the server refuses the rest). */
export const canBulkAccept = (o) => ['NEEDS_REVIEW', 'HOLD'].includes(o?.status) && Boolean(o?.customerId)

const n = (v) => Number(v || 0).toLocaleString('en-US')

/**
 * Where a bulk accept stands, from GET /api/orders/queue/:batchId. { done, total, percent, text, severity, finished }.
 * Web orders are made a few at a time, so thousands take minutes; the page shows this while it waits.
 */
export function bulkProgress(status) {
  const c = status?.counts || {}
  const total = Number(status?.total || 0)
  const finishedRows = Number(c.DONE || 0) + Number(c.FAILED || 0)
  const percent = total ? Math.round((finishedRows / total) * 100) : 0
  if (!status?.finished) return { done: finishedRows, total, percent, finished: false, severity: 'info', text: `Accepting web orders: ${n(finishedRows)} of ${n(total)} done.` }
  const parts = [`${n(c.DONE)} of ${n(total)} web orders accepted.`]
  if (c.FAILED) parts.push(`${n(c.FAILED)} were not accepted by this run (someone else had already decided them, or they were refused): the inbox shows where each stands.`)
  if (status.needsWorkOrders) parts.push(`${n(status.needsWorkOrders)} have no work orders yet: use Put on the Order Board.`)
  return { done: finishedRows, total, percent: 100, finished: true, severity: c.FAILED || status.needsWorkOrders ? 'warning' : 'success', text: parts.join(' ') }
}
