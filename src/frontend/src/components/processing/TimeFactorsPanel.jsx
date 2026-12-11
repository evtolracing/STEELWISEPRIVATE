/**
 * TimeFactorsPanel.jsx: the "Time factors" tab of Admin > Processing Recipes.
 *
 * Lets the production manager (or anyone who may change recipes) set:
 *   - material factors per grade (1.0 = mild steel)
 *   - thickness band factors
 *   - tolerance factors (standard, close, tight)
 *   - the most the three may add up to together
 *   - size factors by a piece's area in square inches (every size is in inches)
 *   - minutes per unit when a process has no recipe, and inches of cut per piece for plasma
 *   - each order-entry process's own minutes each (used when no recipe fits it)
 * Saved to the server (PUT /api/processing-recipes/time-factors and /operations/:id).
 */
import { useEffect, useState } from 'react'
import {
  Box, Paper, Typography, Button, Grid, TextField, Table, TableHead, TableBody, TableRow, TableCell,
  IconButton, Alert, Stack, CircularProgress, Divider,
} from '@mui/material'
import { Save as SaveIcon, Delete as DeleteIcon, Add as AddIcon, RestartAlt as ResetIcon } from '@mui/icons-material'
import {
  getTimeFactorsSetting, saveTimeFactors, listProcessMinutes, updateProcessMinutes,
} from '../../services/processingRecipesApi'

