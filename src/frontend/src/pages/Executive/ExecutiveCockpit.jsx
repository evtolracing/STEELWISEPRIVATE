/**
 * Executive cockpit: every tile is worked out by the server from the company's records
 * (src/backend/src/services/cockpitService.js says how each figure is made).
 */
import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Card, CardActionArea, CardContent, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Grid, LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField,
  Tooltip, Typography,
} from '@mui/material'
import {
  AttachMoney, Assignment, Factory, HealthAndSafety, Inventory2, LocalShipping, Refresh, RequestQuote, Speed, TrendingUp, Warning,
} from '@mui/icons-material'
import { useNavigate } from 'react-router-dom'
import client from '../../api/client'
import { activateOnKey } from '../../utils/activateOnKey'

const usd = (n, compact = true) => {
  const v = Number(n) || 0
  if (compact && Math.abs(v) >= 1e6) return `$${(v / 1e6).toFixed(2)}M`
  if (compact && Math.abs(v) >= 1e4) return `$${Math.round(v / 1e3).toLocaleString()}K`
  return `$${Math.round(v).toLocaleString()}`
}
const lbs = (n) => `${Math.round(Number(n) || 0).toLocaleString()} lb`
const pctText = (v) => (v == null ? 'n/a' : `${v}%`)
const signed = (v, unit = '%') => (v == null ? null : `${v > 0 ? '+' : ''}${v}${unit}`)
const errorText = (e, fallback) => e?.response?.data?.error || fallback
const LEVEL_COLOR = { LOW: 'success', MEDIUM: 'warning', HIGH: 'error' }
const DECISION_TYPE_FOR = { SERVICE: 'CUSTOMER', CASH: 'CREDIT', INVENTORY: 'INVENTORY', MARGIN: 'PRICING', APPROVALS: 'CREDIT', QUALITY: 'QUALITY', CAPACITY: 'CAPACITY', SAFETY: 'SAFETY' }

function Tile({ title, icon, onClick, children, status }) {
  const border = status === 'error' ? 'error.main' : status === 'warning' ? 'warning.main' : status === 'success' ? 'success.main' : 'divider'
  const body = (
    <CardContent>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        {icon}
        <Typography variant="subtitle2" fontWeight={700}>{title}</Typography>
      </Stack>
      {children}
    </CardContent>
  )
  return (
    <Card variant="outlined" sx={{ height: '100%', borderTop: 4, borderTopColor: border }}>
      {onClick ? <CardActionArea onClick={onClick} sx={{ height: '100%', alignItems: 'flex-start' }}>{body}</CardActionArea> : body}
    </Card>
  )
}

function Big({ value, label, color }) {
  return (
    <Box sx={{ mb: 1 }}>
      <Typography variant="h4" fontWeight={700} color={color}>{value}</Typography>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
    </Box>
  )
}

function Line({ label, value, color }) {
  return (
    <Stack direction="row" justifyContent="space-between" sx={{ py: 0.25 }}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={600} color={color}>{value}</Typography>
    </Stack>
  )
}

/** Weekly bookings and invoiced sales, as paired bars. */
function WeeklyBars({ weeks }) {
  if (!weeks?.length) return null
  const max = Math.max(1, ...weeks.flatMap((w) => [w.bookings, w.sales]))
  const W = 260; const H = 60; const step = W / weeks.length
  return (
    <Box>
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Weekly bookings and sales, last 13 weeks">
        {weeks.map((w, i) => {
          // A week whose credits outweigh its invoices nets below zero: the bar is drawn empty and the figure is in its title.
          const hb = Math.max(0, (w.bookings / max) * (H - 4)); const hs = Math.max(0, (w.sales / max) * (H - 4))
          return (
            <g key={w.weekStart}>
              <title>{`Week of ${w.weekStart}: booked ${usd(w.bookings, false)}, invoiced ${usd(w.sales, false)}`}</title>
              <rect x={i * step + 1} y={H - hb} width={step / 2 - 1.5} height={hb} fill="#1976d2" />
              <rect x={i * step + step / 2} y={H - hs} width={step / 2 - 1.5} height={hs} fill="#9e9e9e" />
            </g>
          )
        })}
      </svg>
      <Stack direction="row" spacing={2}>
        <Typography variant="caption"><Box component="span" sx={{ display: 'inline-block', width: 8, height: 8, bgcolor: '#1976d2', mr: 0.5 }} />Booked</Typography>
        <Typography variant="caption"><Box component="span" sx={{ display: 'inline-block', width: 8, height: 8, bgcolor: '#9e9e9e', mr: 0.5 }} />Invoiced</Typography>
        <Typography variant="caption" color="text.secondary">last 13 weeks</Typography>
      </Stack>
    </Box>
  )
}

