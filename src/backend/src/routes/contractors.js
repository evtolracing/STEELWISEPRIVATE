/**
 * Contractors and visitors (/api/contractors): the approved contractor companies and their workers,
 * visits announced ahead (pre-registration), and who is on site now (check-in and check-out).
 *
 *   GET   /summary                  ?locationId on site now, expected today, insurance running out, last 14 days of visits
 *   GET   /locations                the branches a visit can be at
 *   GET   /hosts                    staff who can host a visitor
 *   GET   /companies                ?search&status ; POST ; PATCH /:id ; POST /:id/status { status, notes }
 *   GET   /workers                  ?companyId&search ; POST ; PATCH /:id ; POST /workers/:id/orientation
 *   GET   /invitations              ?status&locationId&date=today ; POST ; PATCH /:id ; POST /:id/cancel
 *   GET   /kiosk/lookup             ?q= today's invitations and contractor workers matching a name, number or badge
 *   GET   /sign-ins                 ?onSite=true&locationId&from&to&search&type
 *   POST  /sign-ins                 check a person in: a badge number is taken from the document counter
 *   POST  /sign-ins/:id/sign-out    check them out
 *
 * Anyone on staff may run the kiosk (check in, check out) and announce a visit. Changing the registry
 * (companies, workers, approvals, orientation) needs the Contractors pages (contractors:view), the same
 * people who manage contractors today. A contractor is checked in only when lib/peopleAssetsRules.js
 * checkInBlockers finds nothing: an approved company with insurance on file that has not run out, and
 * a worker with orientation done, site training current and site access approved.
 * Visits are kept per branch: a login held to some branches sees and records visits only there.
 */
import { Router } from 'express';
import prisma from '../lib/db.js';
import { readFields } from '../lib/fieldRules.js';
import { has } from '../lib/permissions.js';
import { branchesOf } from '../lib/branchScope.js';
import { checkInBlockers, COMPANY_STATUSES, hoursOnSite, insuranceStatus, VISITOR_TYPES } from '../lib/peopleAssetsRules.js';
import { audit, fullName, handle, refuse } from '../services/peopleAssets.js';
import { nextNumber } from '../services/dropTagService.js';
import { currentScope } from '../lib/branchScope.js';

const router = Router();
const h = (label, fn) => handle('Contractors', label, fn);

/** The registry belongs to the people who manage contractors (the Contractors pages). */
function mustManage(req) {
  const ok = req.access ? has(req.access.grants, 'contractors:view') : ['SUPER_ADMIN', 'TENANT_OWNER', 'ADMIN'].includes(req.user?.role);
  if (!ok) refuse(403, 'Changing the contractor registry is for the people who manage contractors.');
}
/** null = every branch; otherwise the branch ids this request may see. */
function branchIds(req) {
  const scope = currentScope();
  if (scope) return scope.branches;
  return branchesOf(req.user);
}
function mustSeeBranch(req, locationId) {
  const ids = branchIds(req);
  if (ids && !ids.includes(locationId)) refuse(403, 'That location is not one of yours.');
}
const day = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

// ── Look-ups ───────────────────────────────────────────────────────────────────────────────────
router.get('/locations', h('list locations', async (req, res) => {
  const ids = branchIds(req);
  const rows = await prisma.location.findMany({ where: { isActive: true, ...(ids && { id: { in: ids } }) }, select: { id: true, code: true, name: true, isBranch: true }, orderBy: { name: 'asc' } });
  const branches = rows.filter((l) => l.isBranch);
  res.json(branches.length ? branches : rows);
}));

router.get('/hosts', h('list hosts', async (req, res) => {
  const users = await prisma.user.findMany({ where: { isActive: true, customerId: null, role: { notIn: ['CUSTOMER_ADMIN', 'CUSTOMER_BUYER', 'CUSTOMER_VIEWER', 'SUPPLIER_USER', 'CARRIER_USER'] } }, select: { id: true, firstName: true, lastName: true, title: true, role: true, homeLocationId: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] });
  res.json(users.map((u) => ({ id: u.id, name: fullName(u), title: u.title, role: u.role, locationId: u.homeLocationId })));
}));

