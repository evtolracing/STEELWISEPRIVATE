/**
 * Maintenance dashboard: open work orders by priority, overdue and upcoming preventive maintenance,
 * downtime by machine with MTBF and MTTR (from breakdown records), and parts to reorder.
 * Everything is read from /api/maintenance/dashboard.
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Box, Button, Card, CardHeader, Chip, Grid, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Tooltip, Typography } from '@mui/material'
import { Build, EventRepeat, Inventory2, Refresh } from '@mui/icons-material'
import { maintenance } from '../../api/peopleAssets'
import { day, EmptyRow, ErrorLine, errorText, Loading, PageHeader, Stat, Status, useLoad, useNotice, words } from '../../components/peopleAssets/kit'
import { activateOnKey } from '../../utils/activateOnKey'

const PRIORITY_COLOR = { EMERGENCY: 'error', HIGH: 'warning', NORMAL: 'info', LOW: 'default', SCHEDULED: 'default' }

export default function MaintenanceDashboard() {
  const navigate = useNavigate()
  const [days, setDays] = useState(30)
  const { data, error, loading, reload } = useLoad(() => maintenance.dashboard({ days }), [days])
  const { notice, say } = useNotice()
  const [actionError, setActionError] = useState(null)
  const [busy, setBusy] = useState(false)
  const s = data?.stats
  const maxDown = Math.max(1, ...(data?.downtimeByAsset || []).map((a) => a.hours))

  const generate = async (schedule) => {
    setActionError(null); setBusy(true)
    try {
      if (schedule) { const wo = await maintenance.generate(schedule.id); say(`Work order ${wo.woNumber} made for ${schedule.asset.name}`) } else {
        const r = await maintenance.generateDue(); say(r.made.length ? `${r.made.length} work orders made` : 'Every due schedule already has an open work order')
      }
      reload()
    } catch (e) { setActionError(errorText(e, 'The work order was not made')) } finally { setBusy(false) }
  }

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader title="Maintenance and Reliability" subtitle="Work orders, preventive maintenance, downtime and spare parts"
        actions={<>
          <TextField select size="small" label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))} sx={{ minWidth: 140 }}>
            {[30, 60, 90].map((d) => <MenuItem key={d} value={d}>Last {d} days</MenuItem>)}
          </TextField>
          <Button startIcon={<Refresh />} onClick={reload}>Refresh</Button>
          <Button variant="outlined" startIcon={<Build />} onClick={() => navigate('/maintenance/work-orders')}>Work orders</Button>
          <Button variant="contained" startIcon={<EventRepeat />} disabled={busy} onClick={() => generate(null)}>Make due PM work orders</Button>
        </>} />
      <Loading on={loading} /><ErrorLine error={error || actionError} />
      {s && (
        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid item xs={6} md={2}><Stat label="Open work orders" value={s.openWorkOrders} hint={`${s.emergency} emergency`} tone={s.emergency ? 'bad' : undefined} /></Grid>
          <Grid item xs={6} md={2}><Stat label="Overdue PMs" value={s.overduePMs} tone={s.overduePMs ? 'bad' : 'good'} hint={`${s.dueSoonPMs} due this week`} /></Grid>
          <Grid item xs={6} md={2}><Stat label="PM compliance" value={s.pmCompliance == null ? '—' : `${s.pmCompliance}%`} hint={`${s.pmCompleted} PMs done in ${data.periodDays} days`} /></Grid>
          <Grid item xs={6} md={2}><Stat label="Downtime hours" value={s.downtimeHours} hint={`${s.breakdowns} breakdowns`} /></Grid>
          <Grid item xs={6} md={2}><Stat label="MTBF / MTTR" value={s.mtbfHours == null ? '—' : `${Math.round(s.mtbfHours)} h`} hint={s.mttrHours == null ? 'No breakdowns' : `MTTR ${s.mttrHours} h per breakdown`} /></Grid>
          <Grid item xs={6} md={2}><Stat label="Parts to reorder" value={s.lowStockParts} tone={s.lowStockParts ? 'warn' : undefined} hint={`Storeroom $${(s.partsValue || 0).toLocaleString()}`} /></Grid>
        </Grid>
      )}
      {data && (
        <Grid container spacing={2}>
          <Grid item xs={12} lg={6}>
            <Card variant="outlined">
              <CardHeader title="Open work orders" titleTypographyProps={{ variant: 'h6' }}
                subheader={<Stack direction="row" spacing={1} sx={{ mt: 1 }} useFlexGap flexWrap="wrap">{Object.entries(data.byPriority).map(([p, n]) => <Chip key={p} size="small" color={PRIORITY_COLOR[p]} variant={n ? 'filled' : 'outlined'} label={`${words(p)}: ${n}`} />)}</Stack>} />
              <Table size="small">
                <TableHead><TableRow><TableCell>Order</TableCell><TableCell>Machine</TableCell><TableCell>What</TableCell><TableCell>Priority</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.openOrders.length === 0 && <EmptyRow cols={5}>No open work orders.</EmptyRow>}
                  {data.openOrders.map((o) => (
                    <TableRow tabIndex={0} onKeyDown={activateOnKey} key={o.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate('/maintenance/work-orders')}>
                      <TableCell>{o.woNumber}</TableCell><TableCell>{o.asset?.name}</TableCell>
                      <TableCell sx={{ maxWidth: 260 }}><Typography variant="body2" noWrap title={o.title}>{o.title}</Typography></TableCell>
                      <TableCell><Chip size="small" color={PRIORITY_COLOR[o.priority]} label={words(o.priority)} /></TableCell>
                      <TableCell><Status value={o.status} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </Grid>
          <Grid item xs={12} lg={6}>
            <Card variant="outlined">
              <CardHeader title="Overdue preventive maintenance" titleTypographyProps={{ variant: 'h6' }} action={<Button size="small" onClick={() => navigate('/maintenance/pm-schedules')}>All schedules</Button>} />
              <Table size="small">
                <TableHead><TableRow><TableCell>Machine</TableCell><TableCell>PM</TableCell><TableCell>Was due</TableCell><TableCell align="right" /></TableRow></TableHead>
                <TableBody>
                  {data.overduePMs.length === 0 && <EmptyRow cols={4}>No preventive maintenance is overdue.</EmptyRow>}
                  {data.overduePMs.map((p) => (
                    <TableRow key={p.id} hover>
                      <TableCell>{p.asset.name}<Typography variant="caption" display="block" color="text.secondary">{p.asset.assetNumber} · {p.asset.site?.name}</Typography></TableCell>
                      <TableCell>{p.pmTemplate?.name}</TableCell>
                      <TableCell>{p.meterBased ? <Chip size="small" color="error" label={`${Math.abs(p.hoursUntil)} h over`} /> : <Chip size="small" color="error" label={`${day(p.nextDueDate)} · ${Math.abs(p.daysUntil)} d late`} />}</TableCell>
                      <TableCell align="right">{p.openWorkOrder ? <Chip size="small" variant="outlined" label={p.openWorkOrder.woNumber} /> : <Button size="small" disabled={busy} onClick={() => generate(p)}>Make work order</Button>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </Grid>
          <Grid item xs={12} lg={7}>
            <Card variant="outlined">
              <CardHeader title={`Downtime by machine, last ${data.periodDays} days`} titleTypographyProps={{ variant: 'h6' }} subheader="MTBF and MTTR from breakdowns only; planned PM time counts as downtime but not as a failure" />
              <Table size="small">
                <TableHead><TableRow><TableCell>Machine</TableCell><TableCell sx={{ width: '35%' }}>Hours down</TableCell><TableCell align="right">Breakdowns</TableCell><TableCell align="right">MTBF</TableCell><TableCell align="right">MTTR</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.downtimeByAsset.length === 0 && <EmptyRow cols={5}>No downtime recorded in this period.</EmptyRow>}
                  {data.downtimeByAsset.map((a) => (
                    <TableRow key={a.asset.id} hover>
                      <TableCell>{a.asset.name}<Typography variant="caption" display="block" color="text.secondary">{a.asset.assetNumber}</Typography></TableCell>
                      <TableCell>
                        <Tooltip title={`${a.hours} h in ${a.events} events`}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                            <Box sx={{ height: 10, borderRadius: 1, bgcolor: a.failures ? 'error.main' : 'info.main', width: `${(a.hours / maxDown) * 100}%`, minWidth: 4 }} />
                            <Typography variant="caption">{a.hours}</Typography>
                          </Box>
                        </Tooltip>
                      </TableCell>
                      <TableCell align="right">{a.failures}</TableCell>
                      <TableCell align="right">{a.mtbfHours == null ? '—' : `${Math.round(a.mtbfHours)} h`}</TableCell>
                      <TableCell align="right">{a.mttrHours == null ? '—' : `${a.mttrHours} h`}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </Grid>
          <Grid item xs={12} lg={5}>
            <Card variant="outlined">
              <CardHeader title="Parts at or under reorder point" titleTypographyProps={{ variant: 'h6' }} action={<Button size="small" startIcon={<Inventory2 />} onClick={() => navigate('/maintenance/parts')}>Parts</Button>} />
              <Table size="small">
                <TableHead><TableRow><TableCell>Part</TableCell><TableCell align="right">On hand</TableCell><TableCell align="right">Min</TableCell><TableCell align="right">Order</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.lowStock.length === 0 && <EmptyRow cols={4}>Every part is above its reorder point.</EmptyRow>}
                  {data.lowStock.map((p) => (
                    <TableRow key={p.id} hover>
                      <TableCell>{p.name}<Typography variant="caption" display="block" color="text.secondary">{p.partNumber}</Typography></TableCell>
                      <TableCell align="right"><Status value={p.stockState} label={String(p.quantityOnHand)} /></TableCell>
                      <TableCell align="right">{p.reorderPoint}</TableCell>
                      <TableCell align="right">{p.suggestedOrder || (p.quantityOnOrder ? `${p.quantityOnOrder} on order` : 0)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </Grid>
          {data.dueSoonPMs.length > 0 && (
            <Grid item xs={12}>
              <Card variant="outlined">
                <CardHeader title="Preventive maintenance due this week" titleTypographyProps={{ variant: 'h6' }} />
                <Table size="small">
                  <TableHead><TableRow><TableCell>Machine</TableCell><TableCell>PM</TableCell><TableCell>Due</TableCell><TableCell>Work order</TableCell><TableCell align="right" /></TableRow></TableHead>
                  <TableBody>
                    {data.dueSoonPMs.map((p) => (
                      <TableRow key={p.id} hover>
                        <TableCell>{p.asset.name}</TableCell><TableCell>{p.pmTemplate?.name}</TableCell>
                        <TableCell>{p.meterBased ? `in ${p.hoursUntil} h` : `${day(p.nextDueDate)} (${p.daysUntil} d)`}</TableCell>
                        <TableCell>{p.openWorkOrder?.woNumber || '—'}</TableCell>
                        <TableCell align="right">{!p.openWorkOrder && <Button size="small" disabled={busy} onClick={() => generate(p)}>Make work order</Button>}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
            </Grid>
          )}
        </Grid>
      )}
      {notice}
    </Box>
  )
}
