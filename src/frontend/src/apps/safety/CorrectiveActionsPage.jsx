/**
 * Corrective actions (CAPA): every action raised from incidents, inspection defects, observations and
 * management reviews. Assign and reassign, set due dates, record what was done, verify it worked, close it.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Paper, Stack, Table, TableBody, TableCell, TableHead,
  TableRow, TextField, Typography,
} from '@mui/material'
import {
  safetyApi, useLookups, errorText, label, day, dateInput, SafetyPage, Empty, StatusChip, BranchField, PersonField, EnumField, KV,
  AuditTrail, NoteDialog, CapaDialog, Figure,
} from './safetyCommon'
import { activateOnKey } from '../../utils/activateOnKey'

const STATUSES = [['OPEN', 'All open'], ['OVERDUE', 'Overdue'], ['ASSIGNED', 'Assigned'], ['IN_PROGRESS', 'In progress'], ['ESCALATED', 'Escalated'], ['PENDING_VERIFICATION', 'Waiting for verification'], ['VERIFIED', 'Verified'], ['CLOSED', 'Closed']]
const SOURCES = [['INCIDENT', 'Incident'], ['INSPECTION', 'Inspection'], ['OBSERVATION', 'Observation'], ['MANAGEMENT_REVIEW', 'Management review'], ['AUDIT', 'Audit'], ['REGULATORY', 'Regulatory'], ['OTHER', 'Other']]

function Detail({ id, lookups, onClose, onChanged }) {
  const navigate = useNavigate()
  const [c, setC] = useState(null)
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [step, setStep] = useState(null)
  const [result, setResult] = useState('EFFECTIVE')
  const load = useCallback(() => safetyApi.get(`/corrective-actions/${id}`).then((x) => { setC(x); setF({ title: x.title, description: x.description, priority: x.priority, dueDate: dateInput(x.dueDate), assignedToId: x.assignedToId }); setError(null) }).catch((e) => setError(errorText(e, 'Could not load the action'))), [id])
  useEffect(() => { load() }, [load])
  const act = async (fn, msg) => { setError(null); setNotice(null); try { await fn(); setNotice(msg); await load(); onChanged() } catch (e) { setError(errorText(e, 'That did not save')) } }
  const save = () => act(() => safetyApi.patch(`/corrective-actions/${id}`, { ...f, dueDate: new Date(`${f.dueDate}T17:00:00`).toISOString() }), 'Saved.')
  const source = c && (c.incident ? ['Incident', c.incident.incidentNumber, `/safety/incidents/${c.incident.id}`] : c.inspection ? ['Inspection', c.inspection.inspectionNumber, `/safety/inspections/${c.inspection.id}`] : c.observation ? ['Observation', c.observation.observationNumber, '/safety/observations'] : [label(c.sourceType), null, null])
  const done = c && ['VERIFIED', 'CLOSED'].includes(c.status)
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{c ? `${c.capaNumber} · ${c.title}` : 'Corrective action'}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
        {c && (
          <Grid container spacing={2}>
            <Grid item xs={12} md={7}>
              <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
                <StatusChip value={c.status} />{c.overdue && <StatusChip value="OVERDUE" />}<StatusChip value={c.priority} text={`${label(c.priority)} priority`} />
              </Stack>
              <Stack direction="row" spacing={2} sx={{ mb: 1 }}>
                <KV k="From" v={source[0]} />
                {source[1] && <Button size="small" onClick={() => navigate(source[2])}>{source[1]}</Button>}
                <KV k="Location" v={c.branch?.name || 'Company-wide'} />
              </Stack>
              {c.status !== 'CLOSED' ? (
                <Stack spacing={2}>
                  <TextField size="small" label="Action" value={f.title || ''} onChange={(e) => setF({ ...f, title: e.target.value })} />
                  <TextField size="small" label="Details" multiline minRows={2} value={f.description || ''} onChange={(e) => setF({ ...f, description: e.target.value })} />
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                    <PersonField lookups={lookups} label="Owner" value={f.assignedToId} onChange={(v) => setF({ ...f, assignedToId: v })} branchId={c.locationId} sx={{ minWidth: 200 }} />
                    <TextField size="small" type="date" label="Due" InputLabelProps={{ shrink: true }} value={f.dueDate || ''} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
                    <EnumField label="Priority" options={['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']} value={f.priority} onChange={(v) => setF({ ...f, priority: v })} sx={{ minWidth: 130 }} />
                  </Stack>
                  <Button variant="outlined" sx={{ alignSelf: 'flex-start' }} onClick={save}>Save changes</Button>
                </Stack>
              ) : <KV k="Details" v={c.description} />}
              {c.implementationNotes && <KV k={`Done${c.implementedByName ? ` by ${c.implementedByName}` : ''} ${day(c.implementedAt)}`} v={c.implementationNotes} />}
              {c.verificationNotes && <KV k={`Verification: ${label(c.verificationResult)}${c.verifiedByName ? `, ${c.verifiedByName}` : ''} ${day(c.verifiedAt)}`} v={c.verificationNotes} />}
              {c.status === 'PENDING_VERIFICATION' && (
                <EnumField label="Verification result" options={[['EFFECTIVE', 'Effective'], ['PARTIALLY_EFFECTIVE', 'Partly effective'], ['NOT_EFFECTIVE', 'Not effective (back to work)']]} value={result} onChange={setResult} sx={{ mt: 2, minWidth: 260 }} />
              )}
            </Grid>
            <Grid item xs={12} md={5}>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>History</Typography>
              <AuditTrail rows={c.audit} />
            </Grid>
          </Grid>
        )}
      </DialogContent>
      <DialogActions>
        {c && ['ASSIGNED', 'OVERDUE', 'ESCALATED'].includes(c.status) && <Button onClick={() => act(() => safetyApi.post(`/corrective-actions/${id}/start`), 'Started.')}>Start work</Button>}
        {c && ['ASSIGNED', 'IN_PROGRESS', 'OVERDUE', 'ESCALATED'].includes(c.status) && <Button variant="outlined" onClick={() => setStep('implement')}>Mark done</Button>}
        {c && c.status === 'PENDING_VERIFICATION' && <Button variant="contained" onClick={() => setStep('verify')}>Verify</Button>}
        {c && c.status === 'VERIFIED' && <Button variant="contained" color="success" onClick={() => setStep('close')}>Close action</Button>}
        <Button onClick={onClose}>{done ? 'Done' : 'Close window'}</Button>
      </DialogActions>
      <NoteDialog open={step === 'implement'} title="Mark the action done" confirm="Mark done" fieldLabel="What was done" required onClose={() => setStep(null)}
        onConfirm={(notes) => act(() => safetyApi.post(`/corrective-actions/${id}/implement`, { implementationNotes: notes }), 'Waiting for verification.')} />
      <NoteDialog open={step === 'verify'} title={`Verify: ${label(result)}`} confirm="Save verification" fieldLabel="What was checked" required onClose={() => setStep(null)}
        onConfirm={(notes) => act(() => safetyApi.post(`/corrective-actions/${id}/verify`, { result, notes }), result === 'NOT_EFFECTIVE' ? 'Sent back to the owner.' : 'Verified.')} />
      <NoteDialog open={step === 'close'} title="Close the action" confirm="Close action" fieldLabel="Closing note" onClose={() => setStep(null)}
        onConfirm={(notes) => act(() => safetyApi.post(`/corrective-actions/${id}/close`, { notes }), 'Closed.')} />
    </Dialog>
  )
}

export default function CorrectiveActionsPage() {
  const [params, setParams] = useSearchParams()
  const { lookups } = useLookups()
  const [rows, setRows] = useState(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [creating, setCreating] = useState(false)
  const filters = { status: params.get('status') || '', priority: params.get('priority') || '', sourceType: params.get('sourceType') || '', assignedToId: params.get('assignedToId') || '', locationId: params.get('locationId') || '' }
  const openId = params.get('open')
  const setFilter = (k) => (v) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }) }
  const load = useCallback(() => {
    const q = Object.fromEntries(Object.entries(filters).filter(([, v]) => v))
    safetyApi.get('/corrective-actions', q).then((r) => { setRows(r.data); setTotal(r.meta.total); setError(null) }).catch((e) => setError(errorText(e, 'Could not load corrective actions')))
  }, [JSON.stringify(filters)]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load])
  const overdue = (rows || []).filter((c) => c.overdue).length

  return (
    <SafetyPage
      title="Corrective actions"
      subtitle="Actions raised from incidents, inspection defects, observations and reviews. Each one is done by its owner, then verified and closed."
      actions={<Button variant="contained" onClick={() => setCreating(true)}>New action</Button>}
    >
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid item xs={4}><Figure label="Shown" value={total} /></Grid>
        <Grid item xs={4}><Figure label="Overdue in this list" value={overdue} color={overdue ? 'error.main' : undefined} onClick={() => setFilter('status')('OVERDUE')} /></Grid>
        <Grid item xs={4}><Figure label="Mine" value={lookups?.me ? (rows || []).filter((c) => c.assignedToId === lookups.me.id).length : 0} onClick={() => setFilter('assignedToId')(lookups?.me?.id || '')} /></Grid>
      </Grid>
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <EnumField label="Status" options={STATUSES} value={filters.status} onChange={setFilter('status')} allowAll sx={{ minWidth: 190 }} />
          <EnumField label="Priority" options={['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']} value={filters.priority} onChange={setFilter('priority')} allowAll sx={{ minWidth: 130 }} />
          <EnumField label="From" options={SOURCES} value={filters.sourceType} onChange={setFilter('sourceType')} allowAll sx={{ minWidth: 170 }} />
          <PersonField lookups={lookups} label="Owner" value={filters.assignedToId} onChange={setFilter('assignedToId')} allowNone sx={{ minWidth: 180 }} />
          <BranchField lookups={lookups} value={filters.locationId} onChange={setFilter('locationId')} allowAll sx={{ minWidth: 170 }} />
        </Stack>
      </Paper>
      <Paper variant="outlined">
        <Table size="small">
          <TableHead><TableRow><TableCell>Number</TableCell><TableCell>Action</TableCell><TableCell>From</TableCell><TableCell>Owner</TableCell><TableCell>Due</TableCell><TableCell>Priority</TableCell><TableCell>Location</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
          <TableBody>
            {(rows || []).map((c) => (
              <TableRow tabIndex={0} onKeyDown={activateOnKey} key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => setFilter('open')(c.id)}>
                <TableCell><b>{c.capaNumber}</b></TableCell>
                <TableCell sx={{ maxWidth: 360 }}>{c.title}</TableCell>
                <TableCell>{c.incident?.incidentNumber || c.inspection?.inspectionNumber || c.observation?.observationNumber || label(c.sourceType)}</TableCell>
                <TableCell>{c.assignedToName}</TableCell>
                <TableCell sx={{ color: c.overdue ? 'error.main' : undefined, fontWeight: c.overdue ? 600 : undefined }}>{day(c.dueDate)}</TableCell>
                <TableCell><StatusChip value={c.priority} /></TableCell>
                <TableCell>{c.branch?.name || 'Company-wide'}</TableCell>
                <TableCell><Stack direction="row" spacing={0.5}><StatusChip value={c.status} />{c.overdue && <StatusChip value="OVERDUE" />}</Stack></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {rows && !rows.length && <Empty>No corrective actions match these filters.</Empty>}
      </Paper>
      {openId && <Detail id={openId} lookups={lookups} onClose={() => setFilter('open')('')} onChanged={load} />}
      <CapaDialog open={creating} lookups={lookups} showBranch onClose={() => setCreating(false)} onSaved={(c) => { setNotice(`${c.capaNumber} raised.`); load() }} />
    </SafetyPage>
  )
}
