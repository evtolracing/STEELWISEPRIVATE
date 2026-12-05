// Dialogs shared by the training screens: assign a course, record a completion, and add or change a course.
import { useEffect, useMemo, useState } from 'react'
import {
  Alert, Autocomplete, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem, Stack, TextField, Typography,
} from '@mui/material'
import { training } from '../../api/peopleAssets'
import { dayStamp, daysFromNow, errorText, localDay, words } from './kit'
import { SearchableTextField } from '../common/SearchableSelect'

export const CATEGORIES = ['ONBOARDING', 'LOTO', 'FORKLIFT', 'CRANE_RIGGING', 'HOT_WORK', 'ELECTRICAL', 'CONFINED_SPACE', 'CHEMICAL_HAZMAT', 'PPE', 'ERGONOMICS', 'FALL_PROTECTION', 'MACHINE_GUARDING', 'EMERGENCY_RESPONSE', 'FIRST_AID', 'SUPERVISOR', 'ANNUAL_REFRESHER', 'OTHER']
export const METHODS = ['IN_PERSON', 'VIRTUAL_LIVE', 'E_LEARNING', 'ON_THE_JOB', 'BLENDED', 'SELF_STUDY', 'EXTERNAL']
export const categoryLabel = (c) => ({ LOTO: 'Lockout/tagout', PPE: 'PPE', CHEMICAL_HAZMAT: 'Chemical and hazmat', CRANE_RIGGING: 'Crane and rigging' }[c] || words(c))

/** Assign a course to people and/or every login of some roles. */
export function AssignDialog({ open, onClose, onSaved, course: fixedCourse, person: fixedPerson }) {
  const [courses, setCourses] = useState([])
  const [people, setPeople] = useState([])
  const [courseId, setCourseId] = useState('')
  const [picked, setPicked] = useState([])
  const [roles, setRoles] = useState([])
  const [due, setDue] = useState(daysFromNow(30))
  const [notes, setNotes] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setError(null); setCourseId(fixedCourse?.id || ''); setPicked(fixedPerson ? [fixedPerson] : []); setRoles([]); setNotes(''); setDue(daysFromNow(30))
    Promise.all([training.courses(), training.people()]).then(([c, p]) => { setCourses(c); setPeople(p) }).catch((e) => setError(errorText(e, 'Could not load courses and people')))
  }, [open, fixedCourse, fixedPerson])
  const roleNames = useMemo(() => [...new Set(people.map((p) => p.role).filter(Boolean))].sort(), [people])
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const r = await training.assign({ courseId, personIds: picked.map((p) => p.id), roles, dueDate: due, notes })
      onSaved(`Assigned to ${r.assigned} ${r.assigned === 1 ? 'person' : 'people'}${r.alreadyAssigned ? `; ${r.alreadyAssigned} already had it open` : ''}`)
    } catch (e) { setError(errorText(e, 'The assignment did not save')) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Assign training</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <SearchableTextField label="Course" value={courseId} onChange={(e) => setCourseId(e.target.value)} disabled={Boolean(fixedCourse)} inputProps={{ 'aria-label': 'Course' }}>
            {(fixedCourse && !courses.length ? [fixedCourse] : courses).map((c) => <MenuItem key={c.id} value={c.id}>{c.title} ({c.code})</MenuItem>)}
          </SearchableTextField>
          <Autocomplete multiple options={people} value={picked} onChange={(_, v) => setPicked(v)} getOptionLabel={(p) => `${p.name}${p.employeeCode ? ` · ${p.employeeCode}` : ''} · ${words(p.role)}`}
            isOptionEqualToValue={(a, b) => a.id === b.id} renderInput={(params) => <TextField {...params} label="People" />} />
          <Autocomplete multiple options={roleNames} value={roles} onChange={(_, v) => setRoles(v)} getOptionLabel={words}
            renderInput={(params) => <TextField {...params} label="Everyone with these roles" helperText="The course is also marked as required for these roles." />} />
          <TextField type="date" label="Due date" value={due} onChange={(e) => setDue(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !courseId || !due || (!picked.length && !roles.length)}>Assign</Button>
      </DialogActions>
    </Dialog>
  )
}

/**
 * Record that someone finished a course. With an assignment it closes that assignment; with a
 * course and a person (a renewal, a walk-in class) it records it directly.
 */
