/**
 * Supplier scorecards, month by month. Each number is worked out by the server from the records:
 * rejected weight against received weight (PPM), receipts on or before the purchase order's promised
 * date, and SCAR answers received by their due date. The weighted score gives the grade.
 * Data: /api/supplier-quality/scorecards.
 */
import { useState, useEffect, useMemo } from 'react'
import {
  Box, Paper, Typography, Table, TableHead, TableRow, TableCell, TableBody, TableContainer, Button, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, MenuItem, Stack, IconButton, Tooltip, LinearProgress, Alert,
} from '@mui/material'
import { Leaderboard as ScorecardIcon, Refresh as RefreshIcon, Calculate as ComputeIcon, Close as CloseIcon, ArrowUpward as UpIcon, ArrowDownward as DownIcon } from '@mui/icons-material'
import { SQ, call, query, fmtNum, fmtDateTime, StatusChip, useLoad, useToast, PageHeader, Tiles, EmptyRow, Field } from './qualityKit'
import { activateOnKey } from '../../utils/activateOnKey'

const monthName = (ym) => (ym ? new Date(`${String(ym).slice(0, 7)}-15T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '')
const pct = (v) => (v == null ? 'No data' : `${fmtNum(v, v % 1 ? 1 : 0)}%`)
const GRADES = ['A', 'B', 'C', 'D', 'F']

function ScoreBar({ value }) {
  if (value == null) return <Typography variant="caption" color="text.secondary">No data</Typography>
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <Box sx={{ flex: 1, minWidth: 60 }}><LinearProgress variant="determinate" value={Math.max(0, Math.min(100, value))} color={value >= 90 ? 'success' : value >= 70 ? 'warning' : 'error'} sx={{ height: 6, borderRadius: 3 }} /></Box>
      <Typography variant="caption" sx={{ width: 34, textAlign: 'right' }}>{fmtNum(value, 0)}</Typography>
    </Stack>
  )
}

function HistoryDialog({ supplier, weights, onClose }) {
  const { data, loading, error } = useLoad(supplier ? `${SQ}/scorecards/supplier/${supplier.id}` : null, { skip: !supplier })
  const rows = data?.data || []
  return (
    <Dialog open={Boolean(supplier)} onClose={onClose} maxWidth="lg" fullWidth data-dialog="scorecard-history">
      <DialogTitle sx={{ pr: 6 }}>
        {supplier?.name}: scorecards by month
        <IconButton onClick={onClose} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error">{error}</Alert>}
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Month</TableCell><TableCell>Grade</TableCell><TableCell align="right">Score</TableCell><TableCell align="right">Received (lb)</TableCell><TableCell align="right">Rejected (lb)</TableCell><TableCell align="right">PPM</TableCell>
                <TableCell align="right">Lots rejected</TableCell><TableCell align="right">On time</TableCell><TableCell align="right">SCAR answers on time</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length === 0 && <EmptyRow colSpan={9} loading={loading}>No scorecard has been worked out for this supplier.</EmptyRow>}
              {rows.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>{monthName(c.periodStart)}</TableCell><TableCell><StatusChip value={c.grade} label={c.grade} /></TableCell><TableCell align="right">{fmtNum(c.weightedScore, 1)}</TableCell>
                  <TableCell align="right">{fmtNum(c.qtyReceivedLb)}</TableCell><TableCell align="right">{fmtNum(c.qtyRejectedLb)}</TableCell><TableCell align="right">{c.ppm == null ? 'No data' : fmtNum(c.ppm)}</TableCell>
                  <TableCell align="right">{c.lotsInspected ? `${c.lotsRejected} of ${c.lotsInspected}` : 'None inspected'}</TableCell>
                  <TableCell align="right">{c.deliveries ? `${c.onTimeDeliveries} of ${c.deliveries}` : 'No data'}</TableCell>
                  <TableCell align="right">{c.scarsDue ? `${c.scarsOnTime} of ${c.scarsDue}` : 'None due'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        {weights && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Score = quality {weights.quality}%, delivery {weights.delivery}%, SCAR responsiveness {weights.responsiveness}%. A part with no data in a month is left out and the rest is re-weighted.</Typography>}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  )
}

export default function SupplierScorecardsPage() {
  const [month, setMonth] = useState('')
  const [grade, setGrade] = useState('')
  const [search, setSearch] = useState('')
  const [history, setHistory] = useState(null)
  const [busy, setBusy] = useState(false)
  const [toast, say] = useToast()
  const list = useLoad(`${SQ}/scorecards${query({ month })}`)
  const meta = list.data?.meta
  useEffect(() => { if (!month && meta?.month) setMonth(meta.month) }, [meta, month])
  const all = list.data?.data || []
  const rows = useMemo(() => all.filter((r) => (!grade || r.grade === grade) && (!search.trim() || `${r.supplier?.name} ${r.supplier?.code}`.toLowerCase().includes(search.trim().toLowerCase()))), [all, grade, search])
  const byGrade = useMemo(() => Object.fromEntries(GRADES.map((g) => [g, all.filter((r) => r.grade === g).length])), [all])
  const average = all.length ? all.reduce((s, r) => s + r.weightedScore, 0) / all.length : null
  const compute = async () => {
    setBusy(true)
    try { const out = await call(`${SQ}/scorecards/compute`, 'POST', {}); say(`Scorecards worked out again: ${out.scorecards} for the last three months`); await list.reload() } catch (e) { say(e.message, 'error') } finally { setBusy(false) }
  }

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader icon={ScorecardIcon} title="Supplier Scorecards" subtitle="Monthly quality, delivery and responsiveness, worked out from inspections, receipts and SCARs">
        <Button startIcon={<RefreshIcon />} onClick={list.reload}>Refresh</Button>
        <Tooltip title="Work the last three months out again from the records"><span><Button variant="contained" startIcon={<ComputeIcon />} onClick={compute} disabled={busy} data-action="recalculate">Recalculate</Button></span></Tooltip>
      </PageHeader>
      <Tiles items={[
        { label: 'Suppliers scored', value: all.length },
        { label: 'Average score', value: average == null ? 'No data' : fmtNum(average, 1) },
        ...GRADES.map((g) => ({ label: `Grade ${g}`, value: byGrade[g], color: g <= 'B' ? 'success.main' : g === 'C' ? 'warning.main' : 'error.main', onClick: () => setGrade(grade === g ? '' : g), active: grade === g })),
      ]} />
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
          <TextField size="small" select label="Month" value={meta?.months?.includes(month) ? month : ''} onChange={(e) => setMonth(e.target.value)} sx={{ minWidth: 200 }} SelectProps={{ SelectDisplayProps: { 'data-field': 'month' } }}>
            {(meta?.months || []).map((m) => <MenuItem key={m} value={m}>{monthName(m)}</MenuItem>)}
          </TextField>
          <TextField size="small" label="Search supplier" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 260 }} inputProps={{ 'data-field': 'search' }} />
          <TextField size="small" select label="Grade" value={grade} onChange={(e) => setGrade(e.target.value)} sx={{ minWidth: 120 }}>
            <MenuItem value="">Any</MenuItem>
            {GRADES.map((g) => <MenuItem key={g} value={g}>{g}</MenuItem>)}
          </TextField>
          <Box sx={{ flex: 1 }} />
          {meta?.computedAt && <Field label="Worked out">{fmtDateTime(meta.computedAt)}</Field>}
        </Stack>
      </Paper>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" data-table="scorecards">
          <TableHead>
            <TableRow>
              <TableCell>#</TableCell><TableCell>Supplier</TableCell><TableCell>Grade</TableCell><TableCell align="right">Score</TableCell><TableCell align="right">Change</TableCell>
              <TableCell sx={{ minWidth: 130 }}>Quality</TableCell><TableCell align="right">PPM</TableCell><TableCell align="right">Lots rejected</TableCell>
              <TableCell sx={{ minWidth: 130 }}>Delivery</TableCell><TableCell align="right">On time</TableCell><TableCell sx={{ minWidth: 130 }}>SCAR response</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 && (
              <EmptyRow colSpan={11} loading={list.loading} error={list.error}>
                {all.length ? 'No supplier matches these filters.' : meta?.months?.length ? `No scorecard for ${monthName(month)}.` : 'No scorecards yet. Recalculate works them out from receipts, inspections and SCARs.'}
              </EmptyRow>
            )}
            {rows.map((r) => {
              const change = r.previous ? r.weightedScore - r.previous.weightedScore : null
              return (
                <TableRow tabIndex={0} onKeyDown={activateOnKey} key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setHistory(r.supplier)} data-row={r.supplier?.name}>
                  <TableCell>{all.indexOf(r) + 1}</TableCell>
                  <TableCell><Typography variant="body2" fontWeight={600}>{r.supplier?.name}</Typography>{r.approvalStatus && r.approvalStatus !== 'APPROVED' && <StatusChip value={r.approvalStatus} />}</TableCell>
                  <TableCell><StatusChip value={r.grade} label={r.grade} /></TableCell>
                  <TableCell align="right"><Typography variant="body2" fontWeight={600}>{fmtNum(r.weightedScore, 1)}</Typography></TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {change == null ? '' : Math.abs(change) < 0.05 ? 'Same' : (
                      <Stack direction="row" spacing={0.25} alignItems="center" justifyContent="flex-end" sx={{ color: change > 0 ? 'success.main' : 'error.main' }}>
                        {change > 0 ? <UpIcon sx={{ fontSize: 14 }} /> : <DownIcon sx={{ fontSize: 14 }} />}<span>{fmtNum(Math.abs(change), 1)}</span>
                      </Stack>
                    )}
                  </TableCell>
                  <TableCell><ScoreBar value={r.qualityScore} /></TableCell>
                  <TableCell align="right">{r.ppm == null ? '' : fmtNum(r.ppm)}</TableCell>
                  <TableCell align="right">{r.lotsInspected ? `${r.lotsRejected} of ${r.lotsInspected}` : ''}</TableCell>
                  <TableCell><ScoreBar value={r.deliveryScore} /></TableCell>
                  <TableCell align="right">{r.deliveries ? `${r.onTimeDeliveries} of ${r.deliveries} (${pct(r.onTimePct)})` : ''}</TableCell>
                  <TableCell>{r.scarsDue ? <ScoreBar value={r.responsivenessScore} /> : <Typography variant="caption" color="text.secondary">None due</Typography>}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </TableContainer>
      {meta?.weights && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          Score = quality {meta.weights.quality}%, delivery {meta.weights.delivery}%, SCAR responsiveness {meta.weights.responsiveness}%. Grades: A from 90, B from 80, C from 70, D from 60. A part with no data in the month is left out and the rest is re-weighted.
        </Typography>
      )}
      <HistoryDialog supplier={history} weights={meta?.weights} onClose={() => setHistory(null)} />
      {toast}
    </Box>
  )
}
