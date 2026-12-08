/**
 * Shared pieces of the safety screens: the API calls (/api/safety), the lists the forms pick from,
 * labels, status chips, the section tabs and a few small dialogs.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Paper, Stack, Tab, Tabs,
  TextField, Typography,
} from '@mui/material'
import client from '../../api/client'
import { SearchableTextField } from '../../components/common/SearchableSelect'

// ── API ─────────────────────────────────────────────────────────────────────────────────────────
const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.round(performance.now() * 1000)}`)
export const safetyApi = {
  get: (path, params) => client.get(`/safety${path}`, { params }).then((r) => r.data),
  post: (path, body = {}, key) => client.post(`/safety${path}`, body, key ? { headers: { 'Idempotency-Key': key } } : undefined).then((r) => r.data),
  patch: (path, body = {}) => client.patch(`/safety${path}`, body).then((r) => r.data),
  put: (path, body = {}) => client.put(`/safety${path}`, body).then((r) => r.data),
}
/** One request key per open form: a double click or a resend after a lost answer does not create twice. */
export function useRequestKey() {
  const ref = useRef(newKey())
  return [ref.current, () => { ref.current = newKey() }]
}

let lookupCache = null
export function useLookups() {
  const [data, setData] = useState(lookupCache)
  const [error, setError] = useState(null)
  const reload = useCallback(() => safetyApi.get('/lookups').then((d) => { lookupCache = d; setData(d) }).catch((e) => setError(errorText(e, 'Could not load the locations and people'))), [])
  useEffect(() => { if (!lookupCache) reload() }, [reload])
  return { lookups: data, lookupError: error, reloadLookups: reload }
}
export const forgetLookups = () => { lookupCache = null }

// ── Text ────────────────────────────────────────────────────────────────────────────────────────
export const errorText = (e, fallback) => e?.response?.data?.error || e?.message || fallback
export const label = (code) => {
  if (!code) return ''
  const s = String(code).toLowerCase().replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}
export const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '')
export const dateTime = (d) => (d ? new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
/** For <input type="date"> and type="datetime-local">. */
export const dateInput = (d) => { if (!d) return ''; const x = new Date(d); return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
export const dateTimeInput = (d) => { if (!d) return ''; const x = new Date(d); return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }
export const inDays = (n, hour = 17) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(hour, 0, 0, 0); return d }
export const lines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean)

// ── Status colors ───────────────────────────────────────────────────────────────────────────────
const COLORS = {
  DRAFT: 'default', SUBMITTED: 'info', TRIAGED: 'info', INVESTIGATING: 'warning', CAPA_ASSIGNED: 'warning', VERIFICATION: 'secondary', CLOSED: 'success', REOPENED: 'error',
  ASSIGNED: 'info', IN_PROGRESS: 'warning', PENDING_VERIFICATION: 'secondary', VERIFIED: 'success', OVERDUE: 'error', ESCALATED: 'error',
  SCHEDULED: 'info', PENDING_REVIEW: 'secondary', COMPLETED: 'success', CANCELLED: 'default',
  APPROVED: 'info', ACTIVE: 'warning', SUSPENDED: 'error', EXPIRED: 'default',
  OPEN: 'warning', RESOLVED: 'success', DEFERRED: 'default', WAIVED: 'default',
  CLEARED: 'success', UNDER_INVESTIGATION: 'warning', MITIGATION_IN_PROGRESS: 'warning', PENDING_APPROVAL: 'secondary',
  CRITICAL: 'error', HIGH: 'error', MAJOR: 'error', MEDIUM: 'warning', MODERATE: 'warning', LOW: 'default', MINOR: 'default',
  SERIOUS: 'error', SEVERE: 'error', FATALITY: 'error', FIRST_AID: 'info', NEAR_MISS: 'default',
  SAFE_BEHAVIOR: 'success', POSITIVE_RECOGNITION: 'success', AT_RISK_BEHAVIOR: 'warning', HAZARD: 'error',
}
export function StatusChip({ value, text, color, ...rest }) {
  if (!value && !text) return null
  return <Chip size="small" label={text || label(value)} color={color || COLORS[value] || 'default'} variant={COLORS[value] === 'default' ? 'outlined' : 'filled'} {...rest} />
}

