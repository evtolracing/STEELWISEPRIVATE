/**
 * Supplier nonconformances: material from a supplier that is not what was ordered. One is raised
 * by a failed incoming inspection, or by hand for something found later. The stock item is put on
 * a quality hold (the same hold the Inventory screens show) until the disposition says otherwise.
 * Data: /api/supplier-quality/nonconformances.
 */
import { useState, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Box, Paper, Typography, Table, TableHead, TableRow, TableCell, TableBody, TableContainer, Button, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, MenuItem, Alert, Stack, IconButton, FormControlLabel, Checkbox, Divider, Grid,
} from '@mui/material'
import { ReportProblem as SNCIcon, Refresh as RefreshIcon, Add as AddIcon, Close as CloseIcon } from '@mui/icons-material'
import { SQ, call, query, fmtDate, fmtDateTime, fmtQty, money, words, StatusChip, useLoad, useDebounced, useToast, PageHeader, StatusTabs, EmptyRow, Pager, Field } from './qualityKit'
import { activateOnKey } from '../../utils/activateOnKey'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const LIMIT = 25
const STATUSES = ['OPEN', 'DISPOSITIONED', 'CLOSED']
const LABELS = { OPEN: 'Open', DISPOSITIONED: 'Disposition decided', CLOSED: 'Closed' }
const DISPOSITION_HELP = {
  USE_AS_IS: 'The material is used as it is. The hold is released now.',
  REWORK: 'The material is reworked in house. It stays on hold until this nonconformance is closed.',
  RETURN_TO_VENDOR: 'The material goes back to the supplier. It stays on hold so it cannot be sold.',
  SCRAP: 'The material is scrapped. It stays on hold so it cannot be sold.',
}

function NewDialog({ open, options, onClose, onSaved }) {
  const blank = { coilNumber: '', supplierId: '', defectType: 'SURFACE', severity: 'MAJOR', description: '', qtyAffected: '', unit: 'LB', costImpact: '', placeHold: true }
  const [form, setForm] = useState(blank)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) { setForm(blank); setError('') } }, [open])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError('')
    try {
      onSaved(await call(`${SQ}/nonconformances`, 'POST', {
        coilNumber: form.coilNumber.trim(), supplierId: form.supplierId || undefined, defectType: form.defectType, severity: form.severity, description: form.description.trim(),
        qtyAffected: Number(form.qtyAffected), unit: form.unit, costImpact: form.costImpact === '' ? null : Number(form.costImpact), placeHold: form.placeHold,
      }))
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const ready = form.coilNumber.trim() && form.description.trim().length >= 10 && Number(form.qtyAffected) > 0
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>New supplier nonconformance</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} md={5}><TextField label="Stock item (tag number)" value={form.coilNumber} onChange={set('coilNumber')} fullWidth required inputProps={{ 'data-field': 'snc-item' }} /></Grid>
          <Grid item xs={12} md={7}>
            <SearchableTextField label="Supplier" value={form.supplierId} onChange={set('supplierId')} fullWidth helperText="Leave empty to use the mill of the item's heat">
              <MenuItem value="">From the heat</MenuItem>
              {(options?.suppliers || []).map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
            </SearchableTextField>
          </Grid>
          <Grid item xs={12} md={6}>
            <TextField select label="What is wrong" value={form.defectType} onChange={set('defectType')} fullWidth>
              {(options?.defectTypes || []).map((d) => <MenuItem key={d} value={d}>{words(d)}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} md={6}>
            <TextField select label="Severity" value={form.severity} onChange={set('severity')} fullWidth>
              {(options?.severities || []).map((d) => <MenuItem key={d} value={d}>{words(d)}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12}><TextField label="Description" value={form.description} onChange={set('description')} fullWidth required multiline minRows={3} helperText="What was found, where and how much (at least 10 characters)" inputProps={{ 'data-field': 'snc-description' }} /></Grid>
          <Grid item xs={6} md={4}><TextField label="Quantity affected" type="number" value={form.qtyAffected} onChange={set('qtyAffected')} fullWidth required inputProps={{ min: 0, step: 'any', 'data-field': 'snc-qty' }} /></Grid>
          <Grid item xs={6} md={3}>
            <TextField select label="Unit" value={form.unit} onChange={set('unit')} fullWidth>
              <MenuItem value="LB">Pounds</MenuItem><MenuItem value="EA">Pieces</MenuItem><MenuItem value="FT">Feet</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={12} md={5}><TextField label="Cost (USD)" type="number" value={form.costImpact} onChange={set('costImpact')} fullWidth inputProps={{ min: 0, step: '0.01', 'data-field': 'snc-cost' }} /></Grid>
          <Grid item xs={12}><FormControlLabel control={<Checkbox checked={form.placeHold} onChange={(e) => setForm((f) => ({ ...f, placeHold: e.target.checked }))} />} label="Put the stock item on a quality hold" /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !ready} data-action="save-snc">Raise nonconformance</Button>
      </DialogActions>
    </Dialog>
  )
}

