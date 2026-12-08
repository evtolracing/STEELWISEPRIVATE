/**
 * Safety and EHS (2026-12-01). Mounted at /api/safety, after /api/safety/stop-work (routes/stopWork.js),
 * which keeps its own router. Nothing here answers under /stop-work.
 *
 *   GET  /lookups                                branches, people, work centers, templates and courses for the forms
 *   GET  /dashboard                              rates, open work and trends (?locationId)
 *   GET  /hours, POST /hours                     hours worked per branch and month (for TRIR and DART)
 *   GET  /audit                                  the safety audit trail (?resourceType&resourceId)
 *
 *   GET  /incidents, POST /incidents, GET|PATCH /incidents/:id
 *   POST /incidents/:id/status                   { status, notes }  submit, triage, investigate, verification
 *   POST /incidents/:id/close | /reopen          a supervisor's step (safety:clear)
 *   PUT  /incidents/:id/investigation            lead, due date, root cause, findings, finished
 *   PUT  /incidents/:id/injury                   injury details; works out OSHA recordability
 *   POST /incidents/:id/corrective-actions       raise an action from the incident
 *
 *   GET  /inspection-templates, POST /inspection-templates
 *   GET  /inspections, POST /inspections, GET /inspections/:id
 *   POST /inspections/:id/start | /complete | /cancel
 *   POST /inspections/:id/defects, PATCH /inspection-defects/:id, POST /inspection-defects/:id/corrective-action
 *
 *   GET  /permits, POST /permits, GET|PATCH /permits/:id
 *   POST /permits/:id/submit | /approve | /activate | /suspend | /resume | /close | /cancel
 *   POST /permits/:id/signoffs                   { signoffType, comments }
 *
 *   GET  /observations, POST /observations, PATCH /observations/:id
 *   POST /observations/:id/close | /corrective-action
 *
 *   GET  /corrective-actions, POST /corrective-actions, GET|PATCH /corrective-actions/:id
 *   POST /corrective-actions/:id/start | /implement | /verify | /close
 *
 *   GET  /training/courses, POST /training/courses, GET /training/assignments, GET /training/summary
 *   POST /training/assignments                   { courseId, userIds, dueDate }
 *   POST /training/assignments/:id/complete | /cancel
 *
 *   POST /assistant                              { question }  answered from the records above
 *
 * Every change is written to SafetyAuditEvent, chained by hash. Records belong to a branch: the database
 * client keeps each login to its own branches (lib/branchScope.js).
 */
import { Router } from 'express';
import crypto from 'node:crypto';
import prisma from '../lib/db.js';
import { createNumbered } from '../lib/numbering.js';
import { currentScope } from '../lib/branchScope.js';
import { stopWorkEvents } from './stopWorkStore.js';
import { aiProvider } from '../services/ai/AIProviderService.js';
import * as R from '../lib/safetyRules.js';

const router = Router();
router.use(async (req, _res, next) => { try { req.safetyTenant = (await companyTenant()) || undefined; } catch { /* fall back to the login's organization */ } next(); });

class Refuse extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }
const refuse = (status, message, extra) => { throw new Refuse(status, message, extra); };
const handle = (what, fn) => async (req, res) => {
  try { await fn(req, res); } catch (error) {
    if (error instanceof Refuse) return res.status(error.status).json({ error: error.message, ...(error.extra || {}) });
    if (error?.name === 'OutsideBranch') return res.status(403).json({ error: 'That record belongs to another location.' });
    if (error?.code === 'P2025') return res.status(404).json({ error: 'Not found' });
    if (error?.name === 'PrismaClientValidationError' || error?.code === 'P2003') return res.status(400).json({ error: 'A field is not valid' });
    console.error(`Safety: ${what} failed:`, error);
    res.status(500).json({ error: `Could not ${what}` });
  }
};

// ── Small helpers ──────────────────────────────────────────────────────────────────────────────
// Safety records belong to the company, not to whichever organization a login happens to sit in: a single
// installation can hold the company's own organization and an older one from its first setup. The company is
// the organization that owns the most active branches (the data pack picks the same one), worked out once a minute.
let companyCache = { id: null, at: 0 };
export async function companyTenant(db = prisma) {
  if (companyCache.id && Date.now() - companyCache.at < 60_000) return companyCache.id;
  const top = await db.location.groupBy({ by: ['ownerId'], where: { isActive: true }, _count: { _all: true }, orderBy: { _count: { ownerId: 'desc' } }, take: 1 }).catch(() => []);
  companyCache = { id: top[0]?.ownerId || null, at: Date.now() };
  return companyCache.id;
}
const tenantOf = (req) => req.safetyTenant || req.user?.organizationId || 'default';
const userId = (req) => req.user?.id || req.user?.userId;
const text = (v, max = 4000) => (v == null ? null : String(v).trim().slice(0, max) || null);
const need = (v, name) => { const t = text(v); if (!t) refuse(400, `${name} is required`); return t; };
const oneOf = (v, list, name) => { if (!list.includes(v)) refuse(400, `${name} must be one of: ${list.join(', ')}`); return v; };
const dateOf = (v, name, required = false) => {
  if (v == null || v === '') { if (required) refuse(400, `${name} is required`); return null; }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) refuse(400, `${name} is not a date`);
  return d;
};
const intOf = (v, name) => { if (v == null || v === '') return null; const n = Number(v); if (!Number.isFinite(n) || n < 0) refuse(400, `${name} must be a number 0 or more`); return Math.round(n); };
const list = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x.trim() : x)).filter((x) => x !== '' && x != null) : []);
const take = (req) => Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 500);
const num = (d) => (d == null ? null : Number(d));

async function locationFor(req, locationId) {
  const id = text(locationId) || currentScope()?.home || req.user?.homeLocationId;
  if (!id) refuse(400, 'Pick the location');
  const loc = await prisma.location.findFirst({ where: { id, isActive: true }, select: { id: true } });
  if (!loc) refuse(400, 'That location is not on file');
  const branches = currentScope()?.branches;
  if (branches && currentScope()?.bypass === 0 && !branches.includes(id)) refuse(403, 'That location is not one of yours.');
  return id;
}

async function personCheck(req, id, name = 'Person') {
  if (!id) return null;
  const u = await prisma.user.findFirst({ where: { id: String(id), organizationId: req.user.organizationId, isActive: true }, select: { id: true } });
  if (!u) refuse(400, `${name} is not an active user`);
  return u.id;
}

/** Names for user ids and branches, so the screens show people and places, not ids. */
async function namesFor(rows, fields) {
  const ids = new Set();
  for (const r of rows) for (const f of fields) if (r?.[f]) ids.add(r[f]);
  const users = ids.size ? await prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, firstName: true, lastName: true } }) : [];
  return new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
}
async function branchNames(ids) {
  const set = [...new Set(ids.filter(Boolean))];
  const rows = set.length ? await prisma.location.findMany({ where: { id: { in: set } }, select: { id: true, code: true, name: true } }) : [];
  return new Map(rows.map((l) => [l.id, l]));
}
async function decorate(rows, userFields) {
  const [people, places] = await Promise.all([namesFor(rows, userFields), branchNames(rows.map((r) => r.locationId))]);
  return rows.map((r) => {
    const out = { ...r, branch: places.get(r.locationId) || null };
    for (const f of userFields) if (f in r) out[f.replace(/Id$/, 'Name')] = r[f] ? people.get(r[f]) || null : null;
    return out;
  });
}

// ── Audit trail ────────────────────────────────────────────────────────────────────────────────
const plain = (o) => (o == null ? null : JSON.parse(JSON.stringify(o, (k, v) => (typeof v === 'bigint' ? Number(v) : v))));
async function audit(db, req, { action, resourceType, resourceId, before = null, after = null, changes = null, actor }) {
  const tenantId = tenantOf(req);
  const last = await db.safetyAuditEvent.findFirst({ where: { tenantId }, orderBy: { sequenceNumber: 'desc' }, select: { eventHash: true } });
  const previousHash = last?.eventHash || '';
  const timestamp = new Date();
  const actorId = actor || userId(req) || 'SYSTEM';
  const body = { tenantId, action, resourceType, resourceId, actorId, timestamp: timestamp.toISOString(), changes: plain(changes), newState: plain(after) };
  const eventHash = crypto.createHash('sha256').update(previousHash + JSON.stringify(body)).digest('hex');
  await db.safetyAuditEvent.create({
    data: {
      tenantId, timestamp, eventType: `${resourceType}_${action}`, action, resourceType, resourceId, actorId,
      actorType: actor === 'SYSTEM' ? 'SYSTEM' : 'USER', actorIpAddress: req.ip || null, actorUserAgent: text(req.get?.('user-agent'), 300),
      changes: plain(changes), previousState: plain(before), newState: plain(after), previousHash, eventHash,
    },
  });
}
const tx = (work) => prisma.$transaction(work, { timeout: 20000 });

/** Numbered create: INC-2026-0007. The count looks across branches because the series is company-wide. */
function numbered(model, field, prefix, create) {
  const year = new Date().getFullYear();
  const start = `${prefix}-${year}-`;
  return createNumbered({
    count: () => prisma[model].count({ where: { [field]: { startsWith: start } } }),
    format: R.yearNumber(prefix, year),
    create,
  });
}

function changed(before, after, fields) {
  const out = {};
  for (const f of fields) {
    const a = before?.[f]; const b = after?.[f];
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) out[f] = { from: a ?? null, to: b ?? null };
  }
  return out;
}

