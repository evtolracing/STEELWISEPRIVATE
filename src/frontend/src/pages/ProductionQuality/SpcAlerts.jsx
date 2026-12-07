/**
 * SPC alerts and locked limits (2026-12-07): the alerts panel on the SPC page, and the dialogs to
 * acknowledge an alert, raise a maintenance work order from it, and lock or recalculate a chart's limits.
 * An NCR is raised with the NCR screen's own dialog (NewNcrDialog), told which alert it answers.
 * Everything comes from /api/production-quality/spc.
 */
import { useEffect, useRef, useState } from 'react'
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, LinearProgress, MenuItem, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material'
import { NewNcrDialog } from './NCRManagement'
import { SearchableTextField } from '../../components/common/SearchableSelect'
import { dateTime, day, errorText, fmt, newKey, pq } from './shared'

const STATUS = { OPEN: ['Waiting', 'error'], ACKNOWLEDGED: ['Acknowledged', 'warning'], ACTIONED: ['Answered', 'success'] }

/** The defect an NCR from this chart most likely names, from the characteristic's name. */
export function defectFor(name = '') {
  const n = name.toLowerCase()
  if (/length/.test(n)) return 'DIM_LENGTH'
  if (/width/.test(n)) return 'DIM_WIDTH'
  if (/thick|gauge/.test(n)) return 'DIM_THICKNESS'
  if (/square/.test(n)) return 'SQUARENESS'
  if (/flat|bow/.test(n)) return 'FLATNESS'
  if (/camber/.test(n)) return 'CAMBER'
  if (/burr/.test(n)) return 'BURR'
  return 'OTHER'
}

export const chartName = (a) => `${a.characteristic} on ${a.workCenter?.code || 'every machine'}`