// ── Companies ──────────────────────────────────────────────────────────────────────────────────
const COMPANY_FIELDS = {
  companyName: { type: 'string', required: true, maxLength: 160 }, contactName: { type: 'string', maxLength: 120 },
  contactEmail: { type: 'string', maxLength: 160 }, contactPhone: { type: 'string', maxLength: 40 },
  insuranceExpiresAt: { type: 'date' }, insuranceVerified: { type: 'boolean' }, safetyProgramVerified: { type: 'boolean' },
  notes: { type: 'string', maxLength: 4000 }, isActive: { type: 'boolean' },
};
function shapeCompany(c, now = new Date()) {
  const workers = c.workers || [];
  return {
    ...c, workers: undefined,
    insuranceStatus: insuranceStatus(c.insuranceExpiresAt, now),
    workerCount: workers.filter((w) => w.isActive).length,
    orientedCount: workers.filter((w) => w.isActive && w.orientationCompletedAt).length,
  };
}

router.get('/companies', h('list companies', async (req, res) => {
  const { search, status } = req.query;
  const where = {};
  if (status && COMPANY_STATUSES.includes(status)) where.approvalStatus = status;
  if (req.query.active !== 'all') where.isActive = true;
  if (search) where.OR = [{ companyName: { contains: String(search), mode: 'insensitive' } }, { contactName: { contains: String(search), mode: 'insensitive' } }];
  const rows = await prisma.safetyContractorCompany.findMany({ where, include: { workers: { select: { isActive: true, orientationCompletedAt: true } } }, orderBy: { companyName: 'asc' } });
  const now = new Date();
  const onSite = await prisma.safetyVisitorSignIn.groupBy({ by: ['companyId'], where: { signedOutAt: null, companyId: { not: null } }, _count: true });
  const here = Object.fromEntries(onSite.map((r) => [r.companyId, r._count]));
  res.json(rows.map((c) => ({ ...shapeCompany(c, now), onSiteNow: here[c.id] || 0 })));
}));

router.post('/companies', h('add a company', async (req, res) => {
  mustManage(req);
  const { data, error } = readFields(req.body, COMPANY_FIELDS, { creating: true });
  if (error) refuse(400, error);
  const clash = await prisma.safetyContractorCompany.findFirst({ where: { companyName: { equals: data.companyName, mode: 'insensitive' } }, select: { id: true } });
  if (clash) refuse(409, `${data.companyName} is already on file.`);
  const c = await prisma.safetyContractorCompany.create({ data: { ...data, tenantId: req.user.organizationId, approvalStatus: 'PENDING' } });
  await audit(prisma, req, { resourceType: 'SafetyContractorCompany', resourceId: c.id, action: 'contractor.company.create', details: { companyName: c.companyName } });
  res.status(201).json(shapeCompany(c));
}));

router.patch('/companies/:id', h('update a company', async (req, res) => {
  mustManage(req);
  const spec = Object.fromEntries(Object.entries(COMPANY_FIELDS).map(([k, v]) => [k, { ...v, required: false }]));
  const { data, error } = readFields(req.body, spec);
  if (error) refuse(400, error);
  if (!Object.keys(data).length) refuse(400, 'Nothing to change');
  const c = await prisma.safetyContractorCompany.update({ where: { id: req.params.id }, data });
  await audit(prisma, req, { resourceType: 'SafetyContractorCompany', resourceId: c.id, action: 'contractor.company.update', details: { changed: Object.keys(data) } });
  res.json(shapeCompany(c));
}));

router.post('/companies/:id/status', h('change a company\'s approval', async (req, res) => {
  mustManage(req);
  const status = String(req.body?.status || '');
  if (!COMPANY_STATUSES.includes(status)) refuse(400, `status must be one of ${COMPANY_STATUSES.join(', ')}`);
  const found = await prisma.safetyContractorCompany.findUnique({ where: { id: req.params.id } });
  if (!found) refuse(404, 'Company not found');
  if (status === 'APPROVED') {
    const ins = insuranceStatus(found.insuranceExpiresAt);
    if (ins === 'MISSING' || ins === 'EXPIRED') refuse(422, `${found.companyName} cannot be approved: its insurance is ${ins === 'MISSING' ? 'not on file' : 'expired'}.`);
    if (!found.insuranceVerified) refuse(422, `${found.companyName} cannot be approved until its certificate of insurance is verified.`);
  }
  const c = await prisma.safetyContractorCompany.update({ where: { id: found.id }, data: {
    approvalStatus: status, approvedById: status === 'APPROVED' ? req.user.id : found.approvedById, approvedAt: status === 'APPROVED' ? new Date() : found.approvedAt,
    ...(req.body?.notes && { notes: String(req.body.notes).slice(0, 4000) }),
  } });
  await audit(prisma, req, { resourceType: 'SafetyContractorCompany', resourceId: c.id, action: 'contractor.company.status', details: { from: found.approvalStatus, to: status } });
  res.json(shapeCompany(c));
}));

