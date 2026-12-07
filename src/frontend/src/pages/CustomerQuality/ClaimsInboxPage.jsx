/**
 * Customer claims: what a customer says was wrong with what they received. A claim names the
 * customer and, where known, the sales order, invoice, shipment and the heat the material came from.
 * Triage, investigate, accept or reject, close. An accepted claim can open a return (made by the
 * Returns screen's own rules) and a corrective action request.
 * Data: /api/customer-quality/claims. Photos are kept in the document store.
 */
import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Box, Paper, Typography, Table, TableHead, TableRow, TableCell, TableBody, TableContainer, Button, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, MenuItem, Alert, Stack, IconButton, Divider, Grid, Link, InputAdornment,
} from '@mui/material'
import { Inbox as ClaimsIcon, Refresh as RefreshIcon, Add as AddIcon, Close as CloseIcon, Search as SearchIcon, UploadFile as UploadIcon, Delete as DeleteIcon } from '@mui/icons-material'
import { uploadDocument, getEntityDocuments, deleteDocument } from '../../api/documents'
import { CQ, call, query, fmtDate, fmtDateTime, fmtQty, money, words, StatusChip, useLoad, useDebounced, useToast, PageHeader, Tiles, StatusTabs, EmptyRow, Pager, Field, ReasonDialog } from '../SQM/qualityKit'
import { activateOnKey } from '../../utils/activateOnKey'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const LIMIT = 25
const STATUSES = ['TRIAGE', 'INVESTIGATING', 'ACCEPTED', 'REJECTED', 'CLOSED']
const LABELS = { TRIAGE: 'New', INVESTIGATING: 'Investigating', ACCEPTED: 'Accepted', REJECTED: 'Rejected', CLOSED: 'Closed' }
const UNITS = [['LB', 'Pounds'], ['EA', 'Pieces'], ['FT', 'Feet']]
const RETURN_DISPOSITIONS = [['INSPECT', 'Inspect when it arrives'], ['RESTOCK', 'Put back in stock'], ['SCRAP', 'Scrap']]

