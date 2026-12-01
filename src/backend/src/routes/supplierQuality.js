/**
 * Supplier quality (2026-12-01).
 *
 * A supplier is the Organization (MILL or DISTRIBUTOR) that purchase orders and heats already point
 * at: nothing here keeps a second supplier list. Receiving is not done here either: the receipts
 * shown are the ones the Receive form and the upload file wrote (lib/receiving.js).
 *
 *   GET  /summary                                   the numbers on top of the screens
 *   GET  /options                                   staff, branches and the lists the forms choose from
 *
 *   GET  /suppliers            POST /suppliers      list / add a supplier
 *   GET  /suppliers/:id        PUT  /suppliers/:id  one supplier with everything about it / change it
 *   POST /suppliers/:id/approval                    approve, approve with conditions or disqualify
 *   POST /suppliers/:id/contacts          PUT, DELETE /contacts/:id
 *   POST /suppliers/:id/certifications    PUT, DELETE /certifications/:id
 *
 *   GET  /receipts                                  receipts from suppliers and where their inspection stands
 *   GET  /inspections          POST /inspections    list / start one for a receipt or a stock item
 *   GET  /inspections/:id      PUT  /inspections/:id   one inspection / save what was measured
 *   POST /inspections/:id/complete                  pass it, fail it (raises a nonconformance and holds the item) or accept with a deviation
 *
 *   GET  /nonconformances      POST /nonconformances
 *   GET  /nonconformances/:id  PUT  /nonconformances/:id
 *   POST /nonconformances/:id/disposition           use as is, return to vendor, scrap or rework
 *   POST /nonconformances/:id/close
 *
 *   GET  /scars                POST /scars
 *   GET  /scars/:id            PUT  /scars/:id
 *   POST /scars/:id/issue | response | effectiveness | close | cancel
 *   PUT  /scars/:id/steps/:step                     due date and notes of one of D1 to D8
 *   POST /scars/:id/steps/:step/complete | reopen
 *
 *   GET  /scorecards?month=YYYY-MM                  every supplier's score for a month
 *   GET  /scorecards/supplier/:id                   one supplier, month by month
 *   POST /scorecards/compute { from, to }           work the months out again from the records
 */
import { Router } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../lib/db.js';
import { createNumbered, padded } from '../lib/numbering.js';
import { placeHold, releaseHold } from '../lib/holds.js';
import { Refuse, refuse, handle as wrap, branchIds, inBranch, visible, text, num, dayField, paging, namesOf, staffId, audit, dec } from '../lib/qualityRoute.js';
import {
  SUPPLIER_TYPES, APPROVAL_STATUSES, RISK_LEVELS, CONTACT_DEPARTMENTS, SAMPLING_PLANS, DEFECT_TYPES, SEVERITIES, DISPOSITIONS, SCAR_OPEN, RESPONSE_DAYS, EFFECTIVENESS_DAYS,
  approvalDenial, certificateState, sampleSize, inspectionPlan, applyMeasured, inspectionResult, defectTypeOf, severityOf, describeFailures,
  dispositionDenial, closeSncDenial, releasesHold, releasedOnClose, monthStart, SCORE_WEIGHTS, GRADE_FLOORS, itemSupplierId,
} from '../lib/supplierQualityRules.js';
import { EIGHT_D, addDays, describeSteps, stepsDone, currentStep, effectivenessDenial, stepsReopenedByFailedCheck, closeDenial } from '../lib/eightDRules.js';
import { createSteps, stepsOf, completeStep, reopenStep, reopenSteps, editStep } from '../lib/eightDStore.js';
import { computeScorecards } from '../lib/supplierScorecard.js';

const router = Router();
const handle = (label, fn) => wrap('Supplier quality', label, fn);
const SUPPLIER = { type: { in: SUPPLIER_TYPES } };
const ORG = { id: true, code: true, name: true, type: true, city: true, state: true, country: true, isActive: true };
const NOT_FROM_A_SUPPLIER = ['CUSTOMER_RETURN', 'CUT_PIECE'];

async function supplierOr404(id, db = prisma) {
  const org = await db.organization.findFirst({ where: { id: String(id), ...SUPPLIER } });
  if (!org) refuse(404, 'Supplier not found');
  return org;
}
/** The supplier's quality record; made on first use for a supplier added outside these screens. */
const profileOf = (db, organizationId) => db.supplierProfile.upsert({ where: { organizationId }, update: {}, create: { organizationId } });
const orgsById = async (ids) => {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return {};
  return Object.fromEntries((await prisma.organization.findMany({ where: { id: { in: wanted } }, select: ORG })).map((o) => [o.id, o]));
};
const certOut = (c) => ({ ...c, state: certificateState(c.expiryDate) });

// ── Summary and options ─────────────────────────────────────────────────────────────────────────
router.get('/summary', handle('load the summary', async (_req, res) => {
  const ids = branchIds();
  const scope = inBranch();
  const today = new Date();
  const soon = addDays(today, 60);
  const [suppliers, profiles, expiring, expired, awaiting, inspections, sncs, scars] = await Promise.all([
    prisma.organization.count({ where: { ...SUPPLIER, isActive: true } }),
    prisma.supplierProfile.groupBy({ by: ['approvalStatus'], _count: true }),
    prisma.supplierCertification.count({ where: { expiryDate: { gte: addDays(today, 0), lte: soon } } }),
    prisma.supplierCertification.count({ where: { expiryDate: { lt: addDays(today, 0) } } }),
    prisma.$queryRaw`
      SELECT count(*)::int AS n FROM "MaterialMovement" m
      JOIN "Coil" c ON c."id" = m."coilId" LEFT JOIN "Heat" h ON h."id" = c."heatId"
      LEFT JOIN "OrderLine" ol ON ol."id" = m."orderLineId" LEFT JOIN "Order" po ON po."id" = ol."orderId" AND po."orderType" = 'PO'
      JOIN "Organization" s ON s."id" = COALESCE(po."sellerId", h."millId") AND s."type" IN ('MILL', 'DISTRIBUTOR')
      WHERE m."movementType" = 'RECEIVE' AND COALESCE(m."reasonCode", '') NOT IN ('CUSTOMER_RETURN', 'CUT_PIECE')
        AND m."createdAt" >= ${addDays(today, -30)}
        AND NOT EXISTS (SELECT 1 FROM "IncomingInspection" i WHERE i."receiptMovementId" = m."id")
        ${ids ? Prisma.sql`AND m."toLocationId" = ANY(${ids})` : Prisma.empty}`,
    prisma.incomingInspection.groupBy({ by: ['status'], where: scope, _count: true }),
    prisma.supplierNonconformance.groupBy({ by: ['status'], where: scope, _count: true }),
    prisma.scar.findMany({ where: { status: { in: ['DRAFT', ...SCAR_OPEN] } }, select: { status: true, responseDueDate: true, supplierRespondedAt: true } }),
  ]);
  const by = (rows, key) => Object.fromEntries(rows.map((r) => [r[key], r._count]));
  const cut = addDays(today, 0);
  res.json({
    suppliers: { total: suppliers, ...Object.fromEntries(APPROVAL_STATUSES.map((s) => [s, by(profiles, 'approvalStatus')[s] || 0])) },
    certifications: { expiringIn60Days: expiring, expired },
    receipts: { awaitingInspection30Days: awaiting[0].n },
    inspections: by(inspections, 'status'),
    nonconformances: by(sncs, 'status'),
    scars: { open: scars.length, draft: scars.filter((s) => s.status === 'DRAFT').length, responseOverdue: scars.filter((s) => s.status === 'ISSUED' && s.responseDueDate && s.responseDueDate < cut).length },
  });
}));

router.get('/options', handle('load the lists', async (_req, res) => {
  const [staff, suppliers] = await Promise.all([
    prisma.user.findMany({ where: { isActive: true, customerId: null, role: { notIn: ['CUSTOMER_ADMIN', 'CUSTOMER_BUYER', 'CUSTOMER_VIEWER', 'SUPPLIER_USER', 'CARRIER_USER'] } }, select: { id: true, firstName: true, lastName: true, role: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], take: 500 }),
    prisma.organization.findMany({ where: { ...SUPPLIER, isActive: true }, select: { id: true, code: true, name: true, type: true }, orderBy: { name: 'asc' }, take: 1000 }),
  ]);
  res.json({
    staff: staff.map((u) => ({ id: u.id, name: `${u.firstName || ''} ${u.lastName || ''}`.trim(), role: u.role })), suppliers,
    approvalStatuses: APPROVAL_STATUSES, riskLevels: RISK_LEVELS, contactDepartments: CONTACT_DEPARTMENTS, samplingPlans: SAMPLING_PLANS,
    defectTypes: DEFECT_TYPES, severities: SEVERITIES, dispositions: DISPOSITIONS, supplierTypes: SUPPLIER_TYPES,
    eightD: EIGHT_D.map(({ step, code, title, hint }) => ({ step, code, title, hint })), responseDays: RESPONSE_DAYS,
    scoreWeights: SCORE_WEIGHTS, gradeFloors: GRADE_FLOORS,
  });
}));

