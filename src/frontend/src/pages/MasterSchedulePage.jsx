/**
 * Master Schedule (owner, 2026-12-09): every machine of a location, the work on it in order, and when each step is
 * planned to start and finish, worked back from each job's ship date. The plan is redone by itself when the work
 * changes (Autopilot); a manager overrides a job's priority or pins it to the top here.
 * Server: src/backend/src/routes/masterScheduleRoutes.js; rules: src/backend/src/lib/masterSchedule.js.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box, Typography, Stack, Paper, Button, Chip, Alert, Tabs, Tab, Table, TableHead, TableBody, TableRow, TableCell,
  FormControl, InputLabel, MenuItem, Tooltip, CircularProgress, Snackbar, Dialog, DialogTitle, DialogContent,
  DialogActions, ToggleButton, ToggleButtonGroup, Link,
} from '@mui/material'
import {
  Refresh as RefreshIcon, PushPin as PinIcon, LocalFireDepartment as HotIcon, Settings as SettingsIcon,
  Warning as LateIcon, Schedule as ClockIcon,
} from '@mui/icons-material'
import { useAuth } from '../hooks/useAuth'
import { getLocations } from '../services/dispatchApi'
import { startingBranch } from '../components/production/productionView'
import { SearchableSelect } from '../components/common/SearchableSelect'
import JobOverrideDialog, { PRIORITY_WORDS } from '../components/production/JobOverrideDialog'
import {
  getMasterSchedule, replanNow, getAutopilot, saveAutopilot, getAutopilotActivity,
} from '../services/masterScheduleApi'

const STATUS = {
  LATE: { label: 'Will miss ship date', color: '#c62828', chip: 'error' },
  AT_RISK: { label: 'At risk', color: '#b45309', chip: 'warning' },
  ON_TIME: { label: 'On time', color: '#2e7d32', chip: 'success' },
  NO_DATE: { label: 'No ship date', color: '#757575', chip: 'default' },
  NOT_ON_MACHINES: { label: 'Not all on machines', color: '#757575', chip: 'default' },
  NOT_STARTED: { label: 'Not started yet', color: '#6d6d6d', chip: 'default' },
}
const statusOf = (s) => STATUS[s] || STATUS.NO_DATE
const fmt = (v) => (v ? new Date(v).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—')
const fmtDay = (v) => (v ? new Date(v).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—')
const mins = (m) => (m == null ? '—' : m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim() : `${m} min`)
const MODE_WORDS = { AUTO: 'Auto', MANUAL: 'Manual' }
const ACTIVITY_WORDS = {
  AUTOPILOT_REPLAN: 'Schedule redone',
  AUTOPILOT_SETTINGS_CHANGED: 'Autopilot switched',
  JOB_PRIORITY_SET: 'Priority set',
  JOB_PINNED: 'Pinned to the top',
  JOB_UNPINNED: 'Pin taken off',
  JOB_EXPEDITED: 'Expedited',
}

/** One line saying what an activity row did. */
export function activityText(a) {
  const d = a.details || {}
  switch (a.kind) {
    case 'AUTOPILOT_REPLAN': {
      const parts = []
      if (d.placed) parts.push(`${d.placed} step${d.placed === 1 ? '' : 's'} put on machines`)
      if (d.moved) parts.push(`${d.moved} step${d.moved === 1 ? '' : 's'} changed place`)
      if (d.newlyLate?.length) parts.push(`now late: ${d.newlyLate.join(', ')}`)
      return parts.join('; ') || 'No change'
    }
    case 'AUTOPILOT_SETTINGS_CHANGED':
      return `Place work ${MODE_WORDS[d.after?.placeWork] || '?'}, re-plan ${MODE_WORDS[d.after?.schedule] || '?'}, expedite at-risk jobs ${MODE_WORDS[d.after?.expedite] || MODE_WORDS.AUTO}`
    case 'JOB_PRIORITY_SET':
      return `${d.jobNumber}: priority ${d.from} to ${d.to}. ${d.reason || ''}`.trim()
    case 'JOB_PINNED':
      return `${d.jobNumber}${d.until ? ` until ${fmtDay(d.until)}` : ''}. ${d.reason || ''}`.trim()
    case 'JOB_UNPINNED':
      return `${d.jobNumber}`
    case 'JOB_EXPEDITED':
      return `${d.jobNumber}: now priority ${d.priority}${d.by === 'autopilot' ? ' (at risk of missing its end time)' : ''}`
    default:
      return ''
  }
}

