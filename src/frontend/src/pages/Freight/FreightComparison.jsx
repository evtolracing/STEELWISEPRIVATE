/**
 * Freight Comparison: what each carrier on file would charge to deliver a real shipment, and the choice saved on it.
 * The prices come from the rate tables the business keeps on the "Carriers and rates" tab; no carrier system is
 * connected. Distance is road miles from the map service when a map key is set up, else an estimate, and the
 * screen says which. (Before 2026-12-01 this screen showed made-up carriers and quotes.)
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, FormControlLabel, FormGroup, Grid, List, ListItemButton, ListItemText, MenuItem, Paper, Stack,
  Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material'
import { CheckCircle as ChosenIcon, Map as MapIcon, Refresh as RefreshIcon, Route as RouteIcon } from '@mui/icons-material'
import client from '../../api/client'
import CarrierRates, { CARRIER_TYPE } from './CarrierRates'
import { hasMap, roadRoute, SOURCE_LABEL } from './freightMap'

const errorText = (e, fallback) => e?.response?.data?.error || fallback
const usd = (n) => `$${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const lb = (n) => (n === null || n === undefined ? 'No weight on file' : `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 })} lb`)
const day = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Not set')
const STATUS = { PENDING: ['On the dock', 'default'], LOADING: ['Loading', 'info'], IN_TRANSIT: ['On the road', 'primary'], DELIVERED: ['Delivered', 'success'], EXCEPTION: ['Exception', 'error'], CANCELLED: ['Cancelled', 'default'], LOST: ['Lost', 'error'] }
const ACCESSORIAL = { liftgate: 'Liftgate', tarp: 'Tarp', oversize: 'Oversize load', residential: 'Residential delivery' }
const VIEWS = { open: 'On the dock', chosen: 'Carrier chosen', all: 'All shipments' }

function ShipmentList({ selectedId, onSelect, reloadKey }) {
  const [view, setView] = useState('open')
  const [search, setSearch] = useState('')
  const [state, setState] = useState({ rows: [], total: 0, loading: true, error: null })
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }))
    try {
      const res = await client.get('/shipments/freight/shipments', { params: { view, ...(search.trim() && { search: search.trim() }) } })
      setState({ rows: Array.isArray(res.data) ? res.data : [], total: Number(res.headers?.['x-total-count']) || 0, loading: false, error: null })
    } catch (e) { setState({ rows: [], total: 0, loading: false, error: errorText(e, 'The shipments could not be loaded.') }) }
  }, [view, search])
  useEffect(() => { const t = setTimeout(load, search ? 300 : 0); return () => clearTimeout(t) }, [load, search, reloadKey])
  const { rows, total, loading, error } = state
  return (
    <Paper variant="outlined" sx={{ height: '100%' }} data-testid="freight-shipments">
      <Stack spacing={1.5} sx={{ p: 2, pb: 1 }}>
        <Stack direction="row" spacing={1}>
          <TextField select size="small" label="Shipments" value={view} onChange={(e) => setView(e.target.value)} sx={{ minWidth: 150 }} SelectProps={{ SelectDisplayProps: { 'data-testid': 'freight-view' } }}>
            {Object.entries(VIEWS).map(([k, v]) => <MenuItem key={k} value={k} data-testid={`freight-view-${k}`}>{v}</MenuItem>)}
          </TextField>
          <TextField size="small" label="Search" placeholder="Shipment, order, customer" value={search} onChange={(e) => setSearch(e.target.value)} fullWidth inputProps={{ 'data-testid': 'freight-search' }} />
        </Stack>
        <Typography variant="caption" color="text.secondary" data-testid="freight-shipment-count">
          {loading ? 'Loading' : `${rows.length}${total > rows.length ? ` of ${total}` : ''} shipment${rows.length === 1 ? '' : 's'}`}
        </Typography>
      </Stack>
      {error && <Alert severity="error" sx={{ m: 2 }}>{error}</Alert>}
      {!loading && !error && rows.length === 0 && (
        <Alert severity="info" sx={{ m: 2 }} data-testid="freight-shipments-none">
          {view === 'open' ? 'No shipment is on the dock. Plan one on the Shipment Planner.' : view === 'chosen' ? 'No shipment has a carrier chosen here yet.' : 'No shipment matches.'}
        </Alert>
      )}
      <List dense disablePadding sx={{ maxHeight: 620, overflowY: 'auto' }}>
        {rows.map((s) => (
          <ListItemButton key={s.id} selected={s.id === selectedId} onClick={() => onSelect(s.id)} divider data-testid="freight-shipment-row" data-number={s.shipmentNumber}>
            <ListItemText
              primary={<Stack direction="row" spacing={1} alignItems="center"><Typography variant="body2" fontWeight={700}>{s.shipmentNumber}</Typography><Chip size="small" label={STATUS[s.status]?.[0] || s.status} color={STATUS[s.status]?.[1] || 'default'} /></Stack>}
              secondary={<>
                {s.order?.customer || 'No customer on file'} · {s.order?.orderNumber}<br />
                {s.fromLocation ? s.fromLocation.name : 'No location'} to {s.deliverTo || 'no address on file'} · {lb(s.weightLb)}<br />
                {s.freightCarrier ? `${s.freightCarrier.name} · ${usd(s.freightCost)} · ${s.freightTransitDays} day${s.freightTransitDays === 1 ? '' : 's'}` : 'No carrier chosen'}
              </>}
              secondaryTypographyProps={{ component: 'div' }}
            />
          </ListItemButton>
        ))}
      </List>
    </Paper>
  )
}

function Comparison({ shipmentId, ratesKey, onSaved }) {
  const navigate = useNavigate()
  const [accessorials, setAccessorials] = useState([])
  const [distance, setDistance] = useState({ source: null, miles: null }) // what the screen asks the server to use; null = the server's estimate
  const [entered, setEntered] = useState('')
  const [state, setState] = useState({ data: null, loading: true, error: null })
  const [busy, setBusy] = useState(null)
  const [notice, setNotice] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [mapNote, setMapNote] = useState(null)

  const params = useMemo(() => ({ ...(accessorials.length && { accessorials: accessorials.join(',') }), ...(distance.source && { miles: distance.miles, source: distance.source }) }), [accessorials, distance])
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }))
    try {
      const res = await client.get(`/shipments/freight/shipments/${shipmentId}/quote`, { params })
      setState({ data: res.data, loading: false, error: null })
      return res.data
    } catch (e) { setState({ data: null, loading: false, error: errorText(e, 'The shipment could not be priced.') }); return null }
  }, [shipmentId, params])
  useEffect(() => { load() }, [load, ratesKey])

  // A new shipment starts from what is saved on it, or from the server's estimate.
  useEffect(() => {
    let live = true
    setNotice(null); setActionError(null); setMapNote(null); setEntered(''); setAccessorials([]); setDistance({ source: null, miles: null })
    client.get(`/shipments/freight/shipments/${shipmentId}/quote`).then(async (res) => {
      if (!live) return
      const s = res.data.shipment
      if (s.freightAccessorials?.length) setAccessorials(s.freightAccessorials)
      if (s.freightCarrier && s.freightDistanceSource && s.freightDistanceSource !== 'ESTIMATE' && s.freightDistanceMiles) {
        setDistance({ source: s.freightDistanceSource, miles: s.freightDistanceMiles })
      } else if (hasMap() && res.data.stops.length && res.data.shipment.canChoose) {
        try {
          const plan = (await client.get(`/shipments/freight/shipments/${shipmentId}/route`)).data
          const route = await roadRoute(plan.origin, plan.stops)
          if (live) setDistance({ source: 'MAP', miles: route.miles })
        } catch (e) { if (live) setMapNote(`The map service gave no route (${e.message}). The estimate is used instead.`) }
      }
    }).catch(() => { /* the main load shows the error */ })
    return () => { live = false }
  }, [shipmentId])

  const choose = async (quote) => {
    setBusy(quote.carrierId); setActionError(null); setNotice(null)
    try {
      await client.put(`/shipments/freight/shipments/${shipmentId}/carrier`, { carrierId: quote.carrierId, accessorials, ...(distance.source && { miles: distance.miles, source: distance.source }) })
      setNotice(`${quote.name} chosen for ${state.data.shipment.shipmentNumber}: ${usd(quote.total)}, ${quote.transitDays} day${quote.transitDays === 1 ? '' : 's'} in transit. It is saved on the shipment.`)
      await load(); onSaved()
    } catch (e) { setActionError(errorText(e, 'The carrier was not saved.')) } finally { setBusy(null) }
  }
  const clear = async () => {
    setBusy('clear'); setActionError(null); setNotice(null)
    try {
      await client.delete(`/shipments/freight/shipments/${shipmentId}/carrier`)
      setNotice('The carrier choice was taken back. No carrier is saved on the shipment.')
      await load(); onSaved()
    } catch (e) { setActionError(errorText(e, 'The choice was not cleared.')) } finally { setBusy(null) }
  }
  const useEntered = () => {
    const miles = Number(entered)
    if (!(miles > 0 && miles <= 6000)) { setActionError('Enter the miles as a number from 1 to 6000.'); return }
    setActionError(null); setDistance({ source: 'ENTERED', miles })
  }

  const { data, loading, error } = state
  if (error) return <Alert severity="error" data-testid="freight-quote-error">{error}</Alert>
  if (!data) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress aria-label="Pricing the shipment" /></Box>
  const { shipment, load: priced, quotes, stops } = data
  const can = quotes.filter((q) => q.available)
  const cannot = quotes.filter((q) => !q.available)
  const cheapest = can[0]
  const fastest = can.length ? can.reduce((a, b) => (b.transitDays < a.transitDays ? b : a)) : null
  const chosenId = shipment.freightCarrier?.id

  return (
    <Stack spacing={2} data-testid="freight-comparison" data-shipment={shipment.shipmentNumber}>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1}>
          <Box>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="h6" fontWeight={700} data-testid="freight-shipment-number">{shipment.shipmentNumber}</Typography>
              <Chip size="small" label={STATUS[shipment.status]?.[0] || shipment.status} color={STATUS[shipment.status]?.[1] || 'default'} />
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {shipment.order?.customer || 'No customer on file'} · order {shipment.order?.orderNumber} · promised {day(shipment.order?.promisedDate)}
            </Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {shipment.fromLocation ? `${shipment.fromLocation.code} ${shipment.fromLocation.name}` : 'No location on file'} to {shipment.deliverTo || 'no delivery address on file'}
              {stops.length > 1 ? ` (${stops.length} stops)` : ''}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} alignItems="flex-start">
            <Button variant="outlined" startIcon={<RouteIcon />} onClick={() => navigate(`/freight/route/${shipment.id}`)} data-testid="freight-open-route">Route and stops</Button>
            <Button variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
          </Stack>
        </Stack>
        <Grid container spacing={2} sx={{ mt: 0.5 }}>
          <Grid item xs={12} sm={3}>
            <Typography variant="caption" color="text.secondary">Weight</Typography>
            <Typography variant="h6" data-testid="freight-weight">{lb(priced.weightLb)}</Typography>
          </Grid>
          <Grid item xs={12} sm={4}>
            <Typography variant="caption" color="text.secondary">Distance</Typography>
            <Typography variant="h6" data-testid="freight-miles">{data.distance.miles === null ? 'Not known' : `${Number(data.distance.miles).toLocaleString('en-US')} miles`}</Typography>
            {data.distance.source && <Chip size="small" icon={<MapIcon />} color={data.distance.source === 'MAP' ? 'success' : 'default'} label={SOURCE_LABEL[data.distance.source]} data-testid="freight-distance-source" data-source={data.distance.source} />}
            {data.distance.miles === null && <Typography variant="caption" color="error" display="block" data-testid="freight-distance-missing">No ZIP code or coordinates on file for {data.distance.missing.join(' and ')}. Enter the miles, or add the ZIP code.</Typography>}
          </Grid>
          <Grid item xs={12} sm={5}>
            <Stack direction="row" spacing={1} alignItems="center">
              <TextField size="small" type="number" label="Miles, if you know them" value={entered} onChange={(e) => setEntered(e.target.value)} sx={{ width: 190 }} inputProps={{ 'data-testid': 'freight-miles-entered', min: 1 }} />
              <Button size="small" variant="outlined" onClick={useEntered} disabled={!entered} data-testid="freight-miles-use">Use</Button>
              {distance.source && <Button size="small" onClick={() => { setDistance({ source: null, miles: null }); setEntered('') }} data-testid="freight-miles-reset">Back to the estimate</Button>}
            </Stack>
            {!hasMap() && <Typography variant="caption" color="text.secondary">No map key is set up for this site, so road miles are estimated.</Typography>}
            {mapNote && <Typography variant="caption" color="warning.main" display="block">{mapNote}</Typography>}
          </Grid>
        </Grid>
        <FormGroup row sx={{ mt: 1 }}>
          {data.accessorialsOffered.map((a) => (
            <FormControlLabel key={a} label={ACCESSORIAL[a] || a} control={<Checkbox size="small" checked={accessorials.includes(a)} onChange={(e) => setAccessorials((list) => (e.target.checked ? [...list, a] : list.filter((x) => x !== a)))} inputProps={{ 'data-testid': `freight-accessorial-${a}` }} />} />
          ))}
        </FormGroup>
      </Paper>

      {notice && <Alert severity="success" onClose={() => setNotice(null)} data-testid="freight-notice">{notice}</Alert>}
      {actionError && <Alert severity="error" onClose={() => setActionError(null)} data-testid="freight-action-error">{actionError}</Alert>}
      {shipment.freightCarrier && (
        <Alert severity="info" icon={<ChosenIcon />} data-testid="freight-chosen" action={shipment.canChoose ? <Button color="inherit" size="small" onClick={clear} disabled={busy === 'clear'} data-testid="freight-clear">Take back</Button> : null}>
          Chosen: <strong>{shipment.freightCarrier.name}</strong>, {usd(shipment.freightCost)}, {shipment.freightTransitDays} day{shipment.freightTransitDays === 1 ? '' : 's'} in transit,
          {' '}{Number(shipment.freightDistanceMiles).toLocaleString('en-US')} miles ({(SOURCE_LABEL[shipment.freightDistanceSource] || '').toLowerCase()}), saved {day(shipment.freightQuotedAt)}.
        </Alert>
      )}
      {!shipment.canChoose && <Alert severity="info" data-testid="freight-closed">This shipment has left the dock, so its carrier can no longer be changed. The prices below are what the rate tables say today.</Alert>}

      {data.carriersOnFile === 0 ? (
        <Alert severity="warning" data-testid="freight-no-carriers">No active carrier is on file. Add your carriers and their rates on the Carriers and rates tab.</Alert>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" data-testid="freight-quotes">
            <TableHead>
              <TableRow>
                <TableCell>Carrier</TableCell><TableCell>Rate used</TableCell><TableCell align="right">Linehaul</TableCell><TableCell align="right">Fuel</TableCell>
                <TableCell align="right">Stops and extras</TableCell><TableCell align="right">Total</TableCell><TableCell align="right">Transit</TableCell><TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {can.map((q) => (
                <TableRow key={q.carrierId} hover selected={q.carrierId === chosenId} data-testid="freight-quote-row" data-code={q.code}>
                  <TableCell>
                    <Typography variant="body2" fontWeight={700}>{q.name}</Typography>
                    <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                      <Chip size="small" variant="outlined" label={CARRIER_TYPE[q.carrierType] || q.carrierType} />
                      {q.carrierId === cheapest?.carrierId && <Chip size="small" color="success" label="Lowest cost" />}
                      {q.carrierId === fastest?.carrierId && can.some((x) => x.transitDays !== fastest.transitDays) && <Chip size="small" color="info" label="Fastest" />}
                      {q.carrierId === chosenId && <Chip size="small" color="primary" icon={<ChosenIcon />} label="Chosen" />}
                    </Stack>
                  </TableCell>
                  <TableCell>{q.rateName}{q.minimumApplied && <Typography variant="caption" color="text.secondary" display="block">Minimum charge applies</Typography>}</TableCell>
                  <TableCell align="right">{usd(q.linehaul)}</TableCell>
                  <TableCell align="right">{usd(q.fuel)}<Typography variant="caption" color="text.secondary" display="block">{q.fuelPct}%</Typography></TableCell>
                  <TableCell align="right">
                    {usd(q.stops + q.accessorialTotal)}
                    {(q.extraStops > 0 || q.accessorials.length > 0) && <Typography variant="caption" color="text.secondary" display="block">{[q.extraStops > 0 ? `${q.extraStops} extra stop${q.extraStops === 1 ? '' : 's'}` : null, ...q.accessorials.map((a) => a.label)].filter(Boolean).join(', ')}</Typography>}
                  </TableCell>
                  <TableCell align="right"><Typography variant="body1" fontWeight={700} data-testid="freight-quote-total">{usd(q.total)}</Typography></TableCell>
                  <TableCell align="right">{q.transitDays} day{q.transitDays === 1 ? '' : 's'}</TableCell>
                  <TableCell align="right">
                    <Tooltip title={shipment.canChoose ? '' : 'The shipment has left the dock'}>
                      <span><Button size="small" variant={q.carrierId === chosenId ? 'outlined' : 'contained'} disabled={!shipment.canChoose || busy !== null} onClick={() => choose(q)} data-testid="freight-choose">{q.carrierId === chosenId ? 'Save again' : 'Choose'}</Button></span>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
              {cannot.map((q) => (
                <TableRow key={q.carrierId} data-testid="freight-quote-unavailable" data-code={q.code}>
                  <TableCell><Typography variant="body2" color="text.secondary">{q.name}</Typography><Chip size="small" variant="outlined" label={CARRIER_TYPE[q.carrierType] || q.carrierType} sx={{ mt: 0.5 }} /></TableCell>
                  <TableCell colSpan={7}><Typography variant="body2" color="text.secondary">Cannot be priced: {q.reason}</Typography></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <Typography variant="caption" color="text.secondary">
        Prices are worked out from your own rate tables: the charge per mile, per hundredweight or flat, never less than the minimum; fuel as a percentage of that; then extra stops and accessorials. Where a carrier has more than one rate that applies, the lowest is used.
      </Typography>
    </Stack>
  )
}

export default function FreightComparison() {
  const { shipmentId } = useParams()
  const navigate = useNavigate()
  const [tab, setTab] = useState('compare')
  const [listKey, setListKey] = useState(0)
  const [ratesKey, setRatesKey] = useState(0)

  return (
    <Box sx={{ p: 3 }}>
      <Box sx={{ mb: 2 }}>
        <Typography component="h1" variant="h5" fontWeight={700}>Freight Comparison</Typography>
        <Typography variant="body2" color="text.secondary">Price a shipment with every carrier on file, choose one, and the carrier, cost and transit days are saved on the shipment.</Typography>
      </Box>
      <Tabs value={tab} onChange={(e, v) => setTab(v)} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Tab value="compare" label="Compare carriers" data-testid="freight-tab-compare" />
        <Tab value="rates" label="Carriers and rates" data-testid="freight-tab-rates" />
      </Tabs>
      {tab === 'rates' ? <CarrierRates onChanged={() => setRatesKey((k) => k + 1)} /> : (
        <Grid container spacing={2}>
          <Grid item xs={12} md={4} lg={3.5}>
            <ShipmentList selectedId={shipmentId} reloadKey={listKey} onSelect={(id) => navigate(`/freight/comparison/${id}`)} />
          </Grid>
          <Grid item xs={12} md={8} lg={8.5}>
            {shipmentId
              ? <Comparison key={shipmentId} shipmentId={shipmentId} ratesKey={ratesKey} onSaved={() => setListKey((k) => k + 1)} />
              : <Alert severity="info" data-testid="freight-pick">Pick a shipment on the left to see what each carrier would charge.</Alert>}
          </Grid>
        </Grid>
      )}
    </Box>
  )
}