// ── Workers ────────────────────────────────────────────────────────────────────────────────────
const WORKER_FIELDS = {
  companyId: { type: 'id', required: true }, firstName: { type: 'string', required: true, maxLength: 80 }, lastName: { type: 'string', required: true, maxLength: 80 },
  email: { type: 'string', maxLength: 160 }, phone: { type: 'string', maxLength: 40 }, orientationCompletedAt: { type: 'date' },
  siteTrainingExpires: { type: 'date' }, siteAccessApproved: { type: 'boolean' }, isActive: { type: 'boolean' },
};
const shapeWorker = (w, now = new Date()) => ({ ...w, name: `${w.firstName} ${w.lastName}`, blockers: checkInBlockers({ company: w.company, worker: w }, now) });

router.get('/workers', h('list workers', async (req, res) => {
  const { companyId, search } = req.query;
  const where = {};
  if (req.query.active !== 'all') where.isActive = true;
  if (companyId) where.companyId = String(companyId);
  if (search) where.OR = [{ firstName: { contains: String(search), mode: 'insensitive' } }, { lastName: { contains: String(search), mode: 'insensitive' } }, { badgeNumber: { contains: String(search), mode: 'insensitive' } }];
  const rows = await prisma.safetyContractorWorker.findMany({ where, include: { company: true }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] });
  const now = new Date();
  res.json(rows.map((w) => shapeWorker(w, now)));
}));

router.post('/workers', h('add a worker', async (req, res) => {
  mustManage(req);
  const { data, error } = readFields(req.body, WORKER_FIELDS, { creating: true });
  if (error) refuse(400, error);
  const company = await prisma.safetyContractorCompany.findUnique({ where: { id: data.companyId } });
  if (!company) refuse(404, 'Company not found');
  const w = await prisma.safetyContractorWorker.create({ data, include: { company: true } });
  await audit(prisma, req, { resourceType: 'SafetyContractorWorker', resourceId: w.id, action: 'contractor.worker.create', details: { companyId: w.companyId } });
  res.status(201).json(shapeWorker(w));
}));

router.patch('/workers/:id', h('update a worker', async (req, res) => {
  mustManage(req);
  const spec = Object.fromEntries(Object.entries(WORKER_FIELDS).filter(([k]) => k !== 'companyId').map(([k, v]) => [k, { ...v, required: false }]));
  const { data, error } = readFields(req.body, spec);
  if (error) refuse(400, error);
  if (!Object.keys(data).length) refuse(400, 'Nothing to change');
  const w = await prisma.safetyContractorWorker.update({ where: { id: req.params.id }, data, include: { company: true } });
  await audit(prisma, req, { resourceType: 'SafetyContractorWorker', resourceId: w.id, action: 'contractor.worker.update', details: { changed: Object.keys(data) } });
  res.json(shapeWorker(w));
}));

router.post('/workers/:id/orientation', h('record an orientation', async (req, res) => {
  mustManage(req);
  const completedAt = req.body?.completedAt ? new Date(req.body.completedAt) : new Date();
  if (Number.isNaN(completedAt.getTime()) || completedAt > new Date(Date.now() + 60000)) refuse(400, 'The orientation date must be today or earlier');
  const months = req.body?.validMonths == null || req.body.validMonths === '' ? 12 : Number(req.body.validMonths);
  if (!(Number.isInteger(months) && months >= 1 && months <= 36)) refuse(400, 'validMonths must be 1 to 36');
  const expires = new Date(completedAt); expires.setUTCMonth(expires.getUTCMonth() + months);
  const w = await prisma.safetyContractorWorker.update({ where: { id: req.params.id }, data: { orientationCompletedAt: completedAt, siteTrainingExpires: expires, siteAccessApproved: req.body?.siteAccessApproved === false ? false : true }, include: { company: true } });
  await audit(prisma, req, { resourceType: 'SafetyContractorWorker', resourceId: w.id, action: 'contractor.worker.orientation', details: { completedAt, expires } });
  res.json(shapeWorker(w));
}));