// ── Suppliers ───────────────────────────────────────────────────────────────────────────────────
router.get('/suppliers', handle('load the suppliers', async (req, res) => {
  const search = text(req.query.search, 100);
  const status = text(req.query.status, 20);
  if (status && !APPROVAL_STATUSES.includes(status)) refuse(400, `status must be one of: ${APPROVAL_STATUSES.join(', ')}`);
  const orgs = await prisma.organization.findMany({
    where: { ...SUPPLIER, ...(SUPPLIER_TYPES.includes(req.query.type) && { type: req.query.type }), ...(req.query.includeInactive === 'true' ? {} : { isActive: true }), ...(search && { OR: [{ name: { contains: search, mode: 'insensitive' } }, { code: { contains: search, mode: 'insensitive' } }, { city: { contains: search, mode: 'insensitive' } }] }) },
    select: { ...ORG, phone: true, email: true, paymentTerms: true }, orderBy: { name: 'asc' }, take: 1000,
  });
  const ids = orgs.map((o) => o.id);
  const [profiles, contacts, certs, sncs, scars, scores] = await Promise.all([
    prisma.supplierProfile.findMany({ where: { organizationId: { in: ids } } }),
    prisma.supplierContact.findMany({ where: { organizationId: { in: ids }, isActive: true }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] }),
    prisma.supplierCertification.findMany({ where: { organizationId: { in: ids } }, orderBy: { expiryDate: 'asc' } }),
    prisma.supplierNonconformance.groupBy({ by: ['supplierId'], where: { supplierId: { in: ids }, status: { not: 'CLOSED' } }, _count: true }),
    prisma.scar.groupBy({ by: ['supplierId'], where: { supplierId: { in: ids }, status: { in: ['DRAFT', ...SCAR_OPEN] } }, _count: true }),
    prisma.supplierScorecard.findMany({ where: { supplierId: { in: ids } }, orderBy: { periodStart: 'desc' }, select: { supplierId: true, periodStart: true, weightedScore: true, grade: true } }),
  ]);
  const one = (rows, key) => { const m = new Map(); for (const r of rows) if (!m.has(r[key])) m.set(r[key], r); return m; };
  const many = (rows, key) => { const m = new Map(); for (const r of rows) m.set(r[key], [...(m.get(r[key]) || []), r]); return m; };
  const profile = one(profiles, 'organizationId'); const contact = one(contacts, 'organizationId'); const cert = many(certs, 'organizationId');
  const snc = one(sncs, 'supplierId'); const scar = one(scars, 'supplierId'); const score = one(scores, 'supplierId');
  const rows = orgs.map((o) => {
    const p = profile.get(o.id);
    const cs = (cert.get(o.id) || []).map(certOut);
    const s = score.get(o.id);
    return {
      ...o, approvalStatus: p?.approvalStatus || 'PENDING', approvalDate: p?.approvalDate || null, riskLevel: p?.riskLevel || 'MEDIUM', commodities: p?.commodities || null, nextAuditDate: p?.nextAuditDate || null,
      primaryContact: contact.get(o.id) ? { name: contact.get(o.id).name, title: contact.get(o.id).title, email: contact.get(o.id).email, phone: contact.get(o.id).phone } : null,
      certifications: cs.map((c) => ({ id: c.id, certType: c.certType, expiryDate: c.expiryDate, state: c.state })),
      certificateAlert: cs.some((c) => c.state === 'EXPIRED') ? 'EXPIRED' : cs.some((c) => c.state === 'EXPIRING') ? 'EXPIRING' : null,
      openNonconformances: snc.get(o.id)?._count || 0, openScars: scar.get(o.id)?._count || 0,
      latestScore: s ? { periodStart: s.periodStart, weightedScore: dec(s.weightedScore), grade: s.grade } : null,
    };
  }).filter((r) => !status || r.approvalStatus === status);
  res.json({ data: rows, meta: { total: rows.length } });
}));

function orgFields(body, creating) {
  const data = {};
  const put = (key, max, required) => {
    if (body[key] === undefined && !creating) return;
    const v = text(body[key], max);
    if (required && !v) refuse(400, `${required} is required`);
    data[key] = v;
  };
  put('name', 200, 'The supplier name'); put('address', 300); put('city', 100); put('state', 50); put('postalCode', 20);
  put('phone', 50); put('email', 200); put('paymentTerms', 100);
  if (body.country !== undefined || creating) data.country = text(body.country, 60) || 'USA';
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) refuse(400, 'That email address is not valid');
  if (body.type !== undefined || creating) {
    if (!SUPPLIER_TYPES.includes(body.type)) refuse(400, 'A supplier is a mill or a distributor');
    data.type = body.type;
  }
  return data;
}
function profileFields(body) {
  const data = {};
  if (body.commodities !== undefined) data.commodities = text(body.commodities, 500);
  if (body.notes !== undefined) data.notes = text(body.notes, 2000);
  if (body.riskLevel !== undefined) {
    if (!RISK_LEVELS.includes(body.riskLevel)) refuse(400, `Risk must be one of: ${RISK_LEVELS.join(', ')}`);
    data.riskLevel = body.riskLevel;
  }
  if (body.lastAuditDate !== undefined) data.lastAuditDate = dayField(body.lastAuditDate, 'The last audit date');
  if (body.nextAuditDate !== undefined) data.nextAuditDate = dayField(body.nextAuditDate, 'The next audit date');
  return data;
}

router.post('/suppliers', handle('add the supplier', async (req, res) => {
  const body = req.body || {};
  const data = orgFields(body, true);
  const code = (text(body.code, 40) || data.name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30)).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{1,39}$/.test(code)) refuse(400, 'The supplier code is letters, numbers and dashes');
  if (await prisma.organization.findUnique({ where: { code }, select: { id: true } })) refuse(409, `The code ${code} is already in use`);
  const org = await prisma.$transaction(async (tx) => {
    const made = await tx.organization.create({ data: { ...data, code } });
    await tx.supplierProfile.create({ data: { organizationId: made.id, ...profileFields(body) } });
    await audit(tx, req, 'SUPPLIER_ADDED', 'Organization', made.id, { code, name: made.name, type: made.type }, 'CREATE');
    return made;
  });
  res.status(201).json({ id: org.id, code: org.code, name: org.name });
}));