export function CompleteDialog({ open, onClose, onSaved, assignment, course, person }) {
  const [form, setForm] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setForm({ completedAt: localDay(), score: '', instructorName: '', certificateNumber: '', notes: '' }); setError(null) } }, [open])
  const c = assignment?.course || course
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const body = { ...form, completedAt: form.completedAt ? dayStamp(form.completedAt) : undefined, score: form.score === '' ? null : Number(form.score) }
      if (assignment) await training.complete(assignment.id, body)
      else await training.recordCompletion({ ...body, courseId: course.id, personId: person.id })
      onSaved('Completion recorded')
    } catch (e) { setError(errorText(e, 'The completion did not save')) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Record completion</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" sx={{ mb: 2 }}>{c?.title} · {assignment?.personName || person?.name}</Typography>
        <Stack spacing={2}>
          <TextField type="date" label="Completed on" value={form.completedAt || ''} onChange={set('completedAt')} InputLabelProps={{ shrink: true }} />
          <TextField type="number" label={c?.passingScore ? `Score (pass is ${c.passingScore})` : 'Score (optional)'} value={form.score ?? ''} onChange={set('score')} inputProps={{ min: 0, max: 100 }} />
          <TextField label="Instructor" value={form.instructorName || ''} onChange={set('instructorName')} />
          <TextField label="Certificate number" value={form.certificateNumber || ''} onChange={set('certificateNumber')} />
          <TextField label="Notes" value={form.notes || ''} onChange={set('notes')} multiline minRows={2} />
        </Stack>
        {c?.validityMonths ? <Typography variant="caption" color="text.secondary">The certificate is good for {c.validityMonths} months.</Typography> : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.completedAt}>Save</Button>
      </DialogActions>
    </Dialog>
  )
}

const EMPTY_COURSE = { code: '', title: '', description: '', category: 'OTHER', deliveryMethod: 'IN_PERSON', durationMinutes: 60, validityMonths: 12, passingScore: '', contentUrl: '', isActive: true }
/** Add a course, or change one. */
export function CourseDialog({ open, onClose, onSaved, course }) {
  const [form, setForm] = useState(EMPTY_COURSE)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setForm(course ? { ...EMPTY_COURSE, ...course, passingScore: course.passingScore ?? '', validityMonths: course.validityMonths ?? '', description: course.description || '', contentUrl: course.contentUrl || '' } : EMPTY_COURSE); setError(null) } }, [open, course])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError(null)
    const body = {
      code: form.code, title: form.title, description: form.description, category: form.category, deliveryMethod: form.deliveryMethod,
      durationMinutes: Number(form.durationMinutes) || 60, validityMonths: form.validityMonths === '' ? null : Number(form.validityMonths),
      passingScore: form.passingScore === '' ? null : Number(form.passingScore), contentUrl: form.contentUrl, isActive: form.isActive,
    }
    try {
      if (course) await training.updateCourse(course.id, body)
      else await training.createCourse(body)
      onSaved(course ? 'Course saved' : 'Course added')
    } catch (e) { setError(errorText(e, 'The course did not save')) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{course ? 'Edit course' : 'New course'}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={2}>
          <Grid item xs={12} sm={4}><TextField fullWidth label="Code" value={form.code} onChange={set('code')} required /></Grid>
          <Grid item xs={12} sm={8}><TextField fullWidth label="Title" value={form.title} onChange={set('title')} required /></Grid>
          <Grid item xs={12}><TextField fullWidth label="Description" value={form.description} onChange={set('description')} multiline minRows={2} /></Grid>
          <Grid item xs={12} sm={6}>
            <SearchableTextField fullWidth label="Category" value={form.category} onChange={set('category')}>
              {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{categoryLabel(c)}</MenuItem>)}
            </SearchableTextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth label="Delivery" value={form.deliveryMethod} onChange={set('deliveryMethod')}>
              {METHODS.map((m) => <MenuItem key={m} value={m}>{words(m)}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={4}><TextField fullWidth type="number" label="Minutes" value={form.durationMinutes} onChange={set('durationMinutes')} /></Grid>
          <Grid item xs={4}><TextField fullWidth type="number" label="Valid for (months)" value={form.validityMonths} onChange={set('validityMonths')} helperText="Blank: never expires" /></Grid>
          <Grid item xs={4}><TextField fullWidth type="number" label="Passing score" value={form.passingScore} onChange={set('passingScore')} helperText="Blank: no test" /></Grid>
          <Grid item xs={12}><TextField fullWidth label="Course material link" value={form.contentUrl} onChange={set('contentUrl')} /></Grid>
          {course && <Grid item xs={12}><FormControlLabel control={<Checkbox checked={Boolean(form.isActive)} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} />} label="Offered (switch off to retire the course)" /></Grid>}
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.code.trim() || !form.title.trim()}>Save</Button>
      </DialogActions>
    </Dialog>
  )
}
