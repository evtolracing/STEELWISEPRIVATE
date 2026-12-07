/**
 * Credit memo requests and their approval. A request asks to credit part of an invoice; who may approve it
 * depends on its amount (src/backend/src/lib/creditApproval.js). Approving posts the credit memo against the
 * invoice and the ledger exactly as a returns credit does; rejecting needs a reason. Server: /api/returns/credit-requests.
 */
import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Card, CardActionArea, CardContent, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, Grid, InputAdornment, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { Add } from '@mui/icons-material'
import { useSearchParams } from 'react-router-dom'
import client from '../../api/client'
import { useAuth } from '../../hooks/useAuth'
import { activateOnKey } from '../../utils/activateOnKey'

const usd = (n) => `$${(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const when = (d) => (d ? new Date(d).toLocaleString() : '')
const errorText = (e, fallback) => e?.response?.data?.error || fallback
const STATUS = { PENDING: ['Waiting for approval', 'warning'], APPROVED: ['Approved and posted', 'success'], REJECTED: ['Rejected', 'error'], CANCELLED: ['Withdrawn', 'default'] }
const age = (h) => (h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`)

function NewRequestDialog({ reasons, returnId, onClose, onSaved }) {
  const [search, setSearch] = useState('')
  const [invoices, setInvoices] = useState([])
  const [invoice, setInvoice] = useState(null)
  const [ret, setRet] = useState(null)
  const [amount, setAmount] = useState('')
  const [reasonCode, setReasonCode] = useState('')
  const [reason, setReason] = useState('')
  const [claimNumber, setClaimNumber] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!returnId) return
    client.get(`/returns/${returnId}`).then((r) => {
      setRet(r.data); setSearch(r.data.originalOrder?.orderNumber || ''); setReasonCode('QUALITY_CLAIM')
      if (r.data.claim?.claimNumber) setClaimNumber(r.data.claim.claimNumber)
    }).catch(() => setError('The return could not be loaded; the request can still be raised without it.'))
  }, [returnId])
  useEffect(() => {
    const t = setTimeout(() => {
      client.get('/returns/credit-requests/invoices', { params: { search: search.trim() } })
        .then((r) => setInvoices(r.data.data)).catch((e) => setError(errorText(e, 'Could not look up invoices')))
    }, 250)
    return () => clearTimeout(t)
  }, [search])

  const value = Number(amount)
  const tooMuch = invoice && value > invoice.left
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const r = await client.post('/returns/credit-requests', { invoiceId: invoice.id, amount: value, reasonCode, reason, ...(ret && { returnId: ret.id }), ...(claimNumber.trim() && { claimNumber: claimNumber.trim() }) })
      onSaved(r.data)
    } catch (e) { setError(errorText(e, 'The request was not raised')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Request a credit memo</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {ret && <Alert severity="info" sx={{ mb: 2 }}>Linked to return {ret.returnNumber} ({ret.reason}).</Alert>}
        {!invoice ? (
          <>
            <TextField autoFocus fullWidth size="small" label="Find the invoice" placeholder="Invoice number, sales order or customer" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ mb: 1 }} />
            <Table size="small">
              <TableHead><TableRow><TableCell>Invoice</TableCell><TableCell>Customer</TableCell><TableCell>Order</TableCell><TableCell align="right">Total</TableCell><TableCell align="right">Already credited</TableCell><TableCell align="right">Left to credit</TableCell></TableRow></TableHead>
              <TableBody>
                {invoices.map((i) => (
                  <TableRow tabIndex={0} onKeyDown={activateOnKey} key={i.id} hover sx={{ cursor: i.left > 0 ? 'pointer' : 'default', opacity: i.left > 0 ? 1 : 0.5 }} onClick={() => i.left > 0 && setInvoice(i)}>
                    <TableCell>{i.invoiceNumber}</TableCell><TableCell>{i.customer}</TableCell><TableCell>{i.orderNumber}</TableCell>
                    <TableCell align="right">{usd(i.total)}</TableCell><TableCell align="right">{usd(i.credited + i.held)}</TableCell><TableCell align="right">{usd(i.left)}</TableCell>
                  </TableRow>
                ))}
                {!invoices.length && <TableRow><TableCell colSpan={6} align="center"><Typography variant="body2" color="text.secondary">No invoices match.</Typography></TableCell></TableRow>}
              </TableBody>
            </Table>
          </>
        ) : (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="body2" sx={{ flexGrow: 1 }}><b>{invoice.invoiceNumber}</b> · {invoice.customer} · {invoice.orderNumber} · total {usd(invoice.total)} · left to credit {usd(invoice.left)}</Typography>
              <Button size="small" onClick={() => setInvoice(null)}>Change invoice</Button>
            </Stack>
            <TextField label="Amount to credit" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} error={tooMuch}
              helperText={tooMuch ? `At most ${usd(invoice.left)} is left to credit on this invoice.` : ''}
              InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }} inputProps={{ min: 0.01, step: 0.01 }} />
            <TextField select label="Reason" value={reasonCode} onChange={(e) => setReasonCode(e.target.value)}>
              {reasons.map((r) => <MenuItem key={r.code} value={r.code}>{r.label}</MenuItem>)}
            </TextField>
            <TextField label="Explain the credit (required)" multiline minRows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            <TextField label="Customer claim number (if any)" value={claimNumber} onChange={(e) => setClaimNumber(e.target.value)} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || !invoice || !(value > 0) || tooMuch || !reasonCode || reason.trim().length < 5} onClick={save}>Submit for approval</Button>
      </DialogActions>
    </Dialog>
  )
}

