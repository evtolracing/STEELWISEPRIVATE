/**
 * Executive > Simulation: a what-if model on the company's own records.
 * The baseline is today's open jobs, work center capacity, open orders, stock and the last 90 days of demand.
 * A scenario is a set of changes (demand, shifts, a machine down, price, lead time); the server works both out
 * with the same method and lists what it assumed. Scenarios are saved and shared with the rest of leadership.
 * (Before 2026-12-01 this screen showed fixed figures that did not come from the company's records.)
 */
import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid, IconButton, List, ListItem, ListItemButton,
  ListItemText, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material'
import { Add as AddIcon, Archive as ArchiveIcon, CompareArrows as CompareIcon, Delete as DeleteIcon, PlayArrow as RunIcon, Refresh as RefreshIcon, Save as SaveIcon } from '@mui/icons-material'
import client from '../../api/client'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const errorText = (e, fallback) => e?.response?.data?.error || fallback
const usd0 = (n) => `$${Math.round(Number(n) || 0).toLocaleString('en-US')}`
const when = (d) => (d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
const signed = (n, fmt) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(n))}`

const KPIS = [
  { key: 'throughputJobsPerWeek', label: 'Throughput', unit: 'jobs a week', fmt: (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 }), better: 'up' },
  { key: 'onTimePct', label: 'On time', unit: 'of promises kept', fmt: (n) => `${n}%`, better: 'up', none: 'No promise dates on file' },
  { key: 'backlogDays', label: 'Backlog at the end', unit: 'working days of work', fmt: (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 }), better: 'down', none: 'No capacity to work it off' },
  { key: 'utilizationPct', label: 'Utilization', unit: 'of working minutes used', fmt: (n) => `${n}%`, better: null, none: 'No work centers' },
  { key: 'revenue', label: 'Revenue', unit: 'over the horizon', fmt: usd0, better: 'up' },
  { key: 'marginPct', label: 'Margin', unit: 'of costed revenue', fmt: (n) => `${n}%`, better: 'up', none: 'No cost on file' },
  { key: 'marginDollars', label: 'Margin', unit: 'dollars, costed revenue', fmt: usd0, better: 'up', none: 'No cost on file' },
]

const LEVERS = {
  DEMAND: { label: 'Demand change', blank: { type: 'DEMAND', category: 'ALL', pct: 10 } },
  SHIFT: { label: 'Add or remove a shift', blank: { type: 'SHIFT', workCenterType: 'ALL', shifts: 1, costPerShiftDay: '' } },
  MACHINE_DOWN: { label: 'Machine down', blank: { type: 'MACHINE_DOWN', workCenterId: '', days: 3 } },
  PRICE: { label: 'Price change', blank: { type: 'PRICE', pct: 3 } },
  LEAD_TIME: { label: 'Lead time change', blank: { type: 'LEAD_TIME', days: 2 } },
}

/** A change as one sentence, for the saved list and the comparison. */
function describeChange(c, options) {
  if (c.type === 'DEMAND') return `Demand ${signed(Number(c.pct), (n) => `${n}%`)} for ${c.category === 'ALL' ? 'all categories' : c.category}`
  if (c.type === 'SHIFT') return `${Number(c.shifts) > 0 ? 'Add' : 'Remove'} ${Math.abs(Number(c.shifts))} shift${Math.abs(Number(c.shifts)) === 1 ? '' : 's'} on ${c.workCenterType === 'ALL' ? 'every work center' : `${c.workCenterType} work centers`}`
  if (c.type === 'MACHINE_DOWN') { const w = options?.workCenters?.find((x) => x.id === c.workCenterId); return `${w ? `${w.code} ${w.name}` : 'A machine'} down for ${c.days} working day${Number(c.days) === 1 ? '' : 's'}` }
  if (c.type === 'PRICE') return `Prices ${signed(Number(c.pct), (n) => `${n}%`)}`
  if (c.type === 'LEAD_TIME') return `Promise new orders ${Math.abs(Number(c.days))} working day${Math.abs(Number(c.days)) === 1 ? '' : 's'} ${Number(c.days) >= 0 ? 'later' : 'sooner'}`
  return c.type
}

/** Numbers typed into the levers, as the server wants them. */
const cleaned = (changes) => changes.map((c) => {
  const out = { ...c }
  for (const k of ['pct', 'shifts', 'days']) if (out[k] !== undefined) out[k] = Number(out[k])
  if (out.type === 'SHIFT') { if (out.costPerShiftDay === '' || out.costPerShiftDay === null || out.costPerShiftDay === undefined) delete out.costPerShiftDay; else out.costPerShiftDay = Number(out.costPerShiftDay) }
  return out
})

function Lever({ change, options, onChange, onRemove, index }) {
  const set = (k) => (e) => onChange({ ...change, [k]: e.target.value })
  const num = (k, label, props = {}) => <TextField size="small" type="number" label={label} value={change[k]} onChange={set(k)} sx={{ width: 150 }} inputProps={{ 'data-testid': `lever-${k}`, step: 'any' }} {...props} />
  return (
    <Paper variant="outlined" sx={{ p: 1.5 }} data-testid="lever-row" data-type={change.type}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <Typography variant="subtitle2" sx={{ minWidth: 170 }}>{index + 1}. {LEVERS[change.type].label}</Typography>
        {change.type === 'DEMAND' && (
          <>
            <SearchableTextField size="small" label="Category" value={change.category} onChange={set('category')} sx={{ minWidth: 220 }} SelectProps={{ SelectDisplayProps: { 'data-testid': 'lever-category' } }}>
              <MenuItem value="ALL">All categories</MenuItem>
              {options.categories.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
              {change.category !== 'ALL' && !options.categories.includes(change.category) && <MenuItem value={change.category}>{change.category} (no recent orders)</MenuItem>}
            </SearchableTextField>
            {num('pct', 'Change (%)', { helperText: '-100 to 500' })}
          </>
        )}
        {change.type === 'SHIFT' && (
          <>
            <SearchableTextField size="small" label="Work centers" value={change.workCenterType} onChange={set('workCenterType')} sx={{ minWidth: 200 }} SelectProps={{ SelectDisplayProps: { 'data-testid': 'lever-workCenterType' } }}>
              <MenuItem value="ALL">Every work center</MenuItem>
              {options.workCenterTypes.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
              {change.workCenterType !== 'ALL' && !options.workCenterTypes.includes(change.workCenterType) && <MenuItem value={change.workCenterType}>{change.workCenterType} (none here)</MenuItem>}
            </SearchableTextField>
            <TextField select size="small" label="Shifts" value={change.shifts} onChange={set('shifts')} sx={{ width: 170 }} SelectProps={{ SelectDisplayProps: { 'data-testid': 'lever-shifts' } }}>
              <MenuItem value={1}>Add one shift</MenuItem><MenuItem value={2}>Add two shifts</MenuItem><MenuItem value={-1}>Remove one shift</MenuItem><MenuItem value={-2}>Remove two shifts</MenuItem>
            </TextField>
            {num('costPerShiftDay', 'Cost a shift a day ($)', { sx: { width: 190 }, helperText: 'Per machine; optional' })}
          </>
        )}
        {change.type === 'MACHINE_DOWN' && (
          <>
            <SearchableTextField size="small" label="Machine" value={change.workCenterId} onChange={set('workCenterId')} sx={{ minWidth: 280 }} SelectProps={{ SelectDisplayProps: { 'data-testid': 'lever-workCenterId' } }}>
              {options.workCenters.map((w) => <MenuItem key={w.id} value={w.id}>{w.code} {w.name}</MenuItem>)}
              {change.workCenterId && !options.workCenters.some((w) => w.id === change.workCenterId) && <MenuItem value={change.workCenterId}>A machine no longer on file here</MenuItem>}
            </SearchableTextField>
            {num('days', 'Working days down', { helperText: '1 to 90' })}
          </>
        )}
        {change.type === 'PRICE' && num('pct', 'Change (%)', { helperText: 'On new orders' })}
        {change.type === 'LEAD_TIME' && num('days', 'Working days', { helperText: '+ later, − sooner' })}
        <Box sx={{ flexGrow: 1 }} />
        <Tooltip title="Remove this change"><IconButton size="small" aria-label={`Remove change ${index + 1}`} onClick={onRemove} data-testid="lever-remove"><DeleteIcon fontSize="small" /></IconButton></Tooltip>
      </Stack>
    </Paper>
  )
}

function Delta({ kpi, value }) {
  if (value === null || value === undefined) return <Typography variant="caption" color="text.secondary">Not known</Typography>
  if (value === 0) return <Chip size="small" variant="outlined" label="No change" />
  const good = kpi.better === null ? null : (kpi.better === 'up') === (value > 0)
  return <Chip size="small" color={good === null ? 'default' : good ? 'success' : 'error'} label={signed(value, kpi.fmt)} />
}

function Results({ result, title }) {
  const { baseline, projected, delta } = result
  return (
    <Stack spacing={2} data-testid="sim-results">
      <Typography variant="h6" fontWeight={700}>{title}</Typography>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" data-testid="sim-kpis">
          <TableHead><TableRow><TableCell>Over {result.horizonDays} days ({result.workingDays} working)</TableCell><TableCell align="right">As things stand</TableCell><TableCell align="right">With the changes</TableCell><TableCell align="right">Difference</TableCell></TableRow></TableHead>
          <TableBody>
            {KPIS.map((k) => (
              <TableRow key={k.key} data-testid={`sim-kpi-${k.key}`}>
                <TableCell><Typography variant="body2" fontWeight={600}>{k.label}</Typography><Typography variant="caption" color="text.secondary">{k.unit}</Typography></TableCell>
                <TableCell align="right" data-testid="sim-kpi-baseline">{baseline[k.key] === null ? <Typography variant="caption" color="text.secondary">{k.none}</Typography> : k.fmt(baseline[k.key])}</TableCell>
                <TableCell align="right" data-testid="sim-kpi-projected"><strong>{projected[k.key] === null ? <Typography variant="caption" color="text.secondary">{k.none}</Typography> : k.fmt(projected[k.key])}</strong></TableCell>
                <TableCell align="right" data-testid="sim-kpi-delta"><Delta kpi={k} value={delta[k.key]} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {projected.addedShiftCost !== 0 && <Typography variant="caption" color="text.secondary">Shift cost over the horizon: {signed(projected.addedShiftCost, usd0)}, taken off margin dollars.</Typography>}

      <Grid container spacing={2}>
        <Grid item xs={12} lg={7}>
          <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>Work centers by kind</Typography>
          <TableContainer component={Paper} variant="outlined">
            <Table size="small" data-testid="sim-pools">
              <TableHead><TableRow><TableCell>Kind</TableCell><TableCell align="right">Machines</TableCell><TableCell align="right">Minutes a day</TableCell><TableCell align="right">Queue now</TableCell><TableCell align="right">New work a day</TableCell><TableCell align="right">Backlog at end (days)</TableCell><TableCell align="right">Used</TableCell></TableRow></TableHead>
              <TableBody>
                {projected.pools.length === 0 && <TableRow><TableCell colSpan={7}><Typography variant="body2" color="text.secondary">No active work center is on file here.</Typography></TableCell></TableRow>}
                {projected.pools.map((p) => {
                  const b = baseline.pools.find((x) => x.type === p.type) || {}
                  const pair = (a, c, f = (n) => Number(n).toLocaleString('en-US')) => (a === c || a === undefined ? (c === null ? 'n/a' : f(c)) : `${a === null ? 'n/a' : f(a)} → ${c === null ? 'n/a' : f(c)}`)
                  return (
                    <TableRow key={p.type} data-testid="sim-pool-row">
                      <TableCell>{p.type === 'UNASSIGNED' ? 'No kind on file' : p.type}{p.noCapacity && <Chip size="small" color="error" label="No capacity" sx={{ ml: 1 }} />}</TableCell>
                      <TableCell align="right">{p.machines}</TableCell>
                      <TableCell align="right">{pair(b.minutesPerDay, p.minutesPerDay)}</TableCell>
                      <TableCell align="right">{Number(p.queueMinutesNow).toLocaleString('en-US')} min</TableCell>
                      <TableCell align="right">{pair(b.newMinutesPerDay, p.newMinutesPerDay)} min</TableCell>
                      <TableCell align="right">{pair(b.backlogDaysAtEnd, p.backlogDaysAtEnd)}</TableCell>
                      <TableCell align="right">{pair(b.utilizationPct, p.utilizationPct, (n) => `${n}%`)}</TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Grid>
        <Grid item xs={12} lg={5}>
          <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>Stock cover</Typography>
          <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 360 }}>
            <Table size="small" stickyHeader data-testid="sim-stock">
              <TableHead><TableRow><TableCell>Category</TableCell><TableCell align="right">Available</TableCell><TableCell align="right">Used a day</TableCell><TableCell align="right">Days of cover</TableCell></TableRow></TableHead>
              <TableBody>
                {projected.stock.length === 0 && <TableRow><TableCell colSpan={4}><Typography variant="body2" color="text.secondary">No stock on file here.</Typography></TableCell></TableRow>}
                {projected.stock.map((s, i) => {
                  const b = baseline.stock[i] || {}
                  return (
                    <TableRow key={`${s.category}|${s.unit}`}>
                      <TableCell>{s.category}</TableCell>
                      <TableCell align="right">{Number(s.available).toLocaleString('en-US')} {s.unit.toLowerCase()}</TableCell>
                      <TableCell align="right">{s.dailyUse === 0 ? 'None recently' : Number(s.dailyUse).toLocaleString('en-US')}</TableCell>
                      <TableCell align="right">
                        {s.daysOfCover === null ? 'n/a' : b.daysOfCover !== s.daysOfCover ? `${b.daysOfCover} → ${s.daysOfCover}` : s.daysOfCover}
                        {s.runsOutInHorizon && <Chip size="small" color="error" label="Runs out" sx={{ ml: 1 }} />}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Grid>
      </Grid>

      <Paper variant="outlined" sx={{ p: 2 }} data-testid="sim-assumptions">
        <Typography variant="subtitle1" fontWeight={700}>What these figures assume</Typography>
        <Box component="ul" sx={{ pl: 3, my: 1 }}>
          {result.assumptions.map((a) => <Typography component="li" variant="body2" key={a}>{a}</Typography>)}
        </Box>
        {result.notes.map((n) => <Alert key={n} severity="warning" sx={{ mt: 1 }}>{n}</Alert>)}
      </Paper>
    </Stack>
  )
}

function CompareDialog({ ids, onClose }) {
  const [state, setState] = useState({ data: null, error: null })
  useEffect(() => {
    client.post('/executive/simulation/compare', { scenarioIds: ids }).then((r) => setState({ data: r.data, error: null })).catch((e) => setState({ data: null, error: errorText(e, 'The scenarios could not be compared.') }))
  }, [ids])
  const rows = state.data?.scenarios || []
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth data-testid="sim-compare">
      <DialogTitle>Scenarios side by side</DialogTitle>
      <DialogContent>
        {state.error && <Alert severity="error">{state.error}</Alert>}
        {!state.data && !state.error && <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress aria-label="Working out the scenarios" /></Box>}
        {state.data && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Each scenario worked out on the records as they stand now ({when(state.data.asOf)}).</Typography>
            <TableContainer component={Paper} variant="outlined">
              <Table size="small" data-testid="sim-compare-table">
                <TableHead>
                  <TableRow>
                    <TableCell />
                    {rows.map((s) => <TableCell key={s.id} align="right"><strong>{s.name}</strong><Typography variant="caption" color="text.secondary" display="block">{s.location ? s.location.name : 'All locations'} · {s.horizonDays} days · {s.changes} change{s.changes === 1 ? '' : 's'}</Typography></TableCell>)}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {KPIS.map((k) => (
                    <TableRow key={k.key}>
                      <TableCell><Typography variant="body2" fontWeight={600}>{k.label}</Typography><Typography variant="caption" color="text.secondary">{k.unit}</Typography></TableCell>
                      {rows.map((s) => (
                        <TableCell key={s.id} align="right">
                          {s.error ? <Typography variant="caption" color="error">{s.error}</Typography> : s.projected[k.key] === null ? <Typography variant="caption" color="text.secondary">{k.none}</Typography> : (
                            <>{k.fmt(s.projected[k.key])}<Box sx={{ mt: 0.5 }}><Delta kpi={k} value={s.delta[k.key]} /></Box></>
                          )}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <Typography variant="caption" color="text.secondary">The chip under each figure is the difference from things as they stand, for that scenario's location and horizon.</Typography>
          </>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose} data-testid="sim-compare-close">Close</Button></DialogActions>
    </Dialog>
  )
}

const BLANK = { id: null, name: '', description: '', changes: [] }

export default function SimulationWorkspace() {
  const [locationId, setLocationId] = useState('')
  const [horizonDays, setHorizonDays] = useState(30)
  const [base, setBase] = useState({ data: null, loading: true, error: null })
  const [scenarios, setScenarios] = useState({ rows: [], error: null })
  const [draft, setDraft] = useState(BLANK)
  const [result, setResult] = useState(null)
  const [picked, setPicked] = useState([])
  const [comparing, setComparing] = useState(false)
  const [archive, setArchive] = useState(null)
  const [busy, setBusy] = useState(null)
  const [notice, setNotice] = useState(null)
  const [error, setError] = useState(null)

  const loadBase = useCallback(async () => {
    setBase((b) => ({ ...b, loading: true, error: null }))
    try {
      const res = await client.get('/executive/simulation/baseline', { params: { horizonDays, ...(locationId && { locationId }) } })
      setBase({ data: res.data, loading: false, error: null })
    } catch (e) { setBase({ data: null, loading: false, error: errorText(e, 'The baseline could not be loaded.') }) }
  }, [locationId, horizonDays])
  const loadScenarios = useCallback(async () => {
    try { const res = await client.get('/executive/simulation/scenarios'); setScenarios({ rows: Array.isArray(res.data) ? res.data : [], error: null }) } catch (e) { setScenarios({ rows: [], error: errorText(e, 'The saved scenarios could not be loaded.') }) }
  }, [])
  useEffect(() => { loadBase() }, [loadBase])
  useEffect(() => { loadScenarios() }, [loadScenarios])

  const options = base.data?.options || { horizons: [30, 60, 90], categories: [], workCenterTypes: [], workCenters: [], branches: [] }
  const facts = base.data?.facts
  const setChange = (i, c) => { setDraft((d) => ({ ...d, changes: d.changes.map((x, j) => (j === i ? c : x)) })); setResult(null) }
  const addChange = (type) => {
    const blank = { ...LEVERS[type].blank }
    if (type === 'MACHINE_DOWN') blank.workCenterId = options.workCenters[0]?.id || ''
    setDraft((d) => ({ ...d, changes: [...d.changes, blank] })); setResult(null)
  }
  const open = (s) => {
    setDraft({ id: s.id, name: s.name, description: s.description, changes: s.changes })
    setLocationId(s.locationId || ''); setHorizonDays(s.horizonDays || 30)
    setResult(s.results || null); setNotice(null); setError(null)
  }
  const fresh = () => { setDraft(BLANK); setResult(null); setNotice(null); setError(null) }

  const body = () => ({ name: draft.name, description: draft.description, changes: cleaned(draft.changes), locationId: locationId || null, horizonDays })
  const save = async (asNew = false) => {
    setBusy('save'); setError(null); setNotice(null)
    try {
      const res = draft.id && !asNew ? await client.put(`/executive/simulation/scenarios/${draft.id}`, body()) : await client.post('/executive/simulation/scenarios', body())
      setDraft((d) => ({ ...d, id: res.data.id }))
      if (!res.data.results) setResult(null)
      setNotice(`Scenario "${res.data.name}" saved.`)
      await loadScenarios()
      return res.data
    } catch (e) { setError(errorText(e, 'The scenario did not save.')); return null } finally { setBusy(null) }
  }
  const run = async () => {
    setBusy('run'); setError(null); setNotice(null)
    try {
      const res = await client.post('/executive/simulation/run', { changes: cleaned(draft.changes), locationId: locationId || null, horizonDays, ...(draft.id && { scenarioId: draft.id }) })
      setResult(res.data)
      if (draft.id) { setNotice('Worked out on today\'s records and saved with the scenario.'); await loadScenarios() }
    } catch (e) { setError(errorText(e, 'The simulation did not run.')) } finally { setBusy(null) }
  }
  const doArchive = async () => {
    const s = archive; setArchive(null); setError(null)
    try {
      await client.put(`/executive/simulation/scenarios/${s.id}`, { status: 'ARCHIVED' })
      if (draft.id === s.id) fresh()
      setPicked((p) => p.filter((id) => id !== s.id))
      setNotice(`Scenario "${s.name}" removed from the list.`)
      await loadScenarios()
    } catch (e) { setError(errorText(e, 'The scenario was not removed.')) }
  }

  return (
    <Box sx={{ p: 3 }} data-testid="simulation">
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Box>
          <Typography component="h1" variant="h5" fontWeight={700}>Simulation</Typography>
          <Typography variant="body2" color="text.secondary">What would happen if demand, shifts, a machine, prices or lead times changed, worked out from today's open jobs, capacity, orders and stock.</Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <SearchableTextField size="small" label="Location" value={locationId} onChange={(e) => { setLocationId(e.target.value); setResult(null) }} sx={{ minWidth: 220 }} SelectProps={{ displayEmpty: true, SelectDisplayProps: { 'data-testid': 'sim-branch' } }} InputLabelProps={{ shrink: true }}>
            <MenuItem value="">All locations</MenuItem>
            {options.branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.code} {b.name}</MenuItem>)}
          </SearchableTextField>
          <TextField select size="small" label="Horizon" value={horizonDays} onChange={(e) => { setHorizonDays(Number(e.target.value)); setResult(null) }} sx={{ width: 130 }} SelectProps={{ SelectDisplayProps: { 'data-testid': 'sim-horizon' } }}>
            {options.horizons.map((h) => <MenuItem key={h} value={h}>{h} days</MenuItem>)}
          </TextField>
          <Button variant="outlined" startIcon={<RefreshIcon />} onClick={() => { loadBase(); loadScenarios() }} disabled={base.loading}>Refresh</Button>
        </Stack>
      </Stack>

      {base.error && <Alert severity="error" sx={{ mb: 2 }} data-testid="sim-base-error">{base.error}</Alert>}
      {facts && (
        <Grid container spacing={2} sx={{ mb: 2 }} data-testid="sim-facts">
          {[
            ['Open jobs', facts.openJobs.toLocaleString('en-US'), `${facts.workCenters} active work centers`],
            ['Open orders', usd0(facts.openOrderValue), `${facts.openOrders} confirmed and not fully shipped`],
            [`Orders, last ${facts.demandDays} days`, usd0(facts.recentRevenue), `${facts.recentJobs} jobs created`],
            ['Promised lead time', facts.leadTimeDays ? `${facts.leadTimeDays} working days` : 'Not on file', facts.leadTimeDays ? 'Average of recent orders' : '5 working days is assumed'],
            ['Cost on file', facts.costCoveragePct === null ? 'None' : `${facts.costCoveragePct}% of revenue`, 'Margin covers this share'],
          ].map(([label, value, sub]) => (
            <Grid item xs={6} md={2.4} key={label}>
              <Paper variant="outlined" sx={{ p: 1.5, height: '100%' }}>
                <Typography variant="caption" color="text.secondary">{label}</Typography>
                <Typography variant="h6">{value}</Typography>
                <Typography variant="caption" color="text.secondary">{sub}</Typography>
              </Paper>
            </Grid>
          ))}
        </Grid>
      )}

      <Grid container spacing={2}>
        <Grid item xs={12} md={3.5}>
          <Paper variant="outlined" data-testid="sim-saved">
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 1.5 }}>
              <Typography variant="subtitle1" fontWeight={700}>Saved scenarios</Typography>
              <Button size="small" startIcon={<AddIcon />} onClick={fresh} data-testid="sim-new">New</Button>
            </Stack>
            <Divider />
            {scenarios.error && <Alert severity="error" sx={{ m: 1.5 }}>{scenarios.error}</Alert>}
            {!scenarios.error && scenarios.rows.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ p: 2 }} data-testid="sim-saved-none">No scenario is saved yet. Build one on the right and save it.</Typography>}
            <List dense disablePadding sx={{ maxHeight: 520, overflowY: 'auto' }}>
              {scenarios.rows.map((s) => (
                <ListItem key={s.id} disablePadding divider data-testid="sim-saved-row" data-name={s.name}
                  secondaryAction={<Tooltip title="Remove from the list"><IconButton edge="end" size="small" aria-label={`Remove scenario ${s.name}`} onClick={() => setArchive(s)} data-testid="sim-archive"><ArchiveIcon fontSize="small" /></IconButton></Tooltip>}>
                  <Checkbox size="small" checked={picked.includes(s.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, s.id] : p.filter((id) => id !== s.id)))} inputProps={{ 'aria-label': `Compare ${s.name}`, 'data-testid': 'sim-pick' }} sx={{ ml: 0.5 }} />
                  <ListItemButton selected={draft.id === s.id} onClick={() => open(s)} sx={{ pl: 0.5 }} data-testid="sim-open">
                    <ListItemText
                      primary={<Typography variant="body2" fontWeight={700}>{s.name}</Typography>}
                      secondary={<>
                        {s.location ? s.location.name : 'All locations'} · {s.horizonDays} days · {s.changes.length} change{s.changes.length === 1 ? '' : 's'}<br />
                        {s.results ? `Run ${when(s.results.ranAt)}` : 'Not run yet'}{s.createdBy ? ` · ${s.createdBy}` : ''}
                        {s.changes.slice(0, 4).map((c, i) => <Typography key={i} variant="caption" display="block" color="text.secondary">• {describeChange(c, options)}</Typography>)}
                      </>}
                      secondaryTypographyProps={{ component: 'div' }}
                    />
                  </ListItemButton>
                </ListItem>
              ))}
            </List>
            <Box sx={{ p: 1.5 }}>
              <Button fullWidth variant="outlined" startIcon={<CompareIcon />} disabled={picked.length < 2 || picked.length > 6} onClick={() => setComparing(true)} data-testid="sim-compare-open">
                Compare {picked.length >= 2 ? `${picked.length} scenarios` : '(tick two or more)'}
              </Button>
            </Box>
          </Paper>
        </Grid>

        <Grid item xs={12} md={8.5}>
          <Stack spacing={2}>
            <Paper variant="outlined" sx={{ p: 2 }} data-testid="sim-builder">
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
                <TextField size="small" label="Scenario name" value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} sx={{ minWidth: 280 }} inputProps={{ 'data-testid': 'sim-name' }} />
                <TextField size="small" label="What it is for" value={draft.description} onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))} fullWidth inputProps={{ 'data-testid': 'sim-description' }} />
              </Stack>
              <Stack spacing={1}>
                {draft.changes.length === 0 && <Alert severity="info" data-testid="sim-no-changes">No change yet. Add one below; running with none shows things as they stand.</Alert>}
                {draft.changes.map((c, i) => <Lever key={i} index={i} change={c} options={options} onChange={(x) => setChange(i, x)} onRemove={() => { setDraft((d) => ({ ...d, changes: d.changes.filter((_, j) => j !== i) })); setResult(null) }} />)}
              </Stack>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
                {Object.entries(LEVERS).map(([type, l]) => (
                  <Button key={type} size="small" variant="outlined" startIcon={<AddIcon />} onClick={() => addChange(type)} disabled={type === 'MACHINE_DOWN' && options.workCenters.length === 0} data-testid={`sim-add-${type}`}>{l.label}</Button>
                ))}
              </Stack>
              <Divider sx={{ my: 2 }} />
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <Button variant="contained" startIcon={busy === 'run' ? <CircularProgress size={16} color="inherit" /> : <RunIcon />} onClick={run} disabled={busy !== null || base.loading} data-testid="sim-run">Run</Button>
                <Button variant="outlined" startIcon={<SaveIcon />} onClick={() => save(false)} disabled={busy !== null || !draft.name.trim()} data-testid="sim-save">{draft.id ? 'Save changes' : 'Save scenario'}</Button>
                {draft.id && <Button onClick={() => save(true)} disabled={busy !== null || !draft.name.trim()} data-testid="sim-save-new">Save as a new scenario</Button>}
              </Stack>
            </Paper>
            {notice && <Alert severity="success" onClose={() => setNotice(null)} data-testid="sim-notice">{notice}</Alert>}
            {error && <Alert severity="error" onClose={() => setError(null)} data-testid="sim-error">{error}</Alert>}
            {result
              ? <Results result={result} title={draft.changes.length ? `Result${result.ranAt ? `, worked out ${when(result.ranAt)}` : ''}` : 'Things as they stand'} />
              : base.data && <Results result={base.data} title="Things as they stand (no changes run yet)" />}
            {!result && !base.data && base.loading && <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress aria-label="Reading today's records" /></Box>}
          </Stack>
        </Grid>
      </Grid>

      {comparing && <CompareDialog ids={picked} onClose={() => setComparing(false)} />}
      {archive && (
        <Dialog open onClose={() => setArchive(null)} data-testid="sim-archive-confirm">
          <DialogTitle>Remove "{archive.name}" from the list?</DialogTitle>
          <DialogContent><Typography variant="body2">It is archived, not erased: its record stays in the database.</Typography></DialogContent>
          <DialogActions>
            <Button onClick={() => setArchive(null)}>Keep</Button>
            <Button color="error" variant="contained" onClick={doArchive} data-testid="sim-archive-yes">Remove</Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  )
}
