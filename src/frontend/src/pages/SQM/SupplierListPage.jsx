/**
 * Suppliers: the mills and distributors purchase orders are placed with, their approval status,
 * contacts and certificates, and what quality has recorded against them.
 * Data: /api/supplier-quality/suppliers. A supplier here is the same record a purchase order names.
 */
import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box, Paper, Typography, Table, TableHead, TableRow, TableCell, TableBody, TableContainer, Button, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, MenuItem, Alert, Stack, Grid, IconButton, Tabs, Tab, Tooltip, Divider, FormControlLabel, Checkbox,
} from '@mui/material'
import { Business as SupplierIcon, Add as AddIcon, Refresh as RefreshIcon, Edit as EditIcon, Delete as DeleteIcon, Close as CloseIcon } from '@mui/icons-material'
import { SQ, call, query, fmtDate, dayValue, fmtNum, words, StatusChip, useLoad, useDebounced, useToast, PageHeader, Tiles, EmptyRow, Pager, Field, ReasonDialog } from './qualityKit'
import { activateOnKey } from '../../utils/activateOnKey'

const STATUSES = ['APPROVED', 'CONDITIONAL', 'DISQUALIFIED', 'PENDING']
const RISKS = ['LOW', 'MEDIUM', 'HIGH']
const DEPARTMENTS = ['QUALITY', 'SALES', 'LOGISTICS', 'ACCOUNTING', 'MANAGEMENT', 'OTHER']
const LIMIT = 25
const CERT_LABEL = { VALID: 'Valid', EXPIRING: 'Expires soon', EXPIRED: 'Expired' }

function SupplierDialog({ open, supplier, onClose, onSaved }) {
  const blank = { name: '', type: 'MILL', address: '', city: '', state: '', postalCode: '', country: 'USA', phone: '', email: '', commodities: '', riskLevel: 'MEDIUM', lastAuditDate: '', nextAuditDate: '', notes: '' }
  const [form, setForm] = useState(blank)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setError('')
    setForm(supplier ? {
      name: supplier.name || '', type: supplier.type || 'MILL', address: supplier.address || '', city: supplier.city || '', state: supplier.state || '', postalCode: supplier.postalCode || '',
      country: supplier.country || '', phone: supplier.phone || '', email: supplier.email || '', commodities: supplier.profile?.commodities || '', riskLevel: supplier.profile?.riskLevel || 'MEDIUM',
      lastAuditDate: dayValue(supplier.profile?.lastAuditDate), nextAuditDate: dayValue(supplier.profile?.nextAuditDate), notes: supplier.profile?.notes || '',
    } : blank)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, supplier])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError('')
    try {
      const body = { ...form, lastAuditDate: form.lastAuditDate || null, nextAuditDate: form.nextAuditDate || null }
      const out = supplier ? await call(`${SQ}/suppliers/${supplier.id}`, 'PUT', body) : await call(`${SQ}/suppliers`, 'POST', body)
      onSaved(out, !supplier)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{supplier ? `Edit ${supplier.name}` : 'Add a supplier'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} md={8}><TextField label="Name" value={form.name} onChange={set('name')} fullWidth required inputProps={{ 'data-field': 'supplier-name' }} /></Grid>
          <Grid item xs={12} md={4}>
            <TextField select label="Type" value={form.type} onChange={set('type')} fullWidth required>
              <MenuItem value="MILL">Mill</MenuItem><MenuItem value="DISTRIBUTOR">Distributor</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={12}><TextField label="Address" value={form.address} onChange={set('address')} fullWidth /></Grid>
          <Grid item xs={12} md={5}><TextField label="City" value={form.city} onChange={set('city')} fullWidth inputProps={{ 'data-field': 'supplier-city' }} /></Grid>
          <Grid item xs={6} md={2}><TextField label="State" value={form.state} onChange={set('state')} fullWidth inputProps={{ 'data-field': 'supplier-state' }} /></Grid>
          <Grid item xs={6} md={2}><TextField label="Postal code" value={form.postalCode} onChange={set('postalCode')} fullWidth /></Grid>
          <Grid item xs={12} md={3}><TextField label="Country" value={form.country} onChange={set('country')} fullWidth /></Grid>
          <Grid item xs={12} md={6}><TextField label="Phone" value={form.phone} onChange={set('phone')} fullWidth inputProps={{ 'data-field': 'supplier-phone' }} /></Grid>
          <Grid item xs={12} md={6}><TextField label="Email" value={form.email} onChange={set('email')} fullWidth /></Grid>
          <Grid item xs={12} md={8}><TextField label="What they supply" value={form.commodities} onChange={set('commodities')} fullWidth helperText="For example: plate, sheet, coil" inputProps={{ 'data-field': 'supplier-commodities' }} /></Grid>
          <Grid item xs={12} md={4}>
            <TextField select label="Risk" value={form.riskLevel} onChange={set('riskLevel')} fullWidth>
              {RISKS.map((r) => <MenuItem key={r} value={r}>{words(r)}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} md={6}><TextField label="Last audit" type="date" value={form.lastAuditDate} onChange={set('lastAuditDate')} fullWidth InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={12} md={6}><TextField label="Next audit" type="date" value={form.nextAuditDate} onChange={set('nextAuditDate')} fullWidth InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={12}><TextField label="Notes" value={form.notes} onChange={set('notes')} fullWidth multiline minRows={2} /></Grid>
        </Grid>
        {!supplier && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>A new supplier starts as pending. Approve it from its record once it has been evaluated.</Typography>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.name.trim()}>{supplier ? 'Save' : 'Add supplier'}</Button>
      </DialogActions>
    </Dialog>
  )
}