router.get('/suppliers/:id', handle('load the supplier', async (req, res) => {
  const org = await supplierOr404(req.params.id);
  const scope = inBranch();
  const [profile, contacts, certs, events, inspections, sncs, scars, scores, poCount, heats] = await Promise.all([
    profileOf(prisma, org.id),
    prisma.supplierContact.findMany({ where: { organizationId: org.id, isActive: true }, orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }] }),
    prisma.supplierCertification.findMany({ where: { organizationId: org.id }, orderBy: { expiryDate: 'asc' } }),
    prisma.supplierApprovalEvent.findMany({ where: { organizationId: org.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.incomingInspection.findMany({ where: { supplierId: org.id, ...scope }, orderBy: { createdAt: 'desc' }, take: 15, select: { id: true, inspectionNumber: true, status: true, createdAt: true, inspectedAt: true, lotQty: true, unit: true } }),
    prisma.supplierNonconformance.findMany({ where: { supplierId: org.id, ...scope }, orderBy: { createdAt: 'desc' }, take: 15, select: { id: true, sncNumber: true, status: true, defectType: true, severity: true, disposition: true, qtyAffected: true, unit: true, createdAt: true } }),
    prisma.scar.findMany({ where: { supplierId: org.id }, orderBy: { createdAt: 'desc' }, take: 15, select: { id: true, scarNumber: true, status: true, title: true, severity: true, responseDueDate: true, createdAt: true } }),
    prisma.supplierScorecard.findMany({ where: { supplierId: org.id }, orderBy: { periodStart: 'desc' }, take: 12 }),
    prisma.order.count({ where: { orderType: 'PO', sellerId: org.id } }),
    prisma.heat.count({ where: { millId: org.id } }),
  ]);
  const names = await namesOf([profile.approvedById, ...events.map((e) => e.changedById)]);
  res.json({
    ...org, profile: { ...profile, approvedBy: names[profile.approvedById] || null },
    contacts, certifications: certs.map(certOut),
    approvalHistory: events.map((e) => ({ ...e, changedBy: names[e.changedById] || null })),
    inspections: inspections.map((i) => ({ ...i, lotQty: dec(i.lotQty) })),
    nonconformances: sncs.map((s) => ({ ...s, qtyAffected: dec(s.qtyAffected) })), scars,
    scorecards: scores.map(scoreOut), purchaseOrders: poCount, heats,
  });
}));

router.put('/suppliers/:id', handle('save the supplier', async (req, res) => {
  const org = await supplierOr404(req.params.id);
  const body = req.body || {};
  const data = orgFields(body, false);
  const pdata = profileFields(body);
  if (body.isActive !== undefined) data.isActive = Boolean(body.isActive);
  await prisma.$transaction(async (tx) => {
    if (Object.keys(data).length) await tx.organization.update({ where: { id: org.id }, data });
    await tx.supplierProfile.upsert({ where: { organizationId: org.id }, update: pdata, create: { organizationId: org.id, ...pdata } });
    await audit(tx, req, 'SUPPLIER_CHANGED', 'Organization', org.id, { code: org.code, changed: [...Object.keys(data), ...Object.keys(pdata)] });
  });
  res.json({ id: org.id });
}));

// Approving, restricting or disqualifying a supplier is its own right (supplierQuality:approve): the gate checks it.
router.post('/suppliers/:id/approval', handle('change the approval', async (req, res) => {
  const org = await supplierOr404(req.params.id);
  const to = String(req.body?.status || '').toUpperCase();
  const reason = text(req.body?.reason, 1000);
  const profile = await prisma.$transaction(async (tx) => {
    const now = await profileOf(tx, org.id);
    const no = approvalDenial(now.approvalStatus, to, reason);
    if (no) refuse(409, no);
    const claimed = await tx.supplierProfile.updateMany({ where: { organizationId: org.id, approvalStatus: now.approvalStatus }, data: { approvalStatus: to, approvalDate: new Date(), approvedById: req.user.id, approvalNotes: reason } });
    if (!claimed.count) refuse(409, 'This supplier was just changed by someone else. Reload and try again.');
    await tx.supplierApprovalEvent.create({ data: { organizationId: org.id, fromStatus: now.approvalStatus, toStatus: to, reason, changedById: req.user.id } });
    await audit(tx, req, 'SUPPLIER_APPROVAL_CHANGED', 'Organization', org.id, { code: org.code, from: now.approvalStatus, to, reason });
    return tx.supplierProfile.findUnique({ where: { organizationId: org.id } });
  });
  res.json(profile);
}));

function contactFields(body, creating) {
  const data = {};
  if (creating || body.name !== undefined) { data.name = text(body.name, 150); if (!data.name) refuse(400, 'The contact needs a name'); }
  for (const [key, max] of [['title', 150], ['email', 200], ['phone', 50]]) if (creating || body[key] !== undefined) data[key] = text(body[key], max);
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) refuse(400, 'That email address is not valid');
  if (creating || body.department !== undefined) {
    data.department = body.department || 'QUALITY';
    if (!CONTACT_DEPARTMENTS.includes(data.department)) refuse(400, `Department must be one of: ${CONTACT_DEPARTMENTS.join(', ')}`);
  }
  if (body.isPrimary !== undefined) data.isPrimary = Boolean(body.isPrimary);
  return data;
}
router.post('/suppliers/:id/contacts', handle('add the contact', async (req, res) => {
  const org = await supplierOr404(req.params.id);
  const data = contactFields(req.body || {}, true);
  const made = await prisma.$transaction(async (tx) => {
    if (data.isPrimary) await tx.supplierContact.updateMany({ where: { organizationId: org.id }, data: { isPrimary: false } });
    return tx.supplierContact.create({ data: { ...data, organizationId: org.id } });
  });
  res.status(201).json(made);
}));
router.put('/contacts/:id', handle('save the contact', async (req, res) => {
  const row = await prisma.supplierContact.findUnique({ where: { id: req.params.id } });
  if (!row) refuse(404, 'Contact not found');
  const data = contactFields(req.body || {}, false);
  const saved = await prisma.$transaction(async (tx) => {
    if (data.isPrimary) await tx.supplierContact.updateMany({ where: { organizationId: row.organizationId, id: { not: row.id } }, data: { isPrimary: false } });
    return tx.supplierContact.update({ where: { id: row.id }, data });
  });
  res.json(saved);
}));
router.delete('/contacts/:id', handle('remove the contact', async (req, res) => {
  const done = await prisma.supplierContact.updateMany({ where: { id: req.params.id, isActive: true }, data: { isActive: false, isPrimary: false } });
  if (!done.count) refuse(404, 'Contact not found');
  res.json({ removed: true });
}));

function certFields(body, creating) {
  const data = {};
  if (creating || body.certType !== undefined) { data.certType = text(body.certType, 100); if (!data.certType) refuse(400, 'Say which certificate it is (for example ISO 9001:2015)'); }
  for (const [key, max] of [['certNumber', 100], ['issuedBy', 150]]) if (creating || body[key] !== undefined) data[key] = text(body[key], max);
  if (creating || body.issueDate !== undefined) data.issueDate = dayField(body.issueDate, 'The issue date');
  if (creating || body.expiryDate !== undefined) data.expiryDate = dayField(body.expiryDate, 'The expiry date');
  if (data.issueDate && data.expiryDate && data.expiryDate < data.issueDate) refuse(400, 'The certificate cannot expire before it was issued');
  return data;
}
router.post('/suppliers/:id/certifications', handle('add the certificate', async (req, res) => {
  const org = await supplierOr404(req.params.id);
  res.status(201).json(certOut(await prisma.supplierCertification.create({ data: { ...certFields(req.body || {}, true), organizationId: org.id } })));
}));
router.put('/certifications/:id', handle('save the certificate', async (req, res) => {
  const row = await prisma.supplierCertification.findUnique({ where: { id: req.params.id } });
  if (!row) refuse(404, 'Certificate not found');
  const data = certFields(req.body || {}, false);
  const issue = data.issueDate === undefined ? row.issueDate : data.issueDate; const expiry = data.expiryDate === undefined ? row.expiryDate : data.expiryDate;
  if (issue && expiry && expiry < issue) refuse(400, 'The certificate cannot expire before it was issued');
  res.json(certOut(await prisma.supplierCertification.update({ where: { id: row.id }, data })));
}));
router.delete('/certifications/:id', handle('remove the certificate', async (req, res) => {
  const done = await prisma.supplierCertification.deleteMany({ where: { id: req.params.id } });
  if (!done.count) refuse(404, 'Certificate not found');
  res.json({ removed: true });
}));

// ── Receipts: what came in from suppliers, and where its inspection stands ──────────────────────
const RECEIPT_STATES = ['AWAITING', 'PENDING', 'IN_PROGRESS', 'PASSED', 'FAILED', 'CONDITIONAL'];
router.get('/receipts', handle('load the receipts', async (req, res) => {
  const { take, skip } = paging(req.query, 200, 50);
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 400);
  const since = addDays(new Date(), -days);
  const state = text(req.query.state, 20);
  if (state && !RECEIPT_STATES.includes(state)) refuse(400, `state must be one of: ${RECEIPT_STATES.join(', ')}`);
  const supplierId = text(req.query.supplierId, 60);
  const search = text(req.query.search, 80);
  const ids = branchIds();
  const like = search ? `%${search.replace(/[%_\\]/g, '\\$&')}%` : null;
  const base = Prisma.sql`
    FROM "MaterialMovement" m
    JOIN "Coil" c ON c."id" = m."coilId"
    LEFT JOIN "Heat" h ON h."id" = c."heatId"
    LEFT JOIN "Grade" g ON g."id" = c."gradeId"
    LEFT JOIN "Location" l ON l."id" = m."toLocationId"
    LEFT JOIN "OrderLine" ol ON ol."id" = m."orderLineId"
    LEFT JOIN "Order" po ON po."id" = ol."orderId" AND po."orderType" = 'PO'
    JOIN "Organization" s ON s."id" = COALESCE(po."sellerId", h."millId") AND s."type" IN ('MILL', 'DISTRIBUTOR')
    LEFT JOIN "IncomingInspection" i ON i."receiptMovementId" = m."id"
    WHERE m."movementType" = 'RECEIVE' AND COALESCE(m."reasonCode", '') NOT IN (${Prisma.join(NOT_FROM_A_SUPPLIER)}) AND m."createdAt" >= ${since}
      ${ids ? Prisma.sql`AND m."toLocationId" = ANY(${ids})` : Prisma.empty}
      ${supplierId ? Prisma.sql`AND s."id" = ${supplierId}` : Prisma.empty}
      ${like ? Prisma.sql`AND (c."coilNumber" ILIKE ${like} OR h."heatNumber" ILIKE ${like} OR po."orderNumber" ILIKE ${like} OR s."name" ILIKE ${like})` : Prisma.empty}`;
  const stateIs = state ? Prisma.sql`AND COALESCE(i."status", 'AWAITING') = ${state}` : Prisma.empty;
  const [rows, counts] = await Promise.all([
    prisma.$queryRaw`
      SELECT m."id", m."createdAt" AS "receivedAt", m."qtyMoved"::float8 AS "qty", m."unit", m."notes",
             c."id" AS "coilId", c."coilNumber", c."form", c."status" AS "itemStatus", c."qcStatus", c."thicknessIn"::float8 AS "thicknessIn", c."widthIn"::float8 AS "widthIn", c."lengthIn"::float8 AS "lengthIn",
             h."id" AS "heatId", h."heatNumber", (h."mtrDocumentId" IS NOT NULL) AS "hasMtr", g."code" AS "gradeCode",
             l."id" AS "locationId", l."code" AS "locationCode", l."name" AS "locationName",
             s."id" AS "supplierId", s."name" AS "supplierName", s."code" AS "supplierCode",
             po."id" AS "orderId", po."orderNumber", ol."lineNumber", COALESCE(po."promisedDate", po."requiredDate") AS "promisedDate",
             i."id" AS "inspectionId", i."inspectionNumber", COALESCE(i."status", 'AWAITING') AS "state"
      ${base} ${stateIs}
      ORDER BY m."createdAt" DESC, m."id" LIMIT ${take} OFFSET ${skip}`,
    prisma.$queryRaw`SELECT COALESCE(i."status", 'AWAITING') AS "state", count(*)::int AS "n" ${base} GROUP BY 1`,
  ]);
  const byState = Object.fromEntries(RECEIPT_STATES.map((s) => [s, 0]));
  for (const c of counts) byState[c.state] = c.n;
  const all = Object.values(byState).reduce((a, b) => a + b, 0);
  res.json({ data: rows, meta: { total: state ? byState[state] : all, limit: take, offset: skip, days, counts: { ...byState, ALL: all } } });
}));

