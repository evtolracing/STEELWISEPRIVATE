/**
 * Standard processes (owner, 2026-12-10: "if the order has standard process from a template sales needs to be able to
 * select that process template and the jobs skip planning"; later that day: "jobs with plan selected by sales should
 * land in planned jobs to review then push the button to go to production. if no plan selected it should go to planning").
 *
 * A standard process is a list of steps. Each step names its process, and may name the kind of work (work center type)
 * the scheduler puts it on and the location it is done at; with none, the kind comes from the process and the location
 * is the order's. The list says, for the location chosen at the top, whether a job from each template lands in Planned
 * Jobs with nothing to fix, and if not, why: a step to review, or (when no plan can be made) New Orders. The server checks every rule (lib/templatePlan.js).
 */
import { useState, useEffect, useCallback } from 'react'
import {
  Box, Paper, Typography, Table, TableHead, TableRow, TableCell, TableBody, Button, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, MenuItem, Alert, Chip, Stack, IconButton, FormControlLabel, Switch,
} from '@mui/material'
import { Add as AddIcon, Delete as DeleteIcon, Edit as EditIcon } from '@mui/icons-material'
import { SearchableTextField } from '../common/SearchableSelect'
import { listProcessTemplates, saveProcessTemplate, listOrderProcesses } from '../../services/processingRecipesApi'
import { getWorkCenterTypes, getLocations } from '../../services/dispatchApi'

const placeName = (l) => (l ? `${l.name || l.code}${l.code && l.name !== l.code ? ` (${l.code})` : ''}` : '')
const blankStep = () => ({ processId: '', workCenterType: '', locationId: '' })

