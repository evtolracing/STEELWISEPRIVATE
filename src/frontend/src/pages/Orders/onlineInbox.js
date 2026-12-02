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