function ContactDialog({ open, supplierId, contact, onClose, onSaved }) {
  const blank = { name: '', title: '', department: 'QUALITY', email: '', phone: '', isPrimary: false }
  const [form, setForm] = useState(blank)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) { setError(''); setForm(contact ? { name: contact.name || '', title: contact.title || '', department: contact.department || 'OTHER', email: contact.email || '', phone: contact.phone || '', isPrimary: Boolean(contact.isPrimary) } : blank) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, contact])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError('')
    try {
      if (contact) await call(`${SQ}/contacts/${contact.id}`, 'PUT', form)
      else await call(`${SQ}/suppliers/${supplierId}/contacts`, 'POST', form)
      onSaved()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{contact ? 'Edit contact' : 'Add a contact'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Name" value={form.name} onChange={set('name')} required fullWidth inputProps={{ 'data-field': 'contact-name' }} />
          <TextField label="Title" value={form.title} onChange={set('title')} fullWidth inputProps={{ 'data-field': 'contact-title' }} />
          <TextField select label="Department" value={form.department} onChange={set('department')} fullWidth>
            {DEPARTMENTS.map((d) => <MenuItem key={d} value={d}>{words(d)}</MenuItem>)}
          </TextField>
          <TextField label="Email" value={form.email} onChange={set('email')} fullWidth inputProps={{ 'data-field': 'contact-email' }} />
          <TextField label="Phone" value={form.phone} onChange={set('phone')} fullWidth inputProps={{ 'data-field': 'contact-phone' }} />
          <FormControlLabel control={<Checkbox checked={form.isPrimary} onChange={(e) => setForm((f) => ({ ...f, isPrimary: e.target.checked }))} />} label="Main contact for quality matters" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.name.trim()}>Save contact</Button>
      </DialogActions>
    </Dialog>
  )
}

function CertificateDialog({ open, supplierId, cert, onClose, onSaved }) {
  const blank = { certType: 'ISO 9001:2015', certNumber: '', issuedBy: '', issueDate: '', expiryDate: '' }
  const [form, setForm] = useState(blank)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) { setError(''); setForm(cert ? { certType: cert.certType || '', certNumber: cert.certNumber || '', issuedBy: cert.issuedBy || '', issueDate: dayValue(cert.issueDate), expiryDate: dayValue(cert.expiryDate) } : blank) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cert])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError('')
    try {
      const body = { ...form, issueDate: form.issueDate || null, expiryDate: form.expiryDate || null }
      if (cert) await call(`${SQ}/certifications/${cert.id}`, 'PUT', body)
      else await call(`${SQ}/suppliers/${supplierId}/certifications`, 'POST', body)
      onSaved()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{cert ? 'Edit certificate' : 'Add a certificate'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Certificate" value={form.certType} onChange={set('certType')} required fullWidth helperText="For example: ISO 9001:2015, IATF 16949:2016, AS9100D" inputProps={{ 'data-field': 'cert-type' }} />
          <TextField label="Certificate number" value={form.certNumber} onChange={set('certNumber')} fullWidth inputProps={{ 'data-field': 'cert-number' }} />
          <TextField label="Issued by" value={form.issuedBy} onChange={set('issuedBy')} fullWidth inputProps={{ 'data-field': 'cert-issuer' }} />
          <Stack direction="row" spacing={2}>
            <TextField label="Issued" type="date" value={form.issueDate} onChange={set('issueDate')} fullWidth InputLabelProps={{ shrink: true }} inputProps={{ 'data-field': 'cert-issued' }} />
            <TextField label="Expires" type="date" value={form.expiryDate} onChange={set('expiryDate')} fullWidth InputLabelProps={{ shrink: true }} inputProps={{ 'data-field': 'cert-expires' }} />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.certType.trim()}>Save certificate</Button>
      </DialogActions>
    </Dialog>
  )
}

