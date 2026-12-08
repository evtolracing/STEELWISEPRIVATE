/**
 * Shipment Planner: confirmed orders with finished work and nothing on the dock yet, soonest promise first.
 * "Plan shipment" opens the Shipping screen with the order found. (Before 2026-11-22 this screen showed
 * made-up orders and a list of branches that did not exist.)
 * Below them: the shipments already planned and still on the dock, each with its carrier and freight cost, and
 * a way into Freight Comparison and the route (2026-12-01).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Alert, Box, Button, Chip, CircularProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { Refresh as RefreshIcon, LocalShipping as ShipIcon, CompareArrows as CompareIcon, Route as RouteIcon } from '@mui/icons-material'
import client from '../../api/client'
import { daysToPromise } from './freightView'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const day = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Not set')
const usd = (n) => `$${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Shipments planned and still on the dock: the carrier chosen for each, or a way to choose one. */
function PlannedShipments({ reloadKey }) {
  const navigate = useNavigate()
  const [state, setState] = useState({ rows: [], loading: true, error: null })
  useEffect(() => {
    let live = true
    client.get('/shipments/freight/shipments', { params: { view: 'open' } })
      .then((res) => { if (live) setState({ rows: Array.isArray(res.data) ? res.data : [], loading: false, error: null }) })
      .catch((e) => { if (live) setState({ rows: [], loading: false, error: e.response?.data?.error || 'The planned shipments could not be loaded.' }) })
    return () => { live = false }
  }, [reloadKey])
  const { rows, loading, error } = state
  return (
    <Box sx={{ mt: 4 }} data-testid="freight-planned">
      <Typography component="h2" variant="h6" fontWeight={700}>Planned shipments on the dock</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>Compare what each carrier would charge and choose one before the truck is loaded.</Typography>
      {error && <Alert severity="error">{error}</Alert>}
      {!error && !loading && rows.length === 0 && <Alert severity="info" data-testid="freight-planned-none">No shipment is on the dock.</Alert>}
      {rows.length > 0 && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" data-testid="freight-planned-table">
            <TableHead>
              <TableRow>
                <TableCell>Shipment</TableCell><TableCell>Customer</TableCell><TableCell>From</TableCell><TableCell>Deliver to</TableCell>
                <TableCell align="right">Weight</TableCell><TableCell>Carrier</TableCell><TableCell align="right">Freight</TableCell><TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.id} hover data-testid="freight-planned-row" data-number={s.shipmentNumber}>
                  <TableCell><Typography variant="body2" fontWeight={700}>{s.shipmentNumber}</Typography><Typography variant="caption" color="text.secondary">{s.order?.orderNumber}</Typography></TableCell>
                  <TableCell>{s.order?.customer || 'No customer on file'}</TableCell>
                  <TableCell>{s.fromLocation ? `${s.fromLocation.code} ${s.fromLocation.name}` : 'None on file'}</TableCell>
                  <TableCell>{s.deliverTo || 'Not on file'}</TableCell>
                  <TableCell align="right">{s.weightLb === null ? 'Not on file' : `${Number(s.weightLb).toLocaleString('en-US', { maximumFractionDigits: 0 })} lb`}</TableCell>
                  <TableCell>{s.freightCarrier ? s.freightCarrier.name : <Chip size="small" color="warning" label="Not chosen" />}</TableCell>
                  <TableCell align="right">{s.freightCarrier ? `${usd(s.freightCost)} · ${s.freightTransitDays} d` : ''}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    <Button size="small" variant={s.freightCarrier ? 'outlined' : 'contained'} startIcon={<CompareIcon />} onClick={() => navigate(`/freight/comparison/${s.id}`)} data-testid="freight-planned-compare">Compare freight</Button>
                    <Button size="small" sx={{ ml: 1 }} startIcon={<RouteIcon />} onClick={() => navigate(`/freight/route/${s.id}`)} data-testid="freight-planned-route">Route</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Box>
  )
}

