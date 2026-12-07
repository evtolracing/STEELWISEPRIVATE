/**
 * SCARs: supplier corrective action requests, worked through the eight 8D steps.
 * Draft, issued to the supplier, supplier's response, corrective action in place, effectiveness
 * check, closed. Data: /api/supplier-quality/scars.
 */
import { useState, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Box, Paper, Typography, Table, TableHead, TableRow, TableCell, TableBody, TableContainer, Button, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, MenuItem, Alert, Stack, IconButton, Divider, LinearProgress, RadioGroup, Radio, FormControlLabel,
} from '@mui/material'
import { AssignmentLate as SCARIcon, Refresh as RefreshIcon, Add as AddIcon, Close as CloseIcon } from '@mui/icons-material'
import { SQ, call, query, fmtDate, dayValue, words, StatusChip, useLoad, useDebounced, useToast, PageHeader, StatusTabs, EmptyRow, Pager, Field, ReasonDialog, EightDSteps } from './qualityKit'
import { activateOnKey } from '../../utils/activateOnKey'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const LIMIT = 25
const STATUSES = ['DRAFT', 'ISSUED', 'RESPONDED', 'VERIFYING', 'CLOSED', 'CANCELLED']
const LABELS = { DRAFT: 'Draft', ISSUED: 'Issued, awaiting response', RESPONDED: 'Supplier responded', VERIFYING: 'Checking effectiveness', CLOSED: 'Closed', CANCELLED: 'Cancelled' }

function NewDialog({ open, options, onClose, onSaved }) {
  const blank = { supplierId: '', title: '', problemStatement: '', severity: 'MAJOR', ownerId: '' }
  const [form, setForm] = useState(blank)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) { setForm(blank); setError('') } }, [open])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError('')
    try { onSaved(await call(`${SQ}/scars`, 'POST', { supplierId: form.supplierId, title: form.title.trim(), problemStatement: form.problemStatement.trim(), severity: form.severity, ownerId: form.ownerId || undefined })) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New SCAR</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>For a SCAR about a recorded nonconformance, open the nonconformance and raise it from there: the problem is filled in for you.</Typography>
        <Stack spacing={2}>
          <SearchableTextField label="Supplier" value={form.supplierId} onChange={set('supplierId')} fullWidth required SelectProps={{ SelectDisplayProps: { 'data-field': 'scar-supplier' } }}>
            {(options?.suppliers || []).map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </SearchableTextField>
          <TextField label="Title" value={form.title} onChange={set('title')} fullWidth required inputProps={{ 'data-field': 'scar-title' }} />
          <TextField label="The problem" value={form.problemStatement} onChange={set('problemStatement')} fullWidth required multiline minRows={3} helperText="What is wrong, how much, and where it was found" inputProps={{ 'data-field': 'scar-problem' }} />
          <Stack direction="row" spacing={2}>
            <TextField select label="Severity" value={form.severity} onChange={set('severity')} fullWidth helperText={options?.responseDays ? `Response due in ${options.responseDays[form.severity]} days once issued` : undefined}>
              {(options?.severities || ['MAJOR']).map((d) => <MenuItem key={d} value={d}>{words(d)}</MenuItem>)}
            </TextField>
            <SearchableTextField label="Owner" value={form.ownerId} onChange={set('ownerId')} fullWidth>
              <MenuItem value="">Me</MenuItem>
              {(options?.staff || []).map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
            </SearchableTextField>
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.supplierId || form.title.trim().length < 3 || form.problemStatement.trim().length < 10} data-action="save-scar">Save draft</Button>
      </DialogActions>
    </Dialog>
  )
}

