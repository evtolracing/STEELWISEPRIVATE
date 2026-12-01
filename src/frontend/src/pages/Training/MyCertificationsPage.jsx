/**
 * My certifications: the signed-in person's certificates (current, running out, run out), the training
 * they still owe, and their training history. From /api/training/my.
 */
import { useMemo, useState } from 'react'
import { Alert, Box, Card, CardContent, Chip, Grid, Paper, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, Typography } from '@mui/material'
import { training } from '../../api/peopleAssets'
import { day, EmptyRow, ErrorLine, Loading, PageHeader, Stat, Status, useLoad, words } from '../../components/peopleAssets/kit'
import { categoryLabel } from '../../components/peopleAssets/trainingDialogs'

const TABS = [['all', 'All'], ['VALID', 'Current'], ['EXPIRING', 'Expiring soon'], ['EXPIRED', 'Expired']]

export default function MyCertificationsPage() {
  const { data, error, loading } = useLoad(() => training.my())
  const [tab, setTab] = useState('all')
  const certs = useMemo(() => data?.certificates || [], [data])
  const count = (s) => certs.filter((c) => (s === 'VALID' ? ['VALID', 'NO_EXPIRY'].includes(c.status) : c.status === s)).length
  const shown = tab === 'all' ? certs : certs.filter((c) => (tab === 'VALID' ? ['VALID', 'NO_EXPIRY'].includes(c.status) : c.status === tab))
  const overdue = (data?.pending || []).filter((p) => p.status === 'OVERDUE')

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader title="My Certifications" subtitle={data ? `${data.person.name} · ${words(data.person.role)}` : 'Your training record'} />
      <Loading on={loading} /><ErrorLine error={error} />
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid item xs={6} md={3}><Stat label="Certificates" value={certs.length} /></Grid>
            <Grid item xs={6} md={3}><Stat label="Current" value={count('VALID')} tone="good" /></Grid>
            <Grid item xs={6} md={3}><Stat label="Expiring soon" value={count('EXPIRING')} tone={count('EXPIRING') ? 'warn' : undefined} /></Grid>
            <Grid item xs={6} md={3}><Stat label="Training to do" value={data.pending.length} tone={overdue.length ? 'bad' : undefined} hint={overdue.length ? `${overdue.length} overdue` : undefined} /></Grid>
          </Grid>
          {overdue.length > 0 && <Alert severity="error" sx={{ mb: 2 }}>You have {overdue.length} overdue {overdue.length === 1 ? 'course' : 'courses'}. Talk to your supervisor to schedule {overdue.length === 1 ? 'it' : 'them'}.</Alert>}
          {data.pending.length > 0 && (
            <Card variant="outlined" sx={{ mb: 3 }}>
              <CardContent>
                <Typography variant="h6" gutterBottom>Training assigned to you</Typography>
                <Table size="small">
                  <TableHead><TableRow><TableCell>Course</TableCell><TableCell>Category</TableCell><TableCell>Delivery</TableCell><TableCell>Due</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                  <TableBody>
                    {data.pending.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>{p.course.title}<Typography variant="caption" display="block" color="text.secondary">{p.course.code} · {p.course.durationMinutes} min</Typography></TableCell>
                        <TableCell>{categoryLabel(p.course.category)}</TableCell>
                        <TableCell>{words(p.course.deliveryMethod)}</TableCell>
                        <TableCell>{day(p.dueDate)}</TableCell>
                        <TableCell><Status value={p.status} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
          <Paper variant="outlined">
            <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable">
              {TABS.map(([v, label]) => <Tab key={v} value={v} label={`${label} (${v === 'all' ? certs.length : count(v)})`} />)}
            </Tabs>
            <TableContainer>
              <Table size="small">
                <TableHead><TableRow><TableCell>Course</TableCell><TableCell>Category</TableCell><TableCell>Completed</TableCell><TableCell>Expires</TableCell><TableCell>Score</TableCell><TableCell>Certificate</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {shown.length === 0 && <EmptyRow cols={7}>{certs.length ? 'None in this list.' : 'No training is recorded for you yet.'}</EmptyRow>}
                  {shown.map((c) => (
                    <TableRow key={c.id} hover>
                      <TableCell><Typography fontWeight={600}>{c.course.title}</Typography><Typography variant="caption" color="text.secondary">{c.instructorName}</Typography></TableCell>
                      <TableCell>{categoryLabel(c.course.category)}</TableCell>
                      <TableCell>{day(c.completedAt)}</TableCell>
                      <TableCell>{c.expiresAt ? <>{day(c.expiresAt)}{c.daysLeft != null && c.daysLeft >= 0 && <Chip size="small" sx={{ ml: 1 }} variant="outlined" label={`${c.daysLeft} d`} />}</> : 'Does not expire'}</TableCell>
                      <TableCell>{c.score ?? '—'}</TableCell>
                      <TableCell>{c.certificateNumber || '—'}</TableCell>
                      <TableCell><Status value={c.status === 'NO_EXPIRY' ? 'VALID' : c.status} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        </>
      )}
    </Box>
  )
}
