/**
 * Spare parts: the maintenance storeroom. Stock on hand against each part's minimum (reorder point)
 * and maximum, the reorder list, and every movement: issue to a work order, receive, and count.
 */
import { useEffect, useState } from 'react'
import {
  Alert, Autocomplete, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, MenuItem, Paper, Stack, Tab, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material'
import { Add, Edit, History, MoveToInbox, Outbox, Rule } from '@mui/icons-material'
import { maintenance } from '../../api/peopleAssets'
import { dateTime, EmptyRow, ErrorLine, errorText, Loading, PageHeader, Status, usd, useLoad, useNotice, words } from '../../components/peopleAssets/kit'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const OPEN = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'WAITING_PARTS', 'IN_PROGRESS']
const PART_BLANK = { partNumber: '', name: '', category: '', manufacturer: '', unitOfMeasure: 'EACH', reorderPoint: '', maxQuantity: '', unitCost: '', storageLocation: 'Maintenance storeroom', binNumber: '', quantityOnHand: '' }

function PartDialog({ open, part, categories, onClose, onSaved }) {
  const [form, setForm] = useState(PART_BLANK)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setError(null); setForm(part ? { ...PART_BLANK, ...Object.fromEntries(Object.entries(part).map(([k, v]) => [k, v ?? ''])) } : PART_BLANK) } }, [open, part])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const n = (v) => (v === '' || v == null ? null : Number(v))
  const save = async () => {
    setBusy(true); setError(null)
    const body = { partNumber: form.partNumber, name: form.name, category: form.category, manufacturer: form.manufacturer, unitOfMeasure: form.unitOfMeasure || 'EACH', reorderPoint: n(form.reorderPoint), maxQuantity: n(form.maxQuantity), reorderQuantity: n(form.maxQuantity) != null && n(form.reorderPoint) != null ? Math.max(1, n(form.maxQuantity) - n(form.reorderPoint)) : null, unitCost: n(form.unitCost), storageLocation: form.storageLocation, binNumber: form.binNumber }
    try {
      if (part) await maintenance.updatePart(part.id, body)
      else await maintenance.createPart({ ...body, quantityOnHand: n(form.quantityOnHand) ?? 0 })
      onSaved(part ? 'Part saved' : 'Part added')
    } catch (e) { setError(errorText(e, 'The part did not save')) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{part ? `Edit ${part.partNumber}` : 'New part'}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={2}>
          <Grid item xs={5}><TextField fullWidth label="Part number" value={form.partNumber} onChange={set('partNumber')} required /></Grid>
          <Grid item xs={7}><TextField fullWidth label="Name" value={form.name} onChange={set('name')} required /></Grid>
          <Grid item xs={6}><Autocomplete freeSolo options={categories} value={form.category} onInputChange={(_, v) => setForm((f) => ({ ...f, category: v }))} renderInput={(p) => <TextField {...p} label="Category" />} /></Grid>
          <Grid item xs={6}><TextField fullWidth label="Manufacturer" value={form.manufacturer} onChange={set('manufacturer')} /></Grid>
          <Grid item xs={4}><TextField fullWidth type="number" label="Minimum (reorder at)" value={form.reorderPoint} onChange={set('reorderPoint')} /></Grid>
          <Grid item xs={4}><TextField fullWidth type="number" label="Maximum" value={form.maxQuantity} onChange={set('maxQuantity')} /></Grid>
          <Grid item xs={4}><TextField fullWidth label="Unit" value={form.unitOfMeasure} onChange={set('unitOfMeasure')} /></Grid>
          <Grid item xs={4}><TextField fullWidth type="number" label="Unit cost" value={form.unitCost} onChange={set('unitCost')} /></Grid>
          <Grid item xs={5}><TextField fullWidth label="Storeroom" value={form.storageLocation} onChange={set('storageLocation')} /></Grid>
          <Grid item xs={3}><TextField fullWidth label="Bin" value={form.binNumber} onChange={set('binNumber')} /></Grid>
          {!part && <Grid item xs={4}><TextField fullWidth type="number" label="On hand now" value={form.quantityOnHand} onChange={set('quantityOnHand')} /></Grid>}
        </Grid>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={busy || !String(form.partNumber).trim() || !String(form.name).trim()}>Save</Button></DialogActions>
    </Dialog>
  )
}