// ── Invitations (pre-registration) ─────────────────────────────────────────────────────────────
const INVITE_FIELDS = {
  locationId: { type: 'id', required: true }, visitorType: { type: 'enum', values: VISITOR_TYPES, required: true },
  visitorName: { type: 'string', required: true, maxLength: 160 }, visitorCompany: { type: 'string', maxLength: 160 },
  companyId: { type: 'id' }, workerId: { type: 'id' }, email: { type: 'string', maxLength: 160 }, phone: { type: 'string', maxLength: 40 },
  hostUserId: { type: 'id' }, hostName: { type: 'string', maxLength: 160 }, purpose: { type: 'string', maxLength: 500 },
  expectedArrival: { type: 'date', required: true }, expectedDeparture: { type: 'date' }, notes: { type: 'string', maxLength: 2000 },
};
async function fillParties(data) {
  if (data.workerId) {
    const w = await prisma.safetyContractorWorker.findUnique({ where: { id: data.workerId }, include: { company: true } });
    if (!w) refuse(404, 'Contractor worker not found');
    data.companyId = w.companyId; data.visitorType = 'CONTRACTOR';
    data.visitorName = data.visitorName || `${w.firstName} ${w.lastName}`; data.visitorCompany = w.company.companyName;
  } else if (data.companyId) {
    const c = await prisma.safetyContractorCompany.findUnique({ where: { id: data.companyId } });
    if (!c) refuse(404, 'Contractor company not found');
    data.visitorCompany = c.companyName;
  }
  if (data.hostUserId) {
    const u = await prisma.user.findUnique({ where: { id: data.hostUserId }, select: { firstName: true, lastName: true } });
    if (!u) refuse(404, 'Host not found');
    data.hostName = fullName(u);
  }
  if (data.expectedDeparture && data.expectedArrival && data.expectedDeparture < data.expectedArrival) refuse(400, 'The visit cannot end before it starts');
  return data;
}

router.get('/invitations', h('list invitations', async (req, res) => {
  const { status, locationId, date, search } = req.query;
  const where = {};
  const ids = branchIds(req);
  if (ids) where.locationId = { in: ids };
  if (locationId) { mustSeeBranch(req, String(locationId)); where.locationId = String(locationId); }
  if (status) where.status = String(status);
  if (date === 'today') { const d = day(new Date()); where.expectedArrival = { gte: d, lt: new Date(d.getTime() + 86400000) }; }
  if (date === 'upcoming') where.expectedArrival = { gte: day(new Date()) };
  if (search) where.OR = [{ visitorName: { contains: String(search), mode: 'insensitive' } }, { visitorCompany: { contains: String(search), mode: 'insensitive' } }, { inviteNumber: { contains: String(search), mode: 'insensitive' } }];
  const rows = await prisma.contractorInvitation.findMany({ where, orderBy: { expectedArrival: 'asc' }, take: 500 });
  const locs = await prisma.location.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.locationId))] } }, select: { id: true, code: true, name: true } });
  const loc = Object.fromEntries(locs.map((l) => [l.id, l]));
  res.json(rows.map((r) => ({ ...r, location: loc[r.locationId] || null })));
}));

router.post('/invitations', h('announce a visit', async (req, res) => {
  const { data, error } = readFields(req.body, INVITE_FIELDS, { creating: true });
  if (error) refuse(400, error);
  mustSeeBranch(req, data.locationId);
  await fillParties(data);
  if (data.expectedArrival < new Date(Date.now() - 86400000)) refuse(400, 'The visit must be today or later');
  const invite = await prisma.$transaction(async (tx) => {
    const inviteNumber = await nextNumber(tx, 'CONTRACTOR-INVITE', 'INV', 5);
    return tx.contractorInvitation.create({ data: { ...data, inviteNumber, tenantId: req.user.organizationId, createdById: req.user.id } });
  });
  await audit(prisma, req, { resourceType: 'ContractorInvitation', resourceId: invite.id, action: 'contractor.invite.create', details: { inviteNumber: invite.inviteNumber } });
  res.status(201).json(invite);
}));

