/**
 * CSRIntakePage — Full order-entry workspace for phone / email / sales-rep intake.
 *
 * Route: /orders/intake
 */
import React, { useState, useCallback, useEffect } from 'react'
import {
  Box, Paper, Typography, Button, Grid, Divider, TextField, Alert, Snackbar,
  FormControl, InputLabel, Select, MenuItem, ToggleButtonGroup, ToggleButton,
  Chip, IconButton, Tooltip, Stepper, Step, StepLabel, CircularProgress,
  Breadcrumbs, Link as MuiLink, Switch, FormControlLabel,
} from '@mui/material'
import {
  Phone as PhoneIcon, Email as EmailIcon, Person as RepIcon,
  Save as SaveIcon, Send as SendIcon, ContentCopy as DuplicateIcon,
  Print as PrintIcon, ArrowBack as BackIcon, Refresh as RefreshIcon,
  ExpandMore as ExpandIcon, Speed as FastIcon,
  Warehouse as HouseIcon, PersonPin as CustMatIcon,
} from '@mui/icons-material'
import { useNavigate } from 'react-router-dom'
import useSellingBranches, { branchCodeFor } from '../../hooks/useSellingBranches'

import OrderSourceChip from '../../components/orders/OrderSourceChip'
import CustomerLookupDialog from '../../components/orders/CustomerLookupDialog'
import MaterialPicker from '../../components/orders/MaterialPicker'
import ProcessingMenuBuilder from '../../components/orders/ProcessingMenuBuilder'
import PricingSummaryPanel from '../../components/orders/PricingSummaryPanel'
import LineItemsEditor from '../../components/orders/LineItemsEditor'
import OwnershipToggle from '../../components/orders/OwnershipToggle'

import { createIntakeOrder, updateIntakeOrder, submitOrder } from '../../services/intakeOrdersApi'
import { estimateTax, getContractPricing } from '../../services/intakePricingApi'
import { compareBranches } from '../../services/branchComparisonApi'
import FulfillmentSuggestionPanel from '../../components/orders/FulfillmentSuggestionPanel'
import useFulfillmentOverride from '../../hooks/useFulfillmentOverride'
import OverrideDialog from '../../components/orders/OverrideDialog'
import OverrideIndicator from '../../components/orders/OverrideIndicator'
import { OVERRIDE_TYPE, getOverridesForOrder } from '../../services/overrideApi'
import RemnantSuggestionPanel from '../../components/orders/RemnantSuggestionPanel'
import TimeEstimatePreview from '../../components/processing/TimeEstimatePreview'
import useCustomerDefaults from '../../hooks/useCustomerDefaults'
import DemandShapingSuggestionPanel from '../../components/orders/DemandShapingSuggestionPanel'
import useDemandShaping from '../../hooks/useDemandShaping'
import UnsavedWorkGuard from '../../components/common/UnsavedWorkGuard'
import { orderProblems, unpricedLines } from './intakeChecks'
import { ask } from '../../utils/ask'
import { SearchableSelect } from '../../components/common/SearchableSelect'

const DIVISIONS = ['METALS', 'PLASTICS', 'SUPPLIES', 'OUTLET']
const PRIORITIES = ['STANDARD', 'RUSH', 'HOT', 'EMERGENCY']
const PRIORITY_COLOR = { STANDARD: 'default', RUSH: 'info', HOT: 'warning', EMERGENCY: 'error' }
const SOURCES = ['PHONE', 'EMAIL', 'REP']

const STEPS = ['Header', 'Customer', 'Lines', 'Review']

// Helper: get tomorrow's date in YYYY-MM-DD format
function getTomorrowDate() {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  return d.toISOString().split('T')[0]
}

/**
 * Where the new work orders went: a line with a standard process is planned from it and waits in Planned Jobs for review, any other goes to planning
 * (New Orders on the Order Board). A standard process that could not be used says why (owner, 2026-12-10).
 */
