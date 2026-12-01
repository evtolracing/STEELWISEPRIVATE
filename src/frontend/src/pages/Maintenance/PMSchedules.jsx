/**
 * Preventive maintenance schedules and templates. A schedule is a template applied to one machine,
 * due by the calendar or by its hour meter. "Make work order" creates the PM work order with the
 * template's checklist; when that order is completed the schedule moves on to its next due point.
 */
import { useEffect, useState } from 'react'
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton, MenuItem, Paper, Stack, Tab,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material'
import { Add, Edit, EventRepeat, History, Speed } from '@mui/icons-material'
import { maintenance } from '../../api/peopleAssets'
import { day, EmptyRow, ErrorLine, errorText, isoDay, Loading, PageHeader, Status, useLoad, useNotice, words } from '../../components/peopleAssets/kit'

const UNITS = ['DAYS', 'WEEKS', 'MONTHS', 'HOURS']
const every = (s) => `Every ${s.intervalValue} ${String(s.intervalUnit || 'DAYS').toLowerCase()}`

function ScheduleDialog({ open, schedule, onClose, onSaved }) {
  const [assets, setAssets] = useState([])
  const [templates, setTemplates] = useState([])
  const [form, setForm] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setError(null)
    setForm(schedule ? { intervalValue: schedule.intervalValue, intervalUnit: schedule.intervalUnit || 'DAYS', nextDueDate: isoDay(schedule.nextDueDate), nextDueHours: schedule.nextDueHours ?? '', status: schedule.status } : { asset: null, template: null, intervalValue: '', intervalUnit: '', nextDueDate: '' })
    if (!schedule) Promise.all([maintenance.assets(), maintenance.templates()]).then(([a, t]) => { setAssets(a); setTemplates(t) }).catch((e) => setError(errorText(e, 'Could not load machines and templates')))
  }, [open, schedule])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError(null)
    try {
      if (schedule) {
        const meter = schedule.meterBased
        await maintenance.updateSchedule(schedule.id, { intervalValue: Number(form.intervalValue), intervalUnit: form.intervalUnit, status: form.status, ...(meter ? { nextDueHours: form.nextDueHours === '' ? null : Number(form.nextDueHours) } : { nextDueDate: form.nextDueDate || null }) })
        onSaved('Schedule saved')
      } else {
        await maintenance.createSchedule({ assetId: form.asset?.id, pmTemplateId: form.template?.id, intervalValue: form.intervalValue ? Number(form.intervalValue) : undefined, intervalUnit: form.intervalUnit || undefined, nextDueDate: form.nextDueDate || undefined })
        onSaved('Schedule added')
      }
    } catch (e) { setError(errorText(e, 'The schedule did not save')) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{schedule ? `${schedule.pmTemplate?.name || 'Schedule'}: ${schedule.asset.name}` : 'New PM schedule'}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={2}>
          {!schedule && (
            <>
              <Grid item xs={12}><Autocomplete options={assets} value={form.asset || null} onChange={(_, v) => setForm((f) => ({ ...f, asset: v }))} getOptionLabel={(a) => `${a.assetNumber} · ${a.name}`} isOptionEqualToValue={(a, b) => a.id === b.id} renderInput={(p) => <TextField {...p} label="Machine" />} /></Grid>
              <Grid item xs={12}><Autocomplete options={templates} value={form.template || null} onChange={(_, v) => setForm((f) => ({ ...f, template: v, intervalValue: v?.intervalValue ?? '', intervalUnit: v?.intervalUnit || '' }))} getOptionLabel={(t) => `${t.name} (${every(t)})`} isOptionEqualToValue={(a, b) => a.id === b.id} renderInput={(p) => <TextField {...p} label="PM template" />} /></Grid>
            </>
          )}
          <Grid item xs={6}><TextField fullWidth type="number" label="Every" value={form.intervalValue ?? ''} onChange={set('intervalValue')} /></Grid>
          <Grid item xs={6}>
            <TextField select fullWidth label="Unit" value={form.intervalUnit || ''} onChange={set('intervalUnit')}>
              {UNITS.map((u) => <MenuItem key={u} value={u}>{u === 'HOURS' ? 'Machine hours' : words(u)}</MenuItem>)}
            </TextField>
          </Grid>
          {(!schedule || !schedule.meterBased) && <Grid item xs={6}><TextField fullWidth type="date" label="Next due" value={form.nextDueDate || ''} onChange={set('nextDueDate')} InputLabelProps={{ shrink: true }} helperText={schedule ? '' : 'Blank: one interval from today'} /></Grid>}
          {schedule?.meterBased && <Grid item xs={6}><TextField fullWidth type="number" label="Next due at meter hours" value={form.nextDueHours} onChange={set('nextDueHours')} /></Grid>}
          {schedule && (
            <Grid item xs={6}>
              <TextField select fullWidth label="Status" value={form.status || 'ACTIVE'} onChange={set('status')}>
                <MenuItem value="ACTIVE">Active</MenuItem><MenuItem value="SUSPENDED">Suspended</MenuItem><MenuItem value="CANCELLED">Cancelled (retire it)</MenuItem>
              </TextField>
            </Grid>
          )}
        </Grid>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={busy || (!schedule && (!form.asset || (!form.template && !form.intervalValue)))}>Save</Button></DialogActions>
    </Dialog>
  )
}