// ── Layout ──────────────────────────────────────────────────────────────────────────────────────
const SECTIONS = [
  ['/safety', 'Overview'], ['/safety/incidents', 'Incidents'], ['/safety/inspections', 'Inspections'], ['/safety/permits', 'Permits'],
  ['/safety/observations', 'Observations'], ['/safety/capa', 'Corrective actions'], ['/safety/training', 'Training'],
  ['/safety/stop-work', 'Stop-work'], ['/safety/assistant', 'Assistant'],
]
export function SafetyPage({ title, subtitle, actions, children, back }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const current = [...SECTIONS].reverse().find(([p]) => pathname === p || (p !== '/safety' && pathname.startsWith(p)))?.[0] || '/safety'
  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Tabs value={current} onChange={(_, v) => navigate(v)} variant="scrollable" scrollButtons="auto" sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }} aria-label="Safety sections">
        {SECTIONS.map(([p, l]) => <Tab key={p} value={p} label={l} />)}
      </Tabs>
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 1 }}>
        {back && <Button size="small" onClick={() => navigate(back)}>Back</Button>}
        <Typography component="h1" variant="h5" fontWeight={700} sx={{ flexGrow: 1 }}>{title}</Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>{actions}</Stack>
      </Stack>
      {subtitle && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{subtitle}</Typography>}
      {children}
    </Box>
  )
}

export function Figure({ label: l, value, note, color, onClick }) {
  return (
    <Paper variant="outlined" sx={{ p: 2, height: '100%', cursor: onClick ? 'pointer' : 'default' }} onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } } : undefined}>
      <Typography variant="body2" color="text.secondary">{l}</Typography>
      <Typography variant="h4" fontWeight={700} color={color || 'text.primary'}>{value ?? '—'}</Typography>
      {note && <Typography variant="caption" color="text.secondary">{note}</Typography>}
    </Paper>
  )
}

export function Empty({ children }) {
  return <Box sx={{ py: 5, textAlign: 'center', color: 'text.secondary' }}><Typography variant="body2">{children}</Typography></Box>
}

export function Notice({ error, notice, onClose }) {
  return (
    <>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => onClose?.('error')}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => onClose?.('notice')}>{notice}</Alert>}
    </>
  )
}

// ── Fields ──────────────────────────────────────────────────────────────────────────────────────
export function BranchField({ lookups, value, onChange, label: l = 'Location', allowAll, allLabel = 'All my locations', ...rest }) {
  return (
    <SearchableTextField size="small" label={l} value={value || ''} onChange={(e) => onChange(e.target.value)} {...rest}>
      {allowAll && <MenuItem value="">{allLabel}</MenuItem>}
      {(lookups?.branches || []).map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
    </SearchableTextField>
  )
}
export function PersonField({ lookups, value, onChange, label: l = 'Person', branchId, allowNone, ...rest }) {
  const people = [...(lookups?.people || [])].sort((a, b) => (branchId ? (b.homeLocationId === branchId) - (a.homeLocationId === branchId) : 0) || a.name.localeCompare(b.name))
  return (
    <SearchableTextField size="small" label={l} value={value || ''} onChange={(e) => onChange(e.target.value)} {...rest}>
      {allowNone && <MenuItem value="">Anyone</MenuItem>}
      {people.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}{p.title ? `, ${p.title}` : ''}</MenuItem>)}
    </SearchableTextField>
  )
}
export function WorkCenterField({ lookups, branchId, value, onChange, ...rest }) {
  const list = (lookups?.workCenters || []).filter((w) => !branchId || w.locationId === branchId)
  if (!list.length) return null
  return (
    <SearchableTextField size="small" label="Machine or work center" value={value || ''} onChange={(e) => onChange(e.target.value)} {...rest}>
      <MenuItem value="">None</MenuItem>
      {list.map((w) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}
    </SearchableTextField>
  )
}
export function EnumField({ options, value, onChange, label: l, allowAll, allLabel = 'All', ...rest }) {
  return (
    <TextField select size="small" label={l} value={value || ''} onChange={(e) => onChange(e.target.value)} {...rest}>
      {allowAll && <MenuItem value="">{allLabel}</MenuItem>}
      {options.map((o) => (Array.isArray(o) ? <MenuItem key={o[0]} value={o[0]}>{o[1]}</MenuItem> : <MenuItem key={o} value={o}>{label(o)}</MenuItem>))}
    </TextField>
  )
}

/** Asks for a reason or note, then runs the step. `required` refuses an empty note. */
/**
 * A dialog whose form is filled in by its owner's open effect. It shows one render after opening, so the
 * fields never start out blank and then switch to filled (React's controlled-input warning).
 */
export function FormDialog({ open, children, ...rest }) {
  const [ready, setReady] = useState(false)
  useEffect(() => { setReady(open) }, [open])
  return <Dialog open={Boolean(open && ready)} {...rest}>{children}</Dialog>
}

export function NoteDialog({ open, title, prompt, fieldLabel = 'Notes', required, confirm = 'Save', extra, onClose, onConfirm }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  useEffect(() => { if (open) { setText(''); setError(null) } }, [open])
  const go = async () => {
    setBusy(true); setError(null)
    try { await onConfirm(text.trim()); onClose() } catch (e) { setError(errorText(e, 'That did not save')) } finally { setBusy(false) }
  }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {prompt && <Typography variant="body2" sx={{ mb: 2 }}>{prompt}</Typography>}
        {extra}
        <TextField autoFocus fullWidth multiline minRows={3} label={required ? `${fieldLabel} (required)` : fieldLabel} value={text} onChange={(e) => setText(e.target.value)} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || (required && !text.trim())} onClick={go}>{confirm}</Button>
      </DialogActions>
    </FormDialog>
  )
}

