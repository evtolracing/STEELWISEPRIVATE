/**
 * Training dashboard: how many people are fully trained, whose certificates are running out or have
 * run out, what is overdue, and what was completed lately. Everything comes from /api/training/summary.
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Box, Button, Card, CardContent, CardHeader, Chip, Grid, LinearProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material'
import { Add, Refresh, School, GridOn } from '@mui/icons-material'
import { training } from '../../api/peopleAssets'
import { day, EmptyRow, ErrorLine, Loading, PageHeader, Stat, Status, useLoad, useNotice } from '../../components/peopleAssets/kit'
import { AssignDialog, categoryLabel, CompleteDialog } from '../../components/peopleAssets/trainingDialogs'

export default function TrainingDashboard() {
  const navigate = useNavigate()
  const { data, error, loading, reload } = useLoad(() => training.summary())
  const { notice, say } = useNotice()
  const [assignOpen, setAssignOpen] = useState(false)
  const [complete, setComplete] = useState(null)
  const s = data?.stats
  const saved = (msg) => { setAssignOpen(false); setComplete(null); say(msg); reload() }

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader
        title="Training and Certifications"
        subtitle="Safety training, certificates and who is due"
        actions={<>
          <Button startIcon={<Refresh />} onClick={reload}>Refresh</Button>
          <Button startIcon={<School />} variant="outlined" onClick={() => navigate('/training/courses')}>Courses</Button>
          <Button startIcon={<GridOn />} variant="outlined" onClick={() => navigate('/training/matrix')}>Competency matrix</Button>
          <Button startIcon={<Add />} variant="contained" onClick={() => setAssignOpen(true)}>Assign training</Button>
        </>}
      />
      <Loading on={loading} />
      <ErrorLine error={error} />
      {s && (
        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid item xs={6} md={2}><Stat label="People tracked" value={s.peopleTracked} hint={`${s.activeCourses} courses offered`} /></Grid>
          <Grid item xs={6} md={2}><Stat label="Fully compliant" value={s.fullyCompliant} tone="good" /></Grid>
          <Grid item xs={6} md={2}>
            <Card variant="outlined" sx={{ height: '100%' }}><CardContent>
              <Typography variant="body2" color="text.secondary">Compliance</Typography>
              <Typography variant="h4" fontWeight={600} data-stat="Compliance">{s.complianceRate == null ? '—' : `${s.complianceRate}%`}</Typography>
              <LinearProgress variant="determinate" value={s.complianceRate || 0} color={s.complianceRate >= 90 ? 'success' : s.complianceRate >= 70 ? 'warning' : 'error'} sx={{ mt: 1, height: 6, borderRadius: 3 }} />
            </CardContent></Card>
          </Grid>
          <Grid item xs={6} md={2}><Stat label="Expiring in 30 days" value={s.expiringCerts} tone={s.expiringCerts ? 'warn' : undefined} /></Grid>
          <Grid item xs={6} md={2}><Stat label="Expired" value={s.expiredCerts} tone={s.expiredCerts ? 'bad' : undefined} /></Grid>
          <Grid item xs={6} md={2}><Stat label="Overdue training" value={s.overdueTraining} tone={s.overdueTraining ? 'bad' : undefined} hint={`${s.completedThisMonth} completed this month`} /></Grid>
        </Grid>
      )}
      {data && (
        <Grid container spacing={2}>
          <Grid item xs={12} lg={6}>
            <Card variant="outlined">
              <CardHeader title="Certificates expiring soon" titleTypographyProps={{ variant: 'h6' }} />
              <Table size="small">
                <TableHead><TableRow><TableCell>Person</TableCell><TableCell>Course</TableCell><TableCell>Expires</TableCell><TableCell align="right" /></TableRow></TableHead>
                <TableBody>
                  {data.expiring.length === 0 && <EmptyRow cols={4}>No certificate runs out in the next 30 days.</EmptyRow>}
                  {data.expiring.map((c) => (
                    <TableRow key={c.completionId} hover>
                      <TableCell>{c.personName}</TableCell>
                      <TableCell>{c.course.title}</TableCell>
                      <TableCell><Chip size="small" color={c.daysLeft <= 7 ? 'error' : 'warning'} label={`${day(c.expiresAt)} · ${c.daysLeft} d`} /></TableCell>
                      <TableCell align="right"><Button size="small" onClick={() => setComplete({ course: c.course, person: { id: c.personId, name: c.personName } })}>Record renewal</Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </Grid>
          <Grid item xs={12} lg={6}>
            <Card variant="outlined">
              <CardHeader title="Overdue training" titleTypographyProps={{ variant: 'h6' }} />
              <Table size="small">
                <TableHead><TableRow><TableCell>Person</TableCell><TableCell>Course</TableCell><TableCell>Was due</TableCell><TableCell align="right" /></TableRow></TableHead>
                <TableBody>
                  {data.overdue.length === 0 && <EmptyRow cols={4}>Nothing is overdue.</EmptyRow>}
                  {data.overdue.map((a) => (
                    <TableRow key={a.id} hover>
                      <TableCell>{a.personName}</TableCell>
                      <TableCell>{a.course?.title}</TableCell>
                      <TableCell><Chip size="small" color="error" label={`${day(a.dueDate)} · ${a.daysOverdue} d late`} /></TableCell>
                      <TableCell align="right"><Button size="small" onClick={() => setComplete({ assignment: a })}>Record completion</Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </Grid>
          <Grid item xs={12} lg={6}>
            <Card variant="outlined">
              <CardHeader title="Expired certificates" titleTypographyProps={{ variant: 'h6' }} />
              <Table size="small">
                <TableHead><TableRow><TableCell>Person</TableCell><TableCell>Course</TableCell><TableCell>Expired</TableCell><TableCell align="right" /></TableRow></TableHead>
                <TableBody>
                  {data.expired.length === 0 && <EmptyRow cols={4}>No expired certificates.</EmptyRow>}
                  {data.expired.map((c) => (
                    <TableRow key={c.completionId} hover>
                      <TableCell>{c.personName}</TableCell>
                      <TableCell>{c.course.title}</TableCell>
                      <TableCell><Status value="EXPIRED" label={day(c.expiresAt)} /></TableCell>
                      <TableCell align="right"><Button size="small" onClick={() => setComplete({ course: c.course, person: { id: c.personId, name: c.personName } })}>Record renewal</Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </Grid>
          <Grid item xs={12} lg={6}>
            <Card variant="outlined">
              <CardHeader title="Recent completions" titleTypographyProps={{ variant: 'h6' }} />
              <Table size="small">
                <TableHead><TableRow><TableCell>Person</TableCell><TableCell>Course</TableCell><TableCell>Completed</TableCell><TableCell align="right">Score</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.recent.length === 0 && <EmptyRow cols={4}>No training recorded yet.</EmptyRow>}
                  {data.recent.map((c) => (
                    <TableRow key={c.id} hover>
                      <TableCell>{c.personName}</TableCell>
                      <TableCell>{c.course.title}</TableCell>
                      <TableCell>{day(c.completedAt)}</TableCell>
                      <TableCell align="right">{c.score ?? '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </Grid>
          {Object.keys(data.byCategory).length > 0 && (
            <Grid item xs={12}>
              <Card variant="outlined"><CardContent>
                <Typography variant="h6" gutterBottom>Current certificates by category</Typography>
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                  {Object.entries(data.byCategory).sort((a, b) => b[1] - a[1]).map(([cat, n]) => <Chip key={cat} label={`${categoryLabel(cat)}: ${n}`} variant="outlined" />)}
                </Stack>
              </CardContent></Card>
            </Grid>
          )}
        </Grid>
      )}
      <AssignDialog open={assignOpen} onClose={() => setAssignOpen(false)} onSaved={saved} />
      <CompleteDialog open={Boolean(complete)} onClose={() => setComplete(null)} onSaved={saved} {...(complete || {})} />
      {notice}
    </Box>
  )
}
