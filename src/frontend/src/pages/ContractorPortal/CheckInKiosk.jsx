/**
 * The lobby check-in kiosk. A visitor finds their announced visit (or a contractor their registry
 * entry), or signs in as a walk-in; confirms the site safety rules; and gets the next badge number
 * from the server's counter. Leaving, they find themselves among those on site and check out.
 */
import { useEffect, useState } from 'react'
import {
  Alert, Autocomplete, Box, Button, Card, CardActionArea, CardContent, Checkbox, Chip, Divider, FormControlLabel, Grid, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material'
import { Badge, Login, Logout, PersonAdd } from '@mui/icons-material'
import { contractors } from '../../api/peopleAssets'
import { errorText, time, useLoad, words } from '../../components/peopleAssets/kit'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const SITE_KEY = 'sw.kioskLocationId'
const readSite = () => { try { return localStorage.getItem(SITE_KEY) || '' } catch { return '' } }
const RULES = [
  'Safety glasses, hearing protection and steel-toe boots in the warehouse at all times.',
  'Stay inside the marked walkways. Forklifts and side-loaders have the right of way.',
  'Never walk or stand under a load on an overhead crane.',
  'Report to your host before entering any production area. In an alarm, go to the muster point at the front lot.',
]

export default function CheckInKiosk() {
  const locations = useLoad(() => contractors.locations())
  const hosts = useLoad(() => contractors.hosts())
  const [locationId, setLocationId] = useState(readSite())
  const [mode, setMode] = useState('in')
  const [q, setQ] = useState('')
  const [found, setFound] = useState({ invitations: [], workers: [] })
  const [chosen, setChosen] = useState(null)
  const [walkIn, setWalkIn] = useState(null)
  const [host, setHost] = useState(null)
  const [purpose, setPurpose] = useState('')
  const [rules, setRules] = useState(false)
  const [nda, setNda] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null)
  const [busy, setBusy] = useState(false)
  const onSite = useLoad(() => (mode === 'out' && locationId ? contractors.signIns({ onSite: 'true', locationId, search: q || undefined }) : Promise.resolve([])), [mode, locationId, q])

  useEffect(() => { if (!locationId && locations.data?.length) setLocationId(locations.data[0].id) }, [locations.data, locationId])
  useEffect(() => { try { if (locationId) localStorage.setItem(SITE_KEY, locationId) } catch { /* private mode */ } }, [locationId])
  useEffect(() => {
    if (mode !== 'in' || q.trim().length < 2) { setFound({ invitations: [], workers: [] }); return undefined }
    const t = setTimeout(() => { contractors.lookup(q.trim()).then(setFound).catch((e) => setError(errorText(e, 'Search did not work'))) }, 250)
    return () => clearTimeout(t)
  }, [q, mode])

  const reset = () => { setQ(''); setChosen(null); setWalkIn(null); setHost(null); setPurpose(''); setRules(false); setNda(false); setError(null) }
  const pick = (c) => {
    setChosen(c); setWalkIn(null); setError(null); setRules(false)
    const hid = c.kind === 'invite' ? c.item.hostUserId : null
    setHost(hid ? (hosts.data || []).find((h) => h.id === hid) || null : null)
    setPurpose(c.item.purpose || '')
  }
  const checkIn = async () => {
    setBusy(true); setError(null)
    try {
      const body = { locationId, orientationConfirmed: rules, ndaSigned: nda, hostUserId: host?.id, purpose }
      if (chosen?.kind === 'invite') body.invitationId = chosen.item.id
      if (chosen?.kind === 'worker') body.workerId = chosen.item.id
      if (walkIn) Object.assign(body, { visitorType: walkIn.visitorType, visitorName: walkIn.visitorName, company: walkIn.company, phone: walkIn.phone })
      const r = await contractors.checkIn(body)
      setDone({ ...r, direction: 'in' }); reset()
    } catch (e) { setError(errorText(e, 'Check-in did not go through. Please ask reception.')) } finally { setBusy(false) }
  }
  const checkOut = async (v) => {
    setBusy(true); setError(null)
    try { const r = await contractors.checkOut(v.id); setDone({ ...r, direction: 'out' }); setQ(''); onSite.reload() } catch (e) { setError(errorText(e, 'Check-out did not go through')) } finally { setBusy(false) }
  }
  const site = (locations.data || []).find((l) => l.id === locationId)
  const blockers = chosen?.kind === 'worker' ? chosen.item.blockers : []
  const ready = locationId && rules && (chosen || (walkIn && walkIn.visitorName.trim())) && (host || chosen?.item?.hostName) && !blockers.length

  if (done) {
    return (
      <Box sx={{ p: 3, maxWidth: 720, mx: 'auto', textAlign: 'center' }}>
        <Paper variant="outlined" sx={{ p: 5 }}>
          <Badge sx={{ fontSize: 64, color: done.direction === 'in' ? 'success.main' : 'text.secondary' }} />
          <Typography variant="h4" fontWeight={600} gutterBottom>{done.direction === 'in' ? `Welcome, ${done.visitorName}` : `Goodbye, ${done.visitorName}`}</Typography>
          {done.direction === 'in' ? (
            <>
              <Typography variant="h6" color="text.secondary">Your badge number</Typography>
              <Typography variant="h2" fontWeight={700} data-badge-number>{done.badgeNumber}</Typography>
              <Typography sx={{ mt: 2 }}>{done.hostName} has been told you are here. Please wear your badge where it can be seen.</Typography>
            </>
          ) : <Typography>You were on site {done.hours} hours. Please leave your badge at reception.</Typography>}
          <Button size="large" variant="contained" sx={{ mt: 4 }} onClick={() => setDone(null)}>Done</Button>
        </Paper>
      </Box>
    )
  }

  return (
    <Box sx={{ p: 3, maxWidth: 1000, mx: 'auto' }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={2} sx={{ mb: 3 }}>
        <Box>
          <Typography variant="h4" component="h1" fontWeight={600}>Visitor Check-In</Typography>
          <Typography color="text.secondary">{site ? site.name : 'Pick this kiosk\'s location'}</Typography>
        </Box>
        <SearchableTextField size="small" label="Kiosk location" value={locationId} onChange={(e) => { setLocationId(e.target.value); reset() }} sx={{ minWidth: 240 }}>
          {(locations.data || []).map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
        </SearchableTextField>
      </Stack>
      <ToggleButtonGroup exclusive fullWidth value={mode} onChange={(_, v) => { if (v) { setMode(v); reset() } }} sx={{ mb: 3 }}>
        <ToggleButton value="in" sx={{ py: 2, fontSize: 18 }}><Login sx={{ mr: 1 }} /> I am arriving</ToggleButton>
        <ToggleButton value="out" sx={{ py: 2, fontSize: 18 }}><Logout sx={{ mr: 1 }} /> I am leaving</ToggleButton>
      </ToggleButtonGroup>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {locations.error && <Alert severity="error" sx={{ mb: 2 }}>{locations.error}</Alert>}

      {mode === 'in' && !chosen && !walkIn && (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <TextField fullWidth autoFocus label="Your name, company or visit number" value={q} onChange={(e) => setQ(e.target.value)} inputProps={{ style: { fontSize: 22 } }} />
          <Grid container spacing={2} sx={{ mt: 1 }}>
            {found.invitations.map((i) => (
              <Grid item xs={12} sm={6} key={i.id}>
                <Card variant="outlined"><CardActionArea onClick={() => pick({ kind: 'invite', item: i })}><CardContent>
                  <Chip size="small" color="primary" label={`Expected · ${i.inviteNumber}`} sx={{ mb: 1 }} />
                  <Typography variant="h6">{i.visitorName}</Typography>
                  <Typography color="text.secondary">{i.visitorCompany} · to see {i.hostName} at {time(i.expectedArrival)}</Typography>
                </CardContent></CardActionArea></Card>
              </Grid>
            ))}
            {found.workers.map((w) => (
              <Grid item xs={12} sm={6} key={w.id}>
                <Card variant="outlined"><CardActionArea onClick={() => pick({ kind: 'worker', item: w })}><CardContent>
                  <Chip size="small" color={w.blockers.length ? 'error' : 'success'} label={w.blockers.length ? 'Registered contractor · not cleared' : 'Registered contractor'} sx={{ mb: 1 }} />
                  <Typography variant="h6">{w.name}</Typography>
                  <Typography color="text.secondary">{w.company?.companyName}</Typography>
                </CardContent></CardActionArea></Card>
              </Grid>
            ))}
          </Grid>
          {q.trim().length >= 2 && !found.invitations.length && !found.workers.length && <Typography color="text.secondary" sx={{ mt: 2 }}>No announced visit or registered contractor matches.</Typography>}
          <Divider sx={{ my: 3 }} />
          <Button size="large" startIcon={<PersonAdd />} variant="outlined" onClick={() => { setWalkIn({ visitorType: 'VISITOR', visitorName: q.trim(), company: '', phone: '' }); setRules(false) }}>I do not have an appointment</Button>
        </Paper>
      )}

      {mode === 'in' && (chosen || walkIn) && (
        <Paper variant="outlined" sx={{ p: 3 }}>
          {chosen && <Typography variant="h5" gutterBottom>{chosen.item.visitorName || chosen.item.name} <Typography component="span" color="text.secondary">· {chosen.item.visitorCompany || chosen.item.company?.companyName}</Typography></Typography>}
          {blockers.length > 0 && <Alert severity="error" sx={{ mb: 2 }}>You cannot be checked in yet: {blockers.join(' ')} Please see reception.</Alert>}
          {walkIn && (
            <Grid container spacing={2} sx={{ mb: 2 }}>
              <Grid item xs={12} sm={6}><TextField fullWidth label="Your name" value={walkIn.visitorName} onChange={(e) => setWalkIn((w) => ({ ...w, visitorName: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth label="Company" value={walkIn.company} onChange={(e) => setWalkIn((w) => ({ ...w, company: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={6}>
                <TextField select fullWidth label="I am a" value={walkIn.visitorType} onChange={(e) => setWalkIn((w) => ({ ...w, visitorType: e.target.value }))}>
                  {['VISITOR', 'VENDOR', 'DRIVER'].map((t) => <MenuItem key={t} value={t}>{words(t)}</MenuItem>)}
                </TextField>
              </Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth label="Phone" value={walkIn.phone} onChange={(e) => setWalkIn((w) => ({ ...w, phone: e.target.value }))} /></Grid>
              <Grid item xs={12}><Typography variant="caption" color="text.secondary">Contractors working on site must be in the contractor registry first.</Typography></Grid>
            </Grid>
          )}
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6}>
              <Autocomplete options={hosts.data || []} value={host} onChange={(_, v) => setHost(v)} getOptionLabel={(h) => h.name} isOptionEqualToValue={(a, b) => a.id === b.id}
                renderInput={(p) => <TextField {...p} label={chosen?.item?.hostName && !host ? `Here to see (${chosen.item.hostName})` : 'Here to see'} />} />
            </Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth label="Purpose of visit" value={purpose} onChange={(e) => setPurpose(e.target.value)} /></Grid>
          </Grid>
          <Paper variant="outlined" sx={{ p: 2, my: 2, bgcolor: 'action.hover' }}>
            <Typography fontWeight={600} gutterBottom>Site safety rules</Typography>
            {RULES.map((r) => <Typography key={r} variant="body2" sx={{ mb: 0.5 }}>• {r}</Typography>)}
          </Paper>
          <FormControlLabel control={<Checkbox checked={rules} onChange={(e) => setRules(e.target.checked)} />} label="I have read and will follow the site safety rules" />
          <FormControlLabel control={<Checkbox checked={nda} onChange={(e) => setNda(e.target.checked)} />} label="I agree to keep what I see on site confidential" />
          <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
            <Button size="large" onClick={reset}>Back</Button>
            <Button size="large" variant="contained" disabled={!ready || busy} onClick={checkIn}>Check in</Button>
          </Stack>
        </Paper>
      )}

      {mode === 'out' && (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <TextField fullWidth autoFocus label="Your name or badge number" value={q} onChange={(e) => setQ(e.target.value)} inputProps={{ style: { fontSize: 22 } }} />
          <Stack spacing={1} sx={{ mt: 2 }}>
            {(onSite.data || []).length === 0 && <Typography color="text.secondary">{q ? 'Nobody on site matches.' : 'Nobody is signed in at this location.'}</Typography>}
            {(onSite.data || []).slice(0, 20).map((v) => (
              <Card key={v.id} variant="outlined"><CardActionArea disabled={busy} onClick={() => checkOut(v)}><CardContent sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Box><Typography variant="h6">{v.visitorName}</Typography><Typography color="text.secondary">{v.company} · since {time(v.signedInAt)}</Typography></Box>
                <Chip label={v.badgeNumber} />
              </CardContent></CardActionArea></Card>
            ))}
          </Stack>
        </Paper>
      )}
    </Box>
  )
}
