/**
 * Receiving: stock coming into the building.
 *
 * Receive one item with the form, or many with an upload file. Each receipt
 * makes a real stock item with its balance and a movement record
 * (POST /api/inventory/receipts). The list below is what was really received.
 *
 * Open purchase order lines are listed above the receipts (Phase 6, I-007): receiving one fills
 * that line. Material that does not match its line (grade, size, more than ordered, a mill
 * certificate the line needs and the heat does not have) is received on hold, with the reasons.
 * Shelf goods (form Supply) are received by the piece against their product (C-011).
 */
import React, { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box, Paper, Typography, Grid, Chip, Button, TextField, Dialog, DialogTitle, DialogContent, DialogActions,
  Alert, Snackbar, MenuItem, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Stack, Avatar,
  LinearProgress, Link as MuiLink, InputAdornment,
} from '@mui/material'
import { MoveToInbox as ReceivingIcon, Refresh as RefreshIcon, Add as AddIcon, Upload as UploadIcon, Search as SearchIcon } from '@mui/icons-material'
import { InventoryUpload } from '../components/inventory'
import { bulkUploadInventory } from '../api/inventory'
import { StatusChip } from '../components/common'
import { unitSize } from './Units/UnitListPage'
import { SearchableTextField } from '../components/common/SearchableSelect'
import { receiveFormFor, FORM_HINTS } from '../constants/stockForms'

// A list answer is the rows themselves, or { data } when a page of them was asked for.
const listOf = (b) => (Array.isArray(b) ? b : b?.data || [])