function Detail({ request: r, onClose, onDone }) {
  const { user } = useAuth()
  // Nobody decides a request they raised; they can withdraw it.
  const own = Boolean(user?.id) && user.id === r.requesterId
  const [comments, setComments] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [label, color] = STATUS[r.status] || [r.status, 'default']
  const act = async (action) => {
    setBusy(true); setError(null)
    try {
      const res = await client.post(`/returns/credit-requests/${r.id}/${action}`, comments.trim() ? { comments: comments.trim() } : {})
      const msg = action === 'approve' ? `${r.number} approved. Credit memo ${res.data.creditMemo?.invoiceNumber || ''} posted to ${r.invoice.invoiceNumber}.` : action === 'reject' ? `${r.number} rejected.` : `${r.number} withdrawn.`
      onDone(res.data, msg)
    } catch (e) { setError(errorText(e, 'That did not go through')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle><Stack direction="row" spacing={1} alignItems="center"><span>{r.number}</span><Chip size="small" color={color} label={label} /></Stack></DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={2}>
          <Grid item xs={12} md={6}>
            <Typography variant="h5" fontWeight={700}>{usd(r.amount)}</Typography>
            <Typography variant="body2" color="text.secondary">Level {r.tier} ({r.tierLabel}): approved by {r.approver}</Typography>
            <Typography variant="body2" sx={{ mt: 1 }}><b>Reason:</b> {r.reasonLabel}</Typography>
            <Typography variant="body2">{r.reason}</Typography>
          </Grid>
          <Grid item xs={12} md={6}>
            <Typography variant="body2"><b>Customer:</b> {r.customer?.name || ''}</Typography>
            <Typography variant="body2"><b>Invoice:</b> {r.invoice.invoiceNumber} ({usd(r.invoice.total)})</Typography>
            {r.order && <Typography variant="body2"><b>Sales order:</b> {r.order.orderNumber}</Typography>}
            {r.returnOrder && <Typography variant="body2"><b>Return:</b> {r.returnOrder.returnNumber}</Typography>}
            {r.claimNumber && <Typography variant="body2"><b>Claim:</b> {r.claimNumber}</Typography>}
            <Typography variant="body2"><b>Raised by:</b> {r.requestedBy} on {when(r.createdAt)}</Typography>
            {r.creditMemo && <Typography variant="body2"><b>Credit memo:</b> {r.creditMemo.invoiceNumber} for {usd(Math.abs(r.creditMemo.totalAmount))}, posted {when(r.creditMemo.postedAt)}</Typography>}
          </Grid>
        </Grid>
        {r.decisions.length > 0 && (
          <>
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2">Decisions</Typography>
            {r.decisions.map((d) => <Typography key={d.id} variant="body2">{when(d.at)} · {d.by} ({String(d.role || '').toLowerCase().replace(/_/g, ' ')}) · {d.decision.toLowerCase()}{d.comments ? `: ${d.comments}` : ''}</Typography>)}
          </>
        )}
        {r.status === 'PENDING' && own && <Alert severity="info" sx={{ mt: 2 }}>You raised this request, so someone else decides it. You can withdraw it.</Alert>}
        {r.status === 'PENDING' && !own && (
          <TextField fullWidth multiline minRows={2} sx={{ mt: 2 }} label="Comments (required to reject)" value={comments} onChange={(e) => setComments(e.target.value)} />
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {r.status === 'PENDING' && <Button disabled={busy} onClick={() => act('cancel')}>Withdraw</Button>}
        {r.status === 'PENDING' && !own && <Button color="error" disabled={busy || comments.trim().length < 5} onClick={() => act('reject')}>Reject</Button>}
        {r.status === 'PENDING' && !own && <Button variant="contained" color="success" disabled={busy} onClick={() => act('approve')}>Approve and post</Button>}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}

export default function CreditsApprovalsPage() {
  const [params, setParams] = useSearchParams()
  const [rows, setRows] = useState([])
  const [summary, setSummary] = useState(null)
  const [status, setStatus] = useState('PENDING')
  const [tier, setTier] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [open, setOpen] = useState(null)
  const [creating, setCreating] = useState(Boolean(params.get('returnId')))

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const [list, sum] = await Promise.all([
        client.get('/returns/credit-requests', { params: { status, ...(tier && { tier }), ...(search.trim() && { search: search.trim() }) } }),
        client.get('/returns/credit-requests/summary'),
      ])
      setRows(list.data.data); setSummary(sum.data)
    } catch (e) { setError(errorText(e, 'Could not load the credit requests')) } finally { setLoading(false) }
  }, [status, tier, search])
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t) }, [load])

  const closeNew = () => { setCreating(false); if (params.get('returnId')) setParams({}, { replace: true }) }
  const done = (r, msg) => { setOpen(null); setNotice(msg); load() }

  return (
    <Box sx={{ p: 3 }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 2 }}>
        <Box sx={{ flexGrow: 1 }}>
          <Typography component="h1" variant="h4" fontWeight={700}>Credits &amp; Approvals</Typography>
          <Typography variant="body2" color="text.secondary">Credit memo requests, approved by amount and posted to the invoice and the ledger</Typography>
        </Box>
        <Button variant="contained" startIcon={<Add />} onClick={() => setCreating(true)}>New credit request</Button>
      </Stack>

      {summary && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            {Object.entries(STATUS).map(([k, [t]]) => (
              <Grid item xs={6} md={3} key={k}>
                <Card variant="outlined" sx={{ borderWidth: status === k ? 2 : 1, borderColor: status === k ? 'primary.main' : undefined }}>
                  <CardActionArea onClick={() => setStatus(k)}>
                    <CardContent>
                      <Typography variant="h5" fontWeight={700}>{summary.byStatus[k].count}</Typography>
                      <Typography variant="caption" color="text.secondary" display="block">{t}</Typography>
                      <Typography variant="body2">{usd(summary.byStatus[k].amount)}</Typography>
                    </CardContent>
                  </CardActionArea>
                </Card>
              </Grid>
            ))}
          </Grid>
          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Typography variant="subtitle2" gutterBottom>Who approves</Typography>
            <Grid container spacing={1}>
              {summary.tiers.map((t) => (
                <Grid item xs={12} md={4} key={t.tier}>
                  <Typography variant="body2"><b>Level {t.tier}, {t.label}:</b> {t.who}. {summary.pendingByTier[t.tier]} waiting.</Typography>
                </Grid>
              ))}
            </Grid>
            <Typography variant="caption" color="text.secondary">
              Nobody approves their own request. {summary.oldestPendingHours != null ? `Oldest request waiting: ${age(summary.oldestPendingHours)}. ` : ''}Posted in the last 30 days: {usd(summary.postedLast30)}.
            </Typography>
          </Paper>
        </>
      )}

      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search" placeholder="Request, invoice, customer, order, return or claim" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ flex: 1 }} />
          <TextField size="small" select label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 200 }}>
            <MenuItem value="ALL">All</MenuItem>
            {Object.entries(STATUS).map(([k, [t]]) => <MenuItem key={k} value={k}>{t}</MenuItem>)}
          </TextField>
          <TextField size="small" select label="Approval level" value={tier} onChange={(e) => setTier(e.target.value)} sx={{ minWidth: 200 }}>
            <MenuItem value="">All levels</MenuItem>
            {(summary?.tiers || []).map((t) => <MenuItem key={t.tier} value={String(t.tier)}>Level {t.tier}: {t.label}</MenuItem>)}
          </TextField>
        </Stack>
      </Paper>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}

      <Paper sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow><TableCell>Request</TableCell><TableCell>Raised</TableCell><TableCell>Customer</TableCell><TableCell>Invoice</TableCell><TableCell>Reason</TableCell><TableCell align="right">Amount</TableCell><TableCell>Level</TableCell><TableCell>Status</TableCell><TableCell>Credit memo</TableCell></TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => {
              const [t, c] = STATUS[r.status] || [r.status, 'default']
              return (
                <TableRow tabIndex={0} onKeyDown={activateOnKey} key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(r)}>
                  <TableCell>{r.number}</TableCell>
                  <TableCell>{new Date(r.createdAt).toLocaleDateString()}{r.status === 'PENDING' ? <Typography variant="caption" display="block" color="text.secondary">waiting {age(r.ageHours)}</Typography> : null}</TableCell>
                  <TableCell>{r.customer?.name || ''}</TableCell>
                  <TableCell>{r.invoice.invoiceNumber}</TableCell>
                  <TableCell>{r.reasonLabel}</TableCell>
                  <TableCell align="right">{usd(r.amount)}</TableCell>
                  <TableCell>{r.tier}</TableCell>
                  <TableCell><Chip size="small" color={c} label={t} /></TableCell>
                  <TableCell>{r.creditMemo?.invoiceNumber || ''}</TableCell>
                </TableRow>
              )
            })}
            {!rows.length && !loading && <TableRow><TableCell colSpan={9} align="center" sx={{ py: 4 }}><Typography color="text.secondary">No credit requests here.</Typography></TableCell></TableRow>}
            {loading && !rows.length && <TableRow><TableCell colSpan={9} align="center"><CircularProgress size={24} aria-label="Loading" /></TableCell></TableRow>}
          </TableBody>
        </Table>
      </Paper>

      {creating && summary && <NewRequestDialog reasons={summary.reasons} returnId={params.get('returnId')} onClose={closeNew} onSaved={(r) => { closeNew(); setStatus('PENDING'); done(r, `${r.number} submitted for approval (level ${r.tier}).`) }} />}
      {open && <Detail request={open} onClose={() => setOpen(null)} onDone={done} />}
    </Box>
  )
}
