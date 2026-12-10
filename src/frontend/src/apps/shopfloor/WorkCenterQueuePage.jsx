/**
 * Work Center Queue Page
 * Shows job operations queue for a specific work center with Start/Pause/Complete controls
 */

import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useParams, useSearchParams, useNavigate } from 'react-router-dom'
import {
  Box,
  Typography,
  Card,
  CardContent,
  Grid,
  FormControl,
  InputLabel,
  MenuItem,
  Avatar,
  Chip,
  Stack,
  Button,
  CircularProgress,
  Alert,
  IconButton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Paper,
  Divider,
  alpha,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  LinearProgress,
  Tooltip,
} from '@mui/material'
import {
  ArrowBack as BackIcon,
  PlayArrow as StartIcon,
  Pause as PauseIcon,
  CheckCircle as CompleteIcon,
  Refresh as RefreshIcon,
  AccessTime as TimeIcon,
  LocalFireDepartment as HotIcon,
  PushPin as PinIcon,
  Speed as RushIcon,
  Star as VipIcon,
  Schedule as ScheduleIcon,
  Person as PersonIcon,
  Inventory as MaterialIcon,
  Factory as FactoryIcon,
  Timer as TimerIcon,
} from '@mui/icons-material'
import { getQueue, getOperators } from '../../services/dispatchApi'
import { startOperation, pauseOperation, completeOperation } from '../../services/operationsApi'
import { activateOnKey } from '../../utils/activateOnKey'
import { ask, tell } from '../../utils/ask'
import { calendarDate } from '../../utils/calendarDate'
import { clockSeconds } from '../../pages/timeTrackingRules'
import { jobTitle, customerOf, orderOf, thicknessOf, branchLabel } from './queueLabels'
import ChangePlanButton from '../../components/jobs/ChangePlanButton'
import StepLights from '../../components/jobs/StepLights'
import JobFacility from '../../components/jobs/JobFacility'
import { SearchableSelect } from '../../components/common/SearchableSelect'

// Priority config
const PRIORITY_CONFIG = {
  VIP: { color: '#9c27b0', icon: VipIcon, label: 'VIP' },
  RUSH: { color: '#d32f2f', icon: RushIcon, label: 'RUSH' },
  HOT: { color: '#B45309', icon: HotIcon, label: 'HOT' },
  NORMAL: { color: '#666', icon: null, label: 'NORMAL' },
}

// Format time for display
function formatTime(seconds) {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (h > 0) return `${h}h ${m}m ${s}s`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

// Format due date
function formatDueDate(isoDate) {
  if (!isoDate) return '—'
  const date = new Date(isoDate)
  const now = new Date()
  const diffMs = date - now
  const diffHours = Math.round(diffMs / (1000 * 60 * 60))
  
  if (diffHours < 0) {
    return `${Math.abs(diffHours)}h overdue`
  }
  if (diffHours < 24) {
    return `${diffHours}h`
  }
  const diffDays = Math.round(diffHours / 24)
  return `${diffDays}d`
}

// Running timer component: the time already on the step plus the time since the open clock started.
function RunningTimer({ clock }) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [])

  return (
    <Typography variant="h4" fontWeight={700} color="success.main" sx={{ fontFamily: 'monospace' }} data-testid="running-clock">
      {formatTime(clockSeconds(clock, now))}
    </Typography>
  )
}

