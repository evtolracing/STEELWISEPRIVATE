/**
 * Shared pieces of the supplier quality and customer quality screens: the server call, formats,
 * status chips, the list loader, and the 8D step panel a SCAR and a CAR both use.
 * Everything shown comes from /api/supplier-quality and /api/customer-quality.
 */
import { useState, useEffect, useCallback, useRef } from 'react'
import {
  Box, Paper, Typography, Chip, Stack, Button, Dialog, DialogTitle, DialogContent, DialogActions, TextField, Alert, Snackbar,
  TableRow, TableCell, TablePagination, IconButton, Tooltip, LinearProgress, Tabs, Tab,
} from '@mui/material'
import { CheckCircle as DoneIcon, RadioButtonUnchecked as OpenIcon, Undo as UndoIcon, Edit as EditIcon } from '@mui/icons-material'

export const SQ = '/api/supplier-quality'
export const CQ = '/api/customer-quality'

export async function call(url, method = 'GET', body) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const out = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(out.error || 'The request failed')
    err.status = res.status
    err.body = out
    throw err
  }
  return out
}

export const query = (params) => {
  const q = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => { if (v !== '' && v != null) q.set(k, v) })
  const s = q.toString()
  return s ? `?${s}` : ''
}

// ── Formats ─────────────────────────────────────────────────────────────────────────────────────
export const fmtDate = (v) => {
  if (!v) return ''
  const s = String(v)
  // A date with no time is a calendar day: show that day whatever the browser's time zone.
  const d = /^\d{4}-\d{2}-\d{2}(T00:00:00(\.000)?Z)?$/.test(s) ? new Date(`${s.slice(0, 10)}T12:00:00`) : new Date(s)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}
export const fmtDateTime = (v) => {
  if (!v) return ''
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}
export const dayValue = (v) => (v ? String(v).slice(0, 10) : '')
export const fmtNum = (v, digits = 0) => (v == null || v === '' ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }))
export const fmtQty = (v, unit) => (v == null ? '' : `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${String(unit || '').toLowerCase()}`.trim())
export const money = (v) => (v == null ? '' : Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD' }))
export const fmtSize = (r) => [r?.thicknessIn, r?.widthIn, r?.lengthIn].filter((x) => x != null && Number(x) > 0).map((x) => `${Number(x)}"`).join(' x ')
/** RETURN_TO_VENDOR -> Return to vendor */
export const words = (v) => {
  if (!v) return ''
  const s = String(v).replace(/_/g, ' ').toLowerCase()
  return s.charAt(0).toUpperCase() + s.slice(1)
}

const TONES = {
  APPROVED: 'success', PASSED: 'success', CLOSED: 'default', EFFECTIVE: 'success', ACCEPTED: 'success', RELEASED: 'success', VALID: 'success', A: 'success', B: 'success', LOW: 'default',
  CONDITIONAL: 'warning', IN_PROGRESS: 'info', INVESTIGATING: 'info', RESPONDED: 'info', VERIFYING: 'info', VERIFICATION: 'info', ISSUED: 'warning', DISPOSITIONED: 'info',
  EXPIRING: 'warning', C: 'warning', MEDIUM: 'warning', MINOR: 'default', MAJOR: 'warning', NORMAL: 'default', AWAITING: 'warning', TRIAGE: 'warning', OPEN: 'warning',
  DISQUALIFIED: 'error', FAILED: 'error', REJECTED: 'error', NOT_EFFECTIVE: 'error', EXPIRED: 'error', D: 'error', F: 'error', HIGH: 'error', CRITICAL: 'error', ACTIVE: 'error', HOLD: 'error',
  PENDING: 'default', DRAFT: 'default', CANCELLED: 'default',
}
export function StatusChip({ value, label, size = 'small', variant }) {
  if (!value) return null
  const tone = TONES[value] || 'default'
  return <Chip size={size} label={label || words(value)} color={tone} variant={variant || (tone === 'default' ? 'outlined' : 'filled')} />
}

// ── Loading a list or a record ──────────────────────────────────────────────────────────────────
/** Loads `url` whenever it changes. reload() asks again. A slower earlier answer never overwrites a later one. */
export function useLoad(url, { skip = false } = {}) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(!skip)
  const [error, setError] = useState('')
  const turn = useRef(0)
  const reload = useCallback(async () => {
    if (skip || !url) return null
    const mine = ++turn.current
    setLoading(true)
    try {
      const out = await call(url)
      if (mine === turn.current) { setData(out); setError('') }
      return out
    } catch (e) {
      if (mine === turn.current) setError(e.message)
      return null
    } finally {
      if (mine === turn.current) setLoading(false)
    }
  }, [url, skip])
  useEffect(() => { reload() }, [reload])
  return { data, loading, error, reload, setData }
}

/** A value that follows what is typed after a short pause, so a search does not ask the server on every key. */
export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}