function workOrderNote(jobs) {
  const reviewed = jobs.filter((w) => w.template?.planned).length
  const failed = jobs.filter((w) => w.template && !w.template.planned)
  const planning = jobs.length - reviewed
  const parts = []
  if (reviewed) parts.push(`${reviewed} ${reviewed === 1 ? 'is' : 'are'} planned from the standard process and in Planned Jobs for review.`)
  if (planning) parts.push(`${planning} work order${planning === 1 ? ' is' : 's are'} in New Orders on the Order Board.`)
  if (failed.length) parts.push(`The standard process could not be used for ${failed.map((w) => w.jobNumber).join(', ')}: ${failed[0].template.goesToPlanning}`)
  return parts.join(' ')
}

export default function CSRIntakePage() {
  const navigate = useNavigate()

  // ── header state ──
  const [source, setSource] = useState('PHONE')
  const [division, setDivision] = useState('METALS')
  // The branch is one the person may sell from, listed by the server, starting at their home branch (S-008).
  const { branches, homeCode } = useSellingBranches()
  const [location, setLocation] = useState('')
  useEffect(() => { if (!location && homeCode) setLocation(homeCode) }, [homeCode, location])
  // A branch suggested by a preference or a suggestion is used only when it is one of the person's branches.
  const chooseBranch = useCallback((value) => { const code = branchCodeFor(branches, value); if (code) setLocation(code) }, [branches])
  const [priority, setPriority] = useState('STANDARD')
  const [ownership, setOwnership] = useState('HOUSE')
  const [poNumber, setPoNumber] = useState('')
  const [notes, setNotes] = useState('')
  const [requestedDate, setRequestedDate] = useState(getTomorrowDate())
  const [fastMode, setFastMode] = useState(false)

  // ── customer state ──
  const [customer, setCustomer] = useState(null)
  const [customerDialogOpen, setCustomerDialogOpen] = useState(false)

  // ── lines state ──
  const [lines, setLines] = useState([])
  const [materialPickerOpen, setMaterialPickerOpen] = useState(false)
  const [materialPickerIdx, setMaterialPickerIdx] = useState(null)
  const [processingOpen, setProcessingOpen] = useState(false)
  const [processingIdx, setProcessingIdx] = useState(null)

  // ── pricing ──
  const [taxRate, setTaxRate] = useState(0) // percent, from the server's tax rule for this customer and branch
  const [priceSource, setPriceSource] = useState('RETAIL')
  const [contractName, setContractName] = useState(null)
  const [priceMultiplier, setPriceMultiplier] = useState(1) // the customer's price level, applied to list prices

  // ── workflow ──
  const [activeStep, setActiveStep] = useState(0)
  const [saving, setSaving] = useState(false)
  const [orderId, setOrderId] = useState(null)
  const [snack, setSnack] = useState({ open: false, msg: '', severity: 'success' })

  // ── fulfillment suggestions ──
  const [fulfillmentSuggestions, setFulfillmentSuggestions] = useState([])
  const [fulfillmentLoading, setFulfillmentLoading] = useState(false)
  const [fulfillmentError, setFulfillmentError] = useState(null)
  const { logOverride } = useFulfillmentOverride('CSR_INTAKE')

  // ── customer preference memory ──
  const { loadDefaults: loadCustomerDefaults, badges: prefBadges, hasPreferences: hasCustPrefs, applied: prefsApplied, applyDefaults, prefs: custPrefs } = useCustomerDefaults()

  // ── demand shaping suggestions ──
  const demandCtx = { branchKey: location, priority, division, requestedDate, lines, source: 'CSR', customerId: customer?.id || customer?.code }
  const { suggestions: shapingSuggestions, loading: shapingLoading, handleAccept: handleShapingAccept, handleDismiss: handleShapingDismiss, taken: shapingTaken, takenIds: shapingTakenIds, removeTaken: removeShapingTip, discountPct: shapingPct } = useDemandShaping(demandCtx, {
    onApply: ({ field, value }) => {
      if (field === 'requestedDate') setRequestedDate(value)
      if (field === 'location') chooseBranch(value)
      if (field === 'priority') setPriority(value)
      // The customer's open order opens beside this one, so the two can go out on one delivery.
      if (field === 'openOrder' && value) window.open(`/orders/${value}`, '_blank', 'noopener')
    },
  })
  // What the server said about the tips on the last save (discount given, tips let go).
  const shapingNote = (res) => {
    const r = res?.demandShapingResult
    if (!r) return ''
    const parts = []
    if (r.pct > 0) parts.push(`${r.pct}% scheduling discount taken off the prices.`)
    if (r.dropped?.length || r.refused?.length) parts.push('A tip that no longer fits the order was not applied.')
    return parts.length ? ` ${parts.join(' ')}` : ''
  }

  // ── CSR override state ──
  const [overrides, setOverrides] = useState([])
  const [overrideDialog, setOverrideDialog] = useState({ open: false, type: null, warning: '', originalValue: '', overrideValue: '' })
  const [pendingSubmit, setPendingSubmit] = useState(false)

  React.useEffect(() => {
    setFulfillmentLoading(true)
    const requiredOps = [...new Set(lines.flatMap(l => (l.processes || []).map(p => p.code || p.name)).filter(Boolean))]
    compareBranches({
      division: division || 'METALS',
      requiredProcessing: requiredOps.length > 0 ? requiredOps : undefined,
    })
      .then(res => { setFulfillmentSuggestions(res.suggestions || []); setFulfillmentError(null) })
      .catch(() => { setFulfillmentSuggestions([]); setFulfillmentError('The locations could not be compared just now. The order can still be placed at the location chosen.') })
      .finally(() => setFulfillmentLoading(false))
  }, [division, location, lines])

  const handleFulfillmentBranchSelect = React.useCallback((locId, locName) => {
    const best = fulfillmentSuggestions.find(s => s.recommended)
    logOverride({
      recommendedLocationId: best?.locationId,
      recommendedLocationName: best?.locationName,
      selectedLocationId: locId,
      selectedLocationName: locName,
      recommendedScore: best?.score,
      selectedScore: fulfillmentSuggestions.find(s => s.locationId === locId)?.score,
      meta: { division, orderId },
    })
    chooseBranch(locId)
  }, [fulfillmentSuggestions, logOverride, division, orderId, chooseBranch])

  // Tax rate for this customer and branch, as the order will be saved.
  useEffect(() => {
    let live = true
    estimateTax({ subtotal: 0, customerId: customer?.id, location, source })
      .then(t => { if (live) setTaxRate(+((Number(t.taxRate) || 0) * 100).toFixed(4)) })
      .catch(() => { if (live) setTaxRate(0) })
    return () => { live = false }
  }, [customer?.id, location, source])

  // ── handlers ──
  const handleCustomerSelect = useCallback(async (cust) => {
    setCustomer(cust)
    setCustomerDialogOpen(false)
    // auto-detect contract pricing
    try {
      const res = await getContractPricing(cust.id)
      if (res.data?.contracts?.length) {
        const c = res.data.contracts[0]
        setPriceSource('CONTRACT')
        setContractName(c.name)
        setPriceMultiplier(Number(c.multiplier) > 0 ? Number(c.multiplier) : 1)
      } else {
        setPriceSource('RETAIL')
        setContractName(null)
        setPriceMultiplier(1)
      }
    } catch {
      setPriceSource('RETAIL'); setContractName(null); setPriceMultiplier(1)
    }
    // load & apply customer preference defaults (soft suggestions)
    try {
      const defs = await loadCustomerDefaults(cust.id)
      if (defs && Object.keys(defs).length > 0) {
        // Auto-apply as soft defaults — CSR can always override
        if (defs.location)  chooseBranch(defs.location)
        if (defs.division)  setDivision(defs.division)
        if (defs.priority)  setPriority(defs.priority)
        if (defs.ownership) setOwnership(defs.ownership)
        if (defs.notes)     setNotes(prev => prev || defs.notes)
      }
    } catch { /* preferences are optional — never block intake */ }
  }, [loadCustomerDefaults, chooseBranch])

  const handleOpenMaterialPicker = useCallback((idx) => {
    setMaterialPickerIdx(idx)
    setMaterialPickerOpen(true)
  }, [])

  const handleMaterialSelected = useCallback((product) => {
    // List price at the customer's price level. Remnants keep their own price.
    const atLevel = (list) => +((Number(list) || 0) * (product.isRemnant ? 1 : priceMultiplier)).toFixed(4)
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
            unitPrice: atLevel(product.unitPrice),
            uom: product.uom || 'LB',
            weight: product.weight || 0,
            dimensions: product.dimensions || '',
            isRemnant: false,
            remnantDiscount: 0,
            extPrice: +(qty * atLevel(product.unitPrice)).toFixed(2),
            // Extra metadata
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
            unitPrice: atLevel(product.basePrice || product.price),
            uom: product.uom || 'EA',
            weight: product.weight || 0,
            isRemnant: !!product.isRemnant,
            remnantDiscount: product.remnantDiscount || 0,
            extPrice: +((next[materialPickerIdx].qty || 1) * atLevel(product.basePrice || product.price)).toFixed(2),
          }
        }
      }
      return next
    })
    setMaterialPickerOpen(false)
  }, [materialPickerIdx, priceMultiplier])

  const handleOpenProcessing = useCallback((idx) => {
    setProcessingIdx(idx)
    setProcessingOpen(true)
  }, [])

  const handleSaveProcessing = useCallback((steps, templateId = null) => {
    if (processingIdx === null) return
    setLines(prev => {
      const next = [...prev]
      // The standard process picked is kept on the line: its job skips planning (owner, 2026-12-10).
      if (next[processingIdx]) next[processingIdx] = { ...next[processingIdx], processes: steps, processTemplateId: steps.length ? templateId : null }
      return next
    })
  }, [processingIdx])

  const handleSaveDraft = useCallback(async () => {
    setSaving(true)
    try {
      const payload = {
        source, division, location, priority, ownership, poNumber, notes, requestedDate,
        customerId: customer?.id, customerName: customer?.name, lines, status: 'DRAFT',
        demandShapingTips: shapingTakenIds,
      }
      if (orderId) {
        const res = await updateIntakeOrder(orderId, payload)
        setSnack({ open: true, msg: `Draft updated.${shapingNote(res)}`, severity: 'success' })
      } else {
        const res = await createIntakeOrder(payload)
        setOrderId(res.data?.id)
        setSnack({ open: true, msg: `Draft saved — ${res.data?.orderNumber}.${shapingNote(res)}`, severity: 'success' })
      }
    } catch (err) {
      // Say why: the server's own reason (no customer and no line yet, a quantity of zero, and so on).
      setSnack({ open: true, msg: `The draft was not saved. ${err?.message || 'Try again.'}`, severity: 'error' })
    }
    setSaving(false)
  }, [source, division, location, priority, ownership, poNumber, notes, requestedDate, customer, lines, orderId, shapingTakenIds])

  // ── Override triggers: detect cutoff, capacity, pricing issues ──
  // NOTE: Cutoff and capacity checks are informational only — they no longer
  //       block submission.  CSR can still manually trigger an override from
  //       the pricing panel if needed.
  const checkForWarnings = useCallback(() => {
    // Informational warnings only — never block submit
    return false
  }, [location, priority, lines])

  /** Trigger a pricing override dialog (called from pricing panel or manual) */
  const triggerPricingOverride = useCallback((originalPrice, newPrice) => {
    const pctDiff = originalPrice > 0 ? (((newPrice - originalPrice) / originalPrice) * 100).toFixed(1) : 0
    setOverrideDialog({
      open: true,
      type: OVERRIDE_TYPE.PRICING_OVERRIDE,
      warning: `Pricing has been changed from the contract/list price. This requires an override with justification.`,
      originalValue: `List / contract price: $${originalPrice.toFixed(2)}`,
      overrideValue: `Adjusted price: $${newPrice.toFixed(2)} (${pctDiff}%)`,
    })
  }, [])

  const handleOverrideClose = useCallback(() => {
    setOverrideDialog({ open: false, type: null, warning: '', originalValue: '', overrideValue: '' })
    if (pendingSubmit) {
      setPendingSubmit(false)
      setSnack({ open: true, msg: 'Submit cancelled — override required', severity: 'warning' })
    }
  }, [pendingSubmit])

  const doSubmit = useCallback(async () => {
    // Nothing is sent while a line has no material or no quantity: say which line.
    const problems = orderProblems({ customer, lines })
    if (problems.length) {
      setSnack({ open: true, msg: problems[0], severity: 'warning' })
      return
    }
    const free = unpricedLines(lines)
    if (free.length && !(await ask(`Line ${free.join(', ')} has no price. Submit the order anyway?`))) return
    setSaving(true)
    try {
      // What is on the screen now is saved first, also when a draft was saved earlier:
      // lines added after "Save Draft" used to be left out of the submitted order.
      const payload = {
        source, division, location, priority, ownership, poNumber, notes, requestedDate,
        customerId: customer?.id, customerName: customer?.name, lines, status: 'DRAFT',
        demandShapingTips: shapingTakenIds,
      }
      let id = orderId
      let savedRes
      if (id) savedRes = await updateIntakeOrder(id, payload)
      else {
        savedRes = await createIntakeOrder(payload)
        id = savedRes.data?.id
        setOrderId(id)
      }
      const sent = await submitOrder(id, { createWorkOrders: true })
      // Over the credit limit: the order is saved on hold for a manager (rule 32). Say so, then show the order.
      const made = sent?.workOrders?.length || 0
      const slow = Boolean(sent?.warning || sent?.workOrdersError)
      setSnack(sent?.warning ? { open: true, msg: sent.warning, severity: 'warning' }
        : sent?.workOrdersError ? { open: true, msg: `Order submitted, but its work orders were not made: ${sent.workOrdersError} Use "Create Work Orders" on the order.`, severity: 'warning' }
        : { open: true, msg: `Order ${sent?.data?.orderNumber || ''} submitted. ${workOrderNote(sent?.workOrders || [])}${shapingNote(savedRes)}`, severity: (sent?.workOrders || []).some((w) => w.template && !w.template.planned) ? 'warning' : 'success' })
      setTimeout(() => navigate(`/orders/${id}`), slow ? 3500 : 1500)
    } catch (e) {
      setSnack({ open: true, msg: e?.message || 'Submit failed', severity: 'error' })
    }
    setSaving(false)
  }, [source, division, location, priority, ownership, poNumber, notes, requestedDate, customer, lines, orderId, navigate, shapingTakenIds])

  // Declared after doSubmit so it always submits what is on the screen now, not an earlier copy.
  const handleOverrideConfirm = useCallback((newOverride) => {
    setOverrides(prev => [newOverride, ...prev])
    setOverrideDialog({ open: false, type: null, warning: '', originalValue: '', overrideValue: '' })
    setSnack({ open: true, msg: `Override recorded — ${newOverride.reasonLabel}`, severity: 'info' })
    // If this was blocking a submit, continue the submit
    if (pendingSubmit) {
      setPendingSubmit(false)
      doSubmit()
    }
  }, [pendingSubmit, doSubmit])

  const handleSubmit = useCallback(async () => {
    // Check for warnings that need overrides before submitting
    const hasWarning = checkForWarnings()
    if (hasWarning) return // override dialog will call doSubmit on confirm
    doSubmit()
  }, [checkForWarnings, doSubmit])

  // ──────────────────── RENDER ──────────────────
  return (
    <Box sx={{ p: 3, maxWidth: 1400, mx: 'auto' }}>
      <UnsavedWorkGuard when={!orderId && (Boolean(customer) || lines.length > 0 || Boolean(poNumber) || Boolean(notes))} what="an order" />
      {/* Breadcrumb */}
      <Breadcrumbs sx={{ mb: 2 }}>
        <MuiLink underline="hover" color="inherit" href="/" onClick={e => { e.preventDefault(); navigate('/') }}>Home</MuiLink>
        <MuiLink underline="hover" color="inherit" href="/orders" onClick={e => { e.preventDefault(); navigate('/orders') }}>Orders</MuiLink>
        <Typography color="text.primary">New Order</Typography>
      </Breadcrumbs>

      {/* Title bar */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 3, flexWrap: 'wrap' }}>
        <Typography component="h1" variant="h5" fontWeight={700}>CSR Order Intake</Typography>
        <OrderSourceChip source={source} />
        {orderId && <Chip label="Draft saved" size="small" variant="outlined" />}
        {overrides.length > 0 && <OverrideIndicator overrides={overrides} compact />}
        <Box sx={{ flex: 1 }} />
        <FormControlLabel
          control={<Switch checked={fastMode} onChange={e => setFastMode(e.target.checked)} size="small" />}
          label={<Typography variant="caption" fontWeight={500}>Fast Mode</Typography>}
        />
        <Button size="small" startIcon={<SaveIcon />} onClick={handleSaveDraft} disabled={saving}>Save Draft</Button>
        <Button size="small" variant="contained" startIcon={<SendIcon />} onClick={handleSubmit} disabled={saving || !customer || lines.length === 0}>
          Submit Order
        </Button>
      </Box>

      {/* Stepper (non-fast mode) */}
      {!fastMode && (
        <Stepper activeStep={activeStep} alternativeLabel sx={{ mb: 3 }}>
          {STEPS.map(label => <Step key={label}><StepLabel>{label}</StepLabel></Step>)}
        </Stepper>
      )}

      <Grid container spacing={3}>
        {/* ─── LEFT COLUMN ─── */}
        <Grid item xs={12} md={8}>
          {/* Header panel */}
          <Paper sx={{ p: 2.5, mb: 3, borderRadius: 2 }}>
            <Typography variant="subtitle1" fontWeight={600} gutterBottom>Order Header</Typography>
            <Grid container spacing={2}>
              <Grid item xs={6} sm={3}>
                <FormControl fullWidth size="small">
                  <InputLabel>Source</InputLabel>
                  <Select value={source} label="Source" onChange={e => setSource(e.target.value)}>
                    {SOURCES.map(s => <MenuItem key={s} value={s}>{s}</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={6} sm={3}>
                <FormControl fullWidth size="small">
                  <InputLabel>Division</InputLabel>
                  <Select value={division} label="Division" onChange={e => setDivision(e.target.value)}>
                    {DIVISIONS.map(d => <MenuItem key={d} value={d}>{d}</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={6} sm={3}>
                <FormControl fullWidth size="small">
                  <InputLabel>Location</InputLabel>
                  <SearchableSelect value={location} label="Location" onChange={e => setLocation(e.target.value)}>
                    {branches.map(b => <MenuItem key={b.id} value={b.code}>{b.name || b.code}{b.state ? ` (${b.state})` : ''}</MenuItem>)}
                  </SearchableSelect>
                </FormControl>
              </Grid>
              <Grid item xs={6} sm={3}>
                <FormControl fullWidth size="small">
                  <InputLabel>Priority</InputLabel>
                  <Select value={priority} label="Priority" onChange={e => setPriority(e.target.value)}>
                    {PRIORITIES.map(p => <MenuItem key={p} value={p}>{p}</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={6} sm={4}>
                <OwnershipToggle value={ownership} onChange={setOwnership} />
              </Grid>
              <Grid item xs={6} sm={4}>
                <TextField size="small" fullWidth label="PO Number" value={poNumber} onChange={e => setPoNumber(e.target.value)} />
              </Grid>
              <Grid item xs={12} sm={4}>
                <TextField size="small" fullWidth label="Requested Date" type="date" InputLabelProps={{ shrink: true }} value={requestedDate} onChange={e => setRequestedDate(e.target.value)} />
              </Grid>
            </Grid>
          </Paper>

          {/* Customer panel */}
          <Paper sx={{ p: 2.5, mb: 3, borderRadius: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
              <Typography variant="subtitle1" fontWeight={600}>Customer</Typography>
              <Button size="small" variant="outlined" onClick={() => setCustomerDialogOpen(true)}>
                {customer ? 'Change' : 'Look Up'}
              </Button>
            </Box>
            {customer ? (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
                <Typography variant="body1" fontWeight={600}>{customer.name}</Typography>
                <Chip label={customer.accountType || 'ACCOUNT'} size="small" variant="outlined" />
                {customer.phone && <Chip icon={<PhoneIcon />} label={customer.phone} size="small" variant="outlined" />}
                {customer.email && <Chip icon={<EmailIcon />} label={customer.email} size="small" variant="outlined" />}
                {priceSource === 'CONTRACT' && <Chip label={contractName} size="small" color="primary" />}
              </Box>
            ) : (
              <Alert severity="info" variant="outlined">No customer selected — click Look Up to search or create walk-in.</Alert>
            )}
          </Paper>

          {/* Line items */}
          <Paper sx={{ p: 2.5, mb: 3, borderRadius: 2 }}>
            <Typography variant="subtitle1" fontWeight={600} gutterBottom>Line Items</Typography>
            <LineItemsEditor
              lines={lines}
              onChange={setLines}
              onOpenMaterialPicker={handleOpenMaterialPicker}
              onOpenProcessingMenu={handleOpenProcessing}
            />
            {/* Processing time estimate based on recipe standards */}
            {lines.some(l => l.processes?.length > 0) && (
              <Box sx={{ mt: 2 }}>
                {lines.filter(l => l.processes?.length > 0).map((line, i) => (
                  <Box key={i} sx={{ mb: 1 }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600}>
                      Line {i + 1}: {line.description || line.productId || 'Item'}
                    </Typography>
                    <TimeEstimatePreview
                      steps={line.processes}
                      materialGrade={line.grade || line.productGrade}
                      thickness={line.thickness}
                      division={division}
                      qty={line.qty || 1}
                      uom={line.uom}
                      form={line.form}
                      lengthIn={line.lengthIn}
                      widthIn={line.widthIn}
                      compact={false}
                      showBreakdown
                      showRisk
                    />
                  </Box>
                ))}
              </Box>
            )}
          </Paper>

          {/* Notes */}
          <Paper sx={{ p: 2.5, borderRadius: 2 }}>
            <Typography variant="subtitle1" fontWeight={600} gutterBottom>Internal Notes</Typography>
            <TextField inputProps={{ 'aria-label': "Add notes for production, shipping, etc" }} multiline rows={3} fullWidth placeholder="Add notes for production, shipping, etc." value={notes} onChange={e => setNotes(e.target.value)} />
          </Paper>
        </Grid>

        {/* ─── RIGHT COLUMN ─── */}
        <Grid item xs={12} md={4}>
          <PricingSummaryPanel lines={lines} taxRate={taxRate} priceSource={priceSource} contractName={contractName} discountPct={shapingPct} />

          {/* Branch fulfillment suggestions */}
          <Box sx={{ mt: 3 }}>
            <FulfillmentSuggestionPanel
              suggestions={fulfillmentSuggestions}
              loading={fulfillmentLoading}
              error={fulfillmentError}
              currentLocationId={branches.find((b) => b.code === location)?.id || null}
              onSelectBranch={handleFulfillmentBranchSelect}
            />
          </Box>

          {/* Remnant suggestions — push remnants first */}
          <Box sx={{ mt: 3 }}>
            <RemnantSuggestionPanel
              lines={lines}
              location={location}
              onSelectRemnant={(remnant, lineIdx) => {
                setLines(prev => {
                  const next = [...prev]
                  if (next[lineIdx]) {
                    next[lineIdx] = {
                      ...next[lineIdx],
                      productId: remnant.id,
                      description: remnant.name,
                      unitPrice: remnant.pricePerLb,
                      weight: remnant.estimatedWeight,
                      isRemnant: true,
                      remnantDiscount: 25,
                      extPrice: +(remnant.estimatedWeight * remnant.pricePerLb).toFixed(2),
                    }
                  }
                  return next
                })
                setSnack({ open: true, msg: `Remnant ${remnant.sku} applied to line`, severity: 'success' })
              }}
            />
          </Box>

          {/* Demand shaping — gentle incentive suggestions */}
          <Box sx={{ mt: 3 }}>
            <DemandShapingSuggestionPanel
              suggestions={shapingSuggestions}
              loading={shapingLoading}
              onAccept={handleShapingAccept}
              onDismiss={handleShapingDismiss}
              taken={shapingTaken}
              onRemoveTaken={removeShapingTip}
            />
          </Box>

          <Paper variant="outlined" sx={{ p: 2, mt: 3, borderRadius: 2 }}>
            <Typography variant="subtitle2" fontWeight={600} gutterBottom>Quick Actions</Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <Button size="small" startIcon={<SaveIcon />} onClick={handleSaveDraft} disabled={saving} fullWidth variant="outlined">Save Draft</Button>
              <Button size="small" startIcon={<SendIcon />} onClick={handleSubmit} disabled={saving || !customer || lines.length === 0} fullWidth variant="contained">Submit</Button>
              <Button size="small" startIcon={<PrintIcon />} fullWidth variant="outlined" onClick={() => window.print()} disabled={lines.length === 0} className="no-print">Print this entry</Button>
            </Box>
          </Paper>
        </Grid>
      </Grid>

      {/* ── Dialogs ── */}
      <OverrideDialog
        open={overrideDialog.open}
        onClose={handleOverrideClose}
        overrideType={overrideDialog.type}
        orderId={orderId || 'NEW-ORDER'}
        orderNumber={orderId ? `SO-${orderId}` : 'New Order'}
        warningMessage={overrideDialog.warning}
        originalValue={overrideDialog.originalValue}
        overrideValue={overrideDialog.overrideValue}
        location={location}
        division={division}
        customerName={customer?.name}
        onConfirm={handleOverrideConfirm}
      />
      <CustomerLookupDialog
        open={customerDialogOpen}
        onClose={() => setCustomerDialogOpen(false)}
        onSelect={handleCustomerSelect}
      />
      <MaterialPicker
        open={materialPickerOpen}
        onClose={() => setMaterialPickerOpen(false)}
        onSelect={handleMaterialSelected}
        division={division}
      />
      <ProcessingMenuBuilder
        open={processingOpen}
        onClose={() => setProcessingOpen(false)}
        onSave={handleSaveProcessing}
        division={division}
        existingProcesses={processingIdx !== null ? (lines[processingIdx]?.processes || []) : []}
        existingTemplateId={processingIdx !== null ? (lines[processingIdx]?.processTemplateId || null) : null}
      />

      {/* Snackbar */}
      <Snackbar open={snack.open} autoHideDuration={snack.severity === 'success' && snack.msg.length < 40 ? 3000 : 8000} onClose={() => setSnack(s => ({ ...s, open: false }))} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}>
        <Alert severity={snack.severity} variant="filled" onClose={() => setSnack(s => ({ ...s, open: false }))}>{snack.msg}</Alert>
      </Snackbar>
    </Box>
  )
}
