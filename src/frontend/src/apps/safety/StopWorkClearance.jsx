/**
 * One stop-work: what is stopped and why, the clearance steps, evidence notes and the history. A
 * supervisor (permission safety:clear) moves it on and clears it once every step is done.
 */
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  Alert, Box, Button, Checkbox, Grid, List, ListItem, ListItemIcon, ListItemText, Paper, Stack, TextField, Typography,
} from '@mui/material'
import client from '../../api/client'
import { errorText, label, dateTime, SafetyPage, StatusChip, NoteDialog, KV, Empty, EnumField } from './safetyCommon'
import { reasonLabel, SWA_ACTIVE } from './StopWorkDashboard'

const MOVES = [['UNDER_INVESTIGATION', 'Under investigation'], ['MITIGATION_IN_PROGRESS', 'Fixing it'], ['PENDING_VERIFICATION', 'Ready to verify'], ['PENDING_APPROVAL', 'Ready for clearance'], ['ESCALATED', 'Escalated']]

export default function StopWorkClearance() {
  const { id } = useParams()
  const [e, setE] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [stepFor, setStepFor] = useState(null)
  const [moveTo, setMoveTo] = useState('')
  const [dialog, setDialog] = useState(null) // 'move' | 'approve' | 'reject'
  const [evidence, setEvidence] = useState('')
  const load = useCallback(() => {
    client.get(`/safety/stop-work/${id}`).then((r) => { setE(r.data.data); setError(null) }).catch((x) => setError(errorText(x, 'Could not load the stop-work')))
  }, [id])
  useEffect(load, [load])
  const run = async (fn, msg) => { setError(null); setNotice(null); try { const r = await fn(); setNotice(r?.data?.message || msg); load() } catch (x) { setError(errorText(x, 'That did not save')) } }

  if (!e) return <SafetyPage title="Stop-work" back="/safety/stop-work">{error ? <Alert severity="error">{error}</Alert> : <Typography color="text.secondary">Loading…</Typography>}</SafetyPage>
  const active = SWA_ACTIVE.includes(e.status)
  const steps = e.clearanceSteps || []
  const done = steps.filter((s) => s.status === 'COMPLETED' || s.status === 'SKIPPED').length
  const allDone = steps.length > 0 && done === steps.length

  return (
    <SafetyPage
      back="/safety/stop-work"
      title={`${e.eventNumber} · ${e.scopeDescription}`}
      actions={<>
        <StatusChip value={e.status} sx={{ alignSelf: 'center' }} />
        {active && <EnumField label="Move to" options={MOVES.filter(([s]) => s !== e.status)} value={moveTo} onChange={(v) => { setMoveTo(v); setDialog('move') }} sx={{ minWidth: 190 }} />}
        {active && <Button variant="contained" color="success" disabled={!allDone} onClick={() => setDialog('approve')}>Clear: work may resume</Button>}
        {active && e.status === 'PENDING_APPROVAL' && <Button variant="outlined" color="warning" onClick={() => setDialog('reject')}>Send back</Button>}
      </>}
    >
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
      {active && <Alert severity="error" sx={{ mb: 2 }}>Work is stopped. {allDone ? 'Every step is done: a supervisor can clear it.' : `${done} of ${steps.length} clearance steps done.`}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Stack spacing={2}>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Grid container spacing={2}>
                <Grid item xs={6} md={3}><KV k="Why" v={reasonLabel(e.reasonCode)} /></Grid>
                <Grid item xs={6} md={3}><KV k="Severity" v={label(e.severity)} /></Grid>
                <Grid item xs={6} md={3}><KV k="What is stopped" v={`${label(e.scopeType)}: ${e.scopeDescription}`} /></Grid>
                <Grid item xs={6} md={3}><KV k="Raised" v={`${dateTime(e.initiatedAt)}${e.initiatedByName ? ` by ${e.initiatedByName}` : ''}`} /></Grid>
                <Grid item xs={12}><KV k="What is unsafe" v={e.description} /></Grid>
                {e.immediateCause && <Grid item xs={12}><KV k="Cause" v={e.immediateCause} /></Grid>}
                {e.status === 'CLEARED' && <Grid item xs={12}><KV k={`Cleared ${dateTime(e.clearedAt)}${e.clearedByName ? ` by ${e.clearedByName}` : ''}`} v={e.clearanceNotes} /></Grid>}
              </Grid>
            </Paper>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="subtitle1" fontWeight={600}>Clearance steps</Typography>
              {steps.length ? (
                <List dense>
                  {steps.map((s) => {
                    const complete = s.status === 'COMPLETED' || s.status === 'SKIPPED'
                    return (
                      <ListItem key={s.id} secondaryAction={!complete && active ? <Button size="small" onClick={() => setStepFor(s)}>Mark done</Button> : null}>
                        <ListItemIcon><Checkbox edge="start" checked={complete} disabled tabIndex={-1} inputProps={{ 'aria-label': `Step ${s.stepNumber} ${complete ? 'done' : 'to do'}` }} /></ListItemIcon>
                        <ListItemText primary={`${s.stepNumber}. ${s.description}`} secondary={complete ? `Done ${dateTime(s.completedAt)}${s.completedByName ? ` by ${s.completedByName}` : ''}${s.notes ? ` · ${s.notes}` : ''}` : `For: ${label(s.requiredRole)}`} />
                      </ListItem>
                    )
                  })}
                </List>
              ) : <Empty>No clearance steps.</Empty>}
            </Paper>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="subtitle1" fontWeight={600}>Evidence notes</Typography>
              {(e.evidence || []).length ? (e.evidence || []).map((v) => (
                <Typography key={v.id} variant="body2" sx={{ mt: 1 }}>{dateTime(v.uploadedAt)} · {v.uploadedByName || ''}: {v.description}</Typography>
              )) : <Empty>No evidence recorded.</Empty>}
              {active && (
                <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                  <TextField size="small" fullWidth label="What was checked or photographed, and where the photo is kept" value={evidence} onChange={(x) => setEvidence(x.target.value)} />
                  <Button variant="outlined" disabled={!evidence.trim()} onClick={() => run(async () => { const r = await client.post(`/safety/stop-work/${id}/evidence`, { evidenceType: 'NOTE', description: evidence.trim() }); setEvidence(''); return r }, 'Evidence recorded.')}>Add</Button>
                </Stack>
              )}
            </Paper>
          </Stack>
        </Grid>
        <Grid item xs={12} md={4}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>History</Typography>
            {(e.auditTrail || []).map((a) => (
              <Box key={a.id} sx={{ borderLeft: 3, borderColor: 'divider', pl: 1.5, mb: 1 }}>
                <Typography variant="body2"><b>{label(a.action)}</b>{a.performedByName ? ` · ${a.performedByName}` : ''}</Typography>
                <Typography variant="caption" color="text.secondary">{dateTime(a.performedAt)} · {a.description}</Typography>
              </Box>
            ))}
          </Paper>
        </Grid>
      </Grid>
      <NoteDialog open={Boolean(stepFor)} title={`Step ${stepFor?.stepNumber || ''}: ${stepFor?.description || ''}`} confirm="Mark done" fieldLabel="What was done" required onClose={() => setStepFor(null)}
        onConfirm={async (notes) => { const r = await client.post(`/safety/stop-work/${id}/steps/${stepFor.id}/complete`, { notes }); setNotice(r.data.message); load() }} />
      <NoteDialog open={dialog === 'move'} title={`Move to: ${label(moveTo)}`} confirm="Move" onClose={() => { setDialog(null); setMoveTo('') }}
        onConfirm={async (notes) => { const r = await client.patch(`/safety/stop-work/${id}/status`, { status: moveTo, notes }); setNotice(r.data.message); setMoveTo(''); load() }} />
      <NoteDialog open={dialog === 'approve'} title="Clear the stop-work" confirm="Clear" fieldLabel="Clearance notes" required prompt="Clearing lets work resume. Every step is done." onClose={() => setDialog(null)}
        onConfirm={async (notes) => { const r = await client.post(`/safety/stop-work/${id}/clearance`, { action: 'APPROVE', notes }); setNotice(r.data.message); load() }} />
      <NoteDialog open={dialog === 'reject'} title="Send back for more work" confirm="Send back" fieldLabel="What is still missing" required onClose={() => setDialog(null)}
        onConfirm={async (notes) => { const r = await client.post(`/safety/stop-work/${id}/clearance`, { action: 'REJECT', notes }); setNotice(r.data.message); load() }} />
    </SafetyPage>
  )
}