// ── Incoming inspections ────────────────────────────────────────────────────────────────────────
const INSPECTION_STATUSES = ['PENDING', 'IN_PROGRESS', 'PASSED', 'FAILED', 'CONDITIONAL'];
const LIVE = ['PENDING', 'IN_PROGRESS'];

async function decorateInspections(rows) {
  const [coils, heats, grades, locations, orders, suppliers, names] = await Promise.all([
    prisma.coil.findMany({ where: { id: { in: rows.map((r) => r.coilId).filter(Boolean) } }, select: { id: true, coilNumber: true, form: true, status: true, qcStatus: true, thicknessIn: true, widthIn: true, lengthIn: true } }),
    prisma.heat.findMany({ where: { id: { in: rows.map((r) => r.heatId).filter(Boolean) } }, select: { id: true, heatNumber: true, mtrDocumentId: true } }),
    prisma.grade.findMany({ where: { id: { in: rows.map((r) => r.gradeId).filter(Boolean) } }, select: { id: true, code: true, name: true } }),
    prisma.location.findMany({ where: { id: { in: rows.map((r) => r.locationId).filter(Boolean) } }, select: { id: true, code: true, name: true } }),
    prisma.order.findMany({ where: { id: { in: rows.map((r) => r.orderId).filter(Boolean) } }, select: { id: true, orderNumber: true, promisedDate: true, requiredDate: true } }),
    orgsById(rows.map((r) => r.supplierId)),
    namesOf(rows.flatMap((r) => [r.inspectedById, r.createdById])),
  ]);
  const by = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
  const c = by(coils); const h = by(heats); const g = by(grades); const l = by(locations); const o = by(orders);
  return rows.map((r) => ({
    ...r, lotQty: dec(r.lotQty),
    supplier: suppliers[r.supplierId] || null,
    item: c[r.coilId] ? { ...c[r.coilId], thicknessIn: dec(c[r.coilId].thicknessIn), widthIn: dec(c[r.coilId].widthIn), lengthIn: dec(c[r.coilId].lengthIn) } : null,
    heat: h[r.heatId] ? { id: h[r.heatId].id, heatNumber: h[r.heatId].heatNumber, hasMtr: Boolean(h[r.heatId].mtrDocumentId), mtrDocumentId: h[r.heatId].mtrDocumentId } : null,
    grade: g[r.gradeId] || null, location: l[r.locationId] || null, purchaseOrder: o[r.orderId] || null,
    inspectedBy: names[r.inspectedById] || null, createdBy: names[r.createdById] || null,
  }));
}

router.get('/inspections', handle('load the inspections', async (req, res) => {
  const { take, skip } = paging(req.query);
  const where = { ...inBranch() };
  const status = text(req.query.status, 20);
  if (status === 'OPEN') where.status = { in: LIVE };
  else if (status === 'DONE') where.status = { notIn: LIVE };
  else if (status) { if (!INSPECTION_STATUSES.includes(status)) refuse(400, `status must be one of: ${INSPECTION_STATUSES.join(', ')}, OPEN, DONE`); where.status = status; }
  if (req.query.supplierId) where.supplierId = String(req.query.supplierId);
  const search = text(req.query.search, 80);
  if (search) {
    const [coils, heats] = await Promise.all([
      prisma.coil.findMany({ where: { coilNumber: { contains: search, mode: 'insensitive' } }, select: { id: true }, take: 200 }),
      prisma.heat.findMany({ where: { heatNumber: { contains: search, mode: 'insensitive' } }, select: { id: true }, take: 200 }),
    ]);
    where.AND = [{ OR: [{ inspectionNumber: { contains: search, mode: 'insensitive' } }, { coilId: { in: coils.map((c) => c.id) } }, { heatId: { in: heats.map((h) => h.id) } }] }];
  }
  const [rows, total, counts] = await Promise.all([
    prisma.incomingInspection.findMany({ where, take, skip, orderBy: [{ createdAt: 'desc' }, { inspectionNumber: 'desc' }], select: { id: true, inspectionNumber: true, supplierId: true, coilId: true, heatId: true, gradeId: true, orderId: true, locationId: true, samplingPlan: true, lotQty: true, unit: true, lotPieces: true, sampleSize: true, status: true, mtrChecked: true, mtrMatches: true, inspectedById: true, inspectedAt: true, createdById: true, createdAt: true } }),
    prisma.incomingInspection.count({ where }),
    prisma.incomingInspection.groupBy({ by: ['status'], where: inBranch(), _count: true }),
  ]);
  res.json({ data: await decorateInspections(rows), meta: { total, limit: take, offset: skip, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) } });
}));

async function inspectionOr404(id) {
  const row = await prisma.incomingInspection.findUnique({ where: { id: String(id) }, include: { nonconformances: { select: { id: true, sncNumber: true, status: true, disposition: true } } } });
  if (!row || !visible(row)) refuse(404, 'Inspection not found');
  return row;
}
const inspectionOut = async (row) => {
  const [out] = await decorateInspections([row]);
  const hasHeat = Boolean(row.heatId);
  return { ...out, verdict: LIVE.includes(row.status) ? inspectionResult({ measurements: row.measurements, samplingPlan: row.samplingPlan, hasHeat, mtrChecked: row.mtrChecked, mtrMatches: row.mtrMatches }) : null };
};

router.get('/inspections/:id', handle('load the inspection', async (req, res) => {
  res.json(await inspectionOut(await inspectionOr404(req.params.id)));
}));

router.post('/inspections', handle('start the inspection', async (req, res) => {
  const body = req.body || {};
  const plan = body.samplingPlan || 'AQL_1_0';
  if (!SAMPLING_PLANS[plan]) refuse(400, 'Choose a sampling plan');
  const lotPieces = body.lotPieces == null || body.lotPieces === '' ? 1 : Math.trunc(Number(body.lotPieces));
  if (!Number.isFinite(lotPieces) || lotPieces < 1 || lotPieces > 100000) refuse(400, 'Pieces in the lot must be a whole number, 1 or more');

  let movement = null; let coilId = body.coilId ? String(body.coilId) : null;
  if (body.receiptMovementId) {
    movement = await prisma.materialMovement.findFirst({ where: { id: String(body.receiptMovementId), movementType: 'RECEIVE' }, select: { id: true, coilId: true, qtyMoved: true, unit: true, toLocationId: true, orderLineId: true, reasonCode: true } });
    if (!movement || NOT_FROM_A_SUPPLIER.includes(movement.reasonCode)) refuse(404, 'That receipt is not on file');
    if (await prisma.incomingInspection.findUnique({ where: { receiptMovementId: movement.id }, select: { id: true } })) refuse(409, 'This receipt already has an inspection');
    coilId = movement.coilId;
  }
  if (!coilId) refuse(400, 'Choose the receipt or the stock item to inspect');
  const coil = await prisma.coil.findFirst({ where: { id: coilId }, include: { heat: true, grade: true, inventory: { select: { qtyOnHand: true, unit: true } } } });
  if (!coil) refuse(404, 'That stock item is not on file');
  const line = movement?.orderLineId ? await prisma.orderLine.findFirst({ where: { id: movement.orderLineId, order: { orderType: 'PO' } }, include: { order: { select: { id: true, sellerId: true } } } }) : null;
  const supplierId = line?.order?.sellerId || coil.heat?.millId || (body.supplierId ? String(body.supplierId) : null);
  if (!supplierId) refuse(400, 'This item has no purchase order and no heat, so its supplier is not known. Choose the supplier.');
  await supplierOr404(supplierId);
  const lotQty = movement ? Number(movement.qtyMoved) : Number(coil.inventory?.qtyOnHand ?? coil.netWeightLb);
  if (!(lotQty > 0)) refuse(409, 'This stock item has nothing on hand to inspect');
  const data = {
    supplierId, receiptMovementId: movement?.id || null, coilId: coil.id, heatId: coil.heatId, gradeId: coil.gradeId, orderId: line?.order?.id || null, orderLineId: line?.id || null,
    locationId: movement?.toLocationId || coil.locationId, samplingPlan: plan, lotQty, unit: movement?.unit || coil.inventory?.unit || 'LB', lotPieces, sampleSize: sampleSize(plan, lotPieces),
    measurements: inspectionPlan({ item: coil, grade: coil.grade, heat: coil.heat, line }), createdById: req.user.id,
  };
  const made = await createNumbered({
    count: () => prisma.incomingInspection.count(), format: padded('IQC', 6),
    create: async (inspectionNumber) => {
      try {
        return await prisma.$transaction(async (tx) => {
          const row = await tx.incomingInspection.create({ data: { ...data, inspectionNumber } });
          await audit(tx, req, 'INCOMING_INSPECTION_STARTED', 'IncomingInspection', row.id, { inspectionNumber, coilNumber: coil.coilNumber }, 'CREATE');
          return row;
        });
      } catch (error) {
        if (error?.code === 'P2002' && String(error?.meta?.target || '').includes('receiptMovementId')) throw new Refuse(409, 'This receipt already has an inspection');
        throw error;
      }
    },
  });
  res.status(201).json(await inspectionOut({ ...made, nonconformances: [] }));
}));

