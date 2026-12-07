/**
 * Production quality dashboard: first pass yield, nonconformances by defect and by work center with
 * their cost, what is waiting for the material review board, and the processes that are out of
 * control. Read from /api/production-quality/dashboard.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Alert, Box, Button, Chip, Grid, LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { BarList, useAddressParams, GRADE, Stat, day, errorText, fmt, pct, pq, shortDay, usd, usd0 } from './shared'
import { activateOnKey } from '../../utils/activateOnKey'

const Panel = ({ title, note, children, action }) => (
  <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1.5 }}>
      <Box>
        <Typography variant="subtitle1" fontWeight={700}>{title}</Typography>
        {note && <Typography variant="caption" color="text.secondary">{note}</Typography>}
      </Box>
      {action}
    </Stack>
    {children}
  </Paper>
)

export default function QualityDashboard() {
  const navigate = useNavigate()
  const [params, update] = useAddressParams()
  const days = [7, 30, 60, 90].includes(Number(params.get('days'))) ? Number(params.get('days')) : 30
  const setDays = (d) => update({ days: d })
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [by, setBy] = useState('count')

  const load = useCallback(() => {
    setLoading(true)
    pq.get('/dashboard', { days }).then((d) => { setData(d); setError(null) }).catch((e) => setError(errorText(e, 'Could not load the quality dashboard'))).finally(() => setLoading(false))
  }, [days])
  useEffect(() => { load() }, [load])

  const k = data?.kpis
  const openChart = (s) => navigate(`/production-quality/spc?characteristicId=${s.characteristicId}${s.workCenterId ? `&workCenterId=${s.workCenterId}` : ''}`)
  const openNcr = (n) => navigate(`/production-quality/ncr?ncr=${n.id}`)
  const barValue = (r) => (by === 'cost' ? r.cost : r.count)
  const barText = (r) => `${r.count} · ${usd0(r.cost)}`

  return (
    <Box sx={{ p: 3 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={2} sx={{ mb: 1 }}>
        <Typography component="h1" variant="h5" fontWeight={700} sx={{ flexGrow: 1 }}>Production quality</Typography>
        <TextField select size="small" label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))} sx={{ width: 170 }}>
          <MenuItem value={7}>Last 7 days</MenuItem>
          <MenuItem value={30}>Last 30 days</MenuItem>
          <MenuItem value={60}>Last 60 days</MenuItem>
          <MenuItem value={90}>Last 90 days</MenuItem>
        </TextField>
        <Button variant="outlined" onClick={load} disabled={loading}>Refresh</Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Worked out from the inspections recorded on the floor and the nonconformances raised against them.
      </Typography>
      {loading && <LinearProgress sx={{ mb: 2 }} />}
      {error && <Alert severity="error" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={load}>Try again</Button>}>{error}</Alert>}

      {k && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid item xs={6} md={3}><Stat label="First pass yield" value={pct(k.firstPassYield)} note={`${k.passed} of ${k.inspections} inspections passed`} tone={k.firstPassYield === null ? undefined : k.firstPassYield >= 98 ? 'success' : k.firstPassYield >= 95 ? 'warning' : 'error'} onClick={() => navigate('/production-quality/inspections?tab=records')} /></Grid>
            <Grid item xs={6} md={3}><Stat label="NCRs raised" value={k.ncrsRaised} note={`${k.openNcrs} open in all`} tone={k.openNcrs ? 'warning' : 'success'} onClick={() => navigate('/production-quality/ncr')} /></Grid>
            <Grid item xs={6} md={3}><Stat label="Cost of poor quality" value={usd(k.costOfPoorQuality)} note="Scrap, rework, sorting and other cost on NCRs raised in the period" /></Grid>
            <Grid item xs={6} md={3}><Stat label="Waiting for MRB" value={k.openMrb} note={`${k.materialOnHold} stock item${k.materialOnHold === 1 ? '' : 's'} on hold for an NCR`} tone={k.openMrb ? 'info' : 'success'} onClick={() => navigate('/production-quality/ncr?status=MRB_REVIEW')} /></Grid>
            <Grid item xs={6} md={3}><Stat label="Out of control" value={k.outOfControl} note={`of ${k.chartsWatched} charts watched · ${k.spcAlertsOpen ?? 0} alert${k.spcAlertsOpen === 1 ? '' : 's'} waiting${k.spcAlertsOpenDemo ? ` (+${k.spcAlertsOpenDemo} from the data pack)` : ''}`} tone={k.outOfControl || k.spcAlertsOpen ? 'error' : 'success'} onClick={() => navigate('/production-quality/spc')} /></Grid>
            <Grid item xs={6} md={3}><Stat label="Readings taken" value={k.readings.toLocaleString()} note={`${k.readingsOutOfSpec} outside their limits`} /></Grid>
            <Grid item xs={6} md={3}><Stat label="Failed inspections" value={k.failed} note="In-process inspections with a reading out of limits" tone={k.failed ? 'warning' : 'success'} onClick={() => navigate('/production-quality/inspections?tab=records&result=FAIL')} /></Grid>
            <Grid item xs={6} md={3}><Stat label="Final inspections (QC)" value={pct(k.finalInspections.firstPassYield)} note={`${k.finalInspections.passed} passed, ${k.finalInspections.failed} failed, ${k.finalInspections.conditional} conditional`} onClick={() => navigate('/qc')} /></Grid>
          </Grid>

          <Grid container spacing={2}>
            <Grid item xs={12} md={6}>
              <Panel title="First pass yield by week" note="Share of in-process inspections that passed, week starting Monday">
                <BarList
                  ariaLabel="First pass yield by week" rows={data.yieldByWeek.filter((w) => w.inspected).map((w) => ({ ...w, key: w.week, label: `Week of ${shortDay(`${w.week}T12:00:00`)}` }))}
                  valueOf={(w) => w.firstPassYield} max={100} format={(w) => `${w.firstPassYield}% · ${w.inspected} inspected${w.ncrs ? ` · ${w.ncrs} NCR${w.ncrs === 1 ? '' : 's'}` : ''}`}
                  emptyText="No inspections were recorded in this period."
                />
              </Panel>
            </Grid>
            <Grid item xs={12} md={6}>
              <Panel title="First pass yield by work center" note="Lowest first">
                <BarList
                  ariaLabel="First pass yield by work center" rows={data.yieldByWorkCenter.slice(0, 10)} valueOf={(c) => c.firstPassYield} max={100}
                  format={(c) => `${c.firstPassYield}% · ${c.passed}/${c.inspected}`} emptyText="No inspections were recorded in this period."
                />
              </Panel>
            </Grid>

            <Grid item xs={12} md={6}>
              <Panel
                title="NCRs by defect" note="Count and cost of poor quality"
                action={<Stack direction="row" spacing={0.5}><Chip size="small" label="By count" color={by === 'count' ? 'primary' : 'default'} onClick={() => setBy('count')} /><Chip size="small" label="By cost" color={by === 'cost' ? 'primary' : 'default'} onClick={() => setBy('cost')} /></Stack>}
              >
                <BarList
                  ariaLabel="NCRs by defect" rows={[...data.ncrByDefect].sort((a, b) => barValue(b) - barValue(a))} valueOf={barValue} format={barText}
                  emptyText="No NCR was raised in this period." onPick={(r) => navigate(`/production-quality/ncr?defectCode=${r.key}&status=`)}
                />
              </Panel>
            </Grid>
            <Grid item xs={12} md={6}>
              <Panel title="NCRs by work center" note="Count and cost of poor quality">
                <BarList
                  ariaLabel="NCRs by work center" rows={[...data.ncrByWorkCenter].sort((a, b) => barValue(b) - barValue(a))} valueOf={barValue} format={barText}
                  emptyText="No NCR was raised in this period." onPick={(r) => (r.key ? navigate(`/production-quality/ncr?workCenterId=${r.key}&status=`) : undefined)}
                />
              </Panel>
            </Grid>

            <Grid item xs={12} md={6}>
              <Panel title="Waiting for the material review board" note="A disposition is proposed and needs a sign-off" action={<Button size="small" onClick={() => navigate('/production-quality/ncr?status=MRB_REVIEW')}>All</Button>}>
                {data.openMrb.length === 0 ? <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>Nothing is waiting for a sign-off.</Typography> : (
                  <TableContainer>
                    <Table size="small" aria-label="NCRs waiting for the material review board">
                      <TableHead><TableRow><TableCell>NCR</TableCell><TableCell>What is wrong</TableCell><TableCell>Proposed</TableCell><TableCell align="right">Cost</TableCell><TableCell align="right">Age</TableCell></TableRow></TableHead>
                      <TableBody>
                        {data.openMrb.map((n) => (
                          <TableRow tabIndex={0} onKeyDown={activateOnKey} key={n.id} hover sx={{ cursor: 'pointer' }} onClick={() => openNcr(n)}>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{n.ncrNumber}</TableCell>
                            <TableCell>{n.title}</TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{String(n.disposition || '').toLowerCase().replace(/_/g, ' ')}</TableCell>
                            <TableCell align="right">{usd0(n.costTotal)}</TableCell>
                            <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{n.ageDays} d</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
              </Panel>
            </Grid>
            <Grid item xs={12} md={6}>
              <Panel title="Out of control now" note="A Western Electric rule was broken in the latest 25 inspections" action={<Button size="small" onClick={() => navigate('/production-quality/spc')}>All charts</Button>}>
                {data.outOfControl.length === 0 ? <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>Every watched process is in control.</Typography> : (
                  <TableContainer>
                    <Table size="small" aria-label="Characteristics out of control">
                      <TableHead><TableRow><TableCell>Characteristic</TableCell><TableCell>Work center</TableCell><TableCell>Rules</TableCell><TableCell align="right">Cpk</TableCell><TableCell>Last flagged</TableCell></TableRow></TableHead>
                      <TableBody>
                        {data.outOfControl.map((s) => (
                          <TableRow tabIndex={0} onKeyDown={activateOnKey} key={`${s.characteristicId}|${s.workCenterId}`} hover sx={{ cursor: 'pointer' }} onClick={() => openChart(s)}>
                            <TableCell>{s.characteristic}<Typography variant="caption" color="text.secondary" display="block">{s.plan?.name}</Typography></TableCell>
                            <TableCell>{s.workCenter ? `${s.workCenter.code}` : 'None'}</TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{s.rulesBroken.join(', ')}</TableCell>
                            <TableCell align="right">{fmt(s.cpk, 2) || 'n/a'}</TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(s.lastViolationAt)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
              </Panel>
            </Grid>

            <Grid item xs={12} md={6}>
              <Panel title="Least capable processes" note="Lowest Cpk over the last 90 days. 1.33 and above is capable.">
                {data.leastCapable.length === 0 ? <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>Not enough readings yet to rate a process.</Typography> : (
                  <TableContainer>
                    <Table size="small" aria-label="Least capable processes">
                      <TableHead><TableRow><TableCell>Characteristic</TableCell><TableCell>Work center</TableCell><TableCell align="right">Cpk</TableCell><TableCell align="right">Ppk</TableCell><TableCell>Rating</TableCell></TableRow></TableHead>
                      <TableBody>
                        {data.leastCapable.map((s) => (
                          <TableRow tabIndex={0} onKeyDown={activateOnKey} key={`${s.characteristicId}|${s.workCenterId}`} hover sx={{ cursor: 'pointer' }} onClick={() => openChart(s)}>
                            <TableCell>{s.characteristic}</TableCell>
                            <TableCell>{s.workCenter?.code || 'None'}</TableCell>
                            <TableCell align="right">{fmt(s.cpk, 2)}</TableCell>
                            <TableCell align="right">{fmt(s.ppk, 2)}</TableCell>
                            <TableCell><Chip size="small" label={GRADE[s.grade][0]} color={GRADE[s.grade][1]} variant="outlined" /></TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
              </Panel>
            </Grid>
            <Grid item xs={12} md={6}>
              <Panel title="Oldest open NCRs" note="Open or dispositioned and not yet closed" action={<Button size="small" onClick={() => navigate('/production-quality/ncr')}>All</Button>}>
                {data.oldestOpen.length === 0 ? <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>No NCR is open.</Typography> : (
                  <TableContainer>
                    <Table size="small" aria-label="Oldest open NCRs">
                      <TableHead><TableRow><TableCell>NCR</TableCell><TableCell>What is wrong</TableCell><TableCell>Where</TableCell><TableCell align="right">Age</TableCell></TableRow></TableHead>
                      <TableBody>
                        {data.oldestOpen.map((n) => (
                          <TableRow tabIndex={0} onKeyDown={activateOnKey} key={n.id} hover sx={{ cursor: 'pointer' }} onClick={() => openNcr(n)}>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{n.ncrNumber}</TableCell>
                            <TableCell>{n.title}</TableCell>
                            <TableCell>{n.workCenter?.code || n.customer?.name || ''}</TableCell>
                            <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{n.ageDays} d</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
              </Panel>
            </Grid>
          </Grid>
        </>
      )}
    </Box>
  )
}