router.patch('/invitations/:id', h('change a visit', async (req, res) => {
  const spec = Object.fromEntries(Object.entries(INVITE_FIELDS).map(([k, v]) => [k, { ...v, required: false }]));
  const { data, error } = readFields(req.body, spec);
  if (error) refuse(400, error);
  if (!Object.keys(data).length) refuse(400, 'Nothing to change');
  const found = await prisma.contractorInvitation.findUnique({ where: { id: req.params.id } });
  if (!found) refuse(404, 'Visit not found');
  mustSeeBranch(req, found.locationId);
  if (data.locationId) mustSeeBranch(req, data.locationId);
  if (found.status !== 'PENDING') refuse(409, `A visit that is ${found.status.toLowerCase().replace('_', ' ')} cannot be changed.`);
  await fillParties({ ...found, ...data });
  const invite = await prisma.contractorInvitation.update({ where: { id: found.id }, data });
  await audit(prisma, req, { resourceType: 'ContractorInvitation', resourceId: invite.id, action: 'contractor.invite.update', details: { changed: Object.keys(data) } });
  res.json(invite);
}));

router.post('/invitations/:id/cancel', h('cancel a visit', async (req, res) => {
  const found = await prisma.contractorInvitation.findUnique({ where: { id: req.params.id } });
  if (!found) refuse(404, 'Visit not found');
  mustSeeBranch(req, found.locationId);
  const moved = await prisma.contractorInvitation.updateMany({ where: { id: found.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
  if (!moved.count) refuse(409, `A visit that is ${found.status.toLowerCase().replace('_', ' ')} cannot be cancelled.`);
  await audit(prisma, req, { resourceType: 'ContractorInvitation', resourceId: found.id, action: 'contractor.invite.cancel' });
  res.json({ ...found, status: 'CANCELLED' });
}));

// ── Kiosk ──────────────────────────────────────────────────────────────────────────────────────
router.get('/kiosk/lookup', h('look up a visitor', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ invitations: [], workers: [] });
  const ids = branchIds(req);
  const today = day(new Date());
  const [invitations, workers] = await Promise.all([
    prisma.contractorInvitation.findMany({ where: { status: 'PENDING', expectedArrival: { gte: new Date(today.getTime() - 86400000), lt: new Date(today.getTime() + 2 * 86400000) }, ...(ids && { locationId: { in: ids } }), OR: [{ visitorName: { contains: q, mode: 'insensitive' } }, { inviteNumber: { contains: q, mode: 'insensitive' } }, { visitorCompany: { contains: q, mode: 'insensitive' } }] }, take: 10, orderBy: { expectedArrival: 'asc' } }),
    prisma.safetyContractorWorker.findMany({ where: { isActive: true, OR: [{ firstName: { contains: q, mode: 'insensitive' } }, { lastName: { contains: q, mode: 'insensitive' } }, { badgeNumber: { contains: q, mode: 'insensitive' } }, { company: { companyName: { contains: q, mode: 'insensitive' } } }] }, include: { company: true }, take: 10 }),
  ]);
  const now = new Date();
  res.json({ invitations, workers: workers.map((w) => shapeWorker(w, now)) });
}));

// ── Sign-ins ───────────────────────────────────────────────────────────────────────────────────
async function shapeSignIns(rows, now = new Date()) {
  const locs = await prisma.location.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.locationId))] } }, select: { id: true, code: true, name: true } });
  const loc = Object.fromEntries(locs.map((l) => [l.id, l]));
  return rows.map((r) => ({ ...r, location: loc[r.locationId] || null, onSite: !r.signedOutAt, hours: hoursOnSite(r.signedInAt, r.signedOutAt, now) }));
}

router.get('/sign-ins', h('list sign-ins', async (req, res) => {
  const { onSite, locationId, from, to, search, type } = req.query;
  const where = {};
  const ids = branchIds(req);
  if (ids) where.locationId = { in: ids };
  if (locationId) { mustSeeBranch(req, String(locationId)); where.locationId = String(locationId); }
  if (onSite === 'true') where.signedOutAt = null;
  if (type && VISITOR_TYPES.includes(type)) where.visitorType = type;
  const range = {};
  if (from && !Number.isNaN(new Date(from).getTime())) range.gte = new Date(from);
  if (to && !Number.isNaN(new Date(to).getTime())) range.lte = new Date(to);
  if (Object.keys(range).length) where.signedInAt = range;
  if (search) where.OR = [{ visitorName: { contains: String(search), mode: 'insensitive' } }, { company: { contains: String(search), mode: 'insensitive' } }, { badgeNumber: { contains: String(search), mode: 'insensitive' } }, { hostName: { contains: String(search), mode: 'insensitive' } }];
  const rows = await prisma.safetyVisitorSignIn.findMany({ where, orderBy: { signedInAt: 'desc' }, take: onSite === 'true' ? 500 : 300 });
  res.json(await shapeSignIns(rows));
}));