export default function ShipmentPlanner() {
  const navigate = useNavigate()
  const [state, setState] = useState({ orders: [], loading: true, error: null })
  const [branch, setBranch] = useState('ALL')
  const [reloadKey, setReloadKey] = useState(0)
  const load = useCallback(async () => {
    setReloadKey((k) => k + 1)
    setState((s) => ({ ...s, loading: true, error: null }))
    try {
      const res = await client.get('/shipments/ready-orders')
      setState({ orders: Array.isArray(res.data) ? res.data : [], loading: false, error: null })
    } catch (e) {
      setState({ orders: [], loading: false, error: e.response?.data?.error || 'The orders could not be loaded.' })
    }
  }, [])
  useEffect(() => { load() }, [load])

  const { orders, loading, error } = state
  // The branch filter offers the branches these orders were sold at, nothing else.
  const branches = useMemo(() => [...new Map(orders.filter((o) => o.location).map((o) => [o.location.id, o.location])).values()].sort((a, b) => a.name.localeCompare(b.name)), [orders])
  const shown = branch === 'ALL' ? orders : orders.filter((o) => (branch === 'NONE' ? !o.location : o.location?.id === branch))
  const now = new Date()

  return (
    <Box sx={{ p: 3 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Box>
          <Typography component="h1" variant="h5" fontWeight={700}>Shipment Planner</Typography>
          <Typography variant="body2" color="text.secondary">Confirmed orders with work ready to ship and no shipment on the dock yet. A job is marked shipped when its shipment is dispatched on the Shipping screen.</Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center">
          <SearchableTextField size="small" label="Selling location" value={branch} onChange={(e) => setBranch(e.target.value)} sx={{ minWidth: 220 }}>
            <MenuItem value="ALL">All locations</MenuItem>
            {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
            {orders.some((o) => !o.location) && <MenuItem value="NONE">No location on file</MenuItem>}
          </SearchableTextField>
          <Button variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
        </Stack>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }} data-testid="freight-planner-error">{error}</Alert>}
      {loading && orders.length === 0 ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress aria-label="Loading orders" /></Box>
      ) : !error && shown.length === 0 ? (
        <Alert severity="info" data-testid="freight-planner-none">No order is waiting for a shipment.</Alert>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" data-testid="freight-planner-table">
            <TableHead>
              <TableRow>
                <TableCell>Order</TableCell><TableCell>Customer</TableCell><TableCell>Deliver to</TableCell><TableCell>Selling location</TableCell>
                <TableCell>Promised</TableCell><TableCell>Work</TableCell><TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {shown.map((o) => {
                const days = daysToPromise(o, now)
                const to = [o.shipToCity || o.buyer?.city, o.shipToState || o.buyer?.state].filter(Boolean).join(', ')
                return (
                  <TableRow key={o.id} hover data-testid="freight-planner-row">
                    <TableCell><Typography variant="body2" fontWeight={700}>{o.orderNumber}</Typography></TableCell>
                    <TableCell>{o.buyer?.name || 'No customer on file'}</TableCell>
                    <TableCell>{to || 'Not on file'}</TableCell>
                    <TableCell>{o.location ? `${o.location.code} ${o.location.name}` : 'None on file'}</TableCell>
                    <TableCell>
                      {day(o.promisedDate)}{' '}
                      {days !== null && days < 0 && <Chip size="small" color="error" label={`${-days} ${days === -1 ? 'day' : 'days'} late`} />}
                      {days !== null && days >= 0 && days <= 1 && <Chip size="small" color="warning" label={days === 0 ? 'Today' : 'Tomorrow'} />}
                    </TableCell>
                    <TableCell>
                      {o.jobsReady} ready{o.jobsStillOpen > 0 ? `, ${o.jobsStillOpen} still in work` : ''}
                    </TableCell>
                    <TableCell align="right">
                      <Button size="small" variant="contained" startIcon={<ShipIcon />} onClick={() => navigate(`/shipping?order=${encodeURIComponent(o.orderNumber)}`)}>Plan shipment</Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <PlannedShipments reloadKey={reloadKey} />
    </Box>
  )
}