/** The alerts panel: one row per machine's chart with what broke, and what can be done about it. */
export function AlertsPanel({ alerts, status, onStatus, onOpenChart, onChanged, canChange, options }) {
  const [acking, setAcking] = useState(null)
  const [ordering, setOrdering] = useState(null)
  const [raising, setRaising] = useState(null)
  const [notice, setNotice] = useState(null)
  const rows = alerts?.data || []
  const done = (text) => { setNotice(text); onChanged() }
  return (
    <Paper variant="outlined" sx={{ mb: 2 }} aria-label="SPC alerts" component="section">
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ p: 2, pb: 1 }}>
        <Box>
          <Typography variant="subtitle1" fontWeight={700}>Alerts {status === 'OPEN' ? `waiting (${rows.length})` : `(${rows.length})`}</Typography>
          <Typography variant="caption" color="text.secondary">
            A machine&apos;s chart that broke a rule. Each alert is also on the Integrations page, the shop-floor exception feed and the alert channel when one is set up.
          </Typography>
        </Box>
        <ToggleButtonGroup size="small" exclusive value={status} onChange={(_, v) => v && onStatus(v)} aria-label="Which alerts">
          <ToggleButton value="OPEN">Waiting</ToggleButton>
          <ToggleButton value="ALL">All</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      {notice && <Alert severity="success" sx={{ mx: 2, mb: 1 }} onClose={() => setNotice(null)}>{notice}</Alert>}
      {rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ px: 2, pb: 2 }}>{status === 'OPEN' ? 'No alert is waiting. Every machine chart is quiet or its alert has been dealt with.' : 'No alert has been raised yet.'}</Typography>
      ) : (
        <TableContainer sx={{ maxHeight: 340 }}>
          <Table size="small" stickyHeader aria-label="Alerts">
            <TableHead>
              <TableRow><TableCell>Chart</TableCell><TableCell>Rules</TableCell><TableCell>Latest</TableCell><TableCell>State</TableCell><TableCell align="right">What to do</TableCell></TableRow>
            </TableHead>
            <TableBody>
              {rows.map((a) => (
                <TableRow key={a.key} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>{chartName(a)}</Typography>
                    <Typography variant="caption" color="text.secondary">{a.count} flag{a.count === 1 ? '' : 's'} on {a.inspections} inspection{a.inspections === 1 ? '' : 's'}{a.limitsLocked ? ' · locked limits' : ''}</Typography>
                    {a.demo && <Chip size="small" color="warning" variant="outlined" label="Data pack" sx={{ ml: 1 }} title="Made-up readings from the production quality data pack: no alert was sent for these" />}
                  </TableCell>
                  <TableCell>{a.rules.join(', ')}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{dateTime(a.lastAt)}<Typography variant="caption" display="block" color="text.secondary">{a.inspection}{a.job ? ` · job ${a.job}` : ''}</Typography></TableCell>
                  <TableCell>
                    <Chip size="small" color={STATUS[a.status][1]} label={STATUS[a.status][0]} variant={a.status === 'ACTIONED' ? 'outlined' : 'filled'} />
                    {a.ncr && <Typography variant="caption" display="block">NCR {a.ncr.ncrNumber}</Typography>}
                    {a.maintenanceOrder && <Typography variant="caption" display="block">Work order {a.maintenanceOrder.woNumber}</Typography>}
                    {a.note && <Typography variant="caption" display="block" color="text.secondary" title={a.note}>{a.acknowledgedBy ? `${a.acknowledgedBy}: ` : ''}{a.note.length > 60 ? `${a.note.slice(0, 60)}…` : a.note}</Typography>}
                  </TableCell>
                  <TableCell align="right">
                    <Stack direction="row" spacing={0.5} justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                      <Button size="small" onClick={() => onOpenChart(a)}>Open chart</Button>
                      {canChange && a.status === 'OPEN' && <Button size="small" onClick={() => setAcking(a)}>Acknowledge</Button>}
                      {canChange && !a.ncr && a.status !== 'ACTIONED' && <Button size="small" color="error" onClick={() => setRaising(a)}>Raise NCR</Button>}
                      {canChange && !a.maintenanceOrder && a.status !== 'ACTIONED' && a.workCenterId && <Button size="small" onClick={() => setOrdering(a)}>Work order</Button>}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {acking && <AcknowledgeDialog alert={acking} onClose={() => setAcking(null)} onDone={(n) => { setAcking(null); done(`${chartName(acking)}: ${n} flag${n === 1 ? '' : 's'} acknowledged.`) }} />}
      {ordering && <WorkOrderDialog alert={ordering} onClose={() => setOrdering(null)} onDone={(o) => { setOrdering(null); done(`Work order ${o.woNumber} raised for ${o.asset.assetNumber}. It waits for maintenance to approve it.`) }} />}
      {raising && options && (
        <NewNcrDialog
          options={options}
          preset={{
            source: 'IN_PROCESS', spcViolationId: raising.latestViolationId, chartName: chartName(raising), workCenterId: raising.workCenterId || '',
            job: raising.jobId ? { id: raising.jobId, label: raising.job } : null, defectCode: defectFor(raising.characteristic),
            severity: raising.rules.includes(1) ? 'MAJOR' : 'MINOR',
            title: `${chartName(raising)} out of control`.slice(0, 200),
            description: `The SPC chart flagged ${raising.inspections} inspection${raising.inspections === 1 ? '' : 's'} between ${dateTime(raising.firstAt)} and ${dateTime(raising.lastAt)} (rule ${raising.rules.join(', ')}). Latest: ${raising.inspection || ''}.`,
          }}
          onClose={() => setRaising(null)}
          onSaved={(n) => { setRaising(null); done(`${n.ncrNumber} raised for ${chartName(raising)}.${n.held ? ' The stock item is on quality hold.' : ''}`) }}
        />
      )}
    </Paper>
  )
}

function AcknowledgeDialog({ alert, onClose, onDone }) {
  const [note, setNote] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true); setError(null)
    try { const r = await pq.post('/spc/alerts/acknowledge', { characteristicId: alert.characteristicId, workCenterId: alert.workCenterId, note }); onDone(r.acknowledged) } catch (e) { setError(errorText(e, 'The alert was not acknowledged')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Acknowledge the alert</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" sx={{ mb: 2 }}>{chartName(alert)}: rule {alert.rules.join(', ')} on {alert.inspections} inspection{alert.inspections === 1 ? '' : 's'}. Say what was found or done, so the next person knows. Use an NCR or a work order instead when parts or the machine need action.</Typography>
        <TextField fullWidth multiline minRows={3} required label="What was found or done" value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 1000 }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !note.trim()}>Acknowledge</Button>
      </DialogActions>
    </Dialog>
  )
}

