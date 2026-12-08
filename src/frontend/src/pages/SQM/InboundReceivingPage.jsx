/**
 * Inbound receiving: the receipts from suppliers (the same receiving records the Receiving screen
 * writes) and where each one stands with incoming inspection.
 * Data: /api/supplier-quality/receipts. Starting an inspection creates it and opens it on IQC Inspections.
 */
import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box, Paper, Typography, Table, TableHead, TableRow, TableCell, TableBody, TableContainer, Button, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, MenuItem, Alert, Stack,
} from '@mui/material'
import { MoveToInbox as InboundIcon, Refresh as RefreshIcon, FactCheck as InspectIcon } from '@mui/icons-material'
import { SQ, call, query, fmtDate, fmtQty, fmtSize, StatusChip, useLoad, useDebounced, useToast, PageHeader, Tiles, EmptyRow, Pager, Field } from './qualityKit'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const LIMIT = 25
const STATES = [['AWAITING', 'Awaiting inspection'], ['PENDING', 'Inspection started'], ['IN_PROGRESS', 'Being inspected'], ['PASSED', 'Passed'], ['CONDITIONAL', 'Accepted with deviation'], ['FAILED', 'Failed']]
const STATE_LABEL = Object.fromEntries(STATES)

export function StartInspectionDialog({ receipt, plans, onClose, onStarted }) {
  const [samplingPlan, setSamplingPlan] = useState('FULL')
  const [lotPieces, setLotPieces] = useState('1')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (receipt) { setSamplingPlan('FULL'); setLotPieces('1'); setError('') } }, [receipt])
  const start = async () => {
    setBusy(true); setError('')
    try { onStarted(await call(`${SQ}/inspections`, 'POST', { receiptMovementId: receipt.id, samplingPlan, lotPieces: Number(lotPieces) })) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={Boolean(receipt)} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Inspect {receipt?.coilNumber}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {receipt && (
          <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            <Field label="Supplier">{receipt.supplierName}</Field>
            <Field label="Heat">{receipt.heatNumber}</Field>
            <Field label="Grade">{receipt.gradeCode}</Field>
            <Field label="Size">{fmtSize(receipt)}</Field>
            <Field label="Received">{fmtQty(receipt.qty, receipt.unit)} on {fmtDate(receipt.receivedAt)}</Field>
          </Stack>
        )}
        <Stack spacing={2}>
          <TextField select label="How much of the lot is checked" value={samplingPlan} onChange={(e) => setSamplingPlan(e.target.value)} fullWidth SelectProps={{ SelectDisplayProps: { 'data-field': 'sampling-plan' } }}>
            {Object.entries(plans || { FULL: 'Every piece' }).map(([k, label]) => <MenuItem key={k} value={k}>{label}</MenuItem>)}
          </TextField>
          <TextField label="Pieces in the lot" type="number" value={lotPieces} onChange={(e) => setLotPieces(e.target.value)} fullWidth inputProps={{ min: 1, step: 1, 'data-field': 'lot-pieces' }} helperText="One for a coil. For bundles, the number of bars, plates or sheets." />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={start} disabled={busy || !(Number(lotPieces) >= 1)} data-action="start-inspection">Start inspection</Button>
      </DialogActions>
    </Dialog>
  )
}

