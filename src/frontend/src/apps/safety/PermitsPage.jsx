/**
 * Permits to work: lockout/tagout, hot work, electrical, confined space, crane lifts and others. Request one,
 * follow it through review, sign-offs, work under way and close-out. A permit past its end time expires.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Alert, Button, Checkbox, DialogActions, DialogContent, DialogTitle, FormControlLabel, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import {
  safetyApi, useLookups, useRequestKey, errorText, label, dateTime, dateTimeInput, lines, SafetyPage, Empty, StatusChip, BranchField,
  EnumField, WorkCenterField,
  FormDialog,
} from './safetyCommon'
import { activateOnKey } from '../../utils/activateOnKey'

export const PERMIT_TYPES = [['LOTO', 'Lockout/tagout'], ['HOT_WORK', 'Hot work'], ['ELECTRICAL', 'Electrical'], ['CONFINED_SPACE', 'Confined space'], ['CRANE_LIFT', 'Critical crane lift'], ['ELEVATED_WORK', 'Work at height'], ['EXCAVATION', 'Excavation'], ['OTHER', 'Other']]
export const permitTypeLabel = (t) => (PERMIT_TYPES.find((p) => p[0] === t) || [t, label(t)])[1]
const STATUSES = [['LIVE', 'Approved or in force'], ['DRAFT', 'Draft'], ['PENDING_REVIEW', 'Waiting for review'], ['APPROVED', 'Approved'], ['ACTIVE', 'Work under way'], ['SUSPENDED', 'Suspended'], ['COMPLETED', 'Closed'], ['EXPIRED', 'Expired'], ['CANCELLED', 'Cancelled']]

/** The checks particular to each kind of permit. */
export function TypeFields({ type, t, setT, disabled }) {
  const set = (k) => (e) => setT({ ...t, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e })
  if (type === 'LOTO') return (
    <Stack spacing={2}>
      <TextField size="small" label="Energy sources to isolate (one per line)" multiline minRows={2} value={t.energyText ?? (t.energySources || []).join('\n')} onChange={(e) => setT({ ...t, energyText: e.target.value, energySources: lines(e.target.value) })} disabled={disabled} />
      <TextField size="small" label="Locks applied (one per line)" multiline minRows={1} value={t.locksText ?? (t.locks || []).join('\n')} onChange={(e) => setT({ ...t, locksText: e.target.value, locks: lines(e.target.value) })} disabled={disabled} />
      <TextField size="small" label="How zero energy is verified" value={t.verificationMethod || ''} onChange={set('verificationMethod')} disabled={disabled} />
    </Stack>
  )
  if (type === 'HOT_WORK') return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <EnumField label="Work" options={[['WELDING', 'Welding'], ['TORCH_CUTTING', 'Torch cutting'], ['GRINDING', 'Grinding'], ['BRAZING', 'Brazing']]} value={t.workType || 'WELDING'} onChange={set('workType')} sx={{ minWidth: 160 }} disabled={disabled} />
        <TextField size="small" label="Fire watch" value={t.fireWatcherName || ''} onChange={set('fireWatcherName')} disabled={disabled} />
        <TextField size="small" type="number" label="Fire watch after (min)" value={t.fireWatchDuration ?? 60} onChange={set('fireWatchDuration')} disabled={disabled} />
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField size="small" label="Extinguisher at" value={t.fireExtinguisherLocation || ''} onChange={set('fireExtinguisherLocation')} sx={{ flex: 1 }} disabled={disabled} />
        <TextField size="small" type="number" label="Clear radius (ft)" value={t.clearanceRadius ?? 35} onChange={set('clearanceRadius')} disabled={disabled} />
      </Stack>
      <FormControlLabel control={<Checkbox checked={Boolean(t.combustiblesCleared)} onChange={set('combustiblesCleared')} disabled={disabled} />} label="Combustibles cleared or covered within the radius" />
    </Stack>
  )
  if (type === 'ELECTRICAL') return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <EnumField label="Work" options={[['DE_ENERGIZED', 'De-energized'], ['ENERGIZED', 'Energized (justified)']]} value={t.workType || 'DE_ENERGIZED'} onChange={set('workType')} sx={{ minWidth: 200 }} disabled={disabled} />
        <TextField size="small" type="number" label="Voltage" value={t.voltage ?? ''} onChange={set('voltage')} disabled={disabled} />
        <TextField size="small" type="number" label="Arc flash PPE category" value={t.arcFlashPPELevel ?? ''} onChange={set('arcFlashPPELevel')} disabled={disabled} />
      </Stack>
      <TextField size="small" label="Equipment" value={t.equipmentInfo || ''} onChange={set('equipmentInfo')} disabled={disabled} />
      <FormControlLabel control={<Checkbox checked={Boolean(t.secondPersonRequired)} onChange={set('secondPersonRequired')} disabled={disabled} />} label="Second qualified person present" />
    </Stack>
  )
  if (type === 'CONFINED_SPACE') return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField size="small" label="Space" value={t.spaceName || ''} onChange={set('spaceName')} sx={{ flex: 1 }} disabled={disabled} />
        <TextField size="small" label="Entry attendant" value={t.entryAttendantName || ''} onChange={set('entryAttendantName')} disabled={disabled} />
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField size="small" label="Ventilation" value={t.ventilationType || ''} onChange={set('ventilationType')} disabled={disabled} />
        <TextField size="small" label="Rescue plan" value={t.rescuePlanType || ''} onChange={set('rescuePlanType')} disabled={disabled} />
        <TextField size="small" label="Communication" value={t.communicationMethod || ''} onChange={set('communicationMethod')} disabled={disabled} />
      </Stack>
    </Stack>
  )
  return null
}

