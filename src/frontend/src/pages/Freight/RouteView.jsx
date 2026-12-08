/**
 * Route View: a real shipment's stops in order, on the map, with the miles and the expected arrival at each.
 * Stops are added, changed and put in order here while the shipment is on the dock; once it is on the road each
 * stop is marked arrived and departed. Miles and drive times come from the map service when a map key is set up
 * for the site, else from an estimate, and the screen says which. (Before 2026-12-01 this screen drew a made-up route.)
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material'
import { Add as AddIcon, ArrowBack as BackIcon, ArrowDownward as DownIcon, ArrowUpward as UpIcon, Delete as DeleteIcon, Edit as EditIcon, Refresh as RefreshIcon } from '@mui/icons-material'
import client from '../../api/client'
import MapComponent from '../../components/MapComponent'
import { hasMap, roadRoute, etasFrom, SOURCE_LABEL } from './freightMap'

const errorText = (e, fallback) => e?.response?.data?.error || fallback
const when = (d) => (d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null)
const drive = (minutes) => (minutes === null || minutes === undefined ? '' : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`)
const place = (s) => [s.city, [s.state, s.zipCode].filter(Boolean).join(' ')].filter(Boolean).join(', ')
const localInput = (d) => { if (!d) return ''; const x = new Date(d); return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }
const STATUS = { PENDING: ['On the dock', 'default'], LOADING: ['Loading', 'info'], IN_TRANSIT: ['On the road', 'primary'], DELIVERED: ['Delivered', 'success'], EXCEPTION: ['Exception', 'error'], CANCELLED: ['Cancelled', 'default'], LOST: ['Lost', 'error'] }

function StopDialog({ shipmentId, stop, onClose, onSaved }) {
  const [form, setForm] = useState({ address: stop?.address || '', city: stop?.city || '', state: stop?.state || '', zipCode: stop?.zipCode || '', scheduledTime: localInput(stop?.scheduledTime), notes: stop?.notes || '' })
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError(null)
    const body = { ...form, scheduledTime: form.scheduledTime ? new Date(form.scheduledTime).toISOString() : null }
    try {
      const res = stop?.id ? await client.put(`/shipments/freight/stops/${stop.id}`, body) : await client.post(`/shipments/freight/shipments/${shipmentId}/stops`, body)
      onSaved(res.data, stop?.id ? `Stop ${stop.stopNumber} saved.` : 'Stop added.')
    } catch (e) { setError(errorText(e, 'The stop did not save.')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth data-testid="stop-dialog">
      <DialogTitle>{stop?.id ? `Edit stop ${stop.stopNumber}` : 'Add a delivery stop'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }} data-testid="stop-dialog-error">{error}</Alert>}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12}><TextField label="Street address" value={form.address} onChange={set('address')} fullWidth size="small" required inputProps={{ 'data-testid': 'stop-address' }} /></Grid>
          <Grid item xs={6}><TextField label="City" value={form.city} onChange={set('city')} fullWidth size="small" inputProps={{ 'data-testid': 'stop-city' }} /></Grid>
          <Grid item xs={2}><TextField label="State" value={form.state} onChange={set('state')} fullWidth size="small" inputProps={{ 'data-testid': 'stop-state', maxLength: 2 }} /></Grid>
          <Grid item xs={4}><TextField label="ZIP code" value={form.zipCode} onChange={set('zipCode')} fullWidth size="small" inputProps={{ 'data-testid': 'stop-zip' }} helperText="Needed for the miles" /></Grid>
          <Grid item xs={6}><TextField label="Appointment" type="datetime-local" value={form.scheduledTime} onChange={set('scheduledTime')} fullWidth size="small" InputLabelProps={{ shrink: true }} inputProps={{ 'data-testid': 'stop-scheduled' }} /></Grid>
          <Grid item xs={6}><TextField label="Notes for the driver" value={form.notes} onChange={set('notes')} fullWidth size="small" inputProps={{ 'data-testid': 'stop-notes' }} /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy} data-testid="stop-save">{stop?.id ? 'Save' : 'Add stop'}</Button>
      </DialogActions>
    </Dialog>
  )
}

/** The route drawn from the points on file, for a site with no map key: the branch and each stop in order. */
function RouteSketch({ origin, stops }) {
  const points = [origin?.point ? { ...origin.point, label: origin.code || 'Location', kind: 'origin' } : null, ...stops.map((s) => (s.point ? { ...s.point, label: String(s.stopNumber), kind: 'stop' } : null))].filter(Boolean)
  if (points.length < 2) return <Alert severity="info" data-testid="route-sketch-none">The route cannot be drawn until the location and each stop have a ZIP code on file.</Alert>
  const W = 720; const H = 300; const pad = 36
  const lats = points.map((p) => p.lat); const lngs = points.map((p) => p.lng)
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2
  const k = Math.cos((midLat * Math.PI) / 180)
  const spanX = Math.max((Math.max(...lngs) - Math.min(...lngs)) * k, 0.02); const spanY = Math.max(Math.max(...lats) - Math.min(...lats), 0.02)
  const scale = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY)
  const x = (p) => W / 2 + ((p.lng - (Math.min(...lngs) + Math.max(...lngs)) / 2) * k) * scale
  const y = (p) => H / 2 - (p.lat - midLat) * scale
  return (
    <Box data-testid="route-sketch">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Route sketch: the location and each stop in order" style={{ background: '#f6f8fa', borderRadius: 8 }}>
        <polyline points={points.map((p) => `${x(p)},${y(p)}`).join(' ')} fill="none" stroke="#1976d2" strokeWidth="3" strokeDasharray="8 5" />
        {points.map((p, i) => (
          <g key={i}>
            <circle cx={x(p)} cy={y(p)} r="15" fill="#fff" stroke={p.kind === 'origin' ? '#2e7d32' : '#b45309'} strokeWidth="3" />
            <text x={x(p)} y={y(p) + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill={p.kind === 'origin' ? '#2e7d32' : '#b45309'}>{p.label}</text>
          </g>
        ))}
      </svg>
      <Typography variant="caption" color="text.secondary">A sketch from the ZIP areas on file, north up, straight lines between stops. With a map key set up for the site this is the road map.</Typography>
    </Box>
  )
}