const FORMS = [['COIL', 'Coil'], ['SHEET', 'Sheet'], ['PLATE', 'Plate'], ['BAR', 'Bar'], ['TUBE', 'Tube'], ['BEAM', 'Beam'], ['REBAR', 'Rebar'], ['WIRE', 'Wire'], ['ROD', 'Rod'], ['SUPPLY', 'Supply']]
// No form is chosen for the person (owner, 2026-12-08: material was being recorded as coil when it was not).
// The form comes from the ordered product when there is one; otherwise the receiver picks it.
const BLANK = { coilNumber: '', form: '', heatNumber: '', gradeCode: '', thicknessIn: '', widthIn: '', lengthIn: '', weightLb: '', pieces: '', locationId: '', binLocation: '', ownership: 'HOUSE_OWNED', customerName: '', productSku: '', poReference: '', poLineId: '', notes: '' }
const OPEN_PO = ['PENDING', 'CONFIRMED', 'PARTIAL']
const when = (d) => (d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString()

async function getJson(url) {
  const res = await fetch(url)
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(body?.error || 'The request failed')
  return body
}

function ReceiveDialog({ open, onClose, onReceived, poLine }) {
  const [form, setForm] = useState(BLANK)
  const [locations, setLocations] = useState([])
  const [grades, setGrades] = useState([])
  const [heat, setHeat] = useState(null) // null: not looked up, false: not on file, object: found
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm(poLine ? {
      ...BLANK, poLineId: poLine.id, poReference: poLine.orderNumber, gradeCode: poLine.grade?.code || '', locationId: poLine.locationId || '',
      thicknessIn: poLine.thicknessIn ?? '', widthIn: poLine.widthIn ?? '', lengthIn: poLine.lengthIn ?? '', form: receiveFormFor(poLine),
    } : BLANK); setHeat(null); setError('')
    Promise.all([getJson('/api/inventory/locations'), getJson('/api/grades?isActive=true')])
      .then(([l, g]) => {
        setLocations(l || []); setGrades(g || [])
        const ordered = poLine?.gradeId && (g || []).find((x) => x.id === poLine.gradeId)
        if (ordered) setForm((f) => ({ ...f, gradeCode: f.gradeCode || ordered.code }))
      })
      .catch(() => setError('The locations and grades could not be loaded. Close this box and try again.'))
  }, [open, poLine])

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  // The heat fixes the grade: look it up when the number is typed.
  const lookUpHeat = async () => {
    const number = form.heatNumber.trim()
    if (!number) { setHeat(null); return }
    try {
      const found = (await getJson(`/api/heats?search=${encodeURIComponent(number)}&limit=20`)).find((h) => h.heatNumber.toLowerCase() === number.toLowerCase())
      setHeat(found || false)
      if (found) setForm((f) => ({ ...f, heatNumber: found.heatNumber, gradeCode: found.grade?.code || f.gradeCode }))
    } catch { setHeat(null) }
  }
  const byPiece = form.form === 'SUPPLY'
  const ready = form.coilNumber.trim() && form.form && form.locationId && (form.ownership === 'HOUSE_OWNED' || form.customerName.trim())
    && (byPiece ? Number.isInteger(Number(form.pieces)) && Number(form.pieces) > 0 && form.productSku.trim() : form.heatNumber.trim() && form.gradeCode && Number(form.weightLb) > 0)

  const save = async () => {
    setBusy(true); setError('')
    try {
      const { poLineId, pieces, ...rest } = form
      const sent = { ...rest, ...(poLineId && { poLineId }), ...(pieces !== '' && { pieces: Number(pieces) }), ...(byPiece && rest.weightLb === '' && { weightLb: undefined }) }
      const res = await fetch('/api/inventory/receipts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sent) })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'The item could not be received')
      onReceived(body)
    } catch (e) { setError(e.message) }
    setBusy(false)
  }

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{poLine ? `Receive against ${poLine.orderNumber} line ${poLine.lineNumber}` : 'Receive a stock item'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {poLine && <Alert severity="info" sx={{ mb: 2 }}>Ordered: {[poLine.grade?.code, poLine.description, [poLine.thicknessIn, poLine.widthIn, poLine.lengthIn].filter(Boolean).map(Number).join(' x ')].filter(Boolean).join(', ')}. {Number(poLine.qtyReceived).toLocaleString()} of {Number(poLine.qtyOrdered).toLocaleString()} {poLine.unit} received so far. Anything that does not match the line is received on hold.</Alert>}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} sm={4}><TextField label="Item number (tag)" value={form.coilNumber} onChange={set('coilNumber')} fullWidth required autoFocus inputProps={{ maxLength: 60 }} /></Grid>
          <Grid item xs={12} sm={4}>
            <TextField select label="Form" value={form.form} onChange={set('form')} fullWidth required helperText={form.form ? FORM_HINTS[form.form] : 'Coil only for material wound on a coil'}>
              {FORMS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
            </TextField>
          </Grid>
          {byPiece
            ? <Grid item xs={12} sm={4}><TextField label="Pieces" type="number" value={form.pieces} onChange={set('pieces')} fullWidth required inputProps={{ min: 1, step: 1 }} helperText="Shelf goods are counted by the piece" /></Grid>
            : <Grid item xs={12} sm={4}><TextField label="Weight (lb)" type="number" value={form.weightLb} onChange={set('weightLb')} fullWidth required inputProps={{ min: 0, step: 'any' }} /></Grid>}
          <Grid item xs={12} sm={6}>
            <TextField label={byPiece ? 'Supplier lot (optional)' : 'Heat or lot number'} value={form.heatNumber} onChange={(e) => { setHeat(null); set('heatNumber')(e) }} onBlur={byPiece ? undefined : lookUpHeat} fullWidth required={!byPiece}
              error={!byPiece && heat === false}
              helperText={byPiece ? 'Kept with the item' : heat === false ? 'This heat is not on file. Add it under Heats first, so the item can be traced to its mill certificate.' : heat ? `On file: ${heat.mill?.name || 'mill not recorded'}, grade ${heat.grade?.code}${heat.mtrDocumentId ? '' : '. No mill certificate on file.'}` : 'As printed on the mill certificate'} />
          </Grid>
          <Grid item xs={12} sm={6}>
            <SearchableTextField label="Grade" value={form.gradeCode} onChange={set('gradeCode')} fullWidth required={!byPiece} disabled={Boolean(heat) || byPiece} helperText={heat ? 'Set by the heat' : byPiece ? 'Shelf goods have no grade' : ''}>
              {grades.map((g) => <MenuItem key={g.id} value={g.code}>{g.code}: {g.name}</MenuItem>)}
            </SearchableTextField>
          </Grid>
          <Grid item xs={4}><TextField label="Thickness (in)" type="number" value={form.thicknessIn} onChange={set('thicknessIn')} fullWidth inputProps={{ min: 0, step: 'any' }} /></Grid>
          <Grid item xs={4}><TextField label="Width (in)" type="number" value={form.widthIn} onChange={set('widthIn')} fullWidth inputProps={{ min: 0, step: 'any' }} /></Grid>
          <Grid item xs={4}><TextField label="Length (in)" type="number" value={form.lengthIn} onChange={set('lengthIn')} fullWidth inputProps={{ min: 0, step: 'any' }} /></Grid>
          <Grid item xs={12} sm={6}>
            <SearchableTextField label="Location" value={form.locationId} onChange={set('locationId')} fullWidth required>
              {locations.map((l) => <MenuItem key={l.id} value={l.id}>{l.code}{l.name && l.name !== l.code ? `: ${l.name}` : ''}</MenuItem>)}
            </SearchableTextField>
          </Grid>
          <Grid item xs={12} sm={6}><TextField label="Bay or bin" value={form.binLocation} onChange={set('binLocation')} fullWidth inputProps={{ maxLength: 60 }} /></Grid>
          <Grid item xs={12} sm={6}>
            <TextField select label="Who owns it" value={form.ownership} onChange={set('ownership')} fullWidth>
              <MenuItem value="HOUSE_OWNED">Our stock</MenuItem>
              <MenuItem value="CUSTOMER_OWNED">Customer-owned (toll)</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}>
            {form.ownership === 'CUSTOMER_OWNED' && <TextField label="Customer name or code" value={form.customerName} onChange={set('customerName')} fullWidth required helperText="Exactly as it is on the customer record" />}
          </Grid>
          <Grid item xs={12} sm={6}><TextField label={byPiece ? 'Product SKU' : 'Product SKU (optional)'} required={byPiece} value={form.productSku} onChange={set('productSku')} fullWidth helperText={byPiece ? 'The catalog item the counter sells' : 'Links the item to the catalog and its list price'} inputProps={{ maxLength: 60 }} /></Grid>
          <Grid item xs={12} sm={6}><TextField label="Purchase order reference (optional)" value={form.poReference} onChange={set('poReference')} fullWidth disabled={Boolean(form.poLineId)} helperText={form.poLineId ? 'Filled from the purchase order line' : 'Or receive from the open purchase order list'} inputProps={{ maxLength: 60 }} /></Grid>
          <Grid item xs={12}><TextField label="Notes (optional)" value={form.notes} onChange={set('notes')} fullWidth multiline minRows={2} inputProps={{ maxLength: 500 }} /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !ready || (!byPiece && heat === false)}>{busy ? 'Receiving…' : 'Receive item'}</Button>
      </DialogActions>
    </Dialog>
  )
}