function WorkCenterQueuePage() {
  const { workCenterId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  // A machine belongs to one branch, so its queue needs no branch in the address; one that is given narrows it.
  const locationId = searchParams.get('locationId') || ''
  
  const [queueData, setQueueData] = useState(null)
  const [operators, setOperatorsState] = useState([])
  const [selectedOperator, setSelectedOperator] = useState('')
  const [selectedOperation, setSelectedOperation] = useState(null)
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const [error, setError] = useState(null)
  const [pauseDialogOpen, setPauseDialogOpen] = useState(false)
  const [pauseReason, setPauseReason] = useState('')
  
  const pollInterval = useRef(null)

  // Load queue data
  const loadQueue = useCallback(async () => {
    try {
      const data = await getQueue(locationId, workCenterId)
      setQueueData(data)
      
      // Keep the step the person has chosen, with fresh data; with none chosen (or it has left the queue), take the first.
      // Decided from the selection at the moment the answer arrives, so a click made while the list was
      // loading is not undone by it.
      setSelectedOperation((chosen) => data.operations?.find((op) => op.id === chosen?.id) || data.operations?.[0] || null)
      
      setError(null)
    } catch (err) {
      console.error('Failed to load queue:', err)
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [locationId, workCenterId])

  // Load operators — qualified for this work center's type
  useEffect(() => {
    async function loadOperators() {
      try {
        // The server lists the people of this machine's branch: those certified for it, or failing that everyone
        // at the branch, marked. Nobody from another branch is offered, because a start under their name is refused.
        const data = await getOperators(workCenterId)
        setOperatorsState(data || [])
        if (data?.length > 0 && !selectedOperator) {
          setSelectedOperator(data[0].id)
        }
      } catch (err) {
        console.error('Failed to load operators:', err)
        // No made-up operator: an operation cannot be started under a name that is not on file.
        setOperatorsState([])
        setSelectedOperator('')
        setError('The operator list could not be loaded, so operations cannot be started. Reload the page to try again.')
      }
    }
    loadOperators()
  }, [workCenterId])

  // Initial load and polling
  useEffect(() => {
    loadQueue()
    
    // Poll every 10 seconds
    pollInterval.current = setInterval(loadQueue, 10000)
    
    return () => {
      if (pollInterval.current) {
        clearInterval(pollInterval.current)
      }
    }
  }, [loadQueue])

  // Handle start
  const handleStart = async (operation) => {
    if (!selectedOperator) {
      tell('Choose an operator first.', 'warning')
      return
    }
    
    setActionLoading(true)
    try {
      await startOperation(operation.id, {
        operatorId: selectedOperator,
        workCenterId: workCenterId,
      })
      await loadQueue()
    } catch (err) {
      console.error('Failed to start operation:', err)
      tell(`Could not start: ${err.message}`, 'error')
    } finally {
      setActionLoading(false)
    }
  }

  // Handle pause
  const handlePause = async (operation) => {
    setActionLoading(true)
    try {
      await pauseOperation(operation.id, {
        operatorId: selectedOperator,
        workCenterId: workCenterId,
        downtimeReason: pauseReason || undefined,
      })
      setPauseDialogOpen(false)
      setPauseReason('')
      await loadQueue()
    } catch (err) {
      console.error('Failed to pause operation:', err)
      tell(`Could not pause: ${err.message}`, 'error')
    } finally {
      setActionLoading(false)
    }
  }

  // Handle complete
  const handleComplete = async (operation) => {
    if (!(await ask('Mark this operation as complete?', { title: 'Complete operation', confirmText: 'Complete' }))) return
    
    setActionLoading(true)
    try {
      await completeOperation(operation.id, {
        operatorId: selectedOperator,
        workCenterId: workCenterId,
      })
      await loadQueue()
    } catch (err) {
      console.error('Failed to complete operation:', err)
      tell(`Could not complete: ${err.message}`, 'error')
    } finally {
      setActionLoading(false)
    }
  }

  const getPriorityConfig = (priority) => {
    return PRIORITY_CONFIG[priority] || PRIORITY_CONFIG.NORMAL
  }

  const isOperationActive = (op) => op.status === 'IN_PROCESS'

  return (
    <Box>
      {/* Page Header */}
      <Box sx={{ mb: 3, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <IconButton aria-label="Back" onClick={() => navigate('/shopfloor')} sx={{ bgcolor: 'grey.100' }}>
            <BackIcon />
          </IconButton>
          <Avatar sx={{ width: 48, height: 48, bgcolor: 'primary.main' }}>
            <FactoryIcon />
          </Avatar>
          <Box>
            <Typography component="h1" variant="h4" fontWeight={700}>
              {queueData?.workCenterName || workCenterId}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {[branchLabel(queueData, locationId), `${queueData?.operationCount || 0} operations`].filter(Boolean).join(' • ')}
            </Typography>
          </Box>
        </Box>
        
        <Stack direction="row" spacing={2} alignItems="center">
          {/* Operator Select */}
          <FormControl size="small" sx={{ minWidth: 180 }}>
            <InputLabel>Operator</InputLabel>
            <SearchableSelect
              value={selectedOperator}
              label="Operator"
              onChange={(e) => setSelectedOperator(e.target.value)}
            >
              {operators.map((op) => (
                <MenuItem key={op.id} value={op.id}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <PersonIcon fontSize="small" />
                    <span>{op.name}</span>
                  </Stack>
                </MenuItem>
              ))}
            </SearchableSelect>
          </FormControl>
          
          <Button
            variant="contained"
            startIcon={<RefreshIcon />}
            onClick={loadQueue}
            disabled={loading}
          >
            Refresh
          </Button>
        </Stack>
      </Box>

      {/* Loading bar */}
      {(loading || actionLoading) && <LinearProgress sx={{ mb: 2 }} />}

      <Box>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        <Grid container spacing={2}>
          {/* Queue List - Left Side */}
          <Grid item xs={12} md={6} lg={5} sx={{ order: { xs: 2, md: 1 } }}>
            <Paper sx={{ height: { xs: 'auto', md: 'calc(100vh - 180px)' }, maxHeight: { xs: 420, md: 'none' }, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
              <Box sx={{ p: 2, bgcolor: 'grey.100', borderBottom: 1, borderColor: 'divider' }}>
                <Typography variant="h6" fontWeight={700}>
                  Job Queue
                </Typography>
              </Box>
              
              <TableContainer sx={{ flex: 1 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>#</TableCell>
                      <TableCell>Job / Operation</TableCell>
                      <TableCell>Material</TableCell>
                      <TableCell>Due</TableCell>
                      <TableCell>Status</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {queueData?.operations?.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} align="center" sx={{ py: 8 }}>
                          <Typography color="text.secondary">No jobs in queue</Typography>
                        </TableCell>
                      </TableRow>
                    )}
                    {queueData?.operations?.map((op, idx) => {
                      const priority = getPriorityConfig(op.job?.priority)
                      const isSelected = selectedOperation?.id === op.id
                      const isActive = isOperationActive(op)
                      
                      return (
                        <TableRow tabIndex={0} onKeyDown={activateOnKey}
                          key={op.id}
                          hover
                          selected={isSelected}
                          onClick={() => setSelectedOperation(op)}
                          sx={{
                            cursor: 'pointer',
                            bgcolor: isActive ? alpha('#2E7D32', 0.1) : 'inherit',
                            '&.Mui-selected': {
                              bgcolor: alpha('#1976d2', 0.15),
                              '&:hover': { bgcolor: alpha('#1976d2', 0.2) },
                            },
                          }}
                        >
                          <TableCell>
                            <Typography fontWeight={600}>{idx + 1}</Typography>
                          </TableCell>
                          <TableCell>
                            <Box>
                              <Stack direction="row" spacing={0.5} alignItems="center">
                                <Typography fontWeight={600} variant="body2">
                                  {jobTitle(op)}
                                </Typography>
                                {priority.icon && (
                                  <priority.icon sx={{ fontSize: 14, color: priority.color }} />
                                )}
                                {op.job?.pin && (
                                  <Tooltip title={`Pinned to the top by a manager: ${op.job.pin.reason}`}>
                                    <PinIcon sx={{ fontSize: 14 }} color="primary" aria-label="Pinned to the top" data-testid="queue-row-pinned" />
                                  </Tooltip>
                                )}
                              </Stack>
                              <JobFacility job={op.job} />
                              <Typography variant="caption" color="text.secondary">
                                {[customerOf(op), op.name].filter(Boolean).join(' · ')}
                              </Typography>
                              {op.detail && <Typography variant="caption" display="block" fontWeight={600} data-testid="queue-row-detail">{op.detail}</Typography>}
                              <StepLights steps={op.planSteps} sx={{ mt: 0.5, maxWidth: 260 }} />
                            </Box>
                          </TableCell>
                          <TableCell>
                            <Typography variant="body2" noWrap sx={{ maxWidth: 120 }}>
                              {op.materialCode}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {Number(op.thickness) > 0 ? `${thicknessOf(op.thickness)} thick` : ''}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            <Typography
                              variant="body2"
                              fontWeight={600}
                              color={
                                formatDueDate(op.job?.dueDate).includes('overdue')
                                  ? 'error.main'
                                  : 'text.primary'
                              }
                            >
                              {formatDueDate(op.job?.dueDate)}
                            </Typography>
                            {/* The master schedule: the latest this step can start and still ship on time. */}
                            {op.startBy && op.status !== 'IN_PROCESS' && (
                              <Typography variant="caption" display="block" color={new Date(op.startBy) < new Date() ? 'error.main' : 'text.secondary'} data-testid="queue-row-start-by">
                                Start by {new Date(op.startBy).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                              </Typography>
                            )}
                            {op.job?.scheduleStatus === 'LATE' && <Chip label="Will miss ship date" size="small" color="error" sx={{ mt: 0.5, fontSize: '0.65rem' }} />}
                            {op.job?.scheduleStatus === 'AT_RISK' && <Chip label="At risk" size="small" color="warning" sx={{ mt: 0.5, fontSize: '0.65rem' }} />}
                          </TableCell>
                          <TableCell>
                            <Chip
                              label={op.status}
                              size="small"
                              color={isActive ? 'success' : 'default'}
                              sx={{ fontWeight: 600, fontSize: '0.7rem' }}
                            />
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          </Grid>

          {/* Active Job Detail - Right Side */}
          {/* In a narrow window the columns stack; the job in hand and its buttons come first, the list after. */}
          <Grid item xs={12} md={6} lg={7} sx={{ order: { xs: 1, md: 2 } }} data-testid="queue-detail">
            {selectedOperation ? (
              <Card sx={{ height: { xs: 'auto', md: 'calc(100vh - 180px)' }, display: 'flex', flexDirection: 'column' }}>
                {/* Job Header */}
                <Box
                  sx={{
                    p: 3,
                    background: isOperationActive(selectedOperation)
                      ? 'linear-gradient(135deg, #2e7d32 0%, #2E7D32 100%)'
                      : 'linear-gradient(135deg, #1e3a5f 0%, #2d5a87 100%)',
                    color: 'white',
                  }}
                >
                  <Grid container spacing={2} alignItems="center">
                    <Grid item xs>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="h4" fontWeight={700} data-testid="queue-job-title">
                          {jobTitle(selectedOperation)}
                        </Typography>
                        {selectedOperation.job?.priority && selectedOperation.job.priority !== 'NORMAL' && (
                          <Chip
                            label={selectedOperation.job.priority}
                            size="small"
                            sx={{
                              bgcolor: 'rgba(255,255,255,0.2)',
                              color: 'white',
                              fontWeight: 700,
                            }}
                          />
                        )}
                      </Stack>
                      <JobFacility job={selectedOperation.job} variant="subtitle1" sx={{ color: 'white' }} />
                      <Typography variant="h6" sx={{ opacity: 0.9, mt: 0.5 }}>
                        {[customerOf(selectedOperation), selectedOperation.name].filter(Boolean).join(' · ')}
                      </Typography>
                      <Typography variant="body2" sx={{ opacity: 0.8, mt: 0.5 }}>
                        Sequence: {selectedOperation.sequence} • {selectedOperation.requiredWorkCenterType}
                      </Typography>
                    </Grid>
                    <Grid item>
                      {isOperationActive(selectedOperation) ? (
                        <Box sx={{ textAlign: 'right' }}>
                          <Typography variant="caption" sx={{ opacity: 0.8 }}>
                            RUNNING
                          </Typography>
                          <RunningTimer clock={selectedOperation.timeSpent || { runningSince: selectedOperation.actualStart }} />
                        </Box>
                      ) : (
                        <Chip
                          label={selectedOperation.status}
                          sx={{
                            bgcolor: 'rgba(255,255,255,0.2)',
                            color: 'white',
                            fontWeight: 700,
                            fontSize: '1rem',
                            py: 2,
                          }}
                        />
                      )}
                    </Grid>
                  </Grid>
                </Box>

                {/* Job Details */}
                <CardContent sx={{ flex: 1, overflow: 'auto' }}>
                  <Alert severity={selectedOperation.detail ? 'info' : 'warning'} icon={false} sx={{ mb: 2.5 }} data-testid="queue-what-to-do">
                    <Typography variant="subtitle2" gutterBottom>What to do at this step</Typography>
                    {selectedOperation.detail
                      ? <Typography variant="h6" component="p">{selectedOperation.detail}</Typography>
                      : <Typography variant="body2">The plan does not say how many pieces or what size. Ask the planner before cutting.</Typography>}
                  </Alert>
                  <Box sx={{ mb: 2.5 }} data-testid="queue-job-lights">
                    <Typography variant="subtitle2" color="text.secondary" gutterBottom>Plan</Typography>
                    <StepLights steps={selectedOperation.planSteps} showText showDetails="all" />
                  </Box>
                  <Grid container spacing={3}>
                    <Grid item xs={12} md={6}>
                      <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                        <MaterialIcon sx={{ fontSize: 16, mr: 0.5, verticalAlign: 'middle' }} />
                        Material
                      </Typography>
                      <Typography variant="h6" fontWeight={600}>
                        {selectedOperation.materialCode}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {selectedOperation.job?.commodity} • {selectedOperation.job?.form} • {selectedOperation.job?.grade}
                      </Typography>
                    </Grid>
                    <Grid item xs={6} md={3}>
                      <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                        Thickness
                      </Typography>
                      <Typography variant="h6" fontWeight={600}>
                        {thicknessOf(selectedOperation.thickness)}
                      </Typography>
                    </Grid>
                    <Grid item xs={6} md={3}>
                      <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                        <ScheduleIcon sx={{ fontSize: 16, mr: 0.5, verticalAlign: 'middle' }} />
                        Due
                      </Typography>
                      <Typography
                        variant="h6"
                        fontWeight={600}
                        color={
                          formatDueDate(selectedOperation.job?.dueDate).includes('overdue')
                            ? 'error.main'
                            : 'text.primary'
                        }
                      >
                        {formatDueDate(selectedOperation.job?.dueDate)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {calendarDate(selectedOperation.job?.dueDate)}
                      </Typography>
                    </Grid>
                    <Grid item xs={12}>
                      <Divider />
                    </Grid>
                    <Grid item xs={6} md={3}>
                      <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                        Order
                      </Typography>
                      <Typography variant="body1" fontWeight={600}>
                        {orderOf(selectedOperation)}
                      </Typography>
                    </Grid>
                    <Grid item xs={6} md={3}>
                      <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                        Skill Required
                      </Typography>
                      <Typography variant="body1" fontWeight={600}>
                        {selectedOperation.requiredSkillLevel}
                      </Typography>
                    </Grid>
                    <Grid item xs={6} md={3}>
                      <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                        Division
                      </Typography>
                      <Typography variant="body1" fontWeight={600}>
                        {selectedOperation.requiredDivision}
                      </Typography>
                    </Grid>
                    <Grid item xs={6} md={3}>
                      <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                        Assigned Operator
                      </Typography>
                      <Typography variant="body1" fontWeight={600}>
                        {operators.find(op => op.id === selectedOperation.assignedOperatorId)?.name || '—'}
                      </Typography>
                    </Grid>
                  </Grid>
                </CardContent>

                {/* Action Buttons */}
                <Box
                  sx={{
                    p: 3,
                    borderTop: 1,
                    borderColor: 'divider',
                    bgcolor: 'grey.50',
                  }}
                >
                  <Grid container spacing={2}>
                    {!isOperationActive(selectedOperation) && (
                      <Grid item xs={12} md={4}>
                        <Button
                          fullWidth
                          variant="contained"
                          size="large"
                          color="success"
                          startIcon={<StartIcon sx={{ fontSize: 32 }} />}
                          onClick={() => handleStart(selectedOperation)}
                          disabled={actionLoading}
                          sx={{
                            py: 3,
                            fontSize: '1.25rem',
                            fontWeight: 700,
                          }}
                        >
                          START
                        </Button>
                      </Grid>
                    )}
                    {isOperationActive(selectedOperation) && (
                      <>
                        <Grid item xs={6} md={4}>
                          <Button
                            fullWidth
                            variant="contained"
                            size="large"
                            color="warning"
                            startIcon={<PauseIcon sx={{ fontSize: 32 }} />}
                            onClick={() => setPauseDialogOpen(true)}
                            disabled={actionLoading}
                            sx={{
                              py: 3,
                              fontSize: '1.25rem',
                              fontWeight: 700,
                            }}
                          >
                            PAUSE
                          </Button>
                        </Grid>
                        <Grid item xs={6} md={4}>
                          <Button
                            fullWidth
                            variant="contained"
                            size="large"
                            color="primary"
                            startIcon={<CompleteIcon sx={{ fontSize: 32 }} />}
                            onClick={() => handleComplete(selectedOperation)}
                            disabled={actionLoading}
                            sx={{
                              py: 3,
                              fontSize: '1.25rem',
                              fontWeight: 700,
                            }}
                          >
                            COMPLETE
                          </Button>
                        </Grid>
                      </>
                    )}
                    <Grid item xs={12}>
                      <ChangePlanButton jobId={selectedOperation.productionJobId} variant="outlined" size="medium" onSaved={() => { setSelectedOperation(null); loadQueue() }} />
                    </Grid>
                  </Grid>
                </Box>
              </Card>
            ) : (
              <Card sx={{ height: 'calc(100vh - 180px)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Box sx={{ textAlign: 'center', color: 'text.secondary' }}>
                  <FactoryIcon sx={{ fontSize: 64, opacity: 0.3, mb: 2 }} />
                  <Typography variant="h6">Select a job from the queue</Typography>
                  <Typography variant="body2">Click on a job to see details and controls</Typography>
                </Box>
              </Card>
            )}
          </Grid>
        </Grid>
      </Box>

      {/* Pause Reason Dialog */}
      <Dialog open={pauseDialogOpen} onClose={() => setPauseDialogOpen(false)}>
        <DialogTitle>Pause Operation</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            margin="dense"
            label="Reason for pause (optional)"
            fullWidth
            variant="outlined"
            value={pauseReason}
            onChange={(e) => setPauseReason(e.target.value)}
            placeholder="e.g., Material issue, Machine maintenance, Break"
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPauseDialogOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            color="warning"
            onClick={() => handlePause(selectedOperation)}
            disabled={actionLoading}
          >
            Pause
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

export default WorkCenterQueuePage
