/**
 * useFulfillmentOverride — Hook to log when a user overrides the recommended branch.
 *
 * Each one is written to the audit log on the server (POST /api/ecom/fulfillment-overrides).
 * Returns { overrides, logOverride, lastOverride }.
 */
import { useState, useCallback, useRef } from 'react'

const API_BASE = import.meta.env.VITE_API_URL || '/api'

/**
 * @param {string} context - 'CSR_INTAKE' | 'ECOMMERCE_CHECKOUT' | 'POS'
 */
export default function useFulfillmentOverride(context = 'UNKNOWN') {
  const [overrides, setOverrides] = useState([])
  const seqRef = useRef(0)

  /**
   * Log an override event.
   * @param {Object} params
   * @param {string} params.recommendedLocationId
   * @param {string} params.recommendedLocationName
   * @param {string} params.selectedLocationId
   * @param {string} params.selectedLocationName
   * @param {string} [params.reason] - user-supplied reason
   * @param {number} [params.recommendedScore]
   * @param {number} [params.selectedScore]
   * @param {Object} [params.meta] - extra data (orderId, division, etc.)
   */
  const logOverride = useCallback(async (params) => {
    const entry = {
      id: `ovr-${++seqRef.current}-${Date.now()}`,
      context,
      timestamp: new Date().toISOString(),
      ...params,
    }

    setOverrides(prev => [...prev, entry])

    // Kept in the audit log on the server. The choice itself never waits on this.
    try {
      await fetch(`${API_BASE}/ecom/fulfillment-overrides`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry),
      })
    } catch {
      // the branch choice stands even when the record could not be written
    }

    return entry
  }, [context])

  const lastOverride = overrides.length > 0 ? overrides[overrides.length - 1] : null

  return { overrides, logOverride, lastOverride }
}
