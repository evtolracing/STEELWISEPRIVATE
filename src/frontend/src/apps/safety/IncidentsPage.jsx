/**
 * Incidents: injuries, near misses, damage, spills and fires reported at the branches. Report a new one,
 * filter the list, open one to triage, investigate, raise corrective actions and close it.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Alert, Button, Checkbox, DialogActions, DialogContent, DialogTitle, FormControlLabel, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import {
  safetyApi, useLookups, useRequestKey, errorText, label, day, dateTimeInput, lines, SafetyPage, Empty, StatusChip, BranchField,
  EnumField, WorkCenterField,
  FormDialog,
} from './safetyCommon'
import { activateOnKey } from '../../utils/activateOnKey'

export const INCIDENT_TYPES = ['INJURY', 'ILLNESS', 'NEAR_MISS', 'PROPERTY_DAMAGE', 'ENVIRONMENTAL', 'VEHICLE', 'FIRE', 'SECURITY', 'OTHER']
export const SEVERITIES = ['NEAR_MISS', 'FIRST_AID', 'MINOR', 'MODERATE', 'SERIOUS', 'SEVERE', 'FATALITY']
const STATUSES = [['OPEN', 'All open'], ['DRAFT', 'Draft'], ['SUBMITTED', 'Submitted'], ['TRIAGED', 'Triaged'], ['INVESTIGATING', 'Investigating'], ['CAPA_ASSIGNED', 'Actions assigned'], ['VERIFICATION', 'Verification'], ['CLOSED', 'Closed'], ['REOPENED', 'Reopened']]

export function IncidentForm({ f, set, lookups }) {
  const injury = ['INJURY', 'ILLNESS'].includes(f.type)
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <EnumField label="What kind" options={INCIDENT_TYPES} value={f.type} onChange={set('type')} sx={{ minWidth: 180 }} required />
        <EnumField label="How bad" options={SEVERITIES} value={f.severity} onChange={set('severity')} sx={{ minWidth: 160 }} />
        <TextField size="small" type="datetime-local" label="When it happened" InputLabelProps={{ shrink: true }} value={f.occurredAt || ''} onChange={set('occurredAt')} required />
      </Stack>
      <TextField size="small" label="Short title" value={f.title || ''} onChange={set('title')} inputProps={{ maxLength: 200 }} />
      <TextField size="small" label="What happened" value={f.description || ''} onChange={set('description')} multiline minRows={3} required />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <BranchField lookups={lookups} value={f.locationId} onChange={set('locationId')} sx={{ minWidth: 180 }} required />
        <TextField size="small" label="Where exactly" value={f.exactLocation || ''} onChange={set('exactLocation')} sx={{ flex: 1 }} />
        <WorkCenterField lookups={lookups} branchId={f.locationId} value={f.workCenterId} onChange={set('workCenterId')} sx={{ minWidth: 200 }} />
      </Stack>
      {(injury || f.type === 'NEAR_MISS' || f.affectedPersonName) && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField size="small" label={injury ? 'Injured or ill person' : 'Person involved'} value={f.affectedPersonName || ''} onChange={set('affectedPersonName')} sx={{ flex: 1 }} />
          <EnumField label="Who they are" options={['EMPLOYEE', 'CONTRACTOR', 'VISITOR', 'CUSTOMER', 'OTHER']} value={f.affectedPersonType} onChange={set('affectedPersonType')} sx={{ minWidth: 160 }} />
          <TextField size="small" label="Their company (if not ours)" value={f.affectedPersonCompany || ''} onChange={set('affectedPersonCompany')} />
        </Stack>
      )}
      <TextField size="small" label="What was done right away" value={f.immediateActions || ''} onChange={set('immediateActions')} multiline minRows={2} />
      <TextField size="small" label="Witnesses (one per line)" value={f.witnesses || ''} onChange={set('witnesses')} multiline minRows={1} />
    </Stack>
  )
}

function NewIncidentDialog({ open, lookups, onClose, onSaved }) {
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [key, renewKey] = useRequestKey()
  useEffect(() => { if (open) { setF({ type: 'NEAR_MISS', severity: 'NEAR_MISS', occurredAt: dateTimeInput(new Date()), locationId: lookups?.defaultBranchId || '', asDraft: false }); setError(null); renewKey() } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }))
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const { witnesses, ...rest } = f
      const made = await safetyApi.post('/incidents', { ...rest, occurredAt: new Date(f.occurredAt).toISOString(), witnessNames: lines(witnesses) }, key)
      onClose(); onSaved(made)
    } catch (e) { setError(errorText(e, 'The incident did not save')) } finally { setBusy(false) }
  }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Report an incident</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <IncidentForm f={f} set={set} lookups={lookups} />
        <FormControlLabel sx={{ mt: 1 }} control={<Checkbox checked={Boolean(f.asDraft)} onChange={(e) => setF({ ...f, asDraft: e.target.checked })} />} label="Save as a draft (not sent to the safety lead yet)" />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || !String(f.description || '').trim() || !f.locationId || !f.occurredAt} onClick={save}>{f.asDraft ? 'Save draft' : 'Report incident'}</Button>
      </DialogActions>
    </FormDialog>
  )
}

export default function IncidentsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { lookups } = useLookups()
  const [rows, setRows] = useState(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState(null)
  const [search, setSearch] = useState(params.get('search') || '')
  const filters = { status: params.get('status') || '', type: params.get('type') || '', severity: params.get('severity') || '', locationId: params.get('locationId') || '', recordable: params.get('recordable') || '' }
  const setFilter = (k) => (v) => { const p = new URLSearchParams(params); if (k !== 'new') p.delete('new'); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }) }

  const load = useCallback(() => {
    const q = Object.fromEntries(Object.entries({ ...filters, search: params.get('search') || '' }).filter(([, v]) => v))
    safetyApi.get('/incidents', q).then((r) => { setRows(r.data); setTotal(r.meta.total); setError(null) }).catch((e) => setError(errorText(e, 'Could not load incidents')))
  }, [params.toString()]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load])

  return (
    <SafetyPage
      title="Incidents"
      subtitle="Every injury, illness, near miss, damage, spill and fire. Open one to triage it, run the investigation, raise corrective actions and close it."
      actions={<Button variant="contained" onClick={() => setFilter('new')('1')}>Report incident</Button>}
    >
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search number, title, person" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') setFilter('search')(search.trim()) }} onBlur={() => setFilter('search')(search.trim())} sx={{ minWidth: 220 }} />
          <EnumField label="Status" options={STATUSES} value={filters.status} onChange={setFilter('status')} allowAll sx={{ minWidth: 160 }} />
          <EnumField label="Kind" options={INCIDENT_TYPES} value={filters.type} onChange={setFilter('type')} allowAll sx={{ minWidth: 160 }} />
          <EnumField label="Severity" options={SEVERITIES} value={filters.severity} onChange={setFilter('severity')} allowAll sx={{ minWidth: 140 }} />
          <BranchField lookups={lookups} value={filters.locationId} onChange={setFilter('locationId')} allowAll sx={{ minWidth: 170 }} />
          <FormControlLabel control={<Checkbox checked={filters.recordable === 'true'} onChange={(e) => setFilter('recordable')(e.target.checked ? 'true' : '')} />} label="OSHA recordable only" />
        </Stack>
      </Paper>
      <Paper variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow><TableCell>Number</TableCell><TableCell>When</TableCell><TableCell>What happened</TableCell><TableCell>Kind</TableCell><TableCell>Severity</TableCell><TableCell>Location</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell></TableRow>
          </TableHead>
          <TableBody>
            {(rows || []).map((i) => (
              <TableRow tabIndex={0} onKeyDown={activateOnKey} key={i.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/safety/incidents/${i.id}`)}>
                <TableCell><b>{i.incidentNumber}</b></TableCell>
                <TableCell>{day(i.occurredAt)}</TableCell>
                <TableCell sx={{ maxWidth: 360 }}>{i.title || i.description.slice(0, 80)}{i.oshaRecordable && <StatusChip value="RECORDABLE" text="OSHA recordable" color="error" sx={{ ml: 1 }} />}</TableCell>
                <TableCell>{label(i.type)}</TableCell>
                <TableCell><StatusChip value={i.severity} /></TableCell>
                <TableCell>{i.branch?.name}</TableCell>
                <TableCell><StatusChip value={i.status} /></TableCell>
                <TableCell align="right">{i._count?.capas || 0}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {rows && !rows.length && <Empty>No incidents match these filters.</Empty>}
        {rows && rows.length > 0 && <Typography variant="caption" color="text.secondary" sx={{ p: 1, display: 'block' }}>{rows.length} of {total} shown</Typography>}
      </Paper>
      <NewIncidentDialog open={params.get('new') === '1'} lookups={lookups} onClose={() => setFilter('new')('')} onSaved={(made) => navigate(`/safety/incidents/${made.id}`)} />
    </SafetyPage>
  )
}
