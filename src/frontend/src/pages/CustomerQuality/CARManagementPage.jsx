/**
 * Corrective action requests (CAR): the 8D work that follows a customer claim, an audit finding or
 * an internal problem. Root cause, containment, actions with owners and dates, verification, close.
 * When the root cause is the mill, a supplier SCAR is raised from the CAR and the two stay linked.
 * Data: /api/customer-quality/cars.
 */
import { useState, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Box, Paper, Typography, Table, TableHead, TableRow, TableCell, TableBody, TableContainer, Button, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, MenuItem, Alert, Stack, IconButton, Divider, LinearProgress, Grid, Checkbox, Tooltip, Chip,
} from '@mui/material'
import { Build as CARIcon, Refresh as RefreshIcon, Add as AddIcon, Close as CloseIcon, Delete as DeleteIcon, LinkOff as UnlinkIcon } from '@mui/icons-material'
import { CQ, call, query, fmtDate, dayValue, words, StatusChip, useLoad, useDebounced, useToast, PageHeader, StatusTabs, EmptyRow, Pager, Field, ReasonDialog, EightDSteps } from '../SQM/qualityKit'
import { EffectivenessDialog } from '../SQM/SCARManagementPage'
import { activateOnKey } from '../../utils/activateOnKey'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const LIMIT = 25
const STATUSES = ['OPEN', 'IN_PROGRESS', 'VERIFICATION', 'CLOSED', 'CANCELLED']
const LABELS = { OPEN: 'Open', IN_PROGRESS: 'In progress', VERIFICATION: 'Verification', CLOSED: 'Closed', CANCELLED: 'Cancelled' }
const SOURCE = { CUSTOMER_CLAIM: 'Customer claim', INTERNAL: 'Internal', AUDIT: 'Audit', SUPPLIER: 'Supplier' }
const ROOT = { MILL: 'Mill (supplier)', PROCESSING: 'Processing', HANDLING: 'Handling and storage', SHIPPING: 'Shipping', ORDER_ENTRY: 'Order entry', OTHER: 'Other' }

function NewDialog({ open, options, onClose, onSaved }) {
  const blank = { title: '', source: 'CUSTOMER_CLAIM', problemStatement: '', claimIds: [], ownerId: '', dueDate: '' }
  const [form, setForm] = useState(blank)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const claims = useLoad(`${CQ}/claims${query({ limit: 100 })}`, { skip: !open })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) { setForm(blank); setError('') } }, [open])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const choices = (claims.data?.data || []).filter((c) => c.status !== 'CLOSED')
  const save = async () => {
    setBusy(true); setError('')
    try {
      onSaved(await call(`${CQ}/cars`, 'POST', { title: form.title.trim(), source: form.source, problemStatement: form.problemStatement.trim(), claimIds: form.source === 'CUSTOMER_CLAIM' ? form.claimIds : [], ownerId: form.ownerId || undefined, dueDate: form.dueDate || undefined }))
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const ready = form.title.trim().length >= 3 && form.problemStatement.trim().length >= 10 && (form.source !== 'CUSTOMER_CLAIM' || form.claimIds.length > 0)
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New corrective action request</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }} data-alert="problem">{error}</Alert>}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select label="Where it comes from" value={form.source} onChange={set('source')} fullWidth SelectProps={{ SelectDisplayProps: { 'data-field': 'car-source' } }}>
            {(options?.carSources || Object.keys(SOURCE)).map((s) => <MenuItem key={s} value={s}>{SOURCE[s] || words(s)}</MenuItem>)}
          </TextField>
          {form.source === 'CUSTOMER_CLAIM' && (
            <SearchableTextField label="Claims it answers" value={form.claimIds} onChange={set('claimIds')} fullWidth required SelectProps={{ multiple: true, renderValue: (ids) => ids.map((id) => choices.find((c) => c.id === id)?.claimNumber || '').join(', ') }} helperText={choices.length ? 'One or more open claims' : 'There is no open claim to answer. Choose another source, or enter the claim first.'}>
              {choices.map((c) => <MenuItem key={c.id} value={c.id}><Checkbox size="small" checked={form.claimIds.includes(c.id)} />{c.claimNumber}: {c.customer?.name}, {words(c.defectType).toLowerCase()}</MenuItem>)}
            </SearchableTextField>
          )}
          <TextField label="Title" value={form.title} onChange={set('title')} fullWidth required inputProps={{ 'data-field': 'car-title' }} />
          <TextField label="The problem" value={form.problemStatement} onChange={set('problemStatement')} fullWidth required multiline minRows={3} helperText="What went wrong, how much, and how it was found (at least 10 characters)" inputProps={{ 'data-field': 'car-problem' }} />
          <Stack direction="row" spacing={2}>
            <SearchableTextField label="Owner" value={form.ownerId} onChange={set('ownerId')} fullWidth>
              <MenuItem value="">Me</MenuItem>
              {(options?.staff || []).map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
            </SearchableTextField>
            <TextField label="Due" type="date" value={form.dueDate} onChange={set('dueDate')} fullWidth InputLabelProps={{ shrink: true }} helperText="Empty: 50 days from today" />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !ready} data-action="save-car">Open CAR</Button>
      </DialogActions>
    </Dialog>
  )
}

