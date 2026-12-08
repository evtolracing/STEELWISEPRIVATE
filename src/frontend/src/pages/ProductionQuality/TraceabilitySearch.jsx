/**
 * Traceability search: start from a heat, a stock item, a job, an order or a customer and see
 * everything connected to it: material, operations, inspections, NCRs and shipments, in time order.
 * Read from /api/production-quality/trace.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Alert, Box, Button, Chip, LinearProgress, List, ListItemButton, ListItemText, MenuItem, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material'
import { NcrStatusChip, ResultChip, dateTime, day, errorText, fmt, pq } from './shared'
import { activateOnKey } from '../../utils/activateOnKey'

const TYPES = [['all', 'Anything'], ['heat', 'Heat'], ['coil', 'Stock item'], ['job', 'Job'], ['order', 'Order'], ['customer', 'Customer']]
const TYPE_LABEL = { heat: 'Heat', coil: 'Stock item', job: 'Job', order: 'Order', customer: 'Customer' }
const KIND = {
  HEAT: ['Heat', 'default'], TEST: ['Test', 'info'], MOVEMENT: ['Stock', 'default'], ORDER: ['Order', 'primary'], JOB: ['Job', 'primary'], OPERATION: ['Operation', 'primary'],
  INSPECTION: ['Inspection', 'success'], HOLD: ['Hold', 'warning'], NCR: ['NCR', 'error'], SHIPMENT: ['Shipment', 'secondary'], TAG: ['Tag', 'default'],
}
const words = (s) => String(s || '').toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

function Rows({ label, head, rows, render, empty }) {
  if (!rows.length) return <Typography color="text.secondary" sx={{ p: 3 }}>{empty}</Typography>
  return (
    <TableContainer>
      <Table size="small" aria-label={label}>
        <TableHead><TableRow>{head.map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
        <TableBody>{rows.map(render)}</TableBody>
      </Table>
    </TableContainer>
  )
}

export default function TraceabilitySearch() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const type = params.get('type'); const id = params.get('id')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')
  const [results, setResults] = useState(null)
  const [searching, setSearching] = useState(false)
  const [trace, setTrace] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [tab, setTab] = useState('timeline')
  const [filter, setFilter] = useState('')

  const search = async (e) => {
    e?.preventDefault()
    if (query.trim().length < 2) return
    setSearching(true); setError(null)
    try { setResults((await pq.get('/trace/search', { q: query.trim(), type: kind })).data || []) } catch (err) { setError(errorText(err, 'The search did not run')) } finally { setSearching(false) }
  }
  const pick = useCallback((t, i) => { setParams({ type: t, id: i }); setTab('timeline'); setFilter('') }, [setParams])

  useEffect(() => {
    if (!type || !id) { setTrace(null); return undefined }
    let live = true
    setLoading(true); setError(null)
    pq.get('/trace', { type, id }).then((t) => { if (live) setTrace(t) }).catch((e) => { if (live) { setTrace(null); setError(errorText(e, 'Could not trace that')) } }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [type, id])

  const follow = (ref) => { if (!ref) return; if (ref.type === 'ncr') navigate(`/production-quality/ncr?status=&ncr=${ref.id}`); else pick(ref.type, ref.id) }
  const c = trace?.counts
  const timeline = (trace?.timeline || []).filter((t) => !filter || t.kind === filter)
  const kindsPresent = [...new Set((trace?.timeline || []).map((t) => t.kind))]
  const link = (t, i, text) => <Button size="small" sx={{ textTransform: 'none', p: 0, minWidth: 0, fontWeight: 600 }} onClick={() => pick(t, i)}>{text}</Button>

  return (
    <Box sx={{ p: 3 }}>
      <Typography component="h1" variant="h5" fontWeight={700} sx={{ mb: 1 }}>Traceability search</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Find a heat, a stock tag, a job, an order or a customer and follow the material forward to the customer or back to the mill.
      </Typography>
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack component="form" direction={{ xs: 'column', sm: 'row' }} spacing={1.5} onSubmit={search}>
          <TextField select size="small" label="Look for" value={kind} onChange={(e) => setKind(e.target.value)} sx={{ width: 170 }}>
            {TYPES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
          </TextField>
          <TextField size="small" autoFocus label="Number or name" placeholder="Heat, tag, job, order or customer" value={query} onChange={(e) => setQuery(e.target.value)} sx={{ flexGrow: 1 }} />
          <Button type="submit" variant="contained" disabled={searching || query.trim().length < 2}>Search</Button>
        </Stack>
        {searching && <LinearProgress sx={{ mt: 1.5 }} />}
        {results && (
          results.length === 0 ? <Typography color="text.secondary" sx={{ mt: 2 }}>Nothing found for &quot;{query.trim()}&quot;.</Typography> : (
            <List dense sx={{ mt: 1, maxHeight: 280, overflow: 'auto' }} aria-label="Search results">
              {results.map((r) => (
                <ListItemButton key={`${r.type}-${r.id}`} selected={r.type === type && r.id === id} onClick={() => pick(r.type, r.id)}>
                  <Chip size="small" label={TYPE_LABEL[r.type]} variant="outlined" sx={{ mr: 1.5, width: 92 }} />
                  <ListItemText primary={r.label} secondary={r.detail} />
                  {r.status && <Typography variant="caption" color="text.secondary">{words(r.status)}</Typography>}
                </ListItemButton>
              ))}
            </List>
          )
        )}
      </Paper>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
      {loading && <LinearProgress sx={{ mb: 2 }} />}
      {!trace && !loading && !error && !results && (
        <Paper variant="outlined" sx={{ p: 5, textAlign: 'center' }}>
          <Typography color="text.secondary">Search above to start a trace.</Typography>
        </Paper>
      )}

      {trace && c && (
        <Paper variant="outlined">
          <Box sx={{ p: 2 }}>
            <Typography variant="h6">{trace.subject.label}</Typography>
            {trace.subject.detail && <Typography variant="body2" color="text.secondary">{trace.subject.detail}</Typography>}
            {trace.limited && <Alert severity="info" sx={{ mt: 1 }}>This trace is large. The first 200 of each kind are shown.</Alert>}
          </Box>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{ borderBottom: 1, borderColor: 'divider', px: 1 }}>
            <Tab value="timeline" label={`Timeline (${trace.timeline.length})`} />
            <Tab value="material" label={`Material (${c.stockItems})`} />
            <Tab value="orders" label={`Orders (${c.orders})`} />
            <Tab value="jobs" label={`Jobs (${c.jobs})`} />
            <Tab value="inspections" label={`Inspections (${c.inspections})`} />
            <Tab value="ncrs" label={`NCRs (${c.ncrs})`} />
            <Tab value="shipments" label={`Shipments (${c.shipments})`} />
          </Tabs>

          {tab === 'timeline' && (
            <Box>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ p: 1.5 }}>
                <Chip size="small" label="Everything" color={!filter ? 'primary' : 'default'} onClick={() => setFilter('')} />
                {kindsPresent.map((k) => <Chip key={k} size="small" label={KIND[k]?.[0] || k} color={filter === k ? 'primary' : 'default'} variant={filter === k ? 'filled' : 'outlined'} onClick={() => setFilter(k)} />)}
              </Stack>
              <Rows
                label="Timeline" head={['When', 'What', 'Event', 'Details', '']} rows={timeline} empty="Nothing is recorded against this yet."
                render={(t, i) => (
                  <TableRow key={i} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{dateTime(t.at)}</TableCell>
                    <TableCell><Chip size="small" label={KIND[t.kind]?.[0] || t.kind} color={KIND[t.kind]?.[1] || 'default'} variant="outlined" /></TableCell>
                    <TableCell>{t.title}</TableCell>
                    <TableCell>{t.detail}</TableCell>
                    <TableCell align="right">{t.ref && !(t.ref.type === type && t.ref.id === id) && <Button size="small" onClick={() => follow(t.ref)}>{t.ref.type === 'ncr' ? 'Open' : 'Trace'}</Button>}</TableCell>
                  </TableRow>
                )}
              />
            </Box>
          )}
          {tab === 'material' && (
            <Box>
              <Typography variant="subtitle2" sx={{ px: 2, pt: 2 }}>Heats ({c.heats})</Typography>
              <Rows
                label="Heats" head={['Heat', 'Grade', 'Mill', 'Cast', 'Mill certificate', 'Status']} rows={trace.heats} empty="No heat is connected."
                render={(h) => (
                  <TableRow key={h.id} hover>
                    <TableCell>{link('heat', h.id, h.heatNumber)}</TableCell><TableCell>{h.grade}</TableCell><TableCell>{h.mill}</TableCell><TableCell>{day(h.castDate)}</TableCell>
                    <TableCell>{h.hasMtr ? 'On file' : 'Not on file'}</TableCell><TableCell>{words(h.status)}</TableCell>
                  </TableRow>
                )}
              />
              <Typography variant="subtitle2" sx={{ px: 2, pt: 2 }}>Stock items ({c.stockItems})</Typography>
              <Rows
                label="Stock items" head={['Tag', 'Product', 'Grade', 'Heat', 'Location', 'Weight', 'Status', 'Quality']} rows={trace.stockItems} empty="No stock item is connected."
                render={(s) => (
                  <TableRow key={s.id} hover>
                    <TableCell>{link('coil', s.id, s.coilNumber)}</TableCell><TableCell>{s.product}</TableCell><TableCell>{s.grade}</TableCell><TableCell>{s.heatNumber}</TableCell><TableCell>{s.branch}</TableCell>
                    <TableCell>{s.weightLb !== null ? `${fmt(s.weightLb, 0)} lb` : ''}</TableCell><TableCell>{words(s.status)}</TableCell><TableCell>{words(s.qcStatus)}</TableCell>
                  </TableRow>
                )}
              />
            </Box>
          )}
          {tab === 'orders' && (
            <Rows
              label="Orders" head={['Order', 'Customer', 'Customer PO', 'Entered', 'Status']} rows={trace.orders} empty="No order is connected."
              render={(o) => (
                <TableRow key={o.id} hover>
                  <TableCell>{link('order', o.id, o.orderNumber)}</TableCell><TableCell>{o.customer}</TableCell><TableCell>{o.poReference}</TableCell><TableCell>{day(o.orderDate)}</TableCell><TableCell>{words(o.status)}</TableCell>
                </TableRow>
              )}
            />
          )}
          {tab === 'jobs' && (
            <Rows
              label="Jobs" head={['Job', 'Work', 'Work center', 'Order', 'Steps', 'Status']} rows={trace.jobs} empty="No job is connected."
              render={(j) => (
                <TableRow key={j.id} hover>
                  <TableCell>{link('job', j.id, j.jobNumber)}</TableCell><TableCell>{words(j.operationType)}</TableCell><TableCell>{j.workCenter}</TableCell><TableCell>{j.order}</TableCell><TableCell>{j.steps || ''}</TableCell><TableCell>{words(j.status)}</TableCell>
                </TableRow>
              )}
            />
          )}
          {tab === 'inspections' && (
            <Rows
              label="Inspections" head={['Inspection', 'Kind', 'Plan', 'Job', 'When', 'Result']} rows={trace.inspections} empty="No inspection is recorded."
              render={(r) => (
                <TableRow key={r.id} hover>
                  <TableCell>{r.number}</TableCell><TableCell>{r.kind}</TableCell><TableCell>{r.plan}</TableCell><TableCell>{r.job}</TableCell><TableCell>{dateTime(r.at)}</TableCell><TableCell><ResultChip result={r.result} /></TableCell>
                </TableRow>
              )}
            />
          )}
          {tab === 'ncrs' && (
            <Rows
              label="NCRs" head={['NCR', 'Raised', 'What is wrong', 'Defect', 'Disposition', 'Status']} rows={trace.ncrs} empty="No NCR is recorded."
              render={(n) => (
                <TableRow tabIndex={0} onKeyDown={activateOnKey} key={n.id} hover sx={{ cursor: 'pointer' }} onClick={() => follow({ type: 'ncr', id: n.id })}>
                  <TableCell sx={{ fontWeight: 600 }}>{n.ncrNumber}</TableCell><TableCell>{day(n.raisedAt)}</TableCell><TableCell>{n.title}</TableCell><TableCell>{n.defect}</TableCell><TableCell>{words(n.disposition)}</TableCell><TableCell><NcrStatusChip status={n.status} /></TableCell>
                </TableRow>
              )}
            />
          )}
          {tab === 'shipments' && (
            <Rows
              label="Shipments" head={['Shipment', 'Order', 'Carrier', 'Bill of lading', 'Left', 'Delivered', 'Status']} rows={trace.shipments} empty="Nothing has shipped."
              render={(s) => (
                <TableRow key={s.id} hover>
                  <TableCell>{s.shipmentNumber}</TableCell><TableCell>{s.order}</TableCell><TableCell>{s.carrier}</TableCell><TableCell>{s.bolNumber}</TableCell><TableCell>{dateTime(s.shippedAt)}</TableCell><TableCell>{dateTime(s.deliveredAt)}</TableCell><TableCell>{words(s.status)}</TableCell>
                </TableRow>
              )}
            />
          )}
        </Paper>
      )}
    </Box>
  )
}