function NewPermitDialog({ open, lookups, onClose, onSaved }) {
  const [f, setF] = useState({})
  const [t, setT] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [key, renewKey] = useRequestKey()
  useEffect(() => {
    if (!open) return
    const from = new Date(); from.setMinutes(0, 0, 0); from.setHours(from.getHours() + 1)
    const to = new Date(from.getTime() + 8 * 3600000)
    setF({ type: 'LOTO', title: '', description: '', locationId: lookups?.defaultBranchId || '', exactLocation: '', validFrom: dateTimeInput(from), validTo: dateTimeInput(to), hazards: '', controls: '', ppe: '', workers: '', submit: true })
    setT({}); setError(null); renewKey()
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? (v.target.type === 'checkbox' ? v.target.checked : v.target.value) : v }))
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const made = await safetyApi.post('/permits', {
        type: f.type, title: f.title, description: f.description, locationId: f.locationId, exactLocation: f.exactLocation, workCenterId: f.workCenterId || null,
        validFrom: new Date(f.validFrom).toISOString(), validTo: new Date(f.validTo).toISOString(),
        hazardsIdentified: lines(f.hazards), controlMeasures: lines(f.controls), ppeRequired: lines(f.ppe), workerNames: lines(f.workers), submit: f.submit, typeData: t,
      }, key)
      onSaved(made); onClose()
    } catch (e) { setError(errorText(e, 'The permit did not save')) } finally { setBusy(false) }
  }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Request a permit</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <EnumField label="Kind of permit" options={PERMIT_TYPES} value={f.type} onChange={(v) => { set('type')(v); setT({}) }} sx={{ minWidth: 200 }} />
            <TextField size="small" label="Job" value={f.title || ''} onChange={set('title')} sx={{ flex: 1 }} required />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <BranchField lookups={lookups} value={f.locationId} onChange={set('locationId')} sx={{ minWidth: 180 }} />
            <TextField size="small" label="Where exactly" value={f.exactLocation || ''} onChange={set('exactLocation')} sx={{ flex: 1 }} />
            <WorkCenterField lookups={lookups} branchId={f.locationId} value={f.workCenterId} onChange={set('workCenterId')} sx={{ minWidth: 200 }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" type="datetime-local" label="Valid from" InputLabelProps={{ shrink: true }} value={f.validFrom || ''} onChange={set('validFrom')} />
            <TextField size="small" type="datetime-local" label="Valid to" InputLabelProps={{ shrink: true }} value={f.validTo || ''} onChange={set('validTo')} />
          </Stack>
          <TextField size="small" label="Description" value={f.description || ''} onChange={set('description')} multiline />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Hazards (one per line)" value={f.hazards || ''} onChange={set('hazards')} multiline minRows={2} sx={{ flex: 1 }} />
            <TextField size="small" label="Controls (one per line)" value={f.controls || ''} onChange={set('controls')} multiline minRows={2} sx={{ flex: 1 }} />
            <TextField size="small" label="PPE (one per line)" value={f.ppe || ''} onChange={set('ppe')} multiline minRows={2} sx={{ flex: 1 }} />
          </Stack>
          <TextField size="small" label="Crew (one name per line)" value={f.workers || ''} onChange={set('workers')} multiline />
          <TypeFields type={f.type} t={t} setT={setT} />
          <FormControlLabel control={<Checkbox checked={Boolean(f.submit)} onChange={set('submit')} />} label="Send for review now (otherwise saved as a draft)" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || !String(f.title || '').trim() || !f.locationId || !f.validFrom || !f.validTo} onClick={save}>{f.submit ? 'Request permit' : 'Save draft'}</Button>
      </DialogActions>
    </FormDialog>
  )
}

