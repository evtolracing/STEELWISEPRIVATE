/**
 * The master schedule, a manager's overrides of a job and the Autopilot switches
 * (server: src/backend/src/routes/masterScheduleRoutes.js, under /api/v1/dispatch).
 */
const API_BASE = import.meta.env.VITE_API_URL || '/api'
const BASE = `${API_BASE}/v1/dispatch`

async function call(path, { method = 'GET', body } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  let data = null
  try { data = await response.json() } catch { /* not JSON */ }
  if (!response.ok) throw new Error(data?.error || `The request failed (${response.status})`)
  return data
}

/** Every machine of a location with its list in order, planned times, late and at-risk jobs, and notes. */
export const getMasterSchedule = (locationId) => call(`/master-schedule?locationId=${encodeURIComponent(locationId)}`)

/** Redo the plan of a location now. */
export const replanNow = (locationId) => call('/master-schedule/replan', { method: 'POST', body: { locationId } })

/** Set a job's priority, 1 (low) to 5 (hot), with the reason. jobId: the production job's id. */
export const setJobPriority = (jobId, priority, reason) => call(`/jobs/${encodeURIComponent(jobId)}/priority`, { method: 'POST', body: { priority, reason } })

/** Pin a job to the top of its machines' lists, with the reason and an optional end date (YYYY-MM-DD). */
export const pinJob = (jobId, reason, until) => call(`/jobs/${encodeURIComponent(jobId)}/pin`, { method: 'POST', body: { reason, until: until || null } })

/** Take a job's pin off. */
export const unpinJob = (jobId) => call(`/jobs/${encodeURIComponent(jobId)}/pin`, { method: 'DELETE' })

/** The Autopilot switches: { modes: { placeWork, schedule }, choices, mayChange }. */
export const getAutopilot = () => call('/autopilot')

/** Save the Autopilot switches. */
export const saveAutopilot = (modes) => call('/autopilot', { method: 'PUT', body: modes })

/** What the autopilot and the managers changed at a location, newest first. */
export const getAutopilotActivity = (locationId, limit = 50) => call(`/autopilot/activity?locationId=${encodeURIComponent(locationId)}&limit=${limit}`)
