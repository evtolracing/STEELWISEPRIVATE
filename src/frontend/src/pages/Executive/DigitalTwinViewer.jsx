/**
 * Executive > Digital Twin: one branch's plant as it stands now. Each work center with the job running on it, how
 * many jobs wait for it, the share of today's minutes worked (from the time clock) and whether it is down; the
 * stock on hand by category; and the trucks leaving and arriving today. It reads the records the floor writes and
 * reads them again every 30 seconds. (Before 2026-12-01 this screen drew plants and figures that did not exist.)
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Alert, Box, Button, Chip, CircularProgress, FormControlLabel, Grid, LinearProgress, MenuItem, Paper, Stack, Switch,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material'
import { Refresh as RefreshIcon } from '@mui/icons-material'
import client from '../../api/client'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const REFRESH_SECONDS = 30
const errorText = (e, fallback) => e?.response?.data?.error || fallback
const clock = (d) => (d ? new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '')
const when = (d) => (d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
const dayOf = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'No date')
const qty = (n) => Number(n).toLocaleString('en-US')
const STATE = {
  RUNNING: { label: 'Running', color: 'success', border: '#2e7d32' },
  WAITING: { label: 'Jobs waiting', color: 'warning', border: '#ed6c02' },
  IDLE: { label: 'Idle', color: 'default', border: '#9e9e9e' },
  DOWN: { label: 'Down', color: 'error', border: '#d32f2f' },
  OFFLINE: { label: 'Not in use', color: 'default', border: '#bdbdbd' },
}
const SHIP = { PENDING: ['On the dock', 'default'], LOADING: ['Loading', 'info'], IN_TRANSIT: ['On the road', 'primary'], DELIVERED: ['Delivered', 'success'], EXCEPTION: ['Exception', 'error'], LOST: ['Lost', 'error'], CANCELLED: ['Cancelled', 'default'] }

function WorkCenterCard({ wc, onOpenJob }) {
  const s = STATE[wc.state] || STATE.IDLE
  return (
    <Paper variant="outlined" sx={{ p: 1.5, height: '100%', borderLeft: `5px solid ${s.border}`, bgcolor: wc.state === 'OFFLINE' ? 'grey.100' : undefined }} data-testid="twin-work-center" data-code={wc.code} data-state={wc.state}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle2" fontWeight={700} noWrap title={wc.name}>{wc.name}</Typography>
          <Typography variant="caption" color="text.secondary">{wc.code}{wc.type ? ` · ${wc.type}` : ''}</Typography>
        </Box>
        <Chip size="small" color={s.color} label={s.label} data-testid="twin-state" />
      </Stack>
      <Box sx={{ mt: 1, minHeight: 44 }}>
        {wc.down ? (
          <Typography variant="body2" color="error.main" data-testid="twin-down-reason">{wc.down.asset}: {wc.down.reason}{wc.down.workOrder ? ` (${wc.down.workOrder})` : ''}{wc.down.since ? `, since ${when(wc.down.since)}` : ''}</Typography>
        ) : wc.running ? (
          <>
            <Typography variant="body2" data-testid="twin-running">
              {wc.running.jobId ? <Button size="small" sx={{ p: 0, minWidth: 0, fontWeight: 700 }} onClick={() => onOpenJob(wc.running.jobId)}>{wc.running.jobNumber}</Button> : <strong>{wc.running.jobNumber}</strong>}
              {wc.running.customer ? ` · ${wc.running.customer}` : ''}
            </Typography>
            <Typography variant="caption" color="text.secondary">{wc.running.step || 'In process'}{wc.running.since ? ` since ${when(wc.running.since)}` : ''}{wc.running.due ? ` · promised ${dayOf(wc.running.due)}` : ''}</Typography>
          </>
        ) : (
          <Typography variant="body2" color="text.secondary">{wc.state === 'OFFLINE' ? 'Switched off on Admin, Work Centers.' : 'No job running.'}</Typography>
        )}
      </Box>
      <Stack direction="row" justifyContent="space-between" sx={{ mt: 1 }}>
        <Typography variant="caption" data-testid="twin-queue">{wc.queueDepth} job{wc.queueDepth === 1 ? '' : 's'} waiting</Typography>
        <Typography variant="caption" data-testid="twin-utilization">{wc.utilizationPct === null ? 'No minutes a day on file' : `${wc.utilizationPct}% of today (${wc.workedMinutesToday} of ${wc.minutesPerDay} min)`}</Typography>
      </Stack>
      <LinearProgress variant="determinate" value={wc.utilizationPct || 0} color={wc.state === 'DOWN' ? 'error' : 'primary'} sx={{ mt: 0.5, height: 6, borderRadius: 3 }} aria-label={`Today's utilization of ${wc.name}`} />
    </Paper>
  )
}

export default function DigitalTwinViewer() {
  const navigate = useNavigate()
  const [locationId, setLocationId] = useState('')
  const [state, setState] = useState({ data: null, loading: true, error: null })
  const [live, setLive] = useState(true)
  const [filter, setFilter] = useState('ALL')
  const busy = useRef(false)

  const load = useCallback(async (quiet = false) => {
    if (busy.current) return
    busy.current = true
    if (!quiet) setState((s) => ({ ...s, loading: true }))
    try {
      const res = await client.get('/executive/digital-twin', { params: locationId ? { locationId } : {} })
      setState({ data: res.data, loading: false, error: null })
    } catch (e) {
      // A failed refresh keeps the last picture on the screen and says it is stale.
      setState((s) => ({ data: s.data, loading: false, error: errorText(e, 'The plant view could not be loaded.') }))
    } finally { busy.current = false }
  }, [locationId])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!live) return undefined
    const t = setInterval(() => { if (!document.hidden) load(true) }, REFRESH_SECONDS * 1000)
    return () => clearInterval(t)
  }, [live, load])

  const { data, loading, error } = state
  const branch = data?.branch
  const centers = (data?.workCenters || []).filter((w) => filter === 'ALL' || w.state === filter)
  const t = data?.totals

  return (
    <Box sx={{ p: 3 }} data-testid="digital-twin">
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Box>
          <Typography component="h1" variant="h5" fontWeight={700}>Digital Twin</Typography>
          <Typography variant="body2" color="text.secondary">
            The plant as it stands now, from the shop floor's own records.
            {data && <> Read at <span data-testid="twin-as-of">{clock(data.asOf)}</span>{live ? `, and again every ${REFRESH_SECONDS} seconds.` : '. Live refresh is off.'}</>}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center">
          <SearchableTextField size="small" label="Location" value={branch?.id || ''} onChange={(e) => setLocationId(e.target.value)} sx={{ minWidth: 260 }} SelectProps={{ SelectDisplayProps: { 'data-testid': 'twin-branch' } }} disabled={!data?.branches?.length}>
            {(data?.branches || []).map((b) => <MenuItem key={b.id} value={b.id}>{b.code} {b.name} ({b.workCenters} work center{b.workCenters === 1 ? '' : 's'})</MenuItem>)}
          </SearchableTextField>
          <FormControlLabel control={<Switch checked={live} onChange={(e) => setLive(e.target.checked)} inputProps={{ 'data-testid': 'twin-live' }} />} label="Live" />
          <Button variant="outlined" startIcon={<RefreshIcon />} onClick={() => load()} disabled={loading} data-testid="twin-refresh">Refresh</Button>
        </Stack>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }} data-testid="twin-error">{error}{data ? ` Showing the picture from ${clock(data.asOf)}.` : ''}</Alert>}
      {!data && loading && <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress aria-label="Reading the plant" /></Box>}
      {data && !branch && <Alert severity="info" data-testid="twin-no-branch">No location is on file for you to see.</Alert>}

      {data && branch && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }} data-testid="twin-totals">
            {[
              ['Running', t.running, `of ${t.workCenters} work centers`, 'running'],
              ['Jobs waiting', t.jobsWaiting, `${t.waiting} work center${t.waiting === 1 ? '' : 's'} with a queue and nothing running`, 'jobs-waiting'],
              ['Idle', t.idle, 'nothing running, nothing waiting', 'idle'],
              ['Down', t.down, t.down ? 'see the red cards' : 'none reported', 'down'],
              ['Worked today', t.utilizationPct === null ? 'n/a' : `${t.utilizationPct}%`, 'average of the work centers, from the time clock', 'utilization'],
              ['Trucks today', `${t.outboundToday} out · ${t.inboundToday} in`, [branch.city, branch.state].filter(Boolean).join(', ') || branch.name, 'trucks'],
            ].map(([label, value, sub, id]) => (
              <Grid item xs={6} md={2} key={label}>
                <Paper variant="outlined" sx={{ p: 1.5, height: '100%' }}>
                  <Typography variant="caption" color="text.secondary">{label}</Typography>
                  <Typography variant="h5" fontWeight={700} color={label === 'Down' && t.down ? 'error.main' : 'text.primary'} data-testid={`twin-total-${id}`}>{value}</Typography>
                  <Typography variant="caption" color="text.secondary">{sub}</Typography>
                </Paper>
              </Grid>
            ))}
          </Grid>

          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography component="h2" variant="h6" fontWeight={700}>Work centers at {branch.name}</Typography>
            <ToggleButtonGroup size="small" exclusive value={filter} onChange={(e, v) => v && setFilter(v)} aria-label="Show work centers">
              <ToggleButton value="ALL" data-testid="twin-filter-ALL">All ({data.workCenters.length})</ToggleButton>
              {['RUNNING', 'WAITING', 'IDLE', 'DOWN'].map((k) => <ToggleButton key={k} value={k} data-testid={`twin-filter-${k}`}>{STATE[k].label} ({data.workCenters.filter((w) => w.state === k).length})</ToggleButton>)}
            </ToggleButtonGroup>
          </Stack>
          {data.workCenters.length === 0 ? (
            <Alert severity="info" sx={{ mb: 2 }} data-testid="twin-no-centers">No work center is on file at this location. Add them on Admin, Work Centers.</Alert>
          ) : centers.length === 0 ? (
            <Alert severity="info" sx={{ mb: 2 }} data-testid="twin-none-match">No work center is in that state right now.</Alert>
          ) : (
            <Grid container spacing={1.5} sx={{ mb: 3 }}>
              {centers.map((wc) => <Grid item xs={12} sm={6} md={4} lg={3} key={wc.id}><WorkCenterCard wc={wc} onOpenJob={(id) => navigate(`/jobs/${id}`)} /></Grid>)}
            </Grid>
          )}

          <Grid container spacing={2}>
            <Grid item xs={12} lg={5}>
              <Typography component="h2" variant="h6" fontWeight={700} sx={{ mb: 1 }}>Stock on hand</Typography>
              <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 420 }}>
                <Table size="small" stickyHeader data-testid="twin-stock">
                  <TableHead><TableRow><TableCell>Category</TableCell><TableCell align="right">Items</TableCell><TableCell align="right">On hand</TableCell><TableCell align="right">Available</TableCell><TableCell align="right">Allocated</TableCell><TableCell align="right">On hold</TableCell></TableRow></TableHead>
                  <TableBody>
                    {data.stock.length === 0 && <TableRow><TableCell colSpan={6}><Typography variant="body2" color="text.secondary" data-testid="twin-stock-none">No stock is on file at this location.</Typography></TableCell></TableRow>}
                    {data.stock.map((s) => (
                      <TableRow key={`${s.category}|${s.unit}`} data-testid="twin-stock-row">
                        <TableCell>{s.category}</TableCell>
                        <TableCell align="right">{qty(s.items)}</TableCell>
                        <TableCell align="right">{qty(s.onHand)} {s.unit.toLowerCase()}</TableCell>
                        <TableCell align="right">{qty(s.available)}</TableCell>
                        <TableCell align="right">{qty(s.allocated)}</TableCell>
                        <TableCell align="right">{s.onHold ? <Typography component="span" variant="body2" color="warning.main">{qty(s.onHold)}</Typography> : 0}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Grid>
            <Grid item xs={12} lg={7}>
              <Typography component="h2" variant="h6" fontWeight={700} sx={{ mb: 1 }}>Leaving today</Typography>
              <TableContainer component={Paper} variant="outlined" sx={{ mb: 2, maxHeight: 260 }}>
                <Table size="small" stickyHeader data-testid="twin-outbound">
                  <TableHead><TableRow><TableCell>Shipment</TableCell><TableCell>Customer</TableCell><TableCell>To</TableCell><TableCell>Carrier</TableCell><TableCell align="right">Weight</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                  <TableBody>
                    {data.outbound.length === 0 && <TableRow><TableCell colSpan={6}><Typography variant="body2" color="text.secondary" data-testid="twin-outbound-none">Nothing is on the dock or leaving today.</Typography></TableCell></TableRow>}
                    {data.outbound.map((s) => (
                      <TableRow key={s.id} hover data-testid="twin-outbound-row">
                        <TableCell><Button size="small" sx={{ p: 0, minWidth: 0, fontWeight: 700 }} onClick={() => navigate(`/freight/route/${s.id}`)}>{s.shipmentNumber}</Button><Typography variant="caption" color="text.secondary" display="block">{s.orderNumber}</Typography></TableCell>
                        <TableCell>{s.customer || 'No customer on file'}</TableCell>
                        <TableCell>{s.deliverTo || 'Not on file'}</TableCell>
                        <TableCell>{s.carrier || 'Not chosen'}</TableCell>
                        <TableCell align="right">{s.weightLb ? `${qty(Math.round(s.weightLb))} lb` : 'Not on file'}</TableCell>
                        <TableCell>
                          <Chip size="small" label={SHIP[s.status]?.[0] || s.status} color={SHIP[s.status]?.[1] || 'default'} />
                          {s.late && <Chip size="small" color="error" label={`Due ${dayOf(s.scheduledDate)}`} sx={{ ml: 0.5 }} />}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
              <Typography component="h2" variant="h6" fontWeight={700} sx={{ mb: 1 }}>Arriving</Typography>
              <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 260 }}>
                <Table size="small" stickyHeader data-testid="twin-inbound">
                  <TableHead><TableRow><TableCell>Number</TableCell><TableCell>Kind</TableCell><TableCell>From</TableCell><TableCell>Due</TableCell><TableCell align="right">Lines open</TableCell></TableRow></TableHead>
                  <TableBody>
                    {data.inbound.length === 0 && <TableRow><TableCell colSpan={5}><Typography variant="body2" color="text.secondary" data-testid="twin-inbound-none">No purchase order is due and no transfer is on its way here.</Typography></TableCell></TableRow>}
                    {data.inbound.map((r) => (
                      <TableRow key={`${r.kind}-${r.id}`} hover data-testid="twin-inbound-row">
                        <TableCell><Typography variant="body2" fontWeight={700}>{r.number}</Typography></TableCell>
                        <TableCell>{r.kind === 'TRANSFER' ? 'Transfer from a location' : 'Purchase order'}</TableCell>
                        <TableCell>{r.from || 'Not on file'}</TableCell>
                        <TableCell>{r.kind === 'TRANSFER' ? `Shipped ${dayOf(r.shippedAt)}` : dayOf(r.due)}{r.late && <Chip size="small" color="error" label="Overdue" sx={{ ml: 0.5 }} />}</TableCell>
                        <TableCell align="right">{r.openLines} of {r.lines}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Grid>
          </Grid>
        </>
      )}
    </Box>
  )
}
