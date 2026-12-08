import { useState, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import client from '../../api/client'
import {
  Box,
  Typography,
  Button,
  Paper,
  Stack,
  TextField,
  MenuItem,
  Grid,
  Avatar,
  Alert,
  CircularProgress,
  Autocomplete,
  Divider,
  Card,
  CardContent,
  Chip,
} from '@mui/material'
import {
  ArrowBack as BackIcon,
  Save as SaveIcon,
  Assignment as WorkOrderIcon,
  Inventory as CoilIcon,
  ContentCut as SlitIcon,
  Straighten as CTLIcon,
} from '@mui/icons-material'
import { createWorkOrder, getUnits } from '../../api'
import { stockTitle, stockDetail, stockSize, stockNumber, stockMatches, stockOnHandLb, canBeCut, mergeStock } from './sourceStock'

// A long list is slow to open, so it shows this many rows and the person types to narrow it.
const SHOWN = 100

const WO_TYPES = [
  { value: 'SLIT', label: 'Slitting', icon: SlitIcon },
  { value: 'CTL', label: 'Cut-to-Length', icon: CTLIcon },
  { value: 'BLANK', label: 'Blanking', icon: CTLIcon },
  { value: 'LEVELCUT', label: 'Level Cut', icon: CTLIcon },
  { value: 'MULTIBLANKING', label: 'Multi-Blanking', icon: CTLIcon },
  { value: 'SHEAR', label: 'Shearing', icon: CTLIcon },
]

const PRIORITIES = [
  { value: 1, label: 'Critical', color: 'error' },
  { value: 2, label: 'High', color: 'warning' },
  { value: 3, label: 'Normal', color: 'primary' },
  { value: 4, label: 'Low', color: 'default' },
]

export default function WorkOrderCreatePage() {
  const navigate = useNavigate()
  // Opened from a job: the work order is raised for that job, so the job shows what it used and made.
  const [params] = useSearchParams()
  const jobId = params.get('jobId') || ''
  const [forJob, setForJob] = useState(null)
  useEffect(() => {
    if (!jobId) return
    client.get(`/jobs/${jobId}`).then((r) => setForJob(r.data)).catch(() => setForJob(null))
  }, [jobId])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(false)
  
  // Form state
  const [formData, setFormData] = useState({
    woType: 'SLIT',
    sourceCoilId: '',
    priority: 3,
    scheduledDate: '',
    notes: '',
    slitPattern: [],
  })
  
  // Coils for selection
  const [coils, setCoils] = useState([])
  const [coilsLoading, setCoilsLoading] = useState(true)
  const [selectedCoil, setSelectedCoil] = useState(null)

  // Stock that can be cut: free stock, and stock reserved for an order (it is cut for that order).
  // The server refuses the rest, so it is not offered. Asked once, then narrowed as the person types.
  useEffect(() => {
    let live = true
    async function loadCoils() {
      try {
        setCoilsLoading(true)
        const lists = await Promise.all(['AVAILABLE', 'ALLOCATED'].map((status) => getUnits({ status, limit: 500 })))
        const all = lists.flatMap((data) => (Array.isArray(data) ? data : (data?.coils || data?.data || [])))
        if (live) setCoils(all.filter(canBeCut))
      } catch (err) {
        console.error('Failed to load stock:', err)
        if (live) setError(err.response?.data?.error || 'The stock list could not be loaded. Reload the page to try again.')
      } finally {
        if (live) setCoilsLoading(false)
      }
    }
    loadCoils()
    return () => { live = false }
  }, [])

  // The first list holds the newest 500 of each kind. Typing also asks the server, so a piece further back is
  // found too (2026-11-26: thousands of stock items). What comes back is added to the list.
  const [typed, setTyped] = useState('')
  useEffect(() => {
    const words = typed.trim()
    if (words.length < 2) return undefined
    let live = true
    const timer = setTimeout(async () => {
      try {
        const lists = await Promise.all(['AVAILABLE', 'ALLOCATED'].map((status) => getUnits({ status, search: words, limit: 200 })))
        const found = lists.flatMap((data) => (Array.isArray(data) ? data : (data?.coils || data?.data || []))).filter(canBeCut)
        if (live && found.length) setCoils((have) => mergeStock(have, found))
      } catch (err) {
        console.error('Stock search failed:', err)
      }
    }, 300)
    return () => { live = false; clearTimeout(timer) }
  }, [typed])

  const handleChange = (field) => (event) => {
    setFormData({ ...formData, [field]: event.target.value })
  }

  const handleCoilSelect = (event, coil) => {
    setSelectedCoil(coil)
    if (coil) {
      setFormData({ ...formData, sourceCoilId: coil.id })
    } else {
      setFormData({ ...formData, sourceCoilId: '' })
    }
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    
    if (!formData.sourceCoilId) {
      setError('Choose the material to cut')
      return
    }
    
    setLoading(true)
    setError(null)
    
    try {
      const payload = {
        woType: formData.woType,
        sourceCoilId: formData.sourceCoilId,
        priority: formData.priority,
        scheduledDate: formData.scheduledDate ? new Date(formData.scheduledDate).toISOString() : null,
        notes: formData.notes || null,
        slitPattern: formData.slitPattern.length > 0 ? formData.slitPattern : null,
        ...(jobId && { jobId }),
      }
      
      const created = await createWorkOrder(payload)
      setSuccess(created?.job?.jobNumber ? (created.jobMade ? `Work order created. Job ${created.job.jobNumber} is on the Order Board to be planned.` : `Work order created for job ${created.job.jobNumber}.`) : 'Work order created.')
      
      // Navigate to the new work order after a brief delay
      setTimeout(() => {
        navigate(`/work-orders/${created.id}`)
      }, 1500)
    } catch (err) {
      console.error('Failed to create work order:', err)
      setError(err.response?.data?.error || err.message || 'Failed to create work order')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Box>
      {/* Page Header */}
      <Box sx={{ mb: 3, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <Button
            startIcon={<BackIcon />}
            onClick={() => navigate('/work-orders')}
            sx={{ mr: 1 }}
          >
            Back
          </Button>
          <Avatar sx={{ width: 48, height: 48, bgcolor: 'primary.main' }}>
            <WorkOrderIcon />
          </Avatar>
          <Box>
            <Typography component="h1" variant="h4" fontWeight={700}>
              Create Work Order
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Create a new production work order
            </Typography>
          </Box>
        </Box>
      </Box>

      {!jobId && (
        <Alert severity="info" sx={{ mb: 3 }} data-testid="wo-makes-job">
          Saving this makes a job on the Order Board, so the work can be planned and run on the Shop Floor. Work for an order line that already has a job joins that job.
        </Alert>
      )}
      {jobId && (
        <Alert severity="info" sx={{ mb: 3 }}>
          This work order is for job {forJob?.jobNumber || ''}. What it uses, makes and scraps will show on the job.
        </Alert>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 3 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {success && (
        <Alert severity="success" sx={{ mb: 3 }}>
          {success} Opening it now...
        </Alert>
      )}

      <form onSubmit={handleSubmit}>
        <Grid container spacing={3}>
          {/* Left Column - Work Order Details */}
          <Grid item xs={12} md={8}>
            <Paper sx={{ p: 3, borderRadius: 2 }}>
              <Typography variant="h6" fontWeight={600} gutterBottom>
                Work Order Details
              </Typography>
              <Divider sx={{ mb: 3 }} />

              <Grid container spacing={3}>
                {/* Work Order Type */}
                <Grid item xs={12} sm={6}>
                  <TextField
                    select
                    fullWidth
                    label="Work Order Type"
                    value={formData.woType}
                    onChange={handleChange('woType')}
                    required
                  >
                    {WO_TYPES.map((type) => (
                      <MenuItem key={type.value} value={type.value}>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <type.icon fontSize="small" />
                          <span>{type.label}</span>
                        </Stack>
                      </MenuItem>
                    ))}
                  </TextField>
                </Grid>

                {/* Priority */}
                <Grid item xs={12} sm={6}>
                  <TextField
                    select
                    fullWidth
                    label="Priority"
                    value={formData.priority}
                    onChange={handleChange('priority')}
                  >
                    {PRIORITIES.map((p) => (
                      <MenuItem key={p.value} value={p.value}>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Chip label={p.label} size="small" color={p.color} sx={{ minWidth: 70 }} />
                        </Stack>
                      </MenuItem>
                    ))}
                  </TextField>
                </Grid>

                {/* Source material */}
                <Grid item xs={12}>
                  <Autocomplete
                    options={coils}
                    value={selectedCoil}
                    onChange={handleCoilSelect}
                    onInputChange={(event, value, reason) => { if (reason === 'input') setTyped(value) }}
                    loading={coilsLoading}
                    openOnFocus
                    autoHighlight
                    isOptionEqualToValue={(a, b) => a.id === b.id}
                    getOptionLabel={(item) => stockTitle(item)}
                    filterOptions={(options, state) => options.filter((item) => stockMatches(item, state.inputValue)).slice(0, SHOWN)}
                    loadingText="Loading stock..."
                    noOptionsText={coils.length === 0
                      ? 'No stock is free to cut at the location chosen at the top of the page. Choose another location, or receive stock first.'
                      : 'Nothing matches. Try the stock number, material, grade, form (plate, sheet, coil) or a size.'}
                    ListboxProps={{ 'data-testid': 'wo-source-list', style: { maxHeight: 420 } }}
                    renderOption={(props, item) => (
                      <li {...props} key={item.id}>
                        <Stack spacing={0.25}>
                          <Typography variant="body2" fontWeight={600}>{stockTitle(item)}</Typography>
                          <Typography variant="caption" color="text.secondary">{stockDetail(item)}</Typography>
                        </Stack>
                      </li>
                    )}
                    renderInput={(params) => (
                      <TextField
                        {...params}
                        label="Source material"
                        required
                        placeholder="Click to see stock, or type a number, material, grade or size"
                        helperText={coilsLoading ? 'Loading stock...' : `${coils.length.toLocaleString()} stock ${coils.length === 1 ? 'item' : 'items'} can be cut here. Every form is listed: coil, sheet, plate, bar and the rest.${coils.length > SHOWN ? ` The list shows ${SHOWN} at a time, so type to narrow it.` : ''}`}
                        InputProps={{
                          ...params.InputProps,
                          startAdornment: (
                            <>
                              <CoilIcon color="action" sx={{ ml: 1, mr: 0.5 }} />
                              {params.InputProps.startAdornment}
                            </>
                          ),
                          endAdornment: (
                            <>
                              {coilsLoading ? <CircularProgress color="inherit" size={20} /> : null}
                              {params.InputProps.endAdornment}
                            </>
                          ),
                        }}
                      />
                    )}
                  />
                </Grid>

                {/* Scheduled Date */}
                <Grid item xs={12} sm={6}>
                  <TextField
                    fullWidth
                    label="Scheduled Date"
                    type="date"
                    value={formData.scheduledDate}
                    onChange={handleChange('scheduledDate')}
                    InputLabelProps={{ shrink: true }}
                  />
                </Grid>

                {/* Notes */}
                <Grid item xs={12}>
                  <TextField
                    fullWidth
                    label="Notes"
                    multiline
                    rows={3}
                    value={formData.notes}
                    onChange={handleChange('notes')}
                    placeholder="Add any special instructions or notes..."
                  />
                </Grid>
              </Grid>
            </Paper>
          </Grid>

          {/* Right Column - selected material and actions */}
          <Grid item xs={12} md={4}>
            {/* Selected material card */}
            {selectedCoil && (
              <Card sx={{ mb: 3, borderRadius: 2, border: '2px solid', borderColor: 'primary.main' }}>
                <CardContent>
                  <Stack direction="row" spacing={1} alignItems="center" mb={2}>
                    <CoilIcon color="primary" />
                    <Typography variant="h6" fontWeight={600}>
                      Selected material
                    </Typography>
                  </Stack>
                  <Divider sx={{ mb: 2 }} />
                  <Stack spacing={1.5}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                      <Typography variant="body2" color="text.secondary">Stock number</Typography>
                      <Typography variant="body2" fontWeight={600}>
                        {stockNumber(selectedCoil)}
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                      <Typography variant="body2" color="text.secondary">Material</Typography>
                      <Typography variant="body2" fontWeight={600}>
                        {selectedCoil.product?.name || selectedCoil.grade?.name || selectedCoil.grade?.code || 'Not recorded'}
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                      <Typography variant="body2" color="text.secondary">Dimensions</Typography>
                      <Typography variant="body2" fontWeight={600}>
                        {stockSize(selectedCoil) || 'Not recorded'}
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                      <Typography variant="body2" color="text.secondary">Weight</Typography>
                      <Typography variant="body2" fontWeight={600}>
                        {stockOnHandLb(selectedCoil) == null ? 'Not recorded' : `${Math.round(stockOnHandLb(selectedCoil)).toLocaleString()} lb on hand`}
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                      <Typography variant="body2" color="text.secondary">Location</Typography>
                      <Typography variant="body2" fontWeight={600}>
                        {selectedCoil.location?.name || 'Not recorded'}
                      </Typography>
                    </Box>
                  </Stack>
                </CardContent>
              </Card>
            )}

            {/* Submit Button */}
            <Button
              type="submit"
              variant="contained"
              size="large"
              fullWidth
              startIcon={loading ? <CircularProgress size={20} color="inherit" /> : <SaveIcon />}
              disabled={loading || !formData.sourceCoilId}
              sx={{ py: 1.5 }}
            >
              {loading ? 'Creating...' : 'Create Work Order'}
            </Button>
          </Grid>
        </Grid>
      </form>
    </Box>
  )
}
