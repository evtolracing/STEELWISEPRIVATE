/**
 * One incident: what happened, triage, the investigation, injury details (which decide OSHA recordability),
 * corrective actions and the history. Closing needs a finished investigation for recordable or serious
 * cases and every corrective action verified (the server checks).
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Alert, Button, Checkbox, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, Paper, Stack, Table,
  TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import {
  safetyApi, useLookups, errorText, label, day, dateTime, dateInput, dateTimeInput, lines, SafetyPage, StatusChip, NoteDialog,
  CapaDialog, AuditTrail, KV, Empty, EnumField, PersonField,
  FormDialog,
} from './safetyCommon'
import { IncidentForm } from './IncidentsPage'
import { activateOnKey } from '../../utils/activateOnKey'

const NEXT = {
  DRAFT: [['SUBMITTED', 'Submit']],
  SUBMITTED: [['TRIAGED', 'Triage'], ['INVESTIGATING', 'Start investigation']],
  TRIAGED: [['INVESTIGATING', 'Start investigation']],
  INVESTIGATING: [['VERIFICATION', 'Send to verification']],
  CAPA_ASSIGNED: [['VERIFICATION', 'Send to verification']],
  VERIFICATION: [['CAPA_ASSIGNED', 'Back to actions']],
  REOPENED: [['INVESTIGATING', 'Investigate again']],
}
const TREATMENTS = [['FIRST_AID', 'First aid only'], ['MEDICAL_TREATMENT', 'Medical treatment beyond first aid'], ['EMERGENCY_ROOM', 'Emergency room'], ['HOSPITALIZED', 'Admitted to hospital'], ['NONE', 'No treatment']]

function EditDialog({ open, incident, lookups, onClose, onSaved }) {
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open && incident) setF({ ...incident, occurredAt: dateTimeInput(incident.occurredAt), witnesses: (incident.witnessNames || []).join('\n') })
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }))
  const save = async () => {
    setBusy(true); setError(null)
    try {
      await safetyApi.patch(`/incidents/${incident.id}`, {
        type: f.type, severity: f.severity || null, title: f.title, description: f.description, occurredAt: new Date(f.occurredAt).toISOString(),
        locationId: f.locationId, exactLocation: f.exactLocation, workCenterId: f.workCenterId || null, affectedPersonName: f.affectedPersonName,
        affectedPersonType: f.affectedPersonType || null, affectedPersonCompany: f.affectedPersonCompany, immediateActions: f.immediateActions, witnessNames: lines(f.witnesses),
        estimatedCost: f.estimatedCost === '' ? null : f.estimatedCost,
      })
      onSaved(); onClose()
    } catch (e) { setError(errorText(e, 'The changes did not save')) } finally { setBusy(false) }
  }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Edit {incident?.incidentNumber}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <IncidentForm f={f} set={set} lookups={lookups} />
        <TextField size="small" type="number" label="Estimated cost ($)" sx={{ mt: 2 }} value={f.estimatedCost ?? ''} onChange={set('estimatedCost')} inputProps={{ min: 0 }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy} onClick={save}>Save changes</Button>
      </DialogActions>
    </FormDialog>
  )
}

function Investigation({ incident, lookups, onSaved }) {
  const inv = incident.investigation
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)
  useEffect(() => {
    setF({
      leadInvestigatorId: inv?.leadInvestigatorId || lookups?.me?.id || '', dueDate: dateInput(inv?.dueDate || new Date(Date.now() + 14 * 86400000)),
      methodology: inv?.methodology || '5 Whys', rootCauseDescription: inv?.rootCauseDescription || '', whys: (inv?.fiveWhysAnalysis || []).join('\n'),
      factors: (inv?.contributingFactors || []).join('\n'), findings: inv?.findings?.summary || '', lessonsLearned: inv?.lessonsLearned || '',
    })
  }, [inv?.id, inv?.updatedAt, lookups?.me?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }))
  const closed = incident.status === 'CLOSED'
  const save = async (complete) => {
    setError(null); setMsg(null)
    try {
      await safetyApi.put(`/incidents/${incident.id}/investigation`, {
        leadInvestigatorId: f.leadInvestigatorId, dueDate: f.dueDate ? new Date(`${f.dueDate}T17:00:00`).toISOString() : undefined, methodology: f.methodology,
        rootCauseDescription: f.rootCauseDescription, fiveWhys: lines(f.whys), contributingFactors: lines(f.factors), findings: f.findings, lessonsLearned: f.lessonsLearned,
        ...(complete !== undefined && { complete }),
      })
      setMsg(complete ? 'Investigation finished.' : 'Investigation saved.'); onSaved()
    } catch (e) { setError(errorText(e, 'The investigation did not save')) }
  }
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="subtitle1" fontWeight={600} sx={{ flexGrow: 1 }}>Investigation</Typography>
        {inv?.completedAt ? <StatusChip value="COMPLETED" text={`Finished ${day(inv.completedAt)}${inv.signoffUserName ? ` by ${inv.signoffUserName}` : ''}`} /> : inv ? <StatusChip value="IN_PROGRESS" text={`Due ${day(inv.dueDate)}`} /> : <StatusChip value="DRAFT" text="Not started" />}
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {msg && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMsg(null)}>{msg}</Alert>}
      <Stack spacing={2}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <PersonField lookups={lookups} label="Lead investigator" value={f.leadInvestigatorId} onChange={set('leadInvestigatorId')} branchId={incident.locationId} sx={{ minWidth: 220 }} disabled={closed} />
          <TextField size="small" type="date" label="Due" InputLabelProps={{ shrink: true }} value={f.dueDate || ''} onChange={set('dueDate')} disabled={closed} />
          <EnumField label="Method" options={[['5 Whys', '5 Whys'], ['Fishbone', 'Fishbone'], ['Timeline', 'Timeline'], ['Root cause tree', 'Root cause tree']]} value={f.methodology} onChange={set('methodology')} sx={{ minWidth: 150 }} disabled={closed} />
        </Stack>
        <TextField size="small" label="Why? Why? Why? (one answer per line)" multiline minRows={3} value={f.whys || ''} onChange={set('whys')} disabled={closed} />
        <TextField size="small" label="Root cause" multiline minRows={2} value={f.rootCauseDescription || ''} onChange={set('rootCauseDescription')} disabled={closed} />
        <TextField size="small" label="Contributing factors (one per line)" multiline minRows={2} value={f.factors || ''} onChange={set('factors')} disabled={closed} />
        <TextField size="small" label="Findings" multiline minRows={2} value={f.findings || ''} onChange={set('findings')} disabled={closed} />
        <TextField size="small" label="Lessons learned" multiline minRows={1} value={f.lessonsLearned || ''} onChange={set('lessonsLearned')} disabled={closed} />
        {!closed && (
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" onClick={() => save()}>Save investigation</Button>
            {inv?.completedAt ? <Button onClick={() => save(false)}>Reopen investigation</Button> : <Button variant="contained" onClick={() => save(true)} disabled={!String(f.rootCauseDescription || '').trim()}>Finish investigation</Button>}
          </Stack>
        )}
      </Stack>
    </Paper>
  )
}

function Injury({ incident, onSaved }) {
  const d = incident.injuryDetails
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)
  useEffect(() => {
    setF({
      bodyParts: (d?.bodyPartAffected || []).join(', '), nature: (d?.injuryNature || []).join(', '), treatmentType: d?.treatmentType || 'FIRST_AID', treatedOnsite: d?.treatedOnsite ?? true,
      medicalFacility: d?.medicalFacility || '', physicianName: d?.physicianName || '', restrictionsNotes: d?.restrictionsNotes || '', returnToWorkDate: dateInput(d?.returnToWorkDate),
      hospitalizedOvernight: Boolean(d?.hospitalizedOvernight), daysAwayFromWork: incident.daysAwayFromWork ?? 0, daysRestricted: incident.daysRestricted ?? 0, lostConsciousness: false,
    })
  }, [d?.id, d?.updatedAt, incident.daysAwayFromWork, incident.daysRestricted]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? (v.target.type === 'checkbox' ? v.target.checked : v.target.value) : v }))
  const closed = incident.status === 'CLOSED'
  const save = async () => {
    setError(null); setMsg(null)
    try {
      const r = await safetyApi.put(`/incidents/${incident.id}/injury`, {
        ...f, bodyPartAffected: f.bodyParts.split(',').map((x) => x.trim()).filter(Boolean), injuryNature: f.nature.split(',').map((x) => x.trim()).filter(Boolean),
        returnToWorkDate: f.returnToWorkDate ? new Date(`${f.returnToWorkDate}T07:00:00`).toISOString() : null,
      })
      setMsg(r.recordable ? `Saved. This is an OSHA recordable case (${label(r.classification)}).` : 'Saved. Not OSHA recordable (first aid only).'); onSaved()
    } catch (e) { setError(errorText(e, 'The injury details did not save')) }
  }
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="subtitle1" fontWeight={600} sx={{ flexGrow: 1 }}>Injury and OSHA</Typography>
        {incident.oshaRecordable != null && <StatusChip value={incident.oshaRecordable ? 'HIGH' : 'COMPLETED'} text={incident.oshaRecordable ? `OSHA recordable: ${label(incident.oshaClassification)}` : 'Not recordable'} />}
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {msg && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMsg(null)}>{msg}</Alert>}
      <Stack spacing={2}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField size="small" label="Body parts (comma separated)" value={f.bodyParts || ''} onChange={set('bodyParts')} sx={{ flex: 1 }} disabled={closed} />
          <TextField size="small" label="Nature (cut, strain, burn...)" value={f.nature || ''} onChange={set('nature')} sx={{ flex: 1 }} disabled={closed} />
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <EnumField label="Treatment" options={TREATMENTS} value={f.treatmentType} onChange={set('treatmentType')} sx={{ minWidth: 260 }} disabled={closed} />
          <TextField size="small" label="Clinic or hospital" value={f.medicalFacility || ''} onChange={set('medicalFacility')} sx={{ flex: 1 }} disabled={closed} />
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField size="small" type="number" label="Days away from work" value={f.daysAwayFromWork ?? 0} onChange={set('daysAwayFromWork')} inputProps={{ min: 0 }} disabled={closed} />
          <TextField size="small" type="number" label="Days restricted or transferred" value={f.daysRestricted ?? 0} onChange={set('daysRestricted')} inputProps={{ min: 0 }} disabled={closed} />
          <TextField size="small" type="date" label="Back to full duty" InputLabelProps={{ shrink: true }} value={f.returnToWorkDate || ''} onChange={set('returnToWorkDate')} disabled={closed} />
        </Stack>
        <TextField size="small" label="Restrictions" value={f.restrictionsNotes || ''} onChange={set('restrictionsNotes')} disabled={closed} />
        <Stack direction="row" flexWrap="wrap">
          <FormControlLabel control={<Checkbox checked={Boolean(f.treatedOnsite)} onChange={set('treatedOnsite')} disabled={closed} />} label="Treated on site" />
          <FormControlLabel control={<Checkbox checked={Boolean(f.hospitalizedOvernight)} onChange={set('hospitalizedOvernight')} disabled={closed} />} label="Kept in hospital overnight" />
          <FormControlLabel control={<Checkbox checked={Boolean(f.lostConsciousness)} onChange={set('lostConsciousness')} disabled={closed} />} label="Lost consciousness" />
        </Stack>
        {!closed && <Button variant="outlined" sx={{ alignSelf: 'flex-start' }} onClick={save}>Save injury details</Button>}
      </Stack>
    </Paper>
  )
}

export default function IncidentDetailPage() {
  const { incidentId } = useParams()
  const navigate = useNavigate()
  const { lookups } = useLookups()
  const [i, setI] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [editing, setEditing] = useState(false)
  const [step, setStep] = useState(null) // { to, title }
  const [capaOpen, setCapaOpen] = useState(false)
  const load = useCallback(() => {
    safetyApi.get(`/incidents/${incidentId}`).then((x) => { setI(x); setError(null) }).catch((e) => setError(errorText(e, 'Could not load the incident')))
  }, [incidentId])
  useEffect(load, [load])

  const move = async (to, notes) => {
    const path = to === 'CLOSED' ? 'close' : to === 'REOPENED' ? 'reopen' : 'status'
    await safetyApi.post(`/incidents/${i.id}/${path}`, { status: to, notes })
    setNotice(`${i.incidentNumber} is now ${label(to).toLowerCase()}.`); load()
  }

  if (!i) return <SafetyPage title="Incident" back="/safety/incidents">{error ? <Alert severity="error">{error}</Alert> : <Typography color="text.secondary">Loading…</Typography>}</SafetyPage>
  const closed = i.status === 'CLOSED'
  const injury = ['INJURY', 'ILLNESS'].includes(i.type)

  return (
    <SafetyPage
      back="/safety/incidents"
      title={`${i.incidentNumber} · ${i.title || label(i.type)}`}
      actions={<>
        <StatusChip value={i.status} sx={{ alignSelf: 'center' }} />
        {!closed && <Button variant="outlined" onClick={() => setEditing(true)}>Edit</Button>}
        {(NEXT[i.status] || []).map(([to, text]) => <Button key={to} variant="outlined" onClick={() => setStep({ to, title: text })}>{text}</Button>)}
        {!closed && <Button variant="outlined" onClick={() => setCapaOpen(true)}>Raise corrective action</Button>}
        {!closed && <Button variant="contained" color="success" onClick={() => setStep({ to: 'CLOSED', title: 'Close incident' })} disabled={i.closeProblems?.length > 0}>Close incident</Button>}
        {closed && <Button variant="outlined" color="warning" onClick={() => setStep({ to: 'REOPENED', title: 'Reopen incident' })}>Reopen</Button>}
      </>}
    >
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
      {!closed && i.closeProblems?.length > 0 && <Alert severity="info" sx={{ mb: 2 }}>Before this can close: {i.closeProblems.join(' ')}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Stack spacing={2}>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Grid container spacing={2}>
                <Grid item xs={6} md={3}><KV k="Kind" v={label(i.type)} /></Grid>
                <Grid item xs={6} md={3}><KV k="Severity" v={label(i.severity)} /></Grid>
                <Grid item xs={6} md={3}><KV k="When" v={dateTime(i.occurredAt)} /></Grid>
                <Grid item xs={6} md={3}><KV k="Reported" v={`${dateTime(i.reportedAt)}${i.reportedByName ? ` by ${i.reportedByName}` : ''}`} /></Grid>
                <Grid item xs={6} md={3}><KV k="Location" v={i.branch?.name} /></Grid>
                <Grid item xs={6} md={3}><KV k="Where" v={[i.exactLocation, i.workCenter?.name].filter(Boolean).join(' · ')} /></Grid>
                <Grid item xs={6} md={3}><KV k="Person involved" v={[i.affectedPersonName, i.affectedPersonType && label(i.affectedPersonType), i.affectedPersonCompany].filter(Boolean).join(', ')} /></Grid>
                <Grid item xs={6} md={3}><KV k="Estimated cost" v={i.estimatedCost != null ? `$${Number(i.estimatedCost).toLocaleString()}` : null} /></Grid>
                <Grid item xs={12}><KV k="What happened" v={i.description} /></Grid>
                <Grid item xs={12} md={6}><KV k="Done right away" v={i.immediateActions} /></Grid>
                <Grid item xs={12} md={6}><KV k="Witnesses" v={(i.witnessNames || []).join(', ')} /></Grid>
                {i.triageNotes && <Grid item xs={12}><KV k={`Triage${i.triagedByName ? ` by ${i.triagedByName}` : ''}`} v={i.triageNotes} /></Grid>}
                {i.reopenReason && <Grid item xs={12}><KV k={`Reopened ${day(i.reopenedAt)}`} v={i.reopenReason} /></Grid>}
                {closed && <Grid item xs={12}><KV k={`Closed ${day(i.closedAt)}${i.closedByName ? ` by ${i.closedByName}` : ''}`} v={i.closureNotes} /></Grid>}
              </Grid>
            </Paper>
            {injury && <Injury incident={i} onSaved={load} />}
            <Investigation incident={i} lookups={lookups} onSaved={load} />
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>Corrective actions</Typography>
              {i.capas.length ? (
                <Table size="small">
                  <TableHead><TableRow><TableCell>Number</TableCell><TableCell>Action</TableCell><TableCell>Owner</TableCell><TableCell>Due</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                  <TableBody>
                    {i.capas.map((c) => (
                      <TableRow tabIndex={0} onKeyDown={activateOnKey} key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/safety/capa?open=${c.id}`)}>
                        <TableCell>{c.capaNumber}</TableCell><TableCell>{c.title}</TableCell><TableCell>{c.assignedToName}</TableCell><TableCell>{day(c.dueDate)}</TableCell><TableCell><StatusChip value={c.status} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : <Empty>No corrective action raised yet.</Empty>}
            </Paper>
          </Stack>
        </Grid>
        <Grid item xs={12} md={4}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>History</Typography>
            <AuditTrail rows={i.audit} />
          </Paper>
        </Grid>
      </Grid>
      <EditDialog open={editing} incident={i} lookups={lookups} onClose={() => setEditing(false)} onSaved={load} />
      <NoteDialog
        open={Boolean(step)} title={step?.title} confirm={step?.title}
        required={step?.to === 'REOPENED'} fieldLabel={step?.to === 'REOPENED' ? 'Why it is reopened' : step?.to === 'TRIAGED' ? 'Triage notes' : 'Notes'}
        prompt={step?.to === 'CLOSED' ? 'Closing records that the investigation is done and every corrective action is verified.' : undefined}
        onClose={() => setStep(null)} onConfirm={(notes) => move(step.to, notes)}
      />
      <CapaDialog open={capaOpen} lookups={lookups} branchId={i.locationId} path={`/incidents/${i.id}/corrective-actions`} title={`Corrective action for ${i.incidentNumber}`}
        defaults={{ priority: i.oshaRecordable ? 'HIGH' : 'MEDIUM' }} onClose={() => setCapaOpen(false)} onSaved={(c) => { setNotice(`${c.capaNumber} raised.`); load() }} />
    </SafetyPage>
  )
}
