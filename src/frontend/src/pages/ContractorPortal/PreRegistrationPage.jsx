/**
 * Pre-registration: announce a visit before the person arrives. The kiosk finds the visit by its
 * number or the person's name and checks them in from it; a contractor must still pass the registry.
 */
import { useEffect, useState } from 'react'
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { Add } from '@mui/icons-material'
import { contractors } from '../../api/peopleAssets'
import { dateTime, EmptyRow, ErrorLine, errorText, Loading, PageHeader, Status, useLoad, useNotice, words } from '../../components/peopleAssets/kit'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const local = (d) => { if (!d) return ''; const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16) }
const tomorrowAt = (h) => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(h, 0, 0, 0); return local(d) }
const BLANK = { locationId: '', visitorType: 'CONTRACTOR', worker: null, visitorName: '', visitorCompany: '', email: '', phone: '', host: null, purpose: '', expectedArrival: tomorrowAt(8), expectedDeparture: tomorrowAt(12), notes: '' }

function InviteDialog({ open, invite, onClose, onSaved, locations: loaded }) {
  const locations = loaded || []
  const [form, setForm] = useState(BLANK)
  const [workers, setWorkers] = useState([])
  const [hosts, setHosts] = useState([])
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setError(null)
    // The form is filled at once, so what is typed while the lists load is kept (D-013). The lists then only add the
    // worker and the host, and only where the person has not already picked one.
    setForm(invite ? {
      ...BLANK, ...invite, worker: null, host: null,
      expectedArrival: local(invite.expectedArrival), expectedDeparture: local(invite.expectedDeparture), email: invite.email || '', phone: invite.phone || '', purpose: invite.purpose || '', notes: invite.notes || '', visitorCompany: invite.visitorCompany || '',
    } : { ...BLANK, locationId: locations[0]?.id || '' })
    Promise.all([contractors.workers(), contractors.hosts()]).then(([w, h]) => {
      setWorkers(w); setHosts(h)
      if (invite) setForm((f) => ({ ...f, worker: f.worker || w.find((x) => x.id === invite.workerId) || null, host: f.host || h.find((x) => x.id === invite.hostUserId) || null }))
    }).catch((e) => setError(errorText(e, 'Could not load workers and hosts')))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invite, loaded])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const contractor = form.visitorType === 'CONTRACTOR'
  const save = async () => {
    setBusy(true); setError(null)
    const body = {
      locationId: form.locationId, visitorType: form.visitorType, workerId: contractor ? form.worker?.id : null, visitorName: contractor ? form.worker?.name : form.visitorName,
      visitorCompany: contractor ? undefined : form.visitorCompany, email: form.email, phone: form.phone, hostUserId: form.host?.id, purpose: form.purpose,
      expectedArrival: new Date(form.expectedArrival).toISOString(), expectedDeparture: form.expectedDeparture ? new Date(form.expectedDeparture).toISOString() : null, notes: form.notes,
    }
    try {
      if (invite) await contractors.updateInvitation(invite.id, body)
      else { const r = await contractors.invite(body); onSaved(`Visit ${r.inviteNumber} announced`); return }
      onSaved('Visit changed')
    } catch (e) { setError(errorText(e, 'The visit did not save')) } finally { setBusy(false) }
  }
  const ready = form.locationId && form.host && form.expectedArrival && (contractor ? form.worker : form.visitorName.trim())
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{invite ? `Change visit ${invite.inviteNumber}` : 'Announce a visit'}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}>
            <SearchableTextField fullWidth label="Location" value={form.locationId} onChange={set('locationId')}>
              {locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
            </SearchableTextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth label="Visitor type" value={form.visitorType} onChange={set('visitorType')}>
              {['CONTRACTOR', 'VISITOR', 'VENDOR', 'DRIVER'].map((t) => <MenuItem key={t} value={t}>{words(t)}</MenuItem>)}
            </TextField>
          </Grid>
          {contractor ? (
            <Grid item xs={12}>
              <Autocomplete options={workers} value={form.worker} onChange={(_, v) => setForm((f) => ({ ...f, worker: v }))} getOptionLabel={(w) => `${w.name} · ${w.company?.companyName || ''}`}
                isOptionEqualToValue={(a, b) => a.id === b.id} renderInput={(p) => <TextField {...p} label="Contractor worker" helperText={form.worker?.blockers?.length ? `Will not be let in until fixed: ${form.worker.blockers.join(' ')}` : 'Workers are added in the Contractor Registry.'} />} />
            </Grid>
          ) : (
            <>
              <Grid item xs={12} sm={6}><TextField fullWidth label="Visitor name" value={form.visitorName} onChange={set('visitorName')} required /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth label="Company" value={form.visitorCompany} onChange={set('visitorCompany')} /></Grid>
            </>
          )}
          <Grid item xs={12} sm={6}><TextField fullWidth label="Email" value={form.email} onChange={set('email')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth label="Phone" value={form.phone} onChange={set('phone')} /></Grid>
          <Grid item xs={12}>
            <Autocomplete options={hosts} value={form.host} onChange={(_, v) => setForm((f) => ({ ...f, host: v }))} getOptionLabel={(h) => `${h.name}${h.title ? ` · ${h.title}` : ''}`} isOptionEqualToValue={(a, b) => a.id === b.id} renderInput={(p) => <TextField {...p} label="Host (who they are here to see)" />} />
          </Grid>
          <Grid item xs={12}><TextField fullWidth label="Purpose" value={form.purpose} onChange={set('purpose')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth type="datetime-local" label="Arrives" value={form.expectedArrival} onChange={set('expectedArrival')} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth type="datetime-local" label="Leaves" value={form.expectedDeparture} onChange={set('expectedDeparture')} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={12}><TextField fullWidth label="Notes for reception" value={form.notes} onChange={set('notes')} multiline minRows={2} /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={busy || !ready}>{invite ? 'Save' : 'Announce'}</Button></DialogActions>
    </Dialog>
  )
}

export default function PreRegistrationPage() {
  const [status, setStatus] = useState('PENDING')
  const [when, setWhen] = useState('upcoming')
  const [locationId, setLocationId] = useState('')
  const [search, setSearch] = useState('')
  const locations = useLoad(() => contractors.locations())
  const { data, error, loading, reload } = useLoad(() => contractors.invitations({ status: status || undefined, date: when || undefined, locationId: locationId || undefined, search: search || undefined }), [status, when, locationId, search])
  const { notice, say } = useNotice()
  const [editing, setEditing] = useState(undefined)
  const [actionError, setActionError] = useState(null)
  const cancel = async (i) => {
    setActionError(null)
    try { await contractors.cancelInvitation(i.id); say(`Visit ${i.inviteNumber} cancelled`); reload() } catch (e) { setActionError(errorText(e, 'The visit was not cancelled')) }
  }
  return (
    <Box sx={{ p: 3 }}>
      <PageHeader title="Visitor Pre-Registration" subtitle="Announce contractors, vendors, drivers and guests before they arrive"
        actions={<Button variant="contained" startIcon={<Add />} onClick={() => setEditing(null)}>Announce a visit</Button>} />
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search name, company or visit number" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} />
          <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
            <MenuItem value="">All</MenuItem>{['PENDING', 'CHECKED_IN', 'COMPLETED', 'CANCELLED'].map((s) => <MenuItem key={s} value={s}>{words(s)}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="When" value={when} onChange={(e) => setWhen(e.target.value)} sx={{ minWidth: 160 }}>
            <MenuItem value="today">Today</MenuItem><MenuItem value="upcoming">Today and later</MenuItem><MenuItem value="">Any day</MenuItem>
          </TextField>
          <SearchableTextField size="small" label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)} sx={{ minWidth: 220 }}>
            <MenuItem value="">All my locations</MenuItem>{(locations.data || []).map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
          </SearchableTextField>
        </Stack>
      </Paper>
      <Loading on={loading} /><ErrorLine error={error || actionError} />
      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead><TableRow><TableCell>Visit</TableCell><TableCell>Visitor</TableCell><TableCell>Type</TableCell><TableCell>Host</TableCell><TableCell>Purpose</TableCell><TableCell>Location</TableCell><TableCell>Arrives</TableCell><TableCell>Status</TableCell><TableCell align="right" /></TableRow></TableHead>
          <TableBody>
            {data && data.length === 0 && <EmptyRow cols={9}>No visits match. Announce one so reception knows who is coming.</EmptyRow>}
            {(data || []).map((i) => (
              <TableRow key={i.id} hover>
                <TableCell><Chip size="small" variant="outlined" label={i.inviteNumber} /></TableCell>
                <TableCell><Typography fontWeight={600}>{i.visitorName}</Typography><Typography variant="caption" color="text.secondary">{i.visitorCompany}</Typography></TableCell>
                <TableCell>{words(i.visitorType)}</TableCell>
                <TableCell>{i.hostName || '—'}</TableCell>
                <TableCell>{i.purpose || '—'}</TableCell>
                <TableCell>{i.location?.name}</TableCell>
                <TableCell>{dateTime(i.expectedArrival)}</TableCell>
                <TableCell><Status value={i.status} /></TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                  {i.status === 'PENDING' && <><Button size="small" onClick={() => setEditing(i)}>Change</Button><Button size="small" color="error" onClick={() => cancel(i)}>Cancel visit</Button></>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <InviteDialog open={editing !== undefined} invite={editing || null} locations={locations.data} onClose={() => setEditing(undefined)} onSaved={(m) => { setEditing(undefined); say(m); reload() }} />
      {notice}
    </Box>
  )
}
