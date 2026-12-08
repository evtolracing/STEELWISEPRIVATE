/**
 * Inspections: schedule a checklist (forklift, crane, extinguishers, eyewash, guarding, housekeeping) at a
 * branch, see what is due and overdue, and open one to fill it in. Checklists can be added here too.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Alert, Box, Button, DialogActions, DialogContent, DialogTitle, IconButton, Paper, Stack, Tab, Table, TableBody, TableCell,
  TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material'
import { DeleteOutline as DeleteIcon } from '@mui/icons-material'
import {
  safetyApi, useLookups, forgetLookups, useRequestKey, errorText, label, day, dateInput, lines, SafetyPage, Empty, StatusChip, BranchField,
  PersonField, EnumField, WorkCenterField,
  FormDialog,
} from './safetyCommon'
import { activateOnKey } from '../../utils/activateOnKey'

export const INSPECTION_TYPES = ['FORKLIFT_DAILY', 'FORKLIFT_MONTHLY', 'CRANE_DAILY', 'CRANE_MONTHLY', 'CRANE_ANNUAL', 'FIRE_EXTINGUISHER', 'EYEWASH_SHOWER', 'GUARD_CHECK', 'HOUSEKEEPING', 'PPE_STATION', 'FIRST_AID', 'AED', 'GENERAL_AREA', 'ELECTRICAL_EQUIPMENT', 'LADDER', 'DOCK_LEVELER', 'OTHER']
const STATUSES = [['OPEN', 'All open'], ['OVERDUE', 'Overdue'], ['SCHEDULED', 'Scheduled'], ['IN_PROGRESS', 'Under way'], ['COMPLETED', 'Completed'], ['CANCELLED', 'Cancelled']]

function ScheduleDialog({ open, lookups, templates, onClose, onSaved }) {
  const [f, setF] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [key, renewKey] = useRequestKey()
  useEffect(() => { if (open) { setF({ templateId: templates[0]?.id || '', locationId: lookups?.defaultBranchId || '', scheduledDate: dateInput(new Date()), assignedToId: '', assetNumber: '', notes: '' }); setError(null); renewKey() } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }))
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const made = await safetyApi.post('/inspections', { ...f, scheduledDate: new Date(`${f.scheduledDate}T07:00:00`).toISOString(), assignedToId: f.assignedToId || null }, key)
      onSaved(made); onClose()
    } catch (e) { setError(errorText(e, 'The inspection did not save')) } finally { setBusy(false) }
  }
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Schedule an inspection</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {!templates.length && <Alert severity="info" sx={{ mb: 2 }}>Add a checklist first (Checklists tab).</Alert>}
        <Stack spacing={2}>
          <EnumField label="Checklist" options={templates.map((t) => [t.id, `${t.name} (${t.itemCount} items)`])} value={f.templateId} onChange={set('templateId')} required />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <BranchField lookups={lookups} value={f.locationId} onChange={set('locationId')} sx={{ minWidth: 180 }} required />
            <TextField size="small" type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.scheduledDate || ''} onChange={set('scheduledDate')} required />
          </Stack>
          <PersonField lookups={lookups} label="Inspector" value={f.assignedToId} onChange={set('assignedToId')} branchId={f.locationId} allowNone />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Equipment or area (e.g. FL-07, Bay 2)" value={f.assetNumber || ''} onChange={set('assetNumber')} sx={{ flex: 1 }} />
            <WorkCenterField lookups={lookups} branchId={f.locationId} value={f.workCenterId} onChange={set('workCenterId')} sx={{ minWidth: 200 }} />
          </Stack>
          <TextField size="small" label="Notes" value={f.notes || ''} onChange={set('notes')} multiline />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || !f.templateId || !f.locationId || !f.scheduledDate} onClick={save}>Schedule</Button>
      </DialogActions>
    </FormDialog>
  )
}

function TemplateDialog({ open, onClose, onSaved }) {
  const blank = { name: '', type: 'GENERAL_AREA', frequency: 'MONTHLY', estimatedMinutes: 15, passingThreshold: 100, sections: [{ title: '', items: '' }] }
  const [f, setF] = useState(blank)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [key, renewKey] = useRequestKey()
  useEffect(() => { if (open) { setF(blank); setError(null); renewKey() } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const setSection = (i, k, v) => setF((x) => ({ ...x, sections: x.sections.map((s, j) => (j === i ? { ...s, [k]: v } : s)) }))
  const save = async () => {
    setBusy(true); setError(null)
    try {
      const made = await safetyApi.post('/inspection-templates', { ...f, sections: f.sections.map((s) => ({ title: s.title, items: lines(s.items) })) }, key)
      onSaved(made); onClose()
    } catch (e) { setError(errorText(e, 'The checklist did not save')) } finally { setBusy(false) }
  }
  const ok = f.name.trim() && f.sections.some((s) => s.title.trim() && lines(s.items).length)
  return (
    <FormDialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>New checklist</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} sx={{ flex: 1 }} required />
            <EnumField label="Kind" options={INSPECTION_TYPES} value={f.type} onChange={(v) => setF({ ...f, type: v })} sx={{ minWidth: 200 }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <EnumField label="How often" options={['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL']} value={f.frequency} onChange={(v) => setF({ ...f, frequency: v })} sx={{ minWidth: 150 }} />
            <TextField size="small" type="number" label="Minutes" value={f.estimatedMinutes} onChange={(e) => setF({ ...f, estimatedMinutes: e.target.value })} />
            <TextField size="small" type="number" label="Pass mark (%)" value={f.passingThreshold} onChange={(e) => setF({ ...f, passingThreshold: e.target.value })} inputProps={{ min: 0, max: 100 }} />
          </Stack>
          {f.sections.map((s, i) => (
            <Paper key={i} variant="outlined" sx={{ p: 2 }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                <TextField size="small" label={`Section ${i + 1} title`} value={s.title} onChange={(e) => setSection(i, 'title', e.target.value)} sx={{ flex: 1 }} />
                {f.sections.length > 1 && <IconButton aria-label={`Remove section ${i + 1}`} onClick={() => setF({ ...f, sections: f.sections.filter((_, j) => j !== i) })}><DeleteIcon /></IconButton>}
              </Stack>
              <TextField size="small" fullWidth multiline minRows={3} label="Items to check (one per line)" value={s.items} onChange={(e) => setSection(i, 'items', e.target.value)} />
            </Paper>
          ))}
          <Button sx={{ alignSelf: 'flex-start' }} onClick={() => setF({ ...f, sections: [...f.sections, { title: '', items: '' }] })}>Add section</Button>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || !ok} onClick={save}>Save checklist</Button>
      </DialogActions>
    </FormDialog>
  )
}

export default function InspectionsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { lookups, reloadLookups } = useLookups()
  const [rows, setRows] = useState(null)
  const [total, setTotal] = useState(0)
  const [templates, setTemplates] = useState([])
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [scheduling, setScheduling] = useState(false)
  const [newTemplate, setNewTemplate] = useState(false)
  const tab = params.get('tab') || 'list'
  const filters = { status: params.get('status') || '', type: params.get('type') || '', locationId: params.get('locationId') || '', result: params.get('result') || '' }
  const setFilter = (k) => (v) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }) }

  const load = useCallback(() => {
    const q = Object.fromEntries(Object.entries(filters).filter(([, v]) => v))
    safetyApi.get('/inspections', q).then((r) => { setRows(r.data); setTotal(r.meta.total); setError(null) }).catch((e) => setError(errorText(e, 'Could not load inspections')))
    safetyApi.get('/inspection-templates').then((r) => setTemplates(r.data)).catch(() => {})
  }, [params.toString()]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load])

  return (
    <SafetyPage
      title="Inspections"
      subtitle="Scheduled checklists at each location. Failed items are written up as defects and can be turned into corrective actions."
      actions={<>
        <Button variant="outlined" onClick={() => setNewTemplate(true)}>New checklist</Button>
        <Button variant="contained" onClick={() => setScheduling(true)}>Schedule inspection</Button>
      </>}
    >
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}
      <Tabs value={tab} onChange={(_, v) => setFilter('tab')(v === 'list' ? '' : v)} sx={{ mb: 2 }}>
        <Tab value="list" label="Inspections" />
        <Tab value="templates" label={`Checklists (${templates.length})`} />
      </Tabs>
      {tab === 'list' ? (
        <>
          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
              <EnumField label="Status" options={STATUSES} value={filters.status} onChange={setFilter('status')} allowAll sx={{ minWidth: 160 }} />
              <EnumField label="Kind" options={INSPECTION_TYPES} value={filters.type} onChange={setFilter('type')} allowAll sx={{ minWidth: 200 }} />
              <BranchField lookups={lookups} value={filters.locationId} onChange={setFilter('locationId')} allowAll sx={{ minWidth: 170 }} />
              <EnumField label="Result" options={[['FAILED', 'Failed only']]} value={filters.result} onChange={setFilter('result')} allowAll allLabel="Any" sx={{ minWidth: 140 }} />
            </Stack>
          </Paper>
          <Paper variant="outlined">
            <Table size="small">
              <TableHead><TableRow><TableCell>Number</TableCell><TableCell>Checklist</TableCell><TableCell>Equipment or area</TableCell><TableCell>Location</TableCell><TableCell>Date</TableCell><TableCell>Inspector</TableCell><TableCell>Result</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
              <TableBody>
                {(rows || []).map((i) => (
                  <TableRow tabIndex={0} onKeyDown={activateOnKey} key={i.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/safety/inspections/${i.id}`)}>
                    <TableCell><b>{i.inspectionNumber}</b></TableCell>
                    <TableCell>{i.template?.name}</TableCell>
                    <TableCell>{i.assetNumber}</TableCell>
                    <TableCell>{i.branch?.name}</TableCell>
                    <TableCell>{day(i.completedAt || i.scheduledDate)}</TableCell>
                    <TableCell>{i.completedByName || i.assignedToName}</TableCell>
                    <TableCell>{i.status === 'COMPLETED' ? <StatusChip value={i.passed ? 'COMPLETED' : 'HIGH'} text={`${i.passed ? 'Passed' : 'Failed'} ${i.score ?? ''}%${i._count?.defects ? ` · ${i._count.defects} defect${i._count.defects > 1 ? 's' : ''}` : ''}`} /> : ''}</TableCell>
                    <TableCell>{i.overdue ? <StatusChip value="OVERDUE" /> : <StatusChip value={i.status} />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {rows && !rows.length && <Empty>No inspections match these filters.</Empty>}
            {rows && rows.length > 0 && <Typography variant="caption" color="text.secondary" sx={{ p: 1, display: 'block' }}>{rows.length} of {total} shown</Typography>}
          </Paper>
        </>
      ) : (
        <Stack spacing={2}>
          {templates.map((t) => (
            <Paper key={t.id} variant="outlined" sx={{ p: 2, opacity: t.isActive ? 1 : 0.6 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography variant="subtitle1" fontWeight={600} sx={{ flexGrow: 1 }}>{t.name}</Typography>
                <StatusChip value={t.isActive ? 'ACTIVE' : 'EXPIRED'} text={t.isActive ? `Version ${t.version}` : `Version ${t.version}, replaced`} />
              </Stack>
              <Typography variant="body2" color="text.secondary">{label(t.type)} · {label(t.frequency)} · about {t.estimatedMinutes} min · pass mark {t.passingThreshold ?? 100}% · used {t._count?.inspections || 0} times</Typography>
              <Box component="ul" sx={{ m: 0, mt: 1, pl: 3 }}>
                {(t.sections || []).map((s) => <li key={s.title}><Typography variant="body2"><b>{s.title}:</b> {s.items.map((x) => x.text).join('; ')}</Typography></li>)}
              </Box>
            </Paper>
          ))}
          {!templates.length && <Empty>No checklists yet. Add one with New checklist.</Empty>}
        </Stack>
      )}
      <ScheduleDialog open={scheduling} lookups={lookups} templates={templates.filter((t) => t.isActive)} onClose={() => setScheduling(false)} onSaved={(m) => { setNotice(`${m.inspectionNumber} scheduled.`); load() }} />
      <TemplateDialog open={newTemplate} onClose={() => setNewTemplate(false)} onSaved={(t) => { setNotice(`Checklist ${t.name} saved.`); forgetLookups(); reloadLookups(); load() }} />
    </SafetyPage>
  )
}