export default function InboundReceivingPage() {
  const navigate = useNavigate()
  const [days, setDays] = useState(30)
  const [state, setState] = useState('AWAITING')
  const [supplierId, setSupplierId] = useState('')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [starting, setStarting] = useState(null)
  const [toast, say] = useToast()
  const term = useDebounced(search)
  useEffect(() => { setOffset(0) }, [days, state, supplierId, term])
  const list = useLoad(`${SQ}/receipts${query({ days, state, supplierId, search: term, limit: LIMIT, offset })}`)
  const options = useLoad(`${SQ}/options`)
  const rows = list.data?.data || []
  const counts = list.data?.meta?.counts || {}
  const pick = (s) => () => setState(state === s ? '' : s)

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader icon={InboundIcon} title="Inbound Receiving" subtitle="Receipts from suppliers and where each stands with incoming inspection">
        <Button startIcon={<RefreshIcon />} onClick={list.reload}>Refresh</Button>
      </PageHeader>
      <Tiles items={[
        { label: 'Awaiting inspection', value: counts.AWAITING, color: counts.AWAITING ? 'warning.main' : undefined, onClick: pick('AWAITING'), active: state === 'AWAITING' },
        { label: 'Inspection started', value: counts.PENDING, onClick: pick('PENDING'), active: state === 'PENDING' },
        { label: 'Being inspected', value: counts.IN_PROGRESS, color: 'info.main', onClick: pick('IN_PROGRESS'), active: state === 'IN_PROGRESS' },
        { label: 'Passed', value: counts.PASSED, color: 'success.main', onClick: pick('PASSED'), active: state === 'PASSED' },
        { label: 'Accepted with deviation', value: counts.CONDITIONAL, onClick: pick('CONDITIONAL'), active: state === 'CONDITIONAL' },
        { label: 'Failed', value: counts.FAILED, color: counts.FAILED ? 'error.main' : undefined, onClick: pick('FAILED'), active: state === 'FAILED' },
        { label: `All receipts, last ${days} days`, value: counts.ALL, onClick: () => setState(''), active: state === '' },
      ]} />
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search tag, heat or purchase order" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} inputProps={{ 'data-field': 'search' }} />
          <TextField size="small" select label="Received in the last" value={days} onChange={(e) => setDays(e.target.value)} sx={{ minWidth: 170 }} SelectProps={{ SelectDisplayProps: { 'data-field': 'days-filter' } }}>
            {[7, 14, 30, 60, 90].map((d) => <MenuItem key={d} value={d}>{d} days</MenuItem>)}
          </TextField>
          <TextField size="small" select label="Inspection" value={state} onChange={(e) => setState(e.target.value)} sx={{ minWidth: 220 }} SelectProps={{ SelectDisplayProps: { 'data-field': 'state-filter' } }}>
            <MenuItem value="">Any</MenuItem>
            {STATES.map(([k, label]) => <MenuItem key={k} value={k}>{label}</MenuItem>)}
          </TextField>
          <SearchableTextField size="small" label="Supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} sx={{ minWidth: 240 }}>
            <MenuItem value="">Any</MenuItem>
            {(options.data?.suppliers || []).map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </SearchableTextField>
        </Stack>
      </Paper>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" data-table="receipts">
          <TableHead>
            <TableRow>
              <TableCell>Received</TableCell><TableCell>Stock item</TableCell><TableCell>Material</TableCell><TableCell>Heat</TableCell><TableCell align="right">Quantity</TableCell>
              <TableCell>Supplier</TableCell><TableCell>Purchase order</TableCell><TableCell>Location</TableCell><TableCell>Inspection</TableCell><TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 && (
              <EmptyRow colSpan={10} loading={list.loading} error={list.error}>
                {state === 'AWAITING' && !term && !supplierId ? `Nothing received in the last ${days} days is waiting for inspection.` : 'No receipt matches these filters.'}
              </EmptyRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id} hover data-row={r.coilNumber}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.receivedAt)}</TableCell>
                <TableCell><Typography variant="body2" fontWeight={600}>{r.coilNumber}</Typography>{r.itemStatus === 'HOLD' && <StatusChip value="HOLD" label="On hold" />}</TableCell>
                <TableCell>{[r.gradeCode, r.form ? r.form.charAt(0) + r.form.slice(1).toLowerCase() : '', fmtSize(r)].filter(Boolean).join(' ')}</TableCell>
                <TableCell>{r.heatNumber}{r.heatNumber && !r.hasMtr && <Typography variant="caption" color="text.secondary" display="block">No certificate on file</Typography>}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{fmtQty(r.qty, r.unit)}</TableCell>
                <TableCell>{r.supplierName}</TableCell>
                <TableCell>{r.orderNumber ? <>{r.orderNumber}{r.promisedDate && <Typography variant="caption" color={new Date(r.receivedAt).toISOString().slice(0, 10) > String(r.promisedDate).slice(0, 10) ? 'error' : 'text.secondary'} display="block">Promised {fmtDate(r.promisedDate)}</Typography>}</> : ''}</TableCell>
                <TableCell>{r.locationCode}</TableCell>
                <TableCell><StatusChip value={r.state} label={STATE_LABEL[r.state]} />{r.inspectionNumber && <Typography variant="caption" color="text.secondary" display="block">{r.inspectionNumber}</Typography>}</TableCell>
                <TableCell align="right">
                  {r.inspectionId
                    ? <Button size="small" onClick={() => navigate(`/sqm/inspections?open=${r.inspectionId}`)}>Open</Button>
                    : <Button size="small" variant="contained" startIcon={<InspectIcon />} onClick={() => setStarting(r)} data-action="inspect">Inspect</Button>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager total={list.data?.meta?.total} limit={LIMIT} offset={offset} onChange={setOffset} />
      </TableContainer>
      <StartInspectionDialog
        receipt={starting} plans={options.data?.samplingPlans} onClose={() => setStarting(null)}
        onStarted={(insp) => { setStarting(null); say(`${insp.inspectionNumber} started`); navigate(`/sqm/inspections?open=${insp.id}`) }}
      />
      {toast}
    </Box>
  )
}
