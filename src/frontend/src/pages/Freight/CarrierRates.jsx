/**
 * Carriers and their rate tables: the figures Freight Comparison prices a shipment with. The business keeps them
 * here from its carrier contracts and tariffs; no carrier system is connected.
 */
import { Fragment, useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, Collapse, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton,
  MenuItem, Paper, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material'
import { Add as AddIcon, Delete as DeleteIcon, Edit as EditIcon, KeyboardArrowDown as DownIcon, KeyboardArrowUp as UpIcon } from '@mui/icons-material'
import client from '../../api/client'

export const CARRIER_TYPE = { OWN_FLEET: 'Own fleet', LTL: 'LTL', FLATBED_TL: 'Flatbed truckload', PARTNER: 'Partner carrier' }
const BASIS = { PER_MILE: 'Per mile', PER_CWT: 'Per hundredweight', FLAT: 'Flat charge' }
const errorText = (e, fallback) => e?.response?.data?.error || fallback
const usd = (n) => (n === null || n === undefined || n === '' ? '' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const states = (list) => (list?.length ? list.join(', ') : 'Any')
const toStates = (text) => String(text || '').split(/[\s,]+/).map((s) => s.trim().toUpperCase()).filter(Boolean)
const dateIn = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '')
const orNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v))

const NEW_CARRIER = { code: '', name: '', carrierType: 'LTL', scac: '', contactName: '', phone: '', email: '', maxWeightLb: '', serviceStates: '', milesPerDay: 500, handlingDays: 0, notes: '', isActive: true }

function CarrierDialog({ carrier, onClose, onSaved }) {
  const [form, setForm] = useState(() => (carrier ? { ...NEW_CARRIER, ...Object.fromEntries(Object.entries(carrier).map(([k, v]) => [k, v ?? ''])), serviceStates: (carrier.serviceStates || []).join(', ') } : NEW_CARRIER))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError(null)
    const body = {
      code: form.code, name: form.name, carrierType: form.carrierType, scac: form.scac, contactName: form.contactName, phone: form.phone, email: form.email,
      maxWeightLb: orNull(form.maxWeightLb), serviceStates: toStates(form.serviceStates), milesPerDay: Number(form.milesPerDay), handlingDays: Number(form.handlingDays), notes: form.notes, isActive: form.isActive === true,
    }
    try {
      if (carrier) await client.put(`/shipments/freight/carriers/${carrier.id}`, body)
      else await client.post('/shipments/freight/carriers', body)
      onSaved(carrier ? `${body.name} saved.` : `${body.name} added. Add its rates next.`)
    } catch (e) { setError(errorText(e, 'The carrier did not save.')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth data-testid="carrier-dialog">
      <DialogTitle>{carrier ? `Edit ${carrier.name}` : 'Add a carrier'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }} data-testid="carrier-dialog-error">{error}</Alert>}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} sm={3}><TextField label="Code" value={form.code} onChange={set('code')} fullWidth size="small" required inputProps={{ 'data-testid': 'carrier-code', maxLength: 12 }} helperText="Short, such as GLF" /></Grid>
          <Grid item xs={12} sm={5}><TextField label="Name" value={form.name} onChange={set('name')} fullWidth size="small" required inputProps={{ 'data-testid': 'carrier-name' }} /></Grid>
          <Grid item xs={12} sm={4}>
            <TextField select label="Type" value={form.carrierType} onChange={set('carrierType')} fullWidth size="small" SelectProps={{ SelectDisplayProps: { 'data-testid': 'carrier-type' } }}>
              {Object.entries(CARRIER_TYPE).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={3}><TextField label="SCAC" value={form.scac} onChange={set('scac')} fullWidth size="small" /></Grid>
          <Grid item xs={12} sm={3}><TextField label="Contact" value={form.contactName} onChange={set('contactName')} fullWidth size="small" /></Grid>
          <Grid item xs={12} sm={3}><TextField label="Phone" value={form.phone} onChange={set('phone')} fullWidth size="small" /></Grid>
          <Grid item xs={12} sm={3}><TextField label="Email" value={form.email} onChange={set('email')} fullWidth size="small" /></Grid>
          <Grid item xs={12} sm={3}><TextField label="Most weight a load (lb)" type="number" value={form.maxWeightLb} onChange={set('maxWeightLb')} fullWidth size="small" helperText="Empty for no limit" /></Grid>
          <Grid item xs={12} sm={3}><TextField label="Miles a day" type="number" value={form.milesPerDay} onChange={set('milesPerDay')} fullWidth size="small" helperText="For transit days" inputProps={{ 'data-testid': 'carrier-miles-per-day' }} /></Grid>
          <Grid item xs={12} sm={3}><TextField label="Handling days" type="number" value={form.handlingDays} onChange={set('handlingDays')} fullWidth size="small" helperText="Terminal or dock days added" /></Grid>
          <Grid item xs={12} sm={3}><TextField label="Delivers to states" value={form.serviceStates} onChange={set('serviceStates')} fullWidth size="small" helperText="MI, OH ... empty for any" inputProps={{ 'data-testid': 'carrier-states' }} /></Grid>
          <Grid item xs={12} sm={9}><TextField label="Notes" value={form.notes} onChange={set('notes')} fullWidth size="small" /></Grid>
          <Grid item xs={12} sm={3}><FormControlLabel control={<Switch checked={form.isActive === true} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} />} label="Active" /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy} data-testid="carrier-save">{carrier ? 'Save' : 'Add carrier'}</Button>
      </DialogActions>
    </Dialog>
  )
}

