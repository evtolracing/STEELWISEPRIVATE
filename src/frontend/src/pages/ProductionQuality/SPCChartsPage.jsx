/**
 * SPC charts: every measured characteristic on every machine, with its control chart (X-bar and R
 * for subgroups, I and MR for single readings), Western Electric rule violations and capability.
 * The charts are worked out by the server from the recorded readings (/api/production-quality/spc).
 * Above them, the alerts waiting (a machine's chart that broke a rule) with what can be done about each:
 * acknowledge, raise an NCR, raise a maintenance work order. A chart's limits can be locked once the
 * process is stable. Readings from the production quality data pack are marked as such.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert, Box, Button, Chip, FormControlLabel, Grid, LinearProgress, List, ListItemButton, ListItemText, MenuItem, Paper, Stack, Switch,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { ControlChart, GRADE, Stat, dateTime, day, errorText, fmt, limitsText, pq, useAddressParams, useOptions } from './shared'
import { AlertsPanel, DataPackNotice, LockDialog } from './SpcAlerts'

const keyOf = (s) => `${s.characteristicId}|${s.workCenterId || ''}`
const CHART_NAMES = { XBAR_R: ['X-bar: the average of each inspection', 'R: the range inside each inspection'], I_MR: ['I: each reading', 'MR: the change from one reading to the next'] }

export default function SPCChartsPage() {
  const [params, update] = useAddressParams()
  const days = Number(params.get('days')) || 90
  const baseline = params.get('baseline') || '25'
  const selected = params.get('characteristicId') ? `${params.get('characteristicId')}|${params.get('workCenterId') || ''}` : null
  const [series, setSeries] = useState(null)
  const [chart, setChart] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)
  const [onlyOut, setOnlyOut] = useState(false)
  const [search, setSearch] = useState('')
  const [showTable, setShowTable] = useState(false)
  const [alerts, setAlerts] = useState(null)
  const [locking, setLocking] = useState(false)
  const [notice, setNotice] = useState(null)
  const [reloads, setReloads] = useState(0)
  const alertStatus = params.get('alerts') === 'all' ? 'ALL' : 'OPEN'
  const { options } = useOptions()
  const canChange = Boolean(options?.canChange)
  const refresh = () => setReloads((n) => n + 1)

  useEffect(() => {
    let live = true
    pq.get('/spc/alerts', { status: alertStatus }).then((r) => { if (live) setAlerts(r) }).catch((e) => { if (live) setError(errorText(e, 'Could not load the alerts')) })
    return () => { live = false }
  }, [alertStatus, reloads])

  useEffect(() => {
    let live = true
    pq.get('/spc/series', { days, baseline }).then((r) => { if (live) { setSeries(r); setError(null) } }).catch((e) => { if (live) setError(errorText(e, 'Could not load the charts')) })
    return () => { live = false }
  }, [days, baseline, reloads])

  // With nothing chosen, open the first chart on the list (the worst one: the list puts trouble first).
  useEffect(() => {
    if (!selected && series?.data?.length) update({ characteristicId: series.data[0].characteristicId, workCenterId: series.data[0].workCenterId })
  }, [selected, series, update])

  const characteristicId = params.get('characteristicId'); const workCenterId = params.get('workCenterId')
  const loadChart = useCallback(() => {
    if (!characteristicId) { setChart(null); return undefined }
    let live = true
    setLoading(true)
    pq.get('/spc/chart', { characteristicId, workCenterId: workCenterId || undefined, days, baseline })
      .then((c) => { if (live) { setChart(c); setError(null) } }).catch((e) => { if (live) { setChart(null); setError(errorText(e, 'Could not work out the chart')) } }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [characteristicId, workCenterId, days, baseline])
  useEffect(() => loadChart(), [loadChart, reloads])

  const unlock = async () => {
    setError(null)
    try { await pq.del(`/spc/limits/${chart.lock.id}`); setNotice('The limits are unlocked: the chart works them out from the baseline again.'); refresh() } catch (e) { setError(errorText(e, 'The limits were not unlocked')) }
  }

  const shown = useMemo(() => (series?.data || []).filter((s) => (!onlyOut || s.inControl === false) && (!search.trim() || `${s.characteristic} ${s.workCenter?.code || ''} ${s.workCenter?.name || ''} ${s.plan?.name || ''}`.toLowerCase().includes(search.trim().toLowerCase()))), [series, onlyOut, search])
  const cap = chart?.capability
  const c = chart?.characteristic
  const names = CHART_NAMES[chart?.type] || []
  const mrPoints = chart?.type === 'I_MR' ? chart.points.slice(1) : chart?.points

  return (
    <Box sx={{ p: 3 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'center' }} spacing={2} sx={{ mb: 1 }}>
        <Typography component="h1" variant="h5" fontWeight={700} sx={{ flexGrow: 1 }}>SPC charts</Typography>
        <TextField select size="small" label="Period" value={days} onChange={(e) => update({ days: e.target.value })} sx={{ width: 160 }}>
          {[30, 60, 90, 180].map((d) => <MenuItem key={d} value={d}>Last {d} days</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Control limits from" value={baseline} onChange={(e) => update({ baseline: e.target.value })} sx={{ width: 230 }} helperText={chart?.lock ? 'This chart uses its locked limits' : undefined}>
          <MenuItem value="25">The first 25 inspections</MenuItem>
          <MenuItem value="50">The first 50 inspections</MenuItem>
          <MenuItem value="all">Every inspection in the period</MenuItem>
        </TextField>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        One point per inspection. Limits come from the baseline, so a later shift or drift shows as a flagged point.
        {series ? ` ${series.meta.outOfControl} of ${series.data.length} charts are out of control now; ${series.meta.notCapable} are not capable.` : ''}
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
      {series && <DataPackNotice demo={series.meta.demoInspections} total={series.meta.inspections} />}
      {alerts && (
        <AlertsPanel
          alerts={alerts} status={alertStatus} onStatus={(v) => update({ alerts: v === 'ALL' ? 'all' : '' })}
          onOpenChart={(a) => update({ characteristicId: a.characteristicId, workCenterId: a.workCenterId })}
          onChanged={refresh} canChange={canChange} options={options}
        />
      )}
      {!series && !error && <LinearProgress />}
      {series && series.data.length === 0 && (
        <Paper variant="outlined" sx={{ p: 5, textAlign: 'center' }}>
          <Typography variant="h6">No readings in this period</Typography>
          <Typography color="text.secondary">Charts appear here once inspections with measurements are recorded under Inspections.</Typography>
        </Paper>
      )}

      {series && series.data.length > 0 && (
        <Grid container spacing={2}>
          <Grid item xs={12} md={4} lg={3}>
            <Paper variant="outlined">
              <Box sx={{ p: 1.5 }}>
                <TextField fullWidth size="small" label="Find a characteristic or machine" value={search} onChange={(e) => setSearch(e.target.value)} />
                <FormControlLabel sx={{ mt: 0.5 }} control={<Switch size="small" checked={onlyOut} onChange={(e) => setOnlyOut(e.target.checked)} />} label="Out of control only" />
              </Box>
              <List dense disablePadding sx={{ maxHeight: 720, overflow: 'auto' }} aria-label="Charts">
                {shown.map((s) => (
                  <ListItemButton key={keyOf(s)} selected={keyOf(s) === selected} divider onClick={() => update({ characteristicId: s.characteristicId, workCenterId: s.workCenterId })}>
                    <ListItemText
                      primary={<>{s.characteristic}{s.locked && <Chip size="small" variant="outlined" label="Locked" sx={{ ml: 1, height: 18 }} />}{s.demoInspections > 0 && <Chip size="small" variant="outlined" color="warning" label="Data pack" sx={{ ml: 1, height: 18 }} title={`${s.demoInspections} of ${s.inspections} inspections are made-up readings from the production quality data pack`} />}</>}
                      secondary={`${s.workCenter?.code || 'No work center'} · Cpk ${fmt(s.cpk, 2) || 'n/a'} · ${s.subgroups} inspections`}
                    />
                    {s.inControl === false ? <Chip size="small" color="error" label="Out of control" /> : s.inControl === null ? <Chip size="small" label="Too few" variant="outlined" /> : s.grade === 'NOT_CAPABLE' ? <Chip size="small" color="warning" label="Not capable" /> : <Chip size="small" color="success" variant="outlined" label="In control" />}
                  </ListItemButton>
                ))}
                {shown.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>No chart matches.</Typography>}
              </List>
            </Paper>
          </Grid>

          <Grid item xs={12} md={8} lg={9}>
            {loading && <LinearProgress sx={{ mb: 1 }} />}
            {chart && c && (
              <Stack spacing={2}>
                <Paper variant="outlined" sx={{ p: 2 }}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
                    <Box>
                      <Typography variant="h6">{c.name}</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {c.plan?.planNumber} · {c.plan?.name} · limit {limitsText(c)}{c.gauge ? ` · ${c.gauge}` : ''}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {chart.workCenter ? `${chart.workCenter.code} · ${chart.workCenter.name}` : 'Every machine together'}
                        {chart.type !== 'NONE' ? ` · ${chart.subgroupCount} inspections of ${chart.n} reading${chart.n === 1 ? '' : 's'} · ${chart.lock ? `locked limits from ${chart.lock.baselineCount} inspections (${day(chart.lock.baselineFrom)} to ${day(chart.lock.baselineTo)})` : `limits from ${chart.baselineCount === chart.subgroupCount ? 'all of them' : `the first ${chart.baselineCount} (${day(chart.baselineFrom)} to ${day(chart.baselineTo)})`}`}` : ''}
                      </Typography>
                    </Box>
                    <Stack direction="row" spacing={1} alignItems="flex-start">
                      {chart.inControl === false && <Chip color="error" label={`Out of control: ${chart.recentViolations} recent flag${chart.recentViolations === 1 ? '' : 's'}`} />}
                      {chart.inControl === true && <Chip color="success" variant="outlined" label="In control now" />}
                      {cap?.grade && <Chip color={GRADE[cap.grade][1]} variant="outlined" label={GRADE[cap.grade][0]} />}
                      {workCenterId && <Button size="small" onClick={() => update({ workCenterId: '' })}>All machines</Button>}
                    </Stack>
                  </Stack>
                  {(chart.lock || (chart.canChange && chart.type !== 'NONE')) && (
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mt: 1 }}>
                      {chart.lock && <Chip size="small" variant="outlined" label={`Limits locked ${day(chart.lock.lockedAt)}${chart.lock.lockedBy ? ` by ${chart.lock.lockedBy}` : ''}`} title={chart.lock.reason || undefined} />}
                      {chart.canChange && chart.type !== 'NONE' && <Button size="small" variant="outlined" onClick={() => setLocking(true)}>{chart.lock ? 'Recalculate limits' : 'Lock these limits'}</Button>}
                      {chart.canChange && chart.lock && <Button size="small" onClick={unlock}>Unlock</Button>}
                    </Stack>
                  )}
                </Paper>

                {chart.type === 'NONE' ? <Alert severity="info">{chart.reason}</Alert> : (
                  <>
                    <Grid container spacing={2}>
                      <Grid item xs={6} sm={3}><Stat label="Cpk" value={fmt(cap.cpk, 2) || 'n/a'} note="Short term, allows for centering" tone={GRADE[cap.grade][1] === 'default' ? undefined : GRADE[cap.grade][1]} /></Grid>
                      <Grid item xs={6} sm={3}><Stat label="Cp" value={fmt(cap.cp, 2) || 'n/a'} note={cap.cp === null ? 'Needs both limits' : 'Short term, spread only'} /></Grid>
                      <Grid item xs={6} sm={3}><Stat label="Ppk" value={fmt(cap.ppk, 2) || 'n/a'} note="Long term, allows for centering" /></Grid>
                      <Grid item xs={6} sm={3}><Stat label="Pp" value={fmt(cap.pp, 2) || 'n/a'} note={cap.pp === null ? 'Needs both limits' : 'Long term, spread only'} /></Grid>
                    </Grid>
                    <Paper variant="outlined" sx={{ p: 2 }}>
                      <ControlChart title={names[0]} unit={c.unit} points={chart.points} lines={chart.primary} ruleText={chart.rules} specs={chart.type === 'I_MR' ? { lsl: c.lsl, usl: c.usl } : undefined} />
                    </Paper>
                    <Paper variant="outlined" sx={{ p: 2 }}>
                      <ControlChart title={names[1]} unit={c.unit} points={mrPoints} lines={chart.secondary} valueKey="range" rulesKey="rangeRules" height={200} />
                    </Paper>
                    <Paper variant="outlined" sx={{ p: 2 }}>
                      <Typography variant="body2">
                        <b>{cap.n}</b> readings · mean <b>{fmt(cap.mean)}</b> {c.unit} · spread inside inspections <b>{fmt(cap.sigmaWithin, 5)}</b> · spread overall <b>{fmt(cap.sigmaOverall, 5)}</b> · <b>{cap.outOfSpec}</b> outside the limit ({fmt(cap.outOfSpecPct, 2)}%)
                        {chart.skipped ? ` · ${chart.skipped} inspection${chart.skipped === 1 ? '' : 's'} with a different number of readings left out` : ''}
                      </Typography>
                      {c.basis === 'DEVIATION' && <Typography variant="caption" color="text.secondary">Charted as the difference from each piece&apos;s target, so jobs of different sizes share one chart.</Typography>}
                    </Paper>

                    <Paper variant="outlined">
                      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 2, pb: 1 }}>
                        <Typography variant="subtitle1" fontWeight={700}>Rule violations ({chart.violations.length})</Typography>
                        <Button size="small" onClick={() => setShowTable((v) => !v)}>{showTable ? 'Hide the readings' : 'Show the readings as a table'}</Button>
                      </Stack>
                      {chart.violations.length === 0 ? <Typography variant="body2" color="text.secondary" sx={{ px: 2, pb: 2 }}>No rule was broken in this period.</Typography> : (
                        <TableContainer sx={{ maxHeight: 280 }}>
                          <Table size="small" stickyHeader aria-label="Rule violations">
                            <TableHead><TableRow><TableCell>When</TableCell><TableCell>Inspection</TableCell><TableCell>Chart</TableCell><TableCell>Rule</TableCell><TableCell align="right">Value</TableCell><TableCell>Alert</TableCell></TableRow></TableHead>
                            <TableBody>
                              {[...chart.violations].reverse().map((v, i) => (
                                <TableRow key={i}>
                                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{dateTime(v.at)}</TableCell>
                                  <TableCell>{chart.points[v.index]?.label}</TableCell>
                                  <TableCell>{{ XBAR: 'X-bar', R: 'R', I: 'I', MR: 'MR' }[v.chart]}</TableCell>
                                  <TableCell>{['XBAR', 'I'].includes(v.chart) ? `${v.rule}. ${v.text}` : v.text}</TableCell>
                                  <TableCell align="right">{fmt(v.value)}</TableCell>
                                  <TableCell>{v.alert ? { OPEN: 'Waiting', ACKNOWLEDGED: 'Acknowledged', ACTIONED: 'Answered' }[v.alert.status] : (chart.workCenter ? 'Not raised' : 'Per machine')}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      )}
                      {showTable && (
                        <TableContainer sx={{ maxHeight: 360, borderTop: 1, borderColor: 'divider' }}>
                          <Table size="small" stickyHeader aria-label="Readings behind the chart">
                            <TableHead><TableRow><TableCell>When</TableCell><TableCell>Inspection</TableCell><TableCell>Job</TableCell><TableCell>Readings</TableCell><TableCell align="right">{chart.type === 'I_MR' ? 'Reading' : 'Average'}</TableCell><TableCell align="right">Range</TableCell><TableCell>Flags</TableCell></TableRow></TableHead>
                            <TableBody>
                              {[...chart.points].reverse().map((p) => (
                                <TableRow key={p.key}>
                                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{dateTime(p.at)}</TableCell>
                                  <TableCell>{p.label}{p.demo ? ' (data pack)' : ''}</TableCell>
                                  <TableCell>{p.job || ''}</TableCell>
                                  <TableCell>{p.readings.map((r) => fmt(r)).join(', ')}</TableCell>
                                  <TableCell align="right">{fmt(p.value)}</TableCell>
                                  <TableCell align="right">{fmt(p.range)}</TableCell>
                                  <TableCell>{[...p.rules.map((r) => `rule ${r}`), ...(p.rangeRules.length ? ['range'] : [])].join(', ')}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      )}
                    </Paper>
                  </>
                )}
              </Stack>
            )}
          </Grid>
        </Grid>
      )}
      {locking && chart && (
        <LockDialog chart={chart} days={days} onClose={() => setLocking(false)}
          onDone={(r) => { setLocking(false); setNotice(`${r.replaced ? 'Limits recalculated and locked' : 'Limits locked'}: center ${fmt(r.lock.primary.center)}, ${fmt(r.lock.primary.lcl)} to ${fmt(r.lock.primary.ucl)}. Every later inspection is judged against them.`); refresh() }} />
      )}
    </Box>
  )
}
