import React, { useState, useEffect } from 'react'
import { defaultBranch, usableTemplate } from './routingTemplates'
import { useAuth } from '../../hooks/useAuth'
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  MenuItem,
  Stack,
  Box,
  Typography,
  IconButton,
  Chip,
  Paper,
  Divider,
  Alert,
  Tooltip,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  ListItemSecondaryAction,
  Select,
  FormControl,
  InputLabel,
} from '@mui/material'
import {
  Close as CloseIcon,
  Add as AddIcon,
  Delete as DeleteIcon,
  DragIndicator as DragIcon,
  ArrowUpward as UpIcon,
  ArrowDownward as DownIcon,
  PlaylistAdd as RoutingIcon,
  Assignment as JobIcon,
  Schedule as ScheduleIcon,
  PrecisionManufacturing as MachineIcon,
} from '@mui/icons-material'
import { getWorkCenterTypes, getLocations, getDivisions, getWorkCenters } from '../../services/dispatchApi'
import { getJobPlan, getJobPlanDefaults, estimateJobPlan } from '../../services/jobsApi'
import { minutesText, standardText, ownMinutes, estimateRequest, totalText } from './planTime'
import { stepFieldLabels, startingDetails, detailsToSend, filledFromText } from './stepFields'
import SpecOverridePanel from '../shared/SpecOverridePanel'
import { SearchableTextField } from '../common/SearchableSelect'

const SKILL_LEVELS = [
  { value: 'NOVICE', label: 'Novice' },
  { value: 'STANDARD', label: 'Standard' },
  { value: 'EXPERT', label: 'Expert' },
]

