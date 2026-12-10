/**
 * A manager's override of one job on the master schedule (owner, 2026-12-09): set its priority from 1 (low) to
 * 5 (hot), or pin it to the top of its machines' lists until a date or until taken off. Each needs a reason, which
 * the floor and the activity list show. The server decides who may (routes/masterScheduleRoutes.js).
 *
 * Props: job { jobId, jobNumber, priority, pin: { reason, until } | null }, open, onClose, onDone(message).
 */
import React, { useEffect, useState } from 'react'
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, TextField, Stack, Typography, Alert,
  ToggleButton, ToggleButtonGroup, Divider,
} from '@mui/material'
import { PushPin as PinIcon, LocalFireDepartment as HotIcon } from '@mui/icons-material'
import { setJobPriority, pinJob, unpinJob } from '../../services/masterScheduleApi'

export const PRIORITY_WORDS = { 1: 'Low', 2: 'Below normal', 3: 'Normal', 4: 'Rush', 5: 'Hot' }

export default function JobOverrideDialog({ job, open, onClose, onDone }) {
  const [priority, setPriority] = useState(3)
  const [reason, setReason] = useState('')
  const [until, setUntil] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!open || !job) return
    setPriority(Number(job.priority) || 3)
    setReason('')
    setUntil('')
    setError(null)
  }, [open, job])

  if (!job) return null
  const reasonOk = reason.trim().length >= 3
  const run = async (work) => {
    setBusy(true)
    setError(null)
    try {
      const r = await work()
      onDone?.(r?.message || 'Saved.')
      onClose?.()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="job-override-title">
      <DialogTitle id="job-override-title">Override job {job.jobNumber}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            label="Why"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            fullWidth
            inputProps={{ maxLength: 300, 'data-testid': 'override-reason' }}
            helperText="Required. The floor and the activity list show it."
          />
          <Typography variant="subtitle2">Priority</Typography>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={priority}
            onChange={(_e, v) => v && setPriority(v)}
            aria-label="Priority"
          >
            {[1, 2, 3, 4, 5].map((p) => (
              <ToggleButton key={p} value={p} aria-label={`Priority ${p}, ${PRIORITY_WORDS[p]}`} data-testid={`override-priority-${p}`}>
                {p === 5 ? <HotIcon fontSize="small" sx={{ mr: 0.5 }} /> : null}{p}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Typography variant="caption" color="text.secondary">
            {PRIORITY_WORDS[priority]}. Now {job.priority} ({PRIORITY_WORDS[job.priority] || 'Normal'}). Higher priority goes ahead on every machine; within the same priority, the job that must start soonest goes first.
          </Typography>
          <Button
            variant="contained"
            disabled={busy || !reasonOk || priority === Number(job.priority)}
            onClick={() => run(() => setJobPriority(job.jobId, priority, reason.trim()))}
            data-testid="override-save-priority"
          >
            Set priority {priority}
          </Button>
          <Divider />
          <Typography variant="subtitle2">Pin to the top</Typography>
          {job.pin ? (
            <Alert severity="info" icon={<PinIcon />}>
              Pinned{job.pin.until ? ` until ${String(job.pin.until).slice(0, 10)}` : ''}: {job.pin.reason}
            </Alert>
          ) : (
            <Typography variant="caption" color="text.secondary">
              A pinned job goes to the top of every machine it is on, behind only the work being run, and stays there.
            </Typography>
          )}
          {!job.pin && (
            <TextField
              label="Until (optional)"
              type="date"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
              InputLabelProps={{ shrink: true }}
              helperText="Leave empty to keep it pinned until someone takes the pin off. At most 90 days."
              inputProps={{ 'data-testid': 'override-until' }}
            />
          )}
          {job.pin ? (
            <Button color="warning" variant="outlined" disabled={busy} onClick={() => run(() => unpinJob(job.jobId))} data-testid="override-unpin">
              Take the pin off
            </Button>
          ) : (
            <Button
              variant="outlined"
              startIcon={<PinIcon />}
              disabled={busy || !reasonOk}
              onClick={() => run(() => pinJob(job.jobId, reason.trim(), until ? new Date(`${until}T23:59:59`).toISOString() : null))}
              data-testid="override-pin"
            >
              Pin to the top
            </Button>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}
