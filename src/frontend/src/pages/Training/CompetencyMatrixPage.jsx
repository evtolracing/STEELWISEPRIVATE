/**
 * Competency matrix: shop-floor operators against training courses and machine skills. Click a course
 * cell to assign it or record a completion; click a machine cell to set the operator's skill level.
 */
import { useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material'
import { training } from '../../api/peopleAssets'
import { day, EmptyRow, ErrorLine, errorText, isoDay, Loading, PageHeader, useLoad, useNotice, words } from '../../components/peopleAssets/kit'
import { AssignDialog, CATEGORIES, categoryLabel, CompleteDialog } from '../../components/peopleAssets/trainingDialogs'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const CELL = {
  VALID: { color: 'success', text: 'OK' }, EXPIRING: { color: 'warning', text: 'Soon' }, EXPIRED: { color: 'error', text: 'Exp' },
  OVERDUE: { color: 'error', text: 'Late' }, ASSIGNED: { color: 'info', text: 'Due' }, NONE: { color: 'default', text: '—' },
}
const LEVELS = ['NONE', 'NOVICE', 'STANDARD', 'ADVANCED', 'EXPERT']
const LEVEL_TEXT = { NOVICE: 'N', STANDARD: 'S', ADVANCED: 'A', EXPERT: 'E' }

function SkillDialog({ target, onClose, onSaved }) {
  const [level, setLevel] = useState('STANDARD')
  const [expires, setExpires] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const key = target ? `${target.row.operatorId}:${target.type.id}` : ''
  const [seen, setSeen] = useState('')
  if (target && seen !== key) { setSeen(key); setLevel(target.skill?.level || 'STANDARD'); setExpires(isoDay(target.skill?.expiresAt)); setError(null) }
  const save = async () => {
    setBusy(true); setError(null)
    try { await training.setSkill({ operatorId: target.row.operatorId, workCenterTypeId: target.type.id, skillLevel: level, expiresAt: expires || null }); onSaved('Skill saved') } catch (e) { setError(errorText(e, 'The skill did not save')) } finally { setBusy(false) }
  }
  return (
    <Dialog open={Boolean(target)} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Machine skill</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" sx={{ mb: 2 }}>{target?.row.name} · {target?.type.label}</Typography>
        <Stack spacing={2}>
          <TextField select label="Level" value={level} onChange={(e) => setLevel(e.target.value)}>
            {LEVELS.map((l) => <MenuItem key={l} value={l}>{l === 'NONE' ? 'Not qualified' : words(l)}</MenuItem>)}
          </TextField>
          {level !== 'NONE' && <TextField type="date" label="Qualification expires" value={expires} onChange={(e) => setExpires(e.target.value)} InputLabelProps={{ shrink: true }} helperText="Leave blank if it does not expire" />}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={busy}>Save</Button></DialogActions>
    </Dialog>
  )
}

export default function CompetencyMatrixPage() {
  const [locationId, setLocationId] = useState('')
  const [category, setCategory] = useState('')
  const [view, setView] = useState('courses')
  const [onlyGaps, setOnlyGaps] = useState(false)
  const { data, error, loading, reload } = useLoad(() => training.matrix({ locationId: locationId || undefined, category: category || undefined }), [locationId, category])
  const { notice, say } = useNotice()
  const [assign, setAssign] = useState(null)
  const [complete, setComplete] = useState(null)
  const [skill, setSkill] = useState(null)
  const saved = (msg) => { setAssign(null); setComplete(null); setSkill(null); say(msg); reload() }
  const rows = (data?.rows || []).filter((r) => !onlyGaps || r.gaps > 0)
  const cols = view === 'courses' ? data?.courses || [] : data?.workCenterTypes || []

  const openCourse = (row, course) => {
    const cell = row.cells[course.id]
    const person = { id: row.personId, name: row.name }
    if (cell.standing === 'NONE') setAssign({ course, person })
    else if (cell.assignmentId && ['ASSIGNED', 'OVERDUE'].includes(cell.standing)) setComplete({ assignment: { id: cell.assignmentId, course, personName: row.name } })
    else setComplete({ course, person })
  }

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader title="Competency Matrix" subtitle="Operators against safety courses and machine qualifications" />
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
          <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
            <ToggleButton value="courses">Safety courses</ToggleButton>
            <ToggleButton value="skills">Machine skills</ToggleButton>
          </ToggleButtonGroup>
          <SearchableTextField size="small" label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)} sx={{ minWidth: 220 }}>
            <MenuItem value="">All locations</MenuItem>
            {(data?.locations || []).map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
          </SearchableTextField>
          {view === 'courses' && (
            <TextField select size="small" label="Category" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 200 }}>
              <MenuItem value="">All categories</MenuItem>
              {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{categoryLabel(c)}</MenuItem>)}
            </TextField>
          )}
          {view === 'courses' && <Button variant={onlyGaps ? 'contained' : 'outlined'} onClick={() => setOnlyGaps((v) => !v)}>{onlyGaps ? 'Showing gaps only' : 'Show gaps only'}</Button>}
        </Stack>
        <Stack direction="row" spacing={1} sx={{ mt: 2 }} useFlexGap flexWrap="wrap">
          {view === 'courses'
            ? Object.entries({ VALID: 'Current', EXPIRING: 'Expires within 30 days', EXPIRED: 'Expired', OVERDUE: 'Assigned, overdue', ASSIGNED: 'Assigned', NONE: 'Not assigned' }).map(([k, t]) => <Chip key={k} size="small" color={CELL[k].color} label={`${CELL[k].text} = ${t}`} variant={k === 'NONE' ? 'outlined' : 'filled'} />)
            : Object.entries(LEVEL_TEXT).map(([k, t]) => <Chip key={k} size="small" label={`${t} = ${words(k)}`} variant="outlined" />)}
        </Stack>
      </Paper>
      <Loading on={loading} /><ErrorLine error={error} />
      {data && (
        <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: '70vh' }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell sx={{ minWidth: 200 }}>Operator</TableCell>
                {cols.map((c) => (
                  <TableCell key={c.id} align="center" sx={{ minWidth: 70, fontSize: 12 }}>
                    <Tooltip title={view === 'courses' ? `${c.title} (${c.validityMonths ? `${c.validityMonths} months` : 'no expiry'})` : c.label}><span>{view === 'courses' ? c.code : c.label}</span></Tooltip>
                  </TableCell>
                ))}
                {view === 'courses' && <TableCell align="center">Status</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length === 0 && <EmptyRow cols={cols.length + 2}>{data.rows.length ? 'Nobody has a gap.' : 'No operators on file for this location. Operators are added under Admin, Staff.'}</EmptyRow>}
              {rows.map((r) => (
                <TableRow key={r.operatorId} hover>
                  <TableCell>
                    <Typography fontWeight={600} variant="body2">{r.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.employeeCode}{r.location ? ` · ${r.location.name}` : ''}{r.workCenter ? ` · ${r.workCenter.name}` : ''}</Typography>
                  </TableCell>
                  {view === 'courses' && cols.map((c) => {
                    const cell = r.cells[c.id]
                    const look = CELL[cell.standing] || CELL.NONE
                    const tip = cell.expiresAt ? `Expires ${day(cell.expiresAt)}` : cell.dueDate ? `Due ${day(cell.dueDate)}` : cell.completedAt ? `Completed ${day(cell.completedAt)}` : 'Click to assign'
                    return (
                      <TableCell key={c.id} align="center" sx={{ p: 0.5 }}>
                        <Tooltip title={tip}><Chip size="small" clickable color={look.color} variant={cell.standing === 'NONE' ? 'outlined' : 'filled'} label={look.text} onClick={() => openCourse(r, c)} aria-label={`${r.name} ${c.code} ${cell.standing}`} /></Tooltip>
                      </TableCell>
                    )
                  })}
                  {view === 'skills' && cols.map((t) => {
                    const s = r.skills[t.id]
                    return (
                      <TableCell key={t.id} align="center" sx={{ p: 0.5 }}>
                        <Tooltip title={s ? `${words(s.level)}${s.expiresAt ? `, expires ${day(s.expiresAt)}` : ''}` : 'Not qualified: click to set'}>
                          <Chip size="small" clickable color={s ? (s.expired ? 'error' : 'primary') : 'default'} variant={s ? 'filled' : 'outlined'} label={s ? LEVEL_TEXT[s.level] : '—'} onClick={() => setSkill({ row: r, type: t, skill: s })} aria-label={`${r.name} ${t.label} skill`} />
                        </Tooltip>
                      </TableCell>
                    )
                  })}
                  {view === 'courses' && <TableCell align="center">{r.compliant ? <Chip size="small" color="success" label="Compliant" /> : <Chip size="small" color="error" label={`${r.gaps} gap${r.gaps === 1 ? '' : 's'}`} />}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <AssignDialog open={Boolean(assign)} course={assign?.course} person={assign?.person} onClose={() => setAssign(null)} onSaved={saved} />
      <CompleteDialog open={Boolean(complete)} onClose={() => setComplete(null)} onSaved={saved} {...(complete || {})} />
      <SkillDialog target={skill} onClose={() => setSkill(null)} onSaved={saved} />
      {notice}
    </Box>
  )
}