/** A message at the foot of the screen. useToast() gives [element, say]. */
export function useToast() {
  const [toast, setToast] = useState(null)
  const say = useCallback((message, severity = 'success') => setToast({ message, severity }), [])
  const element = (
    <Snackbar open={Boolean(toast)} autoHideDuration={5000} onClose={() => setToast(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
      {toast ? <Alert severity={toast.severity} onClose={() => setToast(null)} variant="filled">{toast.message}</Alert> : undefined}
    </Snackbar>
  )
  return [element, say]
}

// ── Layout ──────────────────────────────────────────────────────────────────────────────────────
export function PageHeader({ icon: Icon, title, subtitle, children }) {
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', md: 'center' }} spacing={2} sx={{ mb: 2 }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        {Icon && <Icon color="primary" sx={{ fontSize: 34 }} />}
        <Box>
          <Typography variant="h5" component="h1" fontWeight={600}>{title}</Typography>
          {subtitle && <Typography variant="body2" color="text.secondary">{subtitle}</Typography>}
        </Box>
      </Stack>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>{children}</Stack>
    </Stack>
  )
}

/** Count tiles. A tile with onClick filters the list; the active one is outlined. */
export function Tiles({ items }) {
  return (
    <Stack direction="row" spacing={1.5} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
      {items.map((t) => (
        <Paper
          key={t.label} variant="outlined" data-tile={t.label}
          onClick={t.onClick} onKeyDown={t.onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); t.onClick() } } : undefined}
          role={t.onClick ? 'button' : undefined} tabIndex={t.onClick ? 0 : undefined}
          sx={{ px: 2, py: 1.25, minWidth: 132, cursor: t.onClick ? 'pointer' : 'default', borderColor: t.active ? 'primary.main' : undefined, borderWidth: t.active ? 2 : 1 }}
        >
          <Typography variant="h5" fontWeight={600} color={t.color || 'text.primary'}>{t.value ?? 0}</Typography>
          <Typography variant="caption" color="text.secondary">{t.label}</Typography>
        </Paper>
      ))}
    </Stack>
  )
}

/** Status tabs with the count of each. `counts` is { STATUS: n }; '' is every status. */
export function StatusTabs({ value, onChange, statuses, counts = {}, allLabel = 'All', labels = {} }) {
  const total = statuses.reduce((sum, s) => sum + (counts[s] || 0), 0)
  return (
    <Tabs value={value} onChange={(e, v) => onChange(v)} variant="scrollable" scrollButtons="auto" sx={{ borderBottom: 1, borderColor: 'divider', mb: 1 }}>
      <Tab value="" label={`${allLabel} (${counts.ALL ?? total})`} />
      {statuses.map((s) => <Tab key={s} value={s} label={`${labels[s] || words(s)} (${counts[s] || 0})`} />)}
    </Tabs>
  )
}

export function EmptyRow({ colSpan, loading, error, children }) {
  return (
    <TableRow>
      <TableCell colSpan={colSpan} align="center" sx={{ py: 5 }}>
        {error ? <Alert severity="error" sx={{ display: 'inline-flex' }}>{error}</Alert>
          : loading ? <Typography color="text.secondary">Loading</Typography>
            : <Typography color="text.secondary">{children}</Typography>}
      </TableCell>
    </TableRow>
  )
}

export function Pager({ total, limit, offset, onChange }) {
  if (!total || total <= limit) return null
  return (
    <TablePagination
      component="div" count={total} rowsPerPage={limit} page={Math.floor(offset / limit)} rowsPerPageOptions={[limit]}
      onPageChange={(e, page) => onChange(page * limit)}
    />
  )
}

export function Field({ label, children }) {
  return (
    <Box sx={{ minWidth: 140 }}>
      <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
      <Typography variant="body2" component="div">{children || '—'}</Typography>
    </Box>
  )
}

/**
 * A dialog that asks for one piece of text (a reason, a note) before an action.
 * onConfirm(text) may throw: the message is shown and the dialog stays open.
 */
