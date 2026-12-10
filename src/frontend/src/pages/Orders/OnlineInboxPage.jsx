/**
 * OnlineInboxPage — Queue / triage view of incoming online orders.
 *
 * Route: /orders/online-inbox
 */
import React, { useState, useEffect, useCallback } from 'react'
import {
  Box, Paper, Typography, Button, Chip, IconButton, Tooltip, Table, TableHead,
  TableBody, TableRow, TableCell, TableContainer, TextField, FormControl,
  InputLabel, Select, MenuItem, InputAdornment, Dialog, DialogTitle,
  DialogContent, DialogActions, Alert, Snackbar, Badge, Breadcrumbs,
  Link as MuiLink, CircularProgress, Divider, Checkbox, LinearProgress,
} from '@mui/material'
import {
  Inbox as InboxIcon, Search as SearchIcon, CheckCircle as AcceptIcon,
  Pause as HoldIcon, Cancel as RejectIcon, Refresh as RefreshIcon,
  Visibility as ViewIcon, OpenInNew as OpenIcon, FilterList as FilterIcon,
  ArrowBack as BackIcon, ViewKanban as BoardIcon, Construction as WorkOrderIcon, DoneAll as AcceptAllIcon,
} from '@mui/icons-material'
import { useNavigate } from 'react-router-dom'

import OrderSourceChip from '../../components/orders/OrderSourceChip'
import {
  listOnlineOrders, acceptOnlineOrder, holdOnlineOrder, rejectOnlineOrder, putOnlineOrderOnBoard,
  acceptManyOnlineOrders, getQueueBatch,
} from '../../services/intakeOnlineOrdersApi'
import { acceptMessage, BOARD_STATE, canBulkAccept, bulkProgress } from './onlineInbox'

const STATUS_COLOR = {
  NEEDS_REVIEW: 'warning', HOLD: 'info', ACCEPTED: 'success', REJECTED: 'error',
}

