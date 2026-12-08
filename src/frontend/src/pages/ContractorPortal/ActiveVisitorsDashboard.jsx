/**
 * Who is on site: contractors and visitors signed in now, visits expected today, contractor
 * insurance that needs attention, and the visit log. Check people out here, or check in an expected visit.
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Alert, Box, Button, Card, CardContent, CardHeader, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem,
  Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material'
import { HowToReg, Logout, Refresh } from '@mui/icons-material'
import { contractors } from '../../api/peopleAssets'
import { dateTime, day, daysFromNow, EmptyRow, ErrorLine, errorText, Loading, PageHeader, Stat, Status, time, useLoad, useNotice, words } from '../../components/peopleAssets/kit'
import { SearchableTextField } from '../../components/common/SearchableSelect'

function VisitLog({ locationId }) {
  const [search, setSearch] = useState('')
  const [type, setType] = useState('')
  const [from, setFrom] = useState(daysFromNow(-14))
  const [to, setTo] = useState(daysFromNow(0))
  const { data, error, loading } = useLoad(() => contractors.signIns({ locationId: locationId || undefined, search: search || undefined, type: type || undefined, from, to: `${to}T23:59:59` }), [locationId, search, type, from, to])
  return (
    <Box sx={{ p: 2 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <TextField size="small" label="Search name, company, badge or host" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} />
        <TextField select size="small" label="Type" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">All</MenuItem>{['CONTRACTOR', 'VISITOR', 'VENDOR', 'DRIVER'].map((t) => <MenuItem key={t} value={t}>{words(t)}</MenuItem>)}
        </TextField>
        <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
      </Stack>
      <Loading on={loading} /><ErrorLine error={error} />
      <Table size="small">
        <TableHead><TableRow><TableCell>Badge</TableCell><TableCell>Name</TableCell><TableCell>Company</TableCell><TableCell>Type</TableCell><TableCell>Host</TableCell><TableCell>Location</TableCell><TableCell>In</TableCell><TableCell>Out</TableCell><TableCell align="right">Hours</TableCell></TableRow></TableHead>
        <TableBody>
          {data && data.length === 0 && <EmptyRow cols={9}>No visits in this range.</EmptyRow>}
          {(data || []).map((v) => (
            <TableRow key={v.id} hover>
              <TableCell>{v.badgeNumber}</TableCell><TableCell>{v.visitorName}</TableCell><TableCell>{v.company || '—'}</TableCell>
              <TableCell>{words(v.visitorType)}</TableCell><TableCell>{v.hostName || '—'}</TableCell><TableCell>{v.location?.name}</TableCell>
              <TableCell>{dateTime(v.signedInAt)}</TableCell><TableCell>{v.signedOutAt ? dateTime(v.signedOutAt) : <Chip size="small" color="info" label="On site" />}</TableCell>
              <TableCell align="right">{v.hours}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  )
}

export default function ActiveVisitorsDashboard() {
  const navigate = useNavigate()
  const [locationId, setLocationId] = useState('')
  const [tab, setTab] = useState('now')
  const locations = useLoad(() => contractors.locations())
  const { data, error, loading, reload } = useLoad(() => contractors.summary({ locationId: locationId || undefined }), [locationId])
  const { notice, say } = useNotice()
  const [actionError, setActionError] = useState(null)
  const [arriving, setArriving] = useState(null)
  const [rulesOk, setRulesOk] = useState(false)
  const s = data?.stats
  const max = Math.max(1, ...(data?.visitsByDay || []).map((d) => d.count))

  const checkOut = async (v) => {
    setActionError(null)
    try { await contractors.checkOut(v.id); say(`${v.visitorName} checked out`); reload() } catch (e) { setActionError(errorText(e, 'Check-out did not save')) }
  }
  const checkIn = async () => {
    setActionError(null)
    try {
      const r = await contractors.checkIn({ locationId: arriving.locationId, invitationId: arriving.id, orientationConfirmed: true })
      say(`${r.visitorName} checked in with badge ${r.badgeNumber}`); setArriving(null); reload()
    } catch (e) { setActionError(errorText(e, 'Check-in did not save')); setArriving(null) }
  }

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader title="Visitors and Contractors on Site" subtitle="Who is in the building right now, and who is expected"
        actions={<>
          <SearchableTextField size="small" label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)} sx={{ minWidth: 220 }}>
            <MenuItem value="">All my locations</MenuItem>
            {(locations.data || []).map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
          </SearchableTextField>
          <Button startIcon={<Refresh />} onClick={reload}>Refresh</Button>
          <Button variant="contained" startIcon={<HowToReg />} onClick={() => navigate('/contractors/kiosk')}>Open check-in kiosk</Button>
        </>} />
      <Loading on={loading} /><ErrorLine error={error || actionError} />
      {s && (
        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid item xs={6} md={2}><Stat label="On site now" value={s.onSite} /></Grid>
          <Grid item xs={6} md={2}><Stat label="Contractors" value={s.contractorsOnSite} /></Grid>
          <Grid item xs={6} md={2}><Stat label="Visitors" value={s.visitorsOnSite} /></Grid>
          <Grid item xs={6} md={2}><Stat label="Checked in today" value={s.checkedInToday} /></Grid>
          <Grid item xs={6} md={2}><Stat label="Still expected today" value={s.expectedToday} /></Grid>
          <Grid item xs={6} md={2}><Stat label="Insurance to chase" value={s.insuranceAttention} tone={s.insuranceAttention ? 'warn' : undefined} hint={`${s.approvedCompanies} approved companies`} /></Grid>
        </Grid>
      )}
      {data && (
        <Paper variant="outlined">
          <Tabs value={tab} onChange={(_, v) => setTab(v)}>
            <Tab value="now" label={`On site (${s.onSite})`} />
            <Tab value="expected" label={`Expected today (${s.expectedToday})`} />
            <Tab value="log" label="Visit log" />
          </Tabs>
          {tab === 'now' && (
            <TableContainer>
              <Table size="small">
                <TableHead><TableRow><TableCell>Badge</TableCell><TableCell>Name</TableCell><TableCell>Company</TableCell><TableCell>Type</TableCell><TableCell>Host</TableCell><TableCell>Purpose</TableCell><TableCell>Location</TableCell><TableCell>Since</TableCell><TableCell align="right" /></TableRow></TableHead>
                <TableBody>
                  {data.onSite.length === 0 && <EmptyRow cols={9}>Nobody is signed in.</EmptyRow>}
                  {data.onSite.map((v) => (
                    <TableRow key={v.id} hover>
                      <TableCell><Chip size="small" label={v.badgeNumber} /></TableCell>
                      <TableCell>{v.visitorName}</TableCell><TableCell>{v.company || '—'}</TableCell>
                      <TableCell><Status value={v.visitorType === 'CONTRACTOR' ? 'IN_PROGRESS' : 'SCHEDULED'} label={words(v.visitorType)} /></TableCell>
                      <TableCell>{v.hostName}</TableCell><TableCell>{v.purpose || '—'}</TableCell><TableCell>{v.location?.name}</TableCell>
                      <TableCell><Tooltip title={dateTime(v.signedInAt)}><span>{time(v.signedInAt)} · {v.hours} h</span></Tooltip>{v.hours >= 8 && <Chip size="small" color="warning" label="Over 8 h" sx={{ ml: 1 }} />}</TableCell>
                      <TableCell align="right"><Button size="small" startIcon={<Logout />} onClick={() => checkOut(v)}>Check out</Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {tab === 'expected' && (
            <Table size="small">
              <TableHead><TableRow><TableCell>Visit</TableCell><TableCell>Name</TableCell><TableCell>Company</TableCell><TableCell>Host</TableCell><TableCell>Purpose</TableCell><TableCell>Arrives</TableCell><TableCell align="right" /></TableRow></TableHead>
              <TableBody>
                {data.expected.length === 0 && <EmptyRow cols={7}>No more visits announced for today.</EmptyRow>}
                {data.expected.map((i) => (
                  <TableRow key={i.id} hover>
                    <TableCell>{i.inviteNumber}</TableCell><TableCell>{i.visitorName}</TableCell><TableCell>{i.visitorCompany || '—'}</TableCell>
                    <TableCell>{i.hostName || '—'}</TableCell><TableCell>{i.purpose || '—'}</TableCell><TableCell>{time(i.expectedArrival)}</TableCell>
                    <TableCell align="right"><Button size="small" variant="outlined" onClick={() => { setRulesOk(false); setArriving(i) }}>Check in</Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {tab === 'log' && <VisitLog locationId={locationId} />}
        </Paper>
      )}
      {data && (
        <Grid container spacing={2} sx={{ mt: 1 }}>
          <Grid item xs={12} md={7}>
            <Card variant="outlined">
              <CardHeader title="Visits, last 14 days" titleTypographyProps={{ variant: 'h6' }} />
              <CardContent>
                <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: 1, height: 140 }}>
                  {data.visitsByDay.map((d) => (
                    <Tooltip key={d.date} title={`${day(`${d.date}T12:00:00`)}: ${d.count}`}>
                      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', height: '100%', justifyContent: 'flex-end' }}>
                        <Typography variant="caption">{d.count || ''}</Typography>
                        <Box sx={{ width: '100%', bgcolor: 'primary.main', borderRadius: '3px 3px 0 0', height: `${(d.count / max) * 100}px`, minHeight: d.count ? 2 : 0 }} />
                        <Typography variant="caption" color="text.secondary">{d.date.slice(8)}</Typography>
                      </Box>
                    </Tooltip>
                  ))}
                </Box>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={5}>
            <Card variant="outlined">
              <CardHeader title="Contractor insurance to chase" titleTypographyProps={{ variant: 'h6' }} action={<Button size="small" onClick={() => navigate('/contractors/registry')}>Registry</Button>} />
              <Table size="small">
                <TableBody>
                  {data.insurance.length === 0 && <EmptyRow cols={2}>All approved contractors have current insurance.</EmptyRow>}
                  {data.insurance.map((c) => (
                    <TableRow key={c.id}><TableCell>{c.companyName}</TableCell><TableCell align="right"><Status value={c.insuranceStatus} label={c.insuranceExpiresAt ? `${c.insuranceStatus === 'EXPIRED' ? 'Expired' : 'Expires'} ${day(c.insuranceExpiresAt)}` : 'Not on file'} /></TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </Grid>
        </Grid>
      )}
      <Dialog open={Boolean(arriving)} onClose={() => setArriving(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Check in {arriving?.visitorName}</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" gutterBottom>{arriving?.visitorCompany} · here to see {arriving?.hostName}</Typography>
          <Alert severity="info" sx={{ my: 1 }}>Hand the visitor the site safety rules: PPE in the warehouse, stay in marked walkways, never walk under a suspended load.</Alert>
          <FormControlLabel control={<Checkbox checked={rulesOk} onChange={(e) => setRulesOk(e.target.checked)} />} label="The visitor has read and accepted the site safety rules" />
        </DialogContent>
        <DialogActions><Button onClick={() => setArriving(null)}>Cancel</Button><Button variant="contained" disabled={!rulesOk} onClick={checkIn}>Check in</Button></DialogActions>
      </Dialog>
      {notice}
    </Box>
  )
}