function RecordDialog({ id, options, onClose, onChanged, say }) {
  const navigate = useNavigate()
  const { data: row, loading, error, reload, setData } = useLoad(id ? `${SQ}/nonconformances/${id}` : null, { skip: !id })
  const [disposition, setDisposition] = useState('')
  const [notes, setNotes] = useState('')
  const [edit, setEdit] = useState(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (row) { setDisposition(row.disposition === 'PENDING' ? '' : row.disposition); setNotes(''); setProblem(''); setEdit(null) } }, [row])
  const act = async (fn, message) => {
    setBusy(true); setProblem('')
    try { const out = await fn(); if (out?.id === id) setData(out); else await reload(); onChanged(); if (message) say(message) } catch (e) { setProblem(e.message) } finally { setBusy(false) }
  }
  const closed = row?.status === 'CLOSED'
  const scar = row?.scars?.[0]
  return (
    <Dialog open={Boolean(id)} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth data-dialog="snc">
      <DialogTitle sx={{ pr: 6 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          <span>{row?.sncNumber || 'Nonconformance'}</span>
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
            <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
              <Field label="Supplier">{row.supplier?.name}</Field>
              <Field label="Stock item">{row.item?.coilNumber}</Field>
              <Field label="Heat">{row.heat?.heatNumber}</Field>
              <Field label="Purchase order">{row.purchaseOrder?.orderNumber}</Field>
              <Field label="What is wrong">{words(row.defectType)}</Field>
              <Field label="Quantity affected">{fmtQty(row.qtyAffected, row.unit)}</Field>
              <Field label="Cost">{money(row.costImpact)}</Field>
              <Field label="Raised">{fmtDate(row.createdAt)}{row.createdBy ? ` by ${row.createdBy}` : ''}</Field>
              <Field label="Location">{row.location?.name}</Field>
            </Stack>
            {edit ? (
              <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
                <Stack spacing={2}>
                  <TextField label="Description" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} fullWidth multiline minRows={3} inputProps={{ 'data-field': 'edit-description' }} />
                  <Stack direction="row" spacing={2}>
                    <TextField select label="Severity" value={edit.severity} onChange={(e) => setEdit({ ...edit, severity: e.target.value })} sx={{ minWidth: 160 }}>
                      {(options?.severities || [edit.severity]).map((d) => <MenuItem key={d} value={d}>{words(d)}</MenuItem>)}
                    </TextField>
                    <TextField label="Cost (USD)" type="number" value={edit.costImpact} onChange={(e) => setEdit({ ...edit, costImpact: e.target.value })} inputProps={{ min: 0, step: '0.01', 'data-field': 'edit-cost' }} />
                  </Stack>
                  <Stack direction="row" spacing={1}>
                    <Button variant="contained" size="small" disabled={busy} onClick={() => act(() => call(`${SQ}/nonconformances/${id}`, 'PUT', { description: edit.description, severity: edit.severity, costImpact: edit.costImpact === '' ? null : Number(edit.costImpact) }), 'Nonconformance saved')} data-action="save-edit">Save</Button>
                    <Button size="small" onClick={() => setEdit(null)}>Cancel</Button>
                  </Stack>
                </Stack>
              </Paper>
            ) : (
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{row.description}</Typography>
                {!closed && <Button size="small" sx={{ mt: 0.5 }} onClick={() => setEdit({ description: row.description, severity: row.severity, costImpact: row.costImpact ?? '' })} data-action="edit-snc">Edit description, severity or cost</Button>}
              </Box>
            )}
            {row.inspection && (
              <Alert severity="info" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={() => navigate(`/sqm/inspections?open=${row.inspection.id}`)}>Open</Button>}>
                Raised by incoming inspection {row.inspection.inspectionNumber}.
              </Alert>
            )}
            <Typography variant="subtitle2" gutterBottom>Hold</Typography>
            <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }} data-panel="hold">
              {row.hold ? (
                <>
                  <StatusChip value={row.hold.status} label={row.hold.status === 'ACTIVE' ? 'On quality hold' : 'Hold released'} />
                  <Typography variant="body2" color="text.secondary">
                    {row.hold.status === 'ACTIVE' ? `since ${fmtDate(row.hold.holdDate)}` : `released ${fmtDate(row.hold.resolvedDate)}`}. The stock item is {words(row.item?.status).toLowerCase()}.
                  </Typography>
                </>
              ) : <Typography variant="body2" color="text.secondary">No hold was placed for this nonconformance.</Typography>}
            </Stack>
            <Divider sx={{ mb: 2 }} />
            <Typography variant="subtitle2" gutterBottom>Disposition</Typography>
            {row.disposition !== 'PENDING' && (
              <Box sx={{ mb: 1.5 }}>
                <Typography variant="body2"><strong>{words(row.disposition)}</strong>{row.dispositionAt ? `, decided ${fmtDateTime(row.dispositionAt)}` : ''}{row.dispositionBy ? ` by ${row.dispositionBy}` : ''}</Typography>
                {row.dispositionNotes && <Typography variant="body2" color="text.secondary">{row.dispositionNotes}</Typography>}
              </Box>
            )}
            {!closed && (
              <Stack spacing={1.5} sx={{ mb: 2 }}>
                <TextField select size="small" label={row.disposition === 'PENDING' ? 'What happens to the material' : 'Change the disposition'} value={disposition} onChange={(e) => setDisposition(e.target.value)} sx={{ maxWidth: 320 }} SelectProps={{ SelectDisplayProps: { 'data-field': 'disposition' } }}>
                  {(options?.dispositions || []).map((d) => <MenuItem key={d} value={d}>{words(d)}</MenuItem>)}
                </TextField>
                {disposition && <Typography variant="caption" color="text.secondary">{DISPOSITION_HELP[disposition]}</Typography>}
                <TextField size="small" label="Why, and what was agreed with the supplier" value={notes} onChange={(e) => setNotes(e.target.value)} fullWidth multiline minRows={2} inputProps={{ 'data-field': 'disposition-notes' }} />
                <Box>
                  <Button variant="contained" size="small" disabled={busy || !disposition || notes.trim().length < 5 || (disposition === row.disposition && !notes.trim())}
                    onClick={() => act(() => call(`${SQ}/nonconformances/${id}/disposition`, 'POST', { disposition, notes: notes.trim() }), 'Disposition recorded')} data-action="save-disposition">
                    Record disposition
                  </Button>
                </Box>
              </Stack>
            )}
            {closed && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Closed {fmtDateTime(row.closedAt)}{row.closedBy ? ` by ${row.closedBy}` : ''}.</Typography>}
            <Divider sx={{ mb: 2 }} />
            <Typography variant="subtitle2" gutterBottom>Corrective action from the supplier</Typography>
            {scar
              ? <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => navigate(`/sqm/scar?open=${scar.id}`)}>Open</Button>}>{scar.scarNumber} ({words(scar.status).toLowerCase()})</Alert>
              : <Button size="small" variant="outlined" disabled={busy} data-action="raise-scar"
                  onClick={async () => { setBusy(true); setProblem(''); try { const s = await call(`${SQ}/scars`, 'POST', { nonconformanceId: id }); say(`${s.scarNumber} drafted`); navigate(`/sqm/scar?open=${s.id}`) } catch (e) { setProblem(e.message) } finally { setBusy(false) } }}>
                  Raise a SCAR for this nonconformance
                </Button>}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close window</Button>
        {row && row.status === 'DISPOSITIONED' && <Button variant="contained" color="success" disabled={busy} onClick={() => act(() => call(`${SQ}/nonconformances/${id}/close`, 'POST', {}), 'Nonconformance closed')} data-action="close-snc">Close nonconformance</Button>}
      </DialogActions>
    </Dialog>
  )
}

