/**
 * promiseApi.js: the ship-date promise (next-day, cut-off, closed days, capacity caution).
 *
 * The answer comes from the server (POST /api/ecom/promise/evaluate, backend lib/promise.js): it reads the
 * branch's saved cut-off rule and the server's clock in the branch's time zone. Nothing is worked out here
 * except the processing hours of the steps the person picked, from the recipes on file.
 *
 * Returns { data: PromiseEvaluation }:
 * { status, message, cutoffLocal, cutoffMet, nowLocal, requestedShipDate,
 *   earliestShipDate, suggestedDates, reasons, locationId, division, pickupSameDayEnabled, capacityNote }
 */
import { estimateForPromise } from './processingRecipesApi'

const API_BASE = import.meta.env.VITE_API_URL || '/api'

/**
 * @param {Object} params
 * @param {string} params.locationId
 * @param {string} params.division - METALS, PLASTICS, etc.
 * @param {string} [params.requestedShipDate] - YYYY-MM-DD, or empty for "tomorrow"
 * @param {Object} [params.itemsSummary] - { totalQty, totalWeight, processingStepsCount, processingStepsDetail }
 */
export async function evaluatePromise({ locationId, division, requestedShipDate, itemsSummary }) {
  if (!locationId) {
    return { data: { status: 'YELLOW', message: 'Pick a location to see when this can ship.', cutoffLocal: null, cutoffMet: null, requestedShipDate: requestedShipDate || null, earliestShipDate: null, suggestedDates: [], reasons: ['NO_RULES'], capacityNote: null } }
  }
  let summary = itemsSummary
  if (itemsSummary?.processingStepsDetail?.length) {
    const { processingStepsDetail, ...rest } = itemsSummary
    let processingHours
    try { processingHours = estimateForPromise(processingStepsDetail, itemsSummary.division || division).totalHours } catch { processingHours = undefined }
    summary = { ...rest, processingStepsCount: rest.processingStepsCount ?? processingStepsDetail.length, processingHours }
  }
  const res = await fetch(`${API_BASE}/ecom/promise/evaluate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ locationId, division, requestedShipDate: requestedShipDate || undefined, itemsSummary: summary }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error || 'The ship date could not be checked')
  return body
}

// The server's reason codes, in words a customer reads. A closed period carries its own reason.
const REASON_WORDS = {
  NO_RULES: 'Cut-off times are not set for this location',
  CUTOFF_PASSED: "Past today's cut-off",
  NON_SHIP_DAY: 'The location does not ship that day',
  BLACKOUT_WINDOW: 'The location is closed that day',
  DATE_IN_PAST: 'That date has passed',
  SAME_DAY_NOT_AVAILABLE: 'Same-day is not offered',
  NEXT_DAY_DISABLED: 'Next-day is not offered',
  CAPACITY_RISK: 'Large or heavily processed order',
}
export const promiseReasonText = (reason) => (String(reason).startsWith('BLACKOUT: ') ? String(reason).slice(10) : REASON_WORDS[reason] || null)

/**
 * Build a promise snapshot object suitable for saving on an order.
 */
export function buildPromiseSnapshot(evaluation) {
  if (!evaluation) return null
  return {
    evaluatedAt: new Date().toISOString(),
    locationId: evaluation.locationId,
    division: evaluation.division,
    status: evaluation.status,
    message: evaluation.message,
    cutoffLocal: evaluation.cutoffLocal,
    cutoffMet: evaluation.cutoffMet,
    earliestShipDate: evaluation.earliestShipDate,
    requestedShipDate: evaluation.requestedShipDate,
    reasons: evaluation.reasons || [],
  }
}