export default function ReceivingPage() {
  const navigate = useNavigate()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [receiving, setReceiving] = useState(false)
  const [poLines, setPoLines] = useState([])
  const [poLine, setPoLine] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [snack, setSnack] = useState({ open: false, msg: '', severity: 'success' })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [receipts, pos] = await Promise.all([getJson('/api/inventory/receipts?limit=200&days=30'), getJson('/api/purchase-orders?limit=100').catch(() => ({ data: [] }))])
      setRows(receipts.data || [])
      setPoLines(listOf(pos).filter((po) => OPEN_PO.includes(po.status)).flatMap((po) => (po.lines || [])
        .filter((l) => !['COMPLETE', 'CANCELLED'].includes(l.lineStatus))
        .map((l) => ({ ...l, orderNumber: po.orderNumber, supplier: po.seller?.name, locationId: po.locationId }))))
      setError('')
    } catch (e) {
      setError(e.message === 'The request failed' ? 'The receipts could not be loaded' : e.message)
    }
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  // The upload box shows what was received and why any row was not; this screen only refreshes.
  const handleBulkUpload = async (data) => {
    const result = await bulkUploadInventory(data)
    if (result?.imported) load()
    return result
  }

  const today = rows.filter((r) => sameDay(r.receivedAt, Date.now()))
  const needle = search.trim().toLowerCase()
  const shown = needle ? rows.filter((r) => [r.item?.coilNumber, r.item?.heatNumber, r.item?.grade, r.notes, r.location?.code].some((v) => String(v || '').toLowerCase().includes(needle))) : rows

  return (
    <Box sx={{ minHeight: '100vh', background: 'linear-gradient(180deg, #f0f4f8 0%, #e8edf3 100%)', mx: -3, mt: -3 }}>
      <Box sx={{ px: 3, py: 3, background: 'linear-gradient(135deg, #1e3a5f 0%, #2d5a87 50%, #3d7ab5 100%)', color: 'white', boxShadow: '0 4px 20px rgba(30, 58, 95, 0.3)' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            <Avatar sx={{ width: 56, height: 56, background: 'rgba(255,255,255,0.15)' }}><ReceivingIcon sx={{ fontSize: 30 }} /></Avatar>
            <Box>
              <Typography component="h1" variant="h4" fontWeight={700} sx={{ letterSpacing: '-0.02em' }}>Receiving</Typography>
              <Typography variant="body2" sx={{ opacity: 0.85 }}>Bring stock into the building and see what has arrived</Typography>
            </Box>
          </Box>
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" startIcon={<UploadIcon />} onClick={() => setUploading(true)} sx={{ color: 'white', borderColor: 'rgba(255,255,255,0.4)', '&:hover': { borderColor: 'white', bgcolor: 'rgba(255,255,255,0.1)' } }}>Upload file</Button>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setPoLine(null); setReceiving(true) }} sx={{ bgcolor: 'rgba(255,255,255,0.2)', '&:hover': { bgcolor: 'rgba(255,255,255,0.3)' } }}>Receive item</Button>
          </Stack>
        </Box>
      </Box>

      <Box sx={{ p: 3 }}>
        {error && <Alert severity="error" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={load}>Try again</Button>}>{error}</Alert>}
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={6} md={3}><Paper sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">Received today</Typography><Typography variant="h4" fontWeight={700}>{today.length}</Typography></Paper></Grid>
          <Grid item xs={6} md={3}><Paper sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">Weight today</Typography><Typography variant="h4" fontWeight={700}>{today.filter((r) => String(r.unit || 'LB').toUpperCase() === 'LB').reduce((n, r) => n + (r.qty || 0), 0).toLocaleString()} lb</Typography></Paper></Grid>
          <Grid item xs={6} md={3}><Paper sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">Received in the last 30 days</Typography><Typography variant="h4" fontWeight={700}>{rows.length}{rows.length === 200 ? '+' : ''}</Typography></Paper></Grid>
          <Grid item xs={6} md={3}><Paper sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">Waiting for inspection</Typography><Typography variant="h4" fontWeight={700}>{rows.filter((r) => r.item?.qcStatus === 'PENDING').length}</Typography></Paper></Grid>
        </Grid>
        <Paper sx={{ mb: 2 }}>
          <Box sx={{ p: 2 }}><Typography variant="h6">Expected: open purchase order lines</Typography></Box>
          <TableContainer>
            <Table size="small" aria-label="Open purchase order lines">
              <TableHead><TableRow><TableCell>Purchase order</TableCell><TableCell>Supplier</TableCell><TableCell>Material</TableCell><TableCell align="right">Ordered</TableCell><TableCell align="right">Received</TableCell><TableCell /></TableRow></TableHead>
              <TableBody>
                {poLines.map((l) => (
                  <TableRow key={l.id} hover>
                    <TableCell>{l.orderNumber} line {l.lineNumber}</TableCell>
                    <TableCell>{l.supplier}</TableCell>
                    <TableCell>{[l.description, [l.thicknessIn, l.widthIn, l.lengthIn].filter(Boolean).map(Number).join(' x ')].filter(Boolean).join(', ')}{Array.isArray(l.certRequirements) && l.certRequirements.length ? ` (needs ${l.certRequirements.join(', ')})` : ''}</TableCell>
                    <TableCell align="right">{Number(l.qtyOrdered).toLocaleString()} {l.unit}</TableCell>
                    <TableCell align="right">{Number(l.qtyReceived).toLocaleString()} {l.unit}</TableCell>
                    <TableCell align="right"><Button size="small" variant="outlined" onClick={() => { setPoLine(l); setReceiving(true) }}>Receive</Button></TableCell>
                  </TableRow>
                ))}
                {!loading && poLines.length === 0 && <TableRow><TableCell colSpan={6} align="center" sx={{ py: 3 }}>No open purchase orders for your location. Receive a delivery with Receive item, and put its reference in the reference box.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>

        <Paper>
          <Box sx={{ p: 2, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
            <Typography variant="h6" sx={{ flex: 1 }}>Received in the last 30 days</Typography>
            <TextField size="small" placeholder="Item, heat, grade or reference" value={search} onChange={(e) => setSearch(e.target.value)} inputProps={{ 'aria-label': 'Search receipts' }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon color="action" /></InputAdornment> }} sx={{ minWidth: 280 }} />
            <Button size="small" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
          </Box>
          {loading && <LinearProgress />}
          <TableContainer>
            <Table size="small" aria-label="Recent receipts">
              <TableHead>
                <TableRow>
                  <TableCell>Received</TableCell><TableCell>Item</TableCell><TableCell>Form</TableCell><TableCell>Heat</TableCell><TableCell>Grade</TableCell><TableCell>Size</TableCell>
                  <TableCell align="right">Weight</TableCell><TableCell>Location</TableCell><TableCell>Owner</TableCell><TableCell>Inspection</TableCell><TableCell>Received by</TableCell><TableCell>Reference and notes</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((r) => (
                  <TableRow key={r.id} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{when(r.receivedAt)}</TableCell>
                    <TableCell>{r.item ? <MuiLink component="button" underline="hover" onClick={() => navigate(`/units/${r.item.id}`)}>{r.item.coilNumber}</MuiLink> : ''}</TableCell>
                    <TableCell>{r.item?.form}</TableCell>
                    <TableCell>{r.item?.heatNumber}</TableCell>
                    <TableCell>{r.item?.grade}</TableCell>
                    <TableCell>{r.item ? unitSize(r.item) : ''}</TableCell>
                    <TableCell align="right">{Number(r.qty).toLocaleString()} {String(r.unit || 'LB').toLowerCase()}</TableCell>
                    <TableCell>{r.location?.code}</TableCell>
                    <TableCell>{r.item?.owner}</TableCell>
                    <TableCell>{r.item?.qcStatus ? <StatusChip status={r.item.qcStatus} /> : ''}</TableCell>
                    <TableCell>{r.receivedBy}{r.byUpload && <Chip label="Upload" size="small" variant="outlined" sx={{ ml: 1 }} />}</TableCell>
                    <TableCell>{r.notes}</TableCell>
                  </TableRow>
                ))}
                {!loading && !error && shown.length === 0 && (
                  <TableRow><TableCell colSpan={12} align="center" sx={{ py: 5 }}>{needle ? 'No receipts match your search.' : 'Nothing has been received in the last 30 days.'}</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      </Box>

      <ReceiveDialog open={receiving} poLine={poLine} onClose={() => setReceiving(false)}
        onReceived={(done) => { setReceiving(false); setSnack({ open: true, msg: done.warning ? `${done.item.coilNumber} received. ${done.warning}` : `${done.item.coilNumber} received`, severity: done.warning ? 'warning' : 'success' }); setPoLine(null); load() }} />
      <InventoryUpload open={uploading} onClose={() => setUploading(false)} onUpload={handleBulkUpload} />
      <Snackbar open={snack.open} autoHideDuration={snack.severity === 'warning' ? 9000 : 4000} onClose={() => setSnack((s) => ({ ...s, open: false }))} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert severity={snack.severity} variant="filled" onClose={() => setSnack((s) => ({ ...s, open: false }))}>{snack.msg}</Alert>
      </Snackbar>
    </Box>
  )
}