// ── Lookups ────────────────────────────────────────────────────────────────────────────────────
router.get('/lookups', handle('load the safety lists', async (req, res) => {
  const scope = currentScope();
  const branchWhere = { isActive: true, isBranch: true, ...(scope?.branches ? { id: { in: scope.branches } } : {}) };
  const [branches, people, workCenters, templates, courses] = await Promise.all([
    prisma.location.findMany({ where: branchWhere, select: { id: true, code: true, name: true, city: true, state: true }, orderBy: { name: 'asc' } }),
    prisma.user.findMany({ where: { organizationId: req.user.organizationId, isActive: true }, select: { id: true, firstName: true, lastName: true, role: true, title: true, homeLocationId: true }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }], take: 2000 }),
    prisma.workCenter.findMany({ where: { isActive: true }, select: { id: true, name: true, code: true, locationId: true }, orderBy: { name: 'asc' }, take: 2000 }).catch(() => []),
    prisma.safetyInspectionTemplate.findMany({ where: { tenantId: tenantOf(req), isActive: true }, orderBy: { name: 'asc' } }),
    prisma.safetyTrainingCourse.findMany({ where: { tenantId: tenantOf(req), isActive: true }, orderBy: { title: 'asc' } }),
  ]);
  res.json({
    branches,
    defaultBranchId: scope?.home && branches.some((b) => b.id === scope.home) ? scope.home : branches[0]?.id || null,
    people: people.filter((p) => !String(p.role).startsWith('CUSTOMER')).map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}`.trim(), role: p.role, title: p.title, homeLocationId: p.homeLocationId })),
    workCenters,
    templates: templates.map((t) => ({ ...t, itemCount: R.templateItems(t.sections).length })),
    courses,
    me: { id: userId(req), role: req.user.role },
  });
}));

// ── Expiring permits (run before permit reads) ─────────────────────────────────────────────────
async function expireLapsed(req) {
  const lapsed = await prisma.safetyPermit.findMany({ where: { tenantId: tenantOf(req), status: { in: R.PERMIT_LIVE }, validTo: { lt: new Date() } }, select: { id: true, status: true, permitNumber: true } });
  for (const p of lapsed) {
    await tx(async (db) => {
      await db.safetyPermit.update({ where: { id: p.id }, data: { status: 'EXPIRED' } });
      await audit(db, req, { action: 'EXPIRED', resourceType: 'PERMIT', resourceId: p.id, before: { status: p.status }, after: { status: 'EXPIRED' }, actor: 'SYSTEM' });
    });
  }
}

// ── Dashboard ──────────────────────────────────────────────────────────────────────────────────
async function summary(req, locationId) {
  const tenantId = tenantOf(req);
  const now = new Date();
  const where = { tenantId, ...(locationId ? { locationId } : {}) };
  const yearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
  const ninety = new Date(now.getTime() - 90 * 86400000);
  await expireLapsed(req);
  const [recordables12, lastRecordable, hoursAgg, openIncidents, incidents90, capas, inspectionsOpen, completed90, permitsLive, observations, training, swa] = await Promise.all([
    prisma.safetyIncident.findMany({ where: { ...where, oshaRecordable: true, occurredAt: { gte: yearAgo } }, select: { id: true, oshaClassification: true, daysAwayFromWork: true, daysRestricted: true, oshaRecordable: true } }),
    prisma.safetyIncident.findFirst({ where: { ...where, oshaRecordable: true }, orderBy: { occurredAt: 'desc' }, select: { occurredAt: true, incidentNumber: true } }),
    prisma.safetyWorkHours.aggregate({ where: { tenantId, ...(locationId ? { locationId } : {}), periodStart: { gte: new Date(yearAgo.getFullYear(), yearAgo.getMonth(), 1) } }, _sum: { hoursWorked: true }, _count: true }),
    prisma.safetyIncident.count({ where: { ...where, status: { not: 'CLOSED' } } }),
    prisma.safetyIncident.findMany({ where: { ...where, occurredAt: { gte: ninety } }, select: { id: true, incidentNumber: true, type: true, severity: true, status: true, title: true, occurredAt: true, oshaRecordable: true, locationId: true }, orderBy: { occurredAt: 'desc' } }),
    prisma.safetyCorrectiveAction.findMany({ where: { tenantId, ...(locationId ? { locationId } : {}), status: { notIn: ['CLOSED'] } }, select: { id: true, capaNumber: true, title: true, status: true, priority: true, dueDate: true, assignedToId: true, locationId: true } }),
    prisma.safetyInspection.findMany({ where: { ...where, status: { in: R.INSPECTION_OPEN } }, select: { id: true, inspectionNumber: true, type: true, status: true, scheduledDate: true, locationId: true, assetNumber: true, template: { select: { name: true } } }, orderBy: { scheduledDate: 'asc' } }),
    prisma.safetyInspection.findMany({ where: { ...where, status: 'COMPLETED', completedAt: { gte: ninety } }, select: { passed: true } }),
    prisma.safetyPermit.findMany({ where: { ...where, status: { in: R.PERMIT_LIVE } }, select: { id: true, permitNumber: true, type: true, status: true, title: true, validTo: true, locationId: true } }),
    prisma.safetyObservation.findMany({ where: { ...where, observedAt: { gte: new Date(now.getTime() - 84 * 86400000) } }, select: { type: true, observedAt: true, category: true } }),
    prisma.safetyTrainingAssignment.findMany({ where: { tenantId, status: { in: ['ASSIGNED', 'IN_PROGRESS', 'OVERDUE', 'ESCALATED', 'COMPLETED'] } }, select: { status: true, dueDate: true } }),
    stopWorkEvents.all({ status: { in: ['ACTIVE', 'UNDER_INVESTIGATION', 'MITIGATION_IN_PROGRESS', 'PENDING_VERIFICATION', 'PENDING_APPROVAL'] } }).catch(() => []),
  ]);
  const hours = num(hoursAgg._sum.hoursWorked) || 0;
  const rates = R.incidentRates({ recordables: recordables12.length, dartCases: recordables12.filter(R.isDartCase).length, hours });
  const overdueCapas = capas.filter((c) => R.capaOverdue(c, now));
  const overdueInspections = inspectionsOpen.filter((i) => R.inspectionOverdue(i, now));
  const weekAhead = new Date(now.getTime() + 7 * 86400000);
  const byType = {}; for (const i of incidents90) byType[i.type] = (byType[i.type] || 0) + 1;
  const bySeverity = {}; for (const i of incidents90) if (i.severity) bySeverity[i.severity] = (bySeverity[i.severity] || 0) + 1;
  const obsCat = {}; for (const o of observations) if (R.isAtRisk(o.type)) obsCat[o.category] = (obsCat[o.category] || 0) + 1;
  const passRate = completed90.length ? Math.round((completed90.filter((c) => c.passed).length / completed90.length) * 100) : null;
  const openTraining = training.filter((t) => t.status !== 'COMPLETED');
  const trainingOverdue = openTraining.filter((t) => R.trainingOverdue(t, now)).length;
  const swaHere = locationId ? swa.filter((e) => !e.locationId || e.locationId === locationId) : swa;
  const people = await namesFor(capas, ['assignedToId']);
  const places = await branchNames([...incidents90, ...capas, ...inspectionsOpen, ...permitsLive].map((r) => r.locationId));
  const where2 = (r) => places.get(r.locationId)?.name || null;
  return {
    asOf: now.toISOString(),
    rates: { ...rates, recordables12: recordables12.length, dartCases12: recordables12.filter(R.isDartCase).length, hoursMonths: hoursAgg._count },
    daysSinceLastRecordable: lastRecordable ? R.daysSince(lastRecordable.occurredAt, now) : null,
    lastRecordable,
    incidents: { open: openIncidents, last90: incidents90.length, nearMisses90: incidents90.filter((i) => i.type === 'NEAR_MISS').length, byType, bySeverity, recent: incidents90.slice(0, 6).map((i) => ({ ...i, branchName: where2(i) })) },
    capas: {
      open: capas.filter((c) => !R.CAPA_DONE.includes(c.status)).length, overdue: overdueCapas.length,
      pendingVerification: capas.filter((c) => c.status === 'PENDING_VERIFICATION').length,
      overdueList: overdueCapas.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate)).slice(0, 8).map((c) => ({ ...c, assignedToName: people.get(c.assignedToId) || null, branchName: where2(c) })),
    },
    inspections: {
      open: inspectionsOpen.length, overdue: overdueInspections.length, dueThisWeek: inspectionsOpen.filter((i) => new Date(i.scheduledDate) <= weekAhead && !R.inspectionOverdue(i, now)).length,
      passRate90: passRate, completed90: completed90.length,
      overdueList: overdueInspections.slice(0, 8).map((i) => ({ ...i, templateName: i.template?.name, branchName: where2(i) })),
    },
    permits: {
      live: permitsLive.length, active: permitsLive.filter((p) => p.status === 'ACTIVE').length,
      byType: permitsLive.reduce((m, p) => ({ ...m, [p.type]: (m[p.type] || 0) + 1 }), {}),
      expiringSoon: permitsLive.filter((p) => p.validTo && new Date(p.validTo) < new Date(now.getTime() + 24 * 3600000)).map((p) => ({ ...p, branchName: where2(p) })),
    },
    observations: { last12Weeks: observations.length, atRisk: observations.filter((o) => R.isAtRisk(o.type)).length, trend: R.weeklyTrend(observations, 12, now), atRiskByCategory: obsCat },
    training: { open: openTraining.length, overdue: trainingOverdue, completed: training.filter((t) => t.status === 'COMPLETED').length },
    stopWork: { active: swaHere.length, list: swaHere.slice(0, 5).map((e) => ({ id: e.id, eventNumber: e.eventNumber, severity: e.severity, status: e.status, scopeDescription: e.scopeDescription, initiatedAt: e.initiatedAt })) },
  };
}
router.get('/dashboard', handle('load the safety dashboard', async (req, res) => {
  res.json(await summary(req, text(req.query.locationId)));
}));

// ── Hours worked ───────────────────────────────────────────────────────────────────────────────
router.get('/hours', handle('load hours worked', async (req, res) => {
  const rows = await prisma.safetyWorkHours.findMany({ where: { tenantId: tenantOf(req), ...(req.query.locationId ? { locationId: String(req.query.locationId) } : {}) }, orderBy: [{ periodStart: 'desc' }], take: 500 });
  const out = await decorate(rows.map((r) => ({ ...r, hoursWorked: num(r.hoursWorked) })), ['enteredById']);
  res.json({ data: out });
}));
router.post('/hours', handle('save hours worked', async (req, res) => {
  const locationId = await locationFor(req, req.body.locationId);
  const p = dateOf(req.body.periodStart, 'Month', true);
  const periodStart = new Date(Date.UTC(p.getUTCFullYear(), p.getUTCMonth(), 1));
  if (periodStart > new Date()) refuse(400, 'Hours can only be entered for a month that has started.');
  const hours = Number(req.body.hoursWorked);
  if (!(hours > 0 && hours < 10_000_000)) refuse(400, 'Hours worked must be more than 0');
  const headcount = intOf(req.body.headcount, 'Headcount');
  const row = await tx(async (db) => {
    const before = await db.safetyWorkHours.findFirst({ where: { locationId, periodStart } });
    const saved = before
      ? await db.safetyWorkHours.update({ where: { id: before.id }, data: { hoursWorked: hours, headcount, source: text(req.body.source, 200), enteredById: userId(req) } })
      : await db.safetyWorkHours.create({ data: { tenantId: tenantOf(req), locationId, periodStart, hoursWorked: hours, headcount, source: text(req.body.source, 200), enteredById: userId(req) } });
    await audit(db, req, { action: before ? 'UPDATED' : 'CREATED', resourceType: 'WORK_HOURS', resourceId: saved.id, before, after: saved });
    return saved;
  });
  res.status(201).json({ ...row, hoursWorked: num(row.hoursWorked) });
}));

// ── Audit trail read ───────────────────────────────────────────────────────────────────────────
router.get('/audit', handle('load the audit trail', async (req, res) => {
  const where = { tenantId: tenantOf(req) };
  if (req.query.resourceType) where.resourceType = String(req.query.resourceType);
  if (req.query.resourceId) where.resourceId = String(req.query.resourceId);
  if (!where.resourceId) refuse(400, 'resourceId is required');
  const rows = await prisma.safetyAuditEvent.findMany({ where, orderBy: { sequenceNumber: 'asc' }, take: 500 });
  const people = await namesFor(rows, ['actorId']);
  res.json({ data: rows.map((r) => ({ id: r.id, timestamp: r.timestamp, action: r.action, resourceType: r.resourceType, actorId: r.actorId, actorName: r.actorId === 'SYSTEM' ? 'System' : people.get(r.actorId) || null, changes: r.changes, newState: r.newState ? summaryOf(r.newState) : null })) });
}));
const summaryOf = (s) => (s && typeof s === 'object' ? { status: s.status, notes: s.notes || s.closureNotes || s.reason || undefined } : null);
async function trail(req, resourceType, resourceId) {
  const rows = await prisma.safetyAuditEvent.findMany({ where: { tenantId: tenantOf(req), resourceType, resourceId }, orderBy: { sequenceNumber: 'asc' }, take: 300 });
  const people = await namesFor(rows, ['actorId']);
  return rows.map((r) => ({ id: r.id, timestamp: r.timestamp, action: r.action, actorName: r.actorId === 'SYSTEM' ? 'System' : people.get(r.actorId) || null, changes: r.changes, state: summaryOf(r.newState) }));
}

// ══ Incidents ═══════════════════════════════════════════════════════════════════════════════════
const INCIDENT_FIELDS = ['type', 'severity', 'title', 'description', 'occurredAt', 'workCenterId', 'exactLocation', 'affectedPersonType', 'affectedPersonName', 'affectedPersonCompany', 'witnessNames', 'immediateActions', 'rootCauseDescription', 'oshaRecordable', 'oshaClassification', 'daysAwayFromWork', 'daysRestricted', 'estimatedCost', 'triageNotes'];
function incidentData(body, partial) {
  const d = {};
  const has = (k) => body[k] !== undefined;
  if (!partial || has('type')) d.type = oneOf(body.type, R.INCIDENT_TYPES, 'Type');
  if (has('severity')) d.severity = body.severity ? oneOf(body.severity, R.INCIDENT_SEVERITIES, 'Severity') : null;
  if (has('title')) d.title = text(body.title, 200);
  if (!partial || has('description')) d.description = need(body.description, 'What happened');
  if (!partial || has('occurredAt')) { d.occurredAt = dateOf(body.occurredAt, 'When it happened', true); if (d.occurredAt > new Date(Date.now() + 5 * 60000)) refuse(400, 'When it happened cannot be in the future'); }
  if (has('workCenterId')) d.workCenterId = text(body.workCenterId);
  if (has('exactLocation')) d.exactLocation = text(body.exactLocation, 300);
  if (has('affectedPersonType')) d.affectedPersonType = body.affectedPersonType ? oneOf(body.affectedPersonType, ['EMPLOYEE', 'CONTRACTOR', 'VISITOR', 'CUSTOMER', 'OTHER'], 'Person type') : null;
  if (has('affectedPersonName')) d.affectedPersonName = text(body.affectedPersonName, 200);
  if (has('affectedPersonCompany')) d.affectedPersonCompany = text(body.affectedPersonCompany, 200);
  if (has('witnessNames')) d.witnessNames = list(body.witnessNames).map((w) => String(w).slice(0, 120)).slice(0, 20);
  if (has('immediateActions')) d.immediateActions = text(body.immediateActions);
  if (has('rootCauseDescription')) d.rootCauseDescription = text(body.rootCauseDescription);
  if (has('oshaRecordable')) d.oshaRecordable = body.oshaRecordable == null ? null : Boolean(body.oshaRecordable);
  if (has('oshaClassification')) d.oshaClassification = body.oshaClassification ? oneOf(body.oshaClassification, R.OSHA_CLASSES, 'OSHA classification') : null;
  if (has('daysAwayFromWork')) d.daysAwayFromWork = intOf(body.daysAwayFromWork, 'Days away');
  if (has('daysRestricted')) d.daysRestricted = intOf(body.daysRestricted, 'Days restricted');
  if (has('estimatedCost')) { const c = body.estimatedCost === '' || body.estimatedCost == null ? null : Number(body.estimatedCost); if (c != null && !(c >= 0)) refuse(400, 'Estimated cost must be 0 or more'); d.estimatedCost = c; }
  if (has('triageNotes')) d.triageNotes = text(body.triageNotes);
  if (d.oshaClassification && d.oshaRecordable === undefined) d.oshaRecordable = d.oshaClassification !== 'NOT_RECORDABLE';
  return d;
}
const incidentOut = (i) => ({ ...i, estimatedCost: num(i.estimatedCost) });

router.get('/incidents', handle('load incidents', async (req, res) => {
  const where = { tenantId: tenantOf(req) };
  const q = req.query;
  if (q.status === 'OPEN') where.status = { not: 'CLOSED' };
  else if (q.status) where.status = oneOf(String(q.status), R.INCIDENT_STATUSES, 'status');
  if (q.type) where.type = oneOf(String(q.type), R.INCIDENT_TYPES, 'type');
  if (q.severity) where.severity = oneOf(String(q.severity), R.INCIDENT_SEVERITIES, 'severity');
  if (q.locationId) where.locationId = String(q.locationId);
  if (q.recordable === 'true') where.oshaRecordable = true;
  if (q.from || q.to) where.occurredAt = { ...(q.from && { gte: dateOf(q.from, 'from') }), ...(q.to && { lte: dateOf(q.to, 'to') }) };
  if (q.search) { const s = String(q.search).slice(0, 100); where.OR = [{ incidentNumber: { contains: s, mode: 'insensitive' } }, { title: { contains: s, mode: 'insensitive' } }, { description: { contains: s, mode: 'insensitive' } }, { affectedPersonName: { contains: s, mode: 'insensitive' } }]; }
  const [rows, total] = await Promise.all([
    prisma.safetyIncident.findMany({ where, orderBy: { occurredAt: 'desc' }, take: take(req), include: { _count: { select: { capas: true } }, investigation: { select: { completedAt: true, dueDate: true } } } }),
    prisma.safetyIncident.count({ where }),
  ]);
  res.json({ data: (await decorate(rows.map(incidentOut), ['reportedById'])), meta: { total } });
}));

async function loadIncident(req, id) {
  const i = await prisma.safetyIncident.findFirst({ where: { id, tenantId: tenantOf(req) }, include: { investigation: true, injuryDetails: true } });
  if (!i) refuse(404, 'Incident not found');
  return i;
}
router.get('/incidents/:id', handle('load the incident', async (req, res) => {
  const i = await loadIncident(req, req.params.id);
  const capas = await prisma.safetyCorrectiveAction.findMany({ where: { incidentId: i.id }, orderBy: { createdAt: 'asc' } });
  const [out] = await decorate([incidentOut(i)], ['reportedById', 'triagedById', 'closedById']);
  const inv = i.investigation ? (await decorate([i.investigation], ['leadInvestigatorId', 'signoffUserId']))[0] : null;
  const wc = i.workCenterId ? await prisma.workCenter.findFirst({ where: { id: i.workCenterId }, select: { id: true, name: true } }).catch(() => null) : null;
  res.json({ ...out, workCenter: wc, investigation: inv, capas: await decorate(capas, ['assignedToId']), audit: await trail(req, 'INCIDENT', i.id), closeProblems: i.status === 'CLOSED' ? [] : R.incidentCloseProblems(i, { investigation: i.investigation, capas }) });
}));

router.post('/incidents', handle('report the incident', async (req, res) => {
  const data = incidentData(req.body, false);
  const locationId = await locationFor(req, req.body.locationId);
  const status = req.body.asDraft ? 'DRAFT' : 'SUBMITTED';
  const made = await numbered('safetyIncident', 'incidentNumber', 'INC', (incidentNumber) => tx(async (db) => {
    const row = await db.safetyIncident.create({ data: { ...data, tenantId: tenantOf(req), incidentNumber, locationId, status, reportedById: userId(req), witnessNames: data.witnessNames || [] } });
    await audit(db, req, { action: 'REPORTED', resourceType: 'INCIDENT', resourceId: row.id, after: row });
    return row;
  }));
  res.status(201).json(incidentOut(made));
}));

router.patch('/incidents/:id', handle('save the incident', async (req, res) => {
  const before = await loadIncident(req, req.params.id);
  if (before.status === 'CLOSED') refuse(409, 'A closed incident cannot be changed. Reopen it first.');
  const data = incidentData(req.body, true);
  if (req.body.locationId !== undefined) data.locationId = await locationFor(req, req.body.locationId);
  const after = await tx(async (db) => {
    const row = await db.safetyIncident.update({ where: { id: before.id }, data });
    const diff = changed(before, row, [...INCIDENT_FIELDS, 'locationId']);
    if (Object.keys(diff).length) await audit(db, req, { action: 'UPDATED', resourceType: 'INCIDENT', resourceId: row.id, before, after: row, changes: diff });
    return row;
  });
  res.json(incidentOut(after));
}));

async function moveIncident(req, res, to, extra = {}) {
  const before = await loadIncident(req, req.params.id);
  const err = R.incidentMoveError(before.status, to);
  if (err) refuse(409, err);
  const capas = await prisma.safetyCorrectiveAction.findMany({ where: { incidentId: before.id }, select: { status: true, capaNumber: true } });
  if (to === 'CLOSED') {
    const problems = R.incidentCloseProblems(before, { investigation: before.investigation, capas });
    if (problems.length) refuse(409, `The incident cannot close yet: ${problems.join(' ')}`, { problems });
  }
  if (to === 'CAPA_ASSIGNED' && !capas.length) refuse(409, 'Raise at least one corrective action first.');
  const notes = text(req.body.notes);
  const data = { status: to, ...extra };
  if (to === 'TRIAGED') Object.assign(data, { triagedById: userId(req), triagedAt: new Date(), ...(notes && { triageNotes: notes }) });
  if (to === 'CLOSED') Object.assign(data, { closedById: userId(req), closedAt: new Date(), closureNotes: notes });
  if (to === 'REOPENED') { if (!notes) refuse(400, 'Say why the incident is reopened'); Object.assign(data, { reopenedAt: new Date(), reopenReason: notes, closedAt: null, closedById: null }); }
  const after = await tx(async (db) => {
    const row = await db.safetyIncident.update({ where: { id: before.id }, data });
    await audit(db, req, { action: to === 'CLOSED' ? 'CLOSED' : to === 'REOPENED' ? 'REOPENED' : 'STATUS_CHANGED', resourceType: 'INCIDENT', resourceId: row.id, before: { status: before.status }, after: { status: to, notes }, changes: { status: { from: before.status, to } } });
    return row;
  });
  res.json(incidentOut(after));
}
router.post('/incidents/:id/status', handle('move the incident', async (req, res) => {
  const to = String(req.body.status || '');
  if (to === 'CLOSED' || to === 'REOPENED') refuse(400, 'Use close or reopen for that step.');
  await moveIncident(req, res, to);
}));
router.post('/incidents/:id/close', handle('close the incident', (req, res) => moveIncident(req, res, 'CLOSED')));
router.post('/incidents/:id/reopen', handle('reopen the incident', (req, res) => moveIncident(req, res, 'REOPENED')));

router.put('/incidents/:id/investigation', handle('save the investigation', async (req, res) => {
  const inc = await loadIncident(req, req.params.id);
  if (inc.status === 'CLOSED') refuse(409, 'A closed incident cannot be changed. Reopen it first.');
  const b = req.body;
  const before = inc.investigation;
  const leadInvestigatorId = await personCheck(req, b.leadInvestigatorId || before?.leadInvestigatorId || userId(req), 'Lead investigator');
  const data = {
    leadInvestigatorId,
    dueDate: dateOf(b.dueDate, 'Due date') || before?.dueDate || new Date(Date.now() + 14 * 86400000),
    methodology: b.methodology !== undefined ? text(b.methodology, 100) : before?.methodology ?? null,
    rootCauseCategories: b.rootCauseCategories !== undefined ? list(b.rootCauseCategories) : before?.rootCauseCategories ?? [],
    rootCauseDescription: b.rootCauseDescription !== undefined ? text(b.rootCauseDescription) : before?.rootCauseDescription ?? null,
    contributingFactors: b.contributingFactors !== undefined ? list(b.contributingFactors) : before?.contributingFactors ?? [],
    fiveWhysAnalysis: b.fiveWhys !== undefined ? list(b.fiveWhys).slice(0, 5) : before?.fiveWhysAnalysis ?? null,
    findings: b.findings !== undefined ? (text(b.findings) ? { summary: text(b.findings) } : null) : before?.findings ?? null,
    recommendations: b.recommendations !== undefined ? list(b.recommendations) : before?.recommendations ?? [],
    lessonsLearned: b.lessonsLearned !== undefined ? text(b.lessonsLearned) : before?.lessonsLearned ?? null,
    preventabilityRating: b.preventabilityRating !== undefined ? text(b.preventabilityRating, 40) : before?.preventabilityRating ?? null,
  };
  if (b.complete === true) {
    if (!data.rootCauseDescription) refuse(400, 'Write down the root cause before finishing the investigation.');
    Object.assign(data, { completedAt: new Date(), signoffUserId: userId(req), signoffAt: new Date() });
  } else if (b.complete === false) Object.assign(data, { completedAt: null, signoffUserId: null, signoffAt: null });
  const saved = await tx(async (db) => {
    const row = before
      ? await db.safetyIncidentInvestigation.update({ where: { id: before.id }, data })
      : await db.safetyIncidentInvestigation.create({ data: { ...data, incidentId: inc.id } });
    if (['SUBMITTED', 'TRIAGED', 'REOPENED'].includes(inc.status)) await db.safetyIncident.update({ where: { id: inc.id }, data: { status: 'INVESTIGATING', ...(data.rootCauseDescription && { rootCauseDescription: data.rootCauseDescription }) } });
    else if (data.rootCauseDescription) await db.safetyIncident.update({ where: { id: inc.id }, data: { rootCauseDescription: data.rootCauseDescription } });
    await audit(db, req, { action: b.complete ? 'INVESTIGATION_COMPLETED' : before ? 'INVESTIGATION_UPDATED' : 'INVESTIGATION_STARTED', resourceType: 'INCIDENT', resourceId: inc.id, before, after: row });
    return row;
  });
  res.json(saved);
}));

router.put('/incidents/:id/injury', handle('save the injury details', async (req, res) => {
  const inc = await loadIncident(req, req.params.id);
  if (inc.status === 'CLOSED') refuse(409, 'A closed incident cannot be changed. Reopen it first.');
  if (!['INJURY', 'ILLNESS'].includes(inc.type)) refuse(400, 'Injury details belong to an injury or illness.');
  const b = req.body;
  const treatmentType = oneOf(b.treatmentType || 'FIRST_AID', R.TREATMENTS, 'Treatment');
  const data = {
    bodyPartAffected: list(b.bodyPartAffected), injuryNature: list(b.injuryNature), treatmentType,
    treatedOnsite: Boolean(b.treatedOnsite), medicalFacility: text(b.medicalFacility, 200), physicianName: text(b.physicianName, 200),
    returnToWorkDate: dateOf(b.returnToWorkDate, 'Return to work'), restrictionsNotes: text(b.restrictionsNotes),
    hospitalizedOvernight: Boolean(b.hospitalizedOvernight), deathDate: dateOf(b.deathDate, 'Date of death'),
  };
  const daysAway = b.daysAwayFromWork !== undefined ? intOf(b.daysAwayFromWork, 'Days away') : inc.daysAwayFromWork;
  const daysRestricted = b.daysRestricted !== undefined ? intOf(b.daysRestricted, 'Days restricted') : inc.daysRestricted;
  const osha = R.oshaClassify({ type: inc.type, treatmentType, daysAway, daysRestricted, death: Boolean(data.deathDate), hospitalized: data.hospitalizedOvernight, lostConsciousness: Boolean(b.lostConsciousness) });
  const saved = await tx(async (db) => {
    const row = inc.injuryDetails
      ? await db.safetyInjuryDetails.update({ where: { id: inc.injuryDetails.id }, data })
      : await db.safetyInjuryDetails.create({ data: { ...data, incidentId: inc.id } });
    const upd = await db.safetyIncident.update({ where: { id: inc.id }, data: { oshaRecordable: osha.recordable, oshaClassification: osha.classification, daysAwayFromWork: daysAway, daysRestricted } });
    await audit(db, req, { action: 'INJURY_RECORDED', resourceType: 'INCIDENT', resourceId: inc.id, before: inc.injuryDetails, after: { ...row, oshaRecordable: upd.oshaRecordable, oshaClassification: upd.oshaClassification }, changes: changed(inc, upd, ['oshaRecordable', 'oshaClassification', 'daysAwayFromWork', 'daysRestricted']) });
    return row;
  });
  res.json({ injuryDetails: saved, ...osha });
}));

// ══ Corrective actions ══════════════════════════════════════════════════════════════════════════
async function createCapa(req, { sourceType, sourceId, incidentId, inspectionId, observationId, locationId, body }) {
  const title = need(body.title, 'Title').slice(0, 200);
  const description = need(body.description || body.title, 'Description');
  const priority = oneOf(body.priority || 'MEDIUM', R.CAPA_PRIORITIES, 'Priority');
  const assignedToId = await personCheck(req, need(body.assignedToId, 'Owner'), 'Owner');
  const dueDate = dateOf(body.dueDate, 'Due date') || new Date(Date.now() + R.CAPA_DAYS[priority] * 86400000);
  const type = body.type ? oneOf(body.type, ['CORRECTIVE', 'PREVENTIVE'], 'Type') : 'CORRECTIVE';
  return numbered('safetyCorrectiveAction', 'capaNumber', 'CAPA', (capaNumber) => tx(async (t) => {
    const row = await t.safetyCorrectiveAction.create({ data: { tenantId: tenantOf(req), capaNumber, type, sourceType, sourceId: sourceId || null, incidentId, inspectionId, observationId, locationId, title, description, priority, status: 'ASSIGNED', assignedToId, assignedById: userId(req), dueDate } });
    await audit(t, req, { action: 'CREATED', resourceType: 'CAPA', resourceId: row.id, after: row });
    return row;
  }));
}

router.post('/incidents/:id/corrective-actions', handle('raise the corrective action', async (req, res) => {
  const inc = await loadIncident(req, req.params.id);
  if (inc.status === 'CLOSED') refuse(409, 'A closed incident cannot take new actions. Reopen it first.');
  const capa = await createCapa(req, { sourceType: 'INCIDENT', sourceId: inc.id, incidentId: inc.id, locationId: inc.locationId, body: req.body });
  if (['SUBMITTED', 'TRIAGED', 'INVESTIGATING', 'REOPENED', 'VERIFICATION'].includes(inc.status)) {
    await tx(async (db) => {
      await db.safetyIncident.update({ where: { id: inc.id }, data: { status: 'CAPA_ASSIGNED' } });
      await audit(db, req, { action: 'STATUS_CHANGED', resourceType: 'INCIDENT', resourceId: inc.id, before: { status: inc.status }, after: { status: 'CAPA_ASSIGNED', notes: `${capa.capaNumber} raised` }, changes: { status: { from: inc.status, to: 'CAPA_ASSIGNED' } } });
    });
  }
  res.status(201).json(capa);
}));

const capaOut = (c, now = new Date()) => ({ ...c, overdue: R.capaOverdue(c, now) });
router.get('/corrective-actions', handle('load corrective actions', async (req, res) => {
  const q = req.query;
  const where = { tenantId: tenantOf(req) };
  if (q.status === 'OPEN') where.status = { notIn: R.CAPA_DONE };
  else if (q.status === 'OVERDUE') Object.assign(where, { status: { notIn: [...R.CAPA_DONE, 'PENDING_VERIFICATION'] }, dueDate: { lt: new Date() } });
  else if (q.status) where.status = oneOf(String(q.status), R.CAPA_STATUSES, 'status');
  if (q.priority) where.priority = oneOf(String(q.priority), R.CAPA_PRIORITIES, 'priority');
  if (q.sourceType) where.sourceType = oneOf(String(q.sourceType), R.CAPA_SOURCES, 'sourceType');
  if (q.assignedToId) where.assignedToId = q.assignedToId === 'me' ? userId(req) : String(q.assignedToId);
  if (q.locationId) where.locationId = String(q.locationId);
  if (q.search) { const s = String(q.search).slice(0, 100); where.OR = [{ capaNumber: { contains: s, mode: 'insensitive' } }, { title: { contains: s, mode: 'insensitive' } }]; }
  const [rows, total] = await Promise.all([
    prisma.safetyCorrectiveAction.findMany({ where, orderBy: [{ dueDate: 'asc' }], take: take(req), include: { incident: { select: { incidentNumber: true } }, inspection: { select: { inspectionNumber: true } }, observation: { select: { observationNumber: true } } } }),
    prisma.safetyCorrectiveAction.count({ where }),
  ]);
  res.json({ data: (await decorate(rows, ['assignedToId', 'verifiedById'])).map((c) => capaOut(c)), meta: { total } });
}));
async function loadCapa(req, id) {
  const c = await prisma.safetyCorrectiveAction.findFirst({ where: { id, tenantId: tenantOf(req) }, include: { incident: { select: { id: true, incidentNumber: true, title: true } }, inspection: { select: { id: true, inspectionNumber: true } }, observation: { select: { id: true, observationNumber: true } } } });
  if (!c) refuse(404, 'Corrective action not found');
  return c;
}
router.get('/corrective-actions/:id', handle('load the corrective action', async (req, res) => {
  const c = await loadCapa(req, req.params.id);
  const [out] = await decorate([c], ['assignedToId', 'assignedById', 'implementedById', 'verifiedById', 'closedById']);
  res.json({ ...capaOut(out), audit: await trail(req, 'CAPA', c.id) });
}));
router.post('/corrective-actions', handle('create the corrective action', async (req, res) => {
  const sourceType = oneOf(req.body.sourceType || 'OTHER', ['MANAGEMENT_REVIEW', 'REGULATORY', 'AUDIT', 'OTHER'], 'Source');
  const locationId = req.body.locationId ? await locationFor(req, req.body.locationId) : null;
  const capa = await createCapa(req, { sourceType, locationId, body: req.body });
  res.status(201).json(capa);
}));
router.patch('/corrective-actions/:id', handle('save the corrective action', async (req, res) => {
  const before = await loadCapa(req, req.params.id);
  if (before.status === 'CLOSED') refuse(409, 'A closed corrective action cannot be changed.');
  const b = req.body; const data = {};
  if (b.title !== undefined) data.title = need(b.title, 'Title').slice(0, 200);
  if (b.description !== undefined) data.description = need(b.description, 'Description');
  if (b.priority !== undefined) data.priority = oneOf(b.priority, R.CAPA_PRIORITIES, 'Priority');
  if (b.dueDate !== undefined) data.dueDate = dateOf(b.dueDate, 'Due date', true);
  if (b.assignedToId !== undefined && b.assignedToId !== before.assignedToId) Object.assign(data, { assignedToId: await personCheck(req, need(b.assignedToId, 'Owner'), 'Owner'), assignedById: userId(req), assignedAt: new Date() });
  if (b.implementationNotes !== undefined) data.implementationNotes = text(b.implementationNotes);
  if (before.status === 'OVERDUE' && data.dueDate && data.dueDate > new Date()) data.status = 'IN_PROGRESS';
  const after = await tx(async (db) => {
    const row = await db.safetyCorrectiveAction.update({ where: { id: before.id }, data });
    const diff = changed(before, row, ['title', 'description', 'priority', 'dueDate', 'assignedToId', 'implementationNotes', 'status']);
    if (Object.keys(diff).length) await audit(db, req, { action: diff.assignedToId ? 'REASSIGNED' : 'UPDATED', resourceType: 'CAPA', resourceId: row.id, before, after: row, changes: diff });
    return row;
  });
  res.json(capaOut(after));
}));
async function moveCapa(req, res, to, data = {}, action = 'STATUS_CHANGED') {
  const before = await loadCapa(req, req.params.id);
  const err = R.capaMoveError(before.status, to);
  if (err) refuse(409, err);
  const after = await tx(async (db) => {
    const row = await db.safetyCorrectiveAction.update({ where: { id: before.id }, data: { status: to, ...data } });
    await audit(db, req, { action, resourceType: 'CAPA', resourceId: row.id, before: { status: before.status }, after: { status: to, notes: data.implementationNotes || data.verificationNotes || data.closureNotes }, changes: { status: { from: before.status, to } } });
    return row;
  });
  res.json(capaOut(after));
}
router.post('/corrective-actions/:id/start', handle('start the corrective action', (req, res) => moveCapa(req, res, 'IN_PROGRESS', {}, 'STARTED')));
router.post('/corrective-actions/:id/implement', handle('mark the action done', (req, res) => {
  const notes = need(req.body.implementationNotes, 'What was done');
  return moveCapa(req, res, 'PENDING_VERIFICATION', { implementationNotes: notes, implementedAt: new Date(), implementedById: userId(req) }, 'IMPLEMENTED');
}));
router.post('/corrective-actions/:id/verify', handle('verify the corrective action', (req, res) => {
  const result = oneOf(req.body.result, R.VERIFICATION_RESULTS, 'Result');
  const notes = need(req.body.notes, 'Verification notes');
  return moveCapa(req, res, R.statusAfterVerification(result), { verificationResult: result, verificationNotes: notes, verifiedById: userId(req), verifiedAt: new Date(), effectivenessCheckDate: dateOf(req.body.effectivenessCheckDate, 'Effectiveness check') }, result === 'NOT_EFFECTIVE' ? 'VERIFICATION_FAILED' : 'VERIFIED');
}));
router.post('/corrective-actions/:id/close', handle('close the corrective action', (req, res) => moveCapa(req, res, 'CLOSED', { closedById: userId(req), closedAt: new Date(), closureNotes: text(req.body.notes) }, 'CLOSED')));

// ══ Inspections ═════════════════════════════════════════════════════════════════════════════════
const INSPECTION_TYPES = ['FORKLIFT_DAILY', 'FORKLIFT_MONTHLY', 'CRANE_DAILY', 'CRANE_MONTHLY', 'CRANE_ANNUAL', 'FIRE_EXTINGUISHER', 'EYEWASH_SHOWER', 'GUARD_CHECK', 'HOUSEKEEPING', 'PPE_STATION', 'FIRST_AID', 'AED', 'GENERAL_AREA', 'ELECTRICAL_EQUIPMENT', 'LADDER', 'DOCK_LEVELER', 'OTHER'];
router.get('/inspection-templates', handle('load checklists', async (req, res) => {
  const rows = await prisma.safetyInspectionTemplate.findMany({ where: { tenantId: tenantOf(req) }, orderBy: { name: 'asc' }, include: { _count: { select: { inspections: true } } } });
  res.json({ data: rows.map((t) => ({ ...t, itemCount: R.templateItems(t.sections).length })) });
}));
router.post('/inspection-templates', handle('save the checklist', async (req, res) => {
  const b = req.body;
  const name = need(b.name, 'Name').slice(0, 150);
  const type = oneOf(b.type, INSPECTION_TYPES, 'Type');
  const sections = (Array.isArray(b.sections) ? b.sections : []).map((s, si) => ({
    title: need(s.title, 'Section title').slice(0, 150),
    items: list(s.items).map((it, ii) => ({ ref: `${si + 1}.${ii + 1}`, text: String(typeof it === 'string' ? it : it.text).slice(0, 300) })),
  })).filter((s) => s.items.length);
  if (!sections.length) refuse(400, 'A checklist needs at least one item');
  const code = (text(b.code, 30) || name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30));
  const latest = await prisma.safetyInspectionTemplate.findFirst({ where: { tenantId: tenantOf(req), code }, orderBy: { version: 'desc' } });
  const row = await tx(async (db) => {
    if (latest) await db.safetyInspectionTemplate.updateMany({ where: { tenantId: tenantOf(req), code }, data: { isActive: false } });
    const t = await db.safetyInspectionTemplate.create({ data: { tenantId: tenantOf(req), code, name, type, description: text(b.description), frequency: text(b.frequency, 40), estimatedMinutes: intOf(b.estimatedMinutes, 'Minutes') || 15, sections, scoringMethod: 'PERCENT_PASS', passingThreshold: b.passingThreshold == null || b.passingThreshold === '' ? 100 : Math.min(100, intOf(b.passingThreshold, 'Pass mark')), version: (latest?.version || 0) + 1 } });
    await audit(db, req, { action: latest ? 'REVISED' : 'CREATED', resourceType: 'INSPECTION_TEMPLATE', resourceId: t.id, after: t });
    return t;
  });
  res.status(201).json(row);
}));

const inspectionOut = (i, now = new Date()) => ({ ...i, overdue: R.inspectionOverdue(i, now) });
router.get('/inspections', handle('load inspections', async (req, res) => {
  const q = req.query; const now = new Date();
  const where = { tenantId: tenantOf(req) };
  if (q.status === 'OVERDUE') Object.assign(where, { status: { in: R.INSPECTION_OPEN }, scheduledDate: { lt: new Date(now.getFullYear(), now.getMonth(), now.getDate()) } });
  else if (q.status === 'OPEN') where.status = { in: R.INSPECTION_OPEN };
  else if (q.status) where.status = oneOf(String(q.status), R.INSPECTION_STATUSES, 'status');
  if (q.type) where.type = oneOf(String(q.type), INSPECTION_TYPES, 'type');
  if (q.locationId) where.locationId = String(q.locationId);
  if (q.result === 'FAILED') where.passed = false;
  if (q.search) { const s = String(q.search).slice(0, 100); where.OR = [{ inspectionNumber: { contains: s, mode: 'insensitive' } }, { assetNumber: { contains: s, mode: 'insensitive' } }]; }
  const [rows, total] = await Promise.all([
    prisma.safetyInspection.findMany({ where, orderBy: [{ scheduledDate: 'desc' }], take: take(req), include: { template: { select: { name: true } }, _count: { select: { defects: true } } } }),
    prisma.safetyInspection.count({ where }),
  ]);
  res.json({ data: (await decorate(rows, ['assignedToId', 'completedById'])).map((i) => inspectionOut(i, now)), meta: { total } });
}));
async function loadInspection(req, id) {
  const i = await prisma.safetyInspection.findFirst({ where: { id, tenantId: tenantOf(req) }, include: { template: true, defects: { orderBy: { createdAt: 'asc' } } } });
  if (!i) refuse(404, 'Inspection not found');
  return i;
}
router.get('/inspections/:id', handle('load the inspection', async (req, res) => {
  const i = await loadInspection(req, req.params.id);
  const capas = await prisma.safetyCorrectiveAction.findMany({ where: { inspectionId: i.id }, orderBy: { createdAt: 'asc' } });
  const [out] = await decorate([i], ['assignedToId', 'completedById', 'scheduledById', 'reviewedById']);
  res.json({ ...inspectionOut(out), items: R.templateItems(i.template.sections), capas: await decorate(capas, ['assignedToId']), audit: await trail(req, 'INSPECTION', i.id) });
}));
router.post('/inspections', handle('schedule the inspection', async (req, res) => {
  const b = req.body;
  const template = await prisma.safetyInspectionTemplate.findFirst({ where: { id: need(b.templateId, 'Checklist'), tenantId: tenantOf(req) } });
  if (!template) refuse(400, 'That checklist is not on file');
  const locationId = await locationFor(req, b.locationId);
  const scheduledDate = dateOf(b.scheduledDate, 'Date', true);
  const assignedToId = await personCheck(req, b.assignedToId, 'Inspector');
  const row = await numbered('safetyInspection', 'inspectionNumber', 'INSP', (inspectionNumber) => tx(async (db) => {
    const r = await db.safetyInspection.create({ data: { tenantId: tenantOf(req), inspectionNumber, templateId: template.id, type: template.type, status: 'SCHEDULED', scheduledDate, scheduledById: userId(req), assignedToId, locationId, workCenterId: text(b.workCenterId), assetNumber: text(b.assetNumber, 60), notes: text(b.notes) } });
    await audit(db, req, { action: 'SCHEDULED', resourceType: 'INSPECTION', resourceId: r.id, after: r });
    return r;
  }));
  res.status(201).json(row);
}));
async function moveInspection(req, i, to, data, action) {
  return tx(async (db) => {
    const row = await db.safetyInspection.update({ where: { id: i.id }, data: { status: to, ...data } });
    await audit(db, req, { action, resourceType: 'INSPECTION', resourceId: i.id, before: { status: i.status }, after: { status: to, notes: data.notes }, changes: { status: { from: i.status, to } } });
    return row;
  });
}
router.post('/inspections/:id/start', handle('start the inspection', async (req, res) => {
  const i = await loadInspection(req, req.params.id);
  if (!['SCHEDULED', 'OVERDUE'].includes(i.status)) refuse(409, `An inspection that is ${R.label(i.status)} cannot be started.`);
  res.json(await moveInspection(req, i, 'IN_PROGRESS', { startedAt: new Date(), assignedToId: i.assignedToId || userId(req) }, 'STARTED'));
}));
router.post('/inspections/:id/cancel', handle('cancel the inspection', async (req, res) => {
  const i = await loadInspection(req, req.params.id);
  if (!R.INSPECTION_OPEN.includes(i.status)) refuse(409, `An inspection that is ${R.label(i.status)} cannot be cancelled.`);
  res.json(await moveInspection(req, i, 'CANCELLED', { notes: need(req.body.reason, 'Reason') }, 'CANCELLED'));
}));
router.post('/inspections/:id/complete', handle('complete the inspection', async (req, res) => {
  const i = await loadInspection(req, req.params.id);
  if (!R.INSPECTION_OPEN.includes(i.status)) refuse(409, `An inspection that is ${R.label(i.status)} cannot be completed.`);
  const items = R.templateItems(i.template.sections);
  const refs = new Set(items.map((x) => x.ref));
  const responses = (Array.isArray(req.body.responses) ? req.body.responses : []).filter((r) => refs.has(r?.ref)).map((r) => ({ ref: r.ref, result: oneOf(r.result, ['PASS', 'FAIL', 'NA'], 'Answer'), note: text(r.note, 500) }));
  const newDefects = (Array.isArray(req.body.defects) ? req.body.defects : []).map((d) => ({ questionRef: text(d.questionRef, 20), severity: oneOf(d.severity, R.DEFECT_SEVERITIES, 'Defect severity'), description: need(d.description, 'Defect description'), locationNotes: text(d.locationNotes, 300), causedAssetOOS: Boolean(d.causedAssetOOS) }));
  const allDefects = [...i.defects, ...newDefects];
  const problems = R.inspectionAnswerProblems(items, responses, allDefects);
  if (problems.length) refuse(400, problems.join(' '), { problems });
  const { score, passed } = R.inspectionResult(responses, { threshold: i.template.passingThreshold, defects: allDefects });
  const row = await tx(async (db) => {
    for (const d of newDefects) await db.safetyInspectionDefect.create({ data: { ...d, inspectionId: i.id } });
    const r = await db.safetyInspection.update({ where: { id: i.id }, data: { status: 'COMPLETED', responses, score, passed, findings: text(req.body.findings), notes: text(req.body.notes) ?? i.notes, completedAt: new Date(), completedById: userId(req), startedAt: i.startedAt || new Date() } });
    await audit(db, req, { action: 'COMPLETED', resourceType: 'INSPECTION', resourceId: i.id, before: { status: i.status }, after: { status: 'COMPLETED', score, passed, defects: newDefects.length }, changes: { status: { from: i.status, to: 'COMPLETED' }, score: { from: null, to: score } } });
    return r;
  });
  res.json(row);
}));
router.post('/inspections/:id/defects', handle('add the defect', async (req, res) => {
  const i = await loadInspection(req, req.params.id);
  if (i.status === 'CANCELLED') refuse(409, 'A cancelled inspection cannot take defects.');
  const d = { questionRef: text(req.body.questionRef, 20), severity: oneOf(req.body.severity, R.DEFECT_SEVERITIES, 'Severity'), description: need(req.body.description, 'Description'), locationNotes: text(req.body.locationNotes, 300), causedAssetOOS: Boolean(req.body.causedAssetOOS) };
  const row = await tx(async (db) => {
    const r = await db.safetyInspectionDefect.create({ data: { ...d, inspectionId: i.id } });
    const passedNow = i.status === 'COMPLETED' && d.severity === 'CRITICAL' ? { passed: false } : {};
    if (Object.keys(passedNow).length) await db.safetyInspection.update({ where: { id: i.id }, data: passedNow });
    await audit(db, req, { action: 'DEFECT_ADDED', resourceType: 'INSPECTION', resourceId: i.id, after: r });
    return r;
  });
  res.status(201).json(row);
}));
async function loadDefect(req, id) {
  const d = await prisma.safetyInspectionDefect.findFirst({ where: { id }, include: { inspection: { select: { id: true, tenantId: true, locationId: true, inspectionNumber: true, assetNumber: true } } } });
  if (!d || d.inspection.tenantId !== tenantOf(req)) refuse(404, 'Defect not found');
  // The inspection read is held to the user's branches; a defect of another branch's inspection is not found.
  const visible = await prisma.safetyInspection.findFirst({ where: { id: d.inspectionId }, select: { id: true } });
  if (!visible) refuse(404, 'Defect not found');
  return d;
}
router.patch('/inspection-defects/:id', handle('save the defect', async (req, res) => {
  const d = await loadDefect(req, req.params.id);
  const b = req.body; const data = {};
  if (b.status !== undefined) data.status = oneOf(b.status, R.DEFECT_STATUSES, 'Status');
  if (b.correctiveAction !== undefined) data.correctiveAction = text(b.correctiveAction);
  if (data.status === 'RESOLVED') { data.resolutionNotes = need(b.resolutionNotes, 'How it was fixed'); data.resolvedById = userId(req); data.resolvedAt = new Date(); }
  if (data.status && data.status !== 'RESOLVED') Object.assign(data, { resolvedAt: null, resolvedById: null });
  const row = await tx(async (db) => {
    const r = await db.safetyInspectionDefect.update({ where: { id: d.id }, data });
    await audit(db, req, { action: data.status === 'RESOLVED' ? 'DEFECT_RESOLVED' : 'DEFECT_UPDATED', resourceType: 'INSPECTION', resourceId: d.inspectionId, before: d, after: r, changes: changed(d, r, ['status', 'correctiveAction', 'resolutionNotes']) });
    return r;
  });
  res.json(row);
}));
router.post('/inspection-defects/:id/corrective-action', handle('raise the corrective action', async (req, res) => {
  const d = await loadDefect(req, req.params.id);
  if (d.capaId) refuse(409, 'This defect already has a corrective action.');
  const body = { ...req.body, title: req.body.title || `${d.inspection.inspectionNumber}: ${d.description}`.slice(0, 200), description: req.body.description || d.description, priority: req.body.priority || ({ CRITICAL: 'CRITICAL', MAJOR: 'HIGH', MODERATE: 'MEDIUM', MINOR: 'LOW' }[d.severity]) };
  const capa = await createCapa(req, { sourceType: 'INSPECTION', sourceId: d.id, inspectionId: d.inspectionId, locationId: d.inspection.locationId, body });
  await tx(async (db) => {
    await db.safetyInspectionDefect.update({ where: { id: d.id }, data: { capaId: capa.id, status: d.status === 'OPEN' ? 'IN_PROGRESS' : d.status } });
    await audit(db, req, { action: 'DEFECT_CAPA_RAISED', resourceType: 'INSPECTION', resourceId: d.inspectionId, after: { defectId: d.id, capaNumber: capa.capaNumber } });
  });
  res.status(201).json(capa);
}));

// ══ Permits ═════════════════════════════════════════════════════════════════════════════════════
const PERMIT_INCLUDE = { lotoData: true, hotWorkData: true, electricalData: true, confinedSpaceData: true, signoffs: { orderBy: { signedAt: 'asc' } } };
function typeData(type, t = {}) {
  if (type === 'LOTO') return { lotoData: { energySources: list(t.energySources), verificationMethod: text(t.verificationMethod, 200), verificationNotes: text(t.verificationNotes), locks: list(t.locks), groupLockboxId: text(t.groupLockboxId, 60), tryStartCompleted: Boolean(t.tryStartCompleted), allLocksRemoved: Boolean(t.allLocksRemoved) } };
  if (type === 'HOT_WORK') return { hotWorkData: { workType: text(t.workType, 60) || 'WELDING', ignitionSources: list(t.ignitionSources), combustiblesCleared: Boolean(t.combustiblesCleared), clearanceRadius: intOf(t.clearanceRadius, 'Clearance radius') ?? 35, fireWatchRequired: t.fireWatchRequired !== false, fireWatchDuration: intOf(t.fireWatchDuration, 'Fire watch minutes') ?? 60, fireWatcherName: text(t.fireWatcherName, 120), fireExtinguisherLocation: text(t.fireExtinguisherLocation, 200), fireExtinguisherType: text(t.fireExtinguisherType, 40), sprinklerStatus: text(t.sprinklerStatus, 60) } };
  if (type === 'ELECTRICAL') return { electricalData: { workType: oneOf(t.workType || 'DE_ENERGIZED', ['DE_ENERGIZED', 'ENERGIZED'], 'Electrical work type'), voltage: intOf(t.voltage, 'Voltage'), arcFlashBoundary: t.arcFlashBoundary == null || t.arcFlashBoundary === '' ? null : Number(t.arcFlashBoundary), arcFlashPPELevel: intOf(t.arcFlashPPELevel, 'PPE category'), arcFlashPPE: list(t.arcFlashPPE), equipmentInfo: text(t.equipmentInfo, 300), secondPersonRequired: Boolean(t.secondPersonRequired), testingRequired: t.testingRequired !== false, testEquipment: text(t.testEquipment, 200) } };
  if (type === 'CONFINED_SPACE') {
    const tests = (Array.isArray(t.atmosphereTestResults) ? t.atmosphereTestResults : []).map((x) => ({ at: x.at ? new Date(x.at).toISOString() : new Date().toISOString(), oxygen: Number(x.oxygen), lel: x.lel === '' || x.lel == null ? null : Number(x.lel), h2s: x.h2s === '' || x.h2s == null ? null : Number(x.h2s), co: x.co === '' || x.co == null ? null : Number(x.co), testedBy: text(x.testedBy, 120) }));
    return { confinedSpaceData: { spaceType: oneOf(t.spaceType || 'PERMIT_REQUIRED', ['PERMIT_REQUIRED', 'NON_PERMIT'], 'Space type'), spaceName: text(t.spaceName, 150), knownHazards: list(t.knownHazards), atmosphereTestResults: tests, atmosphereContinuousMonitor: Boolean(t.atmosphereContinuousMonitor), ventilationType: text(t.ventilationType, 80), ventilationVerified: Boolean(t.ventilationVerified), entryAttendantName: text(t.entryAttendantName, 120), rescuePlanType: text(t.rescuePlanType, 80), rescueTeamContact: text(t.rescueTeamContact, 120), communicationMethod: text(t.communicationMethod, 80) } };
  }
  return {};
}
const relationOf = { LOTO: ['lotoData', 'safetyPermitLoto'], HOT_WORK: ['hotWorkData', 'safetyPermitHotWork'], ELECTRICAL: ['electricalData', 'safetyPermitElectrical'], CONFINED_SPACE: ['confinedSpaceData', 'safetyPermitConfinedSpace'] };
const permitOut = (p) => ({ ...p, requiredSignoffs: R.REQUIRED_SIGNOFFS[p.type] || [], electricalData: p.electricalData ? { ...p.electricalData, arcFlashBoundary: num(p.electricalData.arcFlashBoundary), shockBoundary: num(p.electricalData.shockBoundary), arcFlashEnergy: num(p.electricalData.arcFlashEnergy) } : p.electricalData });

router.get('/permits', handle('load permits', async (req, res) => {
  await expireLapsed(req);
  const q = req.query;
  const where = { tenantId: tenantOf(req) };
  if (q.status === 'LIVE') where.status = { in: R.PERMIT_LIVE };
  else if (q.status) where.status = oneOf(String(q.status), R.PERMIT_STATUSES, 'status');
  if (q.type) where.type = oneOf(String(q.type), R.PERMIT_TYPES, 'type');
  if (q.locationId) where.locationId = String(q.locationId);
  if (q.search) { const s = String(q.search).slice(0, 100); where.OR = [{ permitNumber: { contains: s, mode: 'insensitive' } }, { title: { contains: s, mode: 'insensitive' } }, { exactLocation: { contains: s, mode: 'insensitive' } }]; }
  const [rows, total] = await Promise.all([
    prisma.safetyPermit.findMany({ where, orderBy: { requestedAt: 'desc' }, take: take(req), include: { signoffs: { select: { signoffType: true } } } }),
    prisma.safetyPermit.count({ where }),
  ]);
  res.json({ data: (await decorate(rows, ['requestedById'])).map((p) => ({ ...p, requiredSignoffs: R.REQUIRED_SIGNOFFS[p.type] || [] })), meta: { total } });
}));
async function loadPermit(req, id) {
  const p = await prisma.safetyPermit.findFirst({ where: { id, tenantId: tenantOf(req) }, include: PERMIT_INCLUDE });
  if (!p) refuse(404, 'Permit not found');
  return p;
}
router.get('/permits/:id', handle('load the permit', async (req, res) => {
  await expireLapsed(req);
  const p = await loadPermit(req, req.params.id);
  const [out] = await decorate([p], ['requestedById', 'activatedById', 'completedById', 'suspendedById', 'cancelledById']);
  const people = await namesFor(p.signoffs, ['userId']);
  const wc = p.workCenterId ? await prisma.workCenter.findFirst({ where: { id: p.workCenterId }, select: { id: true, name: true } }).catch(() => null) : null;
  res.json({ ...permitOut(out), workCenter: wc, signoffs: p.signoffs.map((s) => ({ ...s, userName: people.get(s.userId) || null })), activationProblems: ['APPROVED', 'SUSPENDED'].includes(p.status) ? R.permitActivationProblems(p, p.signoffs) : [], audit: await trail(req, 'PERMIT', p.id) });
}));
function permitFields(b, partial) {
  const d = {};
  const has = (k) => b[k] !== undefined;
  if (!partial || has('title')) d.title = need(b.title, 'Title').slice(0, 200);
  if (has('description')) d.description = text(b.description);
  if (has('exactLocation')) d.exactLocation = text(b.exactLocation, 300);
  if (has('workCenterId')) d.workCenterId = text(b.workCenterId);
  if (!partial || has('validFrom')) d.validFrom = dateOf(b.validFrom, 'Valid from', true);
  if (!partial || has('validTo')) d.validTo = dateOf(b.validTo, 'Valid to', true);
  if (has('hazardsIdentified')) d.hazardsIdentified = list(b.hazardsIdentified);
  if (has('controlMeasures')) d.controlMeasures = list(b.controlMeasures);
  if (has('ppeRequired')) d.ppeRequired = list(b.ppeRequired);
  if (has('emergencyProcedure')) d.emergencyProcedure = text(b.emergencyProcedure);
  if (has('workerNames')) d.workerIds = list(b.workerNames).slice(0, 30);
  if (d.validFrom && d.validTo && d.validTo <= d.validFrom) refuse(400, 'Valid to must be after valid from');
  if (d.validFrom && d.validTo && d.validTo - d.validFrom > 7 * 86400000) refuse(400, 'A permit is good for 7 days at most. Issue a new one for longer work.');
  return d;
}
router.post('/permits', handle('request the permit', async (req, res) => {
  const type = oneOf(req.body.type, R.PERMIT_TYPES, 'Type');
  const fields = permitFields(req.body, false);
  const locationId = await locationFor(req, req.body.locationId);
  const extra = typeData(type, req.body.typeData || {});
  const prefix = { LOTO: 'LOTO', HOT_WORK: 'HW', ELECTRICAL: 'EW', CONFINED_SPACE: 'CSE' }[type] || 'PTW';
  const row = await numbered('safetyPermit', 'permitNumber', prefix, (permitNumber) => tx(async (db) => {
    const p = await db.safetyPermit.create({ data: { ...fields, tenantId: tenantOf(req), permitNumber, type, locationId, requestedById: userId(req), status: req.body.submit ? 'PENDING_REVIEW' : 'DRAFT' } });
    const [rel, model] = relationOf[type] || [];
    if (rel) await db[model].create({ data: { ...extra[rel], permitId: p.id } });
    await audit(db, req, { action: 'REQUESTED', resourceType: 'PERMIT', resourceId: p.id, after: { ...p, ...extra } });
    return p;
  }));
  res.status(201).json(row);
}));
router.patch('/permits/:id', handle('save the permit', async (req, res) => {
  const before = await loadPermit(req, req.params.id);
  const editableAll = ['DRAFT', 'PENDING_REVIEW'].includes(before.status);
  const editableTypeData = ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'ACTIVE', 'SUSPENDED'].includes(before.status);
  if (!editableTypeData) refuse(409, `A permit that is ${R.label(before.status)} cannot be changed.`);
  const fields = editableAll ? permitFields(req.body, true) : {};
  if (!editableAll && Object.keys(permitFields(req.body, true)).length) refuse(409, 'Once approved, only the checks (locks, atmosphere tests, fire watch) can be updated.');
  const [rel, model] = relationOf[before.type] || [];
  const after = await tx(async (db) => {
    const p = Object.keys(fields).length ? await db.safetyPermit.update({ where: { id: before.id }, data: fields }) : before;
    if (rel && req.body.typeData) {
      const merged = { ...(before[rel] || {}), ...req.body.typeData };
      const data = typeData(before.type, merged)[rel];
      if (before[rel]) await db[model].update({ where: { permitId: before.id }, data }); else await db[model].create({ data: { ...data, permitId: before.id } });
      if (before.type === 'LOTO' && data.tryStartCompleted && !before.lotoData?.tryStartCompleted) await db[model].update({ where: { permitId: before.id }, data: { tryStartById: userId(req), tryStartAt: new Date() } });
    }
    await audit(db, req, { action: 'UPDATED', resourceType: 'PERMIT', resourceId: before.id, before, after: { ...p, typeData: req.body.typeData }, changes: changed(before, p, ['title', 'description', 'exactLocation', 'validFrom', 'validTo', 'hazardsIdentified', 'controlMeasures', 'ppeRequired']) });
    return p;
  });
  res.json(after);
}));
async function movePermit(req, res, to, data = {}, action = 'STATUS_CHANGED', check) {
  const before = await loadPermit(req, req.params.id);
  const err = R.permitMoveError(before.status, to);
  if (err) refuse(409, err);
  if (check) { const problems = check(before); if (problems.length) refuse(409, problems.join(' '), { problems }); }
  const after = await tx(async (db) => {
    const p = await db.safetyPermit.update({ where: { id: before.id }, data: { status: to, ...data } });
    await audit(db, req, { action, resourceType: 'PERMIT', resourceId: p.id, before: { status: before.status }, after: { status: to, notes: data.suspendReason || data.cancelReason || req.body.notes }, changes: { status: { from: before.status, to } } });
    return p;
  });
  res.json(after);
}
router.post('/permits/:id/submit', handle('submit the permit', (req, res) => movePermit(req, res, 'PENDING_REVIEW', {}, 'SUBMITTED')));
router.post('/permits/:id/approve', handle('approve the permit', (req, res) => movePermit(req, res, 'APPROVED', {}, 'APPROVED', (p) => (p.validTo && new Date(p.validTo) <= new Date() ? ['The permit has run out. Change its times first.'] : []))));
router.post('/permits/:id/activate', handle('start work under the permit', (req, res) => movePermit(req, res, 'ACTIVE', { activatedAt: new Date(), activatedById: userId(req) }, 'ACTIVATED', (p) => R.permitActivationProblems(p, p.signoffs))));
router.post('/permits/:id/suspend', handle('suspend the permit', (req, res) => movePermit(req, res, 'SUSPENDED', { suspendedAt: new Date(), suspendedById: userId(req), suspendReason: need(req.body.reason, 'Reason') }, 'SUSPENDED')));
router.post('/permits/:id/resume', handle('resume the permit', (req, res) => movePermit(req, res, 'ACTIVE', { suspendReason: null }, 'RESUMED', (p) => R.permitActivationProblems(p, p.signoffs))));
router.post('/permits/:id/close', handle('close the permit', (req, res) => movePermit(req, res, 'COMPLETED', { completedAt: new Date(), completedById: userId(req) }, 'CLOSED', R.permitCloseProblems)));
router.post('/permits/:id/cancel', handle('cancel the permit', (req, res) => movePermit(req, res, 'CANCELLED', { cancelledAt: new Date(), cancelledById: userId(req), cancelReason: need(req.body.reason, 'Reason') }, 'CANCELLED')));
router.post('/permits/:id/signoffs', handle('sign the permit', async (req, res) => {
  const p = await loadPermit(req, req.params.id);
  const signoffType = oneOf(req.body.signoffType, R.SIGNOFF_TYPES, 'Sign-off');
  if (!['PENDING_REVIEW', 'APPROVED', 'ACTIVE', 'SUSPENDED'].includes(p.status)) refuse(409, `A permit that is ${R.label(p.status)} cannot be signed.`);
  if (signoffType !== 'CLOSEOUT' && !(R.REQUIRED_SIGNOFFS[p.type] || []).includes(signoffType)) refuse(400, `A ${R.label(p.type)} permit does not take a ${R.label(signoffType)} sign-off.`);
  if (signoffType !== 'ENTRANT' && p.signoffs.some((s) => s.signoffType === signoffType)) refuse(409, `The ${R.label(signoffType)} has already signed.`);
  const attestationText = `I confirm the conditions of permit ${p.permitNumber} are in place for my role as ${R.label(signoffType)}.`;
  const row = await tx(async (db) => {
    const s = await db.safetyPermitSignoff.create({ data: { permitId: p.id, signoffType, userId: userId(req), attestationText, ipAddress: req.ip || null, comments: text(req.body.comments, 500) } });
    const u = await db.user.findFirst({ where: { id: userId(req) }, select: { firstName: true, lastName: true, title: true } });
    await db.safetyElectronicSignature.create({ data: { tenantId: tenantOf(req), signerId: userId(req), signerName: u ? `${u.firstName} ${u.lastName}` : 'Unknown', signerTitle: u?.title || null, resourceType: 'PERMIT', resourceId: p.id, signatureType: signoffType, attestationText, signatureMethod: 'SESSION', ipAddress: req.ip || 'unknown', userAgent: text(req.get?.('user-agent'), 300), signatureHash: crypto.createHash('sha256').update(`${p.id}|${signoffType}|${userId(req)}|${s.signedAt.toISOString()}`).digest('hex') } });
    await audit(db, req, { action: 'SIGNED', resourceType: 'PERMIT', resourceId: p.id, after: { signoffType, comments: s.comments } });
    return s;
  });
  res.status(201).json(row);
}));

// ══ Observations ════════════════════════════════════════════════════════════════════════════════
router.get('/observations', handle('load observations', async (req, res) => {
  const q = req.query;
  const where = { tenantId: tenantOf(req) };
  if (q.type === 'AT_RISK') where.type = { in: ['AT_RISK_BEHAVIOR', 'HAZARD'] };
  else if (q.type === 'SAFE') where.type = { in: ['SAFE_BEHAVIOR', 'POSITIVE_RECOGNITION'] };
  else if (q.type) where.type = oneOf(String(q.type), R.OBSERVATION_TYPES, 'type');
  if (q.category) where.category = oneOf(String(q.category), R.OBSERVATION_CATEGORIES, 'category');
  if (q.status) where.status = oneOf(String(q.status), ['OPEN', 'CLOSED'], 'status');
  if (q.locationId) where.locationId = String(q.locationId);
  if (q.from) where.observedAt = { gte: dateOf(q.from, 'from') };
  if (q.search) { const s = String(q.search).slice(0, 100); where.OR = [{ observationNumber: { contains: s, mode: 'insensitive' } }, { description: { contains: s, mode: 'insensitive' } }]; }
  const [rows, total, counts] = await Promise.all([
    prisma.safetyObservation.findMany({ where, orderBy: { observedAt: 'desc' }, take: take(req), include: { capas: { select: { id: true, capaNumber: true, status: true } } } }),
    prisma.safetyObservation.count({ where }),
    prisma.safetyObservation.groupBy({ by: ['type'], where, _count: true }),
  ]);
  const out = await decorate(rows, ['observedById']);
  res.json({ data: out.map((o) => (o.isAnonymous ? { ...o, observedByName: 'Anonymous', observedById: null } : o)), meta: { total, byType: Object.fromEntries(counts.map((c) => [c.type, c._count])) } });
}));
async function loadObservation(req, id) {
  const o = await prisma.safetyObservation.findFirst({ where: { id, tenantId: tenantOf(req) }, include: { capas: true } });
  if (!o) refuse(404, 'Observation not found');
  return o;
}
function observationFields(b, partial) {
  const d = {}; const has = (k) => b[k] !== undefined;
  if (!partial || has('type')) d.type = oneOf(b.type, R.OBSERVATION_TYPES, 'Type');
  if (!partial || has('category')) d.category = oneOf(b.category, R.OBSERVATION_CATEGORIES, 'Category');
  if (!partial || has('description')) d.description = need(b.description, 'What was seen');
  if (has('exactLocation')) d.exactLocation = text(b.exactLocation, 300);
  if (has('workCenterId')) d.workCenterId = text(b.workCenterId);
  if (has('atRiskBehavior')) d.atRiskBehavior = text(b.atRiskBehavior);
  if (has('safeBehavior')) d.safeBehavior = text(b.safeBehavior);
  if (has('immediateDanger')) d.immediateDanger = Boolean(b.immediateDanger);
  if (has('coachingProvided')) d.coachingProvided = Boolean(b.coachingProvided);
  if (has('coachingNotes')) d.coachingNotes = text(b.coachingNotes);
  if (has('requiresFollowUp')) d.requiresFollowUp = Boolean(b.requiresFollowUp);
  if (has('observedAt')) { d.observedAt = dateOf(b.observedAt, 'When', true); if (d.observedAt > new Date(Date.now() + 5 * 60000)) refuse(400, 'When cannot be in the future'); }
  return d;
}
router.post('/observations', handle('record the observation', async (req, res) => {
  const d = observationFields(req.body, false);
  const locationId = await locationFor(req, req.body.locationId);
  const row = await numbered('safetyObservation', 'observationNumber', 'OBS', (observationNumber) => tx(async (db) => {
    const o = await db.safetyObservation.create({ data: { ...d, tenantId: tenantOf(req), observationNumber, locationId, observedById: userId(req), isAnonymous: Boolean(req.body.isAnonymous), observedAt: d.observedAt || new Date(), status: 'OPEN' } });
    await audit(db, req, { action: 'RECORDED', resourceType: 'OBSERVATION', resourceId: o.id, after: o });
    return o;
  }));
  res.status(201).json(row);
}));
router.patch('/observations/:id', handle('save the observation', async (req, res) => {
  const before = await loadObservation(req, req.params.id);
  if (before.status === 'CLOSED') refuse(409, 'A closed observation cannot be changed.');
  const d = observationFields(req.body, true);
  const after = await tx(async (db) => {
    const o = await db.safetyObservation.update({ where: { id: before.id }, data: d });
    await audit(db, req, { action: 'UPDATED', resourceType: 'OBSERVATION', resourceId: o.id, before, after: o, changes: changed(before, o, Object.keys(d)) });
    return o;
  });
  res.json(after);
}));
router.post('/observations/:id/close', handle('close the observation', async (req, res) => {
  const before = await loadObservation(req, req.params.id);
  if (before.status === 'CLOSED') refuse(409, 'The observation is already closed.');
  const open = before.capas.filter((c) => !R.CAPA_DONE.includes(c.status));
  if (open.length) refuse(409, `Its corrective action ${open.map((c) => c.capaNumber).join(', ')} is not verified yet.`);
  const notes = R.isAtRisk(before.type) ? need(req.body.notes, 'How it was dealt with') : text(req.body.notes);
  const after = await tx(async (db) => {
    const o = await db.safetyObservation.update({ where: { id: before.id }, data: { status: 'CLOSED', closedAt: new Date(), closureNotes: notes } });
    await audit(db, req, { action: 'CLOSED', resourceType: 'OBSERVATION', resourceId: o.id, before: { status: before.status }, after: { status: 'CLOSED', notes }, changes: { status: { from: before.status, to: 'CLOSED' } } });
    return o;
  });
  res.json(after);
}));
router.post('/observations/:id/corrective-action', handle('raise the corrective action', async (req, res) => {
  const o = await loadObservation(req, req.params.id);
  if (o.status === 'CLOSED') refuse(409, 'A closed observation cannot take new actions.');
  if (!R.isAtRisk(o.type)) refuse(400, 'Only an at-risk behavior or a hazard needs a corrective action.');
  const body = { ...req.body, title: req.body.title || `${o.observationNumber}: ${o.description}`.slice(0, 200), description: req.body.description || o.description };
  const capa = await createCapa(req, { sourceType: 'OBSERVATION', sourceId: o.id, observationId: o.id, locationId: o.locationId, body });
  await tx(async (db) => {
    await db.safetyObservation.update({ where: { id: o.id }, data: { requiresFollowUp: true } });
    await audit(db, req, { action: 'CAPA_RAISED', resourceType: 'OBSERVATION', resourceId: o.id, after: { capaNumber: capa.capaNumber } });
  });
  res.status(201).json(capa);
}));

// ══ Training (the safety courses only: SafetyTraining* tables) ═══════════════════════════════════
const CATEGORIES = ['ONBOARDING', 'LOTO', 'FORKLIFT', 'CRANE_RIGGING', 'HOT_WORK', 'ELECTRICAL', 'CONFINED_SPACE', 'CHEMICAL_HAZMAT', 'PPE', 'ERGONOMICS', 'FALL_PROTECTION', 'MACHINE_GUARDING', 'EMERGENCY_RESPONSE', 'FIRST_AID', 'SUPERVISOR', 'ANNUAL_REFRESHER', 'OTHER'];
const DELIVERY = ['IN_PERSON', 'VIRTUAL_LIVE', 'E_LEARNING', 'ON_THE_JOB', 'BLENDED', 'SELF_STUDY', 'EXTERNAL'];
router.get('/training/courses', handle('load courses', async (req, res) => {
  const rows = await prisma.safetyTrainingCourse.findMany({ where: { tenantId: tenantOf(req) }, orderBy: { title: 'asc' }, include: { _count: { select: { assignments: true, completions: true } } } });
  res.json({ data: rows });
}));
router.post('/training/courses', handle('save the course', async (req, res) => {
  const b = req.body;
  const title = need(b.title, 'Title').slice(0, 200);
  const code = need(b.code, 'Code').toUpperCase().slice(0, 30);
  const exists = await prisma.safetyTrainingCourse.findFirst({ where: { tenantId: tenantOf(req), code } });
  if (exists) refuse(409, `A course with code ${code} is already on file.`);
  const row = await tx(async (db) => {
    const c = await db.safetyTrainingCourse.create({ data: { tenantId: tenantOf(req), code, title, description: text(b.description), category: oneOf(b.category, CATEGORIES, 'Category'), deliveryMethod: oneOf(b.deliveryMethod || 'IN_PERSON', DELIVERY, 'Delivery'), durationMinutes: intOf(b.durationMinutes, 'Minutes') || 60, validityMonths: intOf(b.validityMonths, 'Valid for'), passingScore: intOf(b.passingScore, 'Pass mark'), hasAssessment: b.passingScore != null && b.passingScore !== '', requiredForRoles: list(b.requiredForRoles) } });
    await audit(db, req, { action: 'CREATED', resourceType: 'TRAINING_COURSE', resourceId: c.id, after: c });
    return c;
  });
  res.status(201).json(row);
}));

/** The people a login may see training for: those of its branches (or everyone for a company-wide login). */
async function visibleUserIds(req) {
  const branches = currentScope()?.branches;
  if (!branches) return null;
  const users = await prisma.user.findMany({ where: { organizationId: req.user.organizationId, OR: [{ homeLocationId: { in: branches } }, { userLocations: { some: { locationId: { in: branches } } } }] }, select: { id: true } });
  return users.map((u) => u.id);
}
router.get('/training/assignments', handle('load training records', async (req, res) => {
  const q = req.query; const now = new Date();
  const where = { tenantId: tenantOf(req) };
  const visible = await visibleUserIds(req);
  if (visible) where.userId = { in: visible };
  if (q.status === 'OVERDUE') Object.assign(where, { status: { in: ['ASSIGNED', 'IN_PROGRESS', 'OVERDUE', 'ESCALATED'] }, dueDate: { lt: now } });
  else if (q.status === 'OPEN') where.status = { in: ['ASSIGNED', 'IN_PROGRESS', 'OVERDUE', 'ESCALATED'] };
  else if (q.status) where.status = oneOf(String(q.status), R.TRAINING_STATUSES, 'status');
  if (q.courseId) where.courseId = String(q.courseId);
  if (q.userId) where.userId = q.userId === 'me' ? userId(req) : String(q.userId);
  const [rows, total] = await Promise.all([
    prisma.safetyTrainingAssignment.findMany({ where, orderBy: [{ dueDate: 'asc' }], take: take(req), include: { course: { select: { id: true, code: true, title: true, category: true, validityMonths: true, passingScore: true } }, completion: true } }),
    prisma.safetyTrainingAssignment.count({ where }),
  ]);
  const out = await decorate(rows, ['userId', 'assignedById']);
  res.json({ data: out.map((a) => ({ ...a, overdue: R.trainingOverdue(a, now), expiringSoon: Boolean(a.completion?.expiresAt && new Date(a.completion.expiresAt) < new Date(now.getTime() + 30 * 86400000)), expired: Boolean(a.completion?.expiresAt && new Date(a.completion.expiresAt) < now) })), meta: { total } });
}));
router.get('/training/summary', handle('load the training summary', async (req, res) => {
  const now = new Date();
  const visible = await visibleUserIds(req);
  const where = { tenantId: tenantOf(req), status: { notIn: ['CANCELLED', 'WAIVED'] }, ...(visible ? { userId: { in: visible } } : {}) };
  const rows = await prisma.safetyTrainingAssignment.findMany({ where, select: { status: true, dueDate: true, completion: { select: { expiresAt: true, passed: true } }, courseId: true } });
  const done = rows.filter((r) => r.status === 'COMPLETED');
  const current = done.filter((r) => !r.completion?.expiresAt || new Date(r.completion.expiresAt) >= now);
  res.json({
    assignments: rows.length, completed: done.length, current: current.length,
    overdue: rows.filter((r) => R.trainingOverdue(r, now)).length,
    expiringIn30: done.filter((r) => r.completion?.expiresAt && new Date(r.completion.expiresAt) >= now && new Date(r.completion.expiresAt) < new Date(now.getTime() + 30 * 86400000)).length,
    expired: done.filter((r) => r.completion?.expiresAt && new Date(r.completion.expiresAt) < now).length,
    complianceRate: rows.length ? Math.round((current.length / rows.length) * 100) : null,
  });
}));
router.post('/training/assignments', handle('assign the training', async (req, res) => {
  const course = await prisma.safetyTrainingCourse.findFirst({ where: { id: need(req.body.courseId, 'Course'), tenantId: tenantOf(req), isActive: true } });
  if (!course) refuse(400, 'That course is not on file');
  const ids = [...new Set(list(req.body.userIds))];
  if (!ids.length) refuse(400, 'Pick at least one person');
  const dueDate = dateOf(req.body.dueDate, 'Due date', true);
  const visible = await visibleUserIds(req);
  for (const id of ids) { await personCheck(req, id); if (visible && !visible.includes(id)) refuse(403, 'One of those people is not at your locations.'); }
  const made = await tx(async (db) => {
    const out = [];
    for (const id of ids) {
      const open = await db.safetyTrainingAssignment.findFirst({ where: { courseId: course.id, userId: id, status: { in: ['ASSIGNED', 'IN_PROGRESS', 'OVERDUE', 'ESCALATED'] } } });
      if (open) continue;
      const a = await db.safetyTrainingAssignment.create({ data: { tenantId: tenantOf(req), courseId: course.id, userId: id, assignedById: userId(req), dueDate, notes: text(req.body.notes) } });
      await audit(db, req, { action: 'ASSIGNED', resourceType: 'TRAINING', resourceId: a.id, after: a });
      out.push(a);
    }
    return out;
  });
  res.status(201).json({ created: made.length, skipped: ids.length - made.length, data: made });
}));
async function loadAssignment(req, id) {
  const a = await prisma.safetyTrainingAssignment.findFirst({ where: { id, tenantId: tenantOf(req) }, include: { course: true, completion: true } });
  if (!a) refuse(404, 'Training record not found');
  const visible = await visibleUserIds(req);
  if (visible && !visible.includes(a.userId)) refuse(404, 'Training record not found');
  return a;
}
router.post('/training/assignments/:id/complete', handle('record the completion', async (req, res) => {
  const a = await loadAssignment(req, req.params.id);
  if (a.status === 'COMPLETED') refuse(409, 'This training is already recorded as complete.');
  if (['CANCELLED', 'WAIVED'].includes(a.status)) refuse(409, `This training was ${R.label(a.status)}.`);
  const completedAt = dateOf(req.body.completedAt, 'Completed on') || new Date();
  if (completedAt > new Date(Date.now() + 5 * 60000)) refuse(400, 'Completed on cannot be in the future');
  const score = intOf(req.body.score, 'Score');
  if (a.course.passingScore != null && score == null) refuse(400, 'This course has a test: enter the score.');
  const passed = R.trainingPassed(score, a.course.passingScore);
  const row = await tx(async (db) => {
    if (!passed) {
      const upd = await db.safetyTrainingAssignment.update({ where: { id: a.id }, data: { status: 'IN_PROGRESS', notes: [a.notes, `Not passed (${score}) on ${completedAt.toISOString().slice(0, 10)}`].filter(Boolean).join('\n') } });
      await audit(db, req, { action: 'NOT_PASSED', resourceType: 'TRAINING', resourceId: a.id, after: { score } });
      return { ...upd, passed: false };
    }
    const c = await db.safetyTrainingCompletion.create({ data: { assignmentId: a.id, courseId: a.courseId, userId: a.userId, completedAt, expiresAt: R.trainingExpiry(completedAt, a.course.validityMonths), score, passed, instructorName: text(req.body.instructorName, 120), certificateNumber: text(req.body.certificateNumber, 60), notes: text(req.body.notes) } });
    const upd = await db.safetyTrainingAssignment.update({ where: { id: a.id }, data: { status: 'COMPLETED' } });
    await audit(db, req, { action: 'COMPLETED', resourceType: 'TRAINING', resourceId: a.id, after: c });
    return { ...upd, completion: c, passed: true };
  });
  res.json(row);
}));
router.post('/training/assignments/:id/cancel', handle('cancel the training', async (req, res) => {
  const a = await loadAssignment(req, req.params.id);
  if (['COMPLETED', 'CANCELLED', 'WAIVED'].includes(a.status)) refuse(409, `This training is already ${R.label(a.status)}.`);
  const status = req.body.waive ? 'WAIVED' : 'CANCELLED';
  const reason = need(req.body.reason, 'Reason');
  const row = await tx(async (db) => {
    const u = await db.safetyTrainingAssignment.update({ where: { id: a.id }, data: { status, notes: [a.notes, reason].filter(Boolean).join('\n') } });
    await audit(db, req, { action: status, resourceType: 'TRAINING', resourceId: a.id, before: { status: a.status }, after: { status, notes: reason } });
    return u;
  });
  res.json(row);
}));

// ══ Assistant ═══════════════════════════════════════════════════════════════════════════════════
const TOPICS = [
  ['rates', /trir|dart|recordable|osha|rate|lost time|days since/i],
  ['incidents', /incident|injur|near miss|near-miss|first aid|accident/i],
  ['capas', /corrective|capa|action|overdue|follow.?up/i],
  ['inspections', /inspect|checklist|defect|forklift|crane|extinguisher/i],
  ['permits', /permit|loto|lockout|lock-out|hot work|confined|electrical|energized/i],
  ['observations', /observ|at.?risk|behavio|hazard|ppe|housekeeping/i],
  ['training', /train|course|certif|expir|qualif/i],
  ['stopWork', /stop.?work|swa|halt/i],
];
export function topicsOf(question) {
  const found = TOPICS.filter(([, re]) => re.test(question)).map(([t]) => t);
  return found.length ? found : ['rates', 'incidents', 'capas', 'inspections', 'permits', 'observations', 'stopWork'];
}

async function assistantFacts(req, question, locationId) {
  const topics = topicsOf(question);
  const s = await summary(req, locationId);
  const facts = { asOf: s.asOf, topics, summary: s, records: {} };
  const tenantId = tenantOf(req);
  const loc = locationId ? { locationId } : {};
  if (topics.includes('incidents') || topics.includes('rates')) {
    const rows = await prisma.safetyIncident.findMany({ where: { tenantId, ...loc, occurredAt: { gte: new Date(Date.now() - 365 * 86400000) } }, orderBy: { occurredAt: 'desc' }, take: 25, select: { id: true, incidentNumber: true, type: true, severity: true, status: true, title: true, occurredAt: true, oshaRecordable: true, oshaClassification: true, rootCauseDescription: true, locationId: true } });
    facts.records.incidents = await decorate(rows, []);
  }
  if (topics.includes('capas')) {
    const rows = await prisma.safetyCorrectiveAction.findMany({ where: { tenantId, ...loc, status: { notIn: R.CAPA_DONE } }, orderBy: { dueDate: 'asc' }, take: 25, select: { id: true, capaNumber: true, title: true, status: true, priority: true, dueDate: true, assignedToId: true, locationId: true } });
    facts.records.capas = (await decorate(rows, ['assignedToId'])).map((c) => capaOut(c));
  }
  if (topics.includes('inspections')) {
    const rows = await prisma.safetyInspection.findMany({ where: { tenantId, ...loc, OR: [{ status: { in: R.INSPECTION_OPEN } }, { passed: false, completedAt: { gte: new Date(Date.now() - 90 * 86400000) } }] }, orderBy: { scheduledDate: 'asc' }, take: 25, select: { id: true, inspectionNumber: true, type: true, status: true, scheduledDate: true, passed: true, score: true, assetNumber: true, locationId: true, template: { select: { name: true } }, defects: { where: { status: { not: 'RESOLVED' } }, select: { severity: true, description: true } } } });
    facts.records.inspections = (await decorate(rows, [])).map((i) => inspectionOut(i));
  }
  if (topics.includes('permits')) {
    const rows = await prisma.safetyPermit.findMany({ where: { tenantId, ...loc, status: { in: [...R.PERMIT_LIVE, 'PENDING_REVIEW'] } }, orderBy: { validTo: 'asc' }, take: 25, select: { id: true, permitNumber: true, type: true, status: true, title: true, validTo: true, exactLocation: true, locationId: true } });
    facts.records.permits = await decorate(rows, []);
  }
  if (topics.includes('observations')) {
    const rows = await prisma.safetyObservation.findMany({ where: { tenantId, ...loc, type: { in: ['AT_RISK_BEHAVIOR', 'HAZARD'] }, observedAt: { gte: new Date(Date.now() - 30 * 86400000) } }, orderBy: { observedAt: 'desc' }, take: 20, select: { id: true, observationNumber: true, type: true, category: true, description: true, status: true, observedAt: true, locationId: true } });
    facts.records.observations = await decorate(rows, []);
  }
  if (topics.includes('training')) {
    const visible = await visibleUserIds(req);
    const rows = await prisma.safetyTrainingAssignment.findMany({ where: { tenantId, ...(visible ? { userId: { in: visible } } : {}), status: { in: ['ASSIGNED', 'IN_PROGRESS', 'OVERDUE', 'ESCALATED'] }, dueDate: { lt: new Date(Date.now() + 14 * 86400000) } }, orderBy: { dueDate: 'asc' }, take: 25, select: { id: true, status: true, dueDate: true, userId: true, course: { select: { title: true } } } });
    facts.records.training = await decorate(rows, ['userId']);
  }
  return facts;
}

const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : 'n/a');
const branchOf = (r) => (r.branch ? ` (${r.branch.name})` : '');
/** An answer made only from the records: used when no AI provider is set up, or when it fails. */
export function recordsAnswer(facts) {
  const s = facts.summary; const lines = []; const sources = [];
  const src = (type, id, number) => sources.push({ type, id, number });
  for (const t of facts.topics) {
    if (t === 'rates') {
      lines.push('**Rates and recordables**');
      lines.push(s.rates.trir == null
        ? `- TRIR and DART cannot be worked out: no hours worked are on file for the last 12 months. ${s.rates.recordables12} recordable case(s) in that time.`
        : `- TRIR ${s.rates.trir}, DART ${s.rates.dart} over the last 12 months (${s.rates.recordables12} recordable, ${s.rates.dartCases12} DART, ${Math.round(s.rates.hours).toLocaleString('en-US')} hours).`);
      lines.push(s.daysSinceLastRecordable == null ? '- No recordable case is on file.' : `- ${s.daysSinceLastRecordable} days since the last recordable case (${s.lastRecordable.incidentNumber}).`);
    }
    if (t === 'incidents') {
      lines.push('**Incidents**');
      lines.push(`- ${s.incidents.open} open; ${s.incidents.last90} reported in the last 90 days, ${s.incidents.nearMisses90} of them near misses.`);
      for (const i of (facts.records.incidents || []).slice(0, 6)) { lines.push(`- ${i.incidentNumber} ${day(i.occurredAt)}${branchOf(i)}: ${i.title || R.label(i.type)}, ${R.label(i.severity || i.type)}, ${R.label(i.status)}${i.oshaRecordable ? ', OSHA recordable' : ''}.`); src('incident', i.id, i.incidentNumber); }
    }
    if (t === 'capas') {
      lines.push('**Corrective actions**');
      lines.push(`- ${s.capas.open} open, ${s.capas.overdue} overdue, ${s.capas.pendingVerification} waiting for verification.`);
      for (const c of (facts.records.capas || []).filter((c) => c.overdue).slice(0, 8)) { lines.push(`- ${c.capaNumber} overdue since ${day(c.dueDate)}: ${c.title} (owner ${c.assignedToName || 'unassigned'}, ${R.label(c.priority)}).`); src('capa', c.id, c.capaNumber); }
    }
    if (t === 'inspections') {
      lines.push('**Inspections**');
      lines.push(`- ${s.inspections.open} open, ${s.inspections.overdue} overdue, ${s.inspections.dueThisWeek} due this week.${s.inspections.passRate90 == null ? '' : ` Pass rate ${s.inspections.passRate90}% over ${s.inspections.completed90} completed in 90 days.`}`);
      for (const i of (facts.records.inspections || []).filter((i) => i.overdue || i.passed === false).slice(0, 8)) { lines.push(`- ${i.inspectionNumber} ${i.template?.name || R.label(i.type)}${i.assetNumber ? ` ${i.assetNumber}` : ''}${branchOf(i)}: ${i.overdue ? `overdue since ${day(i.scheduledDate)}` : `failed (score ${i.score}%)${i.defects.length ? `, ${i.defects.length} open defect(s)` : ''}`}.`); src('inspection', i.id, i.inspectionNumber); }
    }
    if (t === 'permits') {
      lines.push('**Permits**');
      lines.push(`- ${s.permits.live} approved or active (${s.permits.active} active); ${s.permits.expiringSoon.length} end within 24 hours.`);
      for (const p of (facts.records.permits || []).slice(0, 8)) { lines.push(`- ${p.permitNumber} ${R.label(p.type)}${branchOf(p)}: ${p.title}, ${R.label(p.status)}, valid to ${p.validTo ? new Date(p.validTo).toISOString().replace('T', ' ').slice(0, 16) : 'n/a'}.`); src('permit', p.id, p.permitNumber); }
    }
    if (t === 'observations') {
      lines.push('**Observations**');
      lines.push(`- ${s.observations.last12Weeks} in the last 12 weeks, ${s.observations.atRisk} at-risk or hazard.`);
      const top = Object.entries(s.observations.atRiskByCategory).sort((a, b) => b[1] - a[1]).slice(0, 3);
      if (top.length) lines.push(`- Most at-risk findings: ${top.map(([c, n]) => `${R.label(c)} (${n})`).join(', ')}.`);
      for (const o of (facts.records.observations || []).filter((o) => o.status === 'OPEN').slice(0, 5)) { lines.push(`- ${o.observationNumber} ${day(o.observedAt)}${branchOf(o)}: ${o.description}`); src('observation', o.id, o.observationNumber); }
    }
    if (t === 'training') {
      lines.push('**Training**');
      lines.push(`- ${s.training.open} open assignment(s), ${s.training.overdue} overdue, ${s.training.completed} completed.`);
      for (const a of (facts.records.training || []).slice(0, 8)) lines.push(`- ${a.userName || 'Someone'}: ${a.course.title}, due ${day(a.dueDate)}${R.trainingOverdue(a) ? ' (overdue)' : ''}.`);
    }
    if (t === 'stopWork') {
      lines.push('**Stop-work**');
      lines.push(s.stopWork.active ? `- ${s.stopWork.active} stop-work in force.` : '- No stop-work is in force.');
      for (const e of s.stopWork.list) { lines.push(`- ${e.eventNumber} ${R.label(e.severity)}: ${e.scopeDescription}, ${R.label(e.status)}.`); src('stopWork', e.id, e.eventNumber); }
    }
  }
  return { answer: lines.join('\n'), sources };
}

router.post('/assistant', handle('answer the question', async (req, res) => {
  const question = need(req.body.question, 'Question').slice(0, 1000);
  const locationId = text(req.body.locationId);
  const facts = await assistantFacts(req, question, locationId);
  const fromRecords = recordsAnswer(facts);
  await aiProvider.ensureInitialized().catch(() => {});
  const providers = aiProvider.getAvailableProviders?.() || [];
  if (!providers.length) return res.json({ ...fromRecords, mode: 'records', topics: facts.topics });
  try {
    const response = await aiProvider.getChatCompletion({
      provider: 'auto', task: 'chat', config: { temperature: 0.1, maxTokens: 900 },
      messages: [
        { role: 'system', content: 'You are the safety assistant of a steel service center. Answer only from the SAFETY RECORDS below. Quote record numbers (INC-, CAPA-, INSP-, permit numbers) for every fact. If the records do not hold the answer, say so plainly. Never invent people, dates or numbers. Keep it short; use bullet points.' },
        { role: 'system', content: `SAFETY RECORDS (as of ${facts.asOf}):\n${JSON.stringify({ summary: facts.summary, records: facts.records }).slice(0, 60000)}` },
        { role: 'user', content: question },
      ],
    });
    const content = response?.choices?.[0]?.message?.content || response?.message?.content || response?.content;
    if (!content) throw new Error('empty answer');
    res.json({ answer: content, sources: fromRecords.sources, mode: 'ai', topics: facts.topics });
  } catch (error) {
    console.error(JSON.stringify({ level: 'warn', msg: 'safety_assistant_ai_failed', kind: error?.name || 'Error' }));
    res.json({ ...fromRecords, mode: 'records', note: 'The AI service did not answer, so this summary is built straight from the records.', topics: facts.topics });
  }
}));

export default router;
