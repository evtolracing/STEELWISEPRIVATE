/**
 * Executive decision log: decisions are logged, approved or rejected, carried out, and their outcome is
 * recorded against what was predicted. Every record is an ExecutiveDecision row on the server.
 */
import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid, MenuItem,
  Paper, Stack, Table, TableBody, TableCell, TableHead, TablePagination, TableRow, TextField, Typography,
} from '@mui/material'
import { Add, Assessment, Download, Edit } from '@mui/icons-material'
import client from '../../api/client'
import { activateOnKey } from '../../utils/activateOnKey'

const errorText = (e, fallback) => e?.response?.data?.error || fallback
const day = (d) => (d ? new Date(d).toLocaleDateString() : '')
const label = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())
const STATUS_COLOR = { PENDING: 'warning', APPROVED: 'info', EXECUTED: 'success', REJECTED: 'error', CANCELLED: 'default' }
const OUTCOME_COLOR = { BETTER_THAN_EXPECTED: 'success', AS_EXPECTED: 'info', WORSE_THAN_EXPECTED: 'error' }
const ACTION_LABEL = { APPROVED: 'Approve', REJECTED: 'Reject', CANCELLED: 'Cancel decision', EXECUTED: 'Mark carried out' }

/** "name: figure" lines to { name: figure } and back. */
const toPairs = (text) => Object.fromEntries(String(text || '').split('\n').map((l) => l.split(':')).filter((p) => p.length >= 2 && p[0].trim() && p.slice(1).join(':').trim()).map((p) => [p[0].trim(), p.slice(1).join(':').trim()]))
const fromPairs = (obj) => Object.entries(obj || {}).map(([k, v]) => `${k}: ${v}`).join('\n')

/** The day as the person reads it on their own calendar (YYYY-MM-DD). */
export const localDay = (d = new Date()) => {
  const x = new Date(d)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}
/**
 * The moment sent for a chosen day: the original moment when the day was not changed, now for today (noon of
 * today can still be ahead, and the server refuses a decision dated in the future), and noon of any earlier day.
 */
export function decidedMoment(day, original) {
  if (original && localDay(original) === day) return new Date(original).toISOString()
  if (day === localDay()) return new Date().toISOString()
  return new Date(`${day}T12:00:00`).toISOString()
}

function DecisionForm({ types, initial, onClose, onSaved }) {
  const editing = Boolean(initial)
  const [form, setForm] = useState({
    type: initial?.type || 'OTHER', title: initial?.title || '', description: initial?.description || '',
    conditions: (initial?.conditions || []).join('\n'), predicted: fromPairs(initial?.predictedOutcome),
    decidedAt: localDay(initial?.timestamp || new Date()),
  })
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const save = async () => {
    setBusy(true); setError(null)
    const body = {
      type: form.type, title: form.title, description: form.description,
      conditions: form.conditions.split('\n').map((c) => c.trim()).filter(Boolean),
      predictedOutcome: Object.keys(toPairs(form.predicted)).length ? toPairs(form.predicted) : null,
      decidedAt: decidedMoment(form.decidedAt, initial?.timestamp),
    }
    try {
      const r = editing ? await client.put(`/executive/decisions/${initial.id}`, body) : await client.post('/executive/decisions', body)
      onSaved(r.data)
    } catch (e) { setError(errorText(e, 'The decision was not saved')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{editing ? `Change ${initial.id}` : 'Log a decision'}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <Stack direction="row" spacing={2}>
            <TextField select label="Type" value={form.type} onChange={set('type')} sx={{ flex: 1 }}>
              {types.map((t) => <MenuItem key={t} value={t}>{label(t)}</MenuItem>)}
            </TextField>
            <TextField type="date" label="Decided on" value={form.decidedAt} onChange={set('decidedAt')} InputLabelProps={{ shrink: true }} inputProps={{ max: localDay() }} />
          </Stack>
          <TextField label="Decision" value={form.title} onChange={set('title')} required />
          <TextField label="Why, and what was weighed" value={form.description} onChange={set('description')} multiline minRows={3} />
          <TextField label="Conditions (one per line)" value={form.conditions} onChange={set('conditions')} multiline minRows={2} />
          <TextField label="Expected outcome (one per line, name: figure)" value={form.predicted} onChange={set('predicted')} multiline minRows={2} placeholder={'margin: +1.5 pts\non-time delivery: 95%'} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.title.trim()}>{editing ? 'Save changes' : 'Log decision'}</Button>
      </DialogActions>
    </Dialog>
  )
}

function OutcomeForm({ decision, onClose, onSaved }) {
  const [text, setText] = useState(fromPairs(decision.actualOutcome) || Object.keys(decision.predictedOutcome || {}).map((k) => `${k}: `).join('\n'))
  const [error, setError] = useState(null)
  const save = async () => {
    setError(null)
    try {
      const r = await client.post(`/executive/decisions/${decision.id}/outcome`, { actualOutcome: toPairs(text) })
      onSaved(r.data)
    } catch (e) { setError(errorText(e, 'The outcome was not recorded')) }
  }
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Record what happened: {decision.id}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {decision.predictedOutcome && <Typography variant="body2" gutterBottom>Expected: {fromPairs(decision.predictedOutcome).replace(/\n/g, ' · ')}</Typography>}
        <TextField fullWidth multiline minRows={3} label="Actual outcome (one per line, name: figure)" value={text} onChange={(e) => setText(e.target.value)} />
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={!Object.keys(toPairs(text)).length}>Record outcome</Button></DialogActions>
    </Dialog>
  )
}