function TemplateDialog({ open, onClose, onSaved }) {
  const [form, setForm] = useState({})
  const [error, setError] = useState(null)
  useEffect(() => { if (open) { setError(null); setForm({ code: '', name: '', description: '', intervalValue: 30, intervalUnit: 'DAYS', estimatedHours: 1, lotoRequired: false, tasks: '' }) } }, [open])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const save = async () => {
    setError(null)
    try {
      await maintenance.createTemplate({ code: form.code, name: form.name, description: form.description, intervalType: form.intervalUnit === 'HOURS' ? 'METER_BASED' : 'TIME_BASED', intervalValue: Number(form.intervalValue), intervalUnit: form.intervalUnit, estimatedHours: Number(form.estimatedHours) || 0, lotoRequired: form.lotoRequired, taskList: form.tasks.split('\n').map((t) => t.trim()).filter(Boolean) })
      onSaved('Template added')
    } catch (e) { setError(errorText(e, 'The template did not save')) }
  }
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New PM template</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={2}>
          <Grid item xs={4}><TextField fullWidth label="Code" value={form.code || ''} onChange={set('code')} /></Grid>
          <Grid item xs={8}><TextField fullWidth label="Name" value={form.name || ''} onChange={set('name')} /></Grid>
          <Grid item xs={12}><TextField fullWidth label="Description" value={form.description || ''} onChange={set('description')} /></Grid>
          <Grid item xs={4}><TextField fullWidth type="number" label="Every" value={form.intervalValue ?? ''} onChange={set('intervalValue')} /></Grid>
          <Grid item xs={4}><TextField select fullWidth label="Unit" value={form.intervalUnit || 'DAYS'} onChange={set('intervalUnit')}>{UNITS.map((u) => <MenuItem key={u} value={u}>{u === 'HOURS' ? 'Machine hours' : words(u)}</MenuItem>)}</TextField></Grid>
          <Grid item xs={4}><TextField fullWidth type="number" label="Hours of work" value={form.estimatedHours ?? ''} onChange={set('estimatedHours')} /></Grid>
          <Grid item xs={12}><TextField fullWidth multiline minRows={4} label="Checklist (one step per line)" value={form.tasks || ''} onChange={set('tasks')} /></Grid>
          <Grid item xs={12}><FormControlLabel control={<Checkbox checked={Boolean(form.lotoRequired)} onChange={set('lotoRequired')} />} label="Lockout/tagout required" /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={!form.code || !form.name || !form.intervalValue}>Save</Button></DialogActions>
    </Dialog>
  )
}

function HistoryDialog({ schedule, onClose }) {
  const { data, error, loading } = useLoad(() => (schedule ? maintenance.scheduleHistory(schedule.id) : Promise.resolve([])), [schedule?.id])
  return (
    <Dialog open={Boolean(schedule)} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Work order history</DialogTitle>
      <DialogContent dividers>
        <Loading on={loading} /><ErrorLine error={error} />
        <Table size="small">
          <TableHead><TableRow><TableCell>Order</TableCell><TableCell>Status</TableCell><TableCell>Scheduled</TableCell><TableCell>Completed</TableCell><TableCell align="right">Hours</TableCell></TableRow></TableHead>
          <TableBody>
            {data && data.length === 0 && <EmptyRow cols={5}>No work orders yet.</EmptyRow>}
            {(data || []).map((o) => <TableRow key={o.id}><TableCell>{o.woNumber}</TableCell><TableCell><Status value={o.status} /></TableCell><TableCell>{day(o.scheduledStart)}</TableCell><TableCell>{day(o.completedAt)}</TableCell><TableCell align="right">{o.actualHours ?? '—'}</TableCell></TableRow>)}
          </TableBody>
        </Table>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  )
}

