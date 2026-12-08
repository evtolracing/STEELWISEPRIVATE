/**
 * Safety overview: rates, open work and trends from the live safety records (/api/safety/dashboard).
 * TRIR and DART need the hours worked per branch and month; they can be entered here.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Alert, Box, Button, DialogActions, DialogContent, DialogTitle, Grid, List, ListItemButton, ListItemText, Paper, Stack,
  TextField, Typography,
} from '@mui/material'
import {
  safetyApi, useLookups, errorText, label, day, dateTime, SafetyPage, Figure, Empty, StatusChip, BranchField, useRequestKey,
  FormDialog,
} from './safetyCommon'

function HoursDialog({ open, lookups, onClose, onSaved }) {
  const [f, setF] = useState({})
  const [rows, setRows] = useState([])
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [key, renewKey] = useRequestKey()
  const last = new Date(); last.setDate(1); last.setMonth(last.getMonth() - 1)
  useEffect(() => {
    if (!open) return
    setF({ locationId: lookups?.defaultBranchId || '', periodStart: last.toISOString().slice(0, 7), hoursWorked: '', headcount: '' }); setError(null); renewKey()
    safetyApi.get('/hours').then((r) => setRows(r.data || [])).catch(() => setRows([]))
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setBusy(true); setError(null)
    try {
      await safetyApi.post('/hours', { ...f, periodStart: `${f.periodStart}-01` }, key)
      onSaved(); onClose()
    } catch (e) { setError(errorText(e, 'The hours did not save')) } finally { setBusy(false) }
  }
  const shown = rows.filter((r) => !f.locationId || r.locationId === f.locationId).slice(0, 12)
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Hours worked</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Enter the hours worked by everyone at a location for a month (from payroll). Entering a month again replaces it.</Typography>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
          <BranchField lookups={lookups} value={f.locationId} onChange={(v) => setF({ ...f, locationId: v })} sx={{ minWidth: 170 }} />
          <TextField size="small" type="month" label="Month" InputLabelProps={{ shrink: true }} value={f.periodStart || ''} onChange={(e) => setF({ ...f, periodStart: e.target.value })} />
          <TextField size="small" type="number" label="Hours worked" value={f.hoursWorked} onChange={(e) => setF({ ...f, hoursWorked: e.target.value })} inputProps={{ min: 0 }} />
          <TextField size="small" type="number" label="Headcount" value={f.headcount} onChange={(e) => setF({ ...f, headcount: e.target.value })} inputProps={{ min: 0 }} sx={{ width: 110 }} />
        </Stack>
        <Typography variant="subtitle2">On file{f.locationId ? ' for this location' : ''}</Typography>
        {shown.length ? shown.map((r) => (
          <Typography key={r.id} variant="body2">{new Date(r.periodStart).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })} · {r.branch?.name} · {Number(r.hoursWorked).toLocaleString()} h{r.headcount ? ` · ${r.headcount} people` : ''}</Typography>
        )) : <Typography variant="body2" color="text.secondary">No hours on file yet.</Typography>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || !f.locationId || !f.periodStart || !(Number(f.hoursWorked) > 0)} onClick={save}>Save hours</Button>
      </DialogActions>
    </FormDialog>
  )
}

function Trend({ trend }) {
  const max = Math.max(1, ...trend.map((t) => t.safe + t.atRisk))
  return (
    <Box>
      <Stack direction="row" alignItems="flex-end" spacing={0.75} sx={{ height: 120 }} role="img" aria-label="Observations per week: safe and at-risk">
        {trend.map((t) => (
          <Box key={t.weekStart} sx={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: '100%' }} title={`Week of ${t.weekStart}: ${t.safe} safe, ${t.atRisk} at-risk`}>
            <Box sx={{ height: `${(t.atRisk / max) * 100}%`, bgcolor: 'warning.main', borderRadius: '2px 2px 0 0' }} />
            <Box sx={{ height: `${(t.safe / max) * 100}%`, bgcolor: 'success.main', mt: '1px' }} />
          </Box>
        ))}
      </Stack>
      <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.5 }}>
        <Typography variant="caption" color="text.secondary">{trend[0] && day(trend[0].weekStart)}</Typography>
        <Typography variant="caption" color="text.secondary"><Box component="span" sx={{ color: 'success.main' }}>■</Box> safe <Box component="span" sx={{ color: 'warning.main', ml: 1 }}>■</Box> at-risk or hazard</Typography>
        <Typography variant="caption" color="text.secondary">this week</Typography>
      </Stack>
    </Box>
  )
}

export default function SafetyDashboard() {
  const navigate = useNavigate()
  const { lookups } = useLookups()
  const [branch, setBranch] = useState('')
  const [d, setD] = useState(null)
  const [error, setError] = useState(null)
  const [hoursOpen, setHoursOpen] = useState(false)
  const load = useCallback(() => {
    safetyApi.get('/dashboard', branch ? { locationId: branch } : undefined).then((x) => { setD(x); setError(null) }).catch((e) => setError(errorText(e, 'Could not load the safety overview')))
  }, [branch])
  useEffect(load, [load])

  return (
    <SafetyPage
      title="Safety overview"
      subtitle="Rates, open work and trends from the incident, inspection, permit, observation and corrective action records."
      actions={<>
        <BranchField lookups={lookups} value={branch} onChange={setBranch} allowAll sx={{ minWidth: 180 }} />
        <Button variant="outlined" onClick={() => setHoursOpen(true)}>Hours worked</Button>
        <Button variant="contained" onClick={() => navigate('/safety/incidents?new=1')}>Report incident</Button>
      </>}
    >
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!d && !error && <Typography color="text.secondary">Loading…</Typography>}
      {d && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid item xs={6} md={2}><Figure label="Days since last recordable" value={d.daysSinceLastRecordable ?? 'None on file'} note={d.lastRecordable ? `${d.lastRecordable.incidentNumber}, ${day(d.lastRecordable.occurredAt)}` : undefined} color="success.main" /></Grid>
            <Grid item xs={6} md={2}><Figure label="TRIR (12 months)" value={d.rates.trir ?? 'n/a'} note={d.rates.trir == null ? 'Enter hours worked to see the rate' : `${d.rates.recordables12} recordable, ${Math.round(d.rates.hours).toLocaleString()} h`} onClick={d.rates.trir == null ? () => setHoursOpen(true) : undefined} /></Grid>
            <Grid item xs={6} md={2}><Figure label="DART (12 months)" value={d.rates.dart ?? 'n/a'} note={`${d.rates.dartCases12} days away or restricted`} /></Grid>
            <Grid item xs={6} md={2}><Figure label="Open incidents" value={d.incidents.open} note={`${d.incidents.last90} in 90 days, ${d.incidents.nearMisses90} near misses`} onClick={() => navigate('/safety/incidents?status=OPEN')} /></Grid>
            <Grid item xs={6} md={2}><Figure label="Open corrective actions" value={d.capas.open} note={`${d.capas.overdue} overdue · ${d.capas.pendingVerification} to verify`} color={d.capas.overdue ? 'error.main' : undefined} onClick={() => navigate('/safety/capa?status=OPEN')} /></Grid>
            <Grid item xs={6} md={2}><Figure label="Stop-work in force" value={d.stopWork.active} color={d.stopWork.active ? 'error.main' : undefined} onClick={() => navigate('/safety/stop-work')} /></Grid>
            <Grid item xs={6} md={3}><Figure label="Overdue inspections" value={d.inspections.overdue} note={`${d.inspections.dueThisWeek} due this week · ${d.inspections.passRate90 == null ? 'no' : `${d.inspections.passRate90}%`} pass rate (90 days)`} color={d.inspections.overdue ? 'error.main' : undefined} onClick={() => navigate('/safety/inspections?status=OVERDUE')} /></Grid>
            <Grid item xs={6} md={3}><Figure label="Permits approved or in force" value={d.permits.live} note={`${d.permits.active} work under way · ${d.permits.expiringSoon.length} end within 24 h`} onClick={() => navigate('/safety/permits?status=LIVE')} /></Grid>
            <Grid item xs={6} md={3}><Figure label="Observations (12 weeks)" value={d.observations.last12Weeks} note={`${d.observations.atRisk} at-risk or hazard`} onClick={() => navigate('/safety/observations')} /></Grid>
            <Grid item xs={6} md={3}><Figure label="Training overdue" value={d.training.overdue} note={`${d.training.open} open assignments`} color={d.training.overdue ? 'warning.main' : undefined} onClick={() => navigate('/safety/training')} /></Grid>
          </Grid>

          <Grid container spacing={2}>
            <Grid item xs={12} md={6}>
              <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
                <Typography variant="subtitle1" fontWeight={600}>Observations per week</Typography>
                <Trend trend={d.observations.trend} />
                {Object.keys(d.observations.atRiskByCategory).length > 0 && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                    At-risk by category: {Object.entries(d.observations.atRiskByCategory).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${label(c)} ${n}`).join(' · ')}
                  </Typography>
                )}
              </Paper>
            </Grid>
            <Grid item xs={12} md={6}>
              <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
                <Typography variant="subtitle1" fontWeight={600}>Recent incidents</Typography>
                {d.incidents.recent.length ? (
                  <List dense disablePadding>
                    {d.incidents.recent.map((i) => (
                      <ListItemButton key={i.id} onClick={() => navigate(`/safety/incidents/${i.id}`)}>
                        <ListItemText primary={`${i.incidentNumber} · ${i.title || label(i.type)}`} secondary={`${day(i.occurredAt)} · ${i.branchName || ''} · ${label(i.severity || i.type)}${i.oshaRecordable ? ' · OSHA recordable' : ''}`} />
                        <StatusChip value={i.status} />
                      </ListItemButton>
                    ))}
                  </List>
                ) : <Empty>No incidents in the last 90 days.</Empty>}
              </Paper>
            </Grid>
            <Grid item xs={12} md={4}>
              <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
                <Typography variant="subtitle1" fontWeight={600}>Overdue corrective actions</Typography>
                {d.capas.overdueList.length ? (
                  <List dense disablePadding>
                    {d.capas.overdueList.map((c) => (
                      <ListItemButton key={c.id} onClick={() => navigate(`/safety/capa?open=${c.id}`)}>
                        <ListItemText primary={`${c.capaNumber} · ${c.title}`} secondary={`Due ${day(c.dueDate)} · ${c.assignedToName || 'No owner'}`} />
                      </ListItemButton>
                    ))}
                  </List>
                ) : <Empty>Nothing overdue.</Empty>}
              </Paper>
            </Grid>
            <Grid item xs={12} md={4}>
              <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
                <Typography variant="subtitle1" fontWeight={600}>Overdue inspections</Typography>
                {d.inspections.overdueList.length ? (
                  <List dense disablePadding>
                    {d.inspections.overdueList.map((i) => (
                      <ListItemButton key={i.id} onClick={() => navigate(`/safety/inspections/${i.id}`)}>
                        <ListItemText primary={`${i.inspectionNumber} · ${i.templateName}`} secondary={`Was due ${day(i.scheduledDate)} · ${i.branchName || ''}${i.assetNumber ? ` · ${i.assetNumber}` : ''}`} />
                      </ListItemButton>
                    ))}
                  </List>
                ) : <Empty>No inspection is overdue.</Empty>}
              </Paper>
            </Grid>
            <Grid item xs={12} md={4}>
              <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
                <Typography variant="subtitle1" fontWeight={600}>Permits ending within 24 hours</Typography>
                {d.permits.expiringSoon.length ? (
                  <List dense disablePadding>
                    {d.permits.expiringSoon.map((p) => (
                      <ListItemButton key={p.id} onClick={() => navigate(`/safety/permits/${p.id}`)}>
                        <ListItemText primary={`${p.permitNumber} · ${p.title}`} secondary={`${label(p.type)} · ends ${dateTime(p.validTo)} · ${p.branchName || ''}`} />
                      </ListItemButton>
                    ))}
                  </List>
                ) : <Empty>No permit ends in the next 24 hours.</Empty>}
                {d.stopWork.list.length > 0 && (
                  <>
                    <Typography variant="subtitle1" fontWeight={600} sx={{ mt: 2 }}>Stop-work in force</Typography>
                    <List dense disablePadding>
                      {d.stopWork.list.map((e) => (
                        <ListItemButton key={e.id} onClick={() => navigate(`/safety/stop-work/${e.id}`)}>
                          <ListItemText primary={`${e.eventNumber} · ${e.scopeDescription}`} secondary={`${label(e.severity)} · ${label(e.status)} · since ${day(e.initiatedAt)}`} />
                        </ListItemButton>
                      ))}
                    </List>
                  </>
                )}
              </Paper>
            </Grid>
          </Grid>
        </>
      )}
      <HoursDialog open={hoursOpen} lookups={lookups} onClose={() => setHoursOpen(false)} onSaved={load} />
    </SafetyPage>
  )
}