export default function SupplierNonconformancePage() {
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
  const list = useLoad(`${SQ}/nonconformances${query({ status, supplierId, search: term, limit: LIMIT, offset })}`)
  const options = useLoad(`${SQ}/options`)
  const rows = list.data?.data || []
  const open = (id) => setParams(id ? { open: id } : {}, { replace: true })

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader icon={SNCIcon} title="Supplier Nonconformances" subtitle="Material from suppliers that is not what was ordered, and what was done with it">
        <Button startIcon={<RefreshIcon />} onClick={list.reload}>Refresh</Button>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)} data-action="new-snc">New nonconformance</Button>
      </PageHeader>
      <StatusTabs value={status} onChange={setStatus} statuses={STATUSES} counts={list.data?.meta?.counts} labels={LABELS} />
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search number, tag or description" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} inputProps={{ 'data-field': 'search' }} />
          <SearchableTextField size="small" label="Supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} sx={{ minWidth: 260 }}>
            <MenuItem value="">Any</MenuItem>
            {(options.data?.suppliers || []).map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </SearchableTextField>
        </Stack>
      </Paper>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" data-table="nonconformances">
          <TableHead>
            <TableRow>
              <TableCell>Number</TableCell><TableCell>Raised</TableCell><TableCell>Supplier</TableCell><TableCell>Stock item</TableCell><TableCell>What is wrong</TableCell><TableCell>Severity</TableCell>
              <TableCell align="right">Quantity</TableCell><TableCell align="right">Cost</TableCell><TableCell>Disposition</TableCell><TableCell>Hold</TableCell><TableCell>Status</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 && (
              <EmptyRow colSpan={11} loading={list.loading} error={list.error}>
                {status || term || supplierId ? 'No nonconformance matches these filters.' : 'No supplier nonconformance has been raised. A failed incoming inspection raises one.'}
              </EmptyRow>
            )}
            {rows.map((r) => (
              <TableRow tabIndex={0} onKeyDown={activateOnKey} key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => open(r.id)} data-row={r.sncNumber}>
                <TableCell><Typography variant="body2" fontWeight={600}>{r.sncNumber}</Typography>{r.scars?.[0] && <Typography variant="caption" color="text.secondary">{r.scars[0].scarNumber}</Typography>}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.createdAt)}</TableCell>
                <TableCell>{r.supplier?.name}</TableCell>
                <TableCell>{r.item?.coilNumber}</TableCell>
                <TableCell>{words(r.defectType)}</TableCell>
                <TableCell><StatusChip value={r.severity} /></TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{fmtQty(r.qtyAffected, r.unit)}</TableCell>
                <TableCell align="right">{money(r.costImpact)}</TableCell>
                <TableCell>{r.disposition === 'PENDING' ? 'Not decided' : words(r.disposition)}</TableCell>
                <TableCell>{r.hold ? <StatusChip value={r.hold.status} label={r.hold.status === 'ACTIVE' ? 'On hold' : 'Released'} /> : ''}</TableCell>
                <TableCell><StatusChip value={r.status} label={LABELS[r.status]} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager total={list.data?.meta?.total} limit={LIMIT} offset={offset} onChange={setOffset} />
      </TableContainer>
      <NewDialog open={adding} options={options.data} onClose={() => setAdding(false)} onSaved={(out) => { setAdding(false); list.reload(); say(`${out.sncNumber} raised`); open(out.id) }} />
      <RecordDialog id={openId} options={options.data} onClose={() => open(null)} onChanged={list.reload} say={say} />
      {toast}
    </Box>
  )
}
