/**
 * Course catalog: every training course, who holds it and who still owes it. Add and change courses,
 * assign one to people or roles, and work its roster (record a completion, move a due date, waive).
 */
import { useState } from 'react'
import {
  Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material'
import { Add, Edit, GroupAdd, People } from '@mui/icons-material'
import { training } from '../../api/peopleAssets'
import { day, EmptyRow, ErrorLine, errorText, Loading, PageHeader, Status, useLoad, useNotice, words } from '../../components/peopleAssets/kit'
import { AssignDialog, CATEGORIES, categoryLabel, CompleteDialog, CourseDialog } from '../../components/peopleAssets/trainingDialogs'

function RosterDialog({ course, onClose, onChanged }) {
  const [status, setStatus] = useState('OPEN')
  const { data, error, loading, reload } = useLoad(() => (course ? training.assignments({ courseId: course.id, status }) : Promise.resolve([])), [course?.id, status])
  const [complete, setComplete] = useState(null)
  const [moving, setMoving] = useState(null)
  const [actionError, setActionError] = useState(null)
  const act = async (fn) => { setActionError(null); try { await fn(); reload(); onChanged() } catch (e) { setActionError(errorText(e, 'That did not save')) } }
  return (
    <Dialog open={Boolean(course)} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{course?.title}: roster</DialogTitle>
      <DialogContent dividers>
        <TextField select size="small" label="Show" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ mb: 2, minWidth: 180 }}>
          <MenuItem value="OPEN">Still to do</MenuItem><MenuItem value="OVERDUE">Overdue</MenuItem><MenuItem value="COMPLETED">Completed</MenuItem><MenuItem value="WAIVED">Waived</MenuItem>
        </TextField>
        <Loading on={loading} /><ErrorLine error={error || actionError} />
        <Table size="small">
          <TableHead><TableRow><TableCell>Person</TableCell><TableCell>Due</TableCell><TableCell>Status</TableCell><TableCell>Completed</TableCell><TableCell align="right" /></TableRow></TableHead>
          <TableBody>
            {data && data.length === 0 && <EmptyRow cols={5}>Nobody in this list.</EmptyRow>}
            {(data || []).map((a) => (
              <TableRow key={a.id}>
                <TableCell>{a.personName}<Typography variant="caption" display="block" color="text.secondary">{words(a.personRole)}</Typography></TableCell>
                <TableCell>{moving === a.id
                  ? <TextField type="date" size="small" inputProps={{ 'aria-label': `New due date for ${a.personName}` }} defaultValue={a.dueDate?.slice(0, 10)} onBlur={(e) => { setMoving(null); if (e.target.value && e.target.value !== a.dueDate?.slice(0, 10)) act(() => training.updateAssignment(a.id, { dueDate: e.target.value })) }} autoFocus />
                  : day(a.dueDate)}</TableCell>
                <TableCell><Status value={a.status} /></TableCell>
                <TableCell>{a.completion ? `${day(a.completion.completedAt)}${a.completion.score != null ? ` · ${a.completion.score}` : ''}` : ''}</TableCell>
                <TableCell align="right">
                  {!a.completion && !['WAIVED', 'CANCELLED'].includes(a.status) && (
                    <Stack direction="row" spacing={1} justifyContent="flex-end">
                      <Button size="small" onClick={() => setComplete(a)}>Completed</Button>
                      <Button size="small" onClick={() => setMoving(a.id)}>Move due date</Button>
                      <Button size="small" color="inherit" onClick={() => act(() => training.updateAssignment(a.id, { status: 'WAIVED', notes: 'Waived from the course roster' }))}>Waive</Button>
                    </Stack>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
      <CompleteDialog open={Boolean(complete)} assignment={complete ? { ...complete, course } : null} onClose={() => setComplete(null)} onSaved={() => { setComplete(null); reload(); onChanged() }} />
    </Dialog>
  )
}

export default function CourseCatalogPage() {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [active, setActive] = useState('true')
  const { data, error, loading, reload } = useLoad(() => training.courses({ search: search || undefined, category: category || undefined, active }), [search, category, active])
  const { notice, say } = useNotice()
  const [editing, setEditing] = useState(undefined)
  const [assigning, setAssigning] = useState(null)
  const [roster, setRoster] = useState(null)
  const saved = (msg) => { setEditing(undefined); setAssigning(null); say(msg); reload() }

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader title="Course Catalog" subtitle="Training courses, how long each certificate lasts, and who holds it"
        actions={<Button variant="contained" startIcon={<Add />} onClick={() => setEditing(null)}>New course</Button>} />
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search courses" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 260 }} />
          <TextField select size="small" label="Category" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 200 }}>
            <MenuItem value="">All categories</MenuItem>
            {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{categoryLabel(c)}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Offered" value={active} onChange={(e) => setActive(e.target.value)} sx={{ minWidth: 160 }}>
            <MenuItem value="true">Offered</MenuItem><MenuItem value="false">Retired</MenuItem><MenuItem value="all">All</MenuItem>
          </TextField>
        </Stack>
      </Paper>
      <Loading on={loading} /><ErrorLine error={error} />
      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Course</TableCell><TableCell>Category</TableCell><TableCell>Delivery</TableCell><TableCell align="right">Length</TableCell>
              <TableCell>Valid for</TableCell><TableCell align="right">Certified</TableCell><TableCell align="right">Expiring</TableCell>
              <TableCell align="right">To do</TableCell><TableCell align="right">Overdue</TableCell><TableCell align="right" />
            </TableRow>
          </TableHead>
          <TableBody>
            {data && data.length === 0 && <EmptyRow cols={10}>No courses match. Add one with New course.</EmptyRow>}
            {(data || []).map((c) => (
              <TableRow key={c.id} hover>
                <TableCell>
                  <Typography fontWeight={600}>{c.title}</Typography>
                  <Typography variant="caption" color="text.secondary">{c.code}{c.passingScore ? ` · pass ${c.passingScore}%` : ''}{!c.isActive ? ' · retired' : ''}</Typography>
                  {Array.isArray(c.requiredForRoles) && c.requiredForRoles.length > 0 && (
                    <Box sx={{ mt: 0.5 }}>{c.requiredForRoles.map((r) => <Chip key={r} size="small" variant="outlined" label={words(r)} sx={{ mr: 0.5, mb: 0.5 }} />)}</Box>
                  )}
                </TableCell>
                <TableCell>{categoryLabel(c.category)}</TableCell>
                <TableCell>{words(c.deliveryMethod)}</TableCell>
                <TableCell align="right">{c.durationMinutes >= 60 ? `${Math.round(c.durationMinutes / 6) / 10} h` : `${c.durationMinutes} min`}</TableCell>
                <TableCell>{c.validityMonths ? `${c.validityMonths} months` : 'Does not expire'}</TableCell>
                <TableCell align="right">{c.stats?.certified ?? 0}</TableCell>
                <TableCell align="right">{c.stats?.expiring ? <Chip size="small" color="warning" label={c.stats.expiring} /> : 0}</TableCell>
                <TableCell align="right">{c.stats?.open ?? 0}</TableCell>
                <TableCell align="right">{c.stats?.overdue ? <Chip size="small" color="error" label={c.stats.overdue} /> : 0}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                  <Tooltip title="Roster"><IconButton aria-label={`Roster of ${c.title}`} onClick={() => setRoster(c)}><People /></IconButton></Tooltip>
                  <Tooltip title="Assign"><span><IconButton aria-label={`Assign ${c.title}`} onClick={() => setAssigning(c)} disabled={!c.isActive}><GroupAdd /></IconButton></span></Tooltip>
                  <Tooltip title="Edit"><IconButton aria-label={`Edit ${c.title}`} onClick={() => setEditing(c)}><Edit /></IconButton></Tooltip>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <CourseDialog open={editing !== undefined} course={editing || null} onClose={() => setEditing(undefined)} onSaved={saved} />
      <AssignDialog open={Boolean(assigning)} course={assigning} onClose={() => setAssigning(null)} onSaved={saved} />
      <RosterDialog course={roster} onClose={() => setRoster(null)} onChanged={reload} />
      {notice}
    </Box>
  )
}