const NEW_RATE = {
  name: '', rateBasis: 'PER_MILE', originStates: '', destStates: '', minMiles: '', maxMiles: '', minWeightLb: '', maxWeightLb: '', ratePerMile: '', ratePerCwt: '', flatCharge: '',
  minimumCharge: 0, fuelSurchargePct: 0, stopFee: 0, liftgateFee: '', tarpFee: '', oversizeFee: '', residentialFee: '', transitDays: '', effectiveFrom: '', effectiveTo: '', isActive: true,
}

function RateDialog({ carrier, rate, onClose, onSaved }) {
  const [form, setForm] = useState(() => (rate
    ? { ...NEW_RATE, ...Object.fromEntries(Object.entries(rate).map(([k, v]) => [k, v ?? ''])), originStates: (rate.originStates || []).join(', '), destStates: (rate.destStates || []).join(', '), effectiveFrom: dateIn(rate.effectiveFrom), effectiveTo: dateIn(rate.effectiveTo) }
    : NEW_RATE))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const field = (k, label, props = {}) => <TextField label={label} type="number" value={form[k]} onChange={set(k)} fullWidth size="small" inputProps={{ 'data-testid': `rate-${k}`, step: 'any', min: 0 }} {...props} />
  const save = async () => {
    setBusy(true); setError(null)
    const body = {
      name: form.name, rateBasis: form.rateBasis, originStates: toStates(form.originStates), destStates: toStates(form.destStates),
      ...Object.fromEntries(['minMiles', 'maxMiles', 'minWeightLb', 'maxWeightLb', 'ratePerMile', 'ratePerCwt', 'flatCharge', 'liftgateFee', 'tarpFee', 'oversizeFee', 'residentialFee', 'transitDays'].map((k) => [k, orNull(form[k])])),
      minimumCharge: Number(form.minimumCharge) || 0, fuelSurchargePct: Number(form.fuelSurchargePct) || 0, stopFee: Number(form.stopFee) || 0,
      effectiveFrom: form.effectiveFrom || null, effectiveTo: form.effectiveTo || null, isActive: form.isActive === true,
    }
    try {
      if (rate) await client.put(`/shipments/freight/rates/${rate.id}`, body)
      else await client.post(`/shipments/freight/carriers/${carrier.id}/rates`, body)
      onSaved(`Rate "${body.name}" saved for ${carrier.name}.`)
    } catch (e) { setError(errorText(e, 'The rate did not save.')) } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth data-testid="rate-dialog">
      <DialogTitle>{rate ? `Edit rate: ${rate.name}` : `Add a rate for ${carrier.name}`}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }} data-testid="rate-dialog-error">{error}</Alert>}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} sm={5}><TextField label="Name" value={form.name} onChange={set('name')} fullWidth size="small" required inputProps={{ 'data-testid': 'rate-name' }} helperText="Such as Michigan, 1,000 to 5,000 lb" /></Grid>
          <Grid item xs={12} sm={3}>
            <TextField select label="Charged" value={form.rateBasis} onChange={set('rateBasis')} fullWidth size="small" SelectProps={{ SelectDisplayProps: { 'data-testid': 'rate-basis' } }}>
              {Object.entries(BASIS).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={4}>
            {form.rateBasis === 'PER_MILE' && field('ratePerMile', 'Rate per mile ($)', { required: true })}
            {form.rateBasis === 'PER_CWT' && field('ratePerCwt', 'Rate per 100 lb ($)', { required: true })}
            {form.rateBasis === 'FLAT' && field('flatCharge', 'Flat charge ($)', { required: true })}
          </Grid>
          <Grid item xs={6} sm={3}>{field('minimumCharge', 'Minimum charge ($)')}</Grid>
          <Grid item xs={6} sm={3}>{field('fuelSurchargePct', 'Fuel surcharge (%)')}</Grid>
          <Grid item xs={6} sm={3}>{field('stopFee', 'Each extra stop ($)')}</Grid>
          <Grid item xs={6} sm={3}>{field('transitDays', 'Transit days', { helperText: 'Empty: from miles a day' })}</Grid>
          <Grid item xs={12}><Typography variant="subtitle2">Where and when it applies (empty means any)</Typography></Grid>
          <Grid item xs={6} sm={3}><TextField label="From states" value={form.originStates} onChange={set('originStates')} fullWidth size="small" inputProps={{ 'data-testid': 'rate-originStates' }} /></Grid>
          <Grid item xs={6} sm={3}><TextField label="To states" value={form.destStates} onChange={set('destStates')} fullWidth size="small" inputProps={{ 'data-testid': 'rate-destStates' }} /></Grid>
          <Grid item xs={6} sm={3}>{field('minMiles', 'From miles')}</Grid>
          <Grid item xs={6} sm={3}>{field('maxMiles', 'To miles')}</Grid>
          <Grid item xs={6} sm={3}>{field('minWeightLb', 'From weight (lb)')}</Grid>
          <Grid item xs={6} sm={3}>{field('maxWeightLb', 'Under weight (lb)')}</Grid>
          <Grid item xs={6} sm={3}><TextField label="In effect from" type="date" value={form.effectiveFrom} onChange={set('effectiveFrom')} fullWidth size="small" InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={6} sm={3}><TextField label="In effect to" type="date" value={form.effectiveTo} onChange={set('effectiveTo')} fullWidth size="small" InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={12}><Typography variant="subtitle2">Accessorial fees (leave one empty when the carrier does not offer it)</Typography></Grid>
          <Grid item xs={6} sm={3}>{field('liftgateFee', 'Liftgate ($)')}</Grid>
          <Grid item xs={6} sm={3}>{field('tarpFee', 'Tarp ($)')}</Grid>
          <Grid item xs={6} sm={3}>{field('oversizeFee', 'Oversize load ($)')}</Grid>
          <Grid item xs={6} sm={3}>{field('residentialFee', 'Residential ($)')}</Grid>
          <Grid item xs={12}><FormControlLabel control={<Switch checked={form.isActive === true} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} />} label="Active" /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy} data-testid="rate-save">{rate ? 'Save' : 'Add rate'}</Button>
      </DialogActions>
    </Dialog>
  )
}