function ActionDialog({ open, options, onClose, onSave }) {
  const [form, setForm] = useState({ description: '', actionType: 'CORRECTIVE', ownerId: '', dueDate: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setForm({ description: '', actionType: 'CORRECTIVE', ownerId: '', dueDate: '' }); setError('') } }, [open])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError('')
    try { await onSave({ description: form.description.trim(), actionType: form.actionType, ownerId: form.ownerId || undefined, dueDate: form.dueDate || undefined }) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Add an action</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select label="Kind" value={form.actionType} onChange={set('actionType')} fullWidth>
            {(options?.actionTypes || ['CONTAINMENT', 'CORRECTIVE', 'PREVENTIVE']).map((t) => <MenuItem key={t} value={t}>{words(t)}</MenuItem>)}
          </TextField>
          <TextField label="What is to be done" value={form.description} onChange={set('description')} fullWidth required multiline minRows={2} inputProps={{ 'data-field': 'action-description' }} />
          <Stack direction="row" spacing={2}>
            <SearchableTextField label="Owner" value={form.ownerId} onChange={set('ownerId')} fullWidth>
              <MenuItem value="">Me</MenuItem>
              {(options?.staff || []).map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
            </SearchableTextField>
            <TextField label="Due" type="date" value={form.dueDate} onChange={set('dueDate')} fullWidth InputLabelProps={{ shrink: true }} inputProps={{ 'data-field': 'action-due' }} />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || form.description.trim().length < 5} data-action="save-action">Add action</Button>
      </DialogActions>
    </Dialog>
  )
}