export default function TimeFactorsPanel({ onSaved }) {
  const [form, setForm] = useState(null)
  const [defaults, setDefaults] = useState(null)
  const [processes, setProcesses] = useState([])
  const [minutes, setMinutes] = useState({})
  const [newGrade, setNewGrade] = useState({ grade: '', factor: '1.0' })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)

  const load = async () => {
    setLoading(true)
    try {
      const [f, ops] = await Promise.all([getTimeFactorsSetting(), listProcessMinutes()])
      setForm(f.data)
      setDefaults(f.defaults)
      setProcesses(ops.data || [])
      setMinutes(Object.fromEntries((ops.data || []).map(p => [p.id, String(p.estimatedMinutes)])))
    } catch (e) {
      setMessage({ severity: 'error', text: e.message })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  if (loading) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>
  if (!form) return <Alert severity="error">{message?.text || 'The time factors could not be loaded.'}</Alert>

  const setMaterial = (grade, value) => setForm(f => ({ ...f, material: { ...f.material, [grade]: value } }))
  const removeMaterial = (grade) => setForm(f => {
    const material = { ...f.material }
    delete material[grade]
    return { ...f, material }
  })
  const setBand = (i, value) => setForm(f => ({ ...f, thicknessBands: f.thicknessBands.map((b, j) => (j === i ? { ...b, factor: value } : b)) }))
  const setSizeBand = (i, value) => setForm(f => ({ ...f, sizeBands: (f.sizeBands || defaults?.sizeBands || []).map((b, j) => (j === i ? { ...b, factor: value } : b)) }))
  const setTolerance = (k, value) => setForm(f => ({ ...f, tolerance: { ...f.tolerance, [k]: value } }))

  const addGrade = () => {
    const g = newGrade.grade.trim()
    if (!g) return
    setMaterial(g, newGrade.factor)
    setNewGrade({ grade: '', factor: '1.0' })
  }

  const save = async () => {
    setSaving(true)
    setMessage(null)
    try {
      const res = await saveTimeFactors(form)
      setForm(res.data)
      setMessage({ severity: 'success', text: 'Time factors saved. New estimates use them now.' })
      onSaved?.()
    } catch (e) {
      setMessage({ severity: 'error', text: e.message })
    } finally {
      setSaving(false)
    }
  }

  const saveMinutes = async (p) => {
    setMessage(null)
    try {
      await updateProcessMinutes(p.id, Number(minutes[p.id]))
      setProcesses(list => list.map(x => (x.id === p.id ? { ...x, estimatedMinutes: Number(minutes[p.id]) } : x)))
      setMessage({ severity: 'success', text: `${p.name}: ${minutes[p.id]} min each saved.` })
    } catch (e) {
      setMessage({ severity: 'error', text: e.message })
    }
  }

  const grades = Object.keys(form.material).filter(k => k !== 'DEFAULT').sort()

  return (
    <Stack spacing={2}>
      <Alert severity="info">
        Each run time is minutes per unit (cut, bend, hole, inch of cut, square inch or piece) times the units,
        times the material, thickness and tolerance factors below. Every size is in inches: plasma and laser are
        timed on the inches of cut around the piece, grinding on its square inches, and other work by the size factor
        of its square inches. Set-up time is not multiplied.
        The three factors together never go above the cap, so a thick, tight, stainless job is at most
        ×{form.maxCombinedFactor} the mild steel time. The shipped figures are typical service center values, not your own time studies.
      </Alert>
      {message && <Alert severity={message.severity} onClose={() => setMessage(null)}>{message.text}</Alert>}

      <Grid container spacing={2}>
        <Grid item xs={12} md={5}>
          <Paper sx={{ p: 2, borderRadius: 2 }}>
            <Typography variant="subtitle1" fontWeight={700} gutterBottom>Material factors</Typography>
            <Table size="small">
              <TableHead><TableRow><TableCell>Grade</TableCell><TableCell align="right">Factor</TableCell><TableCell /></TableRow></TableHead>
              <TableBody>
                {grades.map(g => (
                  <TableRow key={g}>
                    <TableCell>{g}</TableCell>
                    <TableCell align="right">
                      <TextField size="small" type="number" sx={{ width: 90 }} value={form.material[g]}
                        inputProps={{ 'aria-label': `Factor for ${g}`, min: 0, step: 0.05 }} onChange={e => setMaterial(g, e.target.value)} />
                    </TableCell>
                    <TableCell padding="checkbox">
                      <IconButton size="small" aria-label={`Remove ${g}`} onClick={() => removeMaterial(g)}><DeleteIcon fontSize="small" /></IconButton>
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell><em>Any other grade</em></TableCell>
                  <TableCell align="right">
                    <TextField size="small" type="number" sx={{ width: 90 }} value={form.material.DEFAULT ?? 1}
                      inputProps={{ 'aria-label': 'Factor for any other grade', min: 0, step: 0.05 }} onChange={e => setMaterial('DEFAULT', e.target.value)} />
                  </TableCell>
                  <TableCell />
                </TableRow>
                <TableRow>
                  <TableCell>
                    <TextField size="small" placeholder="New grade" value={newGrade.grade} inputProps={{ 'aria-label': 'New grade' }}
                      onChange={e => setNewGrade(n => ({ ...n, grade: e.target.value }))} />
                  </TableCell>
                  <TableCell align="right">
                    <TextField size="small" type="number" sx={{ width: 90 }} value={newGrade.factor}
                      inputProps={{ 'aria-label': 'Factor for the new grade', min: 0, step: 0.05 }} onChange={e => setNewGrade(n => ({ ...n, factor: e.target.value }))} />
                  </TableCell>
                  <TableCell padding="checkbox">
                    <IconButton size="small" aria-label="Add grade" onClick={addGrade}><AddIcon fontSize="small" /></IconButton>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Paper>
        </Grid>

        <Grid item xs={12} md={7}>
          <Stack spacing={2}>
            <Paper sx={{ p: 2, borderRadius: 2 }}>
              <Typography variant="subtitle1" fontWeight={700} gutterBottom>Thickness factors</Typography>
              <Table size="small">
                <TableHead><TableRow><TableCell>Band</TableCell><TableCell>Inches</TableCell><TableCell align="right">Factor</TableCell></TableRow></TableHead>
                <TableBody>
                  {form.thicknessBands.map((b, i) => (
                    <TableRow key={`${b.min}-${b.max}`}>
                      <TableCell>{b.label}</TableCell>
                      <TableCell>{b.min} to {b.max >= 99 ? 'and over' : `under ${b.max}`}</TableCell>
                      <TableCell align="right">
                        <TextField size="small" type="number" sx={{ width: 90 }} value={b.factor}
                          inputProps={{ 'aria-label': `Factor for ${b.label}`, min: 0, step: 0.05 }} onChange={e => setBand(i, e.target.value)} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>

            <Paper sx={{ p: 2, borderRadius: 2 }} data-testid="size-factors">
              <Typography variant="subtitle1" fontWeight={700} gutterBottom>Size factors</Typography>
              <Typography variant="body2" color="text.secondary" gutterBottom>
                For work timed per piece, cut, bend or hole: the piece's length x width in square inches. A piece with no size stated is x1.
              </Typography>
              <Table size="small">
                <TableHead><TableRow><TableCell>Band</TableCell><TableCell>Square inches</TableCell><TableCell align="right">Factor</TableCell></TableRow></TableHead>
                <TableBody>
                  {(form.sizeBands || defaults?.sizeBands || []).map((b, i, all) => (
                    <TableRow key={`${b.min}-${b.max}`}>
                      <TableCell>{b.label}</TableCell>
                      <TableCell>{Number(b.min).toLocaleString('en-US')} {i === all.length - 1 ? 'and over' : `to under ${Number(b.max).toLocaleString('en-US')}`}</TableCell>
                      <TableCell align="right">
                        <TextField size="small" type="number" sx={{ width: 90 }} value={b.factor}
                          inputProps={{ 'aria-label': `Size factor for ${b.label}`, min: 0, step: 0.05 }} onChange={e => setSizeBand(i, e.target.value)} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>

            <Paper sx={{ p: 2, borderRadius: 2 }}>
              <Typography variant="subtitle1" fontWeight={700} gutterBottom>Tolerance and limits</Typography>
              <Grid container spacing={2}>
                {Object.keys(form.tolerance).map(k => (
                  <Grid item xs={4} key={k}>
                    <TextField fullWidth size="small" type="number" label={`${k.charAt(0)}${k.slice(1).toLowerCase()} tolerance`} value={form.tolerance[k]}
                      inputProps={{ min: 0, step: 0.05 }} onChange={e => setTolerance(k, e.target.value)} />
                  </Grid>
                ))}
                <Grid item xs={4}>
                  <TextField fullWidth size="small" type="number" label="Factor cap" value={form.maxCombinedFactor}
                    inputProps={{ min: 1, step: 0.1 }} onChange={e => setForm(f => ({ ...f, maxCombinedFactor: e.target.value }))} />
                </Grid>
                <Grid item xs={4}>
                  <TextField fullWidth size="small" type="number" label="Min per unit, no recipe" value={form.noRecipeMinutesPerUnit}
                    inputProps={{ min: 0, step: 0.5 }} onChange={e => setForm(f => ({ ...f, noRecipeMinutesPerUnit: e.target.value }))} />
                </Grid>
                <Grid item xs={4}>
                  <TextField fullWidth size="small" type="number" label="Inches of cut a piece, no size" value={form.defaultCutInchesPerPiece ?? ''}
                    inputProps={{ min: 0, step: 1 }} onChange={e => setForm(f => ({ ...f, defaultCutInchesPerPiece: e.target.value }))} />
                </Grid>
              </Grid>
            </Paper>
          </Stack>
        </Grid>
      </Grid>

      <Box sx={{ display: 'flex', gap: 1 }}>
        <Button variant="contained" startIcon={saving ? <CircularProgress size={16} /> : <SaveIcon />} disabled={saving} onClick={save}>Save time factors</Button>
        <Button startIcon={<ResetIcon />} disabled={!defaults} onClick={() => setForm(defaults)}>Use the shipped figures</Button>
      </Box>

      <Divider />

      <Paper sx={{ p: 2, borderRadius: 2 }}>
        <Typography variant="subtitle1" fontWeight={700}>Minutes each, per order-entry process</Typography>
        <Typography variant="body2" color="text.secondary" gutterBottom>
          Shown next to each process at order entry, and used for the estimate when no active recipe fits the process.
        </Typography>
        <Table size="small">
          <TableHead><TableRow><TableCell>Process</TableCell><TableCell>Division</TableCell><TableCell>Counted per</TableCell><TableCell align="right">Minutes each</TableCell><TableCell /></TableRow></TableHead>
          <TableBody>
            {processes.length === 0 && (
              <TableRow><TableCell colSpan={5}><Typography variant="body2" color="text.secondary">No processes on file.</Typography></TableCell></TableRow>
            )}
            {processes.map(p => (
              <TableRow key={p.id}>
                <TableCell>{p.name} <Typography component="span" variant="caption" color="text.secondary">({p.code})</Typography></TableCell>
                <TableCell>{p.division}</TableCell>
                <TableCell>{p.priceUnit}</TableCell>
                <TableCell align="right">
                  <TextField size="small" type="number" sx={{ width: 90 }} value={minutes[p.id] ?? ''}
                    inputProps={{ 'aria-label': `Minutes each for ${p.name}`, min: 0, step: 1 }}
                    onChange={e => setMinutes(m => ({ ...m, [p.id]: e.target.value }))} />
                </TableCell>
                <TableCell padding="checkbox">
                  <Button size="small" disabled={String(p.estimatedMinutes) === String(minutes[p.id])} onClick={() => saveMinutes(p)}>Save</Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>
    </Stack>
  )
}