const charge = (r) => (r.rateBasis === 'PER_MILE' ? `${usd(r.ratePerMile)} a mile` : r.rateBasis === 'PER_CWT' ? `${usd(r.ratePerCwt)} per 100 lb` : `${usd(r.flatCharge)} flat`)
const band = (lo, hi, unit) => (lo === null && hi === null ? 'Any' : `${lo === null ? '0' : Number(lo).toLocaleString('en-US')} to ${hi === null ? 'any' : Number(hi).toLocaleString('en-US')} ${unit}`)
const fees = (r) => [['Liftgate', r.liftgateFee], ['Tarp', r.tarpFee], ['Oversize', r.oversizeFee], ['Residential', r.residentialFee]].filter(([, v]) => v !== null).map(([k, v]) => `${k} ${usd(v)}`).join(', ') || 'None offered'

export default function CarrierRates({ onChanged }) {
  const [state, setState] = useState({ carriers: [], loading: true, error: null })
  const [open, setOpen] = useState({})
  const [dialog, setDialog] = useState(null) // { kind: 'carrier' | 'rate', carrier, rate }
  const [confirm, setConfirm] = useState(null) // { kind, carrier, rate }
  const [notice, setNotice] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [show, setShow] = useState('ACTIVE')

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }))
    try {
      const res = await client.get('/shipments/freight/carriers')
      setState({ carriers: Array.isArray(res.data) ? res.data : [], loading: false, error: null })
    } catch (e) { setState({ carriers: [], loading: false, error: errorText(e, 'The carriers could not be loaded.') }) }
  }, [])
  useEffect(() => { load() }, [load])

  const saved = (message) => { setDialog(null); setNotice(message); setActionError(null); load(); onChanged?.() }
  const setActive = async (carrier, isActive) => {
    setActionError(null)
    try {
      await client.put(`/shipments/freight/carriers/${carrier.id}`, { isActive })
      saved(`${carrier.name} is now ${isActive ? 'active' : 'inactive'}.`)
    } catch (e) { setActionError(errorText(e, 'The carrier did not save.')) }
  }
  const remove = async () => {
    const { kind, carrier, rate } = confirm
    setConfirm(null); setActionError(null)
    try {
      if (kind === 'rate') await client.delete(`/shipments/freight/rates/${rate.id}`)
      else await client.delete(`/shipments/freight/carriers/${carrier.id}`)
      saved(kind === 'rate' ? `Rate "${rate.name}" removed.` : `${carrier.name} removed.`)
    } catch (e) { setActionError(errorText(e, 'It could not be removed.')) }
  }

  const { carriers, loading, error } = state
  const shown = carriers.filter((c) => show === 'ALL' || (show === 'ACTIVE' ? c.isActive : !c.isActive))

  return (
    <Box data-testid="carrier-rates">
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 760 }}>
          These are your own contract and tariff figures. Every shipment on the Compare tab is priced from them, so a change here changes the next comparison. A carrier with no rate, or whose rates do not cover a lane, is listed there with the reason.
        </Typography>
        <Stack direction="row" spacing={1}>
          <TextField select size="small" label="Show" value={show} onChange={(e) => setShow(e.target.value)} sx={{ minWidth: 140 }} SelectProps={{ SelectDisplayProps: { 'data-testid': 'carrier-show' } }}>
            <MenuItem value="ACTIVE">Active</MenuItem><MenuItem value="INACTIVE">Inactive</MenuItem><MenuItem value="ALL">All</MenuItem>
          </TextField>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialog({ kind: 'carrier' })} data-testid="carrier-add">Add carrier</Button>
        </Stack>
      </Stack>
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)} data-testid="carrier-notice">{notice}</Alert>}
      {actionError && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setActionError(null)} data-testid="carrier-action-error">{actionError}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {loading && carriers.length === 0 ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress aria-label="Loading carriers" /></Box>
      ) : !error && shown.length === 0 ? (
        <Alert severity="info" data-testid="carrier-none">{carriers.length === 0 ? 'No carrier is on file yet. Add the carriers you ship with and their rates.' : 'No carrier matches this filter.'}</Alert>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" data-testid="carrier-table">
            <TableHead>
              <TableRow>
                <TableCell />
                <TableCell>Carrier</TableCell><TableCell>Type</TableCell><TableCell>Delivers to</TableCell><TableCell align="right">Most weight</TableCell>
                <TableCell align="right">Miles a day</TableCell><TableCell align="right">Rates</TableCell><TableCell align="right">Shipments</TableCell><TableCell>Status</TableCell><TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {shown.map((c) => (
                <Fragment key={c.id}>
                  <TableRow hover data-testid="carrier-row" data-code={c.code}>
                    <TableCell padding="checkbox">
                      <IconButton size="small" aria-label={open[c.id] ? `Hide rates of ${c.name}` : `Show rates of ${c.name}`} onClick={() => setOpen((o) => ({ ...o, [c.id]: !o[c.id] }))} data-testid="carrier-expand">
                        {open[c.id] ? <UpIcon /> : <DownIcon />}
                      </IconButton>
                    </TableCell>
                    <TableCell><Typography variant="body2" fontWeight={700}>{c.name}</Typography><Typography variant="caption" color="text.secondary">{c.code}{c.scac ? ` · SCAC ${c.scac}` : ''}{c.contactName ? ` · ${c.contactName}` : ''}{c.phone ? ` · ${c.phone}` : ''}</Typography></TableCell>
                    <TableCell>{CARRIER_TYPE[c.carrierType] || c.carrierType}</TableCell>
                    <TableCell>{states(c.serviceStates)}</TableCell>
                    <TableCell align="right">{c.maxWeightLb === null ? 'No limit' : `${Number(c.maxWeightLb).toLocaleString('en-US')} lb`}</TableCell>
                    <TableCell align="right">{c.milesPerDay}{c.handlingDays ? ` + ${c.handlingDays} d` : ''}</TableCell>
                    <TableCell align="right">{c.rates.length}</TableCell>
                    <TableCell align="right">{c.shipmentCount}</TableCell>
                    <TableCell><Chip size="small" color={c.isActive ? 'success' : 'default'} label={c.isActive ? 'Active' : 'Inactive'} /></TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      <Button size="small" onClick={() => setActive(c, !c.isActive)} data-testid="carrier-toggle">{c.isActive ? 'Make inactive' : 'Make active'}</Button>
                      <Tooltip title="Edit carrier"><IconButton size="small" aria-label={`Edit ${c.name}`} onClick={() => setDialog({ kind: 'carrier', carrier: c })} data-testid="carrier-edit"><EditIcon fontSize="small" /></IconButton></Tooltip>
                      <Tooltip title="Remove carrier"><IconButton size="small" aria-label={`Remove ${c.name}`} onClick={() => setConfirm({ kind: 'carrier', carrier: c })} data-testid="carrier-delete"><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                    </TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell colSpan={10} sx={{ py: 0, borderBottom: open[c.id] ? undefined : 'none' }}>
                      <Collapse in={Boolean(open[c.id])} unmountOnExit>
                        <Box sx={{ py: 1.5, pl: 5 }} data-testid="rate-list">
                          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                            <Typography variant="subtitle2">Rate table of {c.name}</Typography>
                            <Button size="small" startIcon={<AddIcon />} onClick={() => setDialog({ kind: 'rate', carrier: c })} data-testid="rate-add">Add rate</Button>
                          </Stack>
                          {c.rates.length === 0 ? (
                            <Alert severity="warning" data-testid="rate-none">No rate on file. This carrier cannot be priced until it has one.</Alert>
                          ) : (
                            <Table size="small">
                              <TableHead>
                                <TableRow>
                                  <TableCell>Rate</TableCell><TableCell>Charge</TableCell><TableCell align="right">Minimum</TableCell><TableCell align="right">Fuel</TableCell>
                                  <TableCell>Lane</TableCell><TableCell>Miles</TableCell><TableCell>Weight</TableCell><TableCell>Accessorials</TableCell><TableCell align="right">Transit</TableCell><TableCell align="right" />
                                </TableRow>
                              </TableHead>
                              <TableBody>
                                {c.rates.map((r) => (
                                  <TableRow key={r.id} data-testid="rate-row" sx={{ opacity: r.isActive ? 1 : 0.55 }}>
                                    <TableCell>{r.name}{!r.isActive && <Chip size="small" label="Inactive" sx={{ ml: 1 }} />}</TableCell>
                                    <TableCell>{charge(r)}</TableCell>
                                    <TableCell align="right">{usd(r.minimumCharge)}</TableCell>
                                    <TableCell align="right">{Number(r.fuelSurchargePct)}%</TableCell>
                                    <TableCell>{states(r.originStates)} to {states(r.destStates)}</TableCell>
                                    <TableCell>{band(r.minMiles, r.maxMiles, 'mi')}</TableCell>
                                    <TableCell>{band(r.minWeightLb, r.maxWeightLb, 'lb')}</TableCell>
                                    <TableCell>{fees(r)}{Number(r.stopFee) > 0 ? `, extra stop ${usd(r.stopFee)}` : ''}</TableCell>
                                    <TableCell align="right">{r.transitDays ? `${r.transitDays} d` : 'By miles'}</TableCell>
                                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                                      <IconButton size="small" aria-label={`Edit rate ${r.name}`} onClick={() => setDialog({ kind: 'rate', carrier: c, rate: r })} data-testid="rate-edit"><EditIcon fontSize="small" /></IconButton>
                                      <IconButton size="small" aria-label={`Remove rate ${r.name}`} onClick={() => setConfirm({ kind: 'rate', carrier: c, rate: r })} data-testid="rate-delete"><DeleteIcon fontSize="small" /></IconButton>
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          )}
                        </Box>
                      </Collapse>
                    </TableCell>
                  </TableRow>
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {dialog?.kind === 'carrier' && <CarrierDialog carrier={dialog.carrier} onClose={() => setDialog(null)} onSaved={saved} />}
      {dialog?.kind === 'rate' && <RateDialog carrier={dialog.carrier} rate={dialog.rate} onClose={() => setDialog(null)} onSaved={saved} />}
      {confirm && (
        <Dialog open onClose={() => setConfirm(null)} data-testid="carrier-confirm">
          <DialogTitle>{confirm.kind === 'rate' ? `Remove the rate "${confirm.rate.name}"?` : `Remove ${confirm.carrier.name}?`}</DialogTitle>
          <DialogContent>
            <Typography variant="body2">
              {confirm.kind === 'rate' ? `${confirm.carrier.name} will no longer be priced with it.` : 'Its rate table is removed with it. A carrier that was chosen for a shipment cannot be removed; make it inactive instead.'}
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirm(null)}>Keep</Button>
            <Button color="error" variant="contained" onClick={remove} data-testid="carrier-confirm-remove">Remove</Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  )
}