function ResponseDialog({ open, scar, onClose, onSaved }) {
  const [response, setResponse] = useState('')
  const [contactName, setContactName] = useState('')
  const [respondedAt, setRespondedAt] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setResponse(scar?.supplierResponse || ''); setContactName(scar?.supplierContactName || ''); setRespondedAt(dayValue(scar?.supplierRespondedAt) || new Date().toISOString().slice(0, 10)); setError('') } }, [open, scar])
  const save = async () => {
    setBusy(true); setError('')
    try { onSaved(await call(`${SQ}/scars/${scar.id}/response`, 'POST', { response: response.trim(), contactName: contactName.trim() || undefined, respondedAt })) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>The supplier's response</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="What the supplier answered" value={response} onChange={(e) => setResponse(e.target.value)} fullWidth multiline minRows={4} required inputProps={{ 'data-field': 'scar-response' }} />
          <Stack direction="row" spacing={2}>
            <TextField label="Who answered" value={contactName} onChange={(e) => setContactName(e.target.value)} fullWidth inputProps={{ 'data-field': 'scar-contact' }} />
            <TextField label="Received on" type="date" value={respondedAt} onChange={(e) => setRespondedAt(e.target.value)} fullWidth InputLabelProps={{ shrink: true }} />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || response.trim().length < 10} data-action="save-response">Record response</Button>
      </DialogActions>
    </Dialog>
  )
}

function EffectivenessDialog({ open, title, onClose, onConfirm }) {
  const [result, setResult] = useState('EFFECTIVE')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setResult('EFFECTIVE'); setNotes(''); setError('') } }, [open])
  const save = async () => {
    setBusy(true); setError('')
    try { await onConfirm({ result, notes: notes.trim() }) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <RadioGroup value={result} onChange={(e) => setResult(e.target.value)}>
          <FormControlLabel value="EFFECTIVE" control={<Radio />} label="Effective: the problem has not come back" />
          <FormControlLabel value="NOT_EFFECTIVE" control={<Radio inputProps={{ 'data-field': 'not-effective' }} />} label="Not effective: the work goes back to the root cause (D4)" />
        </RadioGroup>
        <TextField label="What was checked" value={notes} onChange={(e) => setNotes(e.target.value)} fullWidth multiline minRows={3} required sx={{ mt: 1 }} inputProps={{ 'data-field': 'effectiveness-notes' }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || notes.trim().length < 5} data-action="save-effectiveness">Record the check</Button>
      </DialogActions>
    </Dialog>
  )
}
export { EffectivenessDialog }