export default function StandardProcessesPanel() {
  const [rows, setRows] = useState([])
  const [processes, setProcesses] = useState([])
  const [kinds, setKinds] = useState([])
  const [locations, setLocations] = useState([])
  const [at, setAt] = useState('')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null) // { id?, name, division, isActive, steps: [{ processId, workCenterType, locationId }] }
  const [saveError, setSaveError] = useState('')

  const load = useCallback(async () => {
    try {
      const out = await listProcessTemplates({ locationId: at || undefined })
      setRows(out.data || []); setError('')
    } catch (e) { setError(e.message) }
  }, [at])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    listOrderProcesses().then((r) => setProcesses(r.data || [])).catch(() => setProcesses([]))
    getWorkCenterTypes(true).then((k) => setKinds(k || [])).catch(() => setKinds([]))
    getLocations().then((l) => { setLocations(l || []); setAt((was) => was || l?.[0]?.id || '') }).catch(() => setLocations([]))
  }, [])

  const startNew = () => { setSaveError(''); setEditing({ name: '', division: 'METALS', isActive: true, steps: [blankStep()] }) }
  const startEdit = (t) => { setSaveError(''); setEditing({ id: t.id, name: t.name, division: t.division, isActive: t.isActive, steps: t.steps.map((s) => ({ processId: s.processId, workCenterType: s.workCenterType || '', locationId: s.locationId || '' })) }) }
  const setStep = (i, k, v) => setEditing((e) => ({ ...e, steps: e.steps.map((s, j) => (j === i ? { ...s, [k]: v } : s)) }))
  const save = async () => {
    setSaveError('')
    try {
      await saveProcessTemplate(editing.id, {
        name: editing.name, division: editing.division, isActive: editing.isActive,
        steps: editing.steps.map((s) => ({ processId: s.processId, ...(s.workCenterType && { workCenterType: s.workCenterType }), ...(s.locationId && { locationId: s.locationId }) })),
      })
      setEditing(null); load()
    } catch (e) { setSaveError(e.message) }
  }

  return (
    <Paper sx={{ p: 2 }}>
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6">Standard processes</Typography>
          <Typography variant="body2" color="text.secondary">Sales picks one on an order line. Its jobs are planned from it and wait in Planned Jobs for review, then go to production at the press of a button. A line without one goes to planning.</Typography>
        </Box>
        <SearchableTextField label="Check for location" size="small" value={at} onChange={(e) => setAt(e.target.value)} sx={{ minWidth: 220 }} SelectProps={{ SelectDisplayProps: { 'data-testid': 'standard-process-location' } }}>
          {locations.map((l) => <MenuItem key={l.id} value={l.id}>{placeName(l)}</MenuItem>)}
        </SearchableTextField>
        <Button variant="contained" startIcon={<AddIcon />} onClick={startNew}>New standard process</Button>
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <Table size="small" aria-label="Standard processes">
        <TableHead><TableRow><TableCell>Name</TableCell><TableCell>Steps</TableCell><TableCell>Ready for review?</TableCell><TableCell /></TableRow></TableHead>
        <TableBody>
          {rows.map((t) => (
            <TableRow key={t.id} hover>
              <TableCell>{t.name}{!t.isActive && <Chip size="small" label="Not in use" sx={{ ml: 1 }} />}</TableCell>
              <TableCell>{t.steps.map((s, i) => `${i + 1}. ${s.processName || 'process not on file'}${s.kind ? ` on ${s.kind}` : ''}${s.locationName ? ` at ${s.locationName}` : ''}`).join(' · ')}</TableCell>
              <TableCell>{t.ready ? <Chip size="small" color="success" label="Yes" /> : <Typography variant="body2" color="warning.dark">{t.planned === false ? 'No, its jobs stay in New Orders' : 'Planned, with a step to fix'}: {t.why}</Typography>}</TableCell>
              <TableCell><IconButton aria-label={`Edit ${t.name}`} size="small" onClick={() => startEdit(t)}><EditIcon fontSize="small" /></IconButton></TableCell>
            </TableRow>
          ))}
          {!rows.length && !error && <TableRow><TableCell colSpan={4} align="center" sx={{ py: 4 }}>No standard processes yet.</TableCell></TableRow>}
        </TableBody>
      </Table>

      <Dialog open={Boolean(editing)} onClose={() => setEditing(null)} maxWidth="md" fullWidth>
        <DialogTitle>{editing?.id ? 'Edit standard process' : 'New standard process'}</DialogTitle>
        <DialogContent>
          {saveError && <Alert severity="error" sx={{ mb: 2 }}>{saveError}</Alert>}
          <Stack direction="row" spacing={2} sx={{ mt: 1, mb: 2 }}>
            <TextField label="Name" value={editing?.name || ''} onChange={(e) => setEditing((x) => ({ ...x, name: e.target.value }))} size="small" sx={{ flex: 1 }} inputProps={{ maxLength: 120 }} />
            <TextField select label="Division" value={editing?.division || 'METALS'} onChange={(e) => setEditing((x) => ({ ...x, division: e.target.value }))} size="small" sx={{ minWidth: 140 }}>
              {['METALS', 'PLASTICS'].map((d) => <MenuItem key={d} value={d}>{d}</MenuItem>)}
            </TextField>
            <FormControlLabel control={<Switch checked={editing?.isActive !== false} onChange={(e) => setEditing((x) => ({ ...x, isActive: e.target.checked }))} />} label="In use" />
          </Stack>
          {(editing?.steps || []).map((s, i) => (
            <Stack direction="row" spacing={1} key={i} sx={{ mb: 1 }} alignItems="center">
              <Chip label={i + 1} size="small" color="primary" />
              <SearchableTextField label="Process" size="small" value={s.processId} onChange={(e) => setStep(i, 'processId', e.target.value)} sx={{ flex: 2 }}>
                {processes.map((p) => <MenuItem key={p.id} value={p.id}>{p.name} ({p.code})</MenuItem>)}
              </SearchableTextField>
              <SearchableTextField label="Kind of work" size="small" value={s.workCenterType} onChange={(e) => setStep(i, 'workCenterType', e.target.value)} sx={{ flex: 1 }}>
                <MenuItem value=""><em>From the process</em></MenuItem>
                {kinds.map((k) => <MenuItem key={k.id} value={k.id}>{k.label}</MenuItem>)}
              </SearchableTextField>
              <SearchableTextField label="Done at" size="small" value={s.locationId} onChange={(e) => setStep(i, 'locationId', e.target.value)} sx={{ flex: 1 }}>
                <MenuItem value=""><em>The order&apos;s location</em></MenuItem>
                {locations.map((l) => <MenuItem key={l.id} value={l.id}>{placeName(l)}</MenuItem>)}
              </SearchableTextField>
              <IconButton aria-label={`Remove step ${i + 1}`} size="small" onClick={() => setEditing((x) => ({ ...x, steps: x.steps.filter((_, j) => j !== i) }))} disabled={(editing?.steps || []).length < 2}><DeleteIcon fontSize="small" /></IconButton>
            </Stack>
          ))}
          <Button size="small" startIcon={<AddIcon />} onClick={() => setEditing((x) => ({ ...x, steps: [...x.steps, blankStep()] }))}>Add step</Button>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditing(null)}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={!editing?.name?.trim() || (editing?.steps || []).some((s) => !s.processId)}>Save</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  )
}
