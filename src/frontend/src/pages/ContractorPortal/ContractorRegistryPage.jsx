/**
 * Contractor registry: the contractor companies (insurance, safety program, approval) and their
 * workers (orientation, site training, site access). A worker can be checked in only when this
 * registry says they may (the reasons show on the worker's row).
 */
import { useEffect, useState } from 'react'
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton, MenuItem, Paper, Stack, Tab,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material'
import { Add, Edit, School } from '@mui/icons-material'
import { contractors } from '../../api/peopleAssets'
import { day, EmptyRow, ErrorLine, errorText, dayStamp, isoDay, localDay, Loading, PageHeader, Status, useLoad, useNotice } from '../../components/peopleAssets/kit'
import { SearchableTextField } from '../../components/common/SearchableSelect'

const COMPANY_BLANK = { companyName: '', contactName: '', contactEmail: '', contactPhone: '', insuranceExpiresAt: '', insuranceVerified: false, safetyProgramVerified: false, notes: '' }
function CompanyDialog({ open, company, onClose, onSaved }) {
  const [form, setForm] = useState(COMPANY_BLANK)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setError(null); setForm(company ? { ...COMPANY_BLANK, ...company, insuranceExpiresAt: isoDay(company.insuranceExpiresAt), contactName: company.contactName || '', contactEmail: company.contactEmail || '', contactPhone: company.contactPhone || '', notes: company.notes || '' } : COMPANY_BLANK) } }, [open, company])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const save = async () => {
    setBusy(true); setError(null)
    const body = { companyName: form.companyName, contactName: form.contactName, contactEmail: form.contactEmail, contactPhone: form.contactPhone, insuranceExpiresAt: form.insuranceExpiresAt || null, insuranceVerified: form.insuranceVerified, safetyProgramVerified: form.safetyProgramVerified, notes: form.notes }
    try { if (company) await contractors.updateCompany(company.id, body); else await contractors.createCompany(body); onSaved(company ? 'Company saved' : 'Company added; approve it once its insurance is verified') } catch (e) { setError(errorText(e, 'The company did not save')) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{company ? 'Edit company' : 'New contractor company'}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={2}>
          <Grid item xs={12}><TextField fullWidth label="Company name" value={form.companyName} onChange={set('companyName')} required /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth label="Contact" value={form.contactName} onChange={set('contactName')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth label="Phone" value={form.contactPhone} onChange={set('contactPhone')} /></Grid>
          <Grid item xs={12}><TextField fullWidth label="Email" value={form.contactEmail} onChange={set('contactEmail')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth type="date" label="Insurance expires" value={form.insuranceExpiresAt} onChange={set('insuranceExpiresAt')} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={12} sm={6}>
            <FormControlLabel control={<Checkbox checked={Boolean(form.insuranceVerified)} onChange={set('insuranceVerified')} />} label="Certificate of insurance verified" />
            <FormControlLabel control={<Checkbox checked={Boolean(form.safetyProgramVerified)} onChange={set('safetyProgramVerified')} />} label="Safety program reviewed" />
          </Grid>
          <Grid item xs={12}><TextField fullWidth label="Notes" value={form.notes} onChange={set('notes')} multiline minRows={2} /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={busy || !form.companyName.trim()}>Save</Button></DialogActions>
    </Dialog>
  )
}

const WORKER_BLANK = { companyId: '', firstName: '', lastName: '', email: '', phone: '', siteAccessApproved: false }
function WorkerDialog({ open, worker, companies, onClose, onSaved }) {
  const [form, setForm] = useState(WORKER_BLANK)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setError(null); setForm(worker ? { ...WORKER_BLANK, ...worker, email: worker.email || '', phone: worker.phone || '' } : WORKER_BLANK) } }, [open, worker])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const save = async () => {
    setBusy(true); setError(null)
    const body = { firstName: form.firstName, lastName: form.lastName, email: form.email, phone: form.phone, siteAccessApproved: form.siteAccessApproved }
    try { if (worker) await contractors.updateWorker(worker.id, body); else await contractors.createWorker({ ...body, companyId: form.companyId }); onSaved(worker ? 'Worker saved' : 'Worker added') } catch (e) { setError(errorText(e, 'The worker did not save')) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{worker ? 'Edit worker' : 'New contractor worker'}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={2}>
          <Grid item xs={12}>
            <SearchableTextField fullWidth label="Company" value={form.companyId} onChange={set('companyId')} disabled={Boolean(worker)} required>
              {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.companyName}</MenuItem>)}
            </SearchableTextField>
          </Grid>
          <Grid item xs={6}><TextField fullWidth label="First name" value={form.firstName} onChange={set('firstName')} required /></Grid>
          <Grid item xs={6}><TextField fullWidth label="Last name" value={form.lastName} onChange={set('lastName')} required /></Grid>
          <Grid item xs={6}><TextField fullWidth label="Phone" value={form.phone} onChange={set('phone')} /></Grid>
          <Grid item xs={6}><TextField fullWidth label="Email" value={form.email} onChange={set('email')} /></Grid>
          <Grid item xs={12}><FormControlLabel control={<Checkbox checked={Boolean(form.siteAccessApproved)} onChange={set('siteAccessApproved')} />} label="Site access approved" /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={busy || !form.firstName.trim() || !form.lastName.trim() || !form.companyId}>Save</Button></DialogActions>
    </Dialog>
  )
}

