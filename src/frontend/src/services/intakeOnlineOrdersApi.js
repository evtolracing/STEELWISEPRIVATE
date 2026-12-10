/**
 * Online Orders API — Order Intake Module
 * Online order inbox: list, accept, hold, reject. Backed by /api/orders/online.
 */

const API_BASE = import.meta.env.VITE_API_URL || '/api'
export async function listOnlineOrders({ status } = {}) {
  const params = new URLSearchParams()
  if (status) params.set('status', status)
  const res = await fetch(`${API_BASE}/orders/online?${params}`)
  if (!res.ok) throw new Error('Failed to list online orders')
  return res.json()
}

export async function acceptOnlineOrder(id, { customerId, division = 'METALS', locationId } = {}) {
  const res = await fetch(`${API_BASE}/orders/online/${id}/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customerId, division, locationId }),
  })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to accept online order')
  return res.json()
}

// An accepted order with no work orders yet: make them, so it is under New Orders on the Order Board.
export async function putOnlineOrderOnBoard(id) {
  const res = await fetch(`${API_BASE}/orders/online/${id}/work-orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' } })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The work orders could not be created')
  return res.json()
}

export async function holdOnlineOrder(id, reason) {
  const res = await fetch(`${API_BASE}/orders/online/${id}/hold`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  })
  if (!res.ok) throw new Error('Failed to hold online order')
  return res.json()
}

export async function rejectOnlineOrder(id, reason) {
  const res = await fetch(`${API_BASE}/orders/online/${id}/reject`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  })
  if (!res.ok) throw new Error('Failed to reject online order')
  return res.json()
}

// Many web orders at once: they are accepted a few at a time on the server; follow them with getQueueBatch.
export async function acceptManyOnlineOrders({ ids, all = false, division = 'METALS', locationId } = {}) {
  const res = await fetch(`${API_BASE}/orders/online/accept-many`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...(all ? { all: true } : { ids }), division, locationId }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error || 'The web orders could not be accepted')
  return body
}

export async function getQueueBatch(batchId, { status, limit } = {}) {
  const params = new URLSearchParams()
  if (status) params.set('status', status)
  if (limit) params.set('limit', String(limit))
  const res = await fetch(`${API_BASE}/orders/queue/${batchId}?${params}`)
  if (!res.ok) throw new Error('Failed to read the progress of the accept')
  return res.json()
}
