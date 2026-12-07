/**
 * Safety training: the courses (lockout, forklift, crane and rigging, hot work, confined space...), who is
 * assigned what, and completions. A completion with a test needs the pass mark; a course with a validity
 * period expires and shows up again for retraining.
 */
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Alert, Button, Checkbox, DialogActions, DialogContent, DialogTitle, Grid, ListItemText, MenuItem, Paper, Stack, Tab, Table,
  TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material'
import {
  safetyApi, useLookups, forgetLookups, useRequestKey, errorText, label, day, dateInput, inDays, SafetyPage, Empty, StatusChip, EnumField,
  PersonField, Figure, NoteDialog,
  FormDialog,
} from './safetyCommon'
import { activateOnKey } from '../../utils/activateOnKey'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const CATEGORIES = ['ONBOARDING', 'LOTO', 'FORKLIFT', 'CRANE_RIGGING', 'HOT_WORK', 'ELECTRICAL', 'CONFINED_SPACE', 'CHEMICAL_HAZMAT', 'PPE', 'ERGONOMICS', 'FALL_PROTECTION', 'MACHINE_GUARDING', 'EMERGENCY_RESPONSE', 'FIRST_AID', 'SUPERVISOR', 'ANNUAL_REFRESHER', 'OTHER']
const DELIVERY = ['IN_PERSON', 'VIRTUAL_LIVE', 'E_LEARNING', 'ON_THE_JOB', 'BLENDED', 'SELF_STUDY', 'EXTERNAL']

function AssignDialog({ open, lookups, courses, onClose, onSaved }) {
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [key, renewKey] = useRequestKey()
  useEffect(() => { if (open) { setF({ courseId: courses[0]?.id || '', userIds: [], dueDate: dateInput(inDays(30)), notes: '' }); setError(null); renewKey() } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const people = lookups?.people || []
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const r = await safetyApi.post('/training/assignments', { ...f, dueDate: new Date(`${f.dueDate}T17:00:00`).toISOString() }, key)
      onSaved(r); onClose()
    } catch (e) { setError(errorText(e, 'The training did not save')) } finally { setBusy(false) }
  }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Assign training</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <EnumField label="Course" options={courses.filter((c) => c.isActive).map((c) => [c.id, `${c.title} (${c.code})`])} value={f.courseId} onChange={(v) => setF({ ...f, courseId: v })} />
          <SearchableTextField size="small" label="People" SelectProps={{ multiple: true, renderValue: (ids) => ids.map((id) => people.find((p) => p.id === id)?.name).join(', ') }} value={f.userIds || []} onChange={(e) => setF({ ...f, userIds: e.target.value })}>
            {people.map((p) => (
              <MenuItem key={p.id} value={p.id}><Checkbox size="small" checked={(f.userIds || []).includes(p.id)} /><ListItemText primary={p.name} secondary={p.title || label(p.role)} /></MenuItem>
            ))}
          </SearchableTextField>
          <TextField size="small" type="date" label="Due" InputLabelProps={{ shrink: true }} value={f.dueDate || ''} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
          <TextField size="small" label="Notes" value={f.notes || ''} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || !f.courseId || !(f.userIds || []).length || !f.dueDate} onClick={save}>Assign</Button>
      </DialogActions>
    </FormDialog>
  )
}

function CompleteDialog({ open, assignment, onClose, onSaved }) {
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  useEffect(() => { if (open) { setF({ completedAt: dateInput(new Date()), score: '', instructorName: '', certificateNumber: '', notes: '' }); setError(null) } }, [open])
  if (!assignment) return null
  const needsScore = assignment.course.passingScore != null
  const save = async () => {
    try {
      // Midday on the chosen day, or now when that is still ahead (a completion recorded this morning).
      const at = new Date(`${f.completedAt}T12:00:00`)
      const r = await safetyApi.post(`/training/assignments/${assignment.id}/complete`, { ...f, completedAt: (at > new Date() ? new Date() : at).toISOString(), score: f.score === '' ? null : Number(f.score) })
      onSaved(r); onClose()
    } catch (e) { setError(errorText(e, 'The completion did not save')) }
  }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Record completion</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" sx={{ mb: 2 }}>{assignment.userName}: {assignment.course.title}{needsScore ? ` (pass mark ${assignment.course.passingScore})` : ''}</Typography>
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" type="date" label="Completed on" InputLabelProps={{ shrink: true }} value={f.completedAt || ''} onChange={(e) => setF({ ...f, completedAt: e.target.value })} />
            {needsScore && <TextField size="small" type="number" label="Test score" value={f.score} onChange={(e) => setF({ ...f, score: e.target.value })} required />}
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Instructor or evaluator" value={f.instructorName} onChange={(e) => setF({ ...f, instructorName: e.target.value })} sx={{ flex: 1 }} />
            <TextField size="small" label="Certificate number" value={f.certificateNumber} onChange={(e) => setF({ ...f, certificateNumber: e.target.value })} />
          </Stack>
          <TextField size="small" label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={!f.completedAt || (needsScore && f.score === '')} onClick={save}>Save completion</Button>
      </DialogActions>
    </FormDialog>
  )
}

