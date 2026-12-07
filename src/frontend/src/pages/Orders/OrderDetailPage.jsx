/**
 * OrderDetailPage — View / edit a single order, allocate inventory, create work orders.
 *
 * Route: /orders/:id
 */
import React, { useState, useEffect, useCallback } from 'react'
import {
  Box, Paper, Typography, Button, Grid, Divider, Chip, IconButton, Tooltip,
  CircularProgress, Alert, Snackbar, Breadcrumbs, Link as MuiLink,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Tabs, Tab,
  Stepper, Step, StepLabel,
} from '@mui/material'
import {
  ArrowBack as BackIcon, Edit as EditIcon, Save as SaveIcon,
  Send as SubmitIcon, Print as PrintIcon,
  Build as WOIcon, Inventory as AllocIcon, Receipt as InvoiceIcon,
  LocalShipping as ShipIcon, History as HistoryIcon, Delete as DeleteIcon,
  CheckCircle as CompleteIcon,
} from '@mui/icons-material'
import { useParams, useNavigate } from 'react-router-dom'

import OrderSourceChip from '../../components/orders/OrderSourceChip'
import PricingSummaryPanel from '../../components/orders/PricingSummaryPanel'
import LineItemsEditor from '../../components/orders/LineItemsEditor'
import MaterialPicker from '../../components/orders/MaterialPicker'
import ProcessingMenuBuilder from '../../components/orders/ProcessingMenuBuilder'

import {
  getIntakeOrder, updateIntakeOrder, submitOrder, createWorkOrdersFromOrder,
} from '../../services/intakeOrdersApi'

import { getOverridesForOrder } from '../../services/overrideApi'
import OverrideIndicator from '../../components/orders/OverrideIndicator'
import AuditLogViewer from '../../components/orders/AuditLogViewer'
import OrderCloseoutPanel from '../../components/orders/OrderCloseoutPanel'
import OrderStockPanel from '../../components/orders/OrderStockPanel'
import { ReleaseHoldDialog } from './CreditHoldsPage'
import { getJobs } from '../../api/jobs'
import StepLights from '../../components/jobs/StepLights'
import { readableNotes } from '../../utils/readableNotes.js'

const STATUS_COLOR = {
  DRAFT: 'default', HOLD: 'warning', SUBMITTED: 'primary', CONFIRMED: 'info', IN_PRODUCTION: 'warning',
  READY: 'success', SHIPPED: 'secondary', INVOICED: 'default', CANCELLED: 'error',
}

const STATUS_STEPS = ['DRAFT', 'SUBMITTED', 'CONFIRMED', 'IN_PRODUCTION', 'READY', 'SHIPPED']