function RecordDialog({ id, options, onClose, onChanged, say }) {
  const navigate = useNavigate()
  const { data: row, loading, error, setData } = useLoad(id ? `${SQ}/scars/${id}` : null, { skip: !id })
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState(null) // 'response' | 'effectiveness' | 'cancel' | 'edit'
  const [edit, setEdit] = useState({ title: '', problemStatement: '', severity: 'MAJOR', ownerId: '', responseDueDate: '' })
  useEffect(() => { setProblem(''); setDialog(null) }, [id])
  const took = (out, message) => { setData(out); onChanged(); if (message) say(message) }
  const act = async (path, method = 'POST', body = {}, message) => {
    setBusy(true); setProblem('')
    try { took(await call(`${SQ}/scars/${id}${path}`, method, body), message) } catch (e) { setProblem(e.message) } finally { setBusy(false) }
  }
  // The step panel shows its own errors, so its calls throw.
  const stepAct = async (path, method, body) => { took(await call(`${SQ}/scars/${id}${path}`, method, body), 'Step saved') }
  const locked = !row || ['CLOSED', 'CANCELLED'].includes(row.status)
  const startEdit = () => { setEdit({ title: row.title, problemStatement: row.problemStatement, severity: row.severity, ownerId: row.ownerId || '', responseDueDate: dayValue(row.responseDueDate) }); setDialog('edit') }
  const draft = row?.status === 'DRAFT'
  return (
    <Dialog open={Boolean(id)} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth data-dialog="scar">
      <DialogTitle sx={{ pr: 6 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          <span>{row?.scarNumber || 'SCAR'}</span>
          {row && <StatusChip value={row.status} label={LABELS[row.status]} />}
          {row && <StatusChip value={row.severity} />}
        </Stack>
        <IconButton onClick={onClose} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error">{error}</Alert>}
        {problem && <Alert severity="error" sx={{ mb: 2 }} data-alert="problem">{problem}</Alert>}
        {!row && loading && <Typography color="text.secondary">Loading</Typography>}
        {row && (
          <>
            <Typography variant="h6" gutterBottom>{row.title}</Typography>
            <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
              <Field label="Supplier">{row.supplier?.name}</Field>
              <Field label="Owner">{row.owner}</Field>
              <Field label="Issued">{fmtDate(row.issuedAt)}</Field>
              <Field label="Response due">{row.responseDueDate && <span style={{ color: row.responseOverdue ? '#d32f2f' : undefined }}>{fmtDate(row.responseDueDate)}{row.responseOverdue ? ' (overdue)' : ''}</span>}</Field>
              <Field label="Response received">{row.supplierRespondedAt && <>{fmtDate(row.supplierRespondedAt)} {row.respondedOnTime === false ? <StatusChip value="FAILED" label="Late" /> : <StatusChip value="PASSED" label="On time" />}</>}</Field>
              {row.effectivenessDueDate && <Field label="Effectiveness check due">{fmtDate(row.effectivenessDueDate)}</Field>}
            </Stack>
            <Typography variant="subtitle2">The problem</Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mb: 1 }}>{row.problemStatement}</Typography>
            {!locked && <Button size="small" onClick={startEdit} data-action="edit-scar">{draft ? 'Edit' : 'Change title, owner or response due date'}</Button>}
            {row.nonconformance && (
              <Alert severity="info" sx={{ my: 1.5 }} action={<Button color="inherit" size="small" onClick={() => navigate(`/sqm/snc?open=${row.nonconformance.id}`)}>Open</Button>}>
                About supplier nonconformance {row.nonconformance.sncNumber} ({words(row.nonconformance.defectType).toLowerCase()}).
              </Alert>
            )}
            {row.cars?.map((c) => (
              <Alert key={c.id} severity="info" sx={{ my: 1.5 }} action={<Button color="inherit" size="small" onClick={() => navigate(`/customer-quality/car?open=${c.id}`)}>Open</Button>}>
                Raised from corrective action {c.carNumber}: {c.title}
              </Alert>
            ))}
            {row.status === 'CANCELLED' && <Alert severity="warning" sx={{ my: 1.5 }}>Cancelled: {row.cancelReason}</Alert>}
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" gutterBottom>Supplier's response</Typography>
            {row.supplierResponse ? (
              <Box sx={{ mb: 1 }}>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{row.supplierResponse}</Typography>
                <Typography variant="caption" color="text.secondary">{row.supplierContactName ? `${row.supplierContactName}, ` : ''}{fmtDate(row.supplierRespondedAt)}</Typography>
              </Box>
            ) : <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{draft ? 'Issue the SCAR to the supplier first.' : 'No response has been recorded yet.'}</Typography>}
            {['ISSUED', 'RESPONDED'].includes(row.status) && <Button size="small" variant="outlined" onClick={() => setDialog('response')} data-action="record-response">{row.supplierResponse ? 'Change the response' : 'Record the response'}</Button>}
            <Divider sx={{ my: 2 }} />
            <EightDSteps steps={row.steps} stepsDone={row.stepsDone} locked={locked || draft} act={stepAct} />
            {draft && <Typography variant="caption" color="text.secondary">Steps are signed off once the SCAR is issued.</Typography>}
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" gutterBottom>Effectiveness check</Typography>
            {row.effectivenessResult ? (
              <Box sx={{ mb: 1 }}>
                <StatusChip value={row.effectivenessResult} /> <Typography variant="caption" color="text.secondary">{fmtDate(row.effectivenessAt)}</Typography>
                <Typography variant="body2" sx={{ mt: 0.5 }}>{row.effectivenessNotes}</Typography>
              </Box>
            ) : <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Done after the corrective action is in place (D6), to see that the problem has not come back.</Typography>}
            {!locked && row.stepsDone >= 6 && <Button size="small" variant="outlined" onClick={() => setDialog('effectiveness')} data-action="check-effectiveness">Record the effectiveness check</Button>}
            {row.status === 'CLOSED' && <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Closed {fmtDate(row.closedAt)}{row.closedBy ? ` by ${row.closedBy}` : ''}.</Typography>}
          </>
        )}
      </DialogContent>
      <DialogActions>
        {row && !locked && <Button color="error" disabled={busy} onClick={() => setDialog('cancel')} data-action="cancel-scar" sx={{ mr: 'auto' }}>Cancel SCAR</Button>}
        <Button onClick={onClose} disabled={busy}>Close window</Button>
        {draft && <Button variant="contained" disabled={busy} onClick={() => act('/issue', 'POST', {}, 'SCAR issued to the supplier')} data-action="issue-scar">Issue to supplier</Button>}
        {row && !locked && !draft && <Button variant="contained" color="success" disabled={busy} onClick={() => act('/close', 'POST', {}, 'SCAR closed')} data-action="close-scar">Close SCAR</Button>}
      </DialogActions>

      <ResponseDialog open={dialog === 'response'} scar={row} onClose={() => setDialog(null)} onSaved={(out) => { setDialog(null); took(out, 'Response recorded') }} />
      <EffectivenessDialog open={dialog === 'effectiveness'} title={`Effectiveness check for ${row?.scarNumber}`} onClose={() => setDialog(null)}
        onConfirm={async (body) => { took(await call(`${SQ}/scars/${id}/effectiveness`, 'POST', body), 'Effectiveness check recorded'); setDialog(null) }} />
      <ReasonDialog open={dialog === 'cancel'} title={`Cancel ${row?.scarNumber}`} label="Why it is cancelled" confirmLabel="Cancel SCAR" color="error" minLength={5} onClose={() => setDialog(null)}
        onConfirm={async (reason) => { took(await call(`${SQ}/scars/${id}/cancel`, 'POST', { reason }), 'SCAR cancelled'); setDialog(null) }} />
      <Dialog open={dialog === 'edit'} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Edit {row?.scarNumber}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Title" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} fullWidth inputProps={{ 'data-field': 'edit-title' }} />
            {draft && <TextField label="The problem" value={edit.problemStatement} onChange={(e) => setEdit({ ...edit, problemStatement: e.target.value })} fullWidth multiline minRows={3} />}
            <Stack direction="row" spacing={2}>
              {draft && (
                <TextField select label="Severity" value={edit.severity} onChange={(e) => setEdit({ ...edit, severity: e.target.value })} fullWidth>
                  {(options?.severities || [edit.severity]).map((d) => <MenuItem key={d} value={d}>{words(d)}</MenuItem>)}
                </TextField>
              )}
              <SearchableTextField label="Owner" value={edit.ownerId} onChange={(e) => setEdit({ ...edit, ownerId: e.target.value })} fullWidth>
                {(options?.staff || []).map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
              </SearchableTextField>
              {!draft && <TextField label="Response due" type="date" value={edit.responseDueDate} onChange={(e) => setEdit({ ...edit, responseDueDate: e.target.value })} fullWidth InputLabelProps={{ shrink: true }} />}
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy || edit.title.trim().length < 3} data-action="save-scar-edit"
            onClick={async () => { await act('', 'PUT', draft ? { title: edit.title.trim(), problemStatement: edit.problemStatement.trim(), severity: edit.severity, ownerId: edit.ownerId || undefined } : { title: edit.title.trim(), ownerId: edit.ownerId || undefined, responseDueDate: edit.responseDueDate || undefined }, 'SCAR saved'); setDialog(null) }}>
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  )
}

