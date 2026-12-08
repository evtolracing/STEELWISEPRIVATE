/**
 * One permit: its conditions, the checks for its kind (locks and try-start, fire watch, atmosphere tests),
 * the sign-offs, and the steps from review to close-out. The server refuses to start work until every
 * sign-off is in and the checks pass.
 */
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  Alert, Button, Checkbox, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import {
  safetyApi, errorText, label, dateTime, SafetyPage, StatusChip, NoteDialog, AuditTrail, KV, Empty, EnumField,
  FormDialog,
} from './safetyCommon'
import { TypeFields, permitTypeLabel } from './PermitsPage'

const REL = { LOTO: 'lotoData', HOT_WORK: 'hotWorkData', ELECTRICAL: 'electricalData', CONFINED_SPACE: 'confinedSpaceData' }

function AtmosphereDialog({ open, onClose, onSave }) {
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  useEffect(() => { if (open) { setF({ oxygen: '20.9', lel: '0', h2s: '0', co: '0', testedBy: '' }); setError(null) } }, [open])
  const save = async () => { try { await onSave(f); onClose() } catch (e) { setError(errorText(e, 'The test did not save')) } }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Record an atmosphere test</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Safe: oxygen 19.5 to 23.5 %, flammable gas under 10 % LEL, H2S under 10 ppm, CO under 35 ppm.</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          {[['oxygen', 'Oxygen %'], ['lel', 'LEL %'], ['h2s', 'H2S ppm'], ['co', 'CO ppm']].map(([k, l]) => (
            <TextField key={k} size="small" type="number" label={l} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
          ))}
        </Stack>
        <TextField size="small" fullWidth sx={{ mt: 2 }} label="Tested by" value={f.testedBy || ''} onChange={(e) => setF({ ...f, testedBy: e.target.value })} />
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button><Button variant="contained" disabled={!f.oxygen} onClick={save}>Save test</Button></DialogActions>
    </FormDialog>
  )
}

