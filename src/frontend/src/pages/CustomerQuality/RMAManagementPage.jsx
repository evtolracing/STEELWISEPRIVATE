/**
 * Customer returns (RMA): authorise, receive, inspect, disposition and credit. Every return here is a return
 * order on the server (src/backend/src/routes/returns.js): receiving puts restocked material back on hand and
 * issues the credit memo, material sent for inspection is held until it passes (back to stock) or fails (scrapped).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert, Box, Button, Card, CardActionArea, CardContent, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, Grid, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { Add } from '@mui/icons-material'
import { useNavigate } from 'react-router-dom'
import client from '../../api/client'
import { activateOnKey } from '../../utils/activateOnKey'

const usd = (n) => `$${(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const day = (d) => (d ? new Date(d).toLocaleDateString() : '')
const errorText = (e, fallback) => e?.response?.data?.error || fallback
export const STAGES = {
  AUTHORIZED: ['Authorized, waiting for material', 'warning'],
  INSPECTION: ['Received, in inspection', 'info'],
  CREDIT_PENDING: ['Received, credit not issued', 'error'],
  CREDITED: ['Credited', 'success'],
  CLOSED: ['Closed, nothing to credit', 'default'],
  CANCELLED: ['Cancelled', 'default'],
}
const DISPOSITIONS = [['RESTOCK', 'Put back in stock'], ['INSPECT', 'Hold for inspection'], ['SCRAP', 'Scrap']]
const dispLabel = (d) => (DISPOSITIONS.find(([v]) => v === d) || [d, d])[1]

function NewRmaDialog({ onClose, onSaved }) {
  const [orderNumber, setOrderNumber] = useState('')
  const [order, setOrder] = useState(null)
  const [qty, setQty] = useState({})
  const [disposition, setDisposition] = useState({})
  const [reason, setReason] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const find = async (e) => {
    e?.preventDefault()
    setError(null); setOrder(null)
    try {
      const r = await client.get('/returns/eligible', { params: { orderNumber: orderNumber.trim() } })
      setOrder(r.data); setQty({}); setDisposition({})
    } catch (err) { setError(errorText(err, 'Order not found')) }
  }
  const lines = order ? order.lines.filter((l) => Number(qty[l.orderLineId]) > 0).map((l) => ({ orderLineId: l.orderLineId, quantity: Number(qty[l.orderLineId]), disposition: disposition[l.orderLineId] || 'INSPECT' })) : []
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const r = await client.post('/returns', { orderId: order.orderId, reason, lines })
      onSaved(r.data)
    } catch (err) { setError(errorText(err, 'The RMA was not opened')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Authorize a return</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack component="form" direction="row" spacing={1} onSubmit={find} sx={{ mb: 2 }}>
          <TextField autoFocus size="small" label="Sales order number" placeholder="SO-200123" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
          <Button type="submit" variant="outlined" disabled={!orderNumber.trim()}>Find order</Button>
        </Stack>
        {order && (
          <>
            <Typography variant="body2" gutterBottom>{order.orderNumber} · {order.customer?.name || 'No customer on the order'}</Typography>
            <Table size="small">
              <TableHead><TableRow><TableCell>Line</TableCell><TableCell align="right">Shipped</TableCell><TableCell align="right">Can return</TableCell><TableCell>Returning</TableCell><TableCell>When it arrives</TableCell></TableRow></TableHead>
              <TableBody>
                {order.lines.map((l) => (
                  <TableRow key={l.orderLineId}>
                    <TableCell>{l.lineNumber}. {l.description}</TableCell>
                    <TableCell align="right">{l.shipped} {l.unit}</TableCell>
                    <TableCell align="right">{l.returnable} {l.unit}</TableCell>
                    <TableCell>
                      <TextField size="small" type="number" sx={{ width: 110 }} disabled={l.returnable <= 0} value={qty[l.orderLineId] || ''}
                        error={Number(qty[l.orderLineId]) > l.returnable} inputProps={{ 'aria-label': `Quantity to return for line ${l.lineNumber}`, min: 0, max: l.returnable }}
                        onChange={(e) => setQty({ ...qty, [l.orderLineId]: e.target.value })} />
                    </TableCell>
                    <TableCell>
                      <TextField size="small" select sx={{ width: 200 }} disabled={l.returnable <= 0} value={disposition[l.orderLineId] || 'INSPECT'}
                        onChange={(e) => setDisposition({ ...disposition, [l.orderLineId]: e.target.value })} inputProps={{ 'aria-label': `Disposition for line ${l.lineNumber}` }}>
                        {DISPOSITIONS.map(([v, t]) => <MenuItem key={v} value={v}>{t}</MenuItem>)}
                      </TextField>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TextField fullWidth size="small" sx={{ mt: 2 }} label="Reason for the return (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || !lines.length || !reason.trim()} onClick={save}>Authorize return</Button>
      </DialogActions>
    </Dialog>
  )
}

function ReceiveDialog({ ret, onClose, onDone }) {
  const [lines, setLines] = useState(ret.lines.map((l) => ({ lineId: l.id, qtyReceived: l.quantity, disposition: l.disposition || 'RESTOCK', coilNumber: '', notes: '' })))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (i, k, v) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const r = await client.post(`/returns/${ret.id}/receive`, { lines: lines.map(({ coilNumber, ...l }) => ({ ...l, qtyReceived: Number(l.qtyReceived), ...(coilNumber.trim() && { coilNumber: coilNumber.trim() }) })) })
      onDone(r.data, r.data.warning || `${ret.returnNumber} received.${r.data.creditedAmount ? ` ${usd(r.data.creditedAmount)} credited to the customer.` : ' Nothing on it was invoiced, so no credit was issued.'}`)
    } catch (e) { setError(errorText(e, 'The return was not received')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Receive {ret.returnNumber}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Table size="small">
          <TableHead><TableRow><TableCell>Line</TableCell><TableCell align="right">Authorized</TableCell><TableCell>Received</TableCell><TableCell>Disposition</TableCell><TableCell>Into stock item</TableCell><TableCell>Notes</TableCell></TableRow></TableHead>
          <TableBody>
            {ret.lines.map((l, i) => (
              <TableRow key={l.id}>
                <TableCell>{l.lineNumber}. {l.description}</TableCell>
                <TableCell align="right">{l.quantity} {l.unit}</TableCell>
                <TableCell><TextField size="small" type="number" sx={{ width: 110 }} value={lines[i].qtyReceived} inputProps={{ 'aria-label': `Received on line ${l.lineNumber}`, min: 0, max: l.quantity }} onChange={(e) => set(i, 'qtyReceived', e.target.value)} /></TableCell>
                <TableCell>
                  <TextField size="small" select sx={{ width: 190 }} value={lines[i].disposition} onChange={(e) => set(i, 'disposition', e.target.value)} inputProps={{ 'aria-label': `Disposition on line ${l.lineNumber}` }}>
                    {DISPOSITIONS.map(([v, t]) => <MenuItem key={v} value={v}>{t}</MenuItem>)}
                  </TextField>
                </TableCell>
                <TableCell><TextField size="small" sx={{ width: 150 }} disabled={lines[i].disposition === 'SCRAP'} placeholder="as shipped" value={lines[i].coilNumber} onChange={(e) => set(i, 'coilNumber', e.target.value)} inputProps={{ 'aria-label': `Stock item for line ${l.lineNumber}` }} /></TableCell>
                <TableCell><TextField size="small" value={lines[i].notes} onChange={(e) => set(i, 'notes', e.target.value)} inputProps={{ 'aria-label': `Notes on line ${l.lineNumber}` }} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          Restocked material goes back into the stock item it shipped from, or into the stock item you name; material held for inspection goes back on the books on hold. The customer is credited for what was invoiced on the quantity received.
        </Typography>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={busy}>Receive</Button></DialogActions>
    </Dialog>
  )
}

function InspectDialog({ ret, onClose, onDone }) {
  const waiting = ret.lines.filter((l) => l.inspection?.status === 'WAITING')
  const [results, setResults] = useState(Object.fromEntries(waiting.map((l) => [l.id, { result: 'PASS', notes: '' }])))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const r = await client.post(`/returns/${ret.id}/inspect`, { lines: waiting.map((l) => ({ lineId: l.id, ...results[l.id] })) })
      onDone(r.data, `${ret.returnNumber}: inspection recorded.`)
    } catch (e) { setError(errorText(e, 'The inspection was not recorded')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Inspect {ret.returnNumber}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {waiting.map((l) => (
          <Paper key={l.id} variant="outlined" sx={{ p: 2, mb: 1 }}>
            <Typography variant="body2" fontWeight={600}>Line {l.lineNumber}: {l.description}</Typography>
            <Typography variant="caption" color="text.secondary">{l.qtyReceived} {l.unit} held on stock item {l.inspection.coil?.coilNumber}</Typography>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mt: 1 }}>
              <TextField size="small" select label="Result" sx={{ width: 220 }} value={results[l.id].result} onChange={(e) => setResults({ ...results, [l.id]: { ...results[l.id], result: e.target.value } })}>
                <MenuItem value="PASS">Passed: back to stock</MenuItem>
                <MenuItem value="FAIL">Failed: scrap it</MenuItem>
              </TextField>
              <TextField size="small" fullWidth label={results[l.id].result === 'FAIL' ? 'Why it failed (required)' : 'Notes'} value={results[l.id].notes} onChange={(e) => setResults({ ...results, [l.id]: { ...results[l.id], notes: e.target.value } })} />
            </Stack>
          </Paper>
        ))}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={busy}>Record inspection</Button></DialogActions>
    </Dialog>
  )
}

function SettleDialog({ ret, onClose, onDone }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState(null)
  const save = async () => {
    setError(null)
    try {
      const r = await client.post(`/returns/${ret.id}/credit`, { settledAnotherWay: true, reason })
      onDone(r.data, `${ret.returnNumber}: credit recorded as settled.`)
    } catch (e) { setError(errorText(e, 'That was not recorded')) }
  }
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Credit of {ret.returnNumber} given another way</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <TextField autoFocus fullWidth multiline minRows={2} label="How it was settled (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" disabled={reason.trim().length < 5} onClick={save}>Record</Button></DialogActions>
    </Dialog>
  )
}

function Detail({ ret, onClose, onAction }) {
  const navigate = useNavigate()
  const [stage, color] = STAGES[ret.stage] || [ret.stage, 'default']
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        <Stack direction="row" spacing={1} alignItems="center"><span>{ret.returnNumber}</span><Chip size="small" color={color} label={stage} /></Stack>
      </DialogTitle>
      <DialogContent dividers>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={12} md={6}>
            <Typography variant="body2"><b>Customer:</b> {ret.customer?.name || 'none on the order'}</Typography>
            <Typography variant="body2"><b>Sales order:</b> {ret.originalOrder ? <Button size="small" onClick={() => navigate(`/orders/${ret.originalOrder.id}`)}>{ret.originalOrder.orderNumber}</Button> : ''}</Typography>
            {ret.claim && <Typography variant="body2"><b>Customer claim:</b> {ret.claim.claimNumber || ret.claim.claimId}</Typography>}
          </Grid>
          <Grid item xs={12} md={6}>
            <Typography variant="body2"><b>Opened:</b> {day(ret.createdAt)}</Typography>
            <Typography variant="body2"><b>Value:</b> {usd(ret.totalAmount)}</Typography>
            <Typography variant="body2"><b>Credited:</b> {usd(ret.creditedAmount)}</Typography>
          </Grid>
        </Grid>
        <Typography variant="body2" sx={{ mb: 2 }}><b>Reason:</b> {ret.reason}</Typography>
        <Table size="small">
          <TableHead><TableRow><TableCell>Line</TableCell><TableCell align="right">Authorized</TableCell><TableCell align="right">Received</TableCell><TableCell>Disposition</TableCell><TableCell>Inspection</TableCell><TableCell align="right">Value</TableCell></TableRow></TableHead>
          <TableBody>
            {ret.lines.map((l) => (
              <TableRow key={l.id}>
                <TableCell>{l.lineNumber}. {l.description}</TableCell>
                <TableCell align="right">{l.quantity} {l.unit}</TableCell>
                <TableCell align="right">{l.qtyReceived} {l.unit}</TableCell>
                <TableCell>{dispLabel(l.disposition)}</TableCell>
                <TableCell>{l.inspection ? <Chip size="small" color={l.inspection.status === 'WAITING' ? 'warning' : l.inspection.status === 'PASSED' ? 'success' : 'error'} label={`${l.inspection.status.toLowerCase()}${l.inspection.coil ? ` · ${l.inspection.coil.coilNumber}` : ''}`} /> : ''}</TableCell>
                <TableCell align="right">{usd(l.value)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {ret.credits.length > 0 && (
          <>
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2">Credit memos</Typography>
            {ret.credits.map((c) => <Typography key={c.id} variant="body2">{c.invoiceNumber} · {usd(Math.abs(c.totalAmount))} · {c.status.toLowerCase()} · {day(c.createdAt)}</Typography>)}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {ret.stage === 'AUTHORIZED' && <Button color="error" onClick={() => onAction('cancel')}>Cancel RMA</Button>}
        {ret.stage === 'AUTHORIZED' && <Button variant="contained" onClick={() => onAction('receive')}>Receive</Button>}
        {ret.stage === 'INSPECTION' && <Button variant="contained" onClick={() => onAction('inspect')}>Record inspection</Button>}
        {ret.stage === 'CREDIT_PENDING' && <Button onClick={() => onAction('settle')}>Credit given another way</Button>}
        {ret.stage === 'CREDIT_PENDING' && <Button variant="contained" onClick={() => onAction('credit')}>Issue the credit</Button>}
        {['CREDITED', 'CLOSED'].includes(ret.stage) && <Button onClick={() => navigate(`/customer-quality/credits?returnId=${ret.id}`)}>Request a further credit</Button>}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}

export default function RMAManagementPage() {
  const [rows, setRows] = useState([])
  const [summary, setSummary] = useState(null)
  const [search, setSearch] = useState('')
  const [stage, setStage] = useState('ALL')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [creating, setCreating] = useState(false)
  const [open, setOpen] = useState(null)
  const [step, setStep] = useState(null)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const [list, sum] = await Promise.all([
        client.get('/returns', { params: { limit: 200, ...(search.trim() && { search: search.trim() }) } }),
        client.get('/returns/summary'),
      ])
      setRows(list.data.data); setSummary(sum.data)
      setOpen((cur) => (cur ? list.data.data.find((r) => r.id === cur.id) || cur : cur))
    } catch (e) { setError(errorText(e, 'Could not load the returns')) } finally { setLoading(false) }
  }, [search])
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t) }, [load])

  const shown = useMemo(() => (stage === 'ALL' ? rows : rows.filter((r) => r.stage === stage)), [rows, stage])
  const done = (ret, message) => { setStep(null); setOpen(ret); setNotice(message); load() }
  const act = async (action) => {
    setError(null)
    if (['receive', 'inspect', 'settle'].includes(action)) return setStep(action)
    try {
      const r = await client.post(`/returns/${open.id}/${action}`, {})
      done(r.data, action === 'cancel' ? `${open.returnNumber} cancelled.` : `${open.returnNumber}: ${r.data.settled || 'credit issued'}.`)
    } catch (e) { setError(errorText(e, 'That did not go through')); setOpen(null) }
  }

  return (
    <Box sx={{ p: 3 }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 2 }}>
        <Box sx={{ flexGrow: 1 }}>
          <Typography component="h1" variant="h4" fontWeight={700}>Returns (RMA)</Typography>
          <Typography variant="body2" color="text.secondary">Authorize, receive, inspect and credit material customers send back</Typography>
        </Box>
        <Button variant="contained" startIcon={<Add />} onClick={() => setCreating(true)}>New RMA</Button>
      </Stack>

      {summary && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {Object.entries(STAGES).map(([k, [t, c]]) => (
            <Grid item xs={6} md={2} key={k}>
              <Card variant="outlined" sx={{ borderColor: stage === k ? `${c === 'default' ? 'grey' : c}.main` : undefined, borderWidth: stage === k ? 2 : 1 }}>
                <CardActionArea onClick={() => setStage(stage === k ? 'ALL' : k)}>
                  <CardContent>
                    <Typography variant="h5" fontWeight={700}>{summary.stages[k] || 0}</Typography>
                    <Typography variant="caption" color="text.secondary">{t}</Typography>
                  </CardContent>
                </CardActionArea>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}
      {summary && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{summary.open} open, worth {usd(summary.openValue)}. Credited on returns opened in the last 90 days: {usd(summary.creditedLast90)}. Counts cover open returns and those opened in the last 90 days.</Typography>}

      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search" placeholder="RMA, order, customer or reason" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ flex: 1 }} />
          <TextField size="small" select label="Stage" value={stage} onChange={(e) => setStage(e.target.value)} sx={{ minWidth: 240 }}>
            <MenuItem value="ALL">All stages</MenuItem>
            {Object.entries(STAGES).map(([k, [t]]) => <MenuItem key={k} value={k}>{t}</MenuItem>)}
          </TextField>
        </Stack>
      </Paper>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}

      <Paper sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow><TableCell>RMA</TableCell><TableCell>Opened</TableCell><TableCell>Customer</TableCell><TableCell>Sales order</TableCell><TableCell>Reason</TableCell><TableCell align="right">Value</TableCell><TableCell align="right">Credited</TableCell><TableCell>Stage</TableCell></TableRow>
          </TableHead>
          <TableBody>
            {shown.map((r) => {
              const [t, c] = STAGES[r.stage] || [r.stage, 'default']
              return (
                <TableRow tabIndex={0} onKeyDown={activateOnKey} key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(r)}>
                  <TableCell>{r.returnNumber}{r.claim ? <Typography variant="caption" display="block" color="text.secondary">claim {r.claim.claimNumber || ''}</Typography> : null}</TableCell>
                  <TableCell>{day(r.createdAt)}</TableCell>
                  <TableCell>{r.customer?.name || ''}</TableCell>
                  <TableCell>{r.originalOrder?.orderNumber || ''}</TableCell>
                  <TableCell sx={{ maxWidth: 320 }}><Typography variant="body2" noWrap title={r.reason}>{r.reason}</Typography></TableCell>
                  <TableCell align="right">{usd(r.totalAmount)}</TableCell>
                  <TableCell align="right">{r.creditedAmount ? usd(r.creditedAmount) : ''}</TableCell>
                  <TableCell><Chip size="small" color={c} label={t} /></TableCell>
                </TableRow>
              )
            })}
            {!shown.length && !loading && <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4 }}><Typography color="text.secondary">No returns{stage !== 'ALL' ? ' at this stage' : ''}. Authorize one with New RMA.</Typography></TableCell></TableRow>}
            {loading && !rows.length && <TableRow><TableCell colSpan={8} align="center"><CircularProgress size={24} aria-label="Loading" /></TableCell></TableRow>}
          </TableBody>
        </Table>
      </Paper>

      {creating && <NewRmaDialog onClose={() => setCreating(false)} onSaved={(r) => { setCreating(false); done(r, `${r.returnNumber} authorized.`) }} />}
      {open && !step && <Detail ret={open} onClose={() => setOpen(null)} onAction={act} />}
      {open && step === 'receive' && <ReceiveDialog ret={open} onClose={() => setStep(null)} onDone={done} />}
      {open && step === 'inspect' && <InspectDialog ret={open} onClose={() => setStep(null)} onDone={done} />}
      {open && step === 'settle' && <SettleDialog ret={open} onClose={() => setStep(null)} onDone={done} />}
    </Box>
  )
}
