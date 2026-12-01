// Small shared pieces of the training, contractor and maintenance screens.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Box, Card, CardContent, Chip, LinearProgress, Snackbar, TableCell, TableRow, Typography } from '@mui/material'

export const errorText = (e, fallback) => e?.response?.data?.error || e?.message || fallback
export const day = (d) => (d ? new Date(d).toLocaleDateString() : '')
export const dateTime = (d) => (d ? new Date(d).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
export const time = (d) => (d ? new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '')
export const usd = (n) => `$${(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const words = (s) => String(s || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
export const isoDay = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '')
/** The person's own calendar day (not the UTC day) as YYYY-MM-DD, for date inputs. */
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const daysFromNow = (n) => localDay(new Date(Date.now() + n * 86400000))
/** A date input's day as a timestamp: today means now (so it is never in the future), any other day means its midday. */
export const dayStamp = (iso) => (iso === localDay() ? new Date() : new Date(`${iso}T12:00:00`)).toISOString()

/** Loads data from the server: { data, error, loading, reload }. Keeps the last answer while reloading. */
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true })
  const seq = useRef(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps)
  const reload = useCallback(async () => {
    const mine = ++seq.current
    setState((s) => ({ ...s, loading: true }))
    try {
      const data = await run()
      if (mine === seq.current) setState({ data, error: null, loading: false })
    } catch (e) {
      if (mine === seq.current) setState((s) => ({ ...s, error: errorText(e, 'Could not load this. Try again.'), loading: false }))
    }
  }, [run])
  useEffect(() => { reload() }, [reload])
  return { ...state, reload }
}

export function PageHeader({ title, subtitle, actions }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' }, flexDirection: { xs: 'column', md: 'row' }, gap: 2, mb: 3 }}>
      <Box>
        <Typography variant="h4" component="h1" fontWeight={600}>{title}</Typography>
        {subtitle && <Typography variant="body2" color="text.secondary">{subtitle}</Typography>}
      </Box>
      {actions && <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>{actions}</Box>}
    </Box>
  )
}

export function Stat({ label, value, hint, tone }) {
  const color = tone === 'bad' ? 'error.main' : tone === 'warn' ? 'warning.main' : tone === 'good' ? 'success.main' : 'text.primary'
  return (
    <Card variant="outlined" sx={{ height: '100%' }}>
      <CardContent>
        <Typography variant="body2" color="text.secondary">{label}</Typography>
        <Typography variant="h4" fontWeight={600} sx={{ color }} data-stat={label}>{value ?? '—'}</Typography>
        {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
      </CardContent>
    </Card>
  )
}

export function Loading({ on }) { return on ? <LinearProgress sx={{ mb: 2 }} /> : null }
export function ErrorLine({ error }) { return error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null }
export function EmptyRow({ cols, children }) {
  return <TableRow><TableCell colSpan={cols} align="center" sx={{ py: 4, color: 'text.secondary' }}>{children}</TableCell></TableRow>
}

const TONES = {
  VALID: 'success', OK: 'success', APPROVED: 'success', COMPLETED: 'success', CLOSED: 'success', NOT_DUE: 'success', CHECKED_IN: 'info', ON_SITE: 'info',
  EXPIRING: 'warning', LOW: 'warning', DUE_SOON: 'warning', PENDING: 'warning', ASSIGNED: 'info', IN_PROGRESS: 'info', DUE: 'warning', SCHEDULED: 'info',
  EXPIRED: 'error', OVERDUE: 'error', OUT: 'error', REJECTED: 'error', SUSPENDED: 'default', MISSING: 'error', EMERGENCY: 'error', HIGH: 'warning',
  CANCELLED: 'default', INACTIVE: 'default', NONE: 'default', OVER: 'info', WAIVED: 'default',
}
const LABELS = { NOT_DUE: 'On schedule', DUE_SOON: 'Due soon', NO_EXPIRY: 'No expiry', OUT: 'Out of stock', LOW: 'Reorder', OVER: 'Over max', OK: 'In stock', MISSING: 'Not on file', EXPIRING: 'Expiring soon' }
export function Status({ value, label }) {
  if (!value) return null
  return <Chip size="small" color={TONES[value] || 'default'} label={label || LABELS[value] || words(value)} variant={TONES[value] === 'default' ? 'outlined' : 'filled'} />
}

/** A short message after a save: { notice, say } */
export function useNotice() {
  const [msg, setMsg] = useState(null)
  const notice = <Snackbar open={Boolean(msg)} autoHideDuration={4000} onClose={() => setMsg(null)} message={msg || ''} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} />
  return { notice, say: setMsg }
}
