/**
 * splitShipmentApi.js — statuses and calculations for partial fulfillment and split shipments,
 * used by the shipping screens. Shipments themselves are read and written through the shipping API.
 */

// ─── STATUS ENUMS ────────────────────────────────────────────────────────────
export const ORDER_FULFILLMENT_STATUS = {
  UNFULFILLED: 'UNFULFILLED',
  PARTIAL:     'PARTIAL',
  FULFILLED:   'FULFILLED',
  OVERSHIPPED: 'OVERSHIPPED',
}

export const LINE_FULFILLMENT_STATUS = {
  OPEN:      'OPEN',
  PARTIAL:   'PARTIAL',
  COMPLETE:  'COMPLETE',
  CANCELLED: 'CANCELLED',
}

export const SPLIT_SHIPMENT_STATUS = {
  DRAFT:         'DRAFT',
  READY:         'READY',
  PACKED:        'PACKED',
  SHIPPED:       'SHIPPED',
  IN_TRANSIT:    'IN_TRANSIT',
  DELIVERED:     'DELIVERED',
  EXCEPTION:     'EXCEPTION',
}

/** Derive order-level fulfillment status from its lines. */
export function deriveOrderFulfillmentStatus(lines) {
  if (!lines?.length) return ORDER_FULFILLMENT_STATUS.UNFULFILLED
  const allComplete = lines.every((l) => l.qtyRemaining <= 0 || l.lineStatus === 'COMPLETE')
  const anyShipped = lines.some((l) => l.qtyShipped > 0)
  if (allComplete) return ORDER_FULFILLMENT_STATUS.FULFILLED
  if (anyShipped)  return ORDER_FULFILLMENT_STATUS.PARTIAL
  return ORDER_FULFILLMENT_STATUS.UNFULFILLED
}

/** Calculate total remaining across lines. */
export function calcRemaining(lines) {
  return {
    totalQtyRemaining: lines.reduce((s, l) => s + (l.qtyRemaining || 0), 0),
    totalWeightRemaining: lines.reduce((s, l) => s + ((l.qtyRemaining || 0) * (l.weightPerUnit || 0)), 0),
  }
}

/** Percentage shipped for a single line. */
export function lineShippedPct(line) {
  if (!line?.qtyOrdered) return 0
  return Math.min((line.qtyShipped / line.qtyOrdered) * 100, 100)
}

/** Percentage shipped for the whole order (by weight). */
export function orderShippedPct(lines) {
  if (!lines?.length) return 0
  const orderedW = lines.reduce((s, l) => s + (l.totalWeightOrdered || 0), 0)
  const shippedW = lines.reduce((s, l) => s + (l.totalWeightShipped || 0), 0)
  if (!orderedW) return 0
  return Math.min((shippedW / orderedW) * 100, 100)
}

// ─── VALIDATION ──────────────────────────────────────────────────────────────

/**
 * Validates a proposed split against order lines.
 * @param {object}   order       Full order with lines
 * @param {object[]} splitLines  Array of { lineId, qtyToShip }
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateSplit(order, splitLines) {
  const errors = []

  if (!splitLines?.length) {
    errors.push('At least one line must be included in the split.')
    return { valid: false, errors }
  }

  for (const sl of splitLines) {
    const orderLine = order.lines.find((l) => l.id === sl.lineId)
    if (!orderLine) {
      errors.push(`Line ${sl.lineId} not found on order.`)
      continue
    }
    if (sl.qtyToShip <= 0) {
      errors.push(`Line ${orderLine.lineNumber}: quantity must be > 0.`)
    }
    if (sl.qtyToShip > orderLine.qtyRemaining) {
      errors.push(
        `Line ${orderLine.lineNumber}: requested ${sl.qtyToShip} exceeds remaining ${orderLine.qtyRemaining}.`
      )
    }
  }

  return { valid: errors.length === 0, errors }
}
