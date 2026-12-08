/**
 * Demand forecast from order history, by product category or branch. The method, its settings, its
 * back-tested accuracy and the history behind it are all shown (src/backend/src/services/forecastService.js).
 * A forecast can be saved and later compared with what customers actually ordered.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, Paper, Stack,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material'
import { Save, Refresh } from '@mui/icons-material'
import client from '../../api/client'
import { activateOnKey } from '../../utils/activateOnKey'

const errorText = (e, fallback) => e?.response?.data?.error || fallback
const fmt = (n, unit) => (unit === 'lb' ? `${Math.round(Number(n) || 0).toLocaleString()} lb` : `$${Math.round(Number(n) || 0).toLocaleString()}`)
const GROUPS = [['category', 'Product category'], ['branch', 'Location'], ['total', 'All demand']]
const MEASURES = [['value', 'Dollars'], ['weight', 'Pounds']]
const HORIZONS = [['4W', '4 weeks'], ['13W', '13 weeks'], ['26W', '26 weeks']]
const METHOD_COLOR = { HOLT: 'primary', HOLT_WINTERS: 'secondary', MOVING_AVERAGE: 'info', INSUFFICIENT_HISTORY: 'default' }

/** History (solid), forecast P50 (dashed) and the P10 to P90 band (shaded). */
function ForecastChart({ series, unit }) {
  const hist = series.history.slice(-26)
  const fc = series.forecast
  const all = [...hist.map((h) => h.actual), ...fc.map((f) => f.p90)]
  const max = Math.max(1, ...all)
  const n = hist.length + fc.length
  const W = 720; const H = 240; const L = 70; const B = 28; const T = 10
  const x = (i) => L + (i * (W - L - 10)) / Math.max(n - 1, 1)
  const y = (v) => T + (H - T - B) * (1 - v / max)
  const histPath = hist.map((h, i) => `${i ? 'L' : 'M'}${x(i)},${y(h.actual)}`).join(' ')
  const start = hist.length - 1
  const fcPath = fc.length ? [`M${x(start)},${y(hist[start]?.actual || 0)}`, ...fc.map((f, i) => `L${x(start + 1 + i)},${y(f.p50)}`)].join(' ') : ''
  const band = fc.length ? `M${fc.map((f, i) => `${x(start + 1 + i)},${y(f.p90)}`).join(' L')} L${[...fc].reverse().map((f, i) => `${x(start + fc.length - i)},${y(f.p10)}`).join(' L')} Z` : ''
  const ticks = [0, 0.5, 1].map((t) => t * max)
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${series.label}: weekly history and forecast`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - 10} y1={y(t)} y2={y(t)} stroke="#e0e0e0" />
          <text x={L - 6} y={y(t) + 4} fontSize="11" textAnchor="end" fill="#757575">{fmt(t, unit)}</text>
        </g>
      ))}
      {band && <path d={band} fill="#1976d2" opacity="0.15" />}
      <path d={histPath} fill="none" stroke="#424242" strokeWidth="2" />
      {fcPath && <path d={fcPath} fill="none" stroke="#1976d2" strokeWidth="2" strokeDasharray="6 4" />}
      {hist.map((h, i) => <circle key={h.week} cx={x(i)} cy={y(h.actual)} r="2.5" fill="#424242"><title>{`Week of ${h.week}: ${fmt(h.actual, unit)} ordered`}</title></circle>)}
      {fc.map((f, i) => <circle key={f.week} cx={x(start + 1 + i)} cy={y(f.p50)} r="2.5" fill="#1976d2"><title>{`Week of ${f.week}: forecast ${fmt(f.p50, unit)} (${fmt(f.p10, unit)} to ${fmt(f.p90, unit)})`}</title></circle>)}
      {hist.length > 0 && <text x={x(0)} y={H - 8} fontSize="11" fill="#757575">{hist[0].week}</text>}
      {fc.length > 0 && <text x={x(start + 1)} y={H - 8} fontSize="11" fill="#1976d2">forecast from {fc[0].week}</text>}
    </svg>
  )
}

function SnapshotDialog({ id, onClose }) {
  const [snap, setSnap] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => { client.get(`/executive/forecast/snapshots/${id}`).then((r) => setSnap(r.data)).catch((e) => setError(errorText(e, 'The saved forecast could not be loaded'))) }, [id])
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Saved forecast against what was ordered</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error">{error}</Alert>}
        {!snap && !error && <CircularProgress aria-label="Loading" />}
        {snap && (
          <>
            <Typography variant="body2" gutterBottom>
              Saved {new Date(snap.createdAt).toLocaleString()}{snap.createdBy ? ` by ${snap.createdBy}` : ''} · by {snap.groupBy} · {snap.measure === 'weight' ? 'pounds' : 'dollars'} · {snap.horizon}
              {snap.note ? ` · "${snap.note}"` : ''}
            </Typography>
            <Table size="small">
              <TableHead><TableRow><TableCell>Series</TableCell><TableCell>Method</TableCell><TableCell align="right">Weeks since</TableCell><TableCell align="right">Forecast so far</TableCell><TableCell align="right">Ordered so far</TableCell><TableCell align="right">WAPE so far</TableCell></TableRow></TableHead>
              <TableBody>
                {snap.series.map((s) => {
                  const done = s.forecast.filter((p) => p.actual != null)
                  return (
                    <TableRow key={s.key}>
                      <TableCell>{s.label}</TableCell><TableCell>{s.methodLabel}</TableCell><TableCell align="right">{s.weeksElapsed}</TableCell>
                      <TableCell align="right">{fmt(done.reduce((a, p) => a + p.p50, 0), snap.unit)}</TableCell>
                      <TableCell align="right">{fmt(done.reduce((a, p) => a + p.actual, 0), snap.unit)}</TableCell>
                      <TableCell align="right">{s.realisedWape == null ? 'n/a' : `${s.realisedWape}%`}</TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            {snap.series.every((s) => !s.weeksElapsed) && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>No week of this forecast has ended yet.</Typography>}
          </>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  )
}

export default function ForecastExplorer() {
  const [groupBy, setGroupBy] = useState('category')
  const [measure, setMeasure] = useState('value')
  const [horizon, setHorizon] = useState('13W')
  const [data, setData] = useState(null)
  const [selected, setSelected] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [snapshots, setSnapshots] = useState([])
  const [saveOpen, setSaveOpen] = useState(false)
  const [note, setNote] = useState('')
  const [notice, setNotice] = useState(null)
  const [openSnap, setOpenSnap] = useState(null)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const r = await client.get('/executive/forecast', { params: { groupBy, measure, horizon } })
      setData(r.data)
      setSelected((cur) => (r.data.series.some((s) => s.key === cur) ? cur : r.data.series[0]?.key || null))
    } catch (e) { setError(errorText(e, 'The forecast could not be worked out')) } finally { setLoading(false) }
  }, [groupBy, measure, horizon])
  const loadSnapshots = useCallback(() => client.get('/executive/forecast/snapshots').then((r) => setSnapshots(r.data.data)).catch(() => {}), [])
  useEffect(() => { load() }, [load])
  useEffect(() => { loadSnapshots() }, [loadSnapshots])

  const series = useMemo(() => data?.series.find((s) => s.key === selected) || null, [data, selected])
  const save = async () => {
    try {
      await client.post('/executive/forecast/snapshot', { groupBy, measure, horizon, note: note.trim() || undefined })
      setSaveOpen(false); setNote(''); setNotice('Forecast saved. It can be compared with what is ordered as the weeks pass.')
      loadSnapshots()
    } catch (e) { setError(errorText(e, 'The forecast was not saved')) }
  }

  return (
    <Box sx={{ p: 3 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={2} sx={{ mb: 2 }}>
        <Box>
          <Typography component="h1" variant="h4" fontWeight={700}>Demand Forecast</Typography>
          <Typography variant="body2" color="text.secondary">Statistical forecast of what customers will order, from your order history</Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" startIcon={<Refresh />} onClick={load} disabled={loading}>Refresh</Button>
          <Button variant="contained" startIcon={<Save />} onClick={() => setSaveOpen(true)} disabled={!data?.series.length}>Save forecast</Button>
        </Stack>
      </Stack>

      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
          <TextField select size="small" label="Forecast by" value={groupBy} onChange={(e) => setGroupBy(e.target.value)} sx={{ minWidth: 200 }}>
            {GROUPS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
          </TextField>
          <ToggleButtonGroup size="small" exclusive value={measure} onChange={(e, v) => v && setMeasure(v)} aria-label="Measure">
            {MEASURES.map(([v, l]) => <ToggleButton key={v} value={v}>{l}</ToggleButton>)}
          </ToggleButtonGroup>
          <ToggleButtonGroup size="small" exclusive value={horizon} onChange={(e, v) => v && setHorizon(v)} aria-label="Horizon">
            {HORIZONS.map(([v, l]) => <ToggleButton key={v} value={v}>{l}</ToggleButton>)}
          </ToggleButtonGroup>
          {loading && <CircularProgress size={20} aria-label="Working out the forecast" />}
        </Stack>
      </Paper>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}

      {data && !data.series.length && (
        <Paper sx={{ p: 4, textAlign: 'center', mb: 2 }}>
          <Typography variant="h6">No order history yet</Typography>
          <Typography color="text.secondary">The forecast starts once sales orders have been entered for six full weeks.</Typography>
        </Paper>
      )}

      {data && data.series.length > 0 && (
        <Grid container spacing={2}>
          <Grid item xs={12} md={4}>
            <Paper sx={{ p: 2, height: '100%' }}>
              <Typography variant="overline">Last 13 weeks ordered</Typography>
              <Typography variant="h5" fontWeight={700}>{fmt(data.totals.last13Weeks, data.unit)}</Typography>
              <Typography variant="overline" display="block" sx={{ mt: 1 }}>Forecast, next {data.horizonWeeks} weeks</Typography>
              <Typography variant="h5" fontWeight={700} color="primary.main">{fmt(data.totals.forecast, data.unit)}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                {data.totals.seriesForecast} series forecast{data.totals.seriesTooShort ? `, ${data.totals.seriesTooShort} with too little history` : ''}
              </Typography>
            </Paper>
          </Grid>
          <Grid item xs={12} md={8}>
            <Paper sx={{ p: 2, height: '100%' }}>
              <Typography variant="subtitle1" fontWeight={600} gutterBottom>How this forecast is made</Typography>
              <Typography variant="body2" gutterBottom>{data.method.demand}</Typography>
              <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                {data.method.rules.map((r) => <Typography component="li" variant="body2" key={r}>{r}</Typography>)}
              </Box>
            </Paper>
          </Grid>

          {series && (
            <Grid item xs={12}>
              <Paper sx={{ p: 2 }}>
                <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1} sx={{ mb: 1 }}>
                  <Box>
                    <Typography variant="h6" fontWeight={600}>{series.label}</Typography>
                    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                      <Chip size="small" color={METHOD_COLOR[series.method]} label={series.methodLabel} />
                      <Chip size="small" variant="outlined" label={`${series.historyWeeks} weeks of history`} />
                      {series.wape != null && <Chip size="small" variant="outlined" label={`Back-test WAPE ${series.wape}%`} />}
                      {series.params && Object.entries(series.params).map(([k, v]) => <Chip key={k} size="small" variant="outlined" label={`${k} ${typeof v === 'number' ? v.toLocaleString() : v}`} />)}
                    </Stack>
                  </Box>
                  <Box sx={{ textAlign: { md: 'right' } }}>
                    <Typography variant="body2">Next {data.horizonWeeks} weeks: <b>{fmt(series.forecastTotal, data.unit)}</b></Typography>
                    <Typography variant="caption" color="text.secondary">P10 {fmt(series.forecastLow, data.unit)} to P90 {fmt(series.forecastHigh, data.unit)}</Typography>
                    {series.currentWeekSoFar > 0 && <Typography variant="caption" display="block" color="text.secondary">This week so far: {fmt(series.currentWeekSoFar, data.unit)}</Typography>}
                  </Box>
                </Stack>
                {series.method === 'INSUFFICIENT_HISTORY'
                  ? <Alert severity="info">Only {series.historyWeeks} full weeks of orders: a forecast needs six.</Alert>
                  : <ForecastChart series={series} unit={data.unit} />}
                {series.forecast.length > 0 && (
                  <Box sx={{ overflowX: 'auto', mt: 1 }}>
                    <Table size="small">
                      <TableHead><TableRow><TableCell>Week of</TableCell>{series.forecast.map((f) => <TableCell key={f.week} align="right">{f.week.slice(5)}</TableCell>)}</TableRow></TableHead>
                      <TableBody>
                        {[['P10', 'p10'], ['P50', 'p50'], ['P90', 'p90']].map(([l, k]) => (
                          <TableRow key={k}><TableCell>{l}</TableCell>{series.forecast.map((f) => <TableCell key={f.week} align="right">{fmt(f[k], data.unit)}</TableCell>)}</TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Box>
                )}
              </Paper>
            </Grid>
          )}

          <Grid item xs={12}>
            <Paper sx={{ p: 2 }}>
              <Typography variant="subtitle1" fontWeight={600} gutterBottom>All series (select one to chart it)</Typography>
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>{GROUPS.find(([v]) => v === data.groupBy)?.[1]}</TableCell><TableCell>Method</TableCell>
                      <TableCell align="right">Last 13 weeks</TableCell><TableCell align="right">Change vs prior 13</TableCell>
                      <TableCell align="right">Forecast</TableCell><TableCell align="right">P10 to P90</TableCell><TableCell align="right">WAPE</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.series.map((s) => (
                      <TableRow tabIndex={0} onKeyDown={activateOnKey} key={s.key} hover selected={s.key === selected} sx={{ cursor: 'pointer' }} onClick={() => setSelected(s.key)}>
                        <TableCell>{s.label}</TableCell>
                        <TableCell><Chip size="small" color={METHOD_COLOR[s.method]} label={s.methodLabel} /></TableCell>
                        <TableCell align="right">{fmt(s.last13Weeks, data.unit)}</TableCell>
                        <TableCell align="right">{s.changePct == null ? 'new' : `${s.changePct > 0 ? '+' : ''}${s.changePct}%`}</TableCell>
                        <TableCell align="right">{s.method === 'INSUFFICIENT_HISTORY' ? 'n/a' : fmt(s.forecastTotal, data.unit)}</TableCell>
                        <TableCell align="right">{s.method === 'INSUFFICIENT_HISTORY' ? '' : `${fmt(s.forecastLow, data.unit)} to ${fmt(s.forecastHigh, data.unit)}`}</TableCell>
                        <TableCell align="right">{s.wape == null ? 'n/a' : `${s.wape}%`}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            </Paper>
          </Grid>
        </Grid>
      )}

      <Paper sx={{ p: 2, mt: 2 }}>
        <Typography variant="subtitle1" fontWeight={600} gutterBottom>Saved forecasts</Typography>
        {snapshots.length ? (
          <Table size="small">
            <TableHead><TableRow><TableCell>Saved</TableCell><TableCell>By</TableCell><TableCell>Forecast by</TableCell><TableCell>Measure</TableCell><TableCell>Horizon</TableCell><TableCell align="right">Forecast total</TableCell><TableCell>Note</TableCell></TableRow></TableHead>
            <TableBody>
              {snapshots.map((s) => (
                <TableRow tabIndex={0} onKeyDown={activateOnKey} key={s.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenSnap(s.id)}>
                  <TableCell>{new Date(s.createdAt).toLocaleString()}</TableCell><TableCell>{s.createdBy || ''}</TableCell>
                  <TableCell>{s.groupBy}</TableCell><TableCell>{s.measure === 'weight' ? 'Pounds' : 'Dollars'}</TableCell><TableCell>{s.horizon}</TableCell>
                  <TableCell align="right">{fmt(s.forecastTotal, s.unit)}</TableCell><TableCell>{s.note || ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : <Typography variant="body2" color="text.secondary">No forecast saved yet. Save one to compare it with what customers order in the weeks ahead.</Typography>}
      </Paper>

      <Dialog open={saveOpen} onClose={() => setSaveOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Save this forecast</DialogTitle>
        <DialogContent>
          <Typography variant="body2" gutterBottom>By {GROUPS.find(([v]) => v === groupBy)?.[1].toLowerCase()}, in {measure === 'weight' ? 'pounds' : 'dollars'}, {HORIZONS.find(([v]) => v === horizon)?.[1]} ahead.</Typography>
          <TextField fullWidth label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Budget review, December" sx={{ mt: 1 }} />
        </DialogContent>
        <DialogActions><Button onClick={() => setSaveOpen(false)}>Cancel</Button><Button variant="contained" onClick={save}>Save</Button></DialogActions>
      </Dialog>
      {openSnap && <SnapshotDialog id={openSnap} onClose={() => setOpenSnap(null)} />}
    </Box>
  )
}