export default function PermitsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { lookups } = useLookups()
  const [rows, setRows] = useState(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState(null)
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const filters = { status: params.get('status') || '', type: params.get('type') || '', locationId: params.get('locationId') || '', search: params.get('search') || '' }
  const setFilter = (k) => (v) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }) }
  const load = useCallback(() => {
    const q = Object.fromEntries(Object.entries(filters).filter(([, v]) => v))
    safetyApi.get('/permits', q).then((r) => { setRows(r.data); setTotal(r.meta.total); setError(null) }).catch((e) => setError(errorText(e, 'Could not load permits')))
  }, [params.toString()]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load])

  return (
    <SafetyPage
      title="Permits to work"
      subtitle="Lockout/tagout, hot work, electrical, confined space and crane lift permits. Work starts only when every sign-off is in and the checks pass."
      actions={<Button variant="contained" onClick={() => setCreating(true)}>Request permit</Button>}
    >
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search number, job, place" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') setFilter('search')(search.trim()) }} onBlur={() => setFilter('search')(search.trim())} />
          <EnumField label="Status" options={STATUSES} value={filters.status} onChange={setFilter('status')} allowAll sx={{ minWidth: 190 }} />
          <EnumField label="Kind" options={PERMIT_TYPES} value={filters.type} onChange={setFilter('type')} allowAll sx={{ minWidth: 180 }} />
          <BranchField lookups={lookups} value={filters.locationId} onChange={setFilter('locationId')} allowAll sx={{ minWidth: 170 }} />
        </Stack>
      </Paper>
      <Paper variant="outlined">
        <Table size="small">
          <TableHead><TableRow><TableCell>Number</TableCell><TableCell>Kind</TableCell><TableCell>Job</TableCell><TableCell>Location</TableCell><TableCell>Valid</TableCell><TableCell>Sign-offs</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
          <TableBody>
            {(rows || []).map((p) => {
              const signed = new Set(p.signoffs.map((s) => s.signoffType))
              const have = p.requiredSignoffs.filter((x) => signed.has(x)).length
              return (
                <TableRow tabIndex={0} onKeyDown={activateOnKey} key={p.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/safety/permits/${p.id}`)}>
                  <TableCell><b>{p.permitNumber}</b></TableCell>
                  <TableCell>{permitTypeLabel(p.type)}</TableCell>
                  <TableCell>{p.title}{p.exactLocation && <Typography variant="caption" display="block" color="text.secondary">{p.exactLocation}</Typography>}</TableCell>
                  <TableCell>{p.branch?.name}</TableCell>
                  <TableCell>{dateTime(p.validFrom)} to {dateTime(p.validTo)}</TableCell>
                  <TableCell>{have} of {p.requiredSignoffs.length}</TableCell>
                  <TableCell><StatusChip value={p.status} /></TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        {rows && !rows.length && <Empty>No permits match these filters.</Empty>}
        {rows && rows.length > 0 && <Typography variant="caption" color="text.secondary" sx={{ p: 1, display: 'block' }}>{rows.length} of {total} shown</Typography>}
      </Paper>
      <NewPermitDialog open={creating} lookups={lookups} onClose={() => setCreating(false)} onSaved={(m) => navigate(`/safety/permits/${m.id}`)} />
    </SafetyPage>
  )
}