function NewClaimDialog({ open, options, onClose, onSaved }) {
  const blank = { customerId: '', defectType: 'DIMENSIONAL', description: '', qtyAffected: '', unit: 'LB', claimedAmount: '', priority: 'NORMAL', contactName: '', contactEmail: '', contactPhone: '', invoiceId: '', shipmentId: '', coilId: '', heatNumber: '' }
  const [form, setForm] = useState(blank)
  const [orderNumber, setOrderNumber] = useState('')
  const [trace, setTrace] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) { setForm(blank); setOrderNumber(''); setTrace(null); setError('') } }, [open])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const find = async () => {
    setBusy(true); setError('')
    try {
      const t = await call(`${CQ}/trace${query({ orderNumber: orderNumber.trim() })}`)
      setTrace(t)
      setForm((f) => ({ ...f, customerId: t.customer?.id || '', invoiceId: t.invoices[0]?.id || '', shipmentId: t.shipments[0]?.id || '', coilId: t.items.length === 1 ? t.items[0].id : '' }))
    } catch (e) { setTrace(null); setError(e.message) } finally { setBusy(false) }
  }
  const clearOrder = () => { setTrace(null); setOrderNumber(''); setForm((f) => ({ ...f, invoiceId: '', shipmentId: '', coilId: '' })) }
  const save = async () => {
    setBusy(true); setError('')
    try {
      onSaved(await call(`${CQ}/claims`, 'POST', {
        ...(trace ? { orderId: trace.order.id, invoiceId: form.invoiceId || null, shipmentId: form.shipmentId || null } : { customerId: form.customerId }),
        ...(form.coilId ? { coilId: form.coilId } : form.heatNumber.trim() ? { heatNumber: form.heatNumber.trim() } : {}),
        defectType: form.defectType, description: form.description.trim(), qtyAffected: Number(form.qtyAffected), unit: form.unit,
        claimedAmount: form.claimedAmount === '' ? 0 : Number(form.claimedAmount), priority: form.priority,
        contactName: form.contactName.trim() || undefined, contactEmail: form.contactEmail.trim() || undefined, contactPhone: form.contactPhone.trim() || undefined,
      }))
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const ready = (trace || form.customerId) && form.description.trim().length >= 10 && Number(form.qtyAffected) > 0
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>New customer claim</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }} data-alert="problem">{error}</Alert>}
        <Typography variant="subtitle2" gutterBottom>What it is about</Typography>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
          <TextField
            label="Sales order number" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} disabled={Boolean(trace)} sx={{ minWidth: 260 }}
            onKeyDown={(e) => { if (e.key === 'Enter' && orderNumber.trim()) find() }} inputProps={{ 'data-field': 'claim-order' }}
            InputProps={{ endAdornment: <InputAdornment position="end"><IconButton onClick={find} disabled={busy || !orderNumber.trim() || Boolean(trace)} aria-label="Find the order" data-action="find-order"><SearchIcon /></IconButton></InputAdornment> }}
            helperText={trace ? '' : 'Optional. Finds the customer, invoice, shipment and what shipped.'}
          />
          {trace ? <Button onClick={clearOrder}>Change order</Button> : (
            <SearchableTextField label="Customer" value={form.customerId} onChange={set('customerId')} fullWidth required SelectProps={{ SelectDisplayProps: { 'data-field': 'claim-customer' } }}>
              {(options?.customers || []).map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
            </SearchableTextField>
          )}
        </Stack>
        {trace && (
          <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }} data-panel="trace">
            <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
              <Field label="Order">{trace.order.orderNumber}</Field>
              <Field label="Customer">{trace.customer?.name}</Field>
              <Field label="Ordered">{fmtDate(trace.order.orderDate)}</Field>
              <Field label="Lines">{trace.lines.length}</Field>
            </Stack>
            <Grid container spacing={2}>
              <Grid item xs={12} md={4}>
                <SearchableTextField size="small" label="Invoice" value={form.invoiceId} onChange={set('invoiceId')} fullWidth disabled={!trace.invoices.length} helperText={trace.invoices.length ? '' : 'Not invoiced yet'}>
                  <MenuItem value="">Not named</MenuItem>
                  {trace.invoices.map((i) => <MenuItem key={i.id} value={i.id}>{i.invoiceNumber}</MenuItem>)}
                </SearchableTextField>
              </Grid>
              <Grid item xs={12} md={4}>
                <SearchableTextField size="small" label="Shipment" value={form.shipmentId} onChange={set('shipmentId')} fullWidth disabled={!trace.shipments.length} helperText={trace.shipments.length ? '' : 'No shipment on file'}>
                  <MenuItem value="">Not named</MenuItem>
                  {trace.shipments.map((s) => <MenuItem key={s.id} value={s.id}>{s.shipmentNumber}{s.shippedAt ? `, shipped ${fmtDate(s.shippedAt)}` : ''}</MenuItem>)}
                </SearchableTextField>
              </Grid>
              <Grid item xs={12} md={4}>
                {trace.items.length ? (
                  <SearchableTextField size="small" label="Stock item that shipped" value={form.coilId} onChange={set('coilId')} fullWidth>
                    <MenuItem value="">Not known</MenuItem>
                    {trace.items.map((i) => <MenuItem key={i.id} value={i.id}>{i.coilNumber}{i.heat ? `, heat ${i.heat.heatNumber}` : ''}</MenuItem>)}
                  </SearchableTextField>
                ) : <TextField size="small" label="Heat number" value={form.heatNumber} onChange={set('heatNumber')} fullWidth helperText="From the tag or the certificate, if the customer has it" inputProps={{ 'data-field': 'claim-heat' }} />}
              </Grid>
            </Grid>
          </Paper>
        )}
        {!trace && <TextField label="Heat number" value={form.heatNumber} onChange={set('heatNumber')} sx={{ mb: 2, minWidth: 260 }} helperText="Optional. From the tag or the certificate." inputProps={{ 'data-field': 'claim-heat' }} />}
        <Typography variant="subtitle2" gutterBottom>The claim</Typography>
        <Grid container spacing={2}>
          <Grid item xs={12} md={6}>
            <TextField select label="What is wrong" value={form.defectType} onChange={set('defectType')} fullWidth>
              {(options?.defectTypes || []).map((d) => <MenuItem key={d} value={d}>{words(d)}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} md={6}>
            <TextField select label="Priority" value={form.priority} onChange={set('priority')} fullWidth>
              {(options?.priorities || []).map((d) => <MenuItem key={d} value={d}>{words(d)}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12}><TextField label="What the customer reported" value={form.description} onChange={set('description')} fullWidth required multiline minRows={3} helperText="At least 10 characters" inputProps={{ 'data-field': 'claim-description' }} /></Grid>
          <Grid item xs={6} md={4}><TextField label="Quantity affected" type="number" value={form.qtyAffected} onChange={set('qtyAffected')} fullWidth required inputProps={{ min: 0, step: 'any', 'data-field': 'claim-qty' }} /></Grid>
          <Grid item xs={6} md={3}>
            <TextField select label="Unit" value={form.unit} onChange={set('unit')} fullWidth>
              {UNITS.map(([k, label]) => <MenuItem key={k} value={k}>{label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} md={5}><TextField label="Amount claimed (USD)" type="number" value={form.claimedAmount} onChange={set('claimedAmount')} fullWidth inputProps={{ min: 0, step: '0.01', 'data-field': 'claim-amount' }} /></Grid>
          <Grid item xs={12} md={4}><TextField label="Customer's contact" value={form.contactName} onChange={set('contactName')} fullWidth inputProps={{ 'data-field': 'claim-contact' }} /></Grid>
          <Grid item xs={12} md={4}><TextField label="Contact email" value={form.contactEmail} onChange={set('contactEmail')} fullWidth /></Grid>
          <Grid item xs={12} md={4}><TextField label="Contact phone" value={form.contactPhone} onChange={set('contactPhone')} fullWidth /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !ready} data-action="save-claim">Enter claim</Button>
      </DialogActions>
    </Dialog>
  )
}

function DecisionDialog({ open, claim, decision, onClose, onSaved }) {
  const [approvedAmount, setApprovedAmount] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setApprovedAmount(claim?.claimedAmount != null ? String(claim.claimedAmount) : ''); setNotes(''); setError('') } }, [open, claim])
  const save = async () => {
    setBusy(true); setError('')
    try { onSaved(await call(`${CQ}/claims/${claim.id}/decision`, 'POST', { decision, notes: notes.trim(), ...(decision === 'ACCEPTED' && { approvedAmount: Number(approvedAmount) }) })) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const accepting = decision === 'ACCEPTED'
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{accepting ? 'Accept' : 'Reject'} {claim?.claimNumber}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }} data-alert="problem">{error}</Alert>}
        <Stack spacing={2} sx={{ mt: 1 }}>
          {accepting && <TextField label="Amount approved (USD)" type="number" value={approvedAmount} onChange={(e) => setApprovedAmount(e.target.value)} fullWidth required helperText={`The customer claimed ${money(claim?.claimedAmount)}. No more than that can be approved.`} inputProps={{ min: 0, step: '0.01', 'data-field': 'approved-amount' }} />}
          <TextField label={accepting ? 'What was found' : 'Why the claim is rejected'} value={notes} onChange={(e) => setNotes(e.target.value)} fullWidth required multiline minRows={3} helperText="At least 10 characters. The customer may be told this." inputProps={{ 'data-field': 'decision-notes' }} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" color={accepting ? 'success' : 'error'} onClick={save} disabled={busy || notes.trim().length < 10 || (accepting && (approvedAmount === '' || Number(approvedAmount) < 0))} data-action="save-decision">{accepting ? 'Accept claim' : 'Reject claim'}</Button>
      </DialogActions>
    </Dialog>
  )
}

