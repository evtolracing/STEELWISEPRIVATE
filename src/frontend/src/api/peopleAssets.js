// Training (/api/training), contractors and visitors (/api/contractors), and preventive maintenance
// with spare parts (/api/maintenance). Each call returns the answer's data.
import client from './client'

const get = (url, params) => client.get(url, { params }).then((r) => r.data)
const post = (url, body) => client.post(url, body).then((r) => r.data)
const patch = (url, body) => client.patch(url, body).then((r) => r.data)
const put = (url, body) => client.put(url, body).then((r) => r.data)

export const training = {
  summary: () => get('/training/summary'),
  people: () => get('/training/people'),
  courses: (params) => get('/training/courses', params),
  createCourse: (body) => post('/training/courses', body),
  updateCourse: (id, body) => patch(`/training/courses/${id}`, body),
  assignments: (params) => get('/training/assignments', params),
  assign: (body) => post('/training/assignments', body),
  updateAssignment: (id, body) => patch(`/training/assignments/${id}`, body),
  complete: (id, body) => post(`/training/assignments/${id}/complete`, body),
  recordCompletion: (body) => post('/training/completions', body),
  expiring: (days) => get('/training/expiring', { days }),
  my: () => get('/training/my'),
  matrix: (params) => get('/training/matrix', params),
  setSkill: (body) => put('/training/matrix/skill', body),
}

export const contractors = {
  summary: (params) => get('/contractors/summary', params),
  locations: () => get('/contractors/locations'),
  hosts: () => get('/contractors/hosts'),
  companies: (params) => get('/contractors/companies', params),
  createCompany: (body) => post('/contractors/companies', body),
  updateCompany: (id, body) => patch(`/contractors/companies/${id}`, body),
  setCompanyStatus: (id, body) => post(`/contractors/companies/${id}/status`, body),
  workers: (params) => get('/contractors/workers', params),
  createWorker: (body) => post('/contractors/workers', body),
  updateWorker: (id, body) => patch(`/contractors/workers/${id}`, body),
  orientation: (id, body) => post(`/contractors/workers/${id}/orientation`, body),
  invitations: (params) => get('/contractors/invitations', params),
  invite: (body) => post('/contractors/invitations', body),
  updateInvitation: (id, body) => patch(`/contractors/invitations/${id}`, body),
  cancelInvitation: (id) => post(`/contractors/invitations/${id}/cancel`),
  lookup: (q) => get('/contractors/kiosk/lookup', { q }),
  signIns: (params) => get('/contractors/sign-ins', params),
  checkIn: (body) => post('/contractors/sign-ins', body),
  checkOut: (id) => post(`/contractors/sign-ins/${id}/sign-out`),
}

export const maintenance = {
  dashboard: (params) => get('/maintenance/dashboard', params),
  templates: () => get('/maintenance/pm-templates'),
  createTemplate: (body) => post('/maintenance/pm-templates', body),
  schedules: (params) => get('/maintenance/pm-schedules', params),
  createSchedule: (body) => post('/maintenance/pm-schedules', body),
  updateSchedule: (id, body) => patch(`/maintenance/pm-schedules/${id}`, body),
  scheduleHistory: (id) => get(`/maintenance/pm-schedules/${id}/history`),
  generate: (id) => post(`/maintenance/pm-schedules/${id}/generate`),
  generateDue: () => post('/maintenance/pm-schedules/generate-due'),
  meterReading: (body) => post('/maintenance/meter-readings', body),
  parts: (params) => get('/maintenance/parts', params),
  reorder: () => get('/maintenance/parts/reorder'),
  createPart: (body) => post('/maintenance/parts', body),
  updatePart: (id, body) => patch(`/maintenance/parts/${id}`, body),
  partTransactions: (id) => get(`/maintenance/parts/${id}/transactions`),
  issuePart: (id, body) => post(`/maintenance/parts/${id}/issue`, body),
  receivePart: (id, body) => post(`/maintenance/parts/${id}/receive`, body),
  adjustPart: (id, body) => post(`/maintenance/parts/${id}/adjust`, body),
  assets: () => get('/maintenance-orders/assets/list'),
  openOrders: () => Promise.all(['APPROVED', 'SCHEDULED', 'WAITING_PARTS', 'IN_PROGRESS', 'PENDING_APPROVAL', 'DRAFT'].map((status) => get('/maintenance-orders', { status }))).then((lists) => lists.flat()),
}