function Detail({ decision, nextStatus, onClose, onChanged, onEdit, onOutcome }) {
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const move = async (status) => {
    setBusy(true); setError(null)
    try { onChanged((await client.put(`/executive/decisions/${decision.id}/status`, { status })).data) } catch (e) { setError(errorText(e, 'The status was not changed')) } finally { setBusy(false) }
  }
  const nexts = nextStatus[decision.status] || []
  const editable = ['PENDING', 'APPROVED'].includes(decision.status)
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        <Stack direction="row" spacing={1} alignItems="center">
          <span>{decision.id}</span>
          <Chip size="small" color={STATUS_COLOR[decision.status] || 'default'} label={label(decision.status)} />
          {decision.variance?.overall && <Chip size="small" color={OUTCOME_COLOR[decision.variance.overall]} label={label(decision.variance.overall)} />}
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="h6">{decision.title}</Typography>
        <Typography variant="body2" color="text.secondary" gutterBottom>{label(decision.type)} · decided {day(decision.timestamp)} by {decision.decisionMaker || 'unknown'}{decision.role ? ` (${label(decision.role)})` : ''}</Typography>
        {decision.description && <Typography variant="body2" sx={{ whiteSpace: 'pre-line', mb: 2 }}>{decision.description}</Typography>}
        {decision.conditions?.length > 0 && (
          <>
            <Typography variant="subtitle2">Conditions</Typography>
            <Box component="ul" sx={{ mt: 0.5 }}>{decision.conditions.map((c) => <Typography component="li" variant="body2" key={c}>{c}</Typography>)}</Box>
          </>
        )}
        <Divider sx={{ my: 2 }} />
        <Grid container spacing={2}>
          {[['Expected', decision.predictedOutcome], ['Actual', decision.actualOutcome], ['Difference', decision.variance && Object.fromEntries(Object.entries(decision.variance).filter(([k]) => k !== 'overall'))]].map(([t, obj]) => (
            <Grid item xs={12} md={4} key={t}>
              <Typography variant="subtitle2">{t}</Typography>
              {obj && Object.keys(obj).length ? Object.entries(obj).map(([k, v]) => <Typography key={k} variant="body2">{k}: <b>{v}</b></Typography>) : <Typography variant="body2" color="text.secondary">Not recorded</Typography>}
            </Grid>
          ))}
        </Grid>
        {decision.outcomeRecordedAt && <Typography variant="caption" color="text.secondary">Outcome recorded {day(decision.outcomeRecordedAt)}</Typography>}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {editable && <Button startIcon={<Edit />} onClick={onEdit}>Edit</Button>}
        {['APPROVED', 'EXECUTED'].includes(decision.status) && <Button onClick={onOutcome}>Record outcome</Button>}
        {nexts.map((s) => (
          <Button key={s} disabled={busy} variant={s === 'APPROVED' || s === 'EXECUTED' ? 'contained' : 'outlined'} color={s === 'REJECTED' || s === 'CANCELLED' ? 'error' : 'primary'} onClick={() => move(s)}>{ACTION_LABEL[s] || label(s)}</Button>
        ))}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}