function SupplierRecord({ id, onClose, onChanged, say }) {
  const navigate = useNavigate()
  const { data: s, loading, error, reload } = useLoad(id ? `${SQ}/suppliers/${id}` : null, { skip: !id })
  const [tab, setTab] = useState('overview')
  const [edit, setEdit] = useState(false)
  const [approval, setApproval] = useState(null) // the status being moved to
  const [contact, setContact] = useState(null) // { row } or { row: null } for a new one
  const [cert, setCert] = useState(null)
  const [remove, setRemove] = useState(null) // { kind, row }
  useEffect(() => { setTab('overview') }, [id])
  const changed = async (message) => { await reload(); onChanged(); if (message) say(message) }
  const doRemove = async () => {
    try {
      await call(`${SQ}/${remove.kind === 'contact' ? 'contacts' : 'certifications'}/${remove.row.id}`, 'DELETE')
      setRemove(null); changed(remove.kind === 'contact' ? 'Contact removed' : 'Certificate removed')
    } catch (e) { say(e.message, 'error'); setRemove(null) }
  }
  const status = s?.profile?.approvalStatus
  return (
    <Dialog open={Boolean(id)} onClose={onClose} maxWidth="lg" fullWidth data-dialog="supplier-record">
      <DialogTitle sx={{ pr: 6 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          <span>{s?.name || 'Supplier'}</span>
          {status && <StatusChip value={status} />}
          {s && !s.isActive && <StatusChip value="CANCELLED" label="Inactive" />}
        </Stack>
        <IconButton onClick={onClose} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ minHeight: 420 }}>
        {error && <Alert severity="error">{error}</Alert>}
        {!s && loading && <Typography color="text.secondary">Loading</Typography>}
        {s && (
          <>
            <Tabs value={tab} onChange={(e, v) => setTab(v)} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
              <Tab value="overview" label="Overview" />
              <Tab value="contacts" label={`Contacts (${s.contacts.length})`} />
              <Tab value="certificates" label={`Certificates (${s.certifications.length})`} />
              <Tab value="quality" label="Quality record" />
            </Tabs>

            {tab === 'overview' && (
              <Box>
                <Stack direction="row" spacing={4} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
                  <Field label="Type">{words(s.type)}</Field>
                  <Field label="Location">{[s.city, s.state, s.country].filter(Boolean).join(', ')}</Field>
                  <Field label="Phone">{s.phone}</Field>
                  <Field label="Email">{s.email}</Field>
                  <Field label="Supplies">{s.profile?.commodities}</Field>
                  <Field label="Risk">{s.profile?.riskLevel && <StatusChip value={s.profile.riskLevel} />}</Field>
                  <Field label="Last audit">{fmtDate(s.profile?.lastAuditDate)}</Field>
                  <Field label="Next audit">{fmtDate(s.profile?.nextAuditDate)}</Field>
                  <Field label="Purchase orders">{fmtNum(s.purchaseOrders)}</Field>
                  <Field label="Heats on file">{fmtNum(s.heats)}</Field>
                </Stack>
                {s.profile?.notes && <Typography variant="body2" sx={{ mb: 2, whiteSpace: 'pre-wrap' }}>{s.profile.notes}</Typography>}
                <Button size="small" startIcon={<EditIcon />} onClick={() => setEdit(true)} data-action="edit-supplier">Edit details</Button>
                <Divider sx={{ my: 2 }} />
                <Typography variant="subtitle2" gutterBottom>Approval</Typography>
                <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                  <StatusChip value={status} />
                  {s.profile?.approvalDate && <Typography variant="body2" color="text.secondary">since {fmtDate(s.profile.approvalDate)}{s.profile.approvedBy ? ` by ${s.profile.approvedBy}` : ''}</Typography>}
                </Stack>
                {s.profile?.approvalNotes && <Typography variant="body2" sx={{ mb: 1 }}>{s.profile.approvalNotes}</Typography>}
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
                  {status !== 'APPROVED' && <Button size="small" variant="outlined" color="success" onClick={() => setApproval('APPROVED')} data-action="approve">Approve</Button>}
                  {status !== 'CONDITIONAL' && <Button size="small" variant="outlined" color="warning" onClick={() => setApproval('CONDITIONAL')} data-action="approve-conditional">Approve with conditions</Button>}
                  {status !== 'DISQUALIFIED' && <Button size="small" variant="outlined" color="error" onClick={() => setApproval('DISQUALIFIED')} data-action="disqualify">Disqualify</Button>}
                </Stack>
                <TableContainer component={Paper} variant="outlined">
                  <Table size="small">
                    <TableHead><TableRow><TableCell>Date</TableCell><TableCell>From</TableCell><TableCell>To</TableCell><TableCell>Reason</TableCell><TableCell>By</TableCell></TableRow></TableHead>
                    <TableBody>
                      {s.approvalHistory.length === 0 && <EmptyRow colSpan={5}>No approval change has been recorded for this supplier.</EmptyRow>}
                      {s.approvalHistory.map((h) => (
                        <TableRow key={h.id}><TableCell>{fmtDate(h.createdAt)}</TableCell><TableCell>{words(h.fromStatus)}</TableCell><TableCell><StatusChip value={h.toStatus} /></TableCell><TableCell>{h.reason}</TableCell><TableCell>{h.changedBy}</TableCell></TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>
            )}

            {tab === 'contacts' && (
              <Box>
                <Button size="small" startIcon={<AddIcon />} variant="outlined" sx={{ mb: 1 }} onClick={() => setContact({ row: null })} data-action="add-contact">Add contact</Button>
                <TableContainer component={Paper} variant="outlined">
                  <Table size="small">
                    <TableHead><TableRow><TableCell>Name</TableCell><TableCell>Title</TableCell><TableCell>Department</TableCell><TableCell>Email</TableCell><TableCell>Phone</TableCell><TableCell /></TableRow></TableHead>
                    <TableBody>
                      {s.contacts.length === 0 && <EmptyRow colSpan={6}>No contacts yet. Add the person quality deals with at this supplier.</EmptyRow>}
                      {s.contacts.map((c) => (
                        <TableRow key={c.id} data-contact={c.name}>
                          <TableCell>{c.name}{c.isPrimary && <StatusChip value="APPROVED" label="Main" />}</TableCell>
                          <TableCell>{c.title}</TableCell><TableCell>{words(c.department)}</TableCell><TableCell>{c.email}</TableCell><TableCell>{c.phone}</TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                            <Tooltip title="Edit"><IconButton size="small" onClick={() => setContact({ row: c })} aria-label={`Edit ${c.name}`}><EditIcon fontSize="small" /></IconButton></Tooltip>
                            <Tooltip title="Remove"><IconButton size="small" onClick={() => setRemove({ kind: 'contact', row: c })} aria-label={`Remove ${c.name}`}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>
            )}

            {tab === 'certificates' && (
              <Box>
                <Button size="small" startIcon={<AddIcon />} variant="outlined" sx={{ mb: 1 }} onClick={() => setCert({ row: null })} data-action="add-certificate">Add certificate</Button>
                <TableContainer component={Paper} variant="outlined">
                  <Table size="small">
                    <TableHead><TableRow><TableCell>Certificate</TableCell><TableCell>Number</TableCell><TableCell>Issued by</TableCell><TableCell>Issued</TableCell><TableCell>Expires</TableCell><TableCell>State</TableCell><TableCell /></TableRow></TableHead>
                    <TableBody>
                      {s.certifications.length === 0 && <EmptyRow colSpan={7}>No certificates on file for this supplier.</EmptyRow>}
                      {s.certifications.map((c) => (
                        <TableRow key={c.id} data-certificate={c.certType}>
                          <TableCell>{c.certType}</TableCell><TableCell>{c.certNumber}</TableCell><TableCell>{c.issuedBy}</TableCell><TableCell>{fmtDate(c.issueDate)}</TableCell><TableCell>{fmtDate(c.expiryDate)}</TableCell>
                          <TableCell>{c.state && <StatusChip value={c.state} label={CERT_LABEL[c.state]} />}</TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                            <Tooltip title="Edit"><IconButton size="small" onClick={() => setCert({ row: c })} aria-label={`Edit ${c.certType}`}><EditIcon fontSize="small" /></IconButton></Tooltip>
                            <Tooltip title="Remove"><IconButton size="small" onClick={() => setRemove({ kind: 'certificate', row: c })} aria-label={`Remove ${c.certType}`}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>
            )}

            {tab === 'quality' && (
              <Box>
                <Typography variant="subtitle2" gutterBottom>Scorecards</Typography>
                <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
                  <Table size="small">
                    <TableHead><TableRow><TableCell>Month</TableCell><TableCell>Grade</TableCell><TableCell align="right">Score</TableCell><TableCell align="right">PPM</TableCell><TableCell align="right">On time</TableCell><TableCell align="right">SCAR answers on time</TableCell></TableRow></TableHead>
                    <TableBody>
                      {s.scorecards.length === 0 && <EmptyRow colSpan={6}>No scorecard yet: nothing has been received or inspected from this supplier in the months worked out.</EmptyRow>}
                      {s.scorecards.map((c) => (
                        <TableRow key={c.id}><TableCell>{new Date(`${dayValue(c.periodStart)}T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</TableCell><TableCell><StatusChip value={c.grade} label={c.grade} /></TableCell>
                          <TableCell align="right">{fmtNum(c.weightedScore, 1)}</TableCell><TableCell align="right">{fmtNum(c.ppm)}</TableCell><TableCell align="right">{c.onTimePct == null ? '' : `${fmtNum(c.onTimePct, 0)}%`}</TableCell><TableCell align="right">{c.scarResponsePct == null ? '' : `${fmtNum(c.scarResponsePct, 0)}%`}</TableCell></TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
                <Typography variant="subtitle2" gutterBottom>Latest inspections</Typography>
                <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
                  <Table size="small">
                    <TableHead><TableRow><TableCell>Inspection</TableCell><TableCell>Result</TableCell><TableCell>Inspected</TableCell><TableCell align="right">Lot</TableCell></TableRow></TableHead>
                    <TableBody>
                      {s.inspections.length === 0 && <EmptyRow colSpan={4}>No incoming inspection has been recorded for this supplier.</EmptyRow>}
                      {s.inspections.map((i) => (
                        <TableRow tabIndex={0} onKeyDown={activateOnKey} key={i.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/sqm/inspections?open=${i.id}`)}><TableCell>{i.inspectionNumber}</TableCell><TableCell><StatusChip value={i.status} /></TableCell><TableCell>{fmtDate(i.inspectedAt || i.createdAt)}</TableCell><TableCell align="right">{fmtNum(i.lotQty)} {String(i.unit || '').toLowerCase()}</TableCell></TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
                <Typography variant="subtitle2" gutterBottom>Nonconformances and SCARs</Typography>
                <TableContainer component={Paper} variant="outlined">
                  <Table size="small">
                    <TableHead><TableRow><TableCell>Record</TableCell><TableCell>About</TableCell><TableCell>Status</TableCell><TableCell>Opened</TableCell></TableRow></TableHead>
                    <TableBody>
                      {s.nonconformances.length + s.scars.length === 0 && <EmptyRow colSpan={4}>Nothing has been raised against this supplier.</EmptyRow>}
                      {s.nonconformances.map((n) => (
                        <TableRow tabIndex={0} onKeyDown={activateOnKey} key={n.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/sqm/snc?open=${n.id}`)}><TableCell>{n.sncNumber}</TableCell><TableCell>{words(n.defectType)}{n.disposition && n.disposition !== 'PENDING' ? `, ${words(n.disposition).toLowerCase()}` : ''}</TableCell><TableCell><StatusChip value={n.status} /></TableCell><TableCell>{fmtDate(n.createdAt)}</TableCell></TableRow>
                      ))}
                      {s.scars.map((n) => (
                        <TableRow tabIndex={0} onKeyDown={activateOnKey} key={n.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/sqm/scar?open=${n.id}`)}><TableCell>{n.scarNumber}</TableCell><TableCell>{n.title}</TableCell><TableCell><StatusChip value={n.status} /></TableCell><TableCell>{fmtDate(n.createdAt)}</TableCell></TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>
            )}
          </>
        )}
      </DialogContent>
      <SupplierDialog open={edit} supplier={s} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); changed('Supplier saved') }} />
      <ContactDialog open={Boolean(contact)} supplierId={id} contact={contact?.row} onClose={() => setContact(null)} onSaved={() => { setContact(null); changed('Contact saved') }} />
      <CertificateDialog open={Boolean(cert)} supplierId={id} cert={cert?.row} onClose={() => setCert(null)} onSaved={() => { setCert(null); changed('Certificate saved') }} />
      <ReasonDialog
        open={Boolean(approval)} onClose={() => setApproval(null)}
        title={approval === 'APPROVED' ? `Approve ${s?.name}` : approval === 'CONDITIONAL' ? `Approve ${s?.name} with conditions` : `Disqualify ${s?.name}`}
        label={approval === 'APPROVED' ? 'Basis for the approval' : approval === 'CONDITIONAL' ? 'The conditions' : 'Why the supplier is disqualified'}
        hint={approval === 'DISQUALIFIED' ? 'A disqualified supplier stays on file with its history. Purchasing sees the status when choosing a supplier.' : undefined}
        required={approval !== 'APPROVED'} confirmLabel={approval === 'DISQUALIFIED' ? 'Disqualify' : 'Save approval'} color={approval === 'DISQUALIFIED' ? 'error' : 'primary'}
        onConfirm={async (reason) => { await call(`${SQ}/suppliers/${id}/approval`, 'POST', { status: approval, reason }); setApproval(null); changed('Approval status changed') }}
      />
      <Dialog open={Boolean(remove)} onClose={() => setRemove(null)}>
        <DialogTitle>Remove {remove?.kind === 'contact' ? remove?.row.name : remove?.row.certType}?</DialogTitle>
        <DialogActions><Button onClick={() => setRemove(null)}>Cancel</Button><Button color="error" variant="contained" onClick={doRemove}>Remove</Button></DialogActions>
      </Dialog>
    </Dialog>
  )
}

export default function SupplierListPage() {
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [type, setType] = useState('')
  const [offset, setOffset] = useState(0)
  const [adding, setAdding] = useState(false)
  const [openId, setOpenId] = useState(null)
  const [toast, say] = useToast()
  const term = useDebounced(search)
  useEffect(() => { setOffset(0) }, [term, status, type])
  const list = useLoad(`${SQ}/suppliers${query({ search: term, status, type })}`)
  const summary = useLoad(`${SQ}/summary`)
  const all = list.data?.data || []
  const rows = all.slice(offset, offset + LIMIT) // the server answers with every supplier that matches
  const counts = summary.data?.suppliers || {}
  const certs = summary.data?.certifications || {}
  const refresh = () => { list.reload(); summary.reload() }
  const filtered = Boolean(term || status || type)

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader icon={SupplierIcon} title="Suppliers" subtitle="Mills and distributors, their approval status, contacts and certificates">
        <Button startIcon={<RefreshIcon />} onClick={refresh}>Refresh</Button>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)} data-action="add-supplier">Add supplier</Button>
      </PageHeader>
      <Tiles items={[
        { label: 'Approved', value: counts.APPROVED, color: 'success.main', onClick: () => setStatus(status === 'APPROVED' ? '' : 'APPROVED'), active: status === 'APPROVED' },
        { label: 'Approved with conditions', value: counts.CONDITIONAL, color: 'warning.main', onClick: () => setStatus(status === 'CONDITIONAL' ? '' : 'CONDITIONAL'), active: status === 'CONDITIONAL' },
        { label: 'Disqualified', value: counts.DISQUALIFIED, color: 'error.main', onClick: () => setStatus(status === 'DISQUALIFIED' ? '' : 'DISQUALIFIED'), active: status === 'DISQUALIFIED' },
        { label: 'Pending evaluation', value: counts.PENDING, onClick: () => setStatus(status === 'PENDING' ? '' : 'PENDING'), active: status === 'PENDING' },
        { label: 'Certificates expiring in 60 days', value: certs.expiringIn60Days, color: certs.expiringIn60Days ? 'warning.main' : undefined },
        { label: 'Certificates expired', value: certs.expired, color: certs.expired ? 'error.main' : undefined },
      ]} />
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField size="small" label="Search name, code or city" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }} inputProps={{ 'data-field': 'search' }} />
          <TextField size="small" select label="Approval" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 200 }} SelectProps={{ SelectDisplayProps: { 'data-field': 'status-filter' } }}>
            <MenuItem value="">Any</MenuItem>
            {STATUSES.map((s) => <MenuItem key={s} value={s}>{words(s)}</MenuItem>)}
          </TextField>
          <TextField size="small" select label="Type" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 160 }}>
            <MenuItem value="">Any</MenuItem><MenuItem value="MILL">Mill</MenuItem><MenuItem value="DISTRIBUTOR">Distributor</MenuItem>
          </TextField>
          {filtered && <Button onClick={() => { setSearch(''); setStatus(''); setType('') }}>Clear filters</Button>}
        </Stack>
      </Paper>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" data-table="suppliers">
          <TableHead>
            <TableRow>
              <TableCell>Supplier</TableCell><TableCell>Type</TableCell><TableCell>Location</TableCell><TableCell>Approval</TableCell><TableCell>Risk</TableCell>
              <TableCell>Main contact</TableCell><TableCell>Certificates</TableCell><TableCell align="right">Open nonconformances</TableCell><TableCell align="right">Open SCARs</TableCell><TableCell align="right">Latest score</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 && (
              <EmptyRow colSpan={10} loading={list.loading} error={list.error}>
                {filtered ? 'No supplier matches these filters.' : 'No suppliers yet. Add the first mill or distributor to start its quality record.'}
              </EmptyRow>
            )}
            {rows.map((r) => (
              <TableRow tabIndex={0} onKeyDown={activateOnKey} key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenId(r.id)} data-row={r.name}>
                <TableCell><Typography variant="body2" fontWeight={600}>{r.name}</Typography><Typography variant="caption" color="text.secondary">{r.code}</Typography></TableCell>
                <TableCell>{words(r.type)}</TableCell>
                <TableCell>{[r.city, r.state].filter(Boolean).join(', ')}{r.country && r.country !== 'USA' ? `, ${r.country}` : ''}</TableCell>
                <TableCell><StatusChip value={r.approvalStatus} /></TableCell>
                <TableCell>{r.riskLevel && <StatusChip value={r.riskLevel} />}</TableCell>
                <TableCell>{r.primaryContact ? <><Typography variant="body2">{r.primaryContact.name}</Typography><Typography variant="caption" color="text.secondary">{r.primaryContact.title}</Typography></> : ''}</TableCell>
                <TableCell>{r.certificateAlert ? <StatusChip value={r.certificateAlert} label={CERT_LABEL[r.certificateAlert]} /> : r.certifications?.length ? `${r.certifications.length} on file` : 'None on file'}</TableCell>
                <TableCell align="right">{r.openNonconformances || ''}</TableCell>
                <TableCell align="right">{r.openScars || ''}</TableCell>
                <TableCell align="right">{r.latestScore ? <Stack direction="row" spacing={1} justifyContent="flex-end" alignItems="center"><span>{fmtNum(r.latestScore.weightedScore, 1)}</span><StatusChip value={r.latestScore.grade} label={r.latestScore.grade} /></Stack> : ''}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager total={all.length} limit={LIMIT} offset={offset} onChange={setOffset} />
      </TableContainer>
      <SupplierDialog open={adding} onClose={() => setAdding(false)} onSaved={(out) => { setAdding(false); refresh(); say('Supplier added'); setOpenId(out.id) }} />
      <SupplierRecord id={openId} onClose={() => setOpenId(null)} onChanged={refresh} say={say} />
      {toast}
    </Box>
  )
}