/** Raise a corrective action from an incident, defect or observation (or on its own). */
export function CapaDialog({ open, title = 'New corrective action', lookups, defaults = {}, branchId, path, showBranch, onClose, onSaved }) {
  const [f, setF] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [key, renewKey] = useRequestKey()
  useEffect(() => { if (open) { setF({ title: '', description: '', priority: 'MEDIUM', dueDate: dateInput(inDays(30)), assignedToId: '', type: 'CORRECTIVE', sourceType: 'MANAGEMENT_REVIEW', locationId: branchId || lookups?.defaultBranchId || '', ...defaults }); setError(null); renewKey() } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }))
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const body = { ...f, dueDate: f.dueDate ? new Date(`${f.dueDate}T17:00:00`).toISOString() : undefined }
      if (!showBranch) delete body.locationId
      const made = await safetyApi.post(path || '/corrective-actions', body, key)
      onSaved?.(made); onClose()
    } catch (e) { setError(errorText(e, 'The corrective action did not save')) } finally { setBusy(false) }
  }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <TextField size="small" label="What must be done" value={f.title || ''} onChange={set('title')} required inputProps={{ maxLength: 200 }} />
          <TextField size="small" label="Details" value={f.description || ''} onChange={set('description')} multiline minRows={2} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <EnumField label="Priority" options={['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']} value={f.priority} onChange={set('priority')} sx={{ minWidth: 140 }} />
            <TextField size="small" type="date" label="Due" InputLabelProps={{ shrink: true }} value={f.dueDate || ''} onChange={set('dueDate')} />
            <EnumField label="Kind" options={[['CORRECTIVE', 'Corrective'], ['PREVENTIVE', 'Preventive']]} value={f.type} onChange={set('type')} sx={{ minWidth: 140 }} />
          </Stack>
          <PersonField lookups={lookups} label="Owner" value={f.assignedToId} onChange={set('assignedToId')} branchId={branchId} required />
          {showBranch && <BranchField lookups={lookups} label="Location" value={f.locationId} onChange={set('locationId')} allowAll allLabel="Company-wide" />}
          {showBranch && (
            <EnumField label="Raised from" options={[['MANAGEMENT_REVIEW', 'Management review'], ['AUDIT', 'Audit'], ['REGULATORY', 'Regulatory'], ['OTHER', 'Other']]} value={f.sourceType || 'MANAGEMENT_REVIEW'} onChange={set('sourceType')} />
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || !String(f.title || '').trim() || !f.assignedToId} onClick={save}>Raise action</Button>
      </DialogActions>
    </FormDialog>
  )
}

export function AuditTrail({ rows }) {
  if (!rows?.length) return <Empty>No history yet.</Empty>
  return (
    <Stack spacing={1}>
      {rows.map((a) => (
        <Box key={a.id} sx={{ borderLeft: 3, borderColor: 'divider', pl: 1.5 }}>
          <Typography variant="body2"><b>{label(a.action)}</b>{a.state?.status ? ` · ${label(a.state.status)}` : ''}{a.actorName ? ` · ${a.actorName}` : ''}</Typography>
          <Typography variant="caption" color="text.secondary">{dateTime(a.timestamp)}{a.state?.notes ? ` · ${a.state.notes}` : ''}</Typography>
        </Box>
      ))}
    </Stack>
  )
}

export function KV({ k, v }) {
  return (
    <Box sx={{ mb: 1 }}>
      <Typography variant="caption" color="text.secondary">{k}</Typography>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{v || '—'}</Typography>
    </Box>
  )
}
