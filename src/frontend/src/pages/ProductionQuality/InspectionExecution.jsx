/**
 * Inspections: record an in-process inspection against a plan (the readings feed the SPC charts),
 * look back at what was recorded, keep the inspection plans, and enter mill and lab test results.
 * Everything is read from and saved to /api/production-quality.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, LinearProgress, MenuItem, Paper, Stack, Tab, Table, TableBody,
  TableCell, TableContainer, TableHead, TablePagination, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material'
import { Add as AddIcon, DeleteOutline as RemoveIcon } from '@mui/icons-material'
import { NewNcrDialog } from './NCRManagement'
import { LookupField, ResultChip, dateTime, day, errorText, fmt, labelOf, limitsText, newKey, pct, pq, useAddressParams, useOptions } from './shared'
import { activateOnKey } from '../../utils/activateOnKey'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const frequencyText = (c, options) => (c.frequency === 'EVERY_N' ? `Every ${c.frequencyN} pieces` : labelOf(options.frequencies, c.frequency))
const inLimits = (c, reading, target) => {
  if (reading === '' || reading === undefined || !Number.isFinite(Number(reading))) return null
  if (c.basis === 'DEVIATION' && (target === '' || target === undefined || !Number.isFinite(Number(target)))) return null
  const v = c.basis === 'DEVIATION' ? Number(reading) - Number(target) : Number(reading)
  return (c.lsl === null || v >= c.lsl - 1e-9) && (c.usl === null || v <= c.usl + 1e-9)
}

// ── Record an inspection ─────────────────────────────────────────────────────────────────────────
function RecordTab({ options, reloadOptions }) {
  const navigate = useNavigate()
  const [planId, setPlanId] = useState('')
  const [plan, setPlan] = useState(null)
  const [job, setJob] = useState(null)
  const [coil, setCoil] = useState(null)
  const [workCenterId, setWorkCenterId] = useState('')
  const [stage, setStage] = useState('IN_PROCESS')
  const [pieceNumber, setPieceNumber] = useState('')
  const [notes, setNotes] = useState('')
  const [readings, setReadings] = useState({}) // characteristicId -> { target, values: [] }
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(null)
  const [raising, setRaising] = useState(false)
  const key = useRef(newKey())

  useEffect(() => {
    if (!planId) { setPlan(null); return undefined }
    let live = true
    pq.get(`/plans/${planId}`).then((p) => {
      if (!live) return
      setPlan(p)
      setReadings(Object.fromEntries(p.characteristics.map((c) => [c.id, { target: '', values: Array(c.sampleSize).fill('') }])))
    }).catch((e) => { if (live) setError(errorText(e, 'Could not load the plan')) })
    return () => { live = false }
  }, [planId])

  // Picking a job fills in its machine and suggests the plan for that kind of work.
  const pickJob = (j) => {
    setJob(j)
    if (!j) return
    if (j.workCenterId) setWorkCenterId(j.workCenterId)
    if (!planId && j.operationType) { const match = options.plans.find((p) => p.operationType === String(j.operationType).toUpperCase()); if (match) setPlanId(match.id) }
  }
  const pickCenter = (id) => {
    setWorkCenterId(id)
    const type = options.workCenters.find((w) => w.id === id)?.type
    if (!planId && type) { const match = options.plans.find((p) => p.operationType === String(type).toUpperCase()); if (match) setPlanId(match.id) }
  }
  const setValue = (cid, i, v) => setReadings((r) => ({ ...r, [cid]: { ...r[cid], values: r[cid].values.map((x, k) => (k === i ? v : x)) } }))
  const setTarget = (cid, v) => setReadings((r) => ({ ...r, [cid]: { ...r[cid], target: v } }))
  const suggestTarget = (c) => {
    if (!job || c.basis !== 'DEVIATION') return null
    const n = c.name.toLowerCase()
    return n.includes('length') ? job.lengthIn : n.includes('width') ? job.widthIn : n.includes('thick') ? job.thicknessIn : null
  }

  const entered = plan ? plan.characteristics.map((c) => ({ c, r: readings[c.id] || { values: [] } })).map(({ c, r }) => ({ c, r, filled: r.values.filter((v) => v !== '').length })) : []
  const problems = entered.filter(({ c, filled }) => filled > 0 && filled < c.sampleSize).map(({ c }) => `${c.name}: enter all ${c.sampleSize} readings or none`)
    .concat(entered.filter(({ c, r, filled }) => filled > 0 && c.basis === 'DEVIATION' && r.target === '').map(({ c }) => `${c.name}: enter the target of this piece`))
  const anyReading = entered.some((e) => e.filled > 0)
  const failing = entered.some(({ c, r }) => r.values.some((v) => inLimits(c, v, r.target) === false))

  const reset = () => {
    setSaved(null); setNotes(''); setPieceNumber(''); key.current = newKey()
    if (plan) setReadings(Object.fromEntries(plan.characteristics.map((c) => [c.id, { target: readings[c.id]?.target || '', values: Array(c.sampleSize).fill('') }])))
  }
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const body = {
        planId, stage, jobId: job?.id, coilId: coil?.id, workCenterId: workCenterId || undefined, pieceNumber: pieceNumber || undefined, notes,
        readings: entered.filter((e) => e.filled > 0).map(({ c, r }) => ({ characteristicId: c.id, target: c.basis === 'DEVIATION' ? r.target : undefined, values: r.values })),
      }
      setSaved(await pq.post('/records', body, key.current))
    } catch (e) { setError(errorText(e, 'The inspection did not save')) } finally { setBusy(false) }
  }

  if (!options.canChange) return <Alert severity="info">Inspections are recorded by quality staff and the production manager. You can read what was recorded on the other tabs.</Alert>
  if (!options.plans.length) {
    return (
      <Paper variant="outlined" sx={{ p: 5, textAlign: 'center' }}>
        <Typography variant="h6">No active inspection plan</Typography>
        <Typography color="text.secondary" sx={{ mb: 2 }}>A plan says what to measure for a kind of work. Add one, then record inspections against it.</Typography>
        <Button variant="contained" onClick={() => navigate('/production-quality/inspections?tab=plans')}>Go to plans</Button>
      </Paper>
    )
  }

  return (
    <Box>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
      {saved && (
        <Alert severity={saved.result === 'PASS' ? 'success' : 'error'} sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={reset}>Record another</Button>}>
          <b>{saved.recordNumber}</b> saved: {saved.result === 'PASS' ? 'every reading is inside its limits.' : `${saved.failures.length} reading${saved.failures.length === 1 ? ' is' : 's are'} outside the limits (${[...new Set(saved.failures.map((f) => f.name))].join(', ')}).`}
          {saved.result === 'FAIL' && !saved.ncr && <Button size="small" variant="contained" color="error" sx={{ ml: 2 }} onClick={() => setRaising(true)}>Raise NCR</Button>}
          {saved.ncr && <> NCR {saved.ncr.ncrNumber} was raised for it.</>}
        </Alert>
      )}
      {saved?.spcViolations?.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="spc-check-result"
          action={<Button color="inherit" size="small" onClick={() => navigate(`/production-quality/spc?alerts=open&characteristicId=${saved.spcViolations[0].characteristicId}${saved.workCenter?.id ? `&workCenterId=${saved.workCenter.id}` : ''}`)}>Open the chart</Button>}>
          The machine&apos;s control chart flagged this inspection: {[...new Set(saved.spcViolations.map((v) => v.characteristic))].join(', ')} (rule {[...new Set(saved.spcViolations.map((v) => v.rule))].sort().join(', ')}). An alert went to quality.
        </Alert>
      )}
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={6} md={3}><LookupField type="job" label="Job" value={job} onChange={pickJob} disabled={Boolean(saved)} /></Grid>
          <Grid item xs={12} sm={6} md={3}>
            <SearchableTextField fullWidth size="small" label="Work center" value={workCenterId} onChange={(e) => pickCenter(e.target.value)} disabled={Boolean(saved)}>
              <MenuItem value="">None</MenuItem>
              {options.workCenters.map((w) => <MenuItem key={w.id} value={w.id}>{w.code} · {w.name}</MenuItem>)}
            </SearchableTextField>
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <SearchableTextField fullWidth size="small" required label="Inspection plan" value={planId} onChange={(e) => setPlanId(e.target.value)} disabled={Boolean(saved)}>
              {options.plans.map((p) => <MenuItem key={p.id} value={p.id}>{p.planNumber} · {p.name}</MenuItem>)}
            </SearchableTextField>
          </Grid>
          <Grid item xs={6} sm={3} md={2}>
            <TextField select fullWidth size="small" label="Stage" value={stage} onChange={(e) => setStage(e.target.value)} disabled={Boolean(saved)}>
              {options.stages.map((s) => <MenuItem key={s.value} value={s.value}>{s.label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3} md={1}><TextField fullWidth size="small" type="number" label="Piece" value={pieceNumber} onChange={(e) => setPieceNumber(e.target.value)} disabled={Boolean(saved)} inputProps={{ min: 1 }} /></Grid>
          <Grid item xs={12} sm={6} md={3}><LookupField type="coil" label="Stock item (tag), if known" value={coil} onChange={setCoil} disabled={Boolean(saved)} /></Grid>
          <Grid item xs={12} md={9}><TextField fullWidth size="small" label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} disabled={Boolean(saved)} /></Grid>
        </Grid>
      </Paper>

      {!plan && <Typography color="text.secondary" sx={{ p: 2 }}>Choose a job, a work center or a plan to see what to measure.</Typography>}
      {plan && (
        <Paper variant="outlined">
          <TableContainer>
            <Table size="small" aria-label="Readings to enter">
              <TableHead>
                <TableRow><TableCell>Characteristic</TableCell><TableCell>Limit</TableCell><TableCell>When</TableCell><TableCell>Target of this piece</TableCell><TableCell>Readings</TableCell><TableCell>Verdict</TableCell></TableRow>
              </TableHead>
              <TableBody>
                {plan.characteristics.map((c) => {
                  const r = readings[c.id] || { target: '', values: [] }
                  const verdicts = r.values.map((v) => inLimits(c, v, r.target))
                  const hint = suggestTarget(c)
                  return (
                    <TableRow key={c.id}>
                      <TableCell><Typography variant="body2" fontWeight={600}>{c.name}</Typography>{c.gauge && <Typography variant="caption" color="text.secondary">{c.gauge}</Typography>}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{limitsText(c)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{frequencyText(c, options)}</TableCell>
                      <TableCell>
                        {c.basis === 'DEVIATION' ? (
                          <Stack direction="row" spacing={1} alignItems="center">
                            <TextField size="small" type="number" value={r.target} disabled={Boolean(saved)} onChange={(e) => setTarget(c.id, e.target.value)} sx={{ width: 110 }} inputProps={{ 'aria-label': `Target for ${c.name}`, step: 'any' }} />
                            {hint !== null && hint !== undefined && r.target === '' && !saved && <Button size="small" onClick={() => setTarget(c.id, String(hint))}>Job: {fmt(hint)}</Button>}
                          </Stack>
                        ) : <Typography variant="caption" color="text.secondary">Not needed</Typography>}
                      </TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                          {r.values.map((v, i) => (
                            <TextField
                              key={i} size="small" type="number" value={v} disabled={Boolean(saved)} error={verdicts[i] === false} color={verdicts[i] ? 'success' : undefined} focused={verdicts[i] ? true : undefined}
                              onChange={(e) => setValue(c.id, i, e.target.value)} sx={{ width: 104 }} inputProps={{ 'aria-label': `${c.name} reading ${i + 1}`, step: 'any' }}
                            />
                          ))}
                        </Stack>
                      </TableCell>
                      <TableCell>
                        {verdicts.some((x) => x === false) ? <Chip size="small" color="error" label="Out of limits" /> : verdicts.length && verdicts.every((x) => x === true) ? <Chip size="small" color="success" variant="outlined" label="In limits" /> : null}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </TableContainer>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ p: 2 }}>
            <Button variant="contained" color={failing ? 'error' : 'primary'} disabled={busy || Boolean(saved) || !anyReading || problems.length > 0} onClick={save}>
              {failing ? 'Save as failed' : 'Save inspection'}
            </Button>
            {problems.length > 0 && <Typography variant="body2" color="error">{problems[0]}</Typography>}
            {!problems.length && failing && <Typography variant="body2" color="error">A reading is outside its limits. The inspection will be saved as failed.</Typography>}
          </Stack>
        </Paper>
      )}
      {raising && saved && (
        <NewNcrDialog
          options={options}
          preset={{ source: saved.stage === 'FINAL' ? 'FINAL' : 'IN_PROCESS', inspectionRecordId: saved.id, recordNumber: saved.recordNumber, job: job || null, coil: coil || null, workCenterId: workCenterId || '' }}
          onClose={() => setRaising(false)}
          onSaved={(n) => { setRaising(false); setSaved({ ...saved, ncr: { ncrNumber: n.ncrNumber } }); reloadOptions() }}
        />
      )}
    </Box>
  )
}

// ── What was recorded ────────────────────────────────────────────────────────────────────────────
function RecordDialog({ id, onClose }) {
  const [row, setRow] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => { pq.get(`/records/${id}`).then(setRow).catch((e) => setError(errorText(e, 'Could not load the inspection'))) }, [id])
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle><Stack direction="row" spacing={1} alignItems="center"><span>{row ? row.recordNumber : 'Inspection'}</span>{row && <ResultChip result={row.result} />}</Stack></DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error">{error}</Alert>}
        {!row && !error && <LinearProgress />}
        {row && (
          <>
            <Typography variant="body2" sx={{ mb: 2 }}>
              {row.plan.planNumber} · {row.plan.name} (revision {row.planRevision}) · {dateTime(row.inspectedAt)}{row.inspector ? ` · ${row.inspector}` : ''}
              {row.job ? ` · job ${row.job.jobNumber}` : ''}{row.workCenter ? ` · ${row.workCenter.code} ${row.workCenter.name}` : ''}{row.coil ? ` · tag ${row.coil.coilNumber}` : ''}{row.heat ? ` · heat ${row.heat.heatNumber}` : ''}
              {row.pieceNumber ? ` · piece ${row.pieceNumber}` : ''}{row.ncr ? ` · ${row.ncr.ncrNumber}` : ''}
            </Typography>
            <Table size="small" aria-label="Readings of this inspection">
              <TableHead><TableRow><TableCell>Characteristic</TableCell><TableCell>Limit</TableCell><TableCell>Target</TableCell><TableCell>Readings</TableCell></TableRow></TableHead>
              <TableBody>
                {row.characteristics.map((g) => (
                  <TableRow key={g.characteristic.id}>
                    <TableCell>{g.characteristic.name}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{limitsText(g.characteristic)}</TableCell>
                    <TableCell>{g.target !== null ? fmt(g.target) : ''}</TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                        {g.readings.map((r) => <Chip key={r.sampleNo} size="small" label={`${fmt(r.reading)}${g.characteristic.basis === 'DEVIATION' ? ` (${r.value > 0 ? '+' : ''}${fmt(r.value)})` : ''}`} color={r.inSpec ? 'default' : 'error'} variant={r.inSpec ? 'outlined' : 'filled'} />)}
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {row.notes && <Typography variant="body2" sx={{ mt: 2 }}>Notes: {row.notes}</Typography>}
          </>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  )
}

function RecordsTab({ options, params, update }) {
  const [rows, setRows] = useState([])
  const [meta, setMeta] = useState({ total: 0 })
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState(params.get('q') || '')
  const pageSize = 25
  const filter = { result: params.get('result') || '', workCenterId: params.get('workCenterId') || '', planId: params.get('planId') || '', from: params.get('from') || '', to: params.get('to') || '', q: params.get('q') || '' }
  const filterKey = JSON.stringify(filter)
  const setFilter = (patch) => { update(patch); setPage(0) }

  useEffect(() => {
    let live = true
    setLoading(true)
    pq.get('/records', { ...Object.fromEntries(Object.entries(JSON.parse(filterKey)).filter(([, v]) => v)), limit: pageSize, offset: page * pageSize })
      .then((r) => { if (live) { setRows(r.data || []); setMeta(r.meta || { total: 0 }); setError(null) } })
      .catch((e) => { if (live) setError(errorText(e, 'Could not load inspections')) }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [filterKey, page])

  return (
    <Box>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <Box component="form" onSubmit={(e) => { e.preventDefault(); setFilter({ q: search.trim() }) }} sx={{ display: 'flex', gap: 1 }}>
          <TextField size="small" label="Search" placeholder="Inspection or job number" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ width: 220 }} />
          <Button type="submit" variant="outlined">Search</Button>
        </Box>
        <TextField select size="small" label="Result" value={filter.result} onChange={(e) => setFilter({ result: e.target.value })} sx={{ width: 140 }}>
          <MenuItem value="">Any result</MenuItem><MenuItem value="PASS">Passed</MenuItem><MenuItem value="FAIL">Failed</MenuItem>
        </TextField>
        <SearchableTextField size="small" label="Plan" value={filter.planId} onChange={(e) => setFilter({ planId: e.target.value })} sx={{ width: 240 }}>
          <MenuItem value="">Any plan</MenuItem>
          {options.plans.map((p) => <MenuItem key={p.id} value={p.id}>{p.planNumber} · {p.name}</MenuItem>)}
        </SearchableTextField>
        <SearchableTextField size="small" label="Work center" value={filter.workCenterId} onChange={(e) => setFilter({ workCenterId: e.target.value })} sx={{ width: 220 }}>
          <MenuItem value="">Any work center</MenuItem>
          {options.workCenters.map((w) => <MenuItem key={w.id} value={w.id}>{w.code} · {w.name}</MenuItem>)}
        </SearchableTextField>
        <TextField size="small" type="date" label="From" value={filter.from} onChange={(e) => setFilter({ from: e.target.value })} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label="To" value={filter.to} onChange={(e) => setFilter({ to: e.target.value })} InputLabelProps={{ shrink: true }} />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {meta.total ? `${meta.total.toLocaleString()} inspections: ${meta.passed.toLocaleString()} passed, ${meta.failed.toLocaleString()} failed. First pass yield ${pct(meta.firstPassYield)}.` : ''}
      </Typography>
      <Paper variant="outlined">
        {loading && <LinearProgress />}
        <TableContainer>
          <Table size="small" aria-label="Recorded inspections">
            <TableHead><TableRow><TableCell>Inspection</TableCell><TableCell>When</TableCell><TableCell>Plan</TableCell><TableCell>Stage</TableCell><TableCell>Job</TableCell><TableCell>Work center</TableCell><TableCell>Inspector</TableCell><TableCell align="right">Readings</TableCell><TableCell>Result</TableCell></TableRow></TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow tabIndex={0} onKeyDown={activateOnKey} key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => update({ record: r.id })}>
                  <TableCell sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{r.recordNumber}{r.demo && <Chip size="small" variant="outlined" color="warning" label="Data pack" title="Made-up readings from the production quality data pack" sx={{ ml: 1 }} />}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{dateTime(r.inspectedAt)}</TableCell>
                  <TableCell>{r.plan.name}</TableCell>
                  <TableCell>{labelOf(options.stages, r.stage)}</TableCell>
                  <TableCell>{r.job?.jobNumber || ''}</TableCell>
                  <TableCell>{r.workCenter?.code || ''}</TableCell>
                  <TableCell>{r.inspector || ''}</TableCell>
                  <TableCell align="right">{r.readingCount}{r.outOfSpec ? ` (${r.outOfSpec} out)` : ''}</TableCell>
                  <TableCell><ResultChip result={r.result} />{r.ncr && <Chip size="small" sx={{ ml: 0.5 }} label={r.ncr.ncrNumber} variant="outlined" />}</TableCell>
                </TableRow>
              ))}
              {!loading && rows.length === 0 && <TableRow><TableCell colSpan={9} align="center" sx={{ py: 5 }}><Typography color="text.secondary">{Object.values(filter).some(Boolean) ? 'No inspection matches these filters.' : 'No inspection has been recorded yet.'}</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination component="div" count={meta.total || 0} page={page} onPageChange={(_, p) => setPage(p)} rowsPerPage={pageSize} rowsPerPageOptions={[pageSize]} />
      </Paper>
      {params.get('record') && <RecordDialog id={params.get('record')} onClose={() => update({ record: '' })} />}
    </Box>
  )
}

// ── Plans ────────────────────────────────────────────────────────────────────────────────────────
const blank = () => ({ name: '', unit: 'in', basis: 'VALUE', lsl: '', usl: '', sampleSize: 1, frequency: 'FIRST_PIECE', frequencyN: '', gauge: '' })

function PlanDialog({ plan, options, onClose, onSaved }) {
  const [form, setForm] = useState({ name: plan?.name || '', operationType: plan?.operationType || '', description: plan?.description || '' })
  const [chars, setChars] = useState(plan ? plan.characteristics.map((c) => ({ ...c, lsl: c.lsl ?? '', usl: c.usl ?? '', frequencyN: c.frequencyN ?? '', gauge: c.gauge || '' })) : [blank()])
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const key = useRef(newKey())
  const setChar = (i, patch) => setChars((list) => list.map((c, k) => (k === i ? { ...c, ...patch } : c)))
  const types = useMemo(() => { const known = options.operationTypes.map((t) => t.value); return [...new Set([...known, ...options.plans.map((p) => p.operationType), form.operationType].filter(Boolean))] }, [options, form.operationType])

  const save = async () => {
    setBusy(true); setError(null)
    const body = { ...form, characteristics: chars.map((c) => ({ ...c, lsl: c.lsl === '' ? null : c.lsl, usl: c.usl === '' ? null : c.usl, sampleSize: Number(c.sampleSize), frequencyN: c.frequencyN === '' ? null : Number(c.frequencyN) })) }
    try { onSaved(plan ? await pq.put(`/plans/${plan.id}`, body) : await pq.post('/plans', body, key.current)) } catch (e) { setError(errorText(e, 'The plan did not save')) } finally { setBusy(false) }
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="lg" fullWidth>
      <DialogTitle>{plan ? `Edit ${plan.planNumber}` : 'New inspection plan'}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {plan?.recordCount > 0 && <Alert severity="info" sx={{ mb: 2 }}>{plan.recordCount} inspections are recorded against this plan. Their readings stay as they were measured; a changed limit applies to charts from now on.</Alert>}
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={12} md={5}><TextField fullWidth size="small" required label="Plan name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Grid>
          <Grid item xs={12} md={3}>
            <TextField select fullWidth size="small" required label="Kind of work" value={form.operationType} onChange={(e) => setForm({ ...form, operationType: e.target.value })}>
              {types.map((t) => <MenuItem key={t} value={t}>{labelOf(options.operationTypes, t)}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} md={4}><TextField fullWidth size="small" label="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Grid>
        </Grid>
        <Typography variant="subtitle2">Characteristics</Typography>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
          &quot;Reading&quot; judges the measured value itself (burr height at most 0.010). &quot;Difference from target&quot; judges how far the piece is from the size on its job (length within -0.030 to +0.030), so jobs of every size share one chart.
        </Typography>
        <TableContainer>
          <Table size="small" aria-label="Characteristics of the plan">
            <TableHead><TableRow><TableCell>Name</TableCell><TableCell>Unit</TableCell><TableCell>Judged on</TableCell><TableCell>Lower limit</TableCell><TableCell>Upper limit</TableCell><TableCell>Readings</TableCell><TableCell>When</TableCell><TableCell>Every</TableCell><TableCell>Gauge</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {chars.map((c, i) => (
                <TableRow key={c.id || `new-${i}`}>
                  <TableCell><TextField size="small" value={c.name} onChange={(e) => setChar(i, { name: e.target.value })} inputProps={{ 'aria-label': `Characteristic ${i + 1} name` }} sx={{ minWidth: 170 }} /></TableCell>
                  <TableCell><TextField size="small" value={c.unit} onChange={(e) => setChar(i, { unit: e.target.value })} inputProps={{ 'aria-label': `Characteristic ${i + 1} unit` }} sx={{ width: 70 }} /></TableCell>
                  <TableCell>
                    <TextField select size="small" value={c.basis} onChange={(e) => setChar(i, { basis: e.target.value })} SelectProps={{ inputProps: { 'aria-label': `Characteristic ${i + 1} judged on` } }} sx={{ width: 190 }}>
                      <MenuItem value="VALUE">Reading</MenuItem><MenuItem value="DEVIATION">Difference from target</MenuItem>
                    </TextField>
                  </TableCell>
                  <TableCell><TextField size="small" type="number" value={c.lsl} onChange={(e) => setChar(i, { lsl: e.target.value })} inputProps={{ 'aria-label': `Characteristic ${i + 1} lower limit`, step: 'any' }} sx={{ width: 100 }} /></TableCell>
                  <TableCell><TextField size="small" type="number" value={c.usl} onChange={(e) => setChar(i, { usl: e.target.value })} inputProps={{ 'aria-label': `Characteristic ${i + 1} upper limit`, step: 'any' }} sx={{ width: 100 }} /></TableCell>
                  <TableCell><TextField size="small" type="number" value={c.sampleSize} onChange={(e) => setChar(i, { sampleSize: e.target.value })} inputProps={{ 'aria-label': `Characteristic ${i + 1} readings per inspection`, min: 1, max: 10 }} sx={{ width: 72 }} /></TableCell>
                  <TableCell>
                    <TextField select size="small" value={c.frequency} onChange={(e) => setChar(i, { frequency: e.target.value })} SelectProps={{ inputProps: { 'aria-label': `Characteristic ${i + 1} frequency` } }} sx={{ width: 150 }}>
                      {options.frequencies.map((f) => <MenuItem key={f.value} value={f.value}>{f.label}</MenuItem>)}
                    </TextField>
                  </TableCell>
                  <TableCell><TextField size="small" type="number" disabled={c.frequency !== 'EVERY_N'} value={c.frequency === 'EVERY_N' ? c.frequencyN : ''} onChange={(e) => setChar(i, { frequencyN: e.target.value })} inputProps={{ 'aria-label': `Characteristic ${i + 1} every how many pieces`, min: 2 }} sx={{ width: 72 }} /></TableCell>
                  <TableCell><TextField size="small" value={c.gauge} onChange={(e) => setChar(i, { gauge: e.target.value })} inputProps={{ 'aria-label': `Characteristic ${i + 1} gauge` }} sx={{ minWidth: 140 }} /></TableCell>
                  <TableCell><Tooltip title="Remove"><span><IconButton size="small" aria-label={`Remove characteristic ${i + 1}`} disabled={chars.length === 1} onClick={() => setChars((list) => list.filter((_, k) => k !== i))}><RemoveIcon fontSize="small" /></IconButton></span></Tooltip></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <Button startIcon={<AddIcon />} sx={{ mt: 1 }} onClick={() => setChars((list) => [...list, blank()])}>Add a characteristic</Button>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disabled={busy || !form.name.trim() || !form.operationType} onClick={save}>{plan ? 'Save plan' : 'Create plan'}</Button>
      </DialogActions>
    </Dialog>
  )
}

function PlansTab({ options, reloadOptions }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [editing, setEditing] = useState(null) // a plan, or 'new'
  const [status, setStatus] = useState('')
  const load = useCallback(() => pq.get('/plans', status ? { status } : undefined).then((r) => { setRows(r.data || []); setError(null) }).catch((e) => setError(errorText(e, 'Could not load the plans'))), [status])
  useEffect(() => { load() }, [load])
  const act = async (fn, done) => { setError(null); setNotice(null); try { await fn(); setNotice(done); load(); reloadOptions() } catch (e) { setError(errorText(e, 'That did not save')) } }

  return (
    <Box>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
        <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ width: 160 }}>
          <MenuItem value="">Every status</MenuItem><MenuItem value="ACTIVE">Active</MenuItem><MenuItem value="DRAFT">Draft</MenuItem><MenuItem value="RETIRED">Retired</MenuItem>
        </TextField>
        <Box sx={{ flexGrow: 1 }} />
        {options.canChange && <Button variant="contained" onClick={() => setEditing('new')}>New plan</Button>}
      </Stack>
      {!rows && !error && <LinearProgress />}
      {rows && rows.length === 0 && <Paper variant="outlined" sx={{ p: 5, textAlign: 'center' }}><Typography color="text.secondary">{status ? 'No plan has this status.' : 'No inspection plan yet. A plan says what to measure for a kind of work.'}</Typography></Paper>}
      <Stack spacing={2}>
        {(rows || []).map((p) => (
          <Paper key={p.id} variant="outlined" sx={{ p: 2 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1} sx={{ mb: 1 }}>
              <Box>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="subtitle1" fontWeight={700}>{p.planNumber} · {p.name}</Typography>
                  <Chip size="small" label={labelOf(options.operationTypes, p.operationType)} variant="outlined" />
                  <Chip size="small" label={p.status === 'ACTIVE' ? 'Active' : p.status === 'DRAFT' ? 'Draft' : 'Retired'} color={p.status === 'ACTIVE' ? 'success' : 'default'} variant={p.status === 'ACTIVE' ? 'filled' : 'outlined'} />
                </Stack>
                <Typography variant="body2" color="text.secondary">{p.description}</Typography>
                <Typography variant="caption" color="text.secondary">Revision {p.revision} · {p.recordCount.toLocaleString()} inspections recorded · changed {day(p.updatedAt)}</Typography>
              </Box>
              {options.canChange && (
                <Stack direction="row" spacing={1} alignItems="flex-start">
                  <Button size="small" variant="outlined" onClick={() => setEditing(p)}>Edit</Button>
                  {p.status !== 'ACTIVE' && <Button size="small" onClick={() => act(() => pq.post(`/plans/${p.id}/status`, { status: 'ACTIVE' }), `${p.planNumber} is active.`)}>Make active</Button>}
                  {p.status === 'ACTIVE' && <Button size="small" color="warning" onClick={() => act(() => pq.post(`/plans/${p.id}/status`, { status: 'RETIRED' }), `${p.planNumber} is retired. Nothing new can be recorded against it.`)}>Retire</Button>}
                  {p.recordCount === 0 && <Button size="small" color="error" onClick={() => act(() => pq.del(`/plans/${p.id}`), `${p.planNumber} deleted.`)}>Delete</Button>}
                </Stack>
              )}
            </Stack>
            <TableContainer>
              <Table size="small" aria-label={`Characteristics of ${p.planNumber}`}>
                <TableHead><TableRow><TableCell>Characteristic</TableCell><TableCell>Limit</TableCell><TableCell>Readings per inspection</TableCell><TableCell>When</TableCell><TableCell>Gauge</TableCell></TableRow></TableHead>
                <TableBody>
                  {p.characteristics.map((c) => (
                    <TableRow key={c.id}><TableCell>{c.name}</TableCell><TableCell>{limitsText(c)}</TableCell><TableCell>{c.sampleSize}</TableCell><TableCell>{frequencyText(c, options)}</TableCell><TableCell>{c.gauge}</TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        ))}
      </Stack>
      {editing && <PlanDialog plan={editing === 'new' ? null : editing} options={options} onClose={() => setEditing(null)} onSaved={(p) => { setEditing(null); setNotice(`${p.planNumber} saved.`); load(); reloadOptions() }} />}
    </Box>
  )
}

// ── Mill and lab tests ───────────────────────────────────────────────────────────────────────────
const TEST_ROWS = {
  CHEMISTRY: [['C', '%'], ['Mn', '%'], ['P', '%'], ['S', '%'], ['Si', '%']],
  MECHANICAL: [['Yield strength', 'ksi'], ['Tensile strength', 'ksi'], ['Elongation', '%']],
  DIMENSIONAL: [['Thickness', 'in'], ['Width', 'in']],
  SURFACE: [['Roughness Ra', 'µin']],
  COATING: [['Coating weight', 'oz/ft²']],
  OTHER: [['', '']],
}
const testRows = (type) => TEST_ROWS[type].map(([name, unit]) => ({ name, unit, value: '', min: '', max: '' }))
const words = (s) => String(s || '').toLowerCase().replace(/^./, (c) => c.toUpperCase())

function TestDialog({ options, onClose, onSaved }) {
  const [heat, setHeat] = useState(null)
  const [coil, setCoil] = useState(null)
  const [form, setForm] = useState({ testType: 'MECHANICAL', testDate: new Date().toISOString().slice(0, 10), certNumber: '', labId: '', notes: '', verdict: '' })
  const [rows, setRows] = useState(testRows('MECHANICAL'))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const key = useRef(newKey())
  const setRow = (i, patch) => setRows((list) => list.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  const filled = rows.filter((r) => r.name.trim() && r.value !== '')
  const outside = filled.filter((r) => (r.min !== '' && Number(r.value) < Number(r.min)) || (r.max !== '' && Number(r.value) > Number(r.max)))

  const save = async () => {
    setBusy(true); setError(null)
    try {
      onSaved(await pq.post('/test-results', { heatId: heat?.id, coilId: coil?.id, testType: form.testType, testDate: form.testDate, certNumber: form.certNumber, labId: form.labId, notes: form.notes, passFail: form.verdict || undefined, results: filled }, key.current))
    } catch (e) { setError(errorText(e, 'The test did not save')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>Enter a test result</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={2} sx={{ mb: 1 }}>
          <Grid item xs={12} sm={6}><LookupField type="heat" label="Heat" value={heat} onChange={setHeat} /></Grid>
          <Grid item xs={12} sm={6}><LookupField type="coil" label="Stock item (tag), if the test is for one piece" value={coil} onChange={(c) => { setCoil(c); if (c?.heatId && !heat) setHeat({ id: c.heatId, label: (c.detail.match(/heat (\S+)/) || [])[1] || 'Heat of this item' }) }} /></Grid>
          <Grid item xs={6} sm={3}>
            <TextField select fullWidth size="small" label="Kind of test" value={form.testType} onChange={(e) => { setForm({ ...form, testType: e.target.value }); setRows(testRows(e.target.value)) }}>
              {options.testTypes.map((t) => <MenuItem key={t} value={t}>{words(t)}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="date" label="Test date" value={form.testDate} onChange={(e) => setForm({ ...form, testDate: e.target.value })} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" label="Certificate number" value={form.certNumber} onChange={(e) => setForm({ ...form, certNumber: e.target.value })} /></Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" label="Mill or lab" value={form.labId} onChange={(e) => setForm({ ...form, labId: e.target.value })} /></Grid>
        </Grid>
        <Table size="small" aria-label="Results of the test">
          <TableHead><TableRow><TableCell>What was measured</TableCell><TableCell>Result</TableCell><TableCell>Unit</TableCell><TableCell>Minimum</TableCell><TableCell>Maximum</TableCell><TableCell /></TableRow></TableHead>
          <TableBody>
            {rows.map((r, i) => {
              const bad = r.value !== '' && ((r.min !== '' && Number(r.value) < Number(r.min)) || (r.max !== '' && Number(r.value) > Number(r.max)))
              return (
                <TableRow key={i}>
                  <TableCell><TextField size="small" value={r.name} onChange={(e) => setRow(i, { name: e.target.value })} inputProps={{ 'aria-label': `Result ${i + 1} name` }} /></TableCell>
                  <TableCell><TextField size="small" type="number" error={bad} value={r.value} onChange={(e) => setRow(i, { value: e.target.value })} inputProps={{ 'aria-label': `Result ${i + 1} value`, step: 'any' }} sx={{ width: 110 }} /></TableCell>
                  <TableCell><TextField size="small" value={r.unit} onChange={(e) => setRow(i, { unit: e.target.value })} inputProps={{ 'aria-label': `Result ${i + 1} unit` }} sx={{ width: 90 }} /></TableCell>
                  <TableCell><TextField size="small" type="number" value={r.min} onChange={(e) => setRow(i, { min: e.target.value })} inputProps={{ 'aria-label': `Result ${i + 1} minimum`, step: 'any' }} sx={{ width: 100 }} /></TableCell>
                  <TableCell><TextField size="small" type="number" value={r.max} onChange={(e) => setRow(i, { max: e.target.value })} inputProps={{ 'aria-label': `Result ${i + 1} maximum`, step: 'any' }} sx={{ width: 100 }} /></TableCell>
                  <TableCell><IconButton size="small" aria-label={`Remove result ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows((list) => list.filter((_, k) => k !== i))}><RemoveIcon fontSize="small" /></IconButton></TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        <Button startIcon={<AddIcon />} sx={{ mt: 1 }} onClick={() => setRows((list) => [...list, { name: '', unit: '', value: '', min: '', max: '' }])}>Add a result</Button>
        <Grid container spacing={2} sx={{ mt: 0.5 }}>
          <Grid item xs={12} sm={4}>
            <TextField select fullWidth size="small" label="Verdict" value={form.verdict} onChange={(e) => setForm({ ...form, verdict: e.target.value })} helperText={outside.length ? `${outside.map((r) => r.name).join(', ')} outside the limits` : 'Follows the limits unless you say otherwise'}>
              <MenuItem value="">By the limits ({outside.length ? 'fail' : 'pass'})</MenuItem>
              {!outside.length && <MenuItem value="PASS">Pass</MenuItem>}
              <MenuItem value="CONDITIONAL">Conditional</MenuItem>
              <MenuItem value="FAIL">Fail</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={12} sm={8}><TextField fullWidth size="small" label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disabled={busy || !(heat || coil) || !filled.length} onClick={save}>Save test</Button>
      </DialogActions>
    </Dialog>
  )
}

function TestsTab({ options }) {
  const [rows, setRows] = useState([])
  const [meta, setMeta] = useState({ total: 0 })
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [loading, setLoading] = useState(true)
  const [adding, setAdding] = useState(false)
  const [filter, setFilter] = useState({ q: '', testType: '', passFail: '' })
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const pageSize = 25
  const load = useCallback(() => {
    setLoading(true)
    pq.get('/test-results', { ...Object.fromEntries(Object.entries(filter).filter(([, v]) => v)), limit: pageSize, offset: page * pageSize })
      .then((r) => { setRows(r.data || []); setMeta(r.meta || { total: 0 }); setError(null) }).catch((e) => setError(errorText(e, 'Could not load test results'))).finally(() => setLoading(false))
  }, [filter, page])
  useEffect(() => { load() }, [load])
  const change = (patch) => { setFilter((f) => ({ ...f, ...patch })); setPage(0) }

  return (
    <Box>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <Box component="form" onSubmit={(e) => { e.preventDefault(); change({ q: search.trim() }) }} sx={{ display: 'flex', gap: 1 }}>
          <TextField size="small" label="Search" placeholder="Heat, tag or certificate" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ width: 240 }} />
          <Button type="submit" variant="outlined">Search</Button>
        </Box>
        <TextField select size="small" label="Kind of test" value={filter.testType} onChange={(e) => change({ testType: e.target.value })} sx={{ width: 170 }}>
          <MenuItem value="">Any kind</MenuItem>
          {options.testTypes.map((t) => <MenuItem key={t} value={t}>{words(t)}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Verdict" value={filter.passFail} onChange={(e) => change({ passFail: e.target.value })} sx={{ width: 150 }}>
          <MenuItem value="">Any verdict</MenuItem><MenuItem value="PASS">Pass</MenuItem><MenuItem value="FAIL">Fail</MenuItem><MenuItem value="CONDITIONAL">Conditional</MenuItem>
        </TextField>
        <Box sx={{ flexGrow: 1 }} />
        {options.canChange && <Button variant="contained" onClick={() => setAdding(true)}>Enter a test result</Button>}
      </Stack>
      <Paper variant="outlined">
        {loading && <LinearProgress />}
        <TableContainer>
          <Table size="small" aria-label="Mill and lab test results">
            <TableHead><TableRow><TableCell>Test date</TableCell><TableCell>Heat</TableCell><TableCell>Stock item</TableCell><TableCell>Kind</TableCell><TableCell>Results</TableCell><TableCell>Certificate</TableCell><TableCell>Entered by</TableCell><TableCell>Verdict</TableCell></TableRow></TableHead>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={t.id} hover>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(t.testDate)}</TableCell>
                  <TableCell>{t.heat?.heatNumber}<Typography variant="caption" color="text.secondary" display="block">{t.heat?.grade}</Typography></TableCell>
                  <TableCell>{t.coil?.coilNumber || ''}</TableCell>
                  <TableCell>{words(t.testType)}</TableCell>
                  <TableCell>{t.results.map((r) => `${r.name} ${fmt(r.value)}${r.unit ? ` ${r.unit}` : ''}`).join(' · ')}</TableCell>
                  <TableCell>{t.certNumber || ''}</TableCell>
                  <TableCell>{t.testedBy || ''}</TableCell>
                  <TableCell><Chip size="small" label={words(t.passFail)} color={t.passFail === 'PASS' ? 'success' : t.passFail === 'FAIL' ? 'error' : 'warning'} variant={t.passFail === 'PASS' ? 'outlined' : 'filled'} /></TableCell>
                </TableRow>
              ))}
              {!loading && rows.length === 0 && <TableRow><TableCell colSpan={8} align="center" sx={{ py: 5 }}><Typography color="text.secondary">{Object.values(filter).some(Boolean) ? 'No test result matches these filters.' : 'No mill or lab test result has been entered yet.'}</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination component="div" count={meta.total || 0} page={page} onPageChange={(_, p) => setPage(p)} rowsPerPage={pageSize} rowsPerPageOptions={[pageSize]} />
      </Paper>
      {adding && <TestDialog options={options} onClose={() => setAdding(false)} onSaved={(t) => { setAdding(false); setNotice(`${words(t.testType)} test for heat ${t.heat?.heatNumber} saved: ${words(t.passFail)}.`); load() }} />}
    </Box>
  )
}

export default function InspectionExecution() {
  const { options, optionsError, reloadOptions } = useOptions()
  const [params, update] = useAddressParams()
  const tab = ['record', 'records', 'plans', 'tests'].includes(params.get('tab')) ? params.get('tab') : 'record'

  return (
    <Box sx={{ p: 3 }}>
      <Typography component="h1" variant="h5" fontWeight={700} sx={{ mb: 1 }}>Inspections</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        In-process measurements against an inspection plan. Every reading goes to the SPC charts; a reading outside its limits fails the inspection.
      </Typography>
      {optionsError && <Alert severity="error" sx={{ mb: 2 }}>{optionsError}</Alert>}
      <Tabs value={tab} onChange={(_, v) => update({ tab: v }, true)} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }} variant="scrollable" scrollButtons="auto">
        <Tab value="record" label="Record an inspection" />
        <Tab value="records" label="Recorded inspections" />
        <Tab value="plans" label="Inspection plans" />
        <Tab value="tests" label="Mill and lab tests" />
      </Tabs>
      {!options && !optionsError && <LinearProgress />}
      {options && tab === 'record' && <RecordTab options={options} reloadOptions={reloadOptions} />}
      {options && tab === 'records' && <RecordsTab options={options} params={params} update={update} />}
      {options && tab === 'plans' && <PlansTab options={options} reloadOptions={reloadOptions} />}
      {options && tab === 'tests' && <TestsTab options={options} />}
    </Box>
  )
}