export function ReasonDialog({ open, title, label = 'Reason', hint, confirmLabel = 'Save', required = true, minLength = 0, color = 'primary', onClose, onConfirm, children }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setValue(''); setError('') } }, [open])
  const go = async () => {
    setBusy(true); setError('')
    try { await onConfirm(value.trim()) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {hint && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{hint}</Typography>}
        {children}
        <TextField label={label} value={value} onChange={(e) => setValue(e.target.value)} fullWidth multiline minRows={3} required={required} autoFocus sx={{ mt: 1 }} inputProps={{ 'data-field': 'reason' }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" color={color} onClick={go} disabled={busy || (required && value.trim().length < Math.max(1, minLength))}>{confirmLabel}</Button>
      </DialogActions>
    </Dialog>
  )
}

// ── The 8D steps of a SCAR or a CAR ─────────────────────────────────────────────────────────────
/**
 * steps      as the server describes them: { step, code, title, hint, summary, dueDate, done, overdue, completedAt, completedBy }
 * stepsDone  how many are signed off, in order
 * locked     true when the record is closed or cancelled: nothing can be changed
 * act(path, method, body)  performs the change on the record and reloads it; throws with the server's reason
 */
export function EightDSteps({ steps = [], stepsDone = 0, locked = false, act }) {
  const [open, setOpen] = useState(null) // { step, mode: 'complete' | 'due' }
  const [summary, setSummary] = useState('')
  const [due, setDue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const start = (s, mode) => { setOpen({ ...s, mode }); setSummary(s.summary || ''); setDue(dayValue(s.dueDate)); setError('') }
  const run = async (fn) => {
    setBusy(true); setError('')
    try { await fn(); setOpen(null) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Box data-panel="eight-d">
      <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 1 }}>
        <Typography variant="subtitle2">8D steps</Typography>
        <Box sx={{ flex: 1 }}><LinearProgress variant="determinate" value={(stepsDone / 8) * 100} sx={{ height: 8, borderRadius: 4 }} /></Box>
        <Typography variant="caption" color="text.secondary">{stepsDone} of 8 signed off</Typography>
      </Stack>
      {steps.map((s) => (
        <Paper key={s.step} variant="outlined" data-step={s.step} sx={{ p: 1.25, mb: 0.75, bgcolor: s.done ? 'action.hover' : undefined }}>
          <Stack direction="row" spacing={1.5} alignItems="flex-start">
            {s.done ? <DoneIcon color="success" fontSize="small" sx={{ mt: 0.25 }} /> : <OpenIcon color={s.overdue ? 'error' : 'disabled'} fontSize="small" sx={{ mt: 0.25 }} />}
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="body2" fontWeight={600}>{s.code} {s.title}</Typography>
                {s.done
                  ? <Typography variant="caption" color="text.secondary">Signed off {fmtDate(s.completedAt)}{s.completedBy ? ` by ${s.completedBy}` : ''}</Typography>
                  : s.dueDate && <Typography variant="caption" color={s.overdue ? 'error' : 'text.secondary'}>Due {fmtDate(s.dueDate)}{s.overdue ? ' (overdue)' : ''}</Typography>}
              </Stack>
              <Typography variant="body2" color={s.summary ? 'text.primary' : 'text.secondary'} sx={{ whiteSpace: 'pre-wrap' }}>{s.summary || s.hint}</Typography>
            </Box>
            {!locked && !s.done && s.step === stepsDone + 1 && <Button size="small" variant="contained" onClick={() => start(s, 'complete')} data-action={`sign-off-${s.step}`}>Sign off</Button>}
            {!locked && !s.done && (
              <Tooltip title="Change the due date"><IconButton size="small" onClick={() => start(s, 'due')} aria-label={`Change the due date of ${s.code}`}><EditIcon fontSize="small" /></IconButton></Tooltip>
            )}
            {!locked && s.done && s.step === stepsDone && (
              <Tooltip title="Reopen this step"><IconButton size="small" onClick={() => start(s, 'reopen')} aria-label={`Reopen ${s.code}`} data-action={`reopen-${s.step}`}><UndoIcon fontSize="small" /></IconButton></Tooltip>
            )}
          </Stack>
        </Paper>
      ))}
      <Dialog open={Boolean(open)} onClose={busy ? undefined : () => setOpen(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{open?.mode === 'complete' ? `Sign off ${open?.code} ${open?.title}` : open?.mode === 'reopen' ? `Reopen ${open?.code} ${open?.title}` : `${open?.code} ${open?.title}: due date`}</DialogTitle>
        <DialogContent>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          {open?.mode === 'complete' && (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{open.hint}</Typography>
              <TextField label="What was done" value={summary} onChange={(e) => setSummary(e.target.value)} fullWidth multiline minRows={3} autoFocus required inputProps={{ 'data-field': 'step-summary' }} />
            </>
          )}
          {open?.mode === 'due' && <TextField label="Due date" type="date" value={due} onChange={(e) => setDue(e.target.value)} fullWidth InputLabelProps={{ shrink: true }} sx={{ mt: 1 }} />}
          {open?.mode === 'reopen' && <Typography variant="body2">The sign-off is removed and the step is open again. What was written stays.</Typography>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(null)} disabled={busy}>Cancel</Button>
          {open?.mode === 'complete' && <Button variant="contained" disabled={busy || summary.trim().length < 3} onClick={() => run(() => act(`/steps/${open.step}/complete`, 'POST', { summary: summary.trim() }))}>Sign off</Button>}
          {open?.mode === 'due' && <Button variant="contained" disabled={busy || !due} onClick={() => run(() => act(`/steps/${open.step}`, 'PUT', { dueDate: due }))}>Save</Button>}
          {open?.mode === 'reopen' && <Button variant="contained" color="warning" disabled={busy} onClick={() => run(() => act(`/steps/${open.step}/reopen`, 'POST', {}))}>Reopen</Button>}
        </DialogActions>
      </Dialog>
    </Box>
  )
}
