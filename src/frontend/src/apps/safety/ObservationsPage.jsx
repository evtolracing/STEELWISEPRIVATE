/**
 * Safety observations: safe behavior seen and recognized, at-risk behavior coached, hazards reported.
 * An at-risk behavior or hazard can be turned into a corrective action; it closes once that is verified.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Alert, Button, Checkbox, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import {
  safetyApi, useLookups, useRequestKey, errorText, label, day, dateTimeInput, SafetyPage, Empty, StatusChip, BranchField, EnumField, Figure,
  NoteDialog, CapaDialog, WorkCenterField,
  FormDialog,
} from './safetyCommon'

const TYPES = [['SAFE_BEHAVIOR', 'Safe behavior'], ['AT_RISK_BEHAVIOR', 'At-risk behavior'], ['HAZARD', 'Hazard'], ['POSITIVE_RECOGNITION', 'Recognition']]
const CATEGORIES = ['PPE', 'BODY_MECHANICS', 'HOUSEKEEPING', 'TOOLS_EQUIPMENT', 'PROCEDURE_COMPLIANCE', 'COMMUNICATION', 'LINE_OF_FIRE', 'EYES_ON_TASK', 'OTHER']
const typeLabel = (t) => (TYPES.find((x) => x[0] === t) || [t, label(t)])[1]

function ObservationDialog({ open, lookups, observation, onClose, onSaved }) {
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [key, renewKey] = useRequestKey()
  useEffect(() => {
    if (!open) return
    setF(observation
      ? { ...observation, observedAt: dateTimeInput(observation.observedAt) }
      : { type: 'SAFE_BEHAVIOR', category: 'PPE', locationId: lookups?.defaultBranchId || '', observedAt: dateTimeInput(new Date()), description: '', coachingProvided: false, coachingNotes: '', immediateDanger: false, isAnonymous: false, exactLocation: '' })
    setError(null); renewKey()
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? (v.target.type === 'checkbox' ? v.target.checked : v.target.value) : v }))
  const atRisk = f.type === 'AT_RISK_BEHAVIOR' || f.type === 'HAZARD'
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const body = { type: f.type, category: f.category, description: f.description, exactLocation: f.exactLocation, workCenterId: f.workCenterId || null, observedAt: new Date(f.observedAt).toISOString(), coachingProvided: f.coachingProvided, coachingNotes: f.coachingNotes, immediateDanger: f.immediateDanger }
      const saved = observation ? await safetyApi.patch(`/observations/${observation.id}`, body) : await safetyApi.post('/observations', { ...body, locationId: f.locationId, isAnonymous: f.isAnonymous }, key)
      onSaved(saved); onClose()
    } catch (e) { setError(errorText(e, 'The observation did not save')) } finally { setBusy(false) }
  }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{observation ? `Edit ${observation.observationNumber}` : 'Record an observation'}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <EnumField label="What was seen" options={TYPES} value={f.type} onChange={set('type')} sx={{ minWidth: 190 }} />
            <EnumField label="Category" options={CATEGORIES} value={f.category} onChange={set('category')} sx={{ minWidth: 190 }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            {!observation && <BranchField lookups={lookups} value={f.locationId} onChange={set('locationId')} sx={{ minWidth: 170 }} />}
            <TextField size="small" type="datetime-local" label="When" InputLabelProps={{ shrink: true }} value={f.observedAt || ''} onChange={set('observedAt')} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Where" value={f.exactLocation || ''} onChange={set('exactLocation')} sx={{ flex: 1 }} />
            <WorkCenterField lookups={lookups} branchId={f.locationId} value={f.workCenterId} onChange={set('workCenterId')} sx={{ minWidth: 200 }} />
          </Stack>
          <TextField size="small" label="What you saw" multiline minRows={3} value={f.description || ''} onChange={set('description')} required />
          {atRisk && (
            <>
              <FormControlLabel control={<Checkbox checked={Boolean(f.coachingProvided)} onChange={set('coachingProvided')} />} label="Talked with the person on the spot" />
              {f.coachingProvided && <TextField size="small" label="What was said" value={f.coachingNotes || ''} onChange={set('coachingNotes')} multiline />}
              <FormControlLabel control={<Checkbox checked={Boolean(f.immediateDanger)} onChange={set('immediateDanger')} />} label="Immediate danger (work was stopped)" />
            </>
          )}
          {!observation && <FormControlLabel control={<Checkbox checked={Boolean(f.isAnonymous)} onChange={set('isAnonymous')} />} label="Do not show my name" />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || !String(f.description || '').trim() || (!observation && !f.locationId)} onClick={save}>Save</Button>
      </DialogActions>
    </FormDialog>
  )
}

export default function ObservationsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { lookups } = useLookups()
  const [rows, setRows] = useState(null)
  const [meta, setMeta] = useState({ total: 0, byType: {} })
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [editing, setEditing] = useState(null) // null | 'new' | observation
  const [closing, setClosing] = useState(null)
  const [capaFor, setCapaFor] = useState(null)
  const filters = { type: params.get('type') || '', category: params.get('category') || '', status: params.get('status') || '', locationId: params.get('locationId') || '' }
  const setFilter = (k) => (v) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }) }
  const load = useCallback(() => {
    const q = Object.fromEntries(Object.entries(filters).filter(([, v]) => v))
    safetyApi.get('/observations', q).then((r) => { setRows(r.data); setMeta(r.meta); setError(null) }).catch((e) => setError(errorText(e, 'Could not load observations')))
  }, [params.toString()]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load])
  const safe = (meta.byType.SAFE_BEHAVIOR || 0) + (meta.byType.POSITIVE_RECOGNITION || 0)
  const risky = (meta.byType.AT_RISK_BEHAVIOR || 0) + (meta.byType.HAZARD || 0)

  return (
    <SafetyPage
      title="Safety observations"
      subtitle="Safe work recognized, at-risk behavior coached and hazards reported on the floor."
      actions={<Button variant="contained" onClick={() => setEditing('new')}>Record observation</Button>}
    >
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid item xs={4}><Figure label="Shown by these filters" value={meta.total} /></Grid>
        <Grid item xs={4}><Figure label="Safe or recognized" value={safe} color="success.main" onClick={() => setFilter('type')('SAFE')} /></Grid>
        <Grid item xs={4}><Figure label="At-risk or hazard" value={risky} color="warning.main" note={safe + risky ? `${Math.round((safe / (safe + risky)) * 100)}% safe` : undefined} onClick={() => setFilter('type')('AT_RISK')} /></Grid>
      </Grid>
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <EnumField label="What was seen" options={[['SAFE', 'Safe or recognized'], ['AT_RISK', 'At-risk or hazard'], ...TYPES]} value={filters.type} onChange={setFilter('type')} allowAll sx={{ minWidth: 190 }} />
          <EnumField label="Category" options={CATEGORIES} value={filters.category} onChange={setFilter('category')} allowAll sx={{ minWidth: 190 }} />
          <EnumField label="Status" options={[['OPEN', 'Open'], ['CLOSED', 'Closed']]} value={filters.status} onChange={setFilter('status')} allowAll sx={{ minWidth: 130 }} />
          <BranchField lookups={lookups} value={filters.locationId} onChange={setFilter('locationId')} allowAll sx={{ minWidth: 170 }} />
        </Stack>
      </Paper>
      <Paper variant="outlined">
        <Table size="small">
          <TableHead><TableRow><TableCell>Number</TableCell><TableCell>When</TableCell><TableCell>Seen</TableCell><TableCell>Category</TableCell><TableCell>What</TableCell><TableCell>Location</TableCell><TableCell>By</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
          <TableBody>
            {(rows || []).map((o) => {
              const atRisk = o.type === 'AT_RISK_BEHAVIOR' || o.type === 'HAZARD'
              return (
                <TableRow key={o.id}>
                  <TableCell><b>{o.observationNumber}</b></TableCell>
                  <TableCell>{day(o.observedAt)}</TableCell>
                  <TableCell><StatusChip value={o.type} text={typeLabel(o.type)} /></TableCell>
                  <TableCell>{label(o.category)}</TableCell>
                  <TableCell sx={{ maxWidth: 380 }}>{o.description}{o.capas.map((c) => <Button key={c.id} size="small" onClick={() => navigate(`/safety/capa?open=${c.id}`)}>{c.capaNumber} ({label(c.status)})</Button>)}</TableCell>
                  <TableCell>{o.branch?.name}</TableCell>
                  <TableCell>{o.observedByName}</TableCell>
                  <TableCell><StatusChip value={o.status} /></TableCell>
                  <TableCell align="right">
                    {o.status === 'OPEN' && (
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                        <Button size="small" onClick={() => setEditing(o)}>Edit</Button>
                        {atRisk && !o.capas.some((c) => !['VERIFIED', 'CLOSED'].includes(c.status)) && <Button size="small" onClick={() => setCapaFor(o)}>Raise action</Button>}
                        <Button size="small" onClick={() => setClosing(o)}>Close</Button>
                      </Stack>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        {rows && !rows.length && <Empty>No observations match these filters.</Empty>}
        {rows && rows.length > 0 && <Typography variant="caption" color="text.secondary" sx={{ p: 1, display: 'block' }}>{rows.length} of {meta.total} shown</Typography>}
      </Paper>
      <ObservationDialog open={Boolean(editing)} lookups={lookups} observation={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(o) => { setNotice(`${o.observationNumber} saved.`); load() }} />
      <NoteDialog open={Boolean(closing)} title={`Close ${closing?.observationNumber || ''}`} confirm="Close observation" fieldLabel="How it was dealt with"
        required={closing && (closing.type === 'AT_RISK_BEHAVIOR' || closing.type === 'HAZARD')} onClose={() => setClosing(null)}
        onConfirm={async (notes) => { await safetyApi.post(`/observations/${closing.id}/close`, { notes }); setNotice(`${closing.observationNumber} closed.`); load() }} />
      <CapaDialog open={Boolean(capaFor)} lookups={lookups} branchId={capaFor?.locationId} path={capaFor ? `/observations/${capaFor.id}/corrective-action` : ''} title={`Corrective action for ${capaFor?.observationNumber || ''}`}
        defaults={capaFor ? { title: capaFor.description.slice(0, 200), description: capaFor.description, priority: capaFor.type === 'HAZARD' ? 'HIGH' : 'MEDIUM' } : {}}
        onClose={() => setCapaFor(null)} onSaved={(c) => { setNotice(`${c.capaNumber} raised.`); load() }} />
    </SafetyPage>
  )
}