router.put('/inspections/:id', handle('save the inspection', async (req, res) => {
  const row = await inspectionOr404(req.params.id);
  if (!LIVE.includes(row.status)) refuse(409, 'This inspection is finished and cannot be changed');
  const body = req.body || {};
  const data = { status: 'IN_PROGRESS' };
  if (body.measured && typeof body.measured === 'object') data.measurements = applyMeasured(row.measurements, body.measured);
  if (body.samplingPlan !== undefined || body.lotPieces !== undefined) {
    const plan = body.samplingPlan ?? row.samplingPlan;
    if (!SAMPLING_PLANS[plan]) refuse(400, 'Choose a sampling plan');
    const lotPieces = body.lotPieces === undefined ? row.lotPieces : Math.trunc(Number(body.lotPieces));
    if (!Number.isFinite(lotPieces) || lotPieces < 1 || lotPieces > 100000) refuse(400, 'Pieces in the lot must be a whole number, 1 or more');
    Object.assign(data, { samplingPlan: plan, lotPieces, sampleSize: sampleSize(plan, lotPieces) });
  }
  if (body.mtrChecked !== undefined) data.mtrChecked = Boolean(body.mtrChecked);
  if (body.mtrMatches !== undefined) data.mtrMatches = body.mtrMatches == null ? null : Boolean(body.mtrMatches);
  if (data.mtrChecked === false) data.mtrMatches = null;
  if (body.mtrNotes !== undefined) data.mtrNotes = text(body.mtrNotes, 1000);
  if (body.notes !== undefined) data.notes = text(body.notes, 2000);
  const claimed = await prisma.incomingInspection.updateMany({ where: { id: row.id, status: { in: LIVE } }, data });
  if (!claimed.count) refuse(409, 'This inspection was just finished by someone else. Reload and look again.');
  res.json(await inspectionOut(await inspectionOr404(row.id)));
}));

/** Puts the item on hold for a nonconformance. Returns the hold's id, or null when the item has left the building. */
async function holdItem(tx, coilId, reason, userId) {
  const coil = await tx.coil.findFirst({ where: { id: coilId }, select: { status: true } });
  if (!coil || ['SHIPPED', 'CONSUMED'].includes(coil.status)) return null;
  if (coil.status === 'HOLD') return (await tx.qCHold.create({ data: { coilId, holdType: 'QUALITY', holdReason: reason.slice(0, 1000), holdById: userId } })).id;
  return (await placeHold(tx, { coilId, holdType: 'QUALITY', reason, userId })).id;
}

/** Writes a nonconformance inside the caller's transaction. `hold` puts the stock item on hold. */
async function writeSnc(tx, req, sncNumber, data, { hold }) {
  let qcHoldId = null;
  if (hold && data.coilId) qcHoldId = await holdItem(tx, data.coilId, `Supplier nonconformance ${sncNumber}: ${data.description}`, req.user.id);
  const snc = await tx.supplierNonconformance.create({ data: { ...data, sncNumber, qcHoldId, createdById: req.user.id } });
  if (qcHoldId) await tx.qCHold.update({ where: { id: qcHoldId }, data: { ncrId: snc.id } });
  await audit(tx, req, 'SUPPLIER_NONCONFORMANCE_RAISED', 'SupplierNonconformance', snc.id, { sncNumber, supplierId: data.supplierId, defectType: data.defectType, onHold: Boolean(qcHoldId) }, 'CREATE');
  return snc;
}
const numberedSnc = (create) => createNumbered({ count: () => prisma.supplierNonconformance.count(), format: padded('SNC', 6), create });

router.post('/inspections/:id/complete', handle('finish the inspection', async (req, res) => {
  const row = await inspectionOr404(req.params.id);
  if (!LIVE.includes(row.status)) refuse(409, 'This inspection is already finished');
  const body = req.body || {};
  const verdict = inspectionResult({ measurements: row.measurements, samplingPlan: row.samplingPlan, hasHeat: Boolean(row.heatId), mtrChecked: row.mtrChecked, mtrMatches: row.mtrMatches });
  if (!verdict.ready) refuse(409, `Not everything is entered yet: ${verdict.missing.join(', ')}`, { missing: verdict.missing });
  const deviation = Boolean(body.acceptWithDeviation);
  const reason = text(body.deviationReason, 1000);
  if (deviation && verdict.result !== 'FAILED') refuse(409, 'Nothing is outside its limits, so there is no deviation to accept');
  if (deviation && (!reason || reason.length < 10)) refuse(400, 'Say why the material is accepted with the deviation');
  const status = verdict.result === 'PASSED' ? 'PASSED' : deviation ? 'CONDITIONAL' : 'FAILED';
  const finish = async (tx) => {
    const claimed = await tx.incomingInspection.updateMany({ where: { id: row.id, status: { in: LIVE } }, data: { status, inspectedAt: new Date(), inspectedById: req.user.id, measurements: row.measurements.map((m) => ({ ...m })), ...(body.notes !== undefined && { notes: text(body.notes, 2000) }) } });
    if (!claimed.count) refuse(409, 'This inspection was just finished by someone else. Reload and look again.');
    await audit(tx, req, 'INCOMING_INSPECTION_FINISHED', 'IncomingInspection', row.id, { inspectionNumber: row.inspectionNumber, result: status, failures: verdict.failures.map((f) => f.label) });
  };
  if (status === 'PASSED') {
    await prisma.$transaction(async (tx) => {
      await finish(tx);
      // An item that was waiting for its inspection is now passed. One on hold stays on hold: a person releases a hold.
      if (row.coilId) await tx.coil.updateMany({ where: { id: row.coilId, qcStatus: 'PENDING', status: { not: 'HOLD' } }, data: { qcStatus: 'PASSED' } });
    });
  } else {
    const described = describeFailures(verdict.failures);
    await numberedSnc((sncNumber) => prisma.$transaction(async (tx) => {
      await finish(tx);
      const snc = await writeSnc(tx, req, sncNumber, {
        supplierId: row.supplierId, inspectionId: row.id, coilId: row.coilId, heatId: row.heatId, orderId: row.orderId, locationId: row.locationId,
        defectType: defectTypeOf(verdict.failures), severity: deviation ? 'MINOR' : severityOf(verdict.failures),
        description: `Incoming inspection ${row.inspectionNumber}: ${described}`.slice(0, 2000), qtyAffected: row.lotQty, unit: row.unit,
        ...(deviation && { disposition: 'USE_AS_IS', dispositionNotes: reason, dispositionById: req.user.id, dispositionAt: new Date(), status: 'DISPOSITIONED' }),
      }, { hold: !deviation });
      if (row.coilId && !deviation) await tx.coil.updateMany({ where: { id: row.coilId, status: { in: ['SHIPPED', 'CONSUMED'] } }, data: { qcStatus: 'FAILED' } });
      return snc;
    }));
  }
  res.json(await inspectionOut(await inspectionOr404(row.id)));
}));

// ── Nonconformances ─────────────────────────────────────────────────────────────────────────────
const SNC_STATUSES = ['OPEN', 'DISPOSITIONED', 'CLOSED'];
async function decorateSncs(rows) {
  const [coils, heats, orders, locations, holds, suppliers, names] = await Promise.all([
    prisma.coil.findMany({ where: { id: { in: rows.map((r) => r.coilId).filter(Boolean) } }, select: { id: true, coilNumber: true, status: true, qcStatus: true, form: true } }),
    prisma.heat.findMany({ where: { id: { in: rows.map((r) => r.heatId).filter(Boolean) } }, select: { id: true, heatNumber: true } }),
    prisma.order.findMany({ where: { id: { in: rows.map((r) => r.orderId).filter(Boolean) } }, select: { id: true, orderNumber: true } }),
    prisma.location.findMany({ where: { id: { in: rows.map((r) => r.locationId).filter(Boolean) } }, select: { id: true, code: true, name: true } }),
    prisma.qCHold.findMany({ where: { id: { in: rows.map((r) => r.qcHoldId).filter(Boolean) } }, select: { id: true, status: true, disposition: true, holdDate: true, resolvedDate: true } }),
    orgsById(rows.map((r) => r.supplierId)),
    namesOf(rows.flatMap((r) => [r.createdById, r.dispositionById, r.closedById])),
  ]);
  const by = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
  const c = by(coils); const h = by(heats); const o = by(orders); const l = by(locations); const q = by(holds);
  return rows.map((r) => ({
    ...r, qtyAffected: dec(r.qtyAffected), costImpact: dec(r.costImpact), supplier: suppliers[r.supplierId] || null, item: c[r.coilId] || null, heat: h[r.heatId] || null,
    purchaseOrder: o[r.orderId] || null, location: l[r.locationId] || null, hold: q[r.qcHoldId] || null,
    createdBy: names[r.createdById] || null, dispositionBy: names[r.dispositionById] || null, closedBy: names[r.closedById] || null,
  }));
}
const SNC_INCLUDE = { inspection: { select: { id: true, inspectionNumber: true, status: true } }, scars: { select: { id: true, scarNumber: true, status: true } } };
async function sncOr404(id) {
  const row = await prisma.supplierNonconformance.findUnique({ where: { id: String(id) }, include: SNC_INCLUDE });
  if (!row || !visible(row)) refuse(404, 'Nonconformance not found');
  return row;
}

