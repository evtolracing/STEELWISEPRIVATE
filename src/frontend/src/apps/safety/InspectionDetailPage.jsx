/**
 * One inspection: fill in the checklist (pass, fail or not applicable for each item), write up a defect for
 * each failed item, then complete it. The score and pass/fail are worked out by the server. Defects can
 * be resolved or turned into corrective actions.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Alert, Button, Checkbox, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material'
import {
  safetyApi, useLookups, errorText, label, day, dateTime, SafetyPage, StatusChip, NoteDialog, CapaDialog, AuditTrail, KV, Empty, EnumField,
  FormDialog,
} from './safetyCommon'

const SEVERITIES = ['MINOR', 'MODERATE', 'MAJOR', 'CRITICAL']

function DefectDialog({ open, inspection, onClose, onSaved }) {
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  useEffect(() => { if (open) { setF({ severity: 'MODERATE', description: '', questionRef: '', locationNotes: '', causedAssetOOS: false }); setError(null) } }, [open])
  const save = async () => {
    try { await safetyApi.post(`/inspections/${inspection.id}/defects`, f); onSaved(); onClose() } catch (e) { setError(errorText(e, 'The defect did not save')) }
  }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Add a defect</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <EnumField label="Checklist item" options={(inspection?.items || []).map((i) => [i.ref, `${i.ref} ${i.text}`])} value={f.questionRef} onChange={(v) => setF({ ...f, questionRef: v })} allowAll allLabel="Not on the checklist" />
          <EnumField label="Severity" options={SEVERITIES} value={f.severity} onChange={(v) => setF({ ...f, severity: v })} />
          <TextField size="small" label="What is wrong" multiline minRows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required />
          <TextField size="small" label="Where" value={f.locationNotes} onChange={(e) => setF({ ...f, locationNotes: e.target.value })} />
          <FormControlLabel control={<Checkbox checked={f.causedAssetOOS} onChange={(e) => setF({ ...f, causedAssetOOS: e.target.checked })} />} label="Equipment taken out of service" />
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button><Button variant="contained" disabled={!f.description?.trim()} onClick={save}>Add defect</Button></DialogActions>
    </FormDialog>
  )
}

function Checklist({ inspection, onDone }) {
  const editable = ['SCHEDULED', 'IN_PROGRESS', 'OVERDUE'].includes(inspection.status)
  const saved = new Map((inspection.responses || []).map((r) => [r.ref, r]))
  const [answers, setAnswers] = useState(() => Object.fromEntries(inspection.items.map((i) => [i.ref, saved.get(i.ref)?.result || ''])))
  const [notes, setNotes] = useState(() => Object.fromEntries(inspection.items.map((i) => [i.ref, saved.get(i.ref)?.note || ''])))
  const [defects, setDefects] = useState({}) // ref -> { severity, description }
  const [findings, setFindings] = useState(inspection.findings || '')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const existing = new Set(inspection.defects.map((d) => d.questionRef))
  const sections = [...new Set(inspection.items.map((i) => i.section))]
  const answered = Object.values(answers).filter(Boolean).length
  const complete = async () => {
    setBusy(true); setError(null)
    try {
      const responses = inspection.items.map((i) => ({ ref: i.ref, result: answers[i.ref], note: notes[i.ref] || null }))
      const newDefects = Object.entries(defects).filter(([ref]) => answers[ref] === 'FAIL' && !existing.has(ref)).map(([ref, d]) => ({ questionRef: ref, severity: d.severity || 'MODERATE', description: d.description }))
      await safetyApi.post(`/inspections/${inspection.id}/complete`, { responses, defects: newDefects, findings })
      onDone('Inspection completed.')
    } catch (e) { setError(errorText(e, 'The inspection did not save')) } finally { setBusy(false) }
  }
  const allPass = () => setAnswers(Object.fromEntries(inspection.items.map((i) => [i.ref, answers[i.ref] || 'PASS'])))
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="subtitle1" fontWeight={600} sx={{ flexGrow: 1 }}>Checklist</Typography>
        {editable && <Typography variant="body2" color="text.secondary" sx={{ mr: 1 }}>{answered} of {inspection.items.length} answered</Typography>}
        {editable && <Button size="small" onClick={allPass}>Mark the rest pass</Button>}
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {sections.map((s) => (
        <Stack key={s} spacing={1} sx={{ mb: 2 }}>
          <Typography variant="subtitle2">{s}</Typography>
          {inspection.items.filter((i) => i.section === s).map((i) => (
            <Stack key={i.ref} spacing={1} sx={{ borderBottom: 1, borderColor: 'divider', pb: 1 }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                <Typography variant="body2" sx={{ flex: 1 }}>{i.ref} {i.text}</Typography>
                <ToggleButtonGroup size="small" exclusive value={answers[i.ref] || null} disabled={!editable} aria-label={`Answer for ${i.ref}`}
                  onChange={(_, v) => setAnswers({ ...answers, [i.ref]: v || '' })}>
                  <ToggleButton value="PASS" color="success">Pass</ToggleButton>
                  <ToggleButton value="FAIL" color="error">Fail</ToggleButton>
                  <ToggleButton value="NA">N/A</ToggleButton>
                </ToggleButtonGroup>
              </Stack>
              {editable && (answers[i.ref] === 'FAIL') && !existing.has(i.ref) && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  <EnumField label="Defect severity" options={SEVERITIES} value={defects[i.ref]?.severity || 'MODERATE'} onChange={(v) => setDefects({ ...defects, [i.ref]: { ...defects[i.ref], severity: v } })} sx={{ minWidth: 150 }} />
                  <TextField size="small" label={`Defect found at ${i.ref}`} value={defects[i.ref]?.description || ''} onChange={(e) => setDefects({ ...defects, [i.ref]: { ...defects[i.ref], description: e.target.value } })} sx={{ flex: 1 }} required />
                </Stack>
              )}
              {editable && answers[i.ref] && answers[i.ref] !== 'FAIL' && notes[i.ref] !== undefined && (
                <TextField size="small" label="Note (optional)" value={notes[i.ref] || ''} onChange={(e) => setNotes({ ...notes, [i.ref]: e.target.value })} />
              )}
              {!editable && saved.get(i.ref)?.note && <Typography variant="caption" color="text.secondary">{saved.get(i.ref).note}</Typography>}
            </Stack>
          ))}
        </Stack>
      ))}
      {editable ? (
        <>
          <TextField fullWidth size="small" multiline minRows={2} label="Overall findings" value={findings} onChange={(e) => setFindings(e.target.value)} sx={{ mb: 2 }} />
          <Button variant="contained" disabled={busy || answered < inspection.items.length} onClick={complete}>Complete inspection</Button>
        </>
      ) : inspection.findings && <KV k="Findings" v={inspection.findings} />}
    </Paper>
  )
}

export default function InspectionDetailPage() {
  const { inspectionId } = useParams()
  const navigate = useNavigate()
  const { lookups } = useLookups()
  const [i, setI] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [cancelling, setCancelling] = useState(false)
  const [addDefect, setAddDefect] = useState(false)
  const [resolving, setResolving] = useState(null)
  const [capaFor, setCapaFor] = useState(null)
  const load = useCallback(() => {
    safetyApi.get(`/inspections/${inspectionId}`).then((x) => { setI(x); setError(null) }).catch((e) => setError(errorText(e, 'Could not load the inspection')))
  }, [inspectionId])
  useEffect(load, [load])
  const act = async (fn, msg) => { setError(null); try { await fn(); setNotice(msg); load() } catch (e) { setError(errorText(e, 'That did not save')) } }

  if (!i) return <SafetyPage title="Inspection" back="/safety/inspections">{error ? <Alert severity="error">{error}</Alert> : <Typography color="text.secondary">Loading…</Typography>}</SafetyPage>
  const open = ['SCHEDULED', 'IN_PROGRESS', 'OVERDUE'].includes(i.status)
  // The checklist starts over only when what is saved changed. A reload that saved nothing new (Start, a
  // defect resolved) must not wipe answers the inspector has already marked (D-020).
  const checklistKey = [open, (i.responses || []).map((r) => `${r.ref}=${r.result}`).join(','), (i.defects || []).length].join('|')

  return (
    <SafetyPage
      back="/safety/inspections"
      title={`${i.inspectionNumber} · ${i.template.name}`}
      actions={<>
        {i.overdue ? <StatusChip value="OVERDUE" sx={{ alignSelf: 'center' }} /> : <StatusChip value={i.status} sx={{ alignSelf: 'center' }} />}
        {['SCHEDULED', 'OVERDUE'].includes(i.status) && <Button variant="outlined" onClick={() => act(() => safetyApi.post(`/inspections/${i.id}/start`), 'Inspection started.')}>Start</Button>}
        {i.status !== 'CANCELLED' && <Button variant="outlined" onClick={() => setAddDefect(true)}>Add defect</Button>}
        {open && <Button variant="outlined" color="warning" onClick={() => setCancelling(true)}>Cancel inspection</Button>}
      </>}
    >
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Stack spacing={2}>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Grid container spacing={2}>
                <Grid item xs={6} md={3}><KV k="Location" v={i.branch?.name} /></Grid>
                <Grid item xs={6} md={3}><KV k="Equipment or area" v={i.assetNumber} /></Grid>
                <Grid item xs={6} md={3}><KV k="Scheduled" v={day(i.scheduledDate)} /></Grid>
                <Grid item xs={6} md={3}><KV k="Inspector" v={i.completedByName || i.assignedToName} /></Grid>
                {i.status === 'COMPLETED' && <Grid item xs={6} md={3}><KV k="Completed" v={dateTime(i.completedAt)} /></Grid>}
                {i.status === 'COMPLETED' && <Grid item xs={6} md={3}><KV k="Score" v={`${i.score ?? '—'}% (pass mark ${i.template.passingThreshold ?? 100}%)`} /></Grid>}
                {i.status === 'COMPLETED' && <Grid item xs={6} md={3}><KV k="Result" v={i.passed ? 'Passed' : 'Failed'} /></Grid>}
                {i.notes && <Grid item xs={12}><KV k="Notes" v={i.notes} /></Grid>}
              </Grid>
            </Paper>
            <Checklist key={checklistKey} inspection={i} onDone={(m) => { setNotice(m); load() }} />
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>Defects</Typography>
              {i.defects.length ? (
                <Table size="small">
                  <TableHead><TableRow><TableCell>Item</TableCell><TableCell>Defect</TableCell><TableCell>Severity</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
                  <TableBody>
                    {i.defects.map((d) => {
                      const capa = i.capas.find((c) => c.id === d.capaId)
                      return (
                        <TableRow key={d.id}>
                          <TableCell>{d.questionRef}</TableCell>
                          <TableCell>{d.description}{d.resolutionNotes && <Typography variant="caption" display="block" color="text.secondary">Fixed: {d.resolutionNotes}</Typography>}</TableCell>
                          <TableCell><StatusChip value={d.severity} /></TableCell>
                          <TableCell><StatusChip value={d.status} /></TableCell>
                          <TableCell align="right">
                            <Stack direction="row" spacing={1} justifyContent="flex-end">
                              {capa ? <Button size="small" onClick={() => navigate(`/safety/capa?open=${capa.id}`)}>{capa.capaNumber}</Button>
                                : d.status !== 'RESOLVED' && <Button size="small" onClick={() => setCapaFor(d)}>Raise action</Button>}
                              {d.status !== 'RESOLVED' && <Button size="small" onClick={() => setResolving(d)}>Resolve</Button>}
                            </Stack>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              ) : <Empty>No defects.</Empty>}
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
      <NoteDialog open={cancelling} title="Cancel inspection" confirm="Cancel inspection" fieldLabel="Reason" required onClose={() => setCancelling(false)}
        onConfirm={async (reason) => { await safetyApi.post(`/inspections/${i.id}/cancel`, { reason }); setNotice('Inspection cancelled.'); load() }} />
      <NoteDialog open={Boolean(resolving)} title={`Resolve defect ${resolving?.questionRef || ''}`} confirm="Resolve" fieldLabel="How it was fixed" required onClose={() => setResolving(null)}
        onConfirm={async (resolutionNotes) => { await safetyApi.patch(`/inspection-defects/${resolving.id}`, { status: 'RESOLVED', resolutionNotes }); setNotice('Defect resolved.'); load() }} />
      <DefectDialog open={addDefect} inspection={i} onClose={() => setAddDefect(false)} onSaved={() => { setNotice('Defect added.'); load() }} />
      <CapaDialog open={Boolean(capaFor)} lookups={lookups} branchId={i.locationId} path={capaFor ? `/inspection-defects/${capaFor.id}/corrective-action` : ''} title="Corrective action for the defect"
        defaults={capaFor ? { title: `${i.inspectionNumber}: ${capaFor.description}`.slice(0, 200), description: capaFor.description, priority: { CRITICAL: 'CRITICAL', MAJOR: 'HIGH', MODERATE: 'MEDIUM', MINOR: 'LOW' }[capaFor.severity] } : {}}
        onClose={() => setCapaFor(null)} onSaved={(c) => { setNotice(`${c.capaNumber} raised.`); load() }} />
    </SafetyPage>
  )
}
