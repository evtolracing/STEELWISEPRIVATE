/**
 * useDemandShaping — Hook for loading & interacting with demand shaping suggestions.
 *
 * Auto-fetches suggestions when order context changes (branch, priority, date, lines).
 * Provides accept/dismiss handlers that update form state and record analytics.
 *
 * Tips the person accepts are kept in `taken` and sent with the order (`demandShapingTips`): the server checks
 * them and takes their discount off the line prices (2026-12-07). A tip the order stops following (a sooner
 * date, a faster priority, another branch) is let go here as it is on the server.
 */
import { useState, useCallback, useRef, useEffect } from 'react'
import {
  getDemandSuggestions,
  acceptSuggestion,
  dismissSuggestion,
} from '../services/demandShapingApi'

/**
 * @param {object} ctx  — reactive order context
 * @param {string}  ctx.branchKey
 * @param {string}  ctx.priority
 * @param {string}  ctx.division
 * @param {string}  ctx.requestedDate
 * @param {Array}   ctx.lines
 * @param {string}  ctx.source — 'CSR' | 'ECOMMERCE'
 * @param {object} options
 * @param {function} options.onApply — called with { field, value } when suggestion is accepted
 * @param {number}   [options.maxCombinedPct=10] — the most all tips together take off (the server's setting decides)
 */

const RANK = { LOW: 0, STANDARD: 1, RUSH: 2, HOT: 3, EMERGENCY: 4 }

/** Whether the order still does what a taken tip asked. The server checks the same on save. */
export function tipHolds(tip, ctx) {
  const value = tip.actionPayload?.value
  if (tip.type === 'ALT_DATE' || tip.type === 'OFF_PEAK') return Boolean(ctx.requestedDate && value && String(ctx.requestedDate).slice(0, 10) >= String(value))
  if (tip.type === 'NON_RUSH') return (RANK[String(ctx.priority || 'STANDARD').toUpperCase()] ?? 9) <= (RANK[String(value).toUpperCase()] ?? -1)
  if (tip.type === 'ALT_BRANCH') return true // the screen names a branch by code, id or name; the server checks it
  return false
}

/** The discount the taken tips give: the best date tip plus the best priority tip, capped. */
export function estimatedPct(taken, cap = 10) {
  const best = (types) => Math.max(0, ...taken.filter(t => types.includes(t.type)).map(t => Number(t.savingsPct) || 0))
  return Math.min(cap, best(['ALT_DATE', 'OFF_PEAK']) + best(['NON_RUSH']))
}

export default function useDemandShaping(ctx = {}, options = {}) {
  const [suggestions, setSuggestions] = useState([])
  const [taken, setTaken] = useState([])
  const [loading, setLoading] = useState(false)
  const debounceRef = useRef(null)
  const lastCtxRef = useRef('')

  // Debounced fetch — avoids flooding API on every keystroke
  const fetchSuggestions = useCallback(async (context) => {
    setLoading(true)
    try {
      const { data } = await getDemandSuggestions(context)
      setSuggestions(data || [])
    } catch (err) {
      console.warn('Demand shaping suggestions unavailable:', err)
      setSuggestions([])
    } finally {
      setLoading(false)
    }
  }, [])

  // Auto-refresh when context changes (debounced 600ms)
  useEffect(() => {
    const ctxKey = JSON.stringify({
      b: ctx.branchKey,
      p: ctx.priority,
      d: ctx.division,
      dt: ctx.requestedDate,
      n: ctx.lines?.length,
      c: ctx.customerId,
    })
    if (ctxKey === lastCtxRef.current) return
    lastCtxRef.current = ctxKey

    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => fetchSuggestions(ctx), 600)

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [ctx.branchKey, ctx.priority, ctx.division, ctx.requestedDate, ctx.lines?.length, ctx.customerId, fetchSuggestions])

  // A taken tip the order no longer follows is let go, so its discount is not shown or sent.
  useEffect(() => {
    setTaken(prev => {
      const next = prev.filter(t => tipHolds(t, ctx))
      return next.length === prev.length ? prev : next
    })
  }, [ctx.requestedDate, ctx.priority])

  // Accept handler — apply suggestion to form + record analytics
  const handleAccept = useCallback(async (suggestion) => {
    // Apply the field change
    if (suggestion.actionPayload && options.onApply) {
      options.onApply(suggestion.actionPayload)
    }
    // Tips that change the order are kept and sent with it; one date tip at a time.
    if (['ALT_DATE', 'OFF_PEAK', 'NON_RUSH', 'ALT_BRANCH'].includes(suggestion.type)) {
      const dateTip = (t) => t.type === 'ALT_DATE' || t.type === 'OFF_PEAK'
      setTaken(prev => [...prev.filter(t => t.type !== suggestion.type && !(dateTip(t) && dateTip(suggestion))), suggestion])
    }

    // Record acceptance (fire-and-forget)
    acceptSuggestion(suggestion.id).catch(() => {})

    // Remove from list
    setSuggestions(prev => prev.filter(s => s.id !== suggestion.id))
  }, [options])

  // Dismiss handler
  const handleDismiss = useCallback(async (suggestion) => {
    dismissSuggestion(suggestion.id, 'user_dismissed').catch(() => {})
    setSuggestions(prev => prev.filter(s => s.id !== suggestion.id))
  }, [])

  const removeTaken = useCallback((tip) => setTaken(prev => prev.filter(t => t.id !== tip.id)), [])

  // Manual refresh
  const refresh = useCallback(() => {
    lastCtxRef.current = ''
    fetchSuggestions(ctx)
  }, [ctx, fetchSuggestions])

  return {
    /** Current suggestions list */
    suggestions,
    /** Loading state */
    loading,
    /** Accept a suggestion (applies + records analytics) */
    handleAccept,
    /** Dismiss a suggestion */
    handleDismiss,
    /** Force refresh */
    refresh,
    /** Tips accepted for this order */
    taken,
    /** Ids of the taken tips, to send with the order as demandShapingTips */
    takenIds: taken.map(t => t.id),
    /** Stop taking a tip */
    removeTaken,
    /** The discount the taken tips are expected to give (the server decides on save) */
    discountPct: estimatedPct(taken, options.maxCombinedPct ?? 10),
    /** Whether any suggestions are available */
    hasSuggestions: suggestions.length > 0,
    /** Total potential savings */
    totalSavings: suggestions.reduce((s, sg) => s + (sg.savingsAmount || 0), 0),
  }
}