function WorkOrderDialog({ alert, onClose, onDone }) {
  const [assetId, setAssetId] = useState(alert.assets.length === 1 ? alert.assets[0].id : '')
  const [priority, setPriority] = useState(alert.rules.includes(1) ? 'HIGH' : 'NORMAL')
  const [title, setTitle] = useState(`SPC: ${chartName(alert)} out of control`.slice(0, 200))
  const [description, setDescription] = useState(`The SPC chart flagged ${alert.inspections} inspection${alert.inspections === 1 ? '' : 's'} (rule ${alert.rules.join(', ')}), latest ${alert.inspection || ''} on ${dateTime(alert.lastAt)}. Check the machine before the parts drift out of tolerance.`)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true); setError(null)
    try { onDone(await pq.post(`/spc/violations/${alert.latestViolationId}/maintenance-order`, { assetId, priority, title, description })) } catch (e) { setError(errorText(e, 'The work order was not raised')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Raise a maintenance work order</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {alert.assets.length === 0 ? (
          <Alert severity="warning">No asset is registered for {alert.workCenter?.code || 'this machine'}. Add it under Maintenance, Assets, then raise the work order here.</Alert>
        ) : (
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            <SearchableTextField fullWidth size="small" required label="Asset" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
              {alert.assets.map((a) => <MenuItem key={a.id} value={a.id}>{a.assetNumber} · {a.name}</MenuItem>)}
            </SearchableTextField>
            <TextField select fullWidth size="small" label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
              {[['EMERGENCY', 'Emergency: now'], ['HIGH', 'High: same day'], ['NORMAL', 'Normal: within 3 days'], ['LOW', 'Low: within a week']].map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
            </TextField>
            <TextField fullWidth size="small" required label="Title" value={title} onChange={(e) => setTitle(e.target.value)} inputProps={{ maxLength: 200 }} />
            <TextField fullWidth multiline minRows={3} label="What maintenance should look at" value={description} onChange={(e) => setDescription(e.target.value)} inputProps={{ maxLength: 4000 }} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !assetId || !title.trim()}>Raise work order</Button>
      </DialogActions>
    </Dialog>
  )
}

/**
 * Locks the chart's limits from a baseline of the period shown, or recalculates locked ones. A baseline
 * with flagged points is refused by the server first; the person can then lock anyway with a reason.
 */
export function LockDialog({ chart, days, onClose, onDone }) {
  const [baseline, setBaseline] = useState('25')
  const [reason, setReason] = useState('')
  const [preview, setPreview] = useState(null)
  const [override, setOverride] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const key = useRef(newKey())
  const target = { characteristicId: chart.characteristic.id, workCenterId: chart.workCenter?.id || undefined }
  useEffect(() => {
    let live = true
    setPreview(null)
    pq.get('/spc/limits/preview', { ...target, baseline, days }).then((p) => { if (live) setPreview(p) }).catch((e) => { if (live) setError(errorText(e, 'Could not work the limits out')) })
    return () => { live = false }
  }, [baseline, days, target.characteristicId, target.workCenterId]) // eslint-disable-line react-hooks/exhaustive-deps
  const flagged = preview?.flagged || 0
  const save = async () => {
    setBusy(true); setError(null)
    try {
      onDone(await pq.post('/spc/limits', { ...target, workCenterId: target.workCenterId || null, baseline, days, reason, override: flagged ? override : undefined }, key.current))
    } catch (e) {
      setError(errorText(e, 'The limits were not locked'))
      key.current = newKey()
    } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{chart.lock ? 'Recalculate the locked limits' : 'Lock these control limits'}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" sx={{ mb: 2 }}>
          Lock the limits once the process has run steady. From then on every inspection is judged against these limits, whatever period you look at,
          so a slow drift cannot widen them. Recalculate after a real change to the process, such as a new machine, tooling or method.
        </Typography>
        {chart.lock && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Locked now: center {fmt(chart.lock.primary.center)}, limits {fmt(chart.lock.primary.lcl)} to {fmt(chart.lock.primary.ucl)}, from {chart.lock.baselineCount} inspections ({day(chart.lock.baselineFrom)} to {day(chart.lock.baselineTo)}).
          </Typography>
        )}
        <Stack spacing={2}>
          <TextField select fullWidth size="small" label="Work the limits out from" value={baseline} onChange={(e) => { setBaseline(e.target.value); setOverride(false); setError(null) }}>
            <MenuItem value="25">The first 25 inspections of the last {days} days</MenuItem>
            <MenuItem value="50">The first 50 inspections of the last {days} days</MenuItem>
            <MenuItem value="all">Every inspection of the last {days} days</MenuItem>
          </TextField>
          <TextField fullWidth size="small" label={flagged ? 'Why lock them anyway (required)' : 'Why (optional)'} required={Boolean(flagged)} value={reason} onChange={(e) => setReason(e.target.value)} inputProps={{ maxLength: 500 }} />
          {!preview && !error && <LinearProgress />}
          {preview?.error && <Alert severity="info">{preview.error}</Alert>}
          {preview && !preview.error && (
            <Typography variant="body2" data-testid="spc-lock-preview">
              From {preview.baselineCount} inspections ({day(preview.baselineFrom)} to {day(preview.baselineTo)}): center {fmt(preview.centerLine)}, limits {fmt(preview.lcl)} to {fmt(preview.ucl)}.
            </Typography>
          )}
          {flagged > 0 && <Alert severity="warning">{flagged} point{flagged === 1 ? '' : 's'} in this baseline break{flagged === 1 ? 's' : ''} a rule, so the process was not stable then. Pick a calmer period, or lock anyway and say why.</Alert>}
          {flagged > 0 && <FormControlLabel control={<Checkbox checked={override} onChange={(e) => setOverride(e.target.checked)} />} label={`Lock anyway, although ${flagged} baseline point${flagged === 1 ? '' : 's'} broke a rule`} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !preview || Boolean(preview.error) || (flagged > 0 && (!override || !reason.trim()))}>{chart.lock ? 'Recalculate and lock' : 'Lock limits'}</Button>
      </DialogActions>
    </Dialog>
  )
}

/** The notice that some or all of the readings are made-up ones from the production quality data pack. */
export function DataPackNotice({ demo, total, scope = 'these charts' }) {
  if (!demo) return null
  const all = demo === total
  return (
    <Alert severity="warning" sx={{ mb: 2 }} data-testid="spc-data-pack-notice">
      <b>{all ? 'Every inspection' : `${demo} of ${total} inspections`} on {scope} {all ? 'is a made-up reading' : 'are made-up readings'} from the production quality data pack</b>, not from your inspectors.
      They are there to try the screens. No alert is sent for them. Remove them with remove-production-quality.sql before you rely on these charts.
    </Alert>
  )
}