function MeterDialog({ schedule, onClose, onSaved }) {
  const [reading, setReading] = useState('')
  const [error, setError] = useState(null)
  useEffect(() => { setReading(schedule?.asset?.currentHours ?? ''); setError(null) }, [schedule])
  const save = async () => {
    setError(null)
    try { await maintenance.meterReading({ assetId: schedule.asset.id, meterType: 'HOURS', reading: Number(reading) }); onSaved('Meter reading saved') } catch (e) { setError(errorText(e, 'The reading did not save')) }
  }
  return (
    <Dialog open={Boolean(schedule)} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Hour meter: {schedule?.asset?.name}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <TextField fullWidth type="number" label="Hours on the meter now" value={reading} onChange={(e) => setReading(e.target.value)} helperText={`Last reading ${schedule?.asset?.currentHours ?? 'none'}`} />
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={reading === ''}>Save</Button></DialogActions>
    </Dialog>
  )
}

export default function PMSchedules() {
  const [tab, setTab] = useState('schedules')
  const [due, setDue] = useState('')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const schedules = useLoad(() => maintenance.schedules({ due: due || undefined, status: status || undefined, search: search || undefined }), [due, status, search])
  const templates = useLoad(() => maintenance.templates())
  const { notice, say } = useNotice()
  const [editing, setEditing] = useState(undefined)
  const [newTemplate, setNewTemplate] = useState(false)
  const [history, setHistory] = useState(null)
  const [meter, setMeter] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [busy, setBusy] = useState(false)
  const rows = schedules.data || []
  const counts = { overdue: rows.filter((r) => r.dueState === 'OVERDUE').length, soon: rows.filter((r) => ['DUE', 'DUE_SOON'].includes(r.dueState)).length }
  const saved = (m) => { setEditing(undefined); setNewTemplate(false); setMeter(null); say(m); schedules.reload(); templates.reload() }
  const generate = async (s) => {
    setActionError(null); setBusy(true)
    try {
      if (s) { const wo = await maintenance.generate(s.id); say(`Work order ${wo.woNumber} made`) } else { const r = await maintenance.generateDue(); say(r.made.length ? `${r.made.length} work orders made` : 'Every due schedule already has an open work order') }
      schedules.reload()
    } catch (e) { setActionError(errorText(e, 'The work order was not made')) } finally { setBusy(false) }
  }

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader title="Preventive Maintenance" subtitle="PM schedules by machine, and the templates they follow"
        actions={<>
          <Button variant="outlined" startIcon={<EventRepeat />} disabled={busy} onClick={() => generate(null)}>Make due work orders</Button>
          {tab === 'templates' ? <Button variant="contained" startIcon={<Add />} onClick={() => setNewTemplate(true)}>New template</Button> : <Button variant="contained" startIcon={<Add />} onClick={() => setEditing(null)}>New schedule</Button>}
        </>} />
      <ErrorLine error={actionError} />
      <Paper variant="outlined">
        <Tabs value={tab} onChange={(_, v) => setTab(v)}>
          <Tab value="schedules" label="Schedules" />
          <Tab value="templates" label={`Templates (${templates.data?.length ?? 0})`} />
        </Tabs>
        {tab === 'schedules' && (
          <>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ p: 2 }} alignItems={{ md: 'center' }}>
              <TextField size="small" label="Search machine or PM" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 240 }} />
              <TextField select size="small" label="Due" value={due} onChange={(e) => setDue(e.target.value)} sx={{ minWidth: 160 }}>
                <MenuItem value="">Any</MenuItem><MenuItem value="overdue">Overdue</MenuItem><MenuItem value="due">Due or overdue</MenuItem><MenuItem value="soon">Due this week</MenuItem>
              </TextField>
              <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
                <MenuItem value="">Active and suspended</MenuItem><MenuItem value="ACTIVE">Active</MenuItem><MenuItem value="SUSPENDED">Suspended</MenuItem><MenuItem value="CANCELLED">Cancelled</MenuItem>
              </TextField>
              {!due && <Stack direction="row" spacing={1}><Chip color="error" variant="outlined" label={`${counts.overdue} overdue`} /><Chip color="warning" variant="outlined" label={`${counts.soon} due this week`} /></Stack>}
            </Stack>
            <Box sx={{ px: 2 }}><Loading on={schedules.loading} /><ErrorLine error={schedules.error} /></Box>
            <TableContainer>
              <Table size="small">
                <TableHead><TableRow><TableCell>Machine</TableCell><TableCell>PM</TableCell><TableCell>Interval</TableCell><TableCell>Last done</TableCell><TableCell>Next due</TableCell><TableCell>State</TableCell><TableCell>Work order</TableCell><TableCell align="right" /></TableRow></TableHead>
                <TableBody>
                  {schedules.data && rows.length === 0 && <EmptyRow cols={8}>No schedules match.</EmptyRow>}
                  {rows.map((s) => (
                    <TableRow key={s.id} hover>
                      <TableCell><Typography fontWeight={600} variant="body2">{s.asset.name}</Typography><Typography variant="caption" color="text.secondary">{s.asset.assetNumber}{s.asset.site ? ` · ${s.asset.site.name}` : ''}</Typography></TableCell>
                      <TableCell>{s.pmTemplate?.name || 'Custom'}{s.pmTemplate?.lotoRequired && <Chip size="small" label="LOTO" color="warning" variant="outlined" sx={{ ml: 1 }} />}</TableCell>
                      <TableCell>{every(s)}</TableCell>
                      <TableCell>{day(s.lastCompletedDate) || '—'}{s.meterBased && s.lastCompletedHours != null ? <Typography variant="caption" display="block" color="text.secondary">at {Number(s.lastCompletedHours)} h</Typography> : null}</TableCell>
                      <TableCell>{s.meterBased ? `${Number(s.nextDueHours ?? 0)} h (now ${Number(s.asset.currentHours ?? 0)})` : day(s.nextDueDate)}</TableCell>
                      <TableCell><Status value={s.dueState} label={s.dueState === 'OVERDUE' ? (s.meterBased ? `Overdue ${Math.abs(s.hoursUntil)} h` : `Overdue ${Math.abs(s.daysUntil)} d`) : undefined} /></TableCell>
                      <TableCell>{s.openWorkOrder ? <Chip size="small" variant="outlined" label={`${s.openWorkOrder.woNumber} · ${words(s.openWorkOrder.status)}`} /> : '—'}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        {s.status === 'ACTIVE' && !s.openWorkOrder && <Button size="small" disabled={busy} onClick={() => generate(s)}>Make work order</Button>}
                        {s.meterBased && <Tooltip title="Record hour meter"><IconButton aria-label={`Meter ${s.asset.name}`} onClick={() => setMeter(s)}><Speed /></IconButton></Tooltip>}
                        <Tooltip title="History"><IconButton aria-label={`History ${s.asset.name}`} onClick={() => setHistory(s)}><History /></IconButton></Tooltip>
                        <Tooltip title="Edit"><span><IconButton aria-label={`Edit ${s.asset.name} ${s.pmTemplate?.name || ''}`} onClick={() => setEditing(s)} disabled={s.status === 'CANCELLED'}><Edit /></IconButton></span></Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </>
        )}
        {tab === 'templates' && (
          <TableContainer>
            <Box sx={{ px: 2 }}><Loading on={templates.loading} /><ErrorLine error={templates.error} /></Box>
            <Table size="small">
              <TableHead><TableRow><TableCell>Template</TableCell><TableCell>For</TableCell><TableCell>Interval</TableCell><TableCell align="right">Hours</TableCell><TableCell>Checklist</TableCell><TableCell align="right">Machines</TableCell></TableRow></TableHead>
              <TableBody>
                {templates.data && templates.data.length === 0 && <EmptyRow cols={6}>No templates yet.</EmptyRow>}
                {(templates.data || []).map((t) => (
                  <TableRow key={t.id} hover>
                    <TableCell><Typography fontWeight={600} variant="body2">{t.name}</Typography><Typography variant="caption" color="text.secondary">{t.code}{t.lotoRequired ? ' · LOTO' : ''}</Typography></TableCell>
                    <TableCell>{t.assetType?.name || 'Any'}</TableCell>
                    <TableCell>{every(t)}</TableCell>
                    <TableCell align="right">{t.estimatedHours != null ? Number(t.estimatedHours) : '—'}</TableCell>
                    <TableCell><Tooltip title={(t.taskList || []).map((x, i) => `${i + 1}. ${x.description}`).join('\n')}><span>{(t.taskList || []).length} steps</span></Tooltip></TableCell>
                    <TableCell align="right">{t._count?.pmSchedules ?? 0}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>
      <ScheduleDialog open={editing !== undefined} schedule={editing || null} onClose={() => setEditing(undefined)} onSaved={saved} />
      <TemplateDialog open={newTemplate} onClose={() => setNewTemplate(false)} onSaved={saved} />
      <HistoryDialog schedule={history} onClose={() => setHistory(null)} />
      <MeterDialog schedule={meter} onClose={() => setMeter(null)} onSaved={saved} />
      {notice}
    </Box>
  )
}
