/**
 * customerAccountApi.js — Enterprise Customer Account API.
 *
 * Multi-branch visibility for large accounts:
 *   - All open orders across branches
 *   - ETA & partial shipment tracking
 *   - Document downloads at scale
 *   - Branch management
 *   - Export (CSV, PDF)
 *   - Permissions enforcement stubs
 *
 * Backed by /api/enterprise.
 */
const API_BASE = import.meta.env.VITE_API_URL || '/api'

// ── Permission levels ──────────────────────────────────────────────────────
export const ACCOUNT_ROLES = {
  OWNER:   'OWNER',    // Full access, user management
  ADMIN:   'ADMIN',    // All orders, all branches, exports
  BUYER:   'BUYER',    // Place orders, view own branch
  VIEWER:  'VIEWER',   // Read-only across branches
}

export const ACCOUNT_PERMISSIONS = {
  VIEW_ALL_ORDERS:    'VIEW_ALL_ORDERS',
  VIEW_ALL_BRANCHES:  'VIEW_ALL_BRANCHES',
  EXPORT_DATA:        'EXPORT_DATA',
  DOWNLOAD_DOCUMENTS: 'DOWNLOAD_DOCUMENTS',
  MANAGE_USERS:       'MANAGE_USERS',
  PLACE_ORDERS:       'PLACE_ORDERS',
}

const ROLE_PERMISSIONS = {
  OWNER: Object.values(ACCOUNT_PERMISSIONS),
  ADMIN: ['VIEW_ALL_ORDERS', 'VIEW_ALL_BRANCHES', 'EXPORT_DATA', 'DOWNLOAD_DOCUMENTS', 'PLACE_ORDERS'],
  BUYER: ['VIEW_ALL_ORDERS', 'DOWNLOAD_DOCUMENTS', 'PLACE_ORDERS'],
  VIEWER: ['VIEW_ALL_ORDERS', 'VIEW_ALL_BRANCHES', 'DOWNLOAD_DOCUMENTS'],
}

/**
 * Check if a role has a given permission.
 */
export function hasPermission(role, permission) {
  return (ROLE_PERMISSIONS[role] || []).includes(permission)
}

// ── Current account ────────────────────────────────────────────────────
// The account shown is the one in the store session: a customer login's own account (the server
// pins it too), or for staff the account they chose. With none chosen, the server names one:
// a real active customer, never a made-up one.
const SESSION_KEY = 'steelwise_customer_session'
// Ids that sessions saved by older versions of the store carried; they name no real account.
export const LEGACY_ACCOUNT_IDS = new Set(['cust-001', 'ACME'])

export function currentAccountId() {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    const id = raw ? JSON.parse(raw).customerId : null
    return id && !LEGACY_ACCOUNT_IDS.has(id) ? id : null
  } catch { return null }
}

/** The default account from the server: { id, code, name } or null when no customer exists yet. */
export async function getDefaultAccount() {
  const res = await fetch(`${API_BASE}/enterprise/default-account`)
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to load the customer account')
  return (await res.json()).data || null
}

let pendingDefault = null
/** The account to read: the session's, else the server's default (remembered in the session). */
export async function resolveAccountId() {
  const id = currentAccountId()
  if (id) return id
  pendingDefault = pendingDefault || getDefaultAccount().finally(() => { pendingDefault = null })
  const account = await pendingDefault
  if (!account) throw new Error('There is no customer account to show yet.')
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    const saved = raw ? JSON.parse(raw) : {}
    localStorage.setItem(SESSION_KEY, JSON.stringify({ ...saved, customerId: account.id, customerName: account.name }))
  } catch { /* the account is still used for this read */ }
  return account.id
}

async function query(params = {}) {
  const qs = new URLSearchParams()
  Object.entries({ accountId: await resolveAccountId(), ...params }).forEach(([k, v]) => { if (v != null && v !== '') qs.set(k, String(v)) })
  return qs
}

async function getJson(url, message) {
  const res = await fetch(url)
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || message)
  return res.json()
}

/**
 * Account profile: company, branches (divisions), price level, credit, stats.
 */
export async function getAccountProfile(accountId) {
  return getJson(`${API_BASE}/enterprise/accounts/${encodeURIComponent(accountId || await resolveAccountId())}`, 'Failed to load account')
}

/**
 * List all orders across branches. Supports filters.
 */
export async function listAccountOrders(params = {}) {
  return getJson(`${API_BASE}/enterprise/orders?${await query(params)}`, 'Failed to list account orders')
}

/**
 * Get a single order with full detail + line-level ship status.
 */
export async function getAccountOrderDetail(orderId) {
  return getJson(`${API_BASE}/enterprise/orders/${encodeURIComponent(orderId)}?${await query()}`, 'Failed to load order')
}

/**
 * List all shipments across branches.
 */
export async function listAccountShipments(params = {}) {
  return getJson(`${API_BASE}/enterprise/shipments?${await query(params)}`, 'Failed to list shipments')
}

/**
 * List all documents across branches with filtering.
 */
export async function listAccountDocuments(params = {}) {
  return getJson(`${API_BASE}/enterprise/documents?${await query(params)}`, 'Failed to list documents')
}

function fileNameFrom(res, fallback) {
  const m = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')
  return m ? m[1] : fallback
}

/**
 * Download a single document by ID. Returns { data: Blob, filename }.
 */
export async function downloadDocument(docId) {
  const res = await fetch(`${API_BASE}/enterprise/documents/${encodeURIComponent(docId)}/download`)
  if (!res.ok) throw new Error('Download failed')
  return { data: await res.blob(), filename: fileNameFrom(res, `${docId}.txt`) }
}

/**
 * Bulk download documents as ZIP. Returns { data: Blob, filename }.
 */
export async function bulkDownloadDocuments(docIds) {
  const res = await fetch(`${API_BASE}/enterprise/documents/bulk-download`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ documentIds: docIds }),
  })
  if (!res.ok) throw new Error('Bulk download failed')
  return { data: await res.blob(), filename: fileNameFrom(res, 'documents.zip') }
}

/**
 * Export orders to CSV.
 */
export async function exportOrdersCSV(params = {}) {
  const res = await fetch(`${API_BASE}/enterprise/orders/export?${await query(params)}`)
  if (!res.ok) throw new Error('Export failed')
  return { data: await res.text(), filename: fileNameFrom(res, `orders-export-${new Date().toISOString().split('T')[0]}.csv`) }
}

/**
 * Get account-level KPIs.
 */
export async function getAccountKPIs(accountId) {
  return getJson(`${API_BASE}/enterprise/accounts/${encodeURIComponent(accountId || await resolveAccountId())}/kpis`, 'Failed to load KPIs')
}

// ── Document type labels ───────────────────────────────────────────────────
export const DOC_TYPE_LABELS = {
  MTR: 'Mill Test Report',
  PACKING_LIST: 'Packing List',
  BOL: 'Bill of Lading',
  INVOICE: 'Invoice',
  COC: 'Certificate of Conformance',
  PO: 'Purchase Order',
  QUOTE: 'Quote',
}

export const DOC_TYPE_COLORS = {
  MTR: 'info',
  PACKING_LIST: 'default',
  BOL: 'secondary',
  INVOICE: 'warning',
  COC: 'success',
  PO: 'primary',
  QUOTE: 'default',
}
