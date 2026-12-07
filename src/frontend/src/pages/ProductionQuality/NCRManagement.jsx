/**
 * Nonconformance reports: raise one, propose a disposition, sign it off for the material review
 * board (MRB), close it. Material named on an NCR goes on quality hold and the signed disposition
 * decides when it comes off. Everything is read from and saved to /api/production-quality/ncrs.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, Grid, LinearProgress, MenuItem, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField, Typography,
} from '@mui/material'
import { LookupField, NcrStatusChip, SEVERITY, dateTime, day, errorText, fmt, labelOf, newKey, pq, usd, useOptions, useAddressParams } from './shared'
import { activateOnKey } from '../../utils/activateOnKey'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const COSTS = [['costScrap', 'Scrap'], ['costRework', 'Rework'], ['costSorting', 'Sorting and inspection'], ['costOther', 'Other (freight, credit, markdown)']]
const HOLD_TEXT = {
  ITEM: 'The stock item came off hold.',
  ROW: 'This NCR no longer holds the stock item, but another hold still does.',
  KEPT: 'The stock item stays on hold.',
  NONE: '',
}
const EVENT_TEXT = {
  NCR_RAISED: 'Raised', NCR_CHANGED: 'Changed', NCR_DISPOSITION_PROPOSED: 'Disposition proposed', NCR_MRB_SIGNED: 'Signed off by the MRB',
  NCR_MRB_SENT_BACK: 'Sent back by the MRB', NCR_CLOSED: 'Closed', NCR_CANCELLED: 'Cancelled',
}

function CostFields({ value, onChange, disabled }) {
  return (
    <Grid container spacing={2}>
      {COSTS.map(([field, label]) => (
        <Grid item xs={6} md={3} key={field}>
          <TextField fullWidth size="small" type="number" label={`${label} ($)`} value={value[field] ?? ''} disabled={disabled} inputProps={{ min: 0, step: '0.01' }} onChange={(e) => onChange({ ...value, [field]: e.target.value })} />
        </Grid>
      ))}
    </Grid>
  )
}

export function NewNcrDialog({ options, preset, onClose, onSaved }) {
  const [form, setForm] = useState({ source: preset?.source || 'IN_PROCESS', severity: preset?.severity || 'MINOR', defectCode: preset?.defectCode || '', title: preset?.title || '', description: preset?.description || '', qtyAffected: '', unit: 'EA', workCenterId: preset?.workCenterId || '', placeHold: true, carReference: '' })
  const [job, setJob] = useState(preset?.job || null)
  const [coil, setCoil] = useState(preset?.coil || null)
  const [order, setOrder] = useState(null)
  const [customer, setCustomer] = useState(null)
  const [costs, setCosts] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const key = useRef(newKey())
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const ready = form.defectCode && form.title.trim() && (form.source !== 'CUSTOMER' || customer || order || job)

  const save = async () => {
    setBusy(true); setError(null)
    try {
      const saved = await pq.post('/ncrs', {
        ...form, ...costs, jobId: job?.id, coilId: coil?.id, orderId: order?.id, customerId: customer?.id || order?.customerId || undefined,
        workCenterId: form.workCenterId || undefined, inspectionRecordId: preset?.inspectionRecordId, spcViolationId: preset?.spcViolationId,
      }, key.current)
      onSaved(saved)
    } catch (e) { setError(errorText(e, 'The NCR did not save')) } finally { setBusy(false) }
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>Raise an NCR</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {preset?.recordNumber && <Alert severity="info" sx={{ mb: 2 }}>Raised from failed inspection {preset.recordNumber}.</Alert>}
        {preset?.spcViolationId && <Alert severity="info" sx={{ mb: 2 }}>Raised from the SPC alert on {preset.chartName}. The NCR answers every open flag on that chart.</Alert>}
        <Grid container spacing={2}>
          <Grid item xs={12} sm={4}>
            <TextField select fullWidth size="small" label="Found at" value={form.source} onChange={(e) => set({ source: e.target.value })}>
              {options.sources.map((s) => <MenuItem key={s.value} value={s.value}>{s.label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={4}>
            <SearchableTextField fullWidth size="small" label="Defect" required value={form.defectCode} onChange={(e) => set({ defectCode: e.target.value })}>
              {options.defectCodes.map((s) => <MenuItem key={s.value} value={s.value}>{s.label}</MenuItem>)}
            </SearchableTextField>
          </Grid>
          <Grid item xs={12} sm={4}>
            <TextField select fullWidth size="small" label="Severity" value={form.severity} onChange={(e) => set({ severity: e.target.value })}>
              {options.severities.map((s) => <MenuItem key={s} value={s}>{SEVERITY[s][0]}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12}>
            <TextField fullWidth size="small" required label="What is wrong, in a few words" value={form.title} onChange={(e) => set({ title: e.target.value })} inputProps={{ maxLength: 200 }} />
          </Grid>
          <Grid item xs={12}>
            <TextField fullWidth size="small" multiline minRows={2} label="Details: what was measured or seen" value={form.description} onChange={(e) => set({ description: e.target.value })} />
          </Grid>
          <Grid item xs={12} sm={6}><LookupField type="job" label="Job" value={job} onChange={(j) => { setJob(j); if (j?.workCenterId && !form.workCenterId) set({ workCenterId: j.workCenterId }) }} /></Grid>
          <Grid item xs={12} sm={6}>
            <SearchableTextField fullWidth size="small" label="Work center" value={form.workCenterId} onChange={(e) => set({ workCenterId: e.target.value })}>
              <MenuItem value="">None</MenuItem>
              {options.workCenters.map((w) => <MenuItem key={w.id} value={w.id}>{w.code} · {w.name}</MenuItem>)}
            </SearchableTextField>
          </Grid>
          <Grid item xs={12} sm={6}><LookupField type="coil" label="Stock item (tag number)" value={coil} onChange={setCoil} /></Grid>
          <Grid item xs={12} sm={6}>
            <FormControlLabel disabled={!coil} control={<Checkbox checked={Boolean(coil) && form.placeHold} onChange={(e) => set({ placeHold: e.target.checked })} />} label="Put the stock item on quality hold" />
          </Grid>
          {form.source === 'CUSTOMER' && (
            <>
              <Grid item xs={12} sm={6}><LookupField type="order" label="Sales order" value={order} onChange={setOrder} /></Grid>
              <Grid item xs={12} sm={6}><LookupField type="customer" label="Customer" value={customer} onChange={setCustomer} helperText={order && !customer ? 'Taken from the order' : undefined} /></Grid>
            </>
          )}
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Quantity affected" value={form.qtyAffected} onChange={(e) => set({ qtyAffected: e.target.value })} inputProps={{ min: 0, step: 'any' }} /></Grid>
          <Grid item xs={6} sm={3}>
            <TextField select fullWidth size="small" label="Unit" value={form.unit} onChange={(e) => set({ unit: e.target.value })}>
              {['EA', 'LB', 'FT', 'SHEET', 'BUNDLE'].map((u) => <MenuItem key={u} value={u}>{u}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Corrective action request (CAR) number, if any" value={form.carReference} onChange={(e) => set({ carReference: e.target.value })} /></Grid>
          <Grid item xs={12}><Typography variant="subtitle2" sx={{ mb: 1 }}>Cost of poor quality known so far</Typography><CostFields value={costs} onChange={setCosts} /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disabled={busy || !ready} onClick={save}>Raise NCR</Button>
      </DialogActions>
    </Dialog>
  )
}

const Field = ({ label, children }) => (
  <Box sx={{ mb: 1 }}>
    <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
    <Typography variant="body2" component="div">{children || <Typography component="span" variant="body2" color="text.disabled">Not recorded</Typography>}</Typography>
  </Box>
)

function NcrDialog({ id, options, onClose, onChanged }) {
  const [ncr, setNcr] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState(null) // propose | approve | sendBack | close | cancel | edit
  const [form, setForm] = useState({})
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))

  const load = useCallback(() => pq.get(`/ncrs/${id}`).then((n) => { setNcr(n); setError(null) }).catch((e) => setError(errorText(e, 'Could not load the NCR'))), [id])
  useEffect(() => { load() }, [load])

  const start = (m) => {
    setError(null); setNotice(null); setMode(m)
    const costs = Object.fromEntries(COSTS.map(([f]) => [f, ncr[f] || '']))
    if (m === 'propose') setForm({ disposition: ncr.disposition || '', dispositionNotes: ncr.dispositionNotes || '', ...costs })
    else if (m === 'close') setForm({ rootCause: ncr.rootCause || '', correctiveAction: ncr.correctiveAction || '', closeNotes: '', carReference: ncr.carReference || '' })
    else if (m === 'edit') setForm({ title: ncr.title, description: ncr.description || '', severity: ncr.severity, defectCode: ncr.defectCode, qtyAffected: ncr.qtyAffected ?? '', unit: ncr.unit, rootCause: ncr.rootCause || '', correctiveAction: ncr.correctiveAction || '', carReference: ncr.carReference || '', ...costs })
    else setForm({ notes: '', reason: '' })
  }
  const run = async () => {
    setBusy(true); setError(null)
    try {
      let saved
      if (mode === 'propose') saved = await pq.post(`/ncrs/${id}/propose`, form)
      else if (mode === 'approve') saved = await pq.post(`/ncrs/${id}/mrb`, { decision: 'APPROVE', notes: form.notes })
      else if (mode === 'sendBack') saved = await pq.post(`/ncrs/${id}/mrb`, { decision: 'SEND_BACK', notes: form.notes })
      else if (mode === 'close') saved = await pq.post(`/ncrs/${id}/close`, form)
      else if (mode === 'cancel') saved = await pq.post(`/ncrs/${id}/cancel`, { reason: form.reason })
      else saved = await pq.patch(`/ncrs/${id}`, { ...form, qtyAffected: form.qtyAffected === '' ? null : form.qtyAffected })
      setNcr(saved)
      const done = { propose: 'Sent to the material review board.', approve: 'Disposition signed off.', sendBack: 'Sent back for another disposition.', close: 'NCR closed.', cancel: 'NCR cancelled.', edit: 'Saved.' }[mode]
      setNotice([done, HOLD_TEXT[saved.holdOutcome] || ''].filter(Boolean).join(' '))
      setMode(null)
      onChanged()
    } catch (e) { setError(errorText(e, 'That did not save')) } finally { setBusy(false) }
  }

  const can = options.canChange
  const step = (m, label, props = {}) => <Button key={m} size="small" variant={mode === m ? 'contained' : 'outlined'} onClick={() => start(m)} disabled={busy} {...props}>{label}</Button>
  const actions = !ncr || !can ? [] : [
    ['OPEN', 'MRB_REVIEW', 'DISPOSITIONED'].includes(ncr.status) && step('edit', 'Edit'),
    ncr.status === 'OPEN' && step('propose', 'Propose disposition'),
    ncr.status === 'MRB_REVIEW' && options.canSignMrb && step('approve', 'Sign off (MRB)', { color: 'success' }),
    ncr.status === 'MRB_REVIEW' && options.canSignMrb && step('sendBack', 'Send back', { color: 'warning' }),
    ncr.status === 'DISPOSITIONED' && step('close', 'Close NCR', { color: 'success' }),
    ncr.status === 'OPEN' && step('cancel', 'Cancel NCR', { color: 'error' }),
  ].filter(Boolean)
  const valid = {
    propose: form.disposition && String(form.dispositionNotes || '').trim(), approve: true, sendBack: String(form.notes || '').trim(),
    close: String(form.rootCause || '').trim() && String(form.correctiveAction || '').trim(), cancel: String(form.reason || '').trim(), edit: String(form.title || '').trim(),
  }[mode]

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <span>{ncr ? ncr.ncrNumber : 'NCR'}</span>
          {ncr && <NcrStatusChip status={ncr.status} />}
          {ncr && <Chip size="small" label={SEVERITY[ncr.severity]?.[0] || ncr.severity} color={SEVERITY[ncr.severity]?.[1] || 'default'} variant="outlined" />}
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
        {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
        {!ncr && !error && <LinearProgress />}
        {ncr && (
          <>
            <Typography variant="h6" sx={{ mb: 0.5 }}>{ncr.title}</Typography>
            {ncr.description && <Typography variant="body2" sx={{ mb: 2, whiteSpace: 'pre-wrap' }}>{ncr.description}</Typography>}
            <Grid container spacing={2}>
              <Grid item xs={6} md={3}><Field label="Defect">{ncr.defect}</Field></Grid>
              <Grid item xs={6} md={3}><Field label="Found at">{labelOf(options.sources, ncr.source)}</Field></Grid>
              <Grid item xs={6} md={3}><Field label="Quantity affected">{ncr.qtyAffected !== null ? `${fmt(ncr.qtyAffected, 3)} ${ncr.unit}` : ''}</Field></Grid>
              <Grid item xs={6} md={3}><Field label="Raised">{`${dateTime(ncr.raisedAt)}${ncr.raisedBy ? ` by ${ncr.raisedBy}` : ''}`}</Field></Grid>
              <Grid item xs={6} md={3}><Field label="Job">{ncr.job?.jobNumber}</Field></Grid>
              <Grid item xs={6} md={3}><Field label="Work center">{ncr.workCenter ? `${ncr.workCenter.code} · ${ncr.workCenter.name}` : ''}</Field></Grid>
              <Grid item xs={6} md={3}><Field label="Stock item">{ncr.coil ? `${ncr.coil.coilNumber}${ncr.heat ? ` · heat ${ncr.heat.heatNumber}` : ''}` : ncr.heat ? `Heat ${ncr.heat.heatNumber}` : ''}</Field></Grid>
              <Grid item xs={6} md={3}><Field label="Customer and order">{[ncr.customer?.name, ncr.order?.orderNumber].filter(Boolean).join(' · ')}</Field></Grid>
              <Grid item xs={6} md={3}><Field label="Failed inspection">{ncr.inspection?.recordNumber}</Field></Grid>
              <Grid item xs={6} md={3}><Field label="CAR">{ncr.carReference}</Field></Grid>
              <Grid item xs={12} md={6}>
                <Field label="Material hold">
                  {ncr.hold ? (
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Chip size="small" label={ncr.hold.status === 'ACTIVE' ? 'On hold' : 'Released'} color={ncr.hold.status === 'ACTIVE' ? 'warning' : 'success'} variant={ncr.hold.status === 'ACTIVE' ? 'filled' : 'outlined'} />
                      <span>{ncr.hold.status === 'ACTIVE' ? `since ${day(ncr.hold.holdDate)}` : `on ${day(ncr.hold.resolvedDate)}`}</span>
                    </Stack>
                  ) : (ncr.coil ? 'This NCR does not hold the stock item' : 'No stock item named')}
                </Field>
              </Grid>
            </Grid>
            {ncr.hold?.status === 'ACTIVE' && ncr.status === 'DISPOSITIONED' && ['SCRAP', 'RETURN'].includes(ncr.disposition) && (
              <Alert severity="info" sx={{ mb: 2 }}>The stock item stays on hold. Write it off or send it back from the stock screens when the material leaves.</Alert>
            )}
            <Divider sx={{ my: 1.5 }} />
            <Grid container spacing={2}>
              <Grid item xs={12} md={6}>
                <Field label="Disposition">{ncr.disposition ? <><b>{labelOf(options.dispositions, ncr.disposition)}</b>{ncr.dispositionNotes ? `: ${ncr.dispositionNotes}` : ''}</> : ''}</Field>
                <Field label="Proposed">{ncr.proposedAt ? `${dateTime(ncr.proposedAt)}${ncr.proposedBy ? ` by ${ncr.proposedBy}` : ''}` : ''}</Field>
              </Grid>
              <Grid item xs={12} md={6}>
                <Field label="Material review board">{ncr.mrbAt ? `Signed ${dateTime(ncr.mrbAt)}${ncr.mrbBy ? ` by ${ncr.mrbBy}` : ''}` : ncr.status === 'MRB_REVIEW' ? 'Waiting for a sign-off' : ''}</Field>
                <Field label="Board note">{ncr.mrbNotes}</Field>
              </Grid>
              <Grid item xs={12}>
                <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
                  {COSTS.map(([f, label]) => <Field key={f} label={label.split(' (')[0]}>{usd(ncr[f])}</Field>)}
                  <Field label="Cost of poor quality"><b>{usd(ncr.costTotal)}</b></Field>
                </Stack>
              </Grid>
              <Grid item xs={12} md={6}><Field label="Root cause">{ncr.rootCause}</Field></Grid>
              <Grid item xs={12} md={6}><Field label="What was done about it">{ncr.correctiveAction}</Field></Grid>
              {ncr.closedAt && <Grid item xs={12}><Field label={ncr.status === 'CANCELLED' ? 'Cancelled' : 'Closed'}>{`${dateTime(ncr.closedAt)}${ncr.closedBy ? ` by ${ncr.closedBy}` : ''}${ncr.closeNotes ? `: ${ncr.closeNotes}` : ''}`}</Field></Grid>}
            </Grid>

            {actions.length > 0 && <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>{actions}</Stack>}
            {ncr.status === 'MRB_REVIEW' && can && !options.canSignMrb && <Alert severity="info" sx={{ mt: 1 }}>The sign-off is for the quality manager, the production manager or a manager above them.</Alert>}

            {mode && (
              <Paper variant="outlined" sx={{ p: 2, mt: 2 }}>
                {mode === 'propose' && (
                  <Stack spacing={2}>
                    <Typography variant="subtitle2">Propose a disposition</Typography>
                    <TextField select size="small" label="Disposition" required value={form.disposition} onChange={(e) => set({ disposition: e.target.value })} sx={{ maxWidth: 320 }}>
                      {options.dispositions.map((d) => <MenuItem key={d.value} value={d.value}>{d.label}</MenuItem>)}
                    </TextField>
                    <TextField size="small" multiline minRows={2} required label="Why this is the right disposition" value={form.dispositionNotes} onChange={(e) => set({ dispositionNotes: e.target.value })} />
                    <CostFields value={form} onChange={setForm} />
                  </Stack>
                )}
                {(mode === 'approve' || mode === 'sendBack') && (
                  <Stack spacing={2}>
                    <Typography variant="subtitle2">{mode === 'approve' ? `Sign off: ${labelOf(options.dispositions, ncr.disposition)}` : 'Send back for another disposition'}</Typography>
                    {mode === 'approve' && <Typography variant="body2" color="text.secondary">{['USE_AS_IS', 'SELL_SECONDARY'].includes(ncr.disposition) ? 'Signing releases the held stock item.' : ncr.disposition === 'REWORK' ? 'The stock item stays on hold until the NCR is closed after the rework is checked.' : 'The stock item stays on hold until it is written off or sent back.'}</Typography>}
                    <TextField size="small" multiline minRows={2} required={mode === 'sendBack'} label={mode === 'approve' ? 'Board note (optional)' : 'Why it is sent back'} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
                  </Stack>
                )}
                {mode === 'close' && (
                  <Stack spacing={2}>
                    <Typography variant="subtitle2">Close the NCR</Typography>
                    <TextField size="small" multiline minRows={2} required label="Root cause" value={form.rootCause} onChange={(e) => set({ rootCause: e.target.value })} />
                    <TextField size="small" multiline minRows={2} required label="What was done about it" value={form.correctiveAction} onChange={(e) => set({ correctiveAction: e.target.value })} />
                    <TextField size="small" label="Closing note: how it was checked" value={form.closeNotes} onChange={(e) => set({ closeNotes: e.target.value })} />
                    <TextField size="small" label="CAR number, if one was raised" value={form.carReference} onChange={(e) => set({ carReference: e.target.value })} sx={{ maxWidth: 320 }} />
                  </Stack>
                )}
                {mode === 'cancel' && (
                  <Stack spacing={2}>
                    <Typography variant="subtitle2">Cancel the NCR</Typography>
                    <Typography variant="body2" color="text.secondary">For an NCR raised by mistake. Any hold it placed is released.</Typography>
                    <TextField size="small" multiline minRows={2} required label="Why it is cancelled" value={form.reason} onChange={(e) => set({ reason: e.target.value })} />
                  </Stack>
                )}
                {mode === 'edit' && (
                  <Grid container spacing={2}>
                    <Grid item xs={12}><TextField fullWidth size="small" required label="What is wrong" value={form.title} onChange={(e) => set({ title: e.target.value })} /></Grid>
                    <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label="Details" value={form.description} onChange={(e) => set({ description: e.target.value })} /></Grid>
                    <Grid item xs={6} md={3}><SearchableTextField fullWidth size="small" label="Defect" value={form.defectCode} onChange={(e) => set({ defectCode: e.target.value })}>{options.defectCodes.map((s) => <MenuItem key={s.value} value={s.value}>{s.label}</MenuItem>)}</SearchableTextField></Grid>
                    <Grid item xs={6} md={3}><TextField select fullWidth size="small" label="Severity" value={form.severity} onChange={(e) => set({ severity: e.target.value })}>{options.severities.map((s) => <MenuItem key={s} value={s}>{SEVERITY[s][0]}</MenuItem>)}</TextField></Grid>
                    <Grid item xs={6} md={3}><TextField fullWidth size="small" type="number" label="Quantity affected" value={form.qtyAffected} onChange={(e) => set({ qtyAffected: e.target.value })} /></Grid>
                    <Grid item xs={6} md={3}><TextField fullWidth size="small" label="CAR number" value={form.carReference} onChange={(e) => set({ carReference: e.target.value })} /></Grid>
                    <Grid item xs={12} md={6}><TextField fullWidth size="small" multiline minRows={2} label="Root cause" value={form.rootCause} onChange={(e) => set({ rootCause: e.target.value })} /></Grid>
                    <Grid item xs={12} md={6}><TextField fullWidth size="small" multiline minRows={2} label="What was done about it" value={form.correctiveAction} onChange={(e) => set({ correctiveAction: e.target.value })} /></Grid>
                    <Grid item xs={12}><CostFields value={form} onChange={setForm} /></Grid>
                  </Grid>
                )}
                <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
                  <Button variant="contained" disabled={busy || !valid} onClick={run}>
                    {{ propose: 'Send to MRB', approve: 'Sign off', sendBack: 'Send back', close: 'Close NCR', cancel: 'Cancel NCR', edit: 'Save changes' }[mode]}
                  </Button>
                  <Button onClick={() => setMode(null)} disabled={busy}>Never mind</Button>
                </Stack>
              </Paper>
            )}

            {ncr.history?.length > 0 && (
              <Box sx={{ mt: 2 }}>
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>History</Typography>
                {ncr.history.map((h, i) => (
                  <Typography key={i} variant="body2" color="text.secondary">
                    {dateTime(h.at)} · {EVENT_TEXT[h.event] || h.event}{h.by ? ` by ${h.by}` : ''}{h.details?.disposition && h.event !== 'NCR_CLOSED' ? ` (${labelOf(options.dispositions, h.details.disposition)})` : ''}
                  </Typography>
                ))}
              </Box>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose} disabled={busy}>Close</Button></DialogActions>
    </Dialog>
  )
}

export default function NCRManagement() {
  const { options, optionsError } = useOptions()
  const [params, update] = useAddressParams(['status'])
  const [rows, setRows] = useState([])
  const [meta, setMeta] = useState({ total: 0 })
  const [summary, setSummary] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState(params.get('q') || '')
  const pageSize = 25

  // Filters live in the address, so a reload or a link from the dashboard shows the same list.
  const status = params.has('status') ? params.get('status') : 'ALL_OPEN'
  const filter = { status, source: params.get('source') || '', defectCode: params.get('defectCode') || '', workCenterId: params.get('workCenterId') || '', q: params.get('q') || '' }
  const setFilter = (patch) => { update({ ...patch, ncr: null }); setPage(0) }
  const openId = params.get('ncr')
  const open = (id) => update({ ncr: id || null })

  const filterKey = JSON.stringify(filter)
  const load = useCallback(() => {
    const f = JSON.parse(filterKey)
    setLoading(true)
    pq.get('/ncrs', { ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), limit: pageSize, offset: page * pageSize })
      .then((r) => { setRows(r.data || []); setMeta(r.meta || { total: 0 }); setSummary(r.summary || null); setError(null) })
      .catch((e) => setError(errorText(e, 'Could not load NCRs')))
      .finally(() => setLoading(false))
  }, [filterKey, page])
  useEffect(() => { load() }, [load])

  const counts = summary?.counts || {}
  const tabs = [['ALL_OPEN', 'All open', summary?.open], ['OPEN', 'Open', counts.OPEN], ['MRB_REVIEW', 'Waiting for MRB', counts.MRB_REVIEW], ['DISPOSITIONED', 'Dispositioned', counts.DISPOSITIONED], ['CLOSED', 'Closed', counts.CLOSED], ['CANCELLED', 'Cancelled', counts.CANCELLED], ['', 'All', summary ? Object.values(counts).reduce((s, n) => s + n, 0) : undefined]]

  return (
    <Box sx={{ p: 3 }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
        <Typography component="h1" variant="h5" fontWeight={700} sx={{ flexGrow: 1 }}>Nonconformances</Typography>
        {options?.canChange && <Button variant="contained" onClick={() => setCreating(true)}>Raise NCR</Button>}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Raise an NCR when material does not meet its requirement. The material is held until the material review board signs the disposition.
        {summary ? ` Open NCRs carry ${usd(summary.openCost)} of cost so far.` : ''}
      </Typography>
      {(error || optionsError) && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error || optionsError}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
        {tabs.map(([value, label, count]) => (
          <Chip key={label} label={count === undefined ? label : `${label} (${count})`} color={status === value ? 'primary' : 'default'} variant={status === value ? 'filled' : 'outlined'} onClick={() => setFilter({ status: value })} />
        ))}
      </Stack>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <Box component="form" onSubmit={(e) => { e.preventDefault(); setFilter({ q: search.trim() }) }} sx={{ display: 'flex', gap: 1 }}>
          <TextField size="small" label="Search" placeholder="NCR, job, tag, customer" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ width: 240 }} />
          <Button type="submit" variant="outlined">Search</Button>
        </Box>
        <TextField select size="small" label="Found at" value={filter.source} onChange={(e) => setFilter({ source: e.target.value })} sx={{ width: 180 }}>
          <MenuItem value="">Anywhere</MenuItem>
          {(options?.sources || []).map((s) => <MenuItem key={s.value} value={s.value}>{s.label}</MenuItem>)}
        </TextField>
        <SearchableTextField size="small" label="Defect" value={filter.defectCode} onChange={(e) => setFilter({ defectCode: e.target.value })} sx={{ width: 240 }}>
          <MenuItem value="">Any defect</MenuItem>
          {(options?.defectCodes || []).map((s) => <MenuItem key={s.value} value={s.value}>{s.label}</MenuItem>)}
        </SearchableTextField>
        <SearchableTextField size="small" label="Work center" value={options ? filter.workCenterId : ''} onChange={(e) => setFilter({ workCenterId: e.target.value })} sx={{ width: 240 }}>
          <MenuItem value="">Any work center</MenuItem>
          {(options?.workCenters || []).map((w) => <MenuItem key={w.id} value={w.id}>{w.code} · {w.name}</MenuItem>)}
        </SearchableTextField>
      </Stack>

      <Paper variant="outlined">
        {loading && <LinearProgress />}
        <TableContainer>
          <Table size="small" aria-label="Nonconformance reports">
            <TableHead>
              <TableRow>
                <TableCell>NCR</TableCell><TableCell>Raised</TableCell><TableCell>What is wrong</TableCell><TableCell>Defect</TableCell><TableCell>Where</TableCell>
                <TableCell>Disposition</TableCell><TableCell align="right">Cost</TableCell><TableCell>Hold</TableCell><TableCell>Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((n) => (
                <TableRow tabIndex={0} onKeyDown={activateOnKey} key={n.id} hover sx={{ cursor: 'pointer' }} onClick={() => open(n.id)}>
                  <TableCell sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{n.ncrNumber}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(n.raisedAt)}</TableCell>
                  <TableCell>{n.title}{n.severity !== 'MINOR' && <Chip size="small" sx={{ ml: 1 }} label={SEVERITY[n.severity][0]} color={SEVERITY[n.severity][1]} variant="outlined" />}</TableCell>
                  <TableCell>{n.defect}</TableCell>
                  <TableCell>{[n.workCenter?.code, n.job?.jobNumber, n.customer?.name, n.coil?.coilNumber].filter(Boolean).join(' · ') || labelOf(options?.sources, n.source)}</TableCell>
                  <TableCell>{n.disposition ? labelOf(options?.dispositions, n.disposition) : ''}</TableCell>
                  <TableCell align="right">{usd(n.costTotal)}</TableCell>
                  <TableCell>{n.hold?.status === 'ACTIVE' ? <Chip size="small" label="On hold" color="warning" /> : ''}</TableCell>
                  <TableCell><NcrStatusChip status={n.status} /></TableCell>
                </TableRow>
              ))}
              {!loading && rows.length === 0 && (
                <TableRow><TableCell colSpan={9} align="center" sx={{ py: 5 }}>
                  <Typography color="text.secondary">{summary && Object.values(counts).every((c) => !c) ? 'No NCR has been raised yet.' : 'No NCR matches these filters.'}</Typography>
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination component="div" count={meta.total || 0} page={page} onPageChange={(_, p) => setPage(p)} rowsPerPage={pageSize} rowsPerPageOptions={[pageSize]} />
      </Paper>

      {creating && options && <NewNcrDialog options={options} onClose={() => setCreating(false)} onSaved={(n) => { setCreating(false); setNotice(`${n.ncrNumber} raised.${n.held ? ' The stock item is on quality hold.' : ''}`); load(); open(n.id) }} />}
      {openId && options && <NcrDialog id={openId} options={options} onClose={() => open(null)} onChanged={load} />}
    </Box>
  )
}