export default function PermitDetailPage() {
  const { permitId } = useParams()
  const [p, setP] = useState(null)
  const [t, setT] = useState({})
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [signAs, setSignAs] = useState('')
  const [signNote, setSignNote] = useState('')
  const [reasonFor, setReasonFor] = useState(null)
  const [atmo, setAtmo] = useState(false)
  const load = useCallback(() => {
    safetyApi.get(`/permits/${permitId}`).then((x) => { setP(x); setT(x[REL[x.type]] || {}); setError(null) }).catch((e) => setError(errorText(e, 'Could not load the permit')))
  }, [permitId])
  useEffect(load, [load])
  const act = async (fn, msg) => { setError(null); setNotice(null); try { await fn(); setNotice(msg); load() } catch (e) { setError(errorText(e, 'That did not save')) } }

  if (!p) return <SafetyPage title="Permit" back="/safety/permits">{error ? <Alert severity="error">{error}</Alert> : <Typography color="text.secondary">Loading…</Typography>}</SafetyPage>
  const live = ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'ACTIVE', 'SUSPENDED'].includes(p.status)
  const signed = new Set(p.signoffs.map((s) => s.signoffType))
  const canSign = ['PENDING_REVIEW', 'APPROVED', 'ACTIVE', 'SUSPENDED'].includes(p.status)
  const signOptions = [...p.requiredSignoffs.filter((x) => !signed.has(x) || x === 'ENTRANT'), ...(p.status === 'ACTIVE' || p.status === 'SUSPENDED' ? ['CLOSEOUT'] : [])]
  const saveChecks = (extra = {}) => act(() => safetyApi.patch(`/permits/${p.id}`, { typeData: { ...t, ...extra } }), 'Checks saved.')
  const tests = p.confinedSpaceData?.atmosphereTestResults || []

  return (
    <SafetyPage
      back="/safety/permits"
      title={`${p.permitNumber} · ${p.title}`}
      actions={<>
        <StatusChip value={p.status} sx={{ alignSelf: 'center' }} />
        {p.status === 'DRAFT' && <Button variant="outlined" onClick={() => act(() => safetyApi.post(`/permits/${p.id}/submit`), 'Sent for review.')}>Send for review</Button>}
        {p.status === 'PENDING_REVIEW' && <Button variant="contained" onClick={() => act(() => safetyApi.post(`/permits/${p.id}/approve`), 'Permit approved.')}>Approve</Button>}
        {p.status === 'APPROVED' && <Button variant="contained" color="warning" onClick={() => act(() => safetyApi.post(`/permits/${p.id}/activate`), 'Work may start under this permit.')}>Start work</Button>}
        {p.status === 'ACTIVE' && <Button variant="outlined" color="warning" onClick={() => setReasonFor('suspend')}>Suspend</Button>}
        {p.status === 'SUSPENDED' && <Button variant="outlined" onClick={() => act(() => safetyApi.post(`/permits/${p.id}/resume`), 'Work resumed.')}>Resume</Button>}
        {['ACTIVE', 'SUSPENDED'].includes(p.status) && <Button variant="contained" color="success" onClick={() => act(() => safetyApi.post(`/permits/${p.id}/close`), 'Permit closed.')}>Close permit</Button>}
        {['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'SUSPENDED'].includes(p.status) && <Button variant="outlined" color="error" onClick={() => setReasonFor('cancel')}>Cancel</Button>}
      </>}
    >
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
      {p.activationProblems?.length > 0 && <Alert severity="info" sx={{ mb: 2 }}>Before work can start: {p.activationProblems.join(' ')}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Stack spacing={2}>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Grid container spacing={2}>
                <Grid item xs={6} md={3}><KV k="Kind" v={permitTypeLabel(p.type)} /></Grid>
                <Grid item xs={6} md={3}><KV k="Location" v={p.branch?.name} /></Grid>
                <Grid item xs={6} md={3}><KV k="Where" v={[p.exactLocation, p.workCenter?.name].filter(Boolean).join(' · ')} /></Grid>
                <Grid item xs={6} md={3}><KV k="Requested by" v={p.requestedByName} /></Grid>
                <Grid item xs={6} md={3}><KV k="Valid from" v={dateTime(p.validFrom)} /></Grid>
                <Grid item xs={6} md={3}><KV k="Valid to" v={dateTime(p.validTo)} /></Grid>
                {p.activatedAt && <Grid item xs={6} md={3}><KV k="Work started" v={`${dateTime(p.activatedAt)}${p.activatedByName ? `, ${p.activatedByName}` : ''}`} /></Grid>}
                {p.completedAt && <Grid item xs={6} md={3}><KV k="Closed" v={`${dateTime(p.completedAt)}${p.completedByName ? `, ${p.completedByName}` : ''}`} /></Grid>}
                {p.suspendReason && <Grid item xs={12}><KV k="Suspended because" v={p.suspendReason} /></Grid>}
                {p.cancelReason && <Grid item xs={12}><KV k="Cancelled because" v={p.cancelReason} /></Grid>}
                {p.description && <Grid item xs={12}><KV k="Description" v={p.description} /></Grid>}
                <Grid item xs={12} md={4}><KV k="Hazards" v={(p.hazardsIdentified || []).join('\n')} /></Grid>
                <Grid item xs={12} md={4}><KV k="Controls" v={(p.controlMeasures || []).join('\n')} /></Grid>
                <Grid item xs={12} md={4}><KV k="PPE" v={(p.ppeRequired || []).join('\n')} /></Grid>
                {(p.workerIds || []).length > 0 && <Grid item xs={12}><KV k="Crew" v={p.workerIds.join(', ')} /></Grid>}
              </Grid>
            </Paper>
            {REL[p.type] && (
              <Paper variant="outlined" sx={{ p: 2 }}>
                <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 2 }}>{permitTypeLabel(p.type)} checks</Typography>
                <TypeFields type={p.type} t={t} setT={setT} disabled={!live} />
                {p.type === 'LOTO' && (
                  <Stack direction="row" flexWrap="wrap" sx={{ mt: 1 }}>
                    <FormControlLabel control={<Checkbox checked={Boolean(t.tryStartCompleted)} onChange={(e) => setT({ ...t, tryStartCompleted: e.target.checked })} disabled={!live} />} label="Try-start done: zero energy confirmed" />
                    <FormControlLabel control={<Checkbox checked={Boolean(t.allLocksRemoved)} onChange={(e) => setT({ ...t, allLocksRemoved: e.target.checked })} disabled={!live} />} label="All locks removed (for close-out)" />
                  </Stack>
                )}
                {p.type === 'CONFINED_SPACE' && (
                  <>
                    <Typography variant="subtitle2" sx={{ mt: 2 }}>Atmosphere tests</Typography>
                    {tests.length ? (
                      <Table size="small">
                        <TableHead><TableRow><TableCell>When</TableCell><TableCell>O2 %</TableCell><TableCell>LEL %</TableCell><TableCell>H2S</TableCell><TableCell>CO</TableCell><TableCell>By</TableCell></TableRow></TableHead>
                        <TableBody>{tests.map((x, i) => <TableRow key={i}><TableCell>{dateTime(x.at)}</TableCell><TableCell>{x.oxygen}</TableCell><TableCell>{x.lel ?? '—'}</TableCell><TableCell>{x.h2s ?? '—'}</TableCell><TableCell>{x.co ?? '—'}</TableCell><TableCell>{x.testedBy}</TableCell></TableRow>)}</TableBody>
                      </Table>
                    ) : <Empty>No test recorded.</Empty>}
                    {live && <Button size="small" sx={{ mt: 1 }} onClick={() => setAtmo(true)}>Record test</Button>}
                  </>
                )}
                {live && <Button variant="outlined" sx={{ mt: 2 }} onClick={() => saveChecks()}>Save checks</Button>}
              </Paper>
            )}
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>Sign-offs</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Needed: {p.requiredSignoffs.map((x) => `${label(x)}${signed.has(x) ? ' (signed)' : ''}`).join(', ')}</Typography>
              {p.signoffs.length ? (
                <Table size="small">
                  <TableHead><TableRow><TableCell>As</TableCell><TableCell>Who</TableCell><TableCell>When</TableCell><TableCell>Comment</TableCell></TableRow></TableHead>
                  <TableBody>{p.signoffs.map((s) => <TableRow key={s.id}><TableCell>{label(s.signoffType)}</TableCell><TableCell>{s.userName}</TableCell><TableCell>{dateTime(s.signedAt)}</TableCell><TableCell>{s.comments}</TableCell></TableRow>)}</TableBody>
                </Table>
              ) : <Empty>No one has signed yet.</Empty>}
              {canSign && signOptions.length > 0 && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 2 }}>
                  <EnumField label="Sign as" options={signOptions} value={signAs} onChange={setSignAs} sx={{ minWidth: 200 }} />
                  <TextField size="small" label="Comment" value={signNote} onChange={(e) => setSignNote(e.target.value)} sx={{ flex: 1 }} />
                  <Button variant="contained" disabled={!signAs} onClick={() => act(async () => { await safetyApi.post(`/permits/${p.id}/signoffs`, { signoffType: signAs, comments: signNote }); setSignAs(''); setSignNote('') }, 'Signed.')}>Sign</Button>
                </Stack>
              )}
            </Paper>
          </Stack>
        </Grid>
        <Grid item xs={12} md={4}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>History</Typography>
            <AuditTrail rows={p.audit} />
          </Paper>
        </Grid>
      </Grid>
      <NoteDialog open={Boolean(reasonFor)} title={reasonFor === 'suspend' ? 'Suspend permit' : 'Cancel permit'} confirm={reasonFor === 'suspend' ? 'Suspend' : 'Cancel permit'} fieldLabel="Reason" required
        onClose={() => setReasonFor(null)} onConfirm={async (reason) => { await safetyApi.post(`/permits/${p.id}/${reasonFor}`, { reason }); setNotice(reasonFor === 'suspend' ? 'Permit suspended.' : 'Permit cancelled.'); load() }} />
      <AtmosphereDialog open={atmo} onClose={() => setAtmo(false)} onSave={async (test) => { await safetyApi.patch(`/permits/${p.id}`, { typeData: { ...t, atmosphereTestResults: [...tests, { ...test, at: new Date().toISOString() }] } }); setNotice('Atmosphere test saved.'); load() }} />
    </SafetyPage>
  )
}