function AutopilotDialog({ open, onClose, onSaved }) {
  const [state, setState] = useState(null)
  const [modes, setModes] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setError(null)
    getAutopilot().then((r) => { setState(r); setModes(r.modes) }).catch((e) => setError(e.message))
  }, [open])
  const save = async () => {
    setBusy(true)
    setError(null)
    try { await saveAutopilot(modes); onSaved?.('Autopilot saved.'); onClose() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const row = (key, title, auto, manual) => (
    <Box key={key}>
      <Typography variant="subtitle2">{title}</Typography>
      <ToggleButtonGroup exclusive size="small" value={modes[key]} onChange={(_e, v) => v && setModes((m) => ({ ...m, [key]: v }))} disabled={!state?.mayChange} aria-label={title}>
        <ToggleButton value="AUTO" data-testid={`autopilot-${key}-auto`}>Auto</ToggleButton>
        <ToggleButton value="MANUAL" data-testid={`autopilot-${key}-manual`}>Manual</ToggleButton>
      </ToggleButtonGroup>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>{modes[key] === 'AUTO' ? auto : manual}</Typography>
    </Box>
  )
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="autopilot-title">
      <DialogTitle id="autopilot-title">Autopilot</DialogTitle>
      <DialogContent>
        <Stack spacing={3} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {state && !state.mayChange && <Alert severity="info">The production manager or a manager switches the autopilot.</Alert>}
          {state && row('placeWork', 'Put waiting work on machines',
            'Steps waiting for a machine are put on the best machine and operator at once. Run Dispatch is not needed.',
            'Steps wait until someone presses Run Dispatch on the Shop Floor.')}
          {state && row('schedule', 'Keep the schedule up to date',
            'The schedule is redone whenever work changes and at least every half minute while anyone is looking, so every machine list stays in order.',
            'The schedule changes only when someone presses Re-plan now.')}
          {state && row('expedite', 'Expedite at-risk jobs',
            'Every job still in production that is overdue or due within 3 hours becomes hot, and every one due within 8 hours at least rush, without anyone accepting a suggestion. No priority is lowered.',
            'At-risk jobs are only suggested on the Ops Cockpit, and someone accepts the suggestion.')}
          <Typography variant="caption" color="text.secondary">
            Every change the autopilot makes is listed under Activity. A manager can override any job's priority or pin it to the top at any time.
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        {state?.mayChange && <Button variant="contained" onClick={save} disabled={busy} data-testid="autopilot-save">Save</Button>}
      </DialogActions>
    </Dialog>
  )
}