export default function RouteView() {
  const { shipmentId } = useParams()
  const navigate = useNavigate()
  const [state, setState] = useState({ plan: null, loading: true, error: null })
  const [road, setRoad] = useState(null) // { miles, legs, geometry, coordinates } from the map service
  const [mapNote, setMapNote] = useState(null)
  const [dialog, setDialog] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [notice, setNotice] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [busy, setBusy] = useState(false)

  const show = useCallback(async (plan) => {
    setState({ plan, loading: false, error: null })
    setRoad(null); setMapNote(null)
    if (!hasMap() || !plan.origin || !plan.stops.length) return
    try { setRoad(await roadRoute(plan.origin, plan.stops)) } catch (e) { setMapNote(`The map service gave no route (${e.message}). The estimate is shown instead.`) }
  }, [])
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }))
    try { await show((await client.get(`/shipments/freight/shipments/${shipmentId}/route`)).data) } catch (e) { setState({ plan: null, loading: false, error: errorText(e, 'The route could not be loaded.') }) }
  }, [shipmentId, show])
  useEffect(() => { load() }, [load])

  const act = async (fn, message) => {
    setBusy(true); setActionError(null); setNotice(null)
    try { const res = await fn(); await show(res.data); setNotice(message) } catch (e) { setActionError(errorText(e, 'That did not save.')) } finally { setBusy(false) }
  }
  const plan = state.plan
  const legs = useMemo(() => {
    if (!plan) return []
    if (road && road.legs.length === plan.stops.length) return etasFrom(road.legs, plan.departAt)
    return plan.stops.map((s) => s.leg)
  }, [plan, road])
  const source = road ? 'MAP' : 'ESTIMATE'
  const totalMiles = road ? road.miles : plan?.totals.miles
  const totalMinutes = road ? road.legs.reduce((s, l) => s + l.minutes, 0) : plan?.totals.driveMinutes

  if (state.error) return <Box sx={{ p: 3 }}><Alert severity="error" data-testid="route-error">{state.error}</Alert><Button sx={{ mt: 2 }} startIcon={<BackIcon />} onClick={() => navigate('/freight/comparison')}>Freight Comparison</Button></Box>
  if (!plan) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress aria-label="Loading the route" /></Box>

  const { shipment, origin, stops } = plan
  const saved = stops.filter((s) => s.saved)
  const move = (index, by) => {
    const ids = saved.map((s) => s.id)
    const [id] = ids.splice(index, 1)
    ids.splice(index + by, 0, id)
    act(() => client.put(`/shipments/freight/shipments/${shipment.id}/stops/order`, { stopIds: ids }), 'The stops are in their new order.')
  }
  const mapLocations = road
    ? [{ id: 'origin', type: 'origin', coordinates: road.coordinates[0], name: origin.name, address: [origin.address, origin.city, origin.state].filter(Boolean).join(', ') },
      ...stops.map((s, i) => ({ id: s.id || `stop-${i}`, type: 'stop', stopNumber: s.stopNumber, coordinates: road.coordinates[i + 1], name: `Stop ${s.stopNumber}`, address: [s.address, place(s)].filter(Boolean).join(', '), eta: when(legs[i]?.eta) || undefined }))]
    : []

  return (
    <Box sx={{ p: 3 }} data-testid="route-view" data-shipment={shipment.shipmentNumber}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Box>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography component="h1" variant="h5" fontWeight={700}>Route: {shipment.shipmentNumber}</Typography>
            <Chip size="small" label={STATUS[shipment.status]?.[0] || shipment.status} color={STATUS[shipment.status]?.[1] || 'default'} />
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {shipment.order?.customer || 'No customer on file'} · order {shipment.order?.orderNumber} · {shipment.freightCarrier ? `${shipment.freightCarrier.name}` : shipment.carrierName || 'no carrier chosen'}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" startIcon={<BackIcon />} onClick={() => navigate(`/freight/comparison/${shipment.id}`)} data-testid="route-back">Compare carriers</Button>
          <Button variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={state.loading}>Refresh</Button>
          {shipment.canPlan && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialog({})} data-testid="stop-add">Add stop</Button>}
        </Stack>
      </Stack>

      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)} data-testid="route-notice">{notice}</Alert>}
      {actionError && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setActionError(null)} data-testid="route-action-error">{actionError}</Alert>}

      <Grid container spacing={2} sx={{ mb: 2 }}>
        {[
          ['Leaves from', origin ? `${origin.code} ${origin.name}` : 'No location on file', origin ? [origin.address, origin.city, [origin.state, origin.zipCode].filter(Boolean).join(' ')].filter(Boolean).join(', ') : ''],
          ['Stops', String(stops.length), stops.length === 0 ? 'No delivery address on file' : `${shipment.weightLb === null ? 'No weight on file' : `${Number(shipment.weightLb).toLocaleString('en-US')} lb`} on board`],
          ['Miles', totalMiles === null || totalMiles === undefined ? 'Not known' : Number(totalMiles).toLocaleString('en-US'), totalMinutes === null || totalMinutes === undefined ? '' : `${drive(totalMinutes)} of driving`],
          ['Departure', when(plan.departAt) || 'Not scheduled', plan.departFrom === 'LEFT' ? 'Left the dock' : plan.departFrom === 'SCHEDULED' ? 'Scheduled date on the shipment' : 'Set the scheduled date on the Shipping screen to see arrival times'],
        ].map(([label, value, sub]) => (
          <Grid item xs={12} sm={6} md={3} key={label}>
            <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
              <Typography variant="caption" color="text.secondary">{label}</Typography>
              <Typography variant="h6" data-testid={`route-${label.toLowerCase().replace(/\s+/g, '-')}`}>{value}</Typography>
              <Typography variant="caption" color="text.secondary">{sub}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>

      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        {totalMiles !== null && totalMiles !== undefined && <Chip size="small" color={source === 'MAP' ? 'success' : 'default'} label={SOURCE_LABEL[source]} data-testid="route-source" data-source={source} />}
        {source === 'ESTIMATE' && totalMiles !== null && <Typography variant="caption" color="text.secondary">Drive time at {plan.estimate.averageMph} mph, {plan.estimate.stopMinutes} minutes at each stop.</Typography>}
        {mapNote && <Typography variant="caption" color="warning.main">{mapNote}</Typography>}
      </Stack>
      {plan.estimate.missing.length > 0 && !road && (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="route-missing">No ZIP code or coordinates on file for {plan.estimate.missing.join(' and ')}, so the miles and arrival times cannot be worked out. Add the ZIP code to the stop{plan.estimate.missing.includes('the location') ? ', and the location ZIP code on Admin, Locations' : ''}.</Alert>
      )}

      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        {hasMap() && road
          ? <MapComponent locations={mapLocations} routes={[{ geometry: road.geometry, distance: road.miles, duration: totalMinutes }]} height="420px" showStyleSwitcher={false} />
          : <RouteSketch origin={origin} stops={stops} />}
      </Paper>

      {stops.length > 0 && !stops[0].saved && (
        <Alert severity="info" sx={{ mb: 2 }} data-testid="route-unsaved"
          action={shipment.canPlan ? <Button color="inherit" size="small" onClick={() => setDialog({ address: stops[0].address, city: stops[0].city, state: stops[0].state, zipCode: stops[0].zipCode })} data-testid="route-save-first">Save as stop 1</Button> : null}>
          This shipment has no stops of its own yet, so it delivers to {stops[0].from === 'ORDER_SHIP_TO' ? 'the ship-to address on its order' : 'the customer address on file'}. Save it as a stop to add more stops or an appointment.
        </Alert>
      )}

      {stops.length === 0 ? (
        <Alert severity="warning" data-testid="route-none">No delivery address is on file for this shipment or its order. Add a stop.</Alert>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" data-testid="route-stop-table">
            <TableHead>
              <TableRow>
                <TableCell>Stop</TableCell><TableCell>Deliver to</TableCell><TableCell align="right">Leg</TableCell><TableCell align="right">From the location</TableCell>
                <TableCell>Expected arrival</TableCell><TableCell>Appointment</TableCell><TableCell>Status</TableCell><TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {stops.map((s, i) => {
                const leg = legs[i]
                const late = leg?.eta && s.scheduledTime && !s.arrivedAt && new Date(leg.eta) > new Date(s.scheduledTime)
                return (
                  <TableRow key={s.id || 'order-address'} hover data-testid="route-stop-row">
                    <TableCell><Chip size="small" color="warning" variant="outlined" label={s.stopNumber} /></TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600} data-testid="route-stop-address">{s.address || 'No street address on file'}</Typography>
                      <Typography variant="caption" color="text.secondary">{place(s) || 'No town on file'}{s.notes ? ` · ${s.notes}` : ''}</Typography>
                    </TableCell>
                    <TableCell align="right" data-testid="route-stop-leg">{leg ? `${Number(leg.miles).toLocaleString('en-US')} mi` : 'Not known'}{leg && <Typography variant="caption" color="text.secondary" display="block">{drive(leg.minutes)}</Typography>}</TableCell>
                    <TableCell align="right">{leg ? `${Number(leg.milesFromStart).toLocaleString('en-US')} mi` : ''}</TableCell>
                    <TableCell data-testid="route-stop-eta">{leg?.eta ? when(leg.eta) : leg ? 'No departure time yet' : 'Not known'}{late && <Chip size="small" color="error" label="After the appointment" sx={{ ml: 1 }} />}</TableCell>
                    <TableCell>{when(s.scheduledTime) || 'None'}</TableCell>
                    <TableCell data-testid="route-stop-status">
                      {s.departedAt ? <Chip size="small" color="success" label={`Departed ${when(s.departedAt)}`} /> : s.arrivedAt ? <Chip size="small" color="info" label={`Arrived ${when(s.arrivedAt)}`} /> : <Chip size="small" variant="outlined" label="Not reached" />}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {s.saved && shipment.status === 'IN_TRANSIT' && !s.arrivedAt && <Button size="small" variant="contained" disabled={busy} onClick={() => act(() => client.put(`/shipments/freight/stops/${s.id}`, { arrivedAt: new Date().toISOString() }), `Stop ${s.stopNumber} marked arrived.`)} data-testid="stop-arrive">Arrived</Button>}
                      {s.saved && shipment.status === 'IN_TRANSIT' && s.arrivedAt && !s.departedAt && <Button size="small" variant="contained" disabled={busy} onClick={() => act(() => client.put(`/shipments/freight/stops/${s.id}`, { departedAt: new Date().toISOString() }), `Stop ${s.stopNumber} marked departed.`)} data-testid="stop-depart">Departed</Button>}
                      {s.saved && shipment.canPlan && (
                        <>
                          <Tooltip title="Earlier"><span><IconButton size="small" aria-label={`Move stop ${s.stopNumber} earlier`} disabled={busy || i === 0} onClick={() => move(i, -1)} data-testid="stop-up"><UpIcon fontSize="small" /></IconButton></span></Tooltip>
                          <Tooltip title="Later"><span><IconButton size="small" aria-label={`Move stop ${s.stopNumber} later`} disabled={busy || i === saved.length - 1} onClick={() => move(i, 1)} data-testid="stop-down"><DownIcon fontSize="small" /></IconButton></span></Tooltip>
                          <Tooltip title="Edit stop"><IconButton size="small" aria-label={`Edit stop ${s.stopNumber}`} onClick={() => setDialog(s)} data-testid="stop-edit"><EditIcon fontSize="small" /></IconButton></Tooltip>
                          <Tooltip title="Remove stop"><IconButton size="small" aria-label={`Remove stop ${s.stopNumber}`} onClick={() => setConfirm(s)} data-testid="stop-delete"><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {!shipment.canPlan && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>{shipment.status === 'IN_TRANSIT' ? 'The shipment is on the road: the stops are fixed, and each is marked arrived and departed here.' : 'This shipment is closed; its route can no longer be changed.'}</Typography>}

      {dialog && <StopDialog shipmentId={shipment.id} stop={dialog} onClose={() => setDialog(null)} onSaved={(data, message) => { setDialog(null); setActionError(null); show(data); setNotice(message) }} />}
      {confirm && (
        <Dialog open onClose={() => setConfirm(null)} data-testid="stop-confirm">
          <DialogTitle>Remove stop {confirm.stopNumber}?</DialogTitle>
          <DialogContent><Typography variant="body2">{confirm.address}{place(confirm) ? `, ${place(confirm)}` : ''}. The stops after it move up.</Typography></DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirm(null)}>Keep</Button>
            <Button color="error" variant="contained" data-testid="stop-confirm-remove" onClick={() => { const s = confirm; setConfirm(null); act(() => client.delete(`/shipments/freight/stops/${s.id}`), `Stop ${s.stopNumber} removed.`) }}>Remove</Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  )
}
