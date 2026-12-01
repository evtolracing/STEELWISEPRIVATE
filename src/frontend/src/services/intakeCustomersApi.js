/**
 * Customers API Service — Order Intake Module
 * Search, lookup, and create walk-in customers for order entry.
 */

const API_BASE = import.meta.env.VITE_API_URL || '/api'

export async function searchCustomers(query, { limit = 20, type } = {}) {
  const params = new URLSearchParams({ search: query, limit: String(limit) })
  if (type) params.set('type', type)
  const res = await fetch(`${API_BASE}/customers?${params}`)
  if (!res.ok) throw new Error('Customer search failed')
  const json = await res.json()
  // Map Organization records to the shape the CustomerLookupDialog expects
  const orgs = json.data || json.customers || (Array.isArray(json) ? json : [])
  const mapped = orgs.map(o => ({
    ...o,
    status: o.isActive ? 'ACTIVE' : 'INACTIVE',
    accountType: o.type === 'WALK_IN' ? 'WALKIN' : 'ACCOUNT',
    paymentTerms: o.paymentTerms || 'NET30',
    creditLimit: o.creditLimit || 0,
    creditUsed: o.creditUsed || 0,
    taxExempt: o.taxExempt || false,
    shipTos: o.shipTos || [],
    priceLevel: o.priceLevel || 'RETAIL',
  }))
  return { data: mapped, meta: json.meta || { total: mapped.length } }
}

export async function getCustomerById(id) {
  const res = await fetch(`${API_BASE}/customers/${id}`)
  if (!res.ok) throw new Error('Failed to fetch customer')
  return res.json()
}

export async function createWalkInCustomer({ name, phone, email, company }) {
  const res = await fetch(`${API_BASE}/customers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: name || company || 'Walk-in Customer',
      code: 'WALK-' + Date.now().toString(36).toUpperCase(),
      phone: phone || null,
      email: email || null,
      city: null,
      state: null,
      type: 'OEM',
    }),
  })
  if (!res.ok) throw new Error('Failed to create walk-in customer')
  const created = await res.json()
  return {
    ...created,
    status: 'ACTIVE',
    accountType: 'WALKIN',
    paymentTerms: 'COD',
    taxExempt: false,
    shipTos: [],
    priceLevel: 'RETAIL',
  }
}