function MoveDialog({ move, onClose, onSaved }) {
  const [orders, setOrders] = useState([])
  const [form, setForm] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const kind = move?.kind
  const part = move?.part
  useEffect(() => {
    if (!move) return
    setError(null)
    setForm(kind === 'receive' ? { quantity: part.suggestedOrder || '', unitCost: part.unitCost ?? '', reference: '', notes: '' } : kind === 'count' ? { countedQuantity: part.quantityOnHand, reason: 'Cycle count' } : { order: null, quantity: 1, notes: '' })
    if (kind === 'issue') maintenance.openOrders().then((o) => setOrders(o.filter((x) => OPEN.includes(x.status)))).catch((e) => setError(errorText(e, 'Could not load work orders')))
  }, [move, kind, part])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError(null)
    try {
      if (kind === 'issue') await maintenance.issuePart(part.id, { maintenanceOrderId: form.order?.id, quantity: Number(form.quantity), notes: form.notes })
      if (kind === 'receive') await maintenance.receivePart(part.id, { quantity: Number(form.quantity), unitCost: form.unitCost === '' ? null : Number(form.unitCost), reference: form.reference, notes: form.notes })
      if (kind === 'count') await maintenance.adjustPart(part.id, { countedQuantity: Number(form.countedQuantity), reason: form.reason })
      onSaved(kind === 'issue' ? `Issued ${form.quantity} to ${form.order.woNumber}` : kind === 'receive' ? `Received ${form.quantity}` : 'Count saved')
    } catch (e) { setError(errorText(e, 'That did not save')) } finally { setBusy(false) }
  }
  const title = { issue: 'Issue to a work order', receive: 'Receive', count: 'Count' }[kind]
  return (
    <Dialog open={Boolean(move)} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" sx={{ mb: 2 }}>{part?.partNumber} · {part?.name}<br />On hand: {part?.quantityOnHand} {String(part?.unitOfMeasure || '').toLowerCase()}</Typography>
        <Stack spacing={2}>
          {kind === 'issue' && <>
            <Autocomplete options={orders} value={form.order || null} onChange={(_, v) => setForm((f) => ({ ...f, order: v }))} getOptionLabel={(o) => `${o.woNumber} · ${o.asset?.name || ''} · ${o.title}`} isOptionEqualToValue={(a, b) => a.id === b.id} renderInput={(p) => <TextField {...p} label="Open work order" />} />
            <TextField type="number" label="Quantity" value={form.quantity ?? ''} onChange={set('quantity')} />
            <TextField label="Notes" value={form.notes || ''} onChange={set('notes')} />
          </>}
          {kind === 'receive' && <>
            <TextField type="number" label="Quantity received" value={form.quantity ?? ''} onChange={set('quantity')} />
            <TextField type="number" label="Unit cost" value={form.unitCost ?? ''} onChange={set('unitCost')} />
            <TextField label="Purchase order or packing slip" value={form.reference || ''} onChange={set('reference')} />
            <TextField label="Notes" value={form.notes || ''} onChange={set('notes')} />
          </>}
          {kind === 'count' && <>
            <TextField type="number" label="Counted on the shelf" value={form.countedQuantity ?? ''} onChange={set('countedQuantity')} />
            <TextField label="Reason" value={form.reason || ''} onChange={set('reason')} />
          </>}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={busy || (kind === 'issue' && (!form.order || !(Number(form.quantity) > 0))) || (kind === 'receive' && !(Number(form.quantity) > 0)) || (kind === 'count' && (form.countedQuantity === '' || !String(form.reason || '').trim()))}>Save</Button></DialogActions>
    </Dialog>
  )
}

