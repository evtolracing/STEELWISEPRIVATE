/**
 * Incoming inspections: one per receipt. Sizes are measured against the purchase order (or the
 * standard tolerance), chemistry and strength are read from the mill certificate against the grade,
 * and the certificate is compared with the material. A failed lot raises a supplier nonconformance
 * and puts the stock item on a quality hold.
 * Data: /api/supplier-quality/inspections.
 */
import { useState, useEffect, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Box, Paper, Typography, Table, TableHead, TableRow, TableCell, TableBody, TableContainer, Button, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, MenuItem, Alert, Stack, IconButton, FormControlLabel, Checkbox, ToggleButton, ToggleButtonGroup, RadioGroup, Radio, Divider,
} from '@mui/material'
import { FactCheck as IQCIcon, Refresh as RefreshIcon, Add as AddIcon, Close as CloseIcon } from '@mui/icons-material'
import { SQ, call, query, fmtDate, fmtDateTime, fmtQty, fmtSize, words, StatusChip, useLoad, useDebounced, useToast, PageHeader, StatusTabs, EmptyRow, Pager, Field } from './qualityKit'
import { StartInspectionDialog } from './InboundReceivingPage'
import { activateOnKey } from '../../utils/activateOnKey'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const LIMIT = 25
const STATUSES = ['PENDING', 'IN_PROGRESS', 'PASSED', 'CONDITIONAL', 'FAILED']
const LABELS = { PENDING: 'Started', IN_PROGRESS: 'In progress', PASSED: 'Passed', CONDITIONAL: 'Accepted with deviation', FAILED: 'Failed' }
const KIND_TITLE = { DIMENSION: 'Sizes', CHEMISTRY: 'Chemistry (from the mill certificate, against the grade)', MECHANICAL: 'Strength (from the mill certificate, against the grade)', VISUAL: 'Look-over' }
const limits = (m) => {
  if (m.min != null && m.max != null) return `${m.min} to ${m.max}`
  if (m.min != null) return `${m.min} or more`
  if (m.max != null) return `${m.max} or less`
  return ''
}