const JobPlanningDialog = ({ open, job, onClose, onSave, startAfter = false }) => {
  const { user } = useAuth()
  // Available data from dispatch engine
  const [workCenterTypes, setWorkCenterTypes] = useState([])
  const [workCenters, setWorkCenters] = useState([])
  const [locations, setLocations] = useState([])
  const [divisions, setDivisions] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  // Planning form state
  const [operations, setOperations] = useState([])
  const [division, setDivision] = useState('METALS')
  const [locationId, setLocationId] = useState('')
  // Where the finished job leaves on its shipment: '' = where its last step is done (owner, 2026-12-10).
  const [shipFromLocationId, setShipFromLocationId] = useState('')
  // The machines of other locations, for steps done there: { [locationId]: [machines] }.
  const [otherMachines, setOtherMachines] = useState({})
  const [dueDate, setDueDate] = useState('')
  const [materialCode, setMaterialCode] = useState('')
  const [commodity, setCommodity] = useState('METALS')
  const [thickness, setThickness] = useState('')
  const [form, setForm] = useState('PLATE')
  const [grade, setGrade] = useState('')
  const [widthIn, setWidthIn] = useState('')
  const [lengthIn, setLengthIn] = useState('')
  // The job's material as it is on file (order line, stock item), and where each fact came from.
  const [onFile, setOnFile] = useState(null)

  // Each step's time estimate and the job's total, from the server: the same figures the master schedule plans with.
  const [estimate, setEstimate] = useState(null)

  // Spec overrides for this job
  const [jobSpecs, setJobSpecs] = useState({})

  // Load available work center types, locations, divisions
  useEffect(() => {
    if (open) {
      loadData()
    }
  }, [open, job?.id])

  // Pre-fill from job data when dialog opens
  useEffect(() => {
    if (job && open) {
      setMaterialCode(job.material || job.instructions || '')
      // Set due date to 7 days from now if not set
      const defaultDue = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
      setDueDate(job.dueDate ? job.dueDate.split('T')[0] : defaultDue.toISOString().split('T')[0])
      // Reset operations when opening a new job
      setOperations([])
      setError(null)
      setLocationId('')
      setShipFromLocationId('')
      setThickness(''); setWidthIn(''); setLengthIn(''); setGrade(''); setOnFile(null)
      // The material fills itself in from the order line or the stock the work order cuts; nobody retypes it.
      let current = true
      getJobPlanDefaults(job.id).then((d) => {
        if (!current || !d) return
        setOnFile(d)
        if (d.material) setMaterialCode((was) => (was && was !== (job.material || job.instructions || '') ? was : d.material))
        if (d.thicknessIn) setThickness((was) => was || String(d.thicknessIn))
        if (d.widthIn) setWidthIn((was) => was || String(d.widthIn))
        if (d.lengthIn) setLengthIn((was) => was || String(d.lengthIn))
        if (d.grade) setGrade((was) => was || d.grade)
        if (d.form) setForm(d.form)
      }).catch(() => { /* the planner can still type it */ })
      // Pre-fill specs from job if they exist
      setJobSpecs({
        tolerancePreset: job.tolerancePreset || '',
        thkTolerancePlus: job.thkTolerancePlus ?? '',
        thkToleranceMinus: job.thkToleranceMinus ?? '',
        lenTolerancePlus: job.lenTolerancePlus ?? '',
        lenToleranceMinus: job.lenToleranceMinus ?? '',
        widTolerancePlus: job.widTolerancePlus ?? '',
        widToleranceMinus: job.widToleranceMinus ?? '',
        surfaceFinish: job.surfaceFinish || '',
        gradeOverride: job.gradeOverride || '',
        certRequirements: job.certRequirements || [],
        specNotes: job.specNotes || '',
      })

      // If job is already SCHEDULED, load existing plan for editing
      if (job.status === 'SCHEDULED') {
        loadExistingPlan()
      }
      return () => { current = false }
    }
  }, [job, open])

  const loadExistingPlan = async () => {
    if (!job) return
    try {
      const plan = await getJobPlan(job.id)
      if (plan.exists && plan.operations.length > 0) {
        // Populate form from dispatch job
        const dj = plan.dispatchJob
        if (dj) {
          if (dj.division) setDivision(dj.division)
          if (dj.locationId) setLocationId(dj.locationId)
          setShipFromLocationId(dj.shipFromLocationId || '')
          if (dj.dueDate) setDueDate(dj.dueDate.split('T')[0])
          if (dj.materialCode && dj.materialCode !== 'N/A') setMaterialCode(dj.materialCode)
          if (dj.commodity) setCommodity(dj.commodity)
          if (dj.thickness) setThickness(String(dj.thickness))
          if (dj.form) setForm(dj.form)
          if (dj.grade) setGrade(dj.grade)
          if (dj.widthIn) setWidthIn(String(dj.widthIn))
          if (dj.lengthIn) setLengthIn(String(dj.lengthIn))
        }
        // Populate operations from existing routing
        const existingOps = plan.operations.map((op) => ({
          id: Date.now() + op.sequence,
          workCenterType: op.requiredWorkCenterType || '',
          workCenterId: op.assignedWorkCenterId || '',
          // A step done somewhere other than the job's first location keeps its own location.
          locationId: op.locationId && op.locationId !== dj?.locationId ? op.locationId : '',
          name: op.name || '',
          skillLevel: op.requiredSkillLevel || 'STANDARD',
          details: { qty: op.details?.qty ?? '', lengthIn: op.details?.lengthIn ?? '', widthIn: op.details?.widthIn ?? '', tolerance: op.details?.tolerance || '', notes: op.details?.notes || '' },
          // Minutes a planner typed are kept; a standard estimate is worked out again from the step as it stands.
          ownMinutes: op.estimateSource === 'PLANNER' && op.estimatedMinutes ? String(op.estimatedMinutes) : '',
        }))
        setOperations(existingOps)
      }
    } catch (err) {
      console.error('Failed to load existing plan:', err)
      // Non-fatal — user can still build a new plan
    }
  }

  const loadData = async () => {
    try {
      const [types, locs, divs] = await Promise.all([
        getWorkCenterTypes(true),
        getLocations(),
        getDivisions(),
      ])
      setWorkCenterTypes(types || [])
      setLocations(locs || [])
      setDivisions(divs || [])
      // The branch the order was taken for, not simply the first one in the list: a job planned at
      // another branch never reaches this branch's shop floor or its Run Dispatch. A plan already on
      // file keeps its own branch (loadExistingPlan); a job in Planned with no steps gets the default too.
      if (locs && locs.length > 0) {
        const branch = defaultBranch(job, locs, user?.homeLocationId)
        setLocationId((was) => was || branch)
      }
    } catch (err) {
      console.error('Failed to load planning data:', err)
      setError('Failed to load work center types. Make sure the server is running.')
    }
  }

  // The machines of the branch the job is planned at, asked for by that branch. Asking for every machine
  // returned only the branch picked in the top bar, so planning at any other branch showed no machines
  // (owner, 2026-12-05: "Plan Job isn't loading work centers in the dropdowns"). The server answers for any
  // branch the person may work at, whichever branch the top bar shows.
  useEffect(() => {
    if (!open) return undefined
    let current = true
    getWorkCenters(locationId || undefined)
      .then((wcs) => { if (current) setWorkCenters(wcs || []) })
      .catch(() => { if (current) { setWorkCenters([]); setError('The machines of this location could not be loaded. Refresh and try again.') } })
    return () => { current = false }
  }, [locationId, open])

  // The machines of each other location a step is done at, loaded once per location.
  const stepLocations = [...new Set(operations.map((op) => op.locationId).filter((id) => id && id !== locationId))]
  useEffect(() => {
    if (!open) return undefined
    let current = true
    for (const id of stepLocations) {
      if (otherMachines[id]) continue
      getWorkCenters(id)
        .then((wcs) => { if (current) setOtherMachines((was) => ({ ...was, [id]: wcs || [] })) })
        .catch(() => { if (current) setOtherMachines((was) => ({ ...was, [id]: [] })) })
    }
    return () => { current = false }
  }, [open, stepLocations.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps

  // The machines of a type at the location a step is done at (the job's location unless the step names its own).
  // A machine at another location is not offered.
  const getWorkCentersForType = (wcType, at = '') => {
    const where = at || locationId
    const pool = at && at !== locationId ? (otherMachines[at] || []) : workCenters
    return pool.filter((wc) => {
      const matchesType = !wcType || wc.workCenterType === wcType
      return matchesType && wc.isOnline !== false && (!where || !wc.locationId || wc.locationId === where)
    })
  }
  const locationName = (id) => { const l = locations.find((x) => x.id === id); return l ? (l.name || l.code || l.id) : '' }

  // The questions a step asks depend on its kind of work: a saw asks a cut length, a slitter a slit width.
  const labelsFor = (typeId, name = '') => {
    const type = workCenterTypes.find((t) => t.id === typeId)
    return stepFieldLabels([typeId, type?.label, name].filter(Boolean).join(' '))
  }
  const updateDetail = (id, field, value) => {
    setOperations((prev) => prev.map((op) => (op.id === id ? { ...op, details: { ...(op.details || {}), [field]: value } } : op)))
  }

  // The steps are timed again a moment after anything that changes a time: the kind of work, the pieces, the size
  // (the step's own length and width, and the job's), the tolerance, the material or a planner's own minutes.
  // Until 2026-12-11 a size change did not re-time anything (owner: "I increase size of the pieces the run time doesn't change").
  const timedKey = JSON.stringify([operations.map((op) => [op.workCenterType, op.details?.qty, op.details?.lengthIn, op.details?.widthIn, op.details?.tolerance, op.ownMinutes]), grade, thickness, widthIn, lengthIn, division])
  useEffect(() => {
    if (!open || !job?.id || operations.length === 0) { setEstimate(null); return undefined }
    const stop = new AbortController()
    const timer = setTimeout(() => {
      estimateJobPlan(job.id, {
        operations: estimateRequest(operations, (op) => detailsToSend(op.details, labelsFor(op.workCenterType, op.name))),
        grade: grade || undefined, thickness: thickness ? parseFloat(thickness) : undefined, division,
        widthIn: widthIn ? parseFloat(widthIn) : undefined, lengthIn: lengthIn ? parseFloat(lengthIn) : undefined,
      }, { signal: stop.signal })
        .then((d) => setEstimate({ ...d, key: timedKey }))
        .catch((err) => { if (err?.name !== 'AbortError') setEstimate(null) })
    }, 350)
    return () => { clearTimeout(timer); stop.abort() }
  }, [open, job?.id, timedKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const addOperation = () => {
    setOperations((prev) => [
      ...prev,
      {
        id: Date.now(),
        workCenterType: '',
        workCenterId: '',
        name: '',
        skillLevel: 'STANDARD',
        details: startingDetails(onFile, labelsFor('')),
      },
    ])
  }

  const removeOperation = (id) => {
    setOperations((prev) => prev.filter((op) => op.id !== id))
  }

  const updateOperation = (id, field, value) => {
    setOperations((prev) =>
      prev.map((op) => {
        if (op.id !== id) return op
        const updated = { ...op, [field]: value }
        // Auto-generate name and reset work center when type changes
        if (field === 'workCenterType' && value) {
          const type = workCenterTypes.find((t) => t.id === value)
          if (type && !op.name) {
            updated.name = type.label
          }
          // Auto-select work center if only one matches
          const matching = getWorkCentersForType(value, op.locationId)
          if (matching.length === 1) {
            updated.workCenterId = matching[0].id
          } else {
            updated.workCenterId = ''
          }
        }
        // A step moved to another location loses a machine picked at the old one.
        if (field === 'locationId') updated.workCenterId = ''
        return updated
      })
    )
  }

  const moveOperation = (idx, direction) => {
    if (
      (direction === -1 && idx === 0) ||
      (direction === 1 && idx === operations.length - 1)
    ) {
      return
    }
    const newOps = [...operations]
    const temp = newOps[idx]
    newOps[idx] = newOps[idx + direction]
    newOps[idx + direction] = temp
    setOperations(newOps)
  }

  const handleSave = async () => {
    // Validate
    if (operations.length === 0) {
      setError('Add at least one routing operation')
      return
    }
    const invalidOps = operations.filter((op) => !op.workCenterType)
    if (invalidOps.length > 0) {
      setError('All operations must have a work center type selected')
      return
    }

    setLoading(true)
    setError(null)

    try {
      const planData = {
        operations: operations.map((op) => ({
          workCenterType: op.workCenterType,
          workCenterId: op.workCenterId || undefined,
          // The location the step is done at; none: the job's location.
          locationId: op.locationId || undefined,
          name: op.name || `${op.workCenterType} Operation`,
          skillLevel: op.skillLevel || 'STANDARD',
          details: detailsToSend(op.details, labelsFor(op.workCenterType, op.name)),
          // The planner's own minutes for the step; none: the standard from its recipe.
          estimatedMinutes: ownMinutes(op.ownMinutes),
        })),
        division,
        dueDate: dueDate ? new Date(dueDate).toISOString() : undefined,
        materialCode: materialCode || undefined,
        commodity,
        // A thickness that was not typed is not sent: the server uses the order line's, and assumes nothing.
        thickness: thickness ? parseFloat(thickness) : undefined,
        form,
        grade: grade || undefined,
        widthIn: widthIn ? parseFloat(widthIn) : undefined,
        lengthIn: lengthIn ? parseFloat(lengthIn) : undefined,
        locationId,
        shipFromLocationId: shipFromLocationId || undefined,
        // Spec overrides
        ...jobSpecs,
      }

      await onSave(job.id, planData)
    } catch (err) {
      setError(err.message || 'Failed to plan job')
    } finally {
      setLoading(false)
    }
  }

  // Quick-add common routing templates
  const addTemplate = (templateOps) => {
    const newOps = templateOps.map((op, i) => {
      // The template's kind of work as this company's own work center type.
      const typeId = op.typeId || ''
      const matching = typeId ? getWorkCentersForType(typeId).filter((wc) => !locationId || wc.locationId === locationId) : []
      return {
        id: Date.now() + i,
        workCenterType: typeId,
        workCenterId: matching.length === 1 ? matching[0].id : '',
        name: op.name,
        skillLevel: op.skill || 'STANDARD',
        details: startingDetails(onFile, labelsFor(typeId, op.name)),
      }
    })
    setOperations(newOps)
  }

  const ROUTING_TEMPLATES = [
    {
      label: 'Saw → Deburr → Pack',
      ops: [
        { type: 'SAW', name: 'Cut to Size' },
        { type: 'DEBURR', name: 'Deburr Edges' },
        { type: 'PACKOUT', name: 'Pack & Ship' },
      ],
    },
    {
      label: 'Shear → Pack',
      ops: [
        { type: 'SHEAR', name: 'Shear to Size' },
        { type: 'PACKOUT', name: 'Pack & Ship' },
      ],
    },
    {
      label: 'Waterjet → Deburr → Pack',
      ops: [
        { type: 'WATERJET', name: 'Waterjet Cut', skill: 'EXPERT' },
        { type: 'DEBURR', name: 'Deburr & Finish' },
        { type: 'PACKOUT', name: 'Pack & Label' },
      ],
    },
    {
      label: 'Slitter → Pack',
      ops: [
        { type: 'SLITTER', name: 'Slit Coil' },
        { type: 'PACKOUT', name: 'Pack & Ship' },
      ],
    },
    {
      label: 'CTL → Leveler → Pack',
      ops: [
        { type: 'CTL_LINE', name: 'Cut to Length' },
        { type: 'LEVELER', name: 'Level Sheets' },
        { type: 'PACKOUT', name: 'Pack & Ship' },
      ],
    },
    {
      label: 'Plasma → Deburr → Pack',
      ops: [
        { type: 'PLASMA', name: 'Plasma Cut', skill: 'EXPERT' },
        { type: 'DEBURR', name: 'Deburr Edges' },
        { type: 'PACKOUT', name: 'Pack & Ship' },
      ],
    },
    {
      label: 'Laser → Bend → Pack',
      ops: [
        { type: 'LASER', name: 'Laser Cut', skill: 'EXPERT' },
        { type: 'BEND', name: 'Press Brake Bend' },
        { type: 'PACKOUT', name: 'Pack & Ship' },
      ],
    },
  ]
  // Each template with this company's own work center types; one that needs a kind of work the
  // company has no type for is not offered (it used to be offered and then refused on save).
  const templates = ROUTING_TEMPLATES.map((tpl) => usableTemplate(tpl, workCenterTypes, (typeId) => workCenters.some((wc) => wc.workCenterType === typeId && (!locationId || wc.locationId === locationId))))

  // The locations the plan visits, in order, when it crosses locations: "Route: Phoenix → Tucson · ships from Phoenix".
  const route = []
  for (const op of operations) { const at = op.locationId || locationId; if (at && route[route.length - 1] !== at) route.push(at) }
  const shipsFrom = shipFromLocationId || route[route.length - 1]
  const routeSummary = route.length > 1 || (shipsFrom && shipsFrom !== route[route.length - 1])
    ? `Route: ${route.map(locationName).join(' → ')}${shipsFrom ? ` · ships from ${locationName(shipsFrom)}` : ''}`
    : ''

  if (!job) return null

  // A job in Planned with no steps (it could be dragged there until 2026-12-03) is planned for the first time.
  const isReplan = job.status === 'SCHEDULED' && job.planSteps?.length !== 0

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <JobIcon color="primary" />
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6" component="span">
            {isReplan ? 'Edit Plan' : 'Plan Job'}: {job.jobNumber}
          </Typography>
          <Typography variant="body2" color="text.secondary" component="div">
            {job.customerName} — {job.material || job.processingType || 'No material specified'}
          </Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose} size="small">
          <CloseIcon />
        </IconButton>
      </DialogTitle>

      <DialogContent dividers>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}

        {/* Job Details Section */}
        <Typography variant="subtitle2" color="text.secondary" gutterBottom sx={{ mt: 1 }}>
          Material & Location
        </Typography>
        <Stack direction="row" spacing={2} sx={{ mb: 2 }}>
          <TextField
            label="Material Code"
            value={materialCode}
            onChange={(e) => setMaterialCode(e.target.value)}
            size="small"
            fullWidth
            placeholder="e.g., A36-PL-0.5x48x96"
          />
          <TextField
            label="Thick (in)"
            type="number"
            value={thickness}
            onChange={(e) => setThickness(e.target.value)}
            size="small"
            sx={{ width: 160, flexShrink: 0 }}
            inputProps={{ step: 0.001, min: 0, 'data-testid': 'plan-thickness' }}
          />
          <TextField
            label="Width (in)"
            type="number"
            value={widthIn}
            onChange={(e) => setWidthIn(e.target.value)}
            size="small"
            sx={{ width: 140, flexShrink: 0 }}
            inputProps={{ step: 0.001, min: 0, 'data-testid': 'plan-width' }}
          />
          <TextField
            label="Length (in)"
            type="number"
            value={lengthIn}
            onChange={(e) => setLengthIn(e.target.value)}
            size="small"
            sx={{ width: 140, flexShrink: 0 }}
            inputProps={{ step: 0.001, min: 0, 'data-testid': 'plan-length' }}
          />
          <TextField
            label="Grade"
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
            size="small"
            sx={{ width: 140 }}
            placeholder="e.g., A36"
          />
        </Stack>

        {onFile && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: -1, mb: 2 }} data-testid="plan-filled-from">
            {filledFromText(onFile.from) || 'Nothing about this material is on file yet, so type the thickness, size and grade here.'}
            {onFile.orderedQty ? ` Ordered: ${Number(onFile.orderedQty).toLocaleString()} ${onFile.orderedUnit || ''}.` : ''}
          </Typography>
        )}
        <Stack direction="row" spacing={2} sx={{ mb: 3 }}>
          <SearchableTextField
            label="Division"
            value={division}
            onChange={(e) => {
              setDivision(e.target.value)
              setCommodity(e.target.value)
            }}
            size="small"
            sx={{ minWidth: 140 }}
          >
            {divisions.map((d) => (
              <MenuItem key={d.id} value={d.id}>
                {d.label}
              </MenuItem>
            ))}
            {divisions.length === 0 && (
              <MenuItem value="METALS">Metals</MenuItem>
            )}
          </SearchableTextField>
          <TextField
            select
            label="Form"
            value={form}
            onChange={(e) => setForm(e.target.value)}
            size="small"
            sx={{ minWidth: 140 }}
          >
            {['PLATE', 'SHEET', 'BAR', 'COIL', 'TUBE', 'ANGLE', 'BEAM'].map((f) => (
              <MenuItem key={f} value={f}>{f}</MenuItem>
            ))}
          </TextField>
          <SearchableTextField
            label="Location"
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            size="small"
            sx={{ minWidth: 160 }}
            SelectProps={{ SelectDisplayProps: { 'data-testid': 'plan-branch' } }}
          >
            {locations.map((loc) => (
              <MenuItem key={loc.id} value={loc.id}>
                {loc.name || loc.code || loc.id}
              </MenuItem>
            ))}
            {locations.length === 0 && (
              <MenuItem value="" disabled>No locations available</MenuItem>
            )}
          </SearchableTextField>
          <SearchableTextField
            label="Ships from"
            value={shipFromLocationId}
            onChange={(e) => setShipFromLocationId(e.target.value)}
            size="small"
            sx={{ minWidth: 170 }}
            helperText={shipFromLocationId ? 'The finished job is transferred here' : ''}
            SelectProps={{ SelectDisplayProps: { 'data-testid': 'plan-ship-from' } }}
          >
            <MenuItem value=""><em>Where its last step is done</em></MenuItem>
            {locations.map((loc) => (
              <MenuItem key={loc.id} value={loc.id}>{loc.name || loc.code || loc.id}</MenuItem>
            ))}
          </SearchableTextField>
          <TextField
            label="Due Date"
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            size="small"
            InputLabelProps={{ shrink: true }}
            sx={{ minWidth: 160 }}
          />
        </Stack>

        {/* Spec Overrides Section */}
        <Box sx={{ mb: 3 }}>
          <SpecOverridePanel
            specs={jobSpecs}
            onChange={setJobSpecs}
            inheritedFrom={job?.orderId ? 'order' : null}
            compact={true}
          />
        </Box>

        <Divider sx={{ mb: 2 }} />
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <RoutingIcon color="primary" />
            <Typography variant="subtitle1" fontWeight={600}>
              Routing Operations
            </Typography>
            <Chip label={`${operations.length} steps`} size="small" color="primary" variant="outlined" />
            {estimate && estimate.key === timedKey && totalText(estimate) && (
              <Tooltip title="The time of every step added up: set-up and run. It is what the master schedule plans this job with. Waiting between steps is not counted.">
                <Chip icon={<ScheduleIcon />} label={totalText(estimate)} size="small" color="primary" data-testid="plan-total-time" />
              </Tooltip>
            )}
            {routeSummary && (
              <Typography variant="caption" color="text.secondary" data-testid="plan-route">{routeSummary}</Typography>
            )}
          </Box>
          <Button
            startIcon={<AddIcon />}
            onClick={addOperation}
            size="small"
            variant="outlined"
          >
            Add Step
          </Button>
        </Box>

        {/* Quick Templates */}
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mb: 2 }}>
          <Typography variant="caption" color="text.secondary" sx={{ mr: 1, alignSelf: 'center' }}>
            Templates:
          </Typography>
          {templates.filter((tpl) => tpl.missing.length === 0).map((tpl) => (
            <Chip
              key={tpl.label}
              label={tpl.label}
              size="small"
              variant="outlined"
              onClick={() => addTemplate(tpl.ops)}
              sx={{ cursor: 'pointer', '&:hover': { backgroundColor: 'action.hover' } }}
            />
          ))}
          {workCenterTypes.length > 0 && templates.every((tpl) => tpl.missing.length > 0) && (
            <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }} data-testid="no-templates">
              None fit your work center types. Use Add Step and pick a type.
            </Typography>
          )}
        </Box>

        {/* Operations List */}
        {operations.length === 0 ? (
          <Paper
            variant="outlined"
            sx={{
              p: 4,
              textAlign: 'center',
              color: 'text.disabled',
              borderStyle: 'dashed',
            }}
          >
            <MachineIcon sx={{ fontSize: 40, mb: 1, opacity: 0.5 }} />
            <Typography variant="body2">
              No routing operations yet. Click "Add Step" or select a template above.
            </Typography>
          </Paper>
        ) : (
          <List dense disablePadding>
            {operations.map((op, idx) => (
              <ListItem
                key={op.id}
                sx={{
                  border: '1px solid',
                  borderColor: 'divider',
                  borderRadius: 1,
                  mb: 1,
                  backgroundColor: 'background.paper',
                }}
              >
                <ListItemIcon sx={{ minWidth: 36 }}>
                  <Chip
                    label={idx + 1}
                    size="small"
                    color="primary"
                    sx={{ fontWeight: 700, width: 28, height: 28 }}
                  />
                </ListItemIcon>
                <ListItemText
                  disableTypography
                  primary={
                    <Stack spacing={1.25} sx={{ pr: 12, py: 0.5 }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <SearchableTextField
                        label="Work Center Type"
                        value={op.workCenterType}
                        onChange={(e) => updateOperation(op.id, 'workCenterType', e.target.value)}
                        size="small"
                        sx={{ minWidth: 160 }}
                        required
                      >
                        {workCenterTypes.map((type) => (
                          <MenuItem key={type.id} value={type.id}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                              <Box
                                sx={{
                                  width: 12,
                                  height: 12,
                                  borderRadius: '50%',
                                  backgroundColor: type.color,
                                }}
                              />
                              {type.label}
                            </Box>
                          </MenuItem>
                        ))}
                      </SearchableTextField>
                      <SearchableTextField
                        label="Work Center"
                        value={op.workCenterId || ''}
                        onChange={(e) => updateOperation(op.id, 'workCenterId', e.target.value)}
                        size="small"
                        sx={{ minWidth: 180 }}
                        disabled={!op.workCenterType}
                        helperText={op.workCenterType && getWorkCentersForType(op.workCenterType, op.locationId).length === 0 ? 'No machine of this type at this location' : ''}
                      >
                        <MenuItem value="">
                          <em>Auto-assign</em>
                        </MenuItem>
                        {getWorkCentersForType(op.workCenterType, op.locationId).map((wc) => (
                          <MenuItem key={wc.id} value={wc.id}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                              <MachineIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                              {wc.name} ({wc.code})
                              {wc.location?.name && (
                                <Typography variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
                                  — {wc.location.name}
                                </Typography>
                              )}
                            </Box>
                          </MenuItem>
                        ))}
                      </SearchableTextField>
                      <SearchableTextField
                        label="Done at"
                        value={op.locationId || ''}
                        onChange={(e) => updateOperation(op.id, 'locationId', e.target.value)}
                        size="small"
                        sx={{ minWidth: 150 }}
                        helperText={op.locationId && op.locationId !== locationId ? 'The job is transferred there' : ''}
                        SelectProps={{ SelectDisplayProps: { 'data-testid': `plan-step-location-${idx + 1}` } }}
                      >
                        <MenuItem value=""><em>{locationName(locationId) || 'Job location'}</em></MenuItem>
                        {locations.filter((l) => l.id !== locationId).map((loc) => (
                          <MenuItem key={loc.id} value={loc.id}>{loc.name || loc.code || loc.id}</MenuItem>
                        ))}
                      </SearchableTextField>
                      <TextField
                        label="Operation Name"
                        value={op.name}
                        onChange={(e) => updateOperation(op.id, 'name', e.target.value)}
                        size="small"
                        sx={{ minWidth: 150, flex: 1 }}
                        placeholder="e.g., Cut to Size"
                      />
                      <TextField
                        select
                        label="Skill Level"
                        value={op.skillLevel}
                        onChange={(e) => updateOperation(op.id, 'skillLevel', e.target.value)}
                        size="small"
                        sx={{ minWidth: 110 }}
                      >
                        {SKILL_LEVELS.map((sl) => (
                          <MenuItem key={sl.value} value={sl.value}>
                            {sl.label}
                          </MenuItem>
                        ))}
                      </TextField>
                    </Stack>
                    {(() => {
                      const labels = labelsFor(op.workCenterType, op.name)
                      const d = op.details || {}
                      const number = (field, label, width, step) => (
                        <TextField label={label} type="number" value={d[field] ?? ''} onChange={(e) => updateDetail(op.id, field, e.target.value)}
                          size="small" sx={{ width }} inputProps={{ min: 0, step, 'data-testid': `step-${field}` }} />
                      )
                      // The step's time: the standard from its recipe, shown with where it comes from, and a box for the
                      // planner's own minutes, which then win and are kept.
                      const timed = estimate && estimate.key === timedKey ? estimate.steps?.[idx] : null
                      const own = ownMinutes(op.ownMinutes)
                      return (
                        <>
                        <Stack direction="row" spacing={1} alignItems="flex-start" data-testid="step-details">
                          {number('qty', labels.qty, 130, 1)}
                          {labels.length && number('lengthIn', labels.length, 150, 0.001)}
                          {labels.width && number('widthIn', labels.width, 150, 0.001)}
                          <TextField label="Tolerance" value={d.tolerance || ''} onChange={(e) => updateDetail(op.id, 'tolerance', e.target.value)}
                            size="small" sx={{ width: 130 }} placeholder="+/- 1/16" inputProps={{ maxLength: 60, 'data-testid': 'step-tolerance' }} />
                          <TextField label="Instructions for this step" value={d.notes || ''} onChange={(e) => updateDetail(op.id, 'notes', e.target.value)}
                            size="small" sx={{ flex: 1, minWidth: 180 }} helperText={labels.hint} inputProps={{ maxLength: 500, 'data-testid': 'step-notes' }} />
                        </Stack>
                        {op.workCenterType && (
                          <Stack direction="row" spacing={1} alignItems="center" data-testid="step-time">
                            <TextField label="Your minutes" type="number" value={op.ownMinutes ?? ''} onChange={(e) => updateOperation(op.id, 'ownMinutes', e.target.value)}
                              size="small" sx={{ width: 130 }} placeholder={timed?.standard ? String(timed.standard.minutes) : ''} InputLabelProps={{ shrink: true }}
                              error={String(op.ownMinutes ?? '').trim() !== '' && own === undefined}
                              inputProps={{ min: 1, max: 10000, step: 1, 'data-testid': 'step-minutes', 'aria-label': `Your minutes for step ${idx + 1}` }} />
                            <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }} data-testid="step-estimate">
                              {String(op.ownMinutes ?? '').trim() !== '' && own === undefined
                                ? 'Enter whole minutes from 1 to 10,000, or leave it empty to use the standard.'
                                : timed
                                  ? `${own ? `Planned at your ${minutesText(own)}. ` : ''}${standardText(timed.standard)}${own ? '' : ' Type your own minutes to plan this step differently.'}`
                                  : 'Working out the time...'}
                            </Typography>
                          </Stack>
                        )}
                        </>
                      )
                    })()}
                    </Stack>
                  }
                />
                <ListItemSecondaryAction>
                  <Tooltip title="Move up">
                    <span>
                      <IconButton aria-label="Move up"
                        size="small"
                        onClick={() => moveOperation(idx, -1)}
                        disabled={idx === 0}
                      >
                        <UpIcon fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                  <Tooltip title="Move down">
                    <span>
                      <IconButton aria-label="Move down"
                        size="small"
                        onClick={() => moveOperation(idx, 1)}
                        disabled={idx === operations.length - 1}
                      >
                        <DownIcon fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                  <Tooltip title="Remove">
                    <IconButton
                      size="small"
                      onClick={() => removeOperation(op.id)}
                      color="error"
                    >
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </ListItemSecondaryAction>
              </ListItem>
            ))}
          </List>
        )}
      </DialogContent>

      <DialogActions sx={{ p: 2, justifyContent: 'space-between' }}>
        <Typography variant="caption" color="text.secondary">
          {isReplan
            ? 'Updating will replace the existing routing and refresh the Shop Floor queue.'
            : 'Planning will move this job to "Planned Jobs" and populate the Shop Floor queue.'}
        </Typography>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={loading || operations.length === 0}
            startIcon={<ScheduleIcon />}
          >
            {loading ? (isReplan ? 'Updating...' : 'Planning...') : startAfter ? 'Plan and start' : (isReplan ? 'Update Plan' : 'Plan Job')}
          </Button>
        </Box>
      </DialogActions>
    </Dialog>
  )
}

export default JobPlanningDialog