router.get('/nonconformances', handle('load the nonconformances', async (req, res) => {
  const { take, skip } = paging(req.query);
  const where = { ...inBranch() };
  const status = text(req.query.status, 20);
  if (status) { if (!SNC_STATUSES.includes(status)) refuse(400, `status must be one of: ${SNC_STATUSES.join(', ')}`); where.status = status; }
  if (req.query.supplierId) where.supplierId = String(req.query.supplierId);
  const search = text(req.query.search, 80);
  if (search) where.AND = [{ OR: [{ sncNumber: { contains: search, mode: 'insensitive' } }, { description: { contains: search, mode: 'insensitive' } }] }];
  const [rows, total, counts] = await Promise.all([
    prisma.supplierNonconformance.findMany({ where, take, skip, orderBy: [{ createdAt: 'desc' }, { sncNumber: 'desc' }], include: SNC_INCLUDE }),
    prisma.supplierNonconformance.count({ where }),
    prisma.supplierNonconformance.groupBy({ by: ['status'], where: inBranch(), _count: true }),
  ]);
  res.json({ data: await decorateSncs(rows), meta: { total, limit: take, offset: skip, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) } });
}));

router.get('/nonconformances/:id', handle('load the nonconformance', async (req, res) => {
  res.json((await decorateSncs([await sncOr404(req.params.id)]))[0]);
}));

function sncFields(body, creating) {
  const data = {};
  if (creating || body.defectType !== undefined) { if (!DEFECT_TYPES.includes(body.defectType)) refuse(400, 'Choose what kind of defect it is'); data.defectType = body.defectType; }
  if (creating || body.severity !== undefined) { data.severity = body.severity || 'MAJOR'; if (!SEVERITIES.includes(data.severity)) refuse(400, `Severity must be one of: ${SEVERITIES.join(', ')}`); }
  if (creating || body.description !== undefined) { data.description = text(body.description, 2000); if (!data.description || data.description.length < 10) refuse(400, 'Describe what is wrong (at least 10 characters)'); }
  if (creating || body.qtyAffected !== undefined) { data.qtyAffected = num(body.qtyAffected); if (!(data.qtyAffected > 0)) refuse(400, 'The quantity affected must be more than zero'); }
  if (creating || body.unit !== undefined) { data.unit = String(body.unit || 'LB').toUpperCase(); if (!['LB', 'EA', 'FT'].includes(data.unit)) refuse(400, 'The unit is LB, EA or FT'); }
  if (body.costImpact !== undefined) { data.costImpact = num(body.costImpact); if (data.costImpact != null && data.costImpact < 0) refuse(400, 'The cost cannot be negative'); }
  return data;
}

router.post('/nonconformances', handle('raise the nonconformance', async (req, res) => {
  const body = req.body || {};
  const data = sncFields(body, true);
  let coil = null;
  if (body.coilId || body.coilNumber) {
    coil = await prisma.coil.findFirst({ where: body.coilId ? { id: String(body.coilId) } : { coilNumber: { equals: String(body.coilNumber).trim(), mode: 'insensitive' } }, select: { id: true, coilNumber: true, heatId: true, locationId: true, originOrderId: true, heat: { select: { mill: { select: { id: true, type: true } } } } } });
    if (!coil) refuse(404, `Stock item ${body.coilNumber || ''} is not on file`.replace('  ', ' '));
  }
  // The supplier the receiving list shows for this item: the seller on the purchase order it came in on, else its heat's mill.
  let supplierId = body.supplierId ? String(body.supplierId) : null;
  if (!supplierId && coil) {
    const receipt = await prisma.materialMovement.findFirst({
      where: { coilId: coil.id, movementType: 'RECEIVE', orderLine: { order: { orderType: 'PO' } } },
      orderBy: { createdAt: 'desc' }, select: { orderLine: { select: { order: { select: { seller: { select: { id: true, type: true } } } } } } },
    });
    supplierId = itemSupplierId(receipt?.orderLine?.order?.seller, coil.heat?.mill);
  }
  if (!supplierId) refuse(400, 'Choose the supplier');
  await supplierOr404(supplierId);
  const snc = await numberedSnc((sncNumber) => prisma.$transaction((tx) => writeSnc(tx, req, sncNumber, {
    ...data, supplierId, coilId: coil?.id || null, heatId: coil?.heatId || null, locationId: coil?.locationId || req.user.homeLocationId || null,
  }, { hold: body.placeHold !== false })));
  res.status(201).json((await decorateSncs([{ ...snc, inspection: null, scars: [] }]))[0]);
}));

router.put('/nonconformances/:id', handle('save the nonconformance', async (req, res) => {
  const row = await sncOr404(req.params.id);
  if (row.status === 'CLOSED') refuse(409, 'This nonconformance is closed');
  const data = sncFields(req.body || {}, false);
  delete data.unit;
  await prisma.supplierNonconformance.update({ where: { id: row.id }, data });
  res.json((await decorateSncs([await sncOr404(row.id)]))[0]);
}));

/**
 * Takes this nonconformance's hold off the item. When the item is held for something else as well
 * (another nonconformance, a missing certificate), only this hold's record is closed and the item stays on hold.
 */
async function releaseSncHold(tx, snc, userId, notes) {
  if (!snc.qcHoldId) return { released: false, stillHeld: false };
  const hold = await tx.qCHold.findUnique({ where: { id: snc.qcHoldId }, select: { id: true, status: true, coilId: true } });
  if (!hold || hold.status !== 'ACTIVE') return { released: false, stillHeld: false };
  const others = await tx.qCHold.count({ where: { coilId: hold.coilId, status: 'ACTIVE', id: { not: hold.id } } });
  if (others) {
    await tx.qCHold.update({ where: { id: hold.id }, data: { status: 'RELEASED', disposition: 'USE_AS_IS', resolvedDate: new Date(), resolvedById: userId, resolutionNotes: notes } });
    return { released: true, stillHeld: true };
  }
  await releaseHold(tx, { coilId: hold.coilId, notes, userId });
  return { released: true, stillHeld: false };
}
const HOLD_DISPOSITION = { USE_AS_IS: 'USE_AS_IS', REWORK: 'REWORK', RETURN_TO_VENDOR: 'RETURN', SCRAP: 'SCRAP' };

router.post('/nonconformances/:id/disposition', handle('record the disposition', async (req, res) => {
  const row = await sncOr404(req.params.id);
  const disposition = String(req.body?.disposition || '').toUpperCase();
  const notes = text(req.body?.notes, 1000);
  const no = dispositionDenial(row, disposition, notes);
  if (no) refuse(409, no);
  const outcome = await prisma.$transaction(async (tx) => {
    const claimed = await tx.supplierNonconformance.updateMany({ where: { id: row.id, status: row.status, disposition: row.disposition }, data: { disposition, dispositionNotes: notes, dispositionById: req.user.id, dispositionAt: new Date(), status: 'DISPOSITIONED' } });
    if (!claimed.count) refuse(409, 'This nonconformance was just changed by someone else. Reload and try again.');
    let hold = { released: false, stillHeld: false };
    if (releasesHold(disposition)) hold = await releaseSncHold(tx, row, req.user.id, `${row.sncNumber}: use as is. ${notes}`);
    else if (row.qcHoldId) await tx.qCHold.updateMany({ where: { id: row.qcHoldId, status: 'ACTIVE' }, data: { disposition: HOLD_DISPOSITION[disposition] } });
    await audit(tx, req, 'SUPPLIER_NONCONFORMANCE_DISPOSITIONED', 'SupplierNonconformance', row.id, { sncNumber: row.sncNumber, from: row.disposition, to: disposition, holdReleased: hold.released && !hold.stillHeld });
    return hold;
  });
  const out = (await decorateSncs([await sncOr404(row.id)]))[0];
  res.json({ ...out, ...(outcome.stillHeld && { warning: 'The item is also on hold for another reason, so it stays on hold.' }) });
}));

router.post('/nonconformances/:id/close', handle('close the nonconformance', async (req, res) => {
  const row = await sncOr404(req.params.id);
  const no = closeSncDenial(row);
  if (no) refuse(409, no);
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.supplierNonconformance.updateMany({ where: { id: row.id, status: 'DISPOSITIONED' }, data: { status: 'CLOSED', closedAt: new Date(), closedById: req.user.id } });
    if (!claimed.count) refuse(409, 'This nonconformance was just changed by someone else. Reload and try again.');
    if (releasedOnClose(row.disposition)) await releaseSncHold(tx, row, req.user.id, `${row.sncNumber}: reworked and checked`);
    await audit(tx, req, 'SUPPLIER_NONCONFORMANCE_CLOSED', 'SupplierNonconformance', row.id, { sncNumber: row.sncNumber, disposition: row.disposition });
  });
  res.json((await decorateSncs([await sncOr404(row.id)]))[0]);
}));