const AGING = [['current', 'Current', 'success.main'], ['d1_30', '1-30', 'info.main'], ['d31_60', '31-60', 'warning.main'], ['d61_90', '61-90', 'warning.dark'], ['d90plus', '90+', 'error.main']]

function LogDecisionDialog({ action, onClose, onSaved }) {
  const [form, setForm] = useState({ type: DECISION_TYPE_FOR[action.category] || 'OTHER', title: action.action, description: action.why })
  const [types, setTypes] = useState([])
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { client.get('/executive/decisions/options').then((r) => setTypes(r.data.types)).catch(() => setTypes([form.type])) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const r = await client.post('/executive/decisions', form)
      onSaved(r.data)
    } catch (e) { setError(errorText(e, 'The decision was not logged')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Log a decision</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <TextField select label="Type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {types.map((t) => <MenuItem key={t} value={t}>{t.replace(/_/g, ' ')}</MenuItem>)}
          </TextField>
          <TextField label="Decision" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <TextField label="Why" multiline minRows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.title.trim()}>Log decision</Button>
      </DialogActions>
    </Dialog>
  )
}

export default function ExecutiveCockpit() {
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [logging, setLogging] = useState(null)
  const [saved, setSaved] = useState(null)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const r = await client.get('/executive/cockpit')
      setData(r.data)
    } catch (e) { setError(errorText(e, 'The cockpit could not be loaded')) } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  if (!data) {
    return (
      <Box sx={{ p: 3 }}>
        <Typography component="h1" variant="h4" fontWeight={700} gutterBottom>Executive Ops Cockpit</Typography>
        {error ? <Alert severity="error" action={<Button onClick={load}>Try again</Button>}>{error}</Alert> : <CircularProgress aria-label="Loading" />}
      </Box>
    )
  }
  const { risk, tiles } = data
  const { bookings, margin, service, backlog, inventory, receivables: ar, throughput, safety, approvals } = tiles
  const arTotal = ar.totalOpen || 0

  return (
    <Box sx={{ p: 3 }}>
      <Paper sx={{ p: 2, mb: 3, display: 'flex', flexWrap: 'wrap', gap: 2, justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography component="h1" variant="h4" fontWeight={700}>Executive Ops Cockpit</Typography>
          <Typography variant="body2" color="text.secondary">
            Worked out from live records at {new Date(data.generatedAt).toLocaleString()}
          </Typography>
        </Box>
        <Stack direction="row" spacing={2} alignItems="center">
          <Tooltip title="Each risk below adds points; 60 or more is high, 30 or more is medium.">
            <Chip icon={<Warning />} color={LEVEL_COLOR[risk.level]} label={`${risk.level} RISK (${risk.score})`} sx={{ fontWeight: 700, fontSize: '1rem', py: 2.5, px: 1 }} />
          </Tooltip>
          <Button variant="outlined" startIcon={loading ? <CircularProgress size={16} /> : <Refresh />} onClick={load} disabled={loading}>Refresh</Button>
        </Stack>
      </Paper>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {saved && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSaved(null)} action={<Button color="inherit" onClick={() => navigate('/executive/decisions')}>Open log</Button>}>Decision {saved.id} logged.</Alert>}

      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid item xs={12} md={6} lg={3}>
          <Tile title="Bookings & Sales (month to date)" icon={<TrendingUp color="primary" />} onClick={() => navigate('/orders')}
            status={bookings.bookingsChangePct == null ? undefined : bookings.bookingsChangePct >= 0 ? 'success' : 'warning'}>
            <Big value={usd(bookings.mtdBookings)} label={`booked on ${bookings.mtdOrders} orders${bookings.bookingsChangePct != null ? ` · ${signed(bookings.bookingsChangePct)} vs same days last month` : ''}`} />
            <Line label="Invoiced" value={`${usd(bookings.mtdSales)}${bookings.salesChangePct != null ? ` (${signed(bookings.salesChangePct)})` : ''}`} />
            <Line label="Cash collected" value={usd(bookings.mtdCashCollected)} />
            <Line label="Book to bill" value={bookings.bookToBill ?? 'n/a'} />
            <WeeklyBars weeks={bookings.weekly} />
          </Tile>
        </Grid>
        <Grid item xs={12} md={6} lg={3}>
          <Tile title="Gross Margin (month to date)" icon={<AttachMoney color="primary" />} onClick={() => navigate('/sales/dashboard')}
            status={margin.changePts == null ? undefined : margin.changePts >= 0 ? 'success' : 'warning'}>
            <Big value={pctText(margin.marginPct)} label={margin.changePts != null ? `${signed(margin.changePts, ' pts')} vs last month (${pctText(margin.priorMonthMarginPct)})` : 'margin on invoiced sales'} />
            <Line label="Gross margin" value={usd(margin.grossMargin)} />
            <Line label="Last 90 days" value={pctText(margin.last90MarginPct)} />
            <Line label="Sales with a known cost" value={pctText(margin.coveragePct)} color={margin.coveragePct != null && margin.coveragePct < 80 ? 'warning.main' : undefined} />
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>{margin.basis}</Typography>
          </Tile>
        </Grid>
        <Grid item xs={12} md={6} lg={3}>
          <Tile title="On-Time Delivery (30 days)" icon={<LocalShipping color="primary" />} onClick={() => navigate('/shipping')}
            status={service.onTimePct == null ? undefined : service.onTimePct >= 95 ? 'success' : service.onTimePct >= 85 ? 'warning' : 'error'}>
            <Big value={pctText(service.onTimePct)} label={`${service.onTimeLast30} of ${service.deliveredLast30} deliveries by the promised day${service.changePts != null ? ` · ${signed(service.changePts, ' pts')}` : ''}`} />
            <Line label="Open orders past promise" value={`${service.lateCount} (${usd(service.valueLate)})`} color={service.lateCount ? 'error.main' : undefined} />
            <Line label="Due in the next 2 days" value={`${service.dueSoonCount} (${usd(service.valueDueSoon)})`} />
            <Line label="Loads scheduled today" value={service.shippingToday} />
          </Tile>
        </Grid>
        <Grid item xs={12} md={6} lg={3}>
          <Tile title="Backlog & Work in Progress" icon={<Assignment color="primary" />} onClick={() => navigate('/orders')}>
            <Big value={usd(backlog.backlogValue)} label={`still to ship on ${backlog.openOrders} open orders`} />
            <Line label="Oldest open order" value={backlog.oldestOpenDays == null ? 'none' : `${backlog.oldestOpenDays} days`} />
            <Line label="Jobs in progress" value={backlog.wipJobs} />
            {Object.entries(backlog.jobsByStatus).filter(([, n]) => n).map(([s, n]) => <Line key={s} label={`· ${s.replace(/_/g, ' ').toLowerCase()}`} value={n} />)}
            <Line label="Processing work orders open" value={backlog.wipWorkOrders} />
            {backlog.ordersOnHold > 0 && <Line label="Orders on hold" value={backlog.ordersOnHold} color="warning.main" />}
          </Tile>
        </Grid>
      </Grid>

      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid item xs={12} md={6} lg={3}>
          <Tile title="Inventory" icon={<Inventory2 color="primary" />} onClick={() => navigate('/inventory')}
            status={inventory.slowMovingPct != null && inventory.slowMovingPct > 25 ? 'warning' : undefined}>
            <Big value={usd(inventory.totalValue)} label={`at cost, ${inventory.stockItems.toLocaleString()} stock items`} />
            <Line label="Turns (annualised)" value={inventory.turns ?? 'n/a'} />
            <Line label="Days on hand" value={inventory.daysOnHand ?? 'n/a'} />
            <Line label="Not moved in 90 days" value={`${usd(inventory.slowMovingValue)} (${pctText(inventory.slowMovingPct)})`} />
            <Line label="On hold" value={usd(inventory.onHoldValue)} />
            {inventory.uncostedItems > 0 && <Typography variant="caption" color="warning.main">{inventory.uncostedItems} items have no cost on file</Typography>}
          </Tile>
        </Grid>
        <Grid item xs={12} md={6} lg={3}>
          <Tile title="Receivables" icon={<RequestQuote color="primary" />} onClick={() => navigate('/orders/invoices')}
            status={ar.pastDuePct == null ? undefined : ar.pastDuePct > 20 ? 'error' : ar.pastDuePct > 10 ? 'warning' : 'success'}>
            <Big value={usd(arTotal)} label={`open · ${pctText(ar.pastDuePct)} past due · DSO ${ar.dso ?? 'n/a'} days`} />
            <Box sx={{ display: 'flex', height: 10, borderRadius: 1, overflow: 'hidden', my: 1 }} role="img" aria-label="Receivables by age">
              {AGING.map(([k, , c]) => (arTotal ? <Box key={k} sx={{ width: `${(ar.buckets[k] / arTotal) * 100}%`, bgcolor: c }} /> : null))}
            </Box>
            {AGING.map(([k, label, c]) => <Line key={k} label={<><Box component="span" sx={{ display: 'inline-block', width: 8, height: 8, bgcolor: c, mr: 0.5 }} />{label} days</>} value={usd(ar.buckets[k])} />)}
          </Tile>
        </Grid>
        <Grid item xs={12} md={6} lg={3}>
          <Tile title={`Throughput (last ${throughput.periodDays} days)`} icon={<Factory color="primary" />} onClick={() => navigate('/schedule')}>
            <Big value={lbs(throughput.outputLb)} label={`${throughput.jobsCompleted} jobs finished on ${throughput.workCentersWithOutput} work centers`} />
            {throughput.byWorkCenter.slice(0, 5).map((w) => (
              <Box key={w.workCenterId} sx={{ mb: 0.5 }}>
                <Line label={w.branch ? `${w.name} · ${w.branch}` : w.name} value={`${lbs(w.outputLb)} · ${w.jobsCompleted} jobs`} />
                {w.utilizationPct != null && <LinearProgress variant="determinate" value={w.utilizationPct} color={w.utilizationPct >= 90 ? 'error' : 'primary'} sx={{ height: 5, borderRadius: 1 }} aria-label={`${w.name} ${w.utilizationPct}% of shift hours`} />}
              </Box>
            ))}
            {!throughput.byWorkCenter.length && <Typography variant="body2" color="text.secondary">No jobs finished in this period.</Typography>}
            {throughput.hoursLogged > 0 && <Line label="Shop-floor hours logged" value={throughput.hoursLogged} />}
          </Tile>
        </Grid>
        <Grid item xs={12} md={6} lg={3}>
          <Tile title="Safety & Quality" icon={<HealthAndSafety color="primary" />} onClick={() => navigate('/safety')}
            status={safety.activeStopWork ? 'error' : safety.openIncidents || safety.activeQualityHolds ? 'warning' : 'success'}>
            <Big value={safety.daysSinceRecordable == null ? (safety.incidentsOnFile ? 'None' : 'n/a') : safety.daysSinceRecordable}
              label={safety.daysSinceRecordable == null ? (safety.incidentsOnFile ? 'no recordable incident on file' : 'no incidents recorded yet') : `days since the last recordable (${safety.lastRecordable.incidentNumber})`} />
            <Line label="Open incidents" value={safety.openIncidents} />
            <Line label="Stop-work orders in force" value={safety.activeStopWork} color={safety.activeStopWork ? 'error.main' : undefined} />
            <Line label="Stock items on quality hold" value={safety.activeQualityHolds} />
          </Tile>
        </Grid>
      </Grid>

      <Grid container spacing={2}>
        <Grid item xs={12} lg={8}>
          <Paper sx={{ p: 2, mb: 2 }}>
            <Typography variant="h6" fontWeight={600} gutterBottom>Suggested actions</Typography>
            {!risk.actions.length && <Typography color="text.secondary">Nothing needs attention: no risk rule fired.</Typography>}
            <Grid container spacing={2}>
              {risk.actions.map((a) => (
                <Grid item xs={12} md={6} key={a.priority}>
                  <Paper variant="outlined" sx={{ p: 2, borderLeft: 4, borderLeftColor: a.priority === 1 ? 'error.main' : a.priority === 2 ? 'warning.main' : 'info.main' }}>
                    <Stack direction="row" spacing={1} sx={{ mb: 1 }}><Chip size="small" label={a.category} /><Typography variant="caption" color="text.secondary">Priority {a.priority}</Typography></Stack>
                    <Typography variant="body2" fontWeight={600}>{a.action}</Typography>
                    <Typography variant="caption" color="text.secondary">{a.why}</Typography>
                    <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                      <Button size="small" variant="contained" onClick={() => navigate(a.link)}>Go to it</Button>
                      <Button size="small" variant="outlined" onClick={() => setLogging(a)}>Log decision</Button>
                    </Stack>
                  </Paper>
                </Grid>
              ))}
            </Grid>
          </Paper>
          <Paper sx={{ p: 2 }}>
            <Typography variant="h6" fontWeight={600} gutterBottom>Open orders past the promised date</Typography>
            {service.late.length ? (
              <Table size="small">
                <TableHead><TableRow><TableCell>Order</TableCell><TableCell>Customer</TableCell><TableCell>Promised</TableCell><TableCell align="right">Days late</TableCell><TableCell align="right">Still to ship</TableCell></TableRow></TableHead>
                <TableBody>
                  {service.late.map((o) => (
                    <TableRow tabIndex={0} onKeyDown={activateOnKey} key={o.orderId} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/orders/${o.orderId}`)}>
                      <TableCell>{o.orderNumber}</TableCell><TableCell>{o.customer || ''}</TableCell><TableCell>{o.due}</TableCell>
                      <TableCell align="right">{o.daysLate}</TableCell><TableCell align="right">{usd(o.openValue, false)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : <Typography color="text.secondary">Every open order is within its promised date.</Typography>}
          </Paper>
        </Grid>
        <Grid item xs={12} lg={4}>
          <Paper sx={{ p: 2, mb: 2 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}><Speed color="primary" /><Typography variant="h6" fontWeight={600}>What makes the risk score</Typography></Stack>
            {!risk.risks.length && <Typography color="text.secondary">No risk rule fired.</Typography>}
            {risk.risks.map((r) => (
              <Stack role="button" tabIndex={0} onKeyDown={activateOnKey} key={r.description} direction="row" spacing={1} alignItems="flex-start" sx={{ py: 0.75, borderBottom: 1, borderColor: 'divider', cursor: 'pointer' }} onClick={() => navigate(r.link)}>
                <Chip size="small" color={r.impact === 'HIGH' ? 'error' : r.impact === 'MEDIUM' ? 'warning' : 'default'} label={`+${r.points}`} />
                <Typography variant="body2">{r.description}</Typography>
              </Stack>
            ))}
          </Paper>
          <Tile title="Waiting for approval" icon={<Assignment color="primary" />} onClick={() => navigate('/customer-quality/credits')}
            status={approvals.oldestHours != null && approvals.oldestHours > 48 ? 'warning' : undefined}>
            <Line label="Credit memo requests" value={`${approvals.creditRequests} (${usd(approvals.creditRequestAmount, false)})`} />
            <Line label="Other approval requests" value={approvals.total - approvals.creditRequests} />
            <Line label="Decisions not yet decided" value={approvals.decisionsPending} />
            <Line label="Oldest waiting" value={approvals.oldestHours == null ? 'none' : approvals.oldestHours >= 48 ? `${Math.floor(approvals.oldestHours / 24)} days` : `${approvals.oldestHours} hours`} />
          </Tile>
        </Grid>
      </Grid>
      {logging && <LogDecisionDialog action={logging} onClose={() => setLogging(null)} onSaved={(d) => { setLogging(null); setSaved(d); load() }} />}
    </Box>
  )
}