/** Opens a return for an accepted claim. The lines and the limits come from the Returns screen's own rules. */
function ReturnDialog({ open, claim, onClose, onSaved }) {
  const { data, loading, error: loadError } = useLoad(open && claim ? `${CQ}/claims/${claim.id}/returnable` : null, { skip: !open || !claim })
  const [qty, setQty] = useState({})
  const [disposition, setDisposition] = useState('INSPECT')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setQty({}); setDisposition('INSPECT'); setError('') } }, [open])
  const lines = (data?.lines || []).filter((l) => l.returnable > 0)
  const chosen = lines.filter((l) => Number(qty[l.orderLineId]) > 0)
  const save = async () => {
    setBusy(true); setError('')
    try { onSaved(await call(`${CQ}/claims/${claim.id}/return`, 'POST', { lines: chosen.map((l) => ({ orderLineId: l.orderLineId, quantity: Number(qty[l.orderLineId]), disposition })) })) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth data-dialog="claim-return">
      <DialogTitle>Open a return for {claim?.claimNumber}</DialogTitle>
      <DialogContent>
        {(error || loadError) && <Alert severity="error" sx={{ mb: 2 }} data-alert="problem">{error || loadError}</Alert>}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>The return is created on the Returns screen for order {claim?.order?.orderNumber}, where it is received and credited. Enter how much of each line is coming back.</Typography>
        <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
          <Table size="small">
            <TableHead><TableRow><TableCell>Line</TableCell><TableCell>Material</TableCell><TableCell align="right">Shipped</TableCell><TableCell align="right">Already returned</TableCell><TableCell align="right">Can come back</TableCell><TableCell sx={{ width: 150 }}>Returning</TableCell></TableRow></TableHead>
            <TableBody>
              {lines.length === 0 && <EmptyRow colSpan={6} loading={loading}>Nothing on this order can be returned: nothing has shipped, or all of it has already come back.</EmptyRow>}
              {lines.map((l) => (
                <TableRow key={l.orderLineId}>
                  <TableCell>{l.lineNumber}</TableCell><TableCell>{l.description}</TableCell><TableCell align="right">{fmtQty(l.shipped, l.unit)}</TableCell><TableCell align="right">{fmtQty(l.alreadyReturned, l.unit)}</TableCell><TableCell align="right">{fmtQty(l.returnable, l.unit)}</TableCell>
                  <TableCell><TextField size="small" type="number" value={qty[l.orderLineId] ?? ''} onChange={(e) => setQty((q) => ({ ...q, [l.orderLineId]: e.target.value }))} inputProps={{ min: 0, max: l.returnable, step: 'any', 'data-field': 'return-qty', 'aria-label': `Quantity returning on line ${l.lineNumber}` }} error={Number(qty[l.orderLineId]) > l.returnable} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <TextField select size="small" label="When it arrives" value={disposition} onChange={(e) => setDisposition(e.target.value)} sx={{ minWidth: 260 }}>
          {RETURN_DISPOSITIONS.map(([k, label]) => <MenuItem key={k} value={k}>{label}</MenuItem>)}
        </TextField>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || chosen.length === 0 || chosen.some((l) => Number(qty[l.orderLineId]) > l.returnable)} data-action="save-return">Open return</Button>
      </DialogActions>
    </Dialog>
  )
}

function Photos({ claimId, locked, say }) {
  const [docs, setDocs] = useState([])
  const [busy, setBusy] = useState(false)
  const input = useRef(null)
  const load = useCallback(async () => {
    try { const out = await getEntityDocuments('CUSTOMER_CLAIM', claimId); setDocs(Array.isArray(out) ? out : out?.data || []) } catch { setDocs([]) }
  }, [claimId])
  useEffect(() => { load() }, [load])
  const upload = async (e) => {
    const files = [...(e.target.files || [])]
    e.target.value = ''
    if (!files.length) return
    setBusy(true)
    try {
      for (const f of files) await uploadDocument(f, { entityType: 'CUSTOMER_CLAIM', entityId: claimId, type: 'OTHER' })
      say(files.length === 1 ? 'File attached' : `${files.length} files attached`); await load()
    } catch (err) { say(err?.response?.data?.error || err.message || 'The file could not be attached', 'error') } finally { setBusy(false) }
  }
  const remove = async (d) => {
    try { await deleteDocument(d.id); say('File removed'); await load() } catch (err) { say(err?.response?.data?.error || 'The file could not be removed', 'error') }
  }
  return (
    <Box data-panel="photos">
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="subtitle2">Photos and documents ({docs.length})</Typography>
        {!locked && <Button size="small" startIcon={<UploadIcon />} onClick={() => input.current?.click()} disabled={busy} data-action="attach">Attach</Button>}
        <input ref={input} type="file" hidden multiple accept="image/*,application/pdf" onChange={upload} data-field="claim-file" />
      </Stack>
      {docs.length === 0 ? <Typography variant="body2" color="text.secondary">Nothing attached. Add the customer's photos or their rejection report.</Typography> : (
        <Stack spacing={0.5}>
          {docs.map((d) => (
            <Stack key={d.id} direction="row" spacing={1} alignItems="center" data-document={d.fileName}>
              <Link href={d.downloadUrl} target="_blank" rel="noopener" variant="body2">{d.fileName || d.title || 'Attachment'}</Link>
              <Typography variant="caption" color="text.secondary">{fmtDate(d.createdAt)}</Typography>
              {!locked && <IconButton size="small" onClick={() => remove(d)} aria-label={`Remove ${d.fileName || 'attachment'}`}><DeleteIcon fontSize="small" /></IconButton>}
            </Stack>
          ))}
        </Stack>
      )}
    </Box>
  )
}

function ClaimDialog({ id, options, onClose, onChanged, say }) {
  const navigate = useNavigate()
  const { data: row, loading, error, setData } = useLoad(id ? `${CQ}/claims/${id}` : null, { skip: !id })
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState(null) // 'ACCEPTED' | 'REJECTED' | 'return' | 'investigate' | 'close'
  const [edit, setEdit] = useState(null)
  useEffect(() => { setProblem(''); setDialog(null); setEdit(null) }, [id])
  const took = (out, message) => { setData(out); onChanged(); if (message) say(message) }
  const open = row && ['TRIAGE', 'INVESTIGATING'].includes(row.status)
  const closed = row?.status === 'CLOSED'
  const saveEdit = async () => {
    setBusy(true); setProblem('')
    try {
      const body = open
        ? { investigationNotes: edit.investigationNotes, assignedToId: edit.assignedToId || null, claimedAmount: Number(edit.claimedAmount) || 0, priority: edit.priority, description: edit.description, contactName: edit.contactName, contactPhone: edit.contactPhone, contactEmail: edit.contactEmail }
        : { investigationNotes: edit.investigationNotes, assignedToId: edit.assignedToId || null, contactName: edit.contactName, contactPhone: edit.contactPhone, contactEmail: edit.contactEmail }
      took(await call(`${CQ}/claims/${id}`, 'PUT', body), 'Claim saved'); setEdit(null)
    } catch (e) { setProblem(e.message) } finally { setBusy(false) }
  }
  const openCar = async () => {
    setBusy(true); setProblem('')
    try {
      const car = await call(`${CQ}/cars`, 'POST', { title: `${words(row.defectType)} claim from ${row.customer?.name}`.slice(0, 120), source: 'CUSTOMER_CLAIM', problemStatement: row.description, claimIds: [row.id] })
      say(`${car.carNumber} opened`); navigate(`/customer-quality/car?open=${car.id}`)
    } catch (e) { setProblem(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={Boolean(id)} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth data-dialog="claim">
      <DialogTitle sx={{ pr: 6 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          <span>{row?.claimNumber || 'Claim'}</span>
          {row && <StatusChip value={row.status} label={LABELS[row.status]} />}
          {row?.status === 'CLOSED' && row.decision && <StatusChip value={row.decision} />}
          {row?.priority === 'HIGH' && <StatusChip value="HIGH" label="High priority" />}
        </Stack>
        <IconButton onClick={onClose} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error">{error}</Alert>}
        {problem && <Alert severity="error" sx={{ mb: 2 }} data-alert="problem">{problem}</Alert>}
        {!row && loading && <Typography color="text.secondary">Loading</Typography>}
        {row && (
          <>
            <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
              <Field label="Customer">{row.customer?.name}</Field>
              <Field label="Sales order">{row.order?.orderNumber}</Field>
              <Field label="Invoice">{row.invoice?.invoiceNumber}</Field>
              <Field label="Shipment">{row.shipment?.shipmentNumber}</Field>
              <Field label="Stock item">{row.item?.coilNumber}</Field>
              <Field label="Heat">{row.heat?.heatNumber}</Field>
              <Field label="Mill">{row.mill?.name}</Field>
              <Field label="What is wrong">{words(row.defectType)}</Field>
              <Field label="Quantity affected">{fmtQty(row.qtyAffected, row.unit)}</Field>
              <Field label="Claimed">{money(row.claimedAmount)}</Field>
              {row.approvedAmount != null && <Field label="Approved">{money(row.approvedAmount)}</Field>}
              <Field label="Received">{fmtDate(row.receivedAt)}{row.ageDays != null && !closed ? ` (${row.ageDays} days ago)` : ''}</Field>
              <Field label="Assigned to">{row.assignedTo}</Field>
              <Field label="Contact">{[row.contactName, row.contactPhone, row.contactEmail].filter(Boolean).join(', ')}</Field>
            </Stack>
            {edit ? (
              <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
                <Grid container spacing={2}>
                  {open && <Grid item xs={12}><TextField label="What the customer reported" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} fullWidth multiline minRows={2} /></Grid>}
                  <Grid item xs={12}><TextField label="Investigation notes" value={edit.investigationNotes} onChange={(e) => setEdit({ ...edit, investigationNotes: e.target.value })} fullWidth multiline minRows={3} inputProps={{ 'data-field': 'investigation-notes' }} /></Grid>
                  <Grid item xs={12} md={4}>
                    <SearchableTextField label="Assigned to" value={edit.assignedToId} onChange={(e) => setEdit({ ...edit, assignedToId: e.target.value })} fullWidth SelectProps={{ SelectDisplayProps: { 'data-field': 'assigned-to' } }}>
                      <MenuItem value="">Nobody</MenuItem>
                      {(options?.staff || []).map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
                    </SearchableTextField>
                  </Grid>
                  {open && <Grid item xs={6} md={4}><TextField label="Amount claimed (USD)" type="number" value={edit.claimedAmount} onChange={(e) => setEdit({ ...edit, claimedAmount: e.target.value })} fullWidth inputProps={{ min: 0, step: '0.01', 'data-field': 'edit-claimed' }} /></Grid>}
                  {open && (
                    <Grid item xs={6} md={4}>
                      <TextField select label="Priority" value={edit.priority} onChange={(e) => setEdit({ ...edit, priority: e.target.value })} fullWidth>
                        {(options?.priorities || [edit.priority]).map((d) => <MenuItem key={d} value={d}>{words(d)}</MenuItem>)}
                      </TextField>
                    </Grid>
                  )}
                  <Grid item xs={12} md={4}><TextField label="Customer's contact" value={edit.contactName} onChange={(e) => setEdit({ ...edit, contactName: e.target.value })} fullWidth /></Grid>
                  <Grid item xs={12} md={4}><TextField label="Contact phone" value={edit.contactPhone} onChange={(e) => setEdit({ ...edit, contactPhone: e.target.value })} fullWidth /></Grid>
                  <Grid item xs={12} md={4}><TextField label="Contact email" value={edit.contactEmail} onChange={(e) => setEdit({ ...edit, contactEmail: e.target.value })} fullWidth /></Grid>
                </Grid>
                <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                  <Button variant="contained" size="small" onClick={saveEdit} disabled={busy} data-action="save-claim-edit">Save</Button>
                  <Button size="small" onClick={() => setEdit(null)}>Cancel</Button>
                </Stack>
              </Paper>
            ) : (
              <Box sx={{ mb: 2 }}>
                <Typography variant="subtitle2">What the customer reported</Typography>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mb: 1 }}>{row.description}</Typography>
                <Typography variant="subtitle2">Investigation</Typography>
                <Typography variant="body2" color={row.investigationNotes ? 'text.primary' : 'text.secondary'} sx={{ whiteSpace: 'pre-wrap' }}>{row.investigationNotes || 'Nothing recorded yet.'}</Typography>
                {!closed && <Button size="small" sx={{ mt: 0.5 }} data-action="edit-claim" onClick={() => setEdit({ description: row.description, investigationNotes: row.investigationNotes || '', assignedToId: row.assignedToId || '', claimedAmount: row.claimedAmount ?? '', priority: row.priority, contactName: row.contactName || '', contactPhone: row.contactPhone || '', contactEmail: row.contactEmail || '' })}>{open ? 'Edit claim and investigation notes' : 'Edit notes, assignment or contact'}</Button>}
              </Box>
            )}
            {row.decision && (
              <Alert severity={row.decision === 'ACCEPTED' ? 'success' : 'warning'} sx={{ mb: 2 }} data-alert="decision">
                {row.decision === 'ACCEPTED' ? `Accepted for ${money(row.approvedAmount)}` : 'Rejected'} on {fmtDateTime(row.decisionAt)}{row.decisionBy ? ` by ${row.decisionBy}` : ''}. {row.decisionNotes}
              </Alert>
            )}
            <Divider sx={{ my: 2 }} />
            <Photos claimId={row.id} locked={closed} say={say} />
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" gutterBottom>Return</Typography>
            {row.return ? (
              <Alert severity="info" data-alert="return" action={<Button color="inherit" size="small" onClick={() => navigate('/returns')}>Returns screen</Button>}>Return {row.return.returnNumber} was opened for this claim ({words(row.return.status).toLowerCase()}).</Alert>
            ) : row.status === 'ACCEPTED' && row.order ? (
              <Button size="small" variant="outlined" onClick={() => setDialog('return')} data-action="open-return">Open a return (RMA)</Button>
            ) : (
              <Typography variant="body2" color="text.secondary">{!row.order ? 'This claim names no sales order, so there is nothing to return against.' : row.status === 'ACCEPTED' ? '' : 'A return can be opened once the claim is accepted.'}</Typography>
            )}
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" gutterBottom>Corrective action</Typography>
            {row.cars?.length ? row.cars.map((c) => (
              <Alert key={c.id} severity="info" sx={{ mb: 1 }} action={<Button color="inherit" size="small" onClick={() => navigate(`/customer-quality/car?open=${c.id}`)}>Open</Button>}>{c.carNumber}: {c.title} ({words(c.status).toLowerCase()})</Alert>
            )) : !closed && <Button size="small" variant="outlined" onClick={openCar} disabled={busy} data-action="open-car">Open a corrective action request</Button>}
            {closed && !row.cars?.length && <Typography variant="body2" color="text.secondary">None was opened for this claim.</Typography>}
            {closed && <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Closed {fmtDateTime(row.closedAt)}{row.closedBy ? ` by ${row.closedBy}` : ''}.</Typography>}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close window</Button>
        {row?.status === 'TRIAGE' && <Button variant="outlined" disabled={busy} onClick={() => setDialog('investigate')} data-action="investigate">Start investigation</Button>}
        {open && <Button color="error" variant="outlined" disabled={busy} onClick={() => setDialog('REJECTED')} data-action="reject">Reject</Button>}
        {open && <Button color="success" variant="contained" disabled={busy} onClick={() => setDialog('ACCEPTED')} data-action="accept">Accept</Button>}
        {row && ['ACCEPTED', 'REJECTED'].includes(row.status) && <Button variant="contained" disabled={busy} onClick={() => setDialog('close')} data-action="close-claim">Close claim</Button>}
      </DialogActions>

      <DecisionDialog open={dialog === 'ACCEPTED' || dialog === 'REJECTED'} claim={row} decision={dialog} onClose={() => setDialog(null)} onSaved={(out) => { setDialog(null); took(out, out.status === 'ACCEPTED' ? 'Claim accepted' : 'Claim rejected') }} />
      <ReturnDialog open={dialog === 'return'} claim={row} onClose={() => setDialog(null)} onSaved={(out) => { setDialog(null); took(out.claim, `Return ${out.return?.returnNumber || ''} opened`) }} />
      <ReasonDialog open={dialog === 'investigate'} title={`Investigate ${row?.claimNumber}`} label="First step taken" required={false} confirmLabel="Start investigation" onClose={() => setDialog(null)}
        onConfirm={async (notes) => { took(await call(`${CQ}/claims/${id}/status`, 'POST', { status: 'INVESTIGATING', notes: notes || undefined }), 'Investigation started'); setDialog(null) }} />
      <ReasonDialog open={dialog === 'close'} title={`Close ${row?.claimNumber}`} label="Closing note" required={false} confirmLabel="Close claim" onClose={() => setDialog(null)}
        onConfirm={async (notes) => { took(await call(`${CQ}/claims/${id}/status`, 'POST', { status: 'CLOSED', notes: notes || undefined }), 'Claim closed'); setDialog(null) }} />
    </Dialog>
  )
}

export default function ClaimsInboxPage() {
  const [params, setParams] = useSearchParams()
  const openId = params.get('open')
  const [status, setStatus] = useState('')
  const [priority, setPriority] = useState('')
  const [defectType, setDefectType] = useState('')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [adding, setAdding] = useState(false)
  const [toast, say] = useToast()
  const term = useDebounced(search)
  useEffect(() => { setOffset(0) }, [status, priority, defectType, term])
  const list = useLoad(`${CQ}/claims${query({ status, priority, defectType, search: term, limit: LIMIT, offset })}`)
  const summary = useLoad(`${CQ}/summary`)
  const options = useLoad(`${CQ}/options`)
  const rows = list.data?.data || []
  const s = summary.data
  const refresh = () => { list.reload(); summary.reload() }
  const open = (id) => setParams(id ? { open: id } : {}, { replace: true })
  const filtered = Boolean(status || priority || defectType || term)

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader icon={ClaimsIcon} title="Claims Inbox" subtitle="Customer claims, from the first report to the decision">
        <Button startIcon={<RefreshIcon />} onClick={refresh}>Refresh</Button>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)} data-action="new-claim">New claim</Button>
      </PageHeader>
      <Tiles items={[
        { label: 'Open claims', value: s?.openClaims, color: s?.openClaims ? 'warning.main' : undefined },
        { label: 'Claimed on open claims', value: s ? money(s.openClaimedAmount) : '' },
        { label: 'Oldest open claim', value: s?.oldestOpenClaim ? fmtDate(s.oldestOpenClaim) : 'None' },
        { label: 'Approved on accepted claims', value: s ? money(s.approvedAmount) : '' },
      ]} />
      <StatusTabs value={status} onChange={setStatus} statuses={STATUSES} counts={list.data?.meta?.counts} labels={LABELS} />
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search claim, customer or order" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} inputProps={{ 'data-field': 'search' }} />
          <TextField size="small" select label="What is wrong" value={defectType} onChange={(e) => setDefectType(e.target.value)} sx={{ minWidth: 200 }}>
            <MenuItem value="">Any</MenuItem>
            {(options.data?.defectTypes || []).map((d) => <MenuItem key={d} value={d}>{words(d)}</MenuItem>)}
          </TextField>
          <TextField size="small" select label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} sx={{ minWidth: 150 }} SelectProps={{ SelectDisplayProps: { 'data-field': 'priority-filter' } }}>
            <MenuItem value="">Any</MenuItem>
            {(options.data?.priorities || []).map((d) => <MenuItem key={d} value={d}>{words(d)}</MenuItem>)}
          </TextField>
          {filtered && <Button onClick={() => { setStatus(''); setPriority(''); setDefectType(''); setSearch('') }}>Clear filters</Button>}
        </Stack>
      </Paper>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" data-table="claims">
          <TableHead>
            <TableRow>
              <TableCell>Claim</TableCell><TableCell>Received</TableCell><TableCell>Customer</TableCell><TableCell>Order</TableCell><TableCell>What is wrong</TableCell>
              <TableCell align="right">Quantity</TableCell><TableCell align="right">Claimed</TableCell><TableCell align="right">Approved</TableCell><TableCell>Priority</TableCell><TableCell>Status</TableCell><TableCell>Assigned to</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 && (
              <EmptyRow colSpan={11} loading={list.loading} error={list.error}>
                {filtered ? 'No claim matches these filters.' : 'No customer claims. Enter one with New claim when a customer reports a problem.'}
              </EmptyRow>
            )}
            {rows.map((r) => (
              <TableRow tabIndex={0} onKeyDown={activateOnKey} key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => open(r.id)} data-row={r.claimNumber}>
                <TableCell><Typography variant="body2" fontWeight={600}>{r.claimNumber}</Typography>{r.cars?.[0] && <Typography variant="caption" color="text.secondary">{r.cars[0].carNumber}</Typography>}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.receivedAt)}</TableCell>
                <TableCell>{r.customer?.name}</TableCell>
                <TableCell>{r.order?.orderNumber}{r.return && <Typography variant="caption" color="text.secondary" display="block">{r.return.returnNumber}</Typography>}</TableCell>
                <TableCell>{words(r.defectType)}<Typography variant="caption" color="text.secondary" display="block" sx={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.description}</Typography></TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{fmtQty(r.qtyAffected, r.unit)}</TableCell>
                <TableCell align="right">{money(r.claimedAmount)}</TableCell>
                <TableCell align="right">{money(r.approvedAmount)}</TableCell>
                <TableCell><StatusChip value={r.priority} /></TableCell>
                <TableCell><StatusChip value={r.status} label={LABELS[r.status]} /></TableCell>
                <TableCell>{r.assignedTo}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager total={list.data?.meta?.total} limit={LIMIT} offset={offset} onChange={setOffset} />
      </TableContainer>
      <NewClaimDialog open={adding} options={options.data} onClose={() => setAdding(false)} onSaved={(out) => { setAdding(false); refresh(); say(`${out.claimNumber} entered`); open(out.id) }} />
      <ClaimDialog id={openId} options={options.data} onClose={() => open(null)} onChanged={refresh} say={say} />
      {toast}
    </Box>
  )
}