// ── SCARs ───────────────────────────────────────────────────────────────────────────────────────
const SCAR_STATUSES = ['DRAFT', 'ISSUED', 'RESPONDED', 'VERIFYING', 'CLOSED', 'CANCELLED'];
const SCAR_INCLUDE = { steps: { orderBy: { step: 'asc' } }, nonconformance: { select: { id: true, sncNumber: true, status: true, defectType: true, coilId: true } }, cars: { select: { id: true, carNumber: true, status: true, title: true } } };
async function decorateScars(rows) {
  const [suppliers, names] = await Promise.all([orgsById(rows.map((r) => r.supplierId)), namesOf(rows.flatMap((r) => [r.ownerId, r.createdById, r.closedById, ...(r.steps || []).map((s) => s.completedById)]))]);
  const today = addDays(new Date(), 0);
  return rows.map((r) => {
    const steps = describeSteps(r.steps || []).map((s) => ({ ...s, completedBy: names[s.completedById] || null }));
    const live = SCAR_OPEN.includes(r.status);
    return {
      ...r, steps, supplier: suppliers[r.supplierId] || null, owner: names[r.ownerId] || null, createdBy: names[r.createdById] || null, closedBy: names[r.closedById] || null,
      stepsDone: stepsDone(r.steps || []), currentStep: currentStep(r.steps || []),
      responseOverdue: r.status === 'ISSUED' && Boolean(r.responseDueDate) && r.responseDueDate < today,
      respondedOnTime: r.supplierRespondedAt && r.responseDueDate ? addDays(r.supplierRespondedAt, 0) <= r.responseDueDate : null,
      stepOverdue: live && steps.some((s) => s.overdue),
    };
  });
}
async function scarOr404(id, db = prisma) {
  const row = await db.scar.findUnique({ where: { id: String(id) }, include: SCAR_INCLUDE });
  if (!row) refuse(404, 'SCAR not found');
  return row;
}
const scarOut = async (id) => (await decorateScars([await scarOr404(id)]))[0];

router.get('/scars', handle('load the SCARs', async (req, res) => {
  const { take, skip } = paging(req.query);
  const where = {};
  const status = text(req.query.status, 20);
  if (status === 'OPEN') where.status = { in: ['DRAFT', ...SCAR_OPEN] };
  else if (status) { if (!SCAR_STATUSES.includes(status)) refuse(400, `status must be one of: ${SCAR_STATUSES.join(', ')}, OPEN`); where.status = status; }
  if (req.query.supplierId) where.supplierId = String(req.query.supplierId);
  const search = text(req.query.search, 80);
  if (search) where.OR = [{ scarNumber: { contains: search, mode: 'insensitive' } }, { title: { contains: search, mode: 'insensitive' } }];
  const [rows, total, counts] = await Promise.all([
    prisma.scar.findMany({ where, take, skip, orderBy: [{ createdAt: 'desc' }, { scarNumber: 'desc' }], include: SCAR_INCLUDE }),
    prisma.scar.count({ where }),
    prisma.scar.groupBy({ by: ['status'], _count: true }),
  ]);
  res.json({ data: await decorateScars(rows), meta: { total, limit: take, offset: skip, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) } });
}));
router.get('/scars/:id', handle('load the SCAR', async (req, res) => { res.json(await scarOut(req.params.id)); }));

async function scarFields(body, creating) {
  const data = {};
  if (creating || body.title !== undefined) { data.title = text(body.title, 200); if (!data.title) refuse(400, 'The SCAR needs a title'); }
  if (creating || body.problemStatement !== undefined) { data.problemStatement = text(body.problemStatement, 4000); if (!data.problemStatement || data.problemStatement.length < 10) refuse(400, 'Describe the problem (at least 10 characters)'); }
  if (creating || body.severity !== undefined) { data.severity = body.severity || 'MAJOR'; if (!SEVERITIES.includes(data.severity)) refuse(400, `Severity must be one of: ${SEVERITIES.join(', ')}`); }
  if (body.ownerId !== undefined) data.ownerId = await staffId(prisma, body.ownerId, 'The owner');
  if (body.supplierContactName !== undefined) data.supplierContactName = text(body.supplierContactName, 150);
  return data;
}

/** Writes a new SCAR (a draft) with its eight steps. Used here and by a customer CAR whose root cause is the mill. */
export async function createScar(req, { supplierId, nonconformanceId = null, title, problemStatement, severity = 'MAJOR', ownerId = null, supplierContactName = null }) {
  return createNumbered({
    count: () => prisma.scar.count(), format: padded('SCAR', 6),
    create: (scarNumber) => prisma.$transaction(async (tx) => {
      const scar = await tx.scar.create({ data: { scarNumber, supplierId, nonconformanceId, title, problemStatement, severity, ownerId: ownerId || req.user.id, supplierContactName, createdById: req.user.id } });
      await createSteps(tx, { scarId: scar.id });
      await audit(tx, req, 'SCAR_CREATED', 'Scar', scar.id, { scarNumber, supplierId, nonconformanceId }, 'CREATE');
      return scar;
    }),
  });
}

router.post('/scars', handle('create the SCAR', async (req, res) => {
  const body = req.body || {};
  let snc = null;
  if (body.nonconformanceId) {
    snc = await sncOr404(body.nonconformanceId);
    if (snc.scars.some((s) => s.status !== 'CANCELLED')) refuse(409, `Nonconformance ${snc.sncNumber} already has a SCAR`);
  }
  const supplierId = snc?.supplierId || (body.supplierId ? String(body.supplierId) : null);
  if (!supplierId) refuse(400, 'Choose the supplier');
  await supplierOr404(supplierId);
  const data = await scarFields({ ...body, title: body.title || (snc ? `${snc.sncNumber}: ${snc.defectType.toLowerCase().replace(/_/g, ' ')} nonconformance` : ''), problemStatement: body.problemStatement || snc?.description, severity: body.severity || snc?.severity }, true);
  const contact = data.supplierContactName || (await prisma.supplierContact.findFirst({ where: { organizationId: supplierId, isActive: true, department: 'QUALITY' }, orderBy: { isPrimary: 'desc' }, select: { name: true } }))?.name || null;
  const scar = await createScar(req, { ...data, supplierId, nonconformanceId: snc?.id || null, supplierContactName: contact });
  res.status(201).json(await scarOut(scar.id));
}));

router.put('/scars/:id', handle('save the SCAR', async (req, res) => {
  const row = await scarOr404(req.params.id);
  if (['CLOSED', 'CANCELLED'].includes(row.status)) refuse(409, `This SCAR is ${row.status.toLowerCase()}`);
  const body = req.body || {};
  const data = await scarFields(body, false);
  if (row.status !== 'DRAFT') { delete data.problemStatement; delete data.severity; }
  if (body.responseDueDate !== undefined && row.status !== 'DRAFT') {
    data.responseDueDate = dayField(body.responseDueDate, 'The response due date');
    if (!data.responseDueDate) refuse(400, 'An issued SCAR needs a response due date');
  }
  await prisma.scar.update({ where: { id: row.id }, data });
  res.json(await scarOut(row.id));
}));

/** One guarded change of a SCAR's status: refuses when someone else changed it first. */
async function moveScar(tx, row, data) {
  const claimed = await tx.scar.updateMany({ where: { id: row.id, status: row.status }, data });
  if (!claimed.count) refuse(409, 'This SCAR was just changed by someone else. Reload and try again.');
}

router.post('/scars/:id/issue', handle('issue the SCAR', async (req, res) => {
  const row = await scarOr404(req.params.id);
  if (row.status !== 'DRAFT') refuse(409, `This SCAR is ${row.status.toLowerCase()}, not a draft`);
  const now = new Date();
  const due = req.body?.responseDueDate ? dayField(req.body.responseDueDate, 'The response due date') : addDays(now, RESPONSE_DAYS[row.severity] || 10);
  if (due < addDays(now, 0)) refuse(400, 'The response due date cannot be in the past');
  await prisma.$transaction(async (tx) => {
    await moveScar(tx, row, { status: 'ISSUED', issuedAt: now, responseDueDate: due });
    // The eight steps are counted from the day the supplier was told.
    for (const d of EIGHT_D) await tx.eightDStep.updateMany({ where: { scarId: row.id, step: d.step, completedAt: null }, data: { dueDate: addDays(now, d.dueDays) } });
    await audit(tx, req, 'SCAR_ISSUED', 'Scar', row.id, { scarNumber: row.scarNumber, responseDueDate: due });
  });
  res.json(await scarOut(row.id));
}));

router.post('/scars/:id/response', handle('record the response', async (req, res) => {
  const row = await scarOr404(req.params.id);
  if (!['ISSUED', 'RESPONDED'].includes(row.status)) refuse(409, row.status === 'DRAFT' ? 'Issue the SCAR to the supplier first' : `This SCAR is ${row.status.toLowerCase()}`);
  const response = text(req.body?.response, 4000);
  if (!response || response.length < 10) refuse(400, 'Enter what the supplier answered (at least 10 characters)');
  const at = req.body?.respondedAt ? new Date(req.body.respondedAt) : new Date();
  if (Number.isNaN(at.getTime())) refuse(400, 'The response date is not a date');
  if (at > new Date(Date.now() + 86400000)) refuse(400, 'The response date cannot be in the future');
  if (row.issuedAt && addDays(at, 1) <= addDays(row.issuedAt, 0)) refuse(400, 'The supplier cannot have answered before the SCAR was issued');
  await prisma.$transaction(async (tx) => {
    await moveScar(tx, row, { status: 'RESPONDED', supplierResponse: response, supplierRespondedAt: row.supplierRespondedAt || at, ...(req.body?.contactName !== undefined && { supplierContactName: text(req.body.contactName, 150) }) });
    await audit(tx, req, 'SCAR_RESPONSE_RECORDED', 'Scar', row.id, { scarNumber: row.scarNumber, respondedAt: at });
  });
  res.json(await scarOut(row.id));
}));