const fmt = (n) => `$${(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export default function OrderDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()

  const [order, setOrder] = useState(null)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [lines, setLines] = useState([])
  const [notes, setNotes] = useState('')
  const [tab, setTab] = useState(0)
  const [saving, setSaving] = useState(false)
  const [snack, setSnack] = useState({ open: false, msg: '', severity: 'success' })

  // ── Dialogs ──
  const [materialPickerOpen, setMaterialPickerOpen] = useState(false)
  const [materialPickerIdx, setMaterialPickerIdx] = useState(null)
  const [processingOpen, setProcessingOpen] = useState(false)
  const [processingIdx, setProcessingIdx] = useState(null)
  const [woDialogOpen, setWoDialogOpen] = useState(false)
  const [woResult, setWoResult] = useState(null)
  const [releaseOpen, setReleaseOpen] = useState(false)

  // ── Override state ──
  const [overrides, setOverrides] = useState([])

  // ── Load order ──
  const loadOrder = useCallback(async () => {
    setLoading(true)
    try {
      const res = await getIntakeOrder(id)
      const data = res?.data || res
      if (!data) throw new Error('Order not found')
      setOrder(data)
      setLines(data.lines || [])
      setNotes(data.notes || '')
    } catch {
      setSnack({ open: true, msg: 'Failed to load order', severity: 'error' })
    }
    setLoading(false)
  }, [id])

  useEffect(() => { loadOrder() }, [loadOrder])

  // The order's work orders, so the page says whether it is on the Order Board yet and where.
  const [jobs, setJobs] = useState([])
  const loadJobs = useCallback(() => {
    if (!id) return
    getJobs({ orderId: id }).then((rows) => setJobs(Array.isArray(rows) ? rows.filter((j) => j.status !== 'CANCELLED') : [])).catch(() => setJobs([]))
  }, [id])
  useEffect(() => { loadJobs() }, [loadJobs])
  const linesWithoutJob = (order?.lines || []).filter((l) => !jobs.some((j) => j.orderLineId === l.id)).length
  const mayCreateWOs = ['SUBMITTED', 'PENDING', 'CONFIRMED'].includes(order?.status) && (jobs.length === 0 || linesWithoutJob > 0)
  const seeOnBoard = () => navigate(`/order-board?search=${encodeURIComponent(order?.orderNumber || '')}`)

  // Load overrides for this order
  useEffect(() => {
    if (!id) return
    getOverridesForOrder(id)
      .then(({ data }) => setOverrides(data || []))
      .catch(() => {}) // non-critical
  }, [id])

  // ── Save ──
  const handleSave = useCallback(async () => {
    setSaving(true)
    try {
      await updateIntakeOrder(id, { lines, notes })
      setEditing(false)
      setSnack({ open: true, msg: 'Order updated', severity: 'success' })
      loadOrder()
    } catch (e) {
      setSnack({ open: true, msg: e?.message || 'Update failed', severity: 'error' })
    }
    setSaving(false)
  }, [id, lines, notes, loadOrder])

  // ── Submit ──
  const handleSubmit = useCallback(async () => {
    setSaving(true)
    try {
      // As on the intake screen: the work orders are made in the same step, so the order is on the Order Board.
      const res = await submitOrder(id, { createWorkOrders: true })
      setSnack(res?.warning ? { open: true, msg: res.warning, severity: 'warning' }
        : res?.workOrdersError ? { open: true, msg: `Order submitted, but its work orders were not made: ${res.workOrdersError}`, severity: 'warning' }
        : { open: true, msg: 'Order submitted. Its work orders are under New Orders on the Order Board.', severity: 'success' })
      loadOrder()
      loadJobs()
    } catch (e) {
      setSnack({ open: true, msg: e?.message || 'Submit failed', severity: 'error' })
    }
    setSaving(false)
  }, [id, loadOrder, loadJobs])

  // ── Create Work Orders ──
  const handleCreateWOs = useCallback(async () => {
    setSaving(true)
    try {
      const res = await createWorkOrdersFromOrder(id)
      setWoResult(res.data)
      setWoDialogOpen(true)
      setSnack({ open: true, msg: 'Work orders created!', severity: 'success' })
      loadJobs()
    } catch (e) {
      setSnack({ open: true, msg: e?.message || 'Failed to create work orders', severity: 'error' })
    }
    setSaving(false)
  }, [id, loadJobs])

  // ── Material / Processing dialogs ──
  const handleOpenMaterialPicker = (idx) => { setMaterialPickerIdx(idx); setMaterialPickerOpen(true) }
  const handleMaterialSelected = (product) => {
    setLines(prev => {
      const next = [...prev]
      if (materialPickerIdx !== null && next[materialPickerIdx]) {
        if (product.type === 'coil') {
          // Selected from Live Inventory tab
          const qty = next[materialPickerIdx].qty || 1
          next[materialPickerIdx] = {
            ...next[materialPickerIdx],
            productId: product.id,
            description: product.description,
            unitPrice: product.unitPrice || 0,
            uom: product.uom || 'LB',
            weight: product.weight || 0,
            dimensions: product.dimensions || '',
            extPrice: +(qty * (product.unitPrice || 0)).toFixed(2),
            coilNumber: product.coilNumber,
            grade: product.grade,
            gradeId: product.gradeId,
            heatNumber: product.heatNumber,
            form: product.form,
            location: product.location,
            finish: product.finish,
          }
        } else {
          // Legacy product/inventory selection
          next[materialPickerIdx] = {
            ...next[materialPickerIdx],
            productId: product.id,
            description: product.name || product.description,
            unitPrice: product.basePrice || product.price || 0,
            uom: product.uom || 'EA',
            extPrice: +((next[materialPickerIdx].qty || 1) * (product.basePrice || product.price || 0)).toFixed(2),
          }
        }
      }
      return next
    })
    setMaterialPickerOpen(false)
  }
  const handleOpenProcessing = (idx) => { setProcessingIdx(idx); setProcessingOpen(true) }
  const handleSaveProcessing = (steps) => {
    if (processingIdx === null) return
    setLines(prev => prev.map((l, i) => i === processingIdx ? { ...l, processes: steps } : l))
  }

  // ── Status stepper index ──
  const stepIdx = STATUS_STEPS.indexOf(order?.status) >= 0 ? STATUS_STEPS.indexOf(order?.status) : 0

  // ──────────────── RENDER ────────────────
  if (loading) {
    return <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}><CircularProgress /></Box>
  }

  if (!order) {
    return (
      <Box sx={{ p: 3, textAlign: 'center' }}>
        <Alert severity="error">Order not found</Alert>
        <Button sx={{ mt: 2 }} onClick={() => navigate(-1)} startIcon={<BackIcon />}>Go Back</Button>
      </Box>
    )
  }

  return (
    <Box sx={{ p: 3, maxWidth: 1400, mx: 'auto' }}>
      {/* Breadcrumb */}
      <Breadcrumbs sx={{ mb: 2 }}>
        <MuiLink underline="hover" color="inherit" href="/" onClick={e => { e.preventDefault(); navigate('/') }}>Home</MuiLink>
        <MuiLink underline="hover" color="inherit" href="/orders" onClick={e => { e.preventDefault(); navigate('/orders') }}>Orders</MuiLink>
        <Typography color="text.primary">{order.orderNumber}</Typography>
      </Breadcrumbs>

      {order.creditHold && order.status === 'HOLD' && (
        <Alert severity="warning" sx={{ mb: 2 }} action={order.creditHold.canRelease
          ? <Button color="inherit" size="small" onClick={() => setReleaseOpen(true)}>Release hold</Button>
          : undefined}>
          {order.creditHold.message}
        </Alert>
      )}
      <ReleaseHoldDialog order={releaseOpen ? order : null} onClose={() => setReleaseOpen(false)}
        onReleased={() => { setReleaseOpen(false); setSnack({ open: true, msg: 'Credit hold released. The order is going ahead.', severity: 'success' }); loadOrder() }} />

      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 3, flexWrap: 'wrap' }}>
        <IconButton aria-label="Back" onClick={() => navigate(-1)}><BackIcon /></IconButton>
        <Typography component="h1" variant="h5" fontWeight={700}>{order.orderNumber}</Typography>
        {(order.buyer?.name || order.customerName) && <Typography variant="body1" color="text.secondary" data-testid="order-customer">{order.buyer?.name || order.customerName}</Typography>}
        <OrderSourceChip source={order.source} />
        <Chip label={order.status?.replace(/_/g, ' ')} color={STATUS_COLOR[order.status] || 'default'} />
        {order.priority && order.priority !== 'STANDARD' && (
          <Chip label={order.priority} size="small" color={order.priority === 'EMERGENCY' ? 'error' : order.priority === 'HOT' ? 'warning' : 'info'} />
        )}
        {overrides.length > 0 && <OverrideIndicator overrides={overrides} />}
        <Box sx={{ flex: 1 }} />
        {order.status === 'DRAFT' && (
          <>
            <Button size="small" startIcon={<EditIcon />} onClick={() => setEditing(!editing)} variant={editing ? 'contained' : 'outlined'}>
              {editing ? 'Cancel Edit' : 'Edit'}
            </Button>
            <Button size="small" startIcon={<SubmitIcon />} variant="contained" onClick={handleSubmit} disabled={saving}>Submit</Button>
          </>
        )}
        {mayCreateWOs && (
          <Button size="small" startIcon={<WOIcon />} variant="contained" color="secondary" onClick={handleCreateWOs} disabled={saving}>
            Create Work Orders
          </Button>
        )}
      </Box>

      {/* Status stepper */}
      <Paper sx={{ p: 2, mb: 3, borderRadius: 2 }}>
        <Stepper activeStep={stepIdx} alternativeLabel>
          {STATUS_STEPS.map(label => <Step key={label}><StepLabel>{label.replace(/_/g, ' ')}</StepLabel></Step>)}
        </Stepper>
      </Paper>

      <Grid container spacing={3}>
        {/* Left */}
        <Grid item xs={12} md={8}>
          {/* Tabs */}
          <Paper sx={{ borderRadius: 2, mb: 3 }}>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ borderBottom: 1, borderColor: 'divider' }}>
              <Tab label="Line Items" />
              <Tab label="Details" />
              <Tab label="History" />
            </Tabs>

            {/* Tab: Lines */}
            {tab === 0 && (
              <Box sx={{ p: 2 }}>
                <LineItemsEditor
                  lines={lines}
                  onChange={setLines}
                  readOnly={!editing}
                  onOpenMaterialPicker={editing ? handleOpenMaterialPicker : undefined}
                  onOpenProcessingMenu={editing ? handleOpenProcessing : undefined}
                />
                {editing && (
                  <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2, gap: 1 }}>
                    <Button onClick={() => { setEditing(false); setLines(order.lines || []) }}>Cancel</Button>
                    <Button variant="contained" startIcon={<SaveIcon />} onClick={handleSave} disabled={saving}>Save Changes</Button>
                  </Box>
                )}
              </Box>
            )}

            {/* Tab: Details */}
            {tab === 1 && (
              <Box sx={{ p: 2 }}>
                <Grid container spacing={2}>
                  <Grid item xs={6} sm={3}><Typography variant="caption" color="text.secondary">Division</Typography><Typography variant="body2" fontWeight={500}>{order.division || '—'}</Typography></Grid>
                  <Grid item xs={6} sm={3}><Typography variant="caption" color="text.secondary">Location</Typography><Typography variant="body2" fontWeight={500}>{order.location?.replace(/_/g, ' ') || '—'}</Typography></Grid>
                  <Grid item xs={6} sm={3}><Typography variant="caption" color="text.secondary">Priority</Typography><Typography variant="body2" fontWeight={500}>{order.priority || '—'}</Typography></Grid>
                  <Grid item xs={6} sm={3}><Typography variant="caption" color="text.secondary">Ownership</Typography><Typography variant="body2" fontWeight={500}>{order.ownership?.replace(/_/g, ' ') || '—'}</Typography></Grid>
                  <Grid item xs={6} sm={3}><Typography variant="caption" color="text.secondary">PO Number</Typography><Typography variant="body2" fontWeight={500}>{order.poNumber || '—'}</Typography></Grid>
                  <Grid item xs={6} sm={3}><Typography variant="caption" color="text.secondary">Customer</Typography><Typography variant="body2" fontWeight={500}>{order.buyer?.name || order.customerName || '—'}</Typography></Grid>
                  <Grid item xs={6} sm={3}><Typography variant="caption" color="text.secondary">Requested Date</Typography><Typography variant="body2" fontWeight={500}>{order.requestedDate || '—'}</Typography></Grid>
                  <Grid item xs={6} sm={3}><Typography variant="caption" color="text.secondary">Created</Typography><Typography variant="body2" fontWeight={500}>{order.createdAt ? new Date(order.createdAt).toLocaleString() : '—'}</Typography></Grid>
                  <Grid item xs={12}>
                    <Typography variant="caption" color="text.secondary">Notes</Typography>
                    {editing ? (
                      <TextField inputProps={{ 'aria-label': 'Notes' }} fullWidth multiline rows={3} value={notes} onChange={e => setNotes(e.target.value)} sx={{ mt: 0.5 }} />
                    ) : (
                      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{readableNotes(order.notes) || '—'}</Typography>
                    )}
                  </Grid>
                </Grid>
              </Box>
            )}

            {/* Tab: History */}
            {tab === 2 && (
              <Box sx={{ p: 2 }}>
                <Alert severity="info" variant="outlined" sx={{ mb: 2 }}>Order history and status timeline.</Alert>

                {/* CSR Override Audit Trail */}
                {overrides.length > 0 && (
                  <Box sx={{ mt: 2 }}>
                    <Typography variant="subtitle2" fontWeight={700} gutterBottom sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      ⚠️ CSR Overrides ({overrides.length})
                    </Typography>
                    <AuditLogViewer orderId={id} maxHeight={320} />
                  </Box>
                )}
              </Box>
            )}
          </Paper>
        </Grid>

        {/* Right */}
        <Grid item xs={12} md={4}>
          <PricingSummaryPanel
            lines={lines}
            // A saved order shows the money on file. While a draft is being edited the tax is an estimate at
            // the rate the order was saved with; the server works out the real figure on save.
            stored={editing ? undefined : order}
            // Lines show their price before a demand-shaping discount; while editing, the discount is estimated.
            discountPct={editing ? (order.demandShaping?.pct || 0) : 0}
            taxRate={Number(order.subtotal) > 0 ? (Number(order.taxAmount || 0) / Number(order.subtotal)) * 100 : 0}
            priceSource={order.priceSource}
            contractName={order.contractName}
          />

          {/* Closeout exists for sales orders only: a return or a purchase order has none (D-012). */}
          {order.orderType === 'SO' && !['DRAFT', 'SUBMITTED', 'PENDING'].includes(order.status) && <OrderCloseoutPanel orderId={order.id} refreshKey={order.status} />}

          {!editing && <OrderStockPanel orderId={order.id} refreshKey={order.status} onChanged={(msg) => setSnack({ open: true, msg, severity: 'success' })} />}

          <Paper variant="outlined" sx={{ p: 2, mt: 3, borderRadius: 2 }}>
            <Typography variant="subtitle2" fontWeight={600} gutterBottom>Actions</Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              {order.status === 'DRAFT' && (
                <Button fullWidth size="small" variant="contained" startIcon={<SubmitIcon />} onClick={handleSubmit} disabled={saving}>Submit Order</Button>
              )}
              {mayCreateWOs && (
                <Button fullWidth size="small" variant="contained" color="secondary" startIcon={<WOIcon />} onClick={handleCreateWOs} disabled={saving}>Create Work Orders</Button>
              )}
              {jobs.length > 0 && (
                <Box data-testid="order-work-orders">
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                    {jobs.length} work order{jobs.length === 1 ? '' : 's'} on the Order Board
                  </Typography>
                  {jobs.map((j) => (
                    <Box key={j.id} sx={{ mb: 1 }} data-testid="order-job">
                      <Chip size="small" variant="outlined" clickable onClick={() => navigate(`/jobs/${j.id}`)}
                        label={`${j.jobNumber} · ${j.status === 'ORDERED' ? 'New, not planned' : String(j.status || '').replace(/_/g, ' ').toLowerCase()}`} />
                      <StepLights steps={j.planSteps} showDetails="all" sx={{ mt: 0.5 }} />
                    </Box>
                  ))}
                  <Button fullWidth size="small" variant="outlined" onClick={seeOnBoard} data-testid="see-on-board">See on Order Board</Button>
                </Box>
              )}
              {jobs.length === 0 && ['SUBMITTED', 'PENDING'].includes(order.status) && (
                <Alert severity="info" sx={{ py: 0 }} data-testid="no-work-orders">Not on the Order Board yet. Create its work orders to put it under New Orders.</Alert>
              )}
              <Button fullWidth size="small" variant="outlined" startIcon={<PrintIcon />} onClick={() => window.print()} className="no-print">Print</Button>
            </Box>
          </Paper>
        </Grid>
      </Grid>

      {/* ── Dialogs ── */}
      <MaterialPicker open={materialPickerOpen} onClose={() => setMaterialPickerOpen(false)} onSelect={handleMaterialSelected} division={order.division} />
      <ProcessingMenuBuilder open={processingOpen} onClose={() => setProcessingOpen(false)} onSave={handleSaveProcessing} division={order.division} existingProcesses={processingIdx !== null ? (lines[processingIdx]?.processes || []) : []} />

      {/* Work Order result dialog */}
      <Dialog open={woDialogOpen} onClose={() => setWoDialogOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Work Orders Created</DialogTitle>
        <DialogContent>
          {woResult && (
            <Box>
              <Alert severity="success" sx={{ mb: 2 }}>Created {woResult.workOrders?.length || 0} work order(s)</Alert>
              {woResult.workOrders?.map((wo, i) => (
                <Chip key={i} label={wo.jobNumber || `Job ${i + 1}`} sx={{ mr: 1, mb: 1 }} color="primary" variant="outlined" />
              ))}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => { setWoDialogOpen(false); seeOnBoard() }}>See on Order Board</Button>
          <Button variant="contained" onClick={() => { setWoDialogOpen(false); loadOrder() }}>OK</Button>
        </DialogActions>
      </Dialog>

      {/* Snackbar */}
      <Snackbar open={snack.open} autoHideDuration={6000} onClose={() => setSnack(s => ({ ...s, open: false }))} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}>
        <Alert severity={snack.severity} variant="filled" onClose={() => setSnack(s => ({ ...s, open: false }))}>{snack.msg}</Alert>
      </Snackbar>
    </Box>
  )
}