function HistoryDialog({ part, onClose }) {
  const { data, error, loading } = useLoad(() => (part ? maintenance.partTransactions(part.id) : Promise.resolve([])), [part?.id])
  return (
    <Dialog open={Boolean(part)} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{part?.partNumber}: movements</DialogTitle>
      <DialogContent dividers>
        <Loading on={loading} /><ErrorLine error={error} />
        <Table size="small">
          <TableHead><TableRow><TableCell>When</TableCell><TableCell>Movement</TableCell><TableCell align="right">Quantity</TableCell><TableCell>Reference</TableCell><TableCell>By</TableCell><TableCell>Notes</TableCell></TableRow></TableHead>
          <TableBody>
            {data && data.length === 0 && <EmptyRow cols={6}>No movements yet.</EmptyRow>}
            {(data || []).map((t) => (
              <TableRow key={t.id}>
                <TableCell>{dateTime(t.performedAt)}</TableCell><TableCell>{words(t.transactionType)}</TableCell>
                <TableCell align="right">{t.transactionType === 'ISSUE' ? `-${t.quantity}` : t.quantity > 0 && t.transactionType === 'ADJUST' ? `+${t.quantity}` : t.quantity}</TableCell>
                <TableCell>{t.woNumber || t.referenceId || '—'}</TableCell><TableCell>{t.performedByName}</TableCell><TableCell>{t.notes || ''}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  )
}

export default function PartsInventory() {
  const [tab, setTab] = useState('parts')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [stock, setStock] = useState('')
  const parts = useLoad(() => maintenance.parts({ search: search || undefined, category: category || undefined, stock: stock || undefined }), [search, category, stock])
  const reorder = useLoad(() => maintenance.reorder())
  const { notice, say } = useNotice()
  const [editing, setEditing] = useState(undefined)
  const [move, setMove] = useState(null)
  const [history, setHistory] = useState(null)
  const list = parts.data?.parts || []
  const saved = (m) => { setEditing(undefined); setMove(null); say(m); parts.reload(); reorder.reload() }
  const total = list.reduce((t, p) => t + p.stockValue, 0)
  const orderTotal = (reorder.data || []).reduce((t, p) => t + p.orderValue, 0)

  const row = (p, reorderView) => (
    <TableRow key={p.id} hover>
      <TableCell><Typography fontWeight={600} variant="body2">{p.partNumber}</Typography><Typography variant="caption" color="text.secondary">{p.name}</Typography></TableCell>
      <TableCell>{p.category}<Typography variant="caption" display="block" color="text.secondary">{p.manufacturer}</Typography></TableCell>
      <TableCell>{p.binNumber || '—'}</TableCell>
      <TableCell align="right"><Status value={p.stockState} label={`${p.quantityOnHand}`} /></TableCell>
      <TableCell align="right">{p.reorderPoint ?? '—'}</TableCell>
      <TableCell align="right">{p.maxQuantity ?? '—'}</TableCell>
      <TableCell align="right">{p.quantityOnOrder || 0}</TableCell>
      <TableCell align="right">{p.unitCost != null ? usd(p.unitCost) : '—'}</TableCell>
      <TableCell align="right">{reorderView ? <strong>{p.suggestedOrder}</strong> : usd(p.stockValue)}</TableCell>
      {reorderView && <TableCell align="right">{usd(p.orderValue)}</TableCell>}
      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
        <Tooltip title="Issue to a work order"><span><IconButton aria-label={`Issue ${p.partNumber}`} disabled={p.quantityOnHand <= 0} onClick={() => setMove({ kind: 'issue', part: p })}><Outbox /></IconButton></span></Tooltip>
        <Tooltip title="Receive"><IconButton aria-label={`Receive ${p.partNumber}`} onClick={() => setMove({ kind: 'receive', part: p })}><MoveToInbox /></IconButton></Tooltip>
        <Tooltip title="Count"><IconButton aria-label={`Count ${p.partNumber}`} onClick={() => setMove({ kind: 'count', part: p })}><Rule /></IconButton></Tooltip>
        <Tooltip title="Movements"><IconButton aria-label={`Movements ${p.partNumber}`} onClick={() => setHistory(p)}><History /></IconButton></Tooltip>
        {!reorderView && <Tooltip title="Edit"><IconButton aria-label={`Edit ${p.partNumber}`} onClick={() => setEditing(p)}><Edit /></IconButton></Tooltip>}
      </TableCell>
    </TableRow>
  )

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader title="Spare Parts" subtitle="Maintenance storeroom stock, minimums and maximums, and the reorder list"
        actions={<Button variant="contained" startIcon={<Add />} onClick={() => setEditing(null)}>New part</Button>} />
      <Paper variant="outlined">
        <Tabs value={tab} onChange={(_, v) => setTab(v)}>
          <Tab value="parts" label={`Parts (${list.length})`} />
          <Tab value="reorder" label={`Reorder list (${reorder.data?.length ?? 0})`} />
        </Tabs>
        {tab === 'parts' && (
          <>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ p: 2 }} alignItems={{ md: 'center' }}>
              <TextField size="small" label="Search part number, name or maker" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} />
              <SearchableTextField size="small" label="Category" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 220 }}>
                <MenuItem value="">All categories</MenuItem>{(parts.data?.categories || []).map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
              </SearchableTextField>
              <TextField select size="small" label="Stock" value={stock} onChange={(e) => setStock(e.target.value)} sx={{ minWidth: 180 }}>
                <MenuItem value="">All</MenuItem><MenuItem value="low">At or under minimum</MenuItem><MenuItem value="out">Out of stock</MenuItem>
              </TextField>
              <Typography variant="body2" color="text.secondary">Value on the shelf: {usd(total)}</Typography>
            </Stack>
            <Box sx={{ px: 2 }}><Loading on={parts.loading} /><ErrorLine error={parts.error} /></Box>
            <TableContainer>
              <Table size="small">
                <TableHead><TableRow><TableCell>Part</TableCell><TableCell>Category</TableCell><TableCell>Bin</TableCell><TableCell align="right">On hand</TableCell><TableCell align="right">Min</TableCell><TableCell align="right">Max</TableCell><TableCell align="right">On order</TableCell><TableCell align="right">Unit cost</TableCell><TableCell align="right">Value</TableCell><TableCell align="right" /></TableRow></TableHead>
                <TableBody>
                  {parts.data && list.length === 0 && <EmptyRow cols={10}>No parts match.</EmptyRow>}
                  {list.map((p) => row(p, false))}
                </TableBody>
              </Table>
            </TableContainer>
          </>
        )}
        {tab === 'reorder' && (
          <>
            <Box sx={{ p: 2 }}>
              <Loading on={reorder.loading} /><ErrorLine error={reorder.error} />
              <Typography variant="body2" color="text.secondary">Parts at or under their minimum, ordered up to their maximum (less what is already on order). Order value: {usd(orderTotal)}.</Typography>
            </Box>
            <TableContainer>
              <Table size="small">
                <TableHead><TableRow><TableCell>Part</TableCell><TableCell>Category</TableCell><TableCell>Bin</TableCell><TableCell align="right">On hand</TableCell><TableCell align="right">Min</TableCell><TableCell align="right">Max</TableCell><TableCell align="right">On order</TableCell><TableCell align="right">Unit cost</TableCell><TableCell align="right">Order</TableCell><TableCell align="right">Order value</TableCell><TableCell align="right" /></TableRow></TableHead>
                <TableBody>
                  {reorder.data && reorder.data.length === 0 && <EmptyRow cols={11}>Nothing needs ordering.</EmptyRow>}
                  {(reorder.data || []).map((p) => row(p, true))}
                </TableBody>
              </Table>
            </TableContainer>
          </>
        )}
      </Paper>
      <PartDialog open={editing !== undefined} part={editing || null} categories={parts.data?.categories || []} onClose={() => setEditing(undefined)} onSaved={saved} />
      <MoveDialog move={move} onClose={() => setMove(null)} onSaved={saved} />
      <HistoryDialog part={history} onClose={() => setHistory(null)} />
      {notice}
    </Box>
  )
}