function CarDialog({ id, options, onClose, onChanged, say }) {
  const navigate = useNavigate()
  const { data: row, loading, error, setData } = useLoad(id ? `${CQ}/cars/${id}` : null, { skip: !id })
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState(null) // 'action' | 'verification' | 'cancel' | 'scar' | 'link'
  const [form, setForm] = useState(null)
  const [scarSupplier, setScarSupplier] = useState('')
  const [linkClaim, setLinkClaim] = useState('')
  const claims = useLoad(`${CQ}/claims${query({ limit: 100 })}`, { skip: dialog !== 'link' })
  useEffect(() => { setProblem(''); setDialog(null) }, [id])
  useEffect(() => {
    if (row) setForm({ title: row.title, problemStatement: row.problemStatement, rootCauseCategory: row.rootCauseCategory || '', rootCause: row.rootCause || '', containment: row.containment || '', ownerId: row.ownerId || '', dueDate: dayValue(row.dueDate) })
  }, [row])
  const took = (out, message) => { setData(out); onChanged(); if (message) say(message) }
  const act = async (path, method = 'POST', body = {}, message) => {
    setBusy(true); setProblem('')
    try { const out = await call(`${CQ}/cars/${id}${path}`, method, body); took(out.car || out, message); return out } catch (e) { setProblem(e.message); return null } finally { setBusy(false) }
  }
  const stepAct = async (path, method, body) => { took(await call(`${CQ}/cars/${id}${path}`, method, body), 'Step saved') }
  const locked = !row || ['CLOSED', 'CANCELLED'].includes(row.status)
  const dirty = row && form && ['title', 'problemStatement', 'rootCause', 'containment'].some((k) => (form[k] || '') !== (row[k] || '')) || (row && form && ((form.rootCauseCategory || '') !== (row.rootCauseCategory || '') || (form.ownerId || '') !== (row.ownerId || '') || form.dueDate !== dayValue(row.dueDate)))
  const save = () => act('', 'PUT', { title: form.title.trim(), problemStatement: form.problemStatement.trim(), rootCauseCategory: form.rootCauseCategory || null, rootCause: form.rootCause, containment: form.containment, ownerId: form.ownerId || undefined, dueDate: form.dueDate || undefined }, 'Corrective action saved')
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const raiseScar = async () => {
    setBusy(true); setProblem('')
    try {
      const out = await call(`${CQ}/cars/${id}/scar`, 'POST', scarSupplier ? { supplierId: scarSupplier } : {})
      setDialog(null); took(out.car || (await call(`${CQ}/cars/${id}`)), `${out.scar?.scarNumber || 'SCAR'} drafted for ${out.scar?.supplier?.name || 'the supplier'}`)
    } catch (e) {
      // With no heat on the claims the server cannot tell the mill: ask for the supplier.
      if (!scarSupplier && e.status === 400) { setDialog('scar'); setProblem('') } else setProblem(e.message)
    } finally { setBusy(false) }
  }
  const linked = new Set((row?.claims || []).map((c) => c.id))
  return (
    <Dialog open={Boolean(id)} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth data-dialog="car">
      <DialogTitle sx={{ pr: 6 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          <span>{row?.carNumber || 'Corrective action'}</span>
          {row && <StatusChip value={row.status} label={LABELS[row.status]} />}
          {row?.overdue && <StatusChip value="FAILED" label="Overdue" />}
        </Stack>
        <IconButton onClick={onClose} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error">{error}</Alert>}
        {problem && <Alert severity="error" sx={{ mb: 2 }} data-alert="problem">{problem}</Alert>}
        {!row && loading && <Typography color="text.secondary">Loading</Typography>}
        {row && form && (
          <>
            <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
              <Field label="From">{SOURCE[row.source] || words(row.source)}</Field>
              <Field label="Opened">{fmtDate(row.createdAt)}{row.createdBy ? ` by ${row.createdBy}` : ''}</Field>
              {locked && <Field label="Owner">{row.owner}</Field>}
              {locked && <Field label="Due">{fmtDate(row.dueDate)}</Field>}
              {row.status === 'CLOSED' && <Field label="Closed">{fmtDate(row.closedAt)}{row.closedBy ? ` by ${row.closedBy}` : ''}</Field>}
            </Stack>
            {row.status === 'CANCELLED' && <Alert severity="warning" sx={{ mb: 2 }}>Cancelled: {row.cancelReason}</Alert>}
            <Grid container spacing={2}>
              <Grid item xs={12}><TextField label="Title" value={form.title} onChange={set('title')} fullWidth disabled={locked} inputProps={{ 'data-field': 'car-title' }} /></Grid>
              <Grid item xs={12}><TextField label="The problem" value={form.problemStatement} onChange={set('problemStatement')} fullWidth multiline minRows={2} disabled={locked} /></Grid>
              <Grid item xs={12}><TextField label="Containment: what was done at once to protect the customer" value={form.containment} onChange={set('containment')} fullWidth multiline minRows={2} disabled={locked} inputProps={{ 'data-field': 'car-containment' }} /></Grid>
              <Grid item xs={12} md={4}>
                <TextField select label="Root cause is in" value={form.rootCauseCategory} onChange={set('rootCauseCategory')} fullWidth disabled={locked} SelectProps={{ SelectDisplayProps: { 'data-field': 'car-root-category' } }}>
                  <MenuItem value="">Not known yet</MenuItem>
                  {(options?.rootCauseCategories || Object.keys(ROOT)).map((r) => <MenuItem key={r} value={r}>{ROOT[r] || words(r)}</MenuItem>)}
                </TextField>
              </Grid>
              <Grid item xs={12} md={8}><TextField label="Root cause" value={form.rootCause} onChange={set('rootCause')} fullWidth multiline minRows={2} disabled={locked} inputProps={{ 'data-field': 'car-root-cause' }} /></Grid>
              {!locked && (
                <>
                  <Grid item xs={12} md={6}>
                    <SearchableTextField label="Owner" value={form.ownerId} onChange={set('ownerId')} fullWidth>
                      {(options?.staff || []).map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
                    </SearchableTextField>
                  </Grid>
                  <Grid item xs={12} md={6}><TextField label="Due" type="date" value={form.dueDate} onChange={set('dueDate')} fullWidth InputLabelProps={{ shrink: true }} /></Grid>
                </>
              )}
            </Grid>
            {!locked && <Button variant="contained" size="small" sx={{ mt: 1.5 }} onClick={save} disabled={busy || !dirty} data-action="save-car-edit">Save changes</Button>}

            <Divider sx={{ my: 2 }} />
            <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="subtitle2">Customer claims ({row.claims.length})</Typography>
              {!locked && <Button size="small" onClick={() => { setLinkClaim(''); setDialog('link') }} data-action="link-claim">Link a claim</Button>}
            </Stack>
            {row.claims.length === 0 && <Typography variant="body2" color="text.secondary">No claim is linked to this corrective action.</Typography>}
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {row.claims.map((c) => (
                <Chip key={c.id} label={`${c.claimNumber}: ${c.customer || ''}, ${words(c.defectType).toLowerCase()}`} variant="outlined" onClick={() => navigate(`/customer-quality/claims?open=${c.id}`)}
                  onDelete={locked ? undefined : () => act(`/claims/${c.id}`, 'DELETE', undefined, 'Claim unlinked')} deleteIcon={<Tooltip title="Unlink"><UnlinkIcon /></Tooltip>} data-claim={c.claimNumber} />
              ))}
            </Stack>

            {row.ncrs?.length > 0 && (
              <Box sx={{ mt: 2 }} data-panel="ncrs">
                <Typography variant="subtitle2" gutterBottom>Production nonconformances that name this CAR</Typography>
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  {row.ncrs.map((n) => <Chip key={n.id} variant="outlined" label={`${n.ncrNumber}: ${n.title} (${words(n.status).toLowerCase()})`} onClick={() => navigate('/production-quality/ncr')} />)}
                </Stack>
              </Box>
            )}

            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" gutterBottom>Supplier corrective action</Typography>
            {row.scar ? (
              <Alert severity="info" data-alert="scar" action={<Button color="inherit" size="small" onClick={() => navigate(`/sqm/scar?open=${row.scar.id}`)}>Open</Button>}>{row.scar.scarNumber} with {row.scar.supplier?.name} ({words(row.scar.status).toLowerCase()})</Alert>
            ) : row.rootCauseCategory === 'MILL' && !locked ? (
              <Button size="small" variant="outlined" onClick={() => ((row.claims || []).some((c) => c.millId) ? raiseScar() : setDialog('scar'))} disabled={busy || dirty} data-action="raise-scar">Raise a SCAR with the mill</Button>
            ) : (
              <Typography variant="body2" color="text.secondary">{locked ? 'None was raised.' : 'When the root cause is the mill, save it and a SCAR can be raised with the supplier from here.'}</Typography>
            )}

            <Divider sx={{ my: 2 }} />
            <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="subtitle2">Actions ({row.actions.filter((a) => a.completedAt).length} of {row.actions.length} done)</Typography>
              {!locked && <Button size="small" startIcon={<AddIcon />} onClick={() => setDialog('action')} data-action="add-action">Add action</Button>}
            </Stack>
            <TableContainer component={Paper} variant="outlined">
              <Table size="small" data-table="actions">
                <TableHead><TableRow><TableCell padding="checkbox">Done</TableCell><TableCell>Action</TableCell><TableCell>Kind</TableCell><TableCell>Owner</TableCell><TableCell>Due</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {row.actions.length === 0 && <EmptyRow colSpan={6}>No actions yet. Add what will be done, by whom and by when.</EmptyRow>}
                  {row.actions.map((a) => (
                    <TableRow key={a.id} data-action-row={a.description}>
                      <TableCell padding="checkbox"><Checkbox checked={Boolean(a.completedAt)} disabled={locked || busy} onChange={(e) => act(`/actions/${a.id}`, 'PUT', { completed: e.target.checked }, e.target.checked ? 'Action done' : 'Action reopened')} inputProps={{ 'aria-label': `Done: ${a.description}` }} /></TableCell>
                      <TableCell sx={{ textDecoration: a.completedAt ? 'line-through' : undefined, color: a.completedAt ? 'text.secondary' : undefined }}>{a.description}</TableCell>
                      <TableCell>{words(a.actionType)}</TableCell><TableCell>{a.owner}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap', color: a.overdue ? 'error.main' : undefined }}>{a.completedAt ? `Done ${fmtDate(a.completedAt)}` : fmtDate(a.dueDate)}{a.overdue ? ' (overdue)' : ''}</TableCell>
                      <TableCell align="right">{!locked && !a.completedAt && <Tooltip title="Remove"><IconButton size="small" onClick={() => act(`/actions/${a.id}`, 'DELETE', undefined, 'Action removed')} aria-label={`Remove ${a.description}`}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>

            <Divider sx={{ my: 2 }} />
            <EightDSteps steps={row.steps} stepsDone={row.stepsDone} locked={locked} act={stepAct} />

            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" gutterBottom>Verification</Typography>
            {row.verificationResult ? (
              <Box sx={{ mb: 1 }}>
                <StatusChip value={row.verificationResult} /> <Typography variant="caption" color="text.secondary">{fmtDate(row.verifiedAt)}{row.verifiedBy ? ` by ${row.verifiedBy}` : ''}</Typography>
                <Typography variant="body2" sx={{ mt: 0.5 }}>{row.verificationNotes}</Typography>
              </Box>
            ) : <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Done after the corrective action is in place (D6), to see that the problem has not come back.</Typography>}
            {!locked && row.stepsDone >= 6 && <Button size="small" variant="outlined" onClick={() => setDialog('verification')} data-action="verify-car">Record the verification</Button>}
          </>
        )}
      </DialogContent>
      <DialogActions>
        {row && !locked && <Button color="error" disabled={busy} onClick={() => setDialog('cancel')} sx={{ mr: 'auto' }} data-action="cancel-car">Cancel CAR</Button>}
        <Button onClick={onClose} disabled={busy}>Close window</Button>
        {row && !locked && <Button variant="contained" color="success" disabled={busy} onClick={() => act('/close', 'POST', {}, 'Corrective action closed')} data-action="close-car">Close CAR</Button>}
      </DialogActions>

      <ActionDialog open={dialog === 'action'} options={options} onClose={() => setDialog(null)} onSave={async (body) => { took(await call(`${CQ}/cars/${id}/actions`, 'POST', body), 'Action added'); setDialog(null) }} />
      <EffectivenessDialog open={dialog === 'verification'} title={`Verification of ${row?.carNumber}`} onClose={() => setDialog(null)}
        onConfirm={async (body) => { took(await call(`${CQ}/cars/${id}/verification`, 'POST', body), 'Verification recorded'); setDialog(null) }} />
      <ReasonDialog open={dialog === 'cancel'} title={`Cancel ${row?.carNumber}`} label="Why it is cancelled" confirmLabel="Cancel CAR" color="error" minLength={5} onClose={() => setDialog(null)}
        onConfirm={async (reason) => { took(await call(`${CQ}/cars/${id}/cancel`, 'POST', { reason }), 'Corrective action cancelled'); setDialog(null) }} />
      <Dialog open={dialog === 'scar'} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Which supplier?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>The linked claims do not name one heat, so the mill is not known. Choose the supplier the SCAR goes to.</Typography>
          <SearchableTextField label="Supplier" value={scarSupplier} onChange={(e) => setScarSupplier(e.target.value)} fullWidth SelectProps={{ SelectDisplayProps: { 'data-field': 'scar-supplier' } }}>
            {(options?.suppliers || []).map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </SearchableTextField>
        </DialogContent>
        <DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={!scarSupplier || busy} onClick={raiseScar} data-action="confirm-scar">Raise SCAR</Button></DialogActions>
      </Dialog>
      <Dialog open={dialog === 'link'} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Link a claim</DialogTitle>
        <DialogContent>
          <SearchableTextField label="Claim" value={linkClaim} onChange={(e) => setLinkClaim(e.target.value)} fullWidth sx={{ mt: 1 }} SelectProps={{ SelectDisplayProps: { 'data-field': 'link-claim' } }}>
            {(claims.data?.data || []).filter((c) => !linked.has(c.id)).map((c) => <MenuItem key={c.id} value={c.id}>{c.claimNumber}: {c.customer?.name}, {words(c.defectType).toLowerCase()}</MenuItem>)}
          </SearchableTextField>
        </DialogContent>
        <DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={!linkClaim || busy} onClick={async () => { if (await act('/claims', 'POST', { claimId: linkClaim }, 'Claim linked')) setDialog(null) }} data-action="confirm-link">Link</Button></DialogActions>
      </Dialog>
    </Dialog>
  )
}

export default function CARManagementPage() {
  const [params, setParams] = useSearchParams()
  const openId = params.get('open')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [adding, setAdding] = useState(false)
  const [toast, say] = useToast()
  const term = useDebounced(search)
  useEffect(() => { setOffset(0) }, [status, term])
  const list = useLoad(`${CQ}/cars${query({ status, search: term, limit: LIMIT, offset })}`)
  const options = useLoad(`${CQ}/options`)
  const rows = list.data?.data || []
  const open = (id) => setParams(id ? { open: id } : {}, { replace: true })

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader icon={CARIcon} title="CAR Management" subtitle="Corrective action requests, worked through the 8D steps">
        <Button startIcon={<RefreshIcon />} onClick={list.reload}>Refresh</Button>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)} data-action="new-car">New CAR</Button>
      </PageHeader>
      <StatusTabs value={status} onChange={setStatus} statuses={STATUSES} counts={list.data?.meta?.counts} labels={LABELS} />
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <TextField size="small" label="Search number or title" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 300 }} inputProps={{ 'data-field': 'search' }} />
      </Paper>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" data-table="cars">
          <TableHead>
            <TableRow>
              <TableCell>CAR</TableCell><TableCell>Title</TableCell><TableCell>From</TableCell><TableCell>Claims</TableCell><TableCell>Root cause</TableCell>
              <TableCell>Status</TableCell><TableCell sx={{ minWidth: 150 }}>8D progress</TableCell><TableCell>Actions</TableCell><TableCell>Due</TableCell><TableCell>Owner</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 && (
              <EmptyRow colSpan={10} loading={list.loading} error={list.error}>
                {status || term ? 'No corrective action matches these filters.' : 'No corrective action request yet. Open one from a claim, or with New CAR.'}
              </EmptyRow>
            )}
            {rows.map((r) => (
              <TableRow tabIndex={0} onKeyDown={activateOnKey} key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => open(r.id)} data-row={r.carNumber}>
                <TableCell><Typography variant="body2" fontWeight={600}>{r.carNumber}</Typography>{r.scar && <Typography variant="caption" color="text.secondary">{r.scar.scarNumber}</Typography>}</TableCell>
                <TableCell>{r.title}</TableCell>
                <TableCell>{SOURCE[r.source] || words(r.source)}</TableCell>
                <TableCell>{r.claims?.map((c) => c.claimNumber).join(', ')}</TableCell>
                <TableCell>{r.rootCauseCategory ? ROOT[r.rootCauseCategory] || words(r.rootCauseCategory) : ''}</TableCell>
                <TableCell><StatusChip value={r.status} label={LABELS[r.status]} /></TableCell>
                <TableCell>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Box sx={{ flex: 1 }}><LinearProgress variant="determinate" value={(r.stepsDone / 8) * 100} sx={{ height: 6, borderRadius: 3 }} /></Box>
                    <Typography variant="caption" sx={{ whiteSpace: 'nowrap' }}>{r.stepsDone === 8 ? 'D8 done' : `at ${r.currentStep?.code || `D${r.stepsDone + 1}`}`}</Typography>
                  </Stack>
                </TableCell>
                <TableCell>{r.actions?.length ? `${r.actions.filter((a) => a.completedAt).length} of ${r.actions.length}` : ''}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', color: r.overdue ? 'error.main' : undefined }}>{fmtDate(r.dueDate)}{r.overdue ? ' (overdue)' : ''}</TableCell>
                <TableCell>{r.owner}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager total={list.data?.meta?.total} limit={LIMIT} offset={offset} onChange={setOffset} />
      </TableContainer>
      <NewDialog open={adding} options={options.data} onClose={() => setAdding(false)} onSaved={(out) => { setAdding(false); list.reload(); say(`${out.carNumber} opened`); open(out.id) }} />
      <CarDialog id={openId} options={options.data} onClose={() => open(null)} onChanged={list.reload} say={say} />
      {toast}
    </Box>
  )
}