router.put('/scars/:id/steps/:step', handle('save the step', async (req, res) => {
  const row = await scarOr404(req.params.id);
  if (['CLOSED', 'CANCELLED'].includes(row.status)) refuse(409, `This SCAR is ${row.status.toLowerCase()}`);
  const body = req.body || {};
  await prisma.$transaction((tx) => editStep(tx, { scarId: row.id }, req.params.step, { ...(body.dueDate !== undefined && { dueDate: dayField(body.dueDate, 'The due date') }), ...(body.summary !== undefined && { summary: body.summary }) }));
  res.json(await scarOut(row.id));
}));

router.post('/scars/:id/steps/:step/complete', handle('sign the step off', async (req, res) => {
  const row = await scarOr404(req.params.id);
  const step = Number(req.params.step);
  // The root cause and everything after it come from the supplier's answer.
  if (SCAR_OPEN.includes(row.status) && step >= 4 && !row.supplierRespondedAt) refuse(409, 'Record the supplier\'s response before signing off the root cause (D4)');
  await prisma.$transaction(async (tx) => {
    const steps = await completeStep(tx, { scarId: row.id }, step, req.body?.summary, req.user.id, { open: SCAR_OPEN.includes(row.status), notOpenReason: row.status === 'DRAFT' ? 'Issue the SCAR to the supplier first' : `This SCAR is ${row.status.toLowerCase()}` });
    if (stepsDone(steps) >= 6 && row.status !== 'VERIFYING') await moveScar(tx, row, { status: 'VERIFYING', effectivenessDueDate: row.effectivenessDueDate || addDays(new Date(), EFFECTIVENESS_DAYS) });
    await audit(tx, req, 'SCAR_STEP_SIGNED_OFF', 'Scar', row.id, { scarNumber: row.scarNumber, step });
  });
  res.json(await scarOut(row.id));
}));

router.post('/scars/:id/steps/:step/reopen', handle('reopen the step', async (req, res) => {
  const row = await scarOr404(req.params.id);
  await prisma.$transaction(async (tx) => {
    const steps = await reopenStep(tx, { scarId: row.id }, req.params.step, { open: SCAR_OPEN.includes(row.status) });
    if (row.status === 'VERIFYING' && stepsDone(steps) < 6) await moveScar(tx, row, { status: 'RESPONDED', effectivenessResult: null, effectivenessAt: null });
    await audit(tx, req, 'SCAR_STEP_REOPENED', 'Scar', row.id, { scarNumber: row.scarNumber, step: Number(req.params.step) });
  });
  res.json(await scarOut(row.id));
}));

router.post('/scars/:id/effectiveness', handle('record the effectiveness check', async (req, res) => {
  const row = await scarOr404(req.params.id);
  if (row.status !== 'VERIFYING') refuse(409, 'The effectiveness check is recorded once the corrective action is in place (D6 signed off)');
  const result = String(req.body?.result || '').toUpperCase();
  const notes = text(req.body?.notes, 2000);
  const no = effectivenessDenial(row.steps, result, notes);
  if (no) refuse(409, no);
  await prisma.$transaction(async (tx) => {
    if (result === 'EFFECTIVE') await moveScar(tx, row, { effectivenessResult: result, effectivenessNotes: notes, effectivenessAt: new Date() });
    else {
      // Not effective: the root cause was not the root cause. D4 onward is open again.
      await moveScar(tx, row, { status: 'RESPONDED', effectivenessResult: result, effectivenessNotes: notes, effectivenessAt: new Date(), effectivenessDueDate: null });
      await reopenSteps(tx, { scarId: row.id }, stepsReopenedByFailedCheck());
    }
    await audit(tx, req, 'SCAR_EFFECTIVENESS_CHECKED', 'Scar', row.id, { scarNumber: row.scarNumber, result });
  });
  res.json(await scarOut(row.id));
}));

router.post('/scars/:id/close', handle('close the SCAR', async (req, res) => {
  const row = await scarOr404(req.params.id);
  if (!SCAR_OPEN.includes(row.status)) refuse(409, `This SCAR is ${row.status.toLowerCase()}`);
  const no = closeDenial(row.steps, row.effectivenessResult);
  if (no) refuse(409, no);
  await prisma.$transaction(async (tx) => {
    await moveScar(tx, row, { status: 'CLOSED', closedAt: new Date(), closedById: req.user.id });
    await audit(tx, req, 'SCAR_CLOSED', 'Scar', row.id, { scarNumber: row.scarNumber });
  });
  res.json(await scarOut(row.id));
}));

router.post('/scars/:id/cancel', handle('cancel the SCAR', async (req, res) => {
  const row = await scarOr404(req.params.id);
  if (['CLOSED', 'CANCELLED'].includes(row.status)) refuse(409, `This SCAR is already ${row.status.toLowerCase()}`);
  const reason = text(req.body?.reason, 1000);
  if (!reason || reason.length < 10) refuse(400, 'Say why the SCAR is cancelled');
  await prisma.$transaction(async (tx) => {
    await moveScar(tx, row, { status: 'CANCELLED', cancelReason: reason, closedAt: new Date(), closedById: req.user.id });
    await audit(tx, req, 'SCAR_CANCELLED', 'Scar', row.id, { scarNumber: row.scarNumber, reason });
  });
  res.json(await scarOut(row.id));
}));

// ── Scorecards ──────────────────────────────────────────────────────────────────────────────────
function scoreOut(s) {
  const out = { ...s };
  for (const k of ['qtyReceivedLb', 'qtyRejectedLb', 'ppm', 'rejectionRatePct', 'onTimePct', 'scarResponsePct', 'qualityScore', 'deliveryScore', 'responsivenessScore', 'weightedScore']) out[k] = dec(s[k]);
  return out;
}

router.get('/scorecards', handle('load the scorecards', async (req, res) => {
  const months = (await prisma.supplierScorecard.findMany({ distinct: ['periodStart'], select: { periodStart: true }, orderBy: { periodStart: 'desc' }, take: 36 })).map((m) => m.periodStart.toISOString().slice(0, 7));
  const month = req.query.month ? monthStart(req.query.month) : months[0] ? monthStart(months[0]) : null;
  if (req.query.month && !month) refuse(400, 'month is written as YYYY-MM');
  if (!month) return res.json({ data: [], meta: { month: null, months, weights: SCORE_WEIGHTS } });
  const prior = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - 1, 1));
  const [rows, before] = await Promise.all([
    prisma.supplierScorecard.findMany({ where: { periodStart: month }, orderBy: [{ weightedScore: 'desc' }] }),
    prisma.supplierScorecard.findMany({ where: { periodStart: prior }, select: { supplierId: true, weightedScore: true, grade: true } }),
  ]);
  const [suppliers, profiles] = await Promise.all([orgsById(rows.map((r) => r.supplierId)), prisma.supplierProfile.findMany({ where: { organizationId: { in: rows.map((r) => r.supplierId) } }, select: { organizationId: true, approvalStatus: true } })]);
  const was = Object.fromEntries(before.map((b) => [b.supplierId, b])); const status = Object.fromEntries(profiles.map((p) => [p.organizationId, p.approvalStatus]));
  res.json({
    data: rows.map((r) => ({ ...scoreOut(r), supplier: suppliers[r.supplierId] || null, approvalStatus: status[r.supplierId] || 'PENDING', previous: was[r.supplierId] ? { weightedScore: dec(was[r.supplierId].weightedScore), grade: was[r.supplierId].grade } : null })),
    meta: { month: month.toISOString().slice(0, 7), months, weights: SCORE_WEIGHTS, computedAt: rows.reduce((latest, r) => (!latest || r.computedAt > latest ? r.computedAt : latest), null) },
  });
}));

router.get('/scorecards/supplier/:id', handle('load the supplier\'s scorecards', async (req, res) => {
  const org = await supplierOr404(req.params.id);
  const rows = await prisma.supplierScorecard.findMany({ where: { supplierId: org.id }, orderBy: { periodStart: 'desc' }, take: 24 });
  res.json({ supplier: { id: org.id, code: org.code, name: org.name }, data: rows.map(scoreOut) });
}));

router.post('/scorecards/compute', handle('work out the scorecards', async (req, res) => {
  const now = new Date();
  const to = req.body?.to ? monthStart(req.body.to) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const from = req.body?.from ? monthStart(req.body.from) : new Date(Date.UTC(to?.getUTCFullYear() ?? 0, (to?.getUTCMonth() ?? 0) - 2, 1));
  if (!from || !to) refuse(400, 'from and to are months written as YYYY-MM');
  if (from > to) refuse(400, 'The first month comes after the last month');
  if (to > new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))) refuse(400, 'A month that has not started has no scorecard');
  if ((to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth() > 23) refuse(400, 'Work out at most 24 months at a time');
  const rows = await computeScorecards(prisma, from, to);
  await audit(prisma, req, 'SUPPLIER_SCORECARDS_COMPUTED', 'SupplierScorecard', null, { from: from.toISOString().slice(0, 7), to: to.toISOString().slice(0, 7), rows });
  res.json({ from: from.toISOString().slice(0, 7), to: to.toISOString().slice(0, 7), scorecards: rows });
}));

export default router;