function CourseDialog({ open, onClose, onSaved }) {
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  const [key, renewKey] = useRequestKey()
  useEffect(() => { if (open) { setF({ code: '', title: '', category: 'OTHER', deliveryMethod: 'IN_PERSON', durationMinutes: 60, validityMonths: 12, passingScore: '', description: '' }); setError(null); renewKey() } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => { try { const c = await safetyApi.post('/training/courses', f, key); onSaved(c); onClose() } catch (e) { setError(errorText(e, 'The course did not save')) } }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New course</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Code" value={f.code || ''} onChange={(e) => setF({ ...f, code: e.target.value })} required />
            <TextField size="small" label="Title" value={f.title || ''} onChange={(e) => setF({ ...f, title: e.target.value })} sx={{ flex: 1 }} required />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <EnumField label="Category" options={CATEGORIES} value={f.category} onChange={(v) => setF({ ...f, category: v })} sx={{ minWidth: 180 }} />
            <EnumField label="Delivery" options={DELIVERY} value={f.deliveryMethod} onChange={(v) => setF({ ...f, deliveryMethod: v })} sx={{ minWidth: 160 }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" type="number" label="Minutes" value={f.durationMinutes} onChange={(e) => setF({ ...f, durationMinutes: e.target.value })} />
            <TextField size="small" type="number" label="Valid for (months, empty = never expires)" value={f.validityMonths ?? ''} onChange={(e) => setF({ ...f, validityMonths: e.target.value })} />
            <TextField size="small" type="number" label="Pass mark (empty = no test)" value={f.passingScore} onChange={(e) => setF({ ...f, passingScore: e.target.value })} />
          </Stack>
          <TextField size="small" label="Description" multiline value={f.description || ''} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button><Button variant="contained" disabled={!f.code?.trim() || !f.title?.trim()} onClick={save}>Save course</Button></DialogActions>
    </FormDialog>
  )
}

export default function TrainingPage() {
  const [params, setParams] = useSearchParams()
  const { lookups, reloadLookups } = useLookups()
  const [rows, setRows] = useState(null)
  const [courses, setCourses] = useState([])
  const [summary, setSummary] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [assigning, setAssigning] = useState(false)
  const [completing, setCompleting] = useState(null)
  const [cancelling, setCancelling] = useState(null)
  const [newCourse, setNewCourse] = useState(false)
  const tab = params.get('tab') || 'records'
  const filters = { status: params.get('status') || '', courseId: params.get('courseId') || '', userId: params.get('userId') || '' }
  const setFilter = (k) => (v) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }) }
  const load = useCallback(() => {
    const q = Object.fromEntries(Object.entries(filters).filter(([, v]) => v))
    safetyApi.get('/training/assignments', q).then((r) => { setRows(r.data); setError(null) }).catch((e) => setError(errorText(e, 'Could not load training records')))
    safetyApi.get('/training/courses').then((r) => setCourses(r.data)).catch(() => {})
    safetyApi.get('/training/summary').then(setSummary).catch(() => {})
  }, [params.toString()]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load])

  return (
    <SafetyPage
      title="Safety training"
      subtitle="Who must take which course, who is overdue, and whose qualification runs out soon."
      actions={<>
        <Button variant="outlined" onClick={() => setNewCourse(true)}>New course</Button>
        <Button variant="contained" onClick={() => setAssigning(true)} disabled={!courses.length}>Assign training</Button>
      </>}
    >
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
      {summary && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={6} md={3}><Figure label="Current (completed, not expired)" value={summary.complianceRate == null ? '—' : `${summary.complianceRate}%`} note={`${summary.current} of ${summary.assignments} assignments`} /></Grid>
          <Grid item xs={6} md={3}><Figure label="Overdue" value={summary.overdue} color={summary.overdue ? 'error.main' : undefined} onClick={() => setFilter('status')('OVERDUE')} /></Grid>
          <Grid item xs={6} md={3}><Figure label="Expiring in 30 days" value={summary.expiringIn30} color={summary.expiringIn30 ? 'warning.main' : undefined} /></Grid>
          <Grid item xs={6} md={3}><Figure label="Expired" value={summary.expired} /></Grid>
        </Grid>
      )}
      <Tabs value={tab} onChange={(_, v) => setFilter('tab')(v === 'records' ? '' : v)} sx={{ mb: 2 }}>
        <Tab value="records" label="Assignments" />
        <Tab value="courses" label={`Courses (${courses.length})`} />
      </Tabs>
      {tab === 'records' ? (
        <>
          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
              <EnumField label="Status" options={[['OPEN', 'Not done yet'], ['OVERDUE', 'Overdue'], ['COMPLETED', 'Completed'], ['CANCELLED', 'Cancelled'], ['WAIVED', 'Waived']]} value={filters.status} onChange={setFilter('status')} allowAll sx={{ minWidth: 160 }} />
              <EnumField label="Course" options={courses.map((c) => [c.id, c.title])} value={filters.courseId} onChange={setFilter('courseId')} allowAll sx={{ minWidth: 240 }} />
              <PersonField lookups={lookups} label="Person" value={filters.userId} onChange={setFilter('userId')} allowNone sx={{ minWidth: 200 }} />
            </Stack>
          </Paper>
          <Paper variant="outlined">
            <Table size="small">
              <TableHead><TableRow><TableCell>Person</TableCell><TableCell>Course</TableCell><TableCell>Due</TableCell><TableCell>Completed</TableCell><TableCell>Expires</TableCell><TableCell>Score</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
              <TableBody>
                {(rows || []).map((a) => (
                  <TableRow key={a.id}>
                    <TableCell>{a.userName}</TableCell>
                    <TableCell>{a.course.title}</TableCell>
                    <TableCell sx={{ color: a.overdue ? 'error.main' : undefined }}>{day(a.dueDate)}</TableCell>
                    <TableCell>{day(a.completion?.completedAt)}</TableCell>
                    <TableCell sx={{ color: a.expired ? 'error.main' : a.expiringSoon ? 'warning.main' : undefined }}>{a.completion?.expiresAt ? day(a.completion.expiresAt) : a.completion ? 'Does not expire' : ''}</TableCell>
                    <TableCell>{a.completion?.score ?? ''}</TableCell>
                    <TableCell><Stack direction="row" spacing={0.5}><StatusChip value={a.status} />{a.overdue && <StatusChip value="OVERDUE" />}</Stack></TableCell>
                    <TableCell align="right">
                      {['ASSIGNED', 'IN_PROGRESS', 'OVERDUE', 'ESCALATED'].includes(a.status) && (
                        <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                          <Button size="small" onClick={() => setCompleting(a)}>Record completion</Button>
                          <Button size="small" color="inherit" onClick={() => setCancelling(a)}>Cancel</Button>
                        </Stack>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {rows && !rows.length && <Empty>No training records match these filters.</Empty>}
          </Paper>
        </>
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead><TableRow><TableCell>Code</TableCell><TableCell>Course</TableCell><TableCell>Category</TableCell><TableCell>Delivery</TableCell><TableCell>Length</TableCell><TableCell>Valid for</TableCell><TableCell>Pass mark</TableCell><TableCell>Assigned / completed</TableCell></TableRow></TableHead>
            <TableBody>
              {courses.map((c) => (
                <TableRow tabIndex={0} onKeyDown={activateOnKey} key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => { const p = new URLSearchParams(); p.set('courseId', c.id); setParams(p) }}>
                  <TableCell>{c.code}</TableCell><TableCell>{c.title}</TableCell><TableCell>{label(c.category)}</TableCell><TableCell>{label(c.deliveryMethod)}</TableCell>
                  <TableCell>{c.durationMinutes} min</TableCell><TableCell>{c.validityMonths ? `${c.validityMonths} months` : 'Does not expire'}</TableCell><TableCell>{c.passingScore ?? 'No test'}</TableCell>
                  <TableCell>{c._count?.assignments || 0} / {c._count?.completions || 0}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!courses.length && <Empty>No courses yet. Add one with New course.</Empty>}
        </Paper>
      )}
      <AssignDialog open={assigning} lookups={lookups} courses={courses} onClose={() => setAssigning(false)} onSaved={(r) => { setNotice(`${r.created} assigned${r.skipped ? `, ${r.skipped} already had it open` : ''}.`); load() }} />
      <CompleteDialog open={Boolean(completing)} assignment={completing} onClose={() => setCompleting(null)} onSaved={(r) => { setNotice(r.passed === false ? 'Score below the pass mark: the training stays open.' : 'Completion recorded.'); load() }} />
      <NoteDialog open={Boolean(cancelling)} title="Cancel this training" confirm="Cancel training" fieldLabel="Reason" required onClose={() => setCancelling(null)}
        onConfirm={async (reason) => { await safetyApi.post(`/training/assignments/${cancelling.id}/cancel`, { reason }); setNotice('Training cancelled.'); load() }} />
      <CourseDialog open={newCourse} onClose={() => setNewCourse(false)} onSaved={(c) => { setNotice(`Course ${c.title} added.`); forgetLookups(); reloadLookups(); load() }} />
    </SafetyPage>
  )
}