router.post('/sign-ins', h('check a visitor in', async (req, res) => {
  const { data, error } = readFields(req.body, {
    locationId: { type: 'id', required: true }, visitorType: { type: 'enum', values: VISITOR_TYPES }, invitationId: { type: 'id' }, workerId: { type: 'id' },
    visitorName: { type: 'string', maxLength: 160 }, company: { type: 'string', maxLength: 160 }, email: { type: 'string', maxLength: 160 }, phone: { type: 'string', maxLength: 40 },
    hostUserId: { type: 'id' }, purpose: { type: 'string', maxLength: 500 }, orientationConfirmed: { type: 'boolean' }, ndaSigned: { type: 'boolean' },
  }, { creating: true });
  if (error) refuse(400, error);
  mustSeeBranch(req, data.locationId);
  const now = new Date();
  let invite = null;
  if (data.invitationId) {
    invite = await prisma.contractorInvitation.findUnique({ where: { id: data.invitationId } });
    if (!invite) refuse(404, 'Visit not found');
    if (invite.status !== 'PENDING') refuse(409, `This visit is already ${invite.status.toLowerCase().replace('_', ' ')}.`);
    if (invite.locationId !== data.locationId) refuse(409, 'This visit is announced for another location.');
  }
  const workerId = data.workerId || invite?.workerId || null;
  let worker = null;
  let company = null;
  if (workerId) {
    worker = await prisma.safetyContractorWorker.findUnique({ where: { id: workerId }, include: { company: true } });
    if (!worker) refuse(404, 'Contractor worker not found');
    company = worker.company;
    const blockers = checkInBlockers({ company, worker }, now);
    if (blockers.length) return res.status(422).json({ error: `Cannot check in: ${blockers.join(' ')}`, blockers });
    const already = await prisma.safetyVisitorSignIn.findFirst({ where: { workerId, signedOutAt: null }, select: { badgeNumber: true } });
    if (already) refuse(409, `${worker.firstName} ${worker.lastName} is already on site with badge ${already.badgeNumber}.`);
  } else if (invite?.companyId) {
    company = await prisma.safetyContractorCompany.findUnique({ where: { id: invite.companyId } });
  }
  const visitorType = worker ? 'CONTRACTOR' : data.visitorType || invite?.visitorType || 'VISITOR';
  if (visitorType === 'CONTRACTOR' && !worker) refuse(400, 'A contractor is checked in from the registry: pick the worker, or add them to their company first.');
  const visitorName = worker ? `${worker.firstName} ${worker.lastName}` : (data.visitorName || invite?.visitorName || '').trim();
  if (!visitorName) refuse(400, 'Give the visitor\'s name');
  const hostId = data.hostUserId || invite?.hostUserId || null;
  let hostName = invite?.hostName || null;
  if (hostId) {
    const u = await prisma.user.findUnique({ where: { id: hostId }, select: { firstName: true, lastName: true } });
    if (!u) refuse(404, 'Host not found');
    hostName = fullName(u);
  }
  if (!hostName) refuse(400, 'Pick who the visitor is here to see');
  if (!data.orientationConfirmed) refuse(400, 'The visitor must confirm the site safety rules before checking in');
  const signIn = await prisma.$transaction(async (tx) => {
    const badgeNumber = await nextNumber(tx, 'VISITOR-BADGE', 'V', 5);
    const row = await tx.safetyVisitorSignIn.create({ data: {
      tenantId: req.user.organizationId, locationId: data.locationId, visitorName, company: company?.companyName || data.company || invite?.visitorCompany || null,
      hostEmployeeId: hostId, hostName, purpose: data.purpose || invite?.purpose || null, badgeNumber, signedInAt: now,
      orientationConfirmed: true, nda_signed: Boolean(data.ndaSigned), visitorType, companyId: company?.id || null, workerId: worker?.id || null,
      invitationId: invite?.id || null, email: data.email || invite?.email || null, phone: data.phone || invite?.phone || null, signedInById: req.user.id,
    } });
    if (invite) {
      const moved = await tx.contractorInvitation.updateMany({ where: { id: invite.id, status: 'PENDING' }, data: { status: 'CHECKED_IN', signInId: row.id } });
      if (!moved.count) refuse(409, 'This visit was checked in at the same moment by someone else.');
    }
    if (worker) await tx.safetyContractorWorker.update({ where: { id: worker.id }, data: { badgeNumber } });
    return row;
  });
  await audit(prisma, req, { resourceType: 'SafetyVisitorSignIn', resourceId: signIn.id, action: 'contractor.check_in', details: { badgeNumber: signIn.badgeNumber, visitorType } });
  res.status(201).json((await shapeSignIns([signIn]))[0]);
}));