export default function SCARManagementPage() {
  const [params, setParams] = useSearchParams()
  const openId = params.get('open')
  const [status, setStatus] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [adding, setAdding] = useState(false)
  const [toast, say] = useToast()
  const term = useDebounced(search)
  useEffect(() => { setOffset(0) }, [status, supplierId, term])
  const list = useLoad(`${SQ}/scars${query({ status, supplierId, search: term, limit: LIMIT, offset })}`)
  const options = useLoad(`${SQ}/options`)
  const rows = list.data?.data || []
  const open = (id) => setParams(id ? { open: id } : {}, { replace: true })

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader icon={SCARIcon} title="SCAR Management" subtitle="Supplier corrective action requests, worked through the 8D steps">
        <Button startIcon={<RefreshIcon />} onClick={list.reload}>Refresh</Button>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)} data-action="new-scar">New SCAR</Button>
      </PageHeader>
      <StatusTabs value={status} onChange={setStatus} statuses={STATUSES} counts={list.data?.meta?.counts} labels={{ ...LABELS, ISSUED: 'Issued', VERIFYING: 'Verifying', RESPONDED: 'Responded' }} />
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search number or title" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} inputProps={{ 'data-field': 'search' }} />
          <SearchableTextField size="small" label="Supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} sx={{ minWidth: 260 }}>
            <MenuItem value="">Any</MenuItem>
            {(options.data?.suppliers || []).map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </SearchableTextField>
        </Stack>
      </Paper>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" data-table="scars">
          <TableHead>
            <TableRow>
              <TableCell>SCAR</TableCell><TableCell>Supplier</TableCell><TableCell>Title</TableCell><TableCell>Severity</TableCell><TableCell>Status</TableCell>
              <TableCell sx={{ minWidth: 150 }}>8D progress</TableCell><TableCell>Response due</TableCell><TableCell>Owner</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 && (
              <EmptyRow colSpan={8} loading={list.loading} error={list.error}>
                {status || term || supplierId ? 'No SCAR matches these filters.' : 'No SCAR has been raised. Raise one from a supplier nonconformance, or with New SCAR.'}
              </EmptyRow>
            )}
            {rows.map((r) => (
              <TableRow tabIndex={0} onKeyDown={activateOnKey} key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => open(r.id)} data-row={r.scarNumber}>
                <TableCell><Typography variant="body2" fontWeight={600}>{r.scarNumber}</Typography>{r.nonconformance && <Typography variant="caption" color="text.secondary">{r.nonconformance.sncNumber}</Typography>}</TableCell>
                <TableCell>{r.supplier?.name}</TableCell>
                <TableCell>{r.title}</TableCell>
                <TableCell><StatusChip value={r.severity} /></TableCell>
                <TableCell><StatusChip value={r.status} label={LABELS[r.status]} /></TableCell>
                <TableCell>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Box sx={{ flex: 1 }}><LinearProgress variant="determinate" value={(r.stepsDone / 8) * 100} color={r.stepOverdue ? 'error' : 'primary'} sx={{ height: 6, borderRadius: 3 }} /></Box>
                    <Typography variant="caption" sx={{ whiteSpace: 'nowrap' }}>{r.stepsDone === 8 ? 'D8 done' : `at ${r.currentStep?.code || `D${r.stepsDone + 1}`}`}</Typography>
                  </Stack>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {r.supplierRespondedAt ? <>Answered {fmtDate(r.supplierRespondedAt)}{r.respondedOnTime === false && <Typography variant="caption" color="error" display="block">Late</Typography>}</>
                    : r.responseDueDate ? <Typography variant="body2" color={r.responseOverdue ? 'error' : 'text.primary'}>{fmtDate(r.responseDueDate)}{r.responseOverdue ? ' (overdue)' : ''}</Typography> : ''}
                </TableCell>
                <TableCell>{r.owner}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager total={list.data?.meta?.total} limit={LIMIT} offset={offset} onChange={setOffset} />
      </TableContainer>
      <NewDialog open={adding} options={options.data} onClose={() => setAdding(false)} onSaved={(out) => { setAdding(false); list.reload(); say(`${out.scarNumber} drafted`); open(out.id) }} />
      <RecordDialog id={openId} options={options.data} onClose={() => open(null)} onChanged={list.reload} say={say} />
      {toast}
    </Box>
  )
}
