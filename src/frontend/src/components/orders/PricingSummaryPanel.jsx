/**
 * PricingSummaryPanel — displays pricing breakdown for an order.
 */
import React from 'react'
import {
  Box, Typography, Divider, Chip, Paper, Skeleton, Tooltip,
} from '@mui/material'
import {
  Receipt as ReceiptIcon, LocalOffer as OfferIcon, Percent as PctIcon,
} from '@mui/icons-material'

const SOURCE_LABEL = {
  CONTRACT: 'Contract', RETAIL: 'List Price', REMNANT: 'Remnant Discount',
  VOLUME: 'Volume Discount', MANUAL: 'Manual Override',
}
const SOURCE_COLOR = {
  CONTRACT: 'primary', RETAIL: 'default', REMNANT: 'warning', VOLUME: 'info', MANUAL: 'secondary',
}

function Row({ label, value, bold, color, tooltip }) {
  const content = (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.5 }}>
      <Typography variant={bold ? 'subtitle2' : 'body2'} color={color || 'text.secondary'}>{label}</Typography>
      <Typography variant={bold ? 'subtitle2' : 'body2'} color={color || 'text.primary'} fontWeight={bold ? 700 : 400}>{value}</Typography>
    </Box>
  )
  return tooltip ? <Tooltip title={tooltip}>{content}</Tooltip> : content
}

const fmt = (n) => `$${(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// `stored` is the money saved on an order (subtotal, tax, freight and total). When it is given the
// panel shows those figures as they are on file and works nothing out for itself.
// `discountPct` (entry screen only): the demand-shaping discount the tips taken will give, as an estimate; the
// server works out the real figure on save. A stored order shows its own (stored.demandShaping).
export default function PricingSummaryPanel({ lines = [], taxRate = 0, taxAmount, priceSource, contractName, loading, stored, discountPct = 0 }) {
  if (loading) return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
      {[...Array(6)].map((_, i) => <Skeleton key={i} height={24} sx={{ my: 0.5 }} />)}
    </Paper>
  )

  const materialTotal = lines.filter(l => l.lineType === 'MATERIAL').reduce((s, l) => s + (l.extPrice || 0), 0)
  const processingTotal = lines.filter(l => l.lineType === 'PROCESSING').reduce((s, l) => s + (l.extPrice || 0), 0)
  const suppliesTotal = lines.filter(l => l.lineType === 'SUPPLIES').reduce((s, l) => s + (l.extPrice || 0), 0)
  const feeTotal = lines.filter(l => l.lineType === 'FEE').reduce((s, l) => s + (l.extPrice || 0), 0)
  const listTotal = materialTotal + processingTotal + suppliesTotal + feeTotal
  const discount = discountPct > 0 ? Math.round(listTotal * discountPct) / 100 : 0
  const subtotal = listTotal - discount
  const computedTax = taxAmount ?? subtotal * (taxRate / 100)
  const storedDiscount = Number(stored?.demandShaping?.discountAmount || 0)
  const grandTotal = subtotal + computedTax

  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <ReceiptIcon fontSize="small" color="primary" />
        <Typography variant="subtitle1" fontWeight={600}>Pricing Summary</Typography>
        {priceSource && (
          <Chip icon={<OfferIcon />} label={SOURCE_LABEL[priceSource] || priceSource} size="small" color={SOURCE_COLOR[priceSource] || 'default'} variant="outlined" />
        )}
      </Box>
      {contractName && (
        <Typography variant="caption" color="text.secondary" sx={{ mb: 1, display: 'block' }}>Contract: {contractName}</Typography>
      )}
      <Row label="Material" value={fmt(materialTotal)} tooltip={`${lines.filter(l => l.lineType === 'MATERIAL').length} line(s)`} />
      <Row label="Processing" value={fmt(processingTotal)} />
      <Row label="Supplies" value={fmt(suppliesTotal)} />
      {feeTotal > 0 && <Row label="Fees" value={fmt(feeTotal)} />}
      <Divider sx={{ my: 1 }} />
      {stored ? (
        <>
          {storedDiscount > 0 && (
            <Row label={`Scheduling discount (${stored.demandShaping.pct}%)`} value={`−${fmt(storedDiscount)}`} color="success.dark"
              tooltip="Taken off the line prices for a later ship date or an off-peak slot. The invoice carries it." />
          )}
          <Row label="Subtotal" value={fmt(Number(stored.subtotal || 0))} bold />
          <Row label="Tax" value={fmt(Number(stored.taxAmount || 0))} />
          <Row label="Freight" value={fmt(Number(stored.freightAmount || 0))} />
          <Divider sx={{ my: 1 }} />
          <Row label="Order total" value={fmt(Number(stored.totalAmount || 0))} bold color="primary.main" />
        </>
      ) : (
        <>
          {discount > 0 && (
            <Row label={`Scheduling discount (${discountPct}%)`} value={`−${fmt(discount)}`} color="success.dark"
              tooltip="Estimate. The discount is checked and worked out again when the order is saved." />
          )}
          <Row label="Subtotal" value={fmt(subtotal)} bold />
          <Row label={`Tax (${Number(taxRate.toFixed ? taxRate.toFixed(2) : taxRate)}%)`} value={fmt(computedTax)} />
          <Divider sx={{ my: 1 }} />
          <Row label="Grand Total" value={fmt(grandTotal)} bold color="primary.main" />
        </>
      )}
    </Paper>
  )
}