function OrientationDialog({ worker, onClose, onSaved }) {
  const [date, setDate] = useState(localDay())
  const [months, setMonths] = useState(12)
  const [error, setError] = useState(null)
  const save = async () => {
    setError(null)
    try { await contractors.orientation(worker.id, { completedAt: dayStamp(date), validMonths: Number(months) }); onSaved('Orientation recorded') } catch (e) { setError(errorText(e, 'The orientation did not save')) }
  }
  return (
    <Dialog open={Boolean(worker)} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Site orientation</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" sx={{ mb: 2 }}>{worker?.name} · {worker?.company?.companyName}</Typography>
        <Stack spacing={2}>
          <TextField type="date" label="Completed on" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField select label="Good for" value={months} onChange={(e) => setMonths(e.target.value)}>
            {[6, 12, 24].map((m) => <MenuItem key={m} value={m}>{m} months</MenuItem>)}
          </TextField>
        </Stack>
        <Typography variant="caption" color="text.secondary">Recording it also approves the worker's site access.</Typography>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={!date}>Save</Button></DialogActions>
    </Dialog>
  )
}

export default function ContractorRegistryPage() {
  const [tab, setTab] = useState('companies')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [companyId, setCompanyId] = useState('')
  const companies = useLoad(() => contractors.companies({ status: status || undefined, search: tab === 'companies' && search ? search : undefined }), [status, search, tab])
  const allCompanies = useLoad(() => contractors.companies())
  const workers = useLoad(() => contractors.workers({ companyId: companyId || undefined, search: tab === 'workers' && search ? search : undefined }), [companyId, search, tab])
  const { notice, say } = useNotice()
  const [editCompany, setEditCompany] = useState(undefined)
  const [editWorker, setEditWorker] = useState(undefined)
  const [orient, setOrient] = useState(null)
  const [actionError, setActionError] = useState(null)
  const refresh = () => { companies.reload(); allCompanies.reload(); workers.reload() }
  const saved = (msg) => { setEditCompany(undefined); setEditWorker(undefined); setOrient(null); say(msg); refresh() }
  const setApproval = async (c, next) => {
    setActionError(null)
    try { await contractors.setCompanyStatus(c.id, { status: next }); say(`${c.companyName}: ${next.toLowerCase()}`); refresh() } catch (e) { setActionError(errorText(e, 'The approval did not change')) }
  }

  return (
    <Box sx={{ p: 3 }}>
      <PageHeader title="Contractor Registry" subtitle="Approved contractors, their insurance, and their workers' site orientation"
        actions={<>
          <Button variant="outlined" startIcon={<Add />} onClick={() => setEditWorker(null)}>New worker</Button>
          <Button variant="contained" startIcon={<Add />} onClick={() => setEditCompany(null)}>New company</Button>
        </>} />
      <Paper variant="outlined">
        <Tabs value={tab} onChange={(_, v) => { setTab(v); setSearch('') }}>
          <Tab value="companies" label={`Companies (${allCompanies.data?.length ?? 0})`} />
          <Tab value="workers" label="Workers" />
        </Tabs>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ p: 2 }}>
          <TextField size="small" label={tab === 'companies' ? 'Search companies' : 'Search workers or badge'} value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 260 }} />
          {tab === 'companies' && (
            <TextField select size="small" label="Approval" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 180 }}>
              <MenuItem value="">All</MenuItem>{['APPROVED', 'PENDING', 'SUSPENDED', 'REJECTED'].map((s) => <MenuItem key={s} value={s}>{s[0] + s.slice(1).toLowerCase()}</MenuItem>)}
            </TextField>
          )}
          {tab === 'workers' && (
            <SearchableTextField size="small" label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)} sx={{ minWidth: 260 }}>
              <MenuItem value="">All companies</MenuItem>{(allCompanies.data || []).map((c) => <MenuItem key={c.id} value={c.id}>{c.companyName}</MenuItem>)}
            </SearchableTextField>
          )}
        </Stack>
        <Box sx={{ px: 2 }}><ErrorLine error={actionError || (tab === 'companies' ? companies.error : workers.error)} /><Loading on={tab === 'companies' ? companies.loading : workers.loading} /></Box>
        {tab === 'companies' && (
          <TableContainer>
            <Table size="small">
              <TableHead><TableRow><TableCell>Company</TableCell><TableCell>Contact</TableCell><TableCell>Insurance</TableCell><TableCell>Checks</TableCell><TableCell align="right">Workers</TableCell><TableCell align="right">On site</TableCell><TableCell>Approval</TableCell><TableCell align="right" /></TableRow></TableHead>
              <TableBody>
                {companies.data && companies.data.length === 0 && <EmptyRow cols={8}>No contractor companies match.</EmptyRow>}
                {(companies.data || []).map((c) => (
                  <TableRow key={c.id} hover>
                    <TableCell><Typography fontWeight={600}>{c.companyName}</Typography><Typography variant="caption" color="text.secondary">{c.notes}</Typography></TableCell>
                    <TableCell>{c.contactName}<Typography variant="caption" display="block" color="text.secondary">{c.contactPhone} {c.contactEmail}</Typography></TableCell>
                    <TableCell><Status value={c.insuranceStatus} label={c.insuranceExpiresAt ? `${c.insuranceStatus === 'EXPIRED' ? 'Expired' : 'To'} ${day(c.insuranceExpiresAt)}` : 'Not on file'} /></TableCell>
                    <TableCell>
                      <Chip size="small" variant="outlined" color={c.insuranceVerified ? 'success' : 'default'} label={c.insuranceVerified ? 'COI verified' : 'COI not verified'} sx={{ mr: 0.5 }} />
                      <Chip size="small" variant="outlined" color={c.safetyProgramVerified ? 'success' : 'default'} label={c.safetyProgramVerified ? 'Safety program' : 'No safety review'} />
                    </TableCell>
                    <TableCell align="right">{c.orientedCount}/{c.workerCount}</TableCell>
                    <TableCell align="right">{c.onSiteNow || 0}</TableCell>
                    <TableCell><Status value={c.approvalStatus} /></TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {c.approvalStatus !== 'APPROVED' && <Button size="small" onClick={() => setApproval(c, 'APPROVED')}>Approve</Button>}
                      {c.approvalStatus === 'APPROVED' && <Button size="small" color="warning" onClick={() => setApproval(c, 'SUSPENDED')}>Suspend</Button>}
                      {c.approvalStatus === 'PENDING' && <Button size="small" color="error" onClick={() => setApproval(c, 'REJECTED')}>Reject</Button>}
                      <Tooltip title="Edit"><IconButton aria-label={`Edit ${c.companyName}`} onClick={() => setEditCompany(c)}><Edit /></IconButton></Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {tab === 'workers' && (
          <TableContainer>
            <Table size="small">
              <TableHead><TableRow><TableCell>Worker</TableCell><TableCell>Company</TableCell><TableCell>Last badge</TableCell><TableCell>Orientation</TableCell><TableCell>Site training to</TableCell><TableCell>May check in</TableCell><TableCell align="right" /></TableRow></TableHead>
              <TableBody>
                {workers.data && workers.data.length === 0 && <EmptyRow cols={7}>No workers match.</EmptyRow>}
                {(workers.data || []).map((w) => (
                  <TableRow key={w.id} hover>
                    <TableCell><Typography fontWeight={600}>{w.name}</Typography><Typography variant="caption" color="text.secondary">{w.phone}</Typography></TableCell>
                    <TableCell>{w.company?.companyName}</TableCell>
                    <TableCell>{w.badgeNumber || '—'}</TableCell>
                    <TableCell>{w.orientationCompletedAt ? day(w.orientationCompletedAt) : <Chip size="small" color="warning" label="Not done" />}</TableCell>
                    <TableCell>{w.siteTrainingExpires ? day(w.siteTrainingExpires) : '—'}</TableCell>
                    <TableCell>{w.blockers.length === 0 ? <Chip size="small" color="success" label="Yes" /> : <Tooltip title={w.blockers.join(' ')}><Chip size="small" color="error" label={`No: ${w.blockers.length} ${w.blockers.length === 1 ? 'reason' : 'reasons'}`} /></Tooltip>}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      <Button size="small" startIcon={<School />} onClick={() => setOrient(w)}>Orientation</Button>
                      <Tooltip title="Edit"><IconButton aria-label={`Edit ${w.name}`} onClick={() => setEditWorker(w)}><Edit /></IconButton></Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>
      <CompanyDialog open={editCompany !== undefined} company={editCompany || null} onClose={() => setEditCompany(undefined)} onSaved={saved} />
      <WorkerDialog open={editWorker !== undefined} worker={editWorker || null} companies={allCompanies.data || []} onClose={() => setEditWorker(undefined)} onSaved={saved} />
      <OrientationDialog worker={orient} onClose={() => setOrient(null)} onSaved={saved} />
      {notice}
    </Box>
  )
}
