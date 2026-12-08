/**
 * Stop-work authority: anyone may stop work they believe is unsafe. This screen raises a stop-work and
 * lists those in force and cleared (/api/safety/stop-work). Clearing one happens on its own page.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Alert, Button, DialogActions, DialogContent, DialogTitle, Grid, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  TextField, Typography,
} from '@mui/material'
import client from '../../api/client'
import { FormDialog, useLookups, useRequestKey, errorText, label, dateTime, SafetyPage, Empty, StatusChip, BranchField, EnumField, Figure } from './safetyCommon'
import { activateOnKey } from '../../utils/activateOnKey'

export const SWA_ACTIVE = ['ACTIVE', 'UNDER_INVESTIGATION', 'MITIGATION_IN_PROGRESS', 'PENDING_VERIFICATION', 'PENDING_APPROVAL', 'ESCALATED']
export const REASONS = [
  ['UNSAFE_WORK_CONDITION', 'Unsafe work condition'], ['OPERATOR_SAFETY_CONCERN', 'Operator safety concern'], ['EQUIPMENT_MALFUNCTION', 'Equipment malfunction'],
  ['EQUIPMENT_UNSAFE_CONDITION', 'Equipment in unsafe condition'], ['MISSING_GUARD', 'Missing guard'], ['GUARD_BYPASSED', 'Guard bypassed'],
  ['MISSING_LOTO_PERMIT', 'No lockout permit'], ['EXPIRED_LOTO_PERMIT', 'Lockout permit expired'], ['MISSING_HOT_WORK_PERMIT', 'No hot work permit'],
  ['MISSING_CONFINED_SPACE_PERMIT', 'No confined space permit'], ['PERMIT_VIOLATION', 'Permit not followed'], ['OVERDUE_INSPECTION', 'Inspection overdue'],
  ['FAILED_INSPECTION', 'Failed inspection'], ['OPERATOR_TRAINING_EXPIRED', 'Operator training expired'], ['OPERATOR_NOT_QUALIFIED', 'Operator not qualified'],
  ['CHEMICAL_SPILL', 'Chemical spill'], ['FIRE_HAZARD', 'Fire hazard'], ['ENVIRONMENTAL_HAZARD', 'Environmental hazard'],
  ['INCIDENT_UNDER_INVESTIGATION', 'Incident under investigation'], ['NEAR_MISS_PATTERN_DETECTED', 'Repeated near misses'], ['EHS_DIRECTIVE', 'Safety lead directive'],
  ['MANAGEMENT_DIRECTIVE', 'Management directive'], ['EXTERNAL_REGULATORY', 'Regulator'],
]
export const reasonLabel = (r) => (REASONS.find((x) => x[0] === r) || [r, label(r)])[1]
const SCOPES = [['WORK_CENTER', 'A machine or work center'], ['AREA', 'An area'], ['ASSET', 'A piece of equipment'], ['JOB', 'A job'], ['LOCATION', 'The whole location']]

function NewStopWork({ open, lookups, onClose, onSaved }) {
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [key, renewKey] = useRequestKey()
  useEffect(() => { if (open) { setF({ locationId: lookups?.defaultBranchId || '', scopeType: 'WORK_CENTER', workCenterId: '', place: '', reasonCode: 'UNSAFE_WORK_CONDITION', severity: 'HIGH', description: '', immediateCause: '' }); setError(null); renewKey() } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }))
  const centers = (lookups?.workCenters || []).filter((w) => w.locationId === f.locationId)
  const branch = (lookups?.branches || []).find((b) => b.id === f.locationId)
  const wc = centers.find((w) => w.id === f.workCenterId)
  const scopeId = f.scopeType === 'LOCATION' ? f.locationId : f.scopeType === 'WORK_CENTER' && wc ? wc.id : (f.place || '').trim()
  const scopeDescription = f.scopeType === 'LOCATION' ? `${branch?.name || ''} (whole location)` : f.scopeType === 'WORK_CENTER' && wc ? `${wc.name}, ${branch?.name || ''}` : `${(f.place || '').trim()}${branch ? `, ${branch.name}` : ''}`
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const r = await client.post('/safety/stop-work', { scopeType: f.scopeType, scopeId, scopeDescription, reasonCode: f.reasonCode, severity: f.severity, description: f.description, immediateCause: f.immediateCause, locationId: f.locationId, initiatedBySource: 'SUPERVISOR' }, { headers: { 'Idempotency-Key': key } })
      onSaved(r.data.data); onClose()
    } catch (e) { setError(errorText(e, 'The stop-work did not save')) } finally { setBusy(false) }
  }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Stop work</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <BranchField lookups={lookups} value={f.locationId} onChange={set('locationId')} sx={{ minWidth: 180 }} />
            <EnumField label="What is stopped" options={SCOPES} value={f.scopeType} onChange={set('scopeType')} sx={{ minWidth: 220 }} />
          </Stack>
          {f.scopeType === 'WORK_CENTER' && centers.length > 0 && <EnumField label="Machine or work center" options={centers.map((w) => [w.id, w.name])} value={f.workCenterId} onChange={set('workCenterId')} />}
          {f.scopeType !== 'LOCATION' && !(f.scopeType === 'WORK_CENTER' && centers.length > 0) && <TextField size="small" label="Which one (machine, area, equipment or job)" value={f.place} onChange={set('place')} required />}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <EnumField label="Why" options={REASONS} value={f.reasonCode} onChange={set('reasonCode')} sx={{ flex: 1 }} />
            <EnumField label="Severity" options={['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']} value={f.severity} onChange={set('severity')} sx={{ minWidth: 130 }} />
          </Stack>
          <TextField size="small" label="What is unsafe" multiline minRows={3} value={f.description} onChange={set('description')} required />
          <TextField size="small" label="What caused it (if known)" value={f.immediateCause} onChange={set('immediateCause')} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" color="error" disabled={busy || !scopeId || !(f.description || '').trim()} onClick={save}>Stop work</Button>
      </DialogActions>
    </FormDialog>
  )
}

export default function StopWorkDashboard() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { lookups } = useLookups()
  const [events, setEvents] = useState(null)
  const [stats, setStats] = useState(null)
  const [error, setError] = useState(null)
  const [creating, setCreating] = useState(false)
  const show = params.get('show') || 'active'
  const load = useCallback(() => {
    Promise.all([client.get('/safety/stop-work', { params: { limit: 200 } }), client.get('/safety/stop-work/stats/summary')])
      .then(([a, b]) => { setEvents(a.data.data); setStats(b.data.data); setError(null) })
      .catch((e) => setError(errorText(e, 'Could not load stop-work records')))
  }, [])
  useEffect(load, [load])
  const shown = (events || []).filter((e) => show === 'all' || (show === 'active' ? SWA_ACTIVE.includes(e.status) : e.status === 'CLEARED'))

  return (
    <SafetyPage
      title="Stop-work"
      subtitle="Anyone may stop work they believe is unsafe. Work stays stopped until every clearance step is done and a supervisor clears it."
      actions={<Button variant="contained" color="error" onClick={() => setCreating(true)}>Stop work</Button>}
    >
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {stats && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={6} md={3}><Figure label="In force now" value={stats.active} color={stats.active ? 'error.main' : 'success.main'} onClick={() => setParams({ show: 'active' })} /></Grid>
          <Grid item xs={6} md={3}><Figure label="Raised in 30 days" value={stats.total30Days} /></Grid>
          <Grid item xs={6} md={3}><Figure label="Cleared in 30 days" value={stats.cleared30Days} onClick={() => setParams({ show: 'cleared' })} /></Grid>
          <Grid item xs={6} md={3}><Figure label="Average time to clear" value={stats.cleared30Days ? `${stats.avgResolutionHours} h` : '—'} /></Grid>
        </Grid>
      )}
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <EnumField label="Show" options={[['active', 'In force'], ['cleared', 'Cleared'], ['all', 'All']]} value={show} onChange={(v) => setParams({ show: v })} sx={{ minWidth: 160 }} />
      </Paper>
      <Paper variant="outlined">
        <Table size="small">
          <TableHead><TableRow><TableCell>Number</TableCell><TableCell>What is stopped</TableCell><TableCell>Why</TableCell><TableCell>Severity</TableCell><TableCell>Raised</TableCell><TableCell>By</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
          <TableBody>
            {shown.map((e) => (
              <TableRow tabIndex={0} onKeyDown={activateOnKey} key={e.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/safety/stop-work/${e.id}`)}>
                <TableCell><b>{e.eventNumber}</b></TableCell>
                <TableCell>{e.scopeDescription}</TableCell>
                <TableCell>{reasonLabel(e.reasonCode)}</TableCell>
                <TableCell><StatusChip value={e.severity} /></TableCell>
                <TableCell>{dateTime(e.initiatedAt)}</TableCell>
                <TableCell>{e.initiatedByName || ''}</TableCell>
                <TableCell><StatusChip value={e.status} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {events && !shown.length && <Empty>{show === 'active' ? 'No stop-work is in force.' : 'No stop-work records.'}</Empty>}
      </Paper>
      {stats && Object.keys(stats.byReasonCode || {}).length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
          Reasons in the last 30 days: {Object.entries(stats.byReasonCode).map(([r, n]) => `${reasonLabel(r)} ${n}`).join(' · ')}
        </Typography>
      )}
      <NewStopWork open={creating} lookups={lookups} onClose={() => setCreating(false)} onSaved={(e) => navigate(`/safety/stop-work/${e.id}`)} />
    </SafetyPage>
  )
}