function Timeline({ data, days, onPick }) {
  const start = useMemo(() => new Date(data.now).getTime(), [data.now])
  const span = days * 86400000
  const pct = (t) => Math.max(0, Math.min(100, ((t - start) / span) * 100))
  const ticks = Array.from({ length: days + 1 }, (_v, i) => start + i * 86400000)
  const busy = data.machines.filter((m) => m.steps.length)
  if (!busy.length) return <Alert severity="info">No work is on any machine at this location.</Alert>
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Box sx={{ minWidth: 720 }}>
        <Stack direction="row" sx={{ pl: '190px', mb: 0.5 }}>
          <Box sx={{ position: 'relative', flex: 1, height: 18 }}>
            {ticks.map((t, i) => (
              <Typography key={t} variant="caption" color="text.secondary" sx={{ position: 'absolute', left: `${(i / days) * 100}%`, transform: i ? 'translateX(-50%)' : 'none' }}>
                {i === 0 ? 'Now' : fmtDay(t)}
              </Typography>
            ))}
          </Box>
        </Stack>
        {busy.map((m) => (
          <Stack key={m.id} direction="row" alignItems="center" sx={{ borderTop: 1, borderColor: 'divider', minHeight: 40 }}>
            <Box sx={{ width: 190, pr: 1 }}>
              <Typography variant="body2" fontWeight={600} noWrap title={m.name}>{m.name}</Typography>
              <Typography variant="caption" color="text.secondary">{m.steps.length} step{m.steps.length === 1 ? '' : 's'} · {mins(m.loadMinutes)}</Typography>
            </Box>
            <Box sx={{ position: 'relative', flex: 1, height: 30, bgcolor: 'action.hover', borderRadius: 1 }}>
              {m.steps.filter((s) => s.plannedStart && new Date(s.plannedStart).getTime() < start + span).map((s) => {
                const a = new Date(s.plannedStart).getTime()
                const b = Math.max(new Date(s.plannedEnd || s.plannedStart).getTime(), a)
                const left = pct(a)
                const width = Math.max(pct(b) - left, 0.6)
                const st = statusOf(s.scheduleStatus)
                return (
                  <Tooltip key={s.operationId} title={`${s.jobNumber} step ${s.sequence}: ${s.name}. ${fmt(s.plannedStart)} to ${fmt(s.plannedEnd)}. Ship ${fmtDay(s.dueDate)}. ${st.label}.`}>
                    <Box
                      component="button"
                      type="button"
                      onClick={() => onPick(s)}
                      aria-label={`${s.jobNumber} step ${s.sequence} on ${m.name}, ${st.label}`}
                      sx={{
                        position: 'absolute', left: `${left}%`, width: `${width}%`, top: 3, height: 24, p: 0, cursor: 'pointer',
                        bgcolor: st.color, color: '#fff', border: s.status === 'IN_PROCESS' ? '2px solid #0d47a1' : '1px solid rgba(255,255,255,0.6)',
                        borderRadius: 0.5, overflow: 'hidden', fontSize: 11, whiteSpace: 'nowrap', textAlign: 'left', px: 0.5,
                        '&:focus-visible': { outline: '2px solid #000' },
                      }}
                    >
                      {s.pin ? '📌 ' : ''}{s.jobNumber}
                    </Box>
                  </Tooltip>
                )
              })}
            </Box>
          </Stack>
        ))}
        <Stack direction="row" spacing={2} sx={{ mt: 1.5 }} flexWrap="wrap">
          {['ON_TIME', 'AT_RISK', 'LATE', 'NO_DATE'].map((k) => (
            <Stack key={k} direction="row" spacing={0.5} alignItems="center">
              <Box sx={{ width: 12, height: 12, bgcolor: STATUS[k].color, borderRadius: 0.5 }} />
              <Typography variant="caption">{STATUS[k].label}</Typography>
            </Stack>
          ))}
          <Typography variant="caption">Dark outline: being worked now. 📌 pinned by a manager.</Typography>
        </Stack>
      </Box>
    </Box>
  )
}