export default function DecisionLog() {
  const [options, setOptions] = useState({ types: [], statuses: [], nextStatus: {} })
  const [filters, setFilters] = useState({ type: 'ALL', status: 'ALL', search: '', fromDate: '', toDate: '' })
  const [page, setPage] = useState(0)
  const [rows, setRows] = useState([])
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [open, setOpen] = useState(null)
  const [form, setForm] = useState(null) // { initial }
  const [outcome, setOutcome] = useState(null)
  const [report, setReport] = useState(null)
  const LIMIT = 15

  const params = useCallback((extra = {}) => ({
    ...(filters.type !== 'ALL' && { type: filters.type }), ...(filters.status !== 'ALL' && { status: filters.status }),
    ...(filters.search.trim() && { search: filters.search.trim() }),
    ...(filters.fromDate && { fromDate: new Date(`${filters.fromDate}T00:00:00`).toISOString() }),
    ...(filters.toDate && { toDate: new Date(`${filters.toDate}T23:59:59`).toISOString() }), ...extra,
  }), [filters])

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const [list, st] = await Promise.all([
        client.get('/executive/decisions', { params: params({ page: page + 1, limit: LIMIT }) }),
        client.get('/executive/decisions/stats', { params: { dateRange: 90 } }),
      ])
      setRows(list.data.data); setTotal(list.data.pagination.total); setStats(st.data)
    } catch (e) { setError(errorText(e, 'The decision log could not be loaded')) } finally { setLoading(false) }
  }, [params, page])
  useEffect(() => { client.get('/executive/decisions/options').then((r) => setOptions(r.data)).catch(() => {}) }, [])
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t) }, [load])

  const setFilter = (k) => (e) => { setFilters({ ...filters, [k]: e.target.value }); setPage(0) }
  const changed = (d) => { setOpen(d); load() }

  const exportCsv = async () => {
    try {
      const all = []
      for (let p = 1; p <= 50; p++) {
        const r = await client.get('/executive/decisions', { params: params({ page: p, limit: 100 }) })
        all.push(...r.data.data)
        if (p >= r.data.pagination.totalPages) break
      }
      const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
      const head = ['Number', 'Decided', 'Type', 'Title', 'Decision maker', 'Status', 'Expected', 'Actual', 'Outcome']
      const lines = all.map((d) => [d.id, day(d.timestamp), d.type, d.title, d.decisionMaker, d.status, fromPairs(d.predictedOutcome).replace(/\n/g, '; '), fromPairs(d.actualOutcome).replace(/\n/g, '; '), d.variance?.overall || ''].map(cell).join(','))
      const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' })
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `decision-log-${new Date().toISOString().slice(0, 10)}.csv`; a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    } catch (e) { setError(errorText(e, 'The export failed')) }
  }
  const openReport = async () => {
    try { setReport((await client.get('/executive/decisions/report', { params: { dateRange: 90 } })).data) } catch (e) { setError(errorText(e, 'The report could not be built')) }
  }

  return (
    <Box sx={{ p: 3 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={2} sx={{ mb: 2 }}>
        <Box>
          <Typography component="h1" variant="h4" fontWeight={700}>Decision Log</Typography>
          <Typography variant="body2" color="text.secondary">What leadership decided, why, and how it turned out</Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" startIcon={<Assessment />} onClick={openReport}>Board summary</Button>
          <Button variant="outlined" startIcon={<Download />} onClick={exportCsv}>Export CSV</Button>
          <Button variant="contained" startIcon={<Add />} onClick={() => setForm({ initial: null })}>Log decision</Button>
        </Stack>
      </Stack>

      {stats && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {[['Decisions, last 90 days', stats.total], ['Waiting for a decision', stats.pending], ['Approved, not yet carried out', stats.approved], ['Carried out', stats.executed],
            ['Met or beat expectations', stats.successRate == null ? 'n/a' : `${stats.successRate}%`, stats.measured ? `of ${stats.measured} with an outcome` : 'no outcome recorded yet']].map(([t, v, sub]) => (
            <Grid item xs={6} md key={t}>
              <Paper sx={{ p: 2 }}><Typography variant="h5" fontWeight={700}>{v}</Typography><Typography variant="caption" color="text.secondary">{t}{sub ? ` (${sub})` : ''}</Typography></Paper>
            </Grid>
          ))}
        </Grid>
      )}

      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search" value={filters.search} onChange={setFilter('search')} placeholder="Title, number or person" sx={{ flex: 1 }} />
          <TextField size="small" select label="Type" value={filters.type} onChange={setFilter('type')} sx={{ minWidth: 150 }}>
            <MenuItem value="ALL">All types</MenuItem>
            {options.types.map((t) => <MenuItem key={t} value={t}>{label(t)}</MenuItem>)}
          </TextField>
          <TextField size="small" select label="Status" value={filters.status} onChange={setFilter('status')} sx={{ minWidth: 150 }}>
            <MenuItem value="ALL">All statuses</MenuItem>
            {options.statuses.map((t) => <MenuItem key={t} value={t}>{label(t)}</MenuItem>)}
          </TextField>
          <TextField size="small" type="date" label="From" value={filters.fromDate} onChange={setFilter('fromDate')} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label="To" value={filters.toDate} onChange={setFilter('toDate')} InputLabelProps={{ shrink: true }} />
        </Stack>
      </Paper>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Paper>
        <Table size="small">
          <TableHead>
            <TableRow><TableCell>Number</TableCell><TableCell>Decided</TableCell><TableCell>Decision</TableCell><TableCell>Type</TableCell><TableCell>By</TableCell><TableCell>Status</TableCell><TableCell>Outcome</TableCell></TableRow>
          </TableHead>
          <TableBody>
            {rows.map((d) => (
              <TableRow tabIndex={0} onKeyDown={activateOnKey} key={d.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(d)}>
                <TableCell>{d.id}</TableCell>
                <TableCell>{day(d.timestamp)}</TableCell>
                <TableCell><Typography variant="body2" fontWeight={600}>{d.title}</Typography></TableCell>
                <TableCell>{label(d.type)}</TableCell>
                <TableCell>{d.decisionMaker}</TableCell>
                <TableCell><Chip size="small" color={STATUS_COLOR[d.status] || 'default'} label={label(d.status)} /></TableCell>
                <TableCell>{d.variance?.overall ? <Chip size="small" variant="outlined" color={OUTCOME_COLOR[d.variance.overall]} label={label(d.variance.overall)} /> : ''}</TableCell>
              </TableRow>
            ))}
            {!rows.length && !loading && (
              <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                <Typography color="text.secondary">No decisions match. Log one with the button above.</Typography>
              </TableCell></TableRow>
            )}
            {loading && !rows.length && <TableRow><TableCell colSpan={7} align="center"><CircularProgress size={24} aria-label="Loading" /></TableCell></TableRow>}
          </TableBody>
        </Table>
        <TablePagination component="div" count={total} page={page} rowsPerPage={LIMIT} rowsPerPageOptions={[LIMIT]} onPageChange={(e, p) => setPage(p)} />
      </Paper>

      {open && !form && !outcome && (
        <Detail decision={open} nextStatus={options.nextStatus} onClose={() => setOpen(null)} onChanged={changed}
          onEdit={() => setForm({ initial: open })} onOutcome={() => setOutcome(open)} />
      )}
      {form && <DecisionForm types={options.types.length ? options.types : ['OTHER']} initial={form.initial} onClose={() => setForm(null)} onSaved={(d) => { setForm(null); changed(d) }} />}
      {outcome && <OutcomeForm decision={outcome} onClose={() => setOutcome(null)} onSaved={(d) => { setOutcome(null); changed(d) }} />}
      {report && (
        <Dialog open onClose={() => setReport(null)} maxWidth="sm" fullWidth>
          <DialogTitle>Board summary: {report.period.toLowerCase()}</DialogTitle>
          <DialogContent dividers>
            <Typography variant="body2">{report.summary.total} decisions: {report.summary.pending} waiting, {report.summary.approved} approved, {report.summary.executed} carried out, {report.summary.rejected} rejected, {report.summary.cancelled} cancelled.</Typography>
            {report.summary.measured > 0 && <Typography variant="body2">{report.summary.betterThanExpected} beat expectations, {report.summary.asExpected} met them, {report.summary.worseThanExpected} fell short.</Typography>}
            {report.insights.map((i) => <Alert key={i.message} severity={i.type === 'POSITIVE' ? 'success' : i.type === 'ATTENTION' ? 'warning' : 'info'} sx={{ mt: 1 }}>{i.message}</Alert>)}
            <Typography variant="subtitle2" sx={{ mt: 2 }}>Latest decisions</Typography>
            {report.recentDecisions.map((d) => <Typography key={d.id} variant="body2">{d.id} · {day(d.date)} · {d.title} · {label(d.outcome)}</Typography>)}
          </DialogContent>
          <DialogActions><Button onClick={() => window.print()}>Print</Button><Button onClick={() => setReport(null)}>Close</Button></DialogActions>
        </Dialog>
      )}
    </Box>
  )
}
