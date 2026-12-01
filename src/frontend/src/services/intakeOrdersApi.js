/**
 * Orders API — Order Intake Module
 * Create, update, submit orders. Convert quotes → orders → work orders.
 */

const API_BASE = import.meta.env.VITE_API_URL || '/api'

export async function createIntakeOrder(payload) {
  const res = await fetch(`${API_BASE}/orders/intake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || 'Failed to create order') }
  return res.json()
}

export async function updateIntakeOrder(id, payload) {
  const res = await fetch(`${API_BASE}/orders/intake/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || 'Failed to update order') }
  return res.json()
}

// createWorkOrders: also make the order's work orders, so it is on the Order Board at once.
export async function submitOrder(id, { createWorkOrders = false } = {}) {
  const res = await fetch(`${API_BASE}/orders/intake/${id}/submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ createWorkOrders }) })
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || 'Failed to submit order') }
  return res.json()
}

export async function getIntakeOrder(id) {
  const res = await fetch(`${API_BASE}/orders/intake/${id}`)
  if (!res.ok) throw new Error('Failed to get order')
  return res.json()
}

export async function listIntakeOrders({ status, source, division, limit = 50, offset = 0 } = {}) {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  if (status) params.set('status', status)
  if (source) params.set('source', source)
  if (division) params.set('division', division)
  const res = await fetch(`${API_BASE}/orders/intake?${params}`)
  if (!res.ok) throw new Error('Failed to list orders')
  return res.json()
}

export async function convertQuoteToOrder(quoteId) {
  const res = await fetch(`${API_BASE}/orders/intake/convert-quote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ quoteId }),
  })
  if (!res.ok) throw new Error('Failed to convert quote')
  return res.json()
}

export async function createWorkOrdersFromOrder(orderId) {
  const res = await fetch(`${API_BASE}/orders/intake/${orderId}/create-work-orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' } })
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || 'Failed to create work orders') }
  return res.json()
}