function MachineLists({ data, onPick }) {
  const busy = data.machines.filter((m) => m.steps.length)
  if (!busy.length) return <Alert severity="info">No work is on any machine at this location.</Alert>
  return (
    <Stack spacing={2}>
      {busy.map((m) => (
        <Paper key={m.id} variant="outlined" sx={{ p: 1.5 }}>
          <Typography variant="subtitle1" fontWeight={600}>{m.name}{m.isActive === false ? ' (offline)' : ''}</Typography>
          <Typography variant="caption" color="text.secondary">
            {m.minutesPerDay ? `${m.minutesPerDay} working minutes a day` : 'No working minutes a day on file'} · clears {fmt(m.clearsAt)}
          </Typography>
          <Table size="small" sx={{ mt: 1 }}>
            <TableHead>
              <TableRow>
                <TableCell>#</TableCell>
                <TableCell>Job</TableCell>
                <TableCell>Step</TableCell>
                <TableCell>Priority</TableCell>
                <TableCell>Start by</TableCell>
                <TableCell>Planned</TableCell>
                <TableCell>Ship date</TableCell>
                <TableCell>Estimate</TableCell>
                <TableCell>Plan</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {m.steps.map((s, i) => {
                const st = statusOf(s.scheduleStatus)
                return (
                  <TableRow key={s.operationId} hover sx={{ cursor: 'pointer' }} onClick={() => onPick(s)} data-testid={`ms-row-${s.jobNumber}`}>
                    <TableCell>{i + 1}</TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        {s.pin && <Tooltip title={`Pinned: ${s.pin.reason}`}><PinIcon fontSize="small" color="primary" aria-label="Pinned" /></Tooltip>}
                        <span>{s.jobNumber}</span>
                      </Stack>
                      <Typography variant="caption" color="text.secondary">{s.customerName || ''}</Typography>
                    </TableCell>
                    <TableCell>{s.sequence} of {s.steps}: {s.name}{s.status === 'IN_PROCESS' ? ' (running)' : ''}</TableCell>
                    <TableCell>{s.priority === 5 ? <Chip size="small" color="error" icon={<HotIcon />} label="5 Hot" /> : `${s.priority} ${PRIORITY_WORDS[s.priority]}`}</TableCell>
                    <TableCell>{fmt(s.startBy)}</TableCell>
                    <TableCell>{fmt(s.plannedStart)}</TableCell>
                    <TableCell>{fmtDay(s.dueDate)}</TableCell>
                    <TableCell>
                      <Tooltip title={s.estimateSource === 'TYPICAL' ? "The shop's typical minutes: no processing recipe covers this kind of machine" : s.estimateSource === 'PLANNER' ? "The planner's own minutes, typed in Plan Job" : 'From the processing recipe'}>
                        <span>{mins(s.estimatedMinutes)}{s.estimateSource === 'TYPICAL' ? '*' : ''}</span>
                      </Tooltip>
                    </TableCell>
                    <TableCell><Chip size="small" color={st.chip} label={st.label} /></TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Paper>
      ))}
      <Typography variant="caption" color="text.secondary">* estimated with the shop&apos;s typical minutes (no recipe for that kind of machine).</Typography>
    </Stack>
  )
}

export default function MasterSchedulePage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const homeRef = useRef({ topBarBranchId: user?.branchId || '', homeLocationId: user?.homeLocationId || null })
  const [locations, setLocations] = useState([])
  const [locationId, setLocationId] = useState('')
  const [data, setData] = useState(null)
  const [activity, setActivity] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [tab, setTab] = useState(0)
  const [days, setDays] = useState(3)
  const [picked, setPicked] = useState(null)
  const [autopilotOpen, setAutopilotOpen] = useState(false)
  const [snack, setSnack] = useState('')
  const [replanning, setReplanning] = useState(false)

  useEffect(() => {
    getLocations().then((locs) => {
      setLocations(locs || [])
      const start = startingBranch(locs || [], homeRef.current)
      if (start) setLocationId(start)
    }).catch((e) => setError(e.message))
  }, [])

  const load = useCallback(async (quiet = false) => {
    if (!locationId) return
    if (!quiet) setLoading(true)
    try {
      const [ms, act] = await Promise.all([getMasterSchedule(locationId), getAutopilotActivity(locationId, 50)])
      setData(ms)
      setActivity(act.activity || [])
      setError(null)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [locationId])

  useEffect(() => { load() }, [load])
  // The schedule changes as the floor works: look again every minute while the screen is open.
  useEffect(() => {
    if (!locationId) return undefined
    const t = setInterval(() => load(true), 60000)
    return () => clearInterval(t)
  }, [locationId, load])

  const replan = async () => {
    setReplanning(true)
    try { const r = await replanNow(locationId); setSnack(r.message); await load(true) } catch (e) { setError(e.message) } finally { setReplanning(false) }
  }

  return (
    <Box sx={{ p: { xs: 1, md: 3 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Master Schedule</Typography>
          <Typography variant="body2" color="text.secondary">
            Every machine&apos;s work in order, worked back from each job&apos;s ship date. Pinned jobs first, then priority, then the job that must start soonest.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
          <FormControl size="small" sx={{ minWidth: 220 }}>
            <InputLabel id="ms-location-label">Location</InputLabel>
            <SearchableSelect labelId="ms-location-label" label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              {locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
            </SearchableSelect>
          </FormControl>
          <Button startIcon={replanning ? <CircularProgress size={16} /> : <RefreshIcon />} variant="outlined" onClick={replan} disabled={!locationId || replanning} data-testid="ms-replan">
            Re-plan now
          </Button>
          <Button startIcon={<SettingsIcon />} onClick={() => setAutopilotOpen(true)} data-testid="ms-autopilot">Autopilot</Button>
        </Stack>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!locationId && !error && <Alert severity="info">Choose a location.</Alert>}
      {loading && !data && <CircularProgress />}

      {data && (
        <>
          <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ mb: 2 }} useFlexGap>
            <Chip label={`Put work on machines: ${MODE_WORDS[data.modes.placeWork]}`} color={data.modes.placeWork === 'AUTO' ? 'success' : 'default'} variant="outlined" />
            <Chip label={`Keep schedule up to date: ${MODE_WORDS[data.modes.schedule]}`} color={data.modes.schedule === 'AUTO' ? 'success' : 'default'} variant="outlined" />
            <Chip label={`Expedite at-risk jobs: ${MODE_WORDS[data.modes.expedite || 'AUTO']}`} color={(data.modes.expedite || 'AUTO') === 'AUTO' ? 'success' : 'default'} variant="outlined" />
            <Chip icon={<ClockIcon />} label={`Planned ${data.lastPlanned?.at ? fmt(data.lastPlanned.at) : 'not yet'}`} variant="outlined" />
          </Stack>
          <Stack direction="row" spacing={2} flexWrap="wrap" sx={{ mb: 2 }} useFlexGap>
            {[
              ['Open jobs', data.counts.jobs, null],
              ['Will miss ship date', data.counts.late, 'error.main'],
              ['At risk', data.counts.atRisk, 'warning.main'],
              ['No ship date', data.counts.noDate, null],
              ['Steps not on a machine', data.counts.waiting, null],
            ].map(([label, n, color]) => (
              <Paper key={label} variant="outlined" sx={{ px: 2, py: 1, minWidth: 140 }}>
                <Typography variant="h5" fontWeight={700} color={n && color ? color : 'text.primary'} data-testid={`ms-count-${label}`}>{n}</Typography>
                <Typography variant="caption" color="text.secondary">{label}</Typography>
              </Paper>
            ))}
          </Stack>
          {data.notes.map((n) => <Alert key={n} severity="info" sx={{ mb: 1 }}>{n}</Alert>)}

          <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ mb: 2 }}>
            <Tab label="Timeline" />
            <Tab label="Machine lists" />
            <Tab label={`Late and at risk (${data.counts.late + data.counts.atRisk})`} />
            <Tab label="Activity" />
          </Tabs>

          {tab === 0 && (
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
                <ToggleButtonGroup size="small" exclusive value={days} onChange={(_e, v) => v && setDays(v)} aria-label="Days shown">
                  <ToggleButton value={1}>1 day</ToggleButton>
                  <ToggleButton value={3}>3 days</ToggleButton>
                  <ToggleButton value={7}>7 days</ToggleButton>
                </ToggleButtonGroup>
              </Stack>
              <Timeline data={data} days={days} onPick={setPicked} />
            </Paper>
          )}
          {tab === 1 && <MachineLists data={data} onPick={setPicked} />}
          {tab === 2 && (
            <Paper variant="outlined">
              {[...data.late, ...data.atRisk].length ? (
                <Table size="small">
                  <TableHead><TableRow><TableCell>Job</TableCell><TableCell>Customer</TableCell><TableCell>Ship date</TableCell><TableCell>Planned finish</TableCell><TableCell>Priority</TableCell><TableCell>Plan</TableCell></TableRow></TableHead>
                  <TableBody>
                    {[...data.late, ...data.atRisk].map((j) => (
                      <TableRow key={j.jobId} hover>
                        <TableCell><Link component="button" onClick={() => navigate(`/jobs/${j.jobId}`)}>{j.jobNumber}</Link>{j.pinned ? ' 📌' : ''}</TableCell>
                        <TableCell>{j.customerName || '—'}</TableCell>
                        <TableCell>{fmtDay(j.dueDate)}</TableCell>
                        <TableCell>{fmt(j.plannedFinish)}</TableCell>
                        <TableCell>{j.priority}</TableCell>
                        <TableCell><Chip size="small" icon={<LateIcon />} color={statusOf(j.scheduleStatus).chip} label={statusOf(j.scheduleStatus).label} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : <Alert severity="success">Every dated job is planned to make its ship date.</Alert>}
            </Paper>
          )}
          {tab === 3 && (
            <Paper variant="outlined">
              {activity.length ? (
                <Table size="small">
                  <TableHead><TableRow><TableCell>When</TableCell><TableCell>What</TableCell><TableCell>Who</TableCell><TableCell>Detail</TableCell></TableRow></TableHead>
                  <TableBody>
                    {activity.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell>{fmt(a.at)}</TableCell>
                        <TableCell>{ACTIVITY_WORDS[a.kind] || a.kind}</TableCell>
                        <TableCell>{a.kind === 'AUTOPILOT_REPLAN' ? (a.details?.by === 'person' ? `${a.who} (Re-plan now)` : 'Autopilot') : a.who}</TableCell>
                        <TableCell>{activityText(a)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : <Alert severity="info">Nothing has been changed here yet.</Alert>}
            </Paper>
          )}
        </>
      )}

      <JobOverrideDialog job={picked} open={Boolean(picked)} onClose={() => setPicked(null)} onDone={(m) => { setSnack(m); load(true) }} />
      <AutopilotDialog open={autopilotOpen} onClose={() => setAutopilotOpen(false)} onSaved={(m) => { setSnack(m); load(true) }} />
      <Snackbar open={Boolean(snack)} autoHideDuration={5000} onClose={() => setSnack('')} message={snack} />
    </Box>
  )
}