/** Chooses a receipt that has no inspection yet, then asks how the lot is checked. */
function PickReceiptDialog({ open, plans, onClose, onStarted }) {
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState(null)
  const term = useDebounced(search)
  const list = useLoad(`${SQ}/receipts${query({ days: 90, state: 'AWAITING', search: term, limit: 8 })}`, { skip: !open })
  useEffect(() => { if (open) { setSearch(''); setChosen(null) } }, [open])
  const rows = list.data?.data || []
  return (
    <>
      <Dialog open={open && !chosen} onClose={onClose} maxWidth="md" fullWidth>
        <DialogTitle>New inspection: choose the receipt</DialogTitle>
        <DialogContent>
          <TextField label="Search tag, heat or purchase order" value={search} onChange={(e) => setSearch(e.target.value)} fullWidth autoFocus sx={{ mt: 1, mb: 2 }} inputProps={{ 'data-field': 'receipt-search' }} />
          <TableContainer component={Paper} variant="outlined">
            <Table size="small" data-table="receipt-choices">
              <TableHead><TableRow><TableCell>Received</TableCell><TableCell>Stock item</TableCell><TableCell>Heat</TableCell><TableCell>Supplier</TableCell><TableCell align="right">Quantity</TableCell><TableCell /></TableRow></TableHead>
              <TableBody>
                {rows.length === 0 && <EmptyRow colSpan={6} loading={list.loading} error={list.error}>{term ? 'No receipt waiting for inspection matches.' : 'Nothing received in the last 90 days is waiting for inspection.'}</EmptyRow>}
                {rows.map((r) => (
                  <TableRow key={r.id} hover>
                    <TableCell>{fmtDate(r.receivedAt)}</TableCell><TableCell>{r.coilNumber}</TableCell><TableCell>{r.heatNumber}</TableCell><TableCell>{r.supplierName}</TableCell><TableCell align="right">{fmtQty(r.qty, r.unit)}</TableCell>
                    <TableCell align="right"><Button size="small" variant="outlined" onClick={() => setChosen(r)} data-action="choose-receipt">Choose</Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          {list.data?.meta?.total > rows.length && <Typography variant="caption" color="text.secondary">Showing {rows.length} of {list.data.meta.total}. Search to narrow the list, or use Inbound Receiving.</Typography>}
        </DialogContent>
        <DialogActions><Button onClick={onClose}>Cancel</Button></DialogActions>
      </Dialog>
      <StartInspectionDialog receipt={chosen} plans={plans} onClose={() => setChosen(null)} onStarted={(insp) => { setChosen(null); onStarted(insp) }} />
    </>
  )
}

function InspectionDialog({ id, plans, onClose, onChanged, say }) {
  const navigate = useNavigate()
  const { data: row, loading, error, reload, setData } = useLoad(id ? `${SQ}/inspections/${id}` : null, { skip: !id })
  const [entered, setEntered] = useState({})
  const [mtrChecked, setMtrChecked] = useState(false)
  const [mtrMatches, setMtrMatches] = useState(null)
  const [mtrNotes, setMtrNotes] = useState('')
  const [notes, setNotes] = useState('')
  const [samplingPlan, setSamplingPlan] = useState('FULL')
  const [lotPieces, setLotPieces] = useState('1')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [choice, setChoice] = useState('FAIL')
  const [deviationReason, setDeviationReason] = useState('')
  const live = row && ['PENDING', 'IN_PROGRESS'].includes(row.status)

  useEffect(() => {
    if (!row) return
    setEntered(Object.fromEntries(row.measurements.map((m) => [m.key, m.measured == null ? '' : String(m.measured)])))
    setMtrChecked(Boolean(row.mtrChecked)); setMtrMatches(row.mtrMatches ?? null); setMtrNotes(row.mtrNotes || ''); setNotes(row.notes || '')
    setSamplingPlan(row.samplingPlan); setLotPieces(String(row.lotPieces ?? 1))
  }, [row])
  useEffect(() => { setProblem('') }, [id])

  const groups = useMemo(() => {
    const by = {}
    for (const m of row?.measurements || []) (by[m.kind] = by[m.kind] || []).push(m)
    return ['DIMENSION', 'CHEMISTRY', 'MECHANICAL', 'VISUAL'].filter((k) => by[k]).map((k) => [k, by[k]])
  }, [row])

  const body = () => ({
    measured: Object.fromEntries(Object.entries(entered).map(([k, v]) => [k, v === '' ? null : v])),
    mtrChecked, mtrMatches: mtrChecked ? mtrMatches : null, mtrNotes, notes, samplingPlan, lotPieces: Number(lotPieces),
  })
  const save = async () => {
    setBusy(true); setProblem('')
    try { const out = await call(`${SQ}/inspections/${id}`, 'PUT', body()); setData(out); onChanged(); return out } catch (e) { setProblem(e.message); return null } finally { setBusy(false) }
  }
  const askFinish = async () => {
    const out = await save()
    if (!out) return
    if (!out.verdict.ready) { setProblem(`Not everything is entered yet: ${out.verdict.missing.join(', ')}`); return }
    setChoice('FAIL'); setDeviationReason(''); setFinishing(true)
  }
  const finish = async () => {
    setBusy(true); setProblem('')
    try {
      const failed = row.verdict.result === 'FAILED'
      const out = await call(`${SQ}/inspections/${id}/complete`, 'POST', failed && choice === 'DEVIATION' ? { acceptWithDeviation: true, deviationReason } : {})
      setFinishing(false); setData(out); onChanged()
      say(out.status === 'PASSED' ? `${out.inspectionNumber} passed` : out.status === 'FAILED' ? `${out.inspectionNumber} failed. ${out.nonconformances[0]?.sncNumber || 'A nonconformance'} was raised and the stock item is on hold.` : `${out.inspectionNumber} accepted with a deviation`, out.status === 'FAILED' ? 'warning' : 'success')
    } catch (e) { setProblem(e.message); setFinishing(false) } finally { setBusy(false) }
  }

  return (
    <Dialog open={Boolean(id)} onClose={busy ? undefined : onClose} maxWidth="lg" fullWidth data-dialog="inspection">
      <DialogTitle sx={{ pr: 6 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          <span>{row?.inspectionNumber || 'Inspection'}</span>
          {row && <StatusChip value={row.status} label={LABELS[row.status]} />}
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
              <Field label="Stock item">{row.item?.coilNumber}{row.item?.status === 'HOLD' && <> <StatusChip value="HOLD" label="On hold" /></>}</Field>
              <Field label="Material">{[row.grade?.code, row.item?.form ? words(row.item.form) : '', fmtSize(row.item)].filter(Boolean).join(' ')}</Field>
              <Field label="Heat">{row.heat?.heatNumber}</Field>
              <Field label="Lot">{fmtQty(row.lotQty, row.unit)}</Field>
              <Field label="Purchase order">{row.purchaseOrder?.orderNumber}</Field>
              <Field label="Location">{row.location?.name}</Field>
              {!live && <Field label="Inspected">{fmtDateTime(row.inspectedAt)}{row.inspectedBy ? ` by ${row.inspectedBy}` : ''}</Field>}
            </Stack>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
              <TextField select size="small" label="How much of the lot is checked" value={samplingPlan} onChange={(e) => setSamplingPlan(e.target.value)} disabled={!live} sx={{ minWidth: 300 }}>
                {Object.entries(plans || { [samplingPlan]: words(samplingPlan) }).map(([k, label]) => <MenuItem key={k} value={k}>{label}</MenuItem>)}
              </TextField>
              <TextField size="small" label="Pieces in the lot" type="number" value={lotPieces} onChange={(e) => setLotPieces(e.target.value)} disabled={!live} inputProps={{ min: 1 }} sx={{ width: 160 }} />
              <Field label="Pieces to check">{row.sampleSize}</Field>
            </Stack>

            {groups.map(([kind, list]) => (
              <Box key={kind} sx={{ mb: 2 }}>
                <Typography variant="subtitle2" gutterBottom>{KIND_TITLE[kind]}</Typography>
                <TableContainer component={Paper} variant="outlined">
                  <Table size="small">
                    {kind !== 'VISUAL' && (
                      <TableHead><TableRow><TableCell>Characteristic</TableCell><TableCell>Ordered</TableCell><TableCell>Allowed</TableCell><TableCell sx={{ width: 190 }}>Measured</TableCell><TableCell sx={{ width: 110 }}>Result</TableCell></TableRow></TableHead>
                    )}
                    <TableBody>
                      {list.map((m) => (
                        <TableRow key={m.key} data-measure={m.key}>
                          {kind === 'VISUAL' ? (
                            <>
                              <TableCell>{m.label}</TableCell>
                              <TableCell align="right" sx={{ width: 220 }}>
                                <ToggleButtonGroup exclusive size="small" value={entered[m.key] || null} disabled={!live} onChange={(e, v) => setEntered((x) => ({ ...x, [m.key]: v || '' }))}>
                                  <ToggleButton value="PASS" color="success" data-action={`ok-${m.key}`}>Acceptable</ToggleButton>
                                  <ToggleButton value="FAIL" color="error" data-action={`reject-${m.key}`}>Not acceptable</ToggleButton>
                                </ToggleButtonGroup>
                              </TableCell>
                            </>
                          ) : (
                            <>
                              <TableCell>{m.label}{m.unit ? ` (${m.unit})` : ''}{m.source === 'MTR' && <Typography variant="caption" color="text.secondary" display="block">From the mill certificate</Typography>}</TableCell>
                              <TableCell>{m.nominal ?? ''}</TableCell>
                              <TableCell>{limits(m)}</TableCell>
                              <TableCell>
                                <TextField size="small" type="number" value={entered[m.key] ?? ''} disabled={!live} onChange={(e) => setEntered((x) => ({ ...x, [m.key]: e.target.value }))} inputProps={{ step: 'any', 'data-field': `measure-${m.key}`, 'aria-label': `${m.label} measured` }} fullWidth />
                              </TableCell>
                              <TableCell>{m.result && <StatusChip value={m.result === 'PASS' ? 'PASSED' : 'FAILED'} label={m.result === 'PASS' ? 'In limits' : 'Out of limits'} />}</TableCell>
                            </>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>
            ))}

            <Typography variant="subtitle2" gutterBottom>Mill certificate</Typography>
            {row.heat ? (
              <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
                {!row.heat.hasMtr && <Alert severity="info" sx={{ mb: 1 }}>No certificate is filed for heat {row.heat.heatNumber}. Compare the paper certificate that came with the material.</Alert>}
                <FormControlLabel control={<Checkbox checked={mtrChecked} disabled={!live} onChange={(e) => { setMtrChecked(e.target.checked); if (!e.target.checked) setMtrMatches(null) }} inputProps={{ 'data-field': 'mtr-checked' }} />} label="The certificate was compared with the material" />
                {mtrChecked && (
                  <RadioGroup row value={mtrMatches == null ? '' : String(mtrMatches)} onChange={(e) => setMtrMatches(e.target.value === 'true')}>
                    <FormControlLabel value="true" disabled={!live} control={<Radio inputProps={{ 'data-field': 'mtr-matches' }} />} label="Heat number, grade and size agree" />
                    <FormControlLabel value="false" disabled={!live} control={<Radio inputProps={{ 'data-field': 'mtr-differs' }} />} label="It does not match the material" />
                  </RadioGroup>
                )}
                <TextField size="small" label="Certificate notes" value={mtrNotes} onChange={(e) => setMtrNotes(e.target.value)} disabled={!live} fullWidth sx={{ mt: 1 }} />
              </Paper>
            ) : <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>This stock item has no heat, so there is no certificate to compare.</Typography>}
            <TextField label="Inspection notes" value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!live} fullWidth multiline minRows={2} inputProps={{ 'data-field': 'inspection-notes' }} />

            {live && row.verdict && (
              <Alert severity={!row.verdict.ready ? 'info' : row.verdict.result === 'PASSED' ? 'success' : 'warning'} sx={{ mt: 2 }} data-alert="verdict">
                {!row.verdict.ready ? `Still to enter: ${row.verdict.missing.join(', ')}. Save to check what has been entered.`
                  : row.verdict.result === 'PASSED' ? 'Everything saved is inside its limits. The lot can be passed.'
                    : `Outside the limits as saved: ${row.verdict.failures.map((f) => f.label).join(', ')}.`}
              </Alert>
            )}
            {row.nonconformances?.length > 0 && (
              <Alert severity={row.status === 'FAILED' ? 'error' : 'info'} sx={{ mt: 2 }} action={<Button color="inherit" size="small" onClick={() => navigate(`/sqm/snc?open=${row.nonconformances[0].id}`)}>Open</Button>}>
                Supplier nonconformance {row.nonconformances[0].sncNumber} was raised from this inspection ({words(row.nonconformances[0].status).toLowerCase()}).
              </Alert>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        {live && <Button onClick={save} disabled={busy} data-action="save-inspection">Save</Button>}
        {live && <Button variant="contained" onClick={askFinish} disabled={busy} data-action="finish-inspection">Finish inspection</Button>}
      </DialogActions>

      <Dialog open={finishing} onClose={busy ? undefined : () => setFinishing(false)} maxWidth="sm" fullWidth data-dialog="finish-inspection">
        <DialogTitle>Finish {row?.inspectionNumber}</DialogTitle>
        <DialogContent>
          {row?.verdict?.result === 'PASSED' ? <Typography>Everything is inside its limits and the certificate agrees. Pass the lot?</Typography> : (
            <>
              <Typography sx={{ mb: 1 }}>Outside the limits: {row?.verdict?.failures.map((f) => f.label).join(', ')}.</Typography>
              <RadioGroup value={choice} onChange={(e) => setChoice(e.target.value)}>
                <FormControlLabel value="FAIL" control={<Radio />} label="Fail the lot. A supplier nonconformance is raised and the stock item goes on a quality hold." />
                <FormControlLabel value="DEVIATION" control={<Radio inputProps={{ 'data-field': 'choose-deviation' }} />} label="Accept with a deviation. The nonconformance is recorded as use as is and the stock item stays available." />
              </RadioGroup>
              {choice === 'DEVIATION' && <TextField label="Why the material is accepted" value={deviationReason} onChange={(e) => setDeviationReason(e.target.value)} fullWidth multiline minRows={2} sx={{ mt: 1 }} helperText="At least 10 characters" inputProps={{ 'data-field': 'deviation-reason' }} />}
            </>
          )}
          <Divider sx={{ my: 1 }} />
          <Typography variant="caption" color="text.secondary">A finished inspection cannot be changed.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFinishing(false)} disabled={busy}>Back</Button>
          <Button variant="contained" color={row?.verdict?.result === 'PASSED' ? 'success' : choice === 'FAIL' ? 'error' : 'warning'} onClick={finish} disabled={busy || (row?.verdict?.result === 'FAILED' && choice === 'DEVIATION' && deviationReason.trim().length < 10)} data-action="confirm-finish">
            {row?.verdict?.result === 'PASSED' ? 'Pass the lot' : choice === 'FAIL' ? 'Fail the lot' : 'Accept with deviation'}
          </Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  )
}

export default function IQCInspectionsPage() {
  const [params, setParams] = useSearchParams()
  const openId = params.get('open')
  const [status, setStatus] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [picking, setPicking] = useState(false)
  const [toast, say] = useToast()
  const term = useDebounced(search)
  useEffect(() => { setOffset(0) }, [status, supplierId, term])
  const list = useLoad(`${SQ}/inspections${query({ status, supplierId, search: term, limit: LIMIT, offset })}`)
  const options = useLoad(`${SQ}/options`)
  const rows = list.data?.data || []
  const open = (id) => setParams(id ? { open: id } : {}, { replace: true })

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader icon={IQCIcon} title="IQC Inspections" subtitle="Incoming inspection of material received from suppliers">
        <Button startIcon={<RefreshIcon />} onClick={list.reload}>Refresh</Button>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setPicking(true)} data-action="new-inspection">New inspection</Button>
      </PageHeader>
      <StatusTabs value={status} onChange={setStatus} statuses={STATUSES} counts={list.data?.meta?.counts} labels={LABELS} />
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search inspection, tag or heat" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} inputProps={{ 'data-field': 'search' }} />
          <SearchableTextField size="small" label="Supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} sx={{ minWidth: 260 }}>
            <MenuItem value="">Any</MenuItem>
            {(options.data?.suppliers || []).map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </SearchableTextField>
        </Stack>
      </Paper>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" data-table="inspections">
          <TableHead>
            <TableRow>
              <TableCell>Inspection</TableCell><TableCell>Supplier</TableCell><TableCell>Stock item</TableCell><TableCell>Material</TableCell><TableCell>Heat</TableCell>
              <TableCell align="right">Lot</TableCell><TableCell>Checked</TableCell><TableCell>Certificate</TableCell><TableCell>Result</TableCell><TableCell>Inspected</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 && (
              <EmptyRow colSpan={10} loading={list.loading} error={list.error}>
                {status || term || supplierId ? 'No inspection matches these filters.' : 'No incoming inspection yet. Start one from a receipt with New inspection, or from Inbound Receiving.'}
              </EmptyRow>
            )}
            {rows.map((r) => (
              <TableRow tabIndex={0} onKeyDown={activateOnKey} key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => open(r.id)} data-row={r.inspectionNumber}>
                <TableCell><Typography variant="body2" fontWeight={600}>{r.inspectionNumber}</Typography></TableCell>
                <TableCell>{r.supplier?.name}</TableCell>
                <TableCell>{r.item?.coilNumber}</TableCell>
                <TableCell>{[r.grade?.code, r.item?.form ? words(r.item.form) : '', fmtSize(r.item)].filter(Boolean).join(' ')}</TableCell>
                <TableCell>{r.heat?.heatNumber}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{fmtQty(r.lotQty, r.unit)}</TableCell>
                <TableCell>{r.sampleSize} of {r.lotPieces}</TableCell>
                <TableCell>{!r.mtrChecked ? '' : r.mtrMatches ? 'Agrees' : <StatusChip value="FAILED" label="Does not match" />}</TableCell>
                <TableCell><StatusChip value={r.status} label={LABELS[r.status]} /></TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.inspectedAt ? <>{fmtDate(r.inspectedAt)}<Typography variant="caption" color="text.secondary" display="block">{r.inspectedBy}</Typography></> : ''}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager total={list.data?.meta?.total} limit={LIMIT} offset={offset} onChange={setOffset} />
      </TableContainer>
      <PickReceiptDialog open={picking} plans={options.data?.samplingPlans} onClose={() => setPicking(false)} onStarted={(insp) => { setPicking(false); list.reload(); say(`${insp.inspectionNumber} started`); open(insp.id) }} />
      <InspectionDialog id={openId} plans={options.data?.samplingPlans} onClose={() => open(null)} onChanged={list.reload} say={say} />
      {toast}
    </Box>
  )
}