const fmt = (n) => `$${(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export default function OnlineInboxPage() {
  const navigate = useNavigate()
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [snack, setSnack] = useState({ open: false, msg: '', severity: 'success' })
  const [details, setDetails] = useState(null)
  const [boardBusy, setBoardBusy] = useState(null)
  // Bulk accept (2026-12-09): many web orders at once, made a few at a time on the server.
  const [selected, setSelected] = useState(() => new Set())
  const [waitingTotal, setWaitingTotal] = useState(0)
  const [bulkAsk, setBulkAsk] = useState(null) // { all: true } or { ids: [...] }
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulk, setBulk] = useState(null) // { batchId, status, refused }
  const seeOnBoard = (o) => navigate(`/order-board?search=${encodeURIComponent(o.internalOrderNumber || o.orderNumber)}`)

  // An accepted order that has no work orders yet goes on the Order Board from here.
  const putOnBoard = async (order) => {
    setBoardBusy(order.id)
    try {
      const res = await putOnlineOrderOnBoard(order.id)
      const n = res?.data?.count || 0
      setSnack({ open: true, msg: `${order.internalOrderNumber || order.orderNumber}: ${n === 1 ? '1 work order is' : `${n} work orders are`} now under New Orders on the Order Board.`, severity: 'success' })
      loadOrders()
    } catch (err) {
      setSnack({ open: true, msg: err?.message || 'The work orders could not be created', severity: 'error' })
    }
    setBoardBusy(null)
  }

  // ── Action dialog ──
  const [actionDialog, setActionDialog] = useState({ open: false, type: null, order: null })
  const [actionReason, setActionReason] = useState('')
  const [actionBusy, setActionBusy] = useState(false)

  // ── Load ──
  const loadOrders = useCallback(async () => {
    setLoading(true)
    try {
      const filter = statusFilter === 'ALL' ? {} : { status: statusFilter }
      const res = await listOnlineOrders(filter)
      // The list holds at most 500; the server counts every web order waiting for review.
      setWaitingTotal(res.meta?.needsReview ?? 0)
      setSelected(new Set())
      // The inbox row is the web order as stored: its number, lines, total and time have the store's names.
      setOrders((res.data || []).map((o) => ({
        ...o,
        orderNumber: o.orderNumber || o.externalOrderId,
        lineCount: o.lineCount ?? (Array.isArray(o.items) ? o.items.length : undefined),
        total: o.total ?? o.subtotal,
        createdAt: o.createdAt || o.receivedAt,
      })))
    } catch { setOrders([]) }
    setLoading(false)
  }, [statusFilter])

  useEffect(() => { loadOrders() }, [loadOrders])

  // Follow a bulk accept until every web order in it is done, then show the inbox as it now is.
  useEffect(() => {
    if (!bulk?.batchId || bulk.status?.finished) return undefined
    let stop = false
    const t = setTimeout(async () => {
      try {
        const status = await getQueueBatch(bulk.batchId, { limit: 1 })
        if (stop) return
        setBulk((b) => (b && b.batchId === status.batchId ? { ...b, status } : b))
        if (status.finished) loadOrders()
      } catch { /* the next look tries again */ }
    }, 2000)
    return () => { stop = true; clearTimeout(t) }
  }, [bulk, loadOrders])

  const startBulk = async () => {
    setBulkBusy(true)
    try {
      const out = await acceptManyOnlineOrders(bulkAsk)
      setBulk({ batchId: out.batchId, refused: out.refused || [], status: { total: out.accepted, counts: { WAITING: out.accepted }, finished: false } })
      setBulkAsk(null)
      setSelected(new Set())
    } catch (err) {
      setSnack({ open: true, msg: err?.message || 'The web orders could not be accepted', severity: 'error' })
    }
    setBulkBusy(false)
  }
  const toggle = (id) => setSelected((s) => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next })

  // ── Filtered list ──
  const filtered = orders.filter(o => {
    if (!searchQuery) return true
    const q = searchQuery.toLowerCase()
    return (
      (o.orderNumber || '').toLowerCase().includes(q) ||
      (o.customerName || '').toLowerCase().includes(q) ||
      (o.customerEmail || '').toLowerCase().includes(q)
    )
  })

  // ── Actions ──
  const openAction = (type, order) => {
    setActionDialog({ open: true, type, order })
    setActionReason('')
  }
  const closeAction = () => setActionDialog({ open: false, type: null, order: null })

  const executeAction = async () => {
    const { type, order } = actionDialog
    setActionBusy(true)
    try {
      let said = null
      if (type === 'accept') said = acceptMessage(await acceptOnlineOrder(order.id))
      else if (type === 'hold') await holdOnlineOrder(order.id, actionReason)
      else if (type === 'reject') await rejectOnlineOrder(order.id, actionReason)
      setSnack({ open: true, msg: said?.text || (type === 'hold' ? 'Order put on hold' : 'Order rejected'), severity: said?.severity || 'success' })
      closeAction()
      loadOrders()
    } catch (err) {
      // Say why (for example, no customer account yet), not only that it failed (J-010).
      setSnack({ open: true, msg: err?.message || 'Action failed', severity: 'error' })
    }
    setActionBusy(false)
  }

  const selectable = filtered.filter(canBulkAccept)
  const allShownSelected = selectable.length > 0 && selectable.every((o) => selected.has(o.id))
  const progress = bulk ? bulkProgress(bulk.status) : null

  // ── Counts ──
  const needsReviewCount = Math.max(waitingTotal, orders.filter(o => o.status === 'NEEDS_REVIEW').length)
  const holdCount = orders.filter(o => o.status === 'HOLD').length

  return (
    <Box sx={{ p: 3, maxWidth: 1400, mx: 'auto' }}>
      {/* Breadcrumb */}
      <Breadcrumbs sx={{ mb: 2 }}>
        <MuiLink underline="hover" color="inherit" href="/" onClick={e => { e.preventDefault(); navigate('/') }}>Home</MuiLink>
        <Typography color="text.primary">Online Order Inbox</Typography>
      </Breadcrumbs>

      {/* Title */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 3, flexWrap: 'wrap' }}>
        <InboxIcon color="primary" />
        <Typography component="h1" variant="h5" fontWeight={700}>Online Order Inbox</Typography>
        <Badge badgeContent={needsReviewCount} color="warning"><Chip label="Needs Review" size="small" variant="outlined" /></Badge>
        <Badge badgeContent={holdCount} color="info"><Chip label="On Hold" size="small" variant="outlined" /></Badge>
        <Box sx={{ flex: 1 }} />
        <Button size="small" variant="outlined" color="success" startIcon={<AcceptIcon />} disabled={!selected.size || Boolean(bulk && !bulk.status?.finished)}
          onClick={() => setBulkAsk({ ids: [...selected] })}>Accept selected ({selected.size.toLocaleString('en-US')})</Button>
        <Button size="small" variant="contained" color="success" startIcon={<AcceptAllIcon />} disabled={!waitingTotal || Boolean(bulk && !bulk.status?.finished)}
          onClick={() => setBulkAsk({ all: true })}>Accept all waiting ({waitingTotal.toLocaleString('en-US')})</Button>
        <Button size="small" startIcon={<RefreshIcon />} onClick={loadOrders}>Refresh</Button>
      </Box>

      {progress && (
        <Alert severity={progress.severity} sx={{ mb: 2 }} data-testid="bulk-accept-progress"
          onClose={progress.finished ? () => setBulk(null) : undefined}>
          <Typography variant="body2">{progress.text}</Typography>
          {!progress.finished && <LinearProgress variant="determinate" value={progress.percent} sx={{ mt: 1 }} aria-label="Bulk accept progress" />}
          {bulk.refused?.length > 0 && (
            <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>
              {bulk.refused.length.toLocaleString('en-US')} were left in the inbox: {[...new Set(bulk.refused.map((r) => r.error))].slice(0, 2).join(' ')}
            </Typography>
          )}
        </Alert>
      )}

      {/* Filters */}
      <Paper sx={{ p: 2, mb: 3, display: 'flex', gap: 2, alignItems: 'center', borderRadius: 2 }}>
        <TextField inputProps={{ 'aria-label': "Search by order #, customer" }}
          size="small" placeholder="Search by order #, customer…"
          value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> }}
          sx={{ minWidth: 280 }}
        />
        <FormControl size="small" sx={{ minWidth: 160 }}>
          <InputLabel>Status</InputLabel>
          <Select value={statusFilter} label="Status" onChange={e => setStatusFilter(e.target.value)}>
            <MenuItem value="ALL">All</MenuItem>
            <MenuItem value="NEEDS_REVIEW">Needs Review</MenuItem>
            <MenuItem value="HOLD">On Hold</MenuItem>
            <MenuItem value="ACCEPTED">Accepted</MenuItem>
            <MenuItem value="REJECTED">Rejected</MenuItem>
          </Select>
        </FormControl>
      </Paper>

      {/* Table */}
      <Paper sx={{ borderRadius: 2 }}>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 6 }}><CircularProgress /></Box>
        ) : filtered.length === 0 ? (
          <Box sx={{ p: 6, textAlign: 'center' }}>
            <InboxIcon sx={{ fontSize: 48, color: 'text.disabled', mb: 1 }} />
            <Typography color="text.secondary">No online orders found.</Typography>
          </Box>
        ) : (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 600 } }}>
                  <TableCell padding="checkbox">
                    <Checkbox size="small" disabled={!selectable.length} checked={allShownSelected}
                      indeterminate={!allShownSelected && selectable.some((o) => selected.has(o.id))}
                      onChange={() => setSelected(allShownSelected ? new Set() : new Set(selectable.map((o) => o.id)))}
                      inputProps={{ 'aria-label': 'Select every web order shown that can be accepted' }} />
                  </TableCell>
                  <TableCell>Order #</TableCell>
                  <TableCell>Customer</TableCell>
                  <TableCell>Email</TableCell>
                  <TableCell>Items</TableCell>
                  <TableCell align="right">Total</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Submitted</TableCell>
                  <TableCell align="center">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filtered.map(order => (
                  <TableRow key={order.id} hover selected={selected.has(order.id)}>
                    <TableCell padding="checkbox">
                      {canBulkAccept(order) ? (
                        <Checkbox size="small" checked={selected.has(order.id)} onChange={() => toggle(order.id)} inputProps={{ 'aria-label': `Select ${order.orderNumber}` }} />
                      ) : ['NEEDS_REVIEW', 'HOLD'].includes(order.status) ? (
                        <Tooltip title="No customer account yet: accept it on its own and choose the customer"><span><Checkbox size="small" disabled inputProps={{ 'aria-label': `${order.orderNumber} has no customer account` }} /></span></Tooltip>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600} color="primary">{order.orderNumber}</Typography>
                    </TableCell>
                    <TableCell>{order.customerName}</TableCell>
                    <TableCell><Typography variant="caption">{order.customerEmail}</Typography></TableCell>
                    <TableCell><Chip label={order.lineCount ?? order.lines?.length ?? '—'} size="small" /></TableCell>
                    <TableCell align="right"><Typography variant="body2" fontWeight={500}>{fmt(order.total)}</Typography></TableCell>
                    <TableCell>
                      <Chip label={order.status?.replace(/_/g, ' ')} size="small" color={STATUS_COLOR[order.status] || 'default'} />
                      {order.board && BOARD_STATE[order.board] && (
                        <Typography variant="caption" display="block" color={order.board === 'on-board' ? 'text.secondary' : 'warning.dark'} data-testid={`board-state-${order.id}`}>
                          {order.internalOrderNumber ? `${order.internalOrderNumber}: ` : ''}{BOARD_STATE[order.board]}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell><Typography variant="caption" color="text.secondary">{order.createdAt ? new Date(order.createdAt).toLocaleString() : '—'}</Typography></TableCell>
                    <TableCell align="center">
                      <Box sx={{ display: 'flex', gap: 0.5, justifyContent: 'center' }}>
                        {order.status === 'NEEDS_REVIEW' && (
                          <>
                            <Tooltip title="Accept"><IconButton size="small" color="success" onClick={() => openAction('accept', order)}><AcceptIcon fontSize="small" /></IconButton></Tooltip>
                            <Tooltip title="Hold"><IconButton size="small" color="info" onClick={() => openAction('hold', order)}><HoldIcon fontSize="small" /></IconButton></Tooltip>
                            <Tooltip title="Reject"><IconButton size="small" color="error" onClick={() => openAction('reject', order)}><RejectIcon fontSize="small" /></IconButton></Tooltip>
                          </>
                        )}
                        {order.status === 'HOLD' && (
                          <>
                            <Tooltip title="Accept"><IconButton size="small" color="success" onClick={() => openAction('accept', order)}><AcceptIcon fontSize="small" /></IconButton></Tooltip>
                            <Tooltip title="Reject"><IconButton size="small" color="error" onClick={() => openAction('reject', order)}><RejectIcon fontSize="small" /></IconButton></Tooltip>
                          </>
                        )}
                        {order.board === 'needs-work-orders' && (
                          <Tooltip title="Put on the Order Board: create its work orders">
                            <span><IconButton size="small" color="secondary" aria-label="Put on the Order Board" disabled={boardBusy === order.id} onClick={() => putOnBoard(order)}><WorkOrderIcon fontSize="small" /></IconButton></span>
                          </Tooltip>
                        )}
                        {order.board === 'on-board' && (
                          <Tooltip title="See on the Order Board"><IconButton size="small" aria-label="See on the Order Board" onClick={() => seeOnBoard(order)}><BoardIcon fontSize="small" /></IconButton></Tooltip>
                        )}
                        {/* An accepted order opens its sales order; one not yet accepted shows what the customer asked for. */}
                        <Tooltip title={order.internalOrderId ? 'Open the sales order' : 'View details'}>
                          <IconButton size="small" aria-label={order.internalOrderId ? 'Open the sales order' : 'View details'}
                            onClick={() => (order.internalOrderId ? navigate(`/orders/${order.internalOrderId}`) : setDetails(order))}>
                            <ViewIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </Box>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>

      {/* ── Action Dialog ── */}
      <Dialog open={actionDialog.open} onClose={closeAction} maxWidth="xs" fullWidth>
        <DialogTitle>
          {actionDialog.type === 'accept' && 'Accept Order'}
          {actionDialog.type === 'hold' && 'Hold Order'}
          {actionDialog.type === 'reject' && 'Reject Order'}
        </DialogTitle>
        <DialogContent>
          {actionDialog.order && (
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2"><strong>Order:</strong> {actionDialog.order.orderNumber}</Typography>
              <Typography variant="body2"><strong>Customer:</strong> {actionDialog.order.customerName}</Typography>
            </Box>
          )}
          {actionDialog.type === 'accept' && (
            <Alert severity="success" variant="outlined">This creates the sales order and its work orders, so it goes under New Orders on the Order Board. An order over the customer's credit limit waits on credit hold instead.</Alert>
          )}
          {(actionDialog.type === 'hold' || actionDialog.type === 'reject') && (
            <TextField
              fullWidth multiline rows={3} label="Reason"
              value={actionReason} onChange={e => setActionReason(e.target.value)}
              placeholder={actionDialog.type === 'hold' ? 'Why is this on hold?' : 'Reason for rejection'}
              sx={{ mt: 1 }}
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeAction}>Cancel</Button>
          <Button
            variant="contained"
            color={actionDialog.type === 'accept' ? 'success' : actionDialog.type === 'hold' ? 'info' : 'error'}
            onClick={executeAction} disabled={actionBusy || ((actionDialog.type === 'hold' || actionDialog.type === 'reject') && !actionReason.trim())}
          >
            {actionBusy ? <CircularProgress size={20} /> : `Confirm ${actionDialog.type}`}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ── Bulk accept ── */}
      <Dialog open={Boolean(bulkAsk)} onClose={() => setBulkAsk(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{bulkAsk?.all ? 'Accept all waiting web orders' : 'Accept the selected web orders'}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 1.5 }}>
            {bulkAsk?.all
              ? `Every web order waiting for review (${waitingTotal.toLocaleString('en-US')}) is accepted. Orders on hold stay on hold.`
              : `${(bulkAsk?.ids?.length || 0).toLocaleString('en-US')} web orders are accepted.`}
          </Typography>
          <Alert severity="info" variant="outlined">Each gets its sales order and work orders, a few at a time, so thousands take a few minutes. An order over the customer's credit limit waits on credit hold. One with no customer account stays in the inbox.</Alert>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBulkAsk(null)}>Cancel</Button>
          <Button variant="contained" color="success" onClick={startBulk} disabled={bulkBusy}>{bulkBusy ? <CircularProgress size={20} /> : 'Accept'}</Button>
        </DialogActions>
      </Dialog>

      {/* ── Details of an order not yet accepted ── */}
      <Dialog open={Boolean(details)} onClose={() => setDetails(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Web order {details?.orderNumber}</DialogTitle>
        <DialogContent>
          {details && (
            <Box>
              <Typography variant="body2"><strong>Customer:</strong> {details.customerName} {details.customerEmail ? `(${details.customerEmail})` : ''}</Typography>
              <Typography variant="body2"><strong>Delivery:</strong> {details.shippingMethod || '—'}</Typography>
              {details.holdReason && <Typography variant="body2"><strong>On hold:</strong> {details.holdReason}</Typography>}
              {details.rejectReason && <Typography variant="body2"><strong>Rejected:</strong> {details.rejectReason}</Typography>}
              {details.notes && <Typography variant="body2"><strong>Notes:</strong> {details.notes}</Typography>}
              <Divider sx={{ my: 1.5 }} />
              <Table size="small">
                <TableHead><TableRow><TableCell>Item</TableCell><TableCell align="right">Qty</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
                <TableBody>
                  {(details.items || []).map((it, i) => {
                    const qty = Number(it.qty ?? it.quantity) || 0
                    const amount = it.extended != null ? Number(it.extended) : qty * (Number(it.unitPrice) || 0)
                    return (
                      <TableRow key={i}>
                        <TableCell>{it.description || it.name || it.sku}</TableCell>
                        <TableCell align="right">{qty}</TableCell>
                        <TableCell align="right">{fmt(amount)}</TableCell>
                      </TableRow>
                    )
                  })}
                  <TableRow><TableCell colSpan={2}><strong>Total</strong></TableCell><TableCell align="right"><strong>{fmt(details.total)}</strong></TableCell></TableRow>
                </TableBody>
              </Table>
            </Box>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setDetails(null)}>Close</Button></DialogActions>
      </Dialog>

      {/* Snackbar */}
      <Snackbar open={snack.open} autoHideDuration={3000} onClose={() => setSnack(s => ({ ...s, open: false }))} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}>
        <Alert severity={snack.severity} variant="filled" onClose={() => setSnack(s => ({ ...s, open: false }))}>{snack.msg}</Alert>
      </Snackbar>
    </Box>
  )
}