router.post('/sign-ins/:id/sign-out', h('check a visitor out', async (req, res) => {
  const found = await prisma.safetyVisitorSignIn.findUnique({ where: { id: req.params.id } });
  if (!found) refuse(404, 'Sign-in not found');
  mustSeeBranch(req, found.locationId);
  const now = new Date();
  const moved = await prisma.safetyVisitorSignIn.updateMany({ where: { id: found.id, signedOutAt: null }, data: { signedOutAt: now, signedOutById: req.user.id } });
  if (!moved.count) refuse(409, `${found.visitorName} was already checked out.`);
  if (found.invitationId) await prisma.contractorInvitation.updateMany({ where: { id: found.invitationId, status: 'CHECKED_IN' }, data: { status: 'COMPLETED' } });
  await audit(prisma, req, { resourceType: 'SafetyVisitorSignIn', resourceId: found.id, action: 'contractor.check_out' });
  res.json((await shapeSignIns([{ ...found, signedOutAt: now, signedOutById: req.user.id }]))[0]);
}));

// ── Summary ────────────────────────────────────────────────────────────────────────────────────
router.get('/summary', h('read the visitor summary', async (req, res) => {
  const now = new Date();
  const today = day(now);
  const where = {};
  const ids = branchIds(req);
  if (ids) where.locationId = { in: ids };
  if (req.query.locationId) { mustSeeBranch(req, String(req.query.locationId)); where.locationId = String(req.query.locationId); }
  const since = new Date(today.getTime() - 13 * 86400000);
  const [onSite, todayCount, expected, companies, recent] = await Promise.all([
    prisma.safetyVisitorSignIn.findMany({ where: { ...where, signedOutAt: null }, orderBy: { signedInAt: 'asc' } }),
    prisma.safetyVisitorSignIn.count({ where: { ...where, signedInAt: { gte: today } } }),
    prisma.contractorInvitation.findMany({ where: { ...where, status: 'PENDING', expectedArrival: { gte: today, lt: new Date(today.getTime() + 86400000) } }, orderBy: { expectedArrival: 'asc' } }),
    prisma.safetyContractorCompany.findMany({ where: { isActive: true }, select: { id: true, companyName: true, approvalStatus: true, insuranceExpiresAt: true } }),
    prisma.safetyVisitorSignIn.findMany({ where: { ...where, signedInAt: { gte: since } }, select: { signedInAt: true, visitorType: true } }),
  ]);
  const insurance = companies.map((c) => ({ ...c, insuranceStatus: insuranceStatus(c.insuranceExpiresAt, now) })).filter((c) => c.approvalStatus === 'APPROVED' && c.insuranceStatus !== 'VALID');
  const byDay = {};
  for (let i = 0; i < 14; i++) byDay[new Date(since.getTime() + i * 86400000).toISOString().slice(0, 10)] = 0;
  for (const r of recent) { const k = r.signedInAt.toISOString().slice(0, 10); if (k in byDay) byDay[k] += 1; }
  const shaped = await shapeSignIns(onSite, now);
  res.json({
    stats: {
      onSite: shaped.length, contractorsOnSite: shaped.filter((s) => s.visitorType === 'CONTRACTOR').length, visitorsOnSite: shaped.filter((s) => s.visitorType !== 'CONTRACTOR').length,
      checkedInToday: todayCount, expectedToday: expected.length, overEightHours: shaped.filter((s) => s.hours >= 8).length,
      approvedCompanies: companies.filter((c) => c.approvalStatus === 'APPROVED').length, insuranceAttention: insurance.length,
    },
    onSite: shaped, expected, insurance, visitsByDay: Object.entries(byDay).map(([date, count]) => ({ date, count })),
  });
}));

export default router;
