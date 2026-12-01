/**
 * Customer quality (2026-12-01): the claims inbox and internal corrective action requests (CARs).
 *
 * A claim is a customer's complaint about material that shipped. It names the customer and, where
 * known, the sales order, invoice, shipment and the stock item and heat the material came from.
 * It goes TRIAGE -> INVESTIGATING -> ACCEPTED or REJECTED -> CLOSED (lib/customerQualityRules.js).
 * An accepted claim can open a return: the return itself is made by the returns route
 * (routes/returns.js), with its own rules for what can come back; nothing here keeps a second kind
 * of return. Photos and papers are kept in the document store, attached to the claim.
 *
 * A CAR is worked through the eight disciplines (lib/eightDRules.js), is linked to the claims that
 * caused it, and, when the root cause is the mill, raises a supplier SCAR (routes/supplierQuality.js).
 *
 *   GET  /summary | /options
 *   GET  /trace?orderNumber=          the order, its invoices and shipments and the stock items that shipped
 *   GET  /claims          POST /claims
 *   GET  /claims/:id      PUT  /claims/:id
 *   POST /claims/:id/status           { status: INVESTIGATING | CLOSED, notes }
 *   POST /claims/:id/decision         { decision: ACCEPTED | REJECTED, approvedAmount, notes }
 *   GET  /claims/:id/returnable       what can still come back on the claim's order
 *   POST /claims/:id/return           { lines: [{ orderLineId, quantity, disposition }] } opens the return
 *   GET  /cars            POST /cars
 *   GET  /cars/:id        PUT  /cars/:id
 *   POST /cars/:id/claims { claimId }           DELETE /cars/:id/claims/:claimId
 *   POST /cars/:id/actions                      PUT, DELETE /cars/:id/actions/:actionId
 *   PUT  /cars/:id/steps/:step                  POST /cars/:id/steps/:step/complete | reopen
 *   POST /cars/:id/verification | close | cancel | scar
 */
import { Router } from 'express';
import prisma from '../lib/db.js';
import { createNumbered, padded } from '../lib/numbering.js';
import { apiDenial, has } from '../lib/permissions.js';
import { refuse, handle as wrap, inBranch, visible, text, num, dayField, paging, namesOf, staffId, audit, dec } from '../lib/qualityRoute.js';
import {
  CLAIM_STATUSES, CLAIM_DEFECTS, CLAIM_PRIORITIES, claimMoveDenial, nextClaimStatuses, returnDenial, editableClaimFields,
  CAR_STATUSES, CAR_SOURCES, ROOT_CAUSE_CATEGORIES, ACTION_TYPES, CAR_LIVE, carStatusFor, carCloseDenial, scarFromCarDenial,
} from '../lib/customerQualityRules.js';
import { EIGHT_D, addDays, describeSteps, stepsDone, currentStep, effectivenessDenial, stepsReopenedByFailedCheck, closeDenial } from '../lib/eightDRules.js';
import { createSteps, completeStep, reopenStep, reopenSteps, editStep } from '../lib/eightDStore.js';
import { SUPPLIER_TYPES, itemSupplierId } from '../lib/supplierQualityRules.js';
import { createScar } from './supplierQuality.js';
import returnRoutes from './returns.js';

const router = Router();
const handle = (label, fn) => wrap('Customer quality', label, fn);
const ORG = { id: true, code: true, name: true, type: true, city: true, state: true };
const NOT_CUSTOMERS = ['MILL', 'DISTRIBUTOR'];

/**
 * Sends a request to the returns route inside this process and hands back its answer, so a return
 * opened from a claim is made by the same code, under the same rules, as one opened on the Returns screen.
 */
function askReturns(req, { method, url, body = {}, query = {} }) {
  return new Promise((resolve) => {
    const inner = { method, url, originalUrl: `/api/returns${url}`, baseUrl: '/api/returns', body, query, params: {}, headers: {}, user: req.user, access: req.access, view: req.view, get: () => undefined };
    const answer = { statusCode: 200, status(code) { this.statusCode = code; return this; }, set() { return this; }, json(data) { resolve({ status: this.statusCode, body: data }); return this; } };
    returnRoutes.handle(inner, answer, (error) => resolve({ status: error ? 500 : 404, body: { error: error ? 'The return could not be made' : 'Not found' } }));
  });
}

// ── Summary and options ─────────────────────────────────────────────────────────────────────────
router.get('/summary', handle('load the summary', async (_req, res) => {
  const scope = inBranch();
  const [claims, open, cars] = await Promise.all([
    prisma.customerClaim.groupBy({ by: ['status'], where: scope, _count: true, _sum: { claimedAmount: true, approvedAmount: true } }),
    prisma.customerClaim.aggregate({ where: { ...scope, status: { in: ['TRIAGE', 'INVESTIGATING'] } }, _sum: { claimedAmount: true }, _count: true, _min: { receivedAt: true } }),
    prisma.correctiveActionRequest.findMany({ where: { ...scope, status: { in: CAR_LIVE } }, select: { status: true, dueDate: true } }),
  ]);
  const today = addDays(new Date(), 0);
  res.json({
    claims: Object.fromEntries(CLAIM_STATUSES.map((s) => [s, claims.find((c) => c.status === s)?._count || 0])),
    openClaims: open._count, openClaimedAmount: dec(open._sum.claimedAmount) || 0, oldestOpenClaim: open._min.receivedAt,
    approvedAmount: claims.reduce((sum, c) => sum + (dec(c._sum.approvedAmount) || 0), 0),
    cars: { open: cars.length, overdue: cars.filter((c) => c.dueDate && c.dueDate < today).length, ...Object.fromEntries(CAR_LIVE.map((s) => [s, cars.filter((c) => c.status === s).length])) },
  });
}));

router.get('/options', handle('load the lists', async (_req, res) => {
  const [staff, customers, suppliers] = await Promise.all([
    prisma.user.findMany({ where: { isActive: true, customerId: null, role: { notIn: ['CUSTOMER_ADMIN', 'CUSTOMER_BUYER', 'CUSTOMER_VIEWER', 'SUPPLIER_USER', 'CARRIER_USER'] } }, select: { id: true, firstName: true, lastName: true, role: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], take: 500 }),
    prisma.organization.findMany({ where: { isActive: true, type: { notIn: [...NOT_CUSTOMERS, 'SERVICE_CENTER'] } }, select: { id: true, code: true, name: true }, orderBy: { name: 'asc' }, take: 2000 }),
    prisma.organization.findMany({ where: { isActive: true, type: { in: SUPPLIER_TYPES } }, select: { id: true, code: true, name: true }, orderBy: { name: 'asc' }, take: 1000 }),
  ]);
  res.json({
    staff: staff.map((u) => ({ id: u.id, name: `${u.firstName || ''} ${u.lastName || ''}`.trim(), role: u.role })), customers, suppliers,
    claimStatuses: CLAIM_STATUSES, defectTypes: CLAIM_DEFECTS, priorities: CLAIM_PRIORITIES, carStatuses: CAR_STATUSES, carSources: CAR_SOURCES,
    rootCauseCategories: ROOT_CAUSE_CATEGORIES, actionTypes: ACTION_TYPES, eightD: EIGHT_D.map(({ step, code, title, hint }) => ({ step, code, title, hint })),
  });
}));

// ── Trace: from an order to the heats that shipped on it ────────────────────────────────────────
async function traceOrder(order, req) {
  const [shipments, invoices, moves] = await Promise.all([
    prisma.shipment.findMany({ where: { orderId: order.id }, select: { id: true, shipmentNumber: true, status: true, shippedAt: true, deliveredAt: true, bolNumber: true }, orderBy: { createdAt: 'asc' } }),
    prisma.invoice.findMany({ where: { orderId: order.id, kind: 'INVOICE' }, select: { id: true, invoiceNumber: true, status: true, totalAmount: true }, orderBy: { createdAt: 'asc' } }),
    prisma.materialMovement.findMany({ where: { orderId: order.id, movementType: 'SHIP' }, select: { coilId: true, shipmentId: true, qtyMoved: true, unit: true } }),
  ]);
  const coils = await prisma.coil.findMany({
    where: { id: { in: [...new Set(moves.map((m) => m.coilId))] } },
    select: { id: true, coilNumber: true, form: true, thicknessIn: true, widthIn: true, lengthIn: true, grade: { select: { code: true } }, heat: { select: { id: true, heatNumber: true, mtrDocumentId: true, mill: { select: { id: true, name: true, code: true, type: true } } } } },
  });
  const seeMoney = has(req.access?.grants, 'billing:view');
  return {
    order: { id: order.id, orderNumber: order.orderNumber, status: order.status, orderDate: order.orderDate, locationId: order.locationId },
    customer: order.buyer,
    lines: order.lines.map((l) => ({ id: l.id, lineNumber: l.lineNumber, description: l.description, qtyOrdered: dec(l.qtyOrdered), qtyShipped: dec(l.qtyShipped), unit: l.unit, extendedPrice: seeMoney ? dec(l.extendedPrice) : null })),
    shipments,
    invoices: invoices.map((i) => ({ id: i.id, invoiceNumber: i.invoiceNumber, status: i.status, totalAmount: seeMoney ? dec(i.totalAmount) : null })),
    items: coils.map((c) => ({
      id: c.id, coilNumber: c.coilNumber, form: c.form, grade: c.grade?.code || null, thicknessIn: dec(c.thicknessIn), widthIn: dec(c.widthIn), lengthIn: dec(c.lengthIn),
      heat: c.heat ? { id: c.heat.id, heatNumber: c.heat.heatNumber, hasMtr: Boolean(c.heat.mtrDocumentId) } : null,
      mill: c.heat?.mill && SUPPLIER_TYPES.includes(c.heat.mill.type) ? { id: c.heat.mill.id, name: c.heat.mill.name, code: c.heat.mill.code } : null,
      shipped: moves.filter((m) => m.coilId === c.id).reduce((sum, m) => sum + Number(m.qtyMoved), 0), unit: moves.find((m) => m.coilId === c.id)?.unit || 'LB',
      shipmentIds: [...new Set(moves.filter((m) => m.coilId === c.id).map((m) => m.shipmentId).filter(Boolean))],
    })),
  };
}
const ORDER_FOR_TRACE = { lines: { orderBy: { lineNumber: 'asc' } }, buyer: { select: ORG } };

router.get('/trace', handle('trace the order', async (req, res) => {
  const key = text(req.query.orderNumber, 60);
  if (!key) refuse(400, 'Give the sales order number');
  const order = await prisma.order.findFirst({ where: { orderType: 'SO', OR: [{ id: key }, { orderNumber: { equals: key, mode: 'insensitive' } }] }, include: ORDER_FOR_TRACE });
  if (!order) refuse(404, `No sales order found for "${key}"`);
  res.json(await traceOrder(order, req));
}));

// ── Claims ──────────────────────────────────────────────────────────────────────────────────────
const CLAIM_INCLUDE = { cars: { select: { car: { select: { id: true, carNumber: true, status: true, title: true } } } } };
async function decorateClaims(rows, req) {
  const ids = (key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))];
  const [customers, orders, invoices, shipments, coils, heats, returns, names] = await Promise.all([
    prisma.organization.findMany({ where: { id: { in: ids('customerId') } }, select: ORG }),
    prisma.order.findMany({ where: { id: { in: ids('orderId') } }, select: { id: true, orderNumber: true, status: true } }),
    prisma.invoice.findMany({ where: { id: { in: ids('invoiceId') } }, select: { id: true, invoiceNumber: true, status: true } }),
    prisma.shipment.findMany({ where: { id: { in: ids('shipmentId') } }, select: { id: true, shipmentNumber: true, status: true, shippedAt: true } }),
    prisma.coil.findMany({ where: { id: { in: ids('coilId') } }, select: { id: true, coilNumber: true, form: true, grade: { select: { code: true } } } }),
    prisma.heat.findMany({ where: { id: { in: ids('heatId') } }, select: { id: true, heatNumber: true, mill: { select: { id: true, name: true, code: true, type: true } } } }),
    prisma.order.findMany({ where: { id: { in: ids('returnOrderId') }, orderType: 'RETURN' }, select: { id: true, orderNumber: true, status: true } }),
    namesOf(rows.flatMap((r) => [r.assignedToId, r.decisionById, r.createdById, r.closedById])),
  ]);
  const by = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
  const c = by(customers); const o = by(orders); const i = by(invoices); const s = by(shipments); const k = by(coils); const h = by(heats); const r = by(returns);
  void req;
  return rows.map((row) => ({
    ...row, cars: (row.cars || []).map((x) => x.car), qtyAffected: dec(row.qtyAffected), claimedAmount: dec(row.claimedAmount), approvedAmount: dec(row.approvedAmount),
    customer: c[row.customerId] || null, order: o[row.orderId] || null, invoice: i[row.invoiceId] || null, shipment: s[row.shipmentId] || null,
    item: k[row.coilId] ? { id: k[row.coilId].id, coilNumber: k[row.coilId].coilNumber, form: k[row.coilId].form, grade: k[row.coilId].grade?.code || null } : null,
    heat: h[row.heatId] ? { id: h[row.heatId].id, heatNumber: h[row.heatId].heatNumber } : null,
    mill: h[row.heatId]?.mill && SUPPLIER_TYPES.includes(h[row.heatId].mill.type) ? { id: h[row.heatId].mill.id, name: h[row.heatId].mill.name, code: h[row.heatId].mill.code } : null,
    return: r[row.returnOrderId] ? { id: r[row.returnOrderId].id, returnNumber: r[row.returnOrderId].orderNumber, status: r[row.returnOrderId].status } : null,
    assignedTo: names[row.assignedToId] || null, decisionBy: names[row.decisionById] || null, createdBy: names[row.createdById] || null, closedBy: names[row.closedById] || null,
    nextStatuses: nextClaimStatuses(row.status), ageDays: Math.max(0, Math.floor(((row.closedAt || new Date()) - row.receivedAt) / 86400000)),
  }));
}
async function claimOr404(id) {
  const row = await prisma.customerClaim.findUnique({ where: { id: String(id) }, include: CLAIM_INCLUDE });
  if (!row || !visible(row)) refuse(404, 'Claim not found');
  return row;
}
const claimOut = async (id, req) => {
  const row = await claimOr404(id);
  const [out] = await decorateClaims([row], req);
  const photos = await prisma.documentLink.count({ where: { entityType: 'CUSTOMER_CLAIM', entityId: row.id } });
  return { ...out, documents: photos };
};

router.get('/claims', handle('load the claims', async (req, res) => {
  const { take, skip } = paging(req.query);
  const where = { ...inBranch() };
  const status = text(req.query.status, 20);
  if (status === 'OPEN') where.status = { in: ['TRIAGE', 'INVESTIGATING'] };
  else if (status === 'DECIDED') where.status = { in: ['ACCEPTED', 'REJECTED'] };
  else if (status) { if (!CLAIM_STATUSES.includes(status)) refuse(400, `status must be one of: ${CLAIM_STATUSES.join(', ')}, OPEN, DECIDED`); where.status = status; }
  if (req.query.customerId) where.customerId = String(req.query.customerId);
  if (req.query.priority) { if (!CLAIM_PRIORITIES.includes(req.query.priority)) refuse(400, `priority must be one of: ${CLAIM_PRIORITIES.join(', ')}`); where.priority = req.query.priority; }
  if (req.query.defectType) { if (!CLAIM_DEFECTS.includes(req.query.defectType)) refuse(400, 'There is no such defect type'); where.defectType = req.query.defectType; }
  const search = text(req.query.search, 80);
  if (search) {
    const [customers, orders] = await Promise.all([
      prisma.organization.findMany({ where: { name: { contains: search, mode: 'insensitive' } }, select: { id: true }, take: 200 }),
      prisma.order.findMany({ where: { orderNumber: { contains: search, mode: 'insensitive' } }, select: { id: true }, take: 200 }),
    ]);
    where.AND = [{ OR: [{ claimNumber: { contains: search, mode: 'insensitive' } }, { description: { contains: search, mode: 'insensitive' } }, { customerId: { in: customers.map((c) => c.id) } }, { orderId: { in: orders.map((o) => o.id) } }] }];
  }
  const [rows, total, counts] = await Promise.all([
    prisma.customerClaim.findMany({ where, take, skip, orderBy: [{ receivedAt: 'desc' }, { claimNumber: 'desc' }], include: CLAIM_INCLUDE }),
    prisma.customerClaim.count({ where }),
    prisma.customerClaim.groupBy({ by: ['status'], where: inBranch(), _count: true }),
  ]);
  res.json({ data: await decorateClaims(rows, req), meta: { total, limit: take, offset: skip, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) } });
}));

router.get('/claims/:id', handle('load the claim', async (req, res) => { res.json(await claimOut(req.params.id, req)); }));

/** The order, invoice, shipment and stock item a claim names, checked to belong together. */
async function claimLinks(body, current = {}) {
  const out = {};
  const orderId = body.orderId !== undefined ? body.orderId || null : current.orderId || null;
  let order = null;
  if (orderId) {
    order = await prisma.order.findFirst({ where: { id: String(orderId), orderType: 'SO' }, select: { id: true, buyerId: true, locationId: true, orderNumber: true } });
    if (!order) refuse(400, 'That sales order is not on file');
  }
  if (body.orderId !== undefined) { out.orderId = order?.id || null; if (order?.locationId) out.locationId = order.locationId; }
  if (body.invoiceId !== undefined) {
    out.invoiceId = null;
    if (body.invoiceId) {
      const invoice = await prisma.invoice.findFirst({ where: { id: String(body.invoiceId) }, select: { id: true, orderId: true } });
      if (!invoice || (order && invoice.orderId !== order.id)) refuse(400, 'That invoice does not belong to the order');
      out.invoiceId = invoice.id;
    }
  }
  if (body.shipmentId !== undefined) {
    out.shipmentId = null;
    if (body.shipmentId) {
      const shipment = await prisma.shipment.findFirst({ where: { id: String(body.shipmentId) }, select: { id: true, orderId: true } });
      if (!shipment || (order && shipment.orderId !== order.id)) refuse(400, 'That shipment does not belong to the order');
      out.shipmentId = shipment.id;
    }
  }
  if (body.coilId !== undefined || body.coilNumber !== undefined || body.heatNumber !== undefined) {
    out.coilId = null; out.heatId = null;
    const coilNumber = text(body.coilNumber, 60); const heatNumber = text(body.heatNumber, 60);
    if (body.coilId || coilNumber) {
      // The stock item may have left the branch for good, so it is looked up by what shipped on the order.
      const coil = await prisma.coil.findFirst({ where: body.coilId ? { id: String(body.coilId) } : { coilNumber: { equals: coilNumber, mode: 'insensitive' } }, select: { id: true, heatId: true } });
      if (!coil) refuse(400, 'That stock item is not on file');
      // Orders shipped before item-level shipping records have no SHIP movements; only an order that has them can contradict the choice.
      if (order) {
        const shipped = await prisma.materialMovement.findMany({ where: { orderId: order.id, movementType: 'SHIP' }, select: { coilId: true } });
        if (shipped.length && !shipped.some((m) => m.coilId === coil.id)) refuse(400, `That stock item did not ship on ${order.orderNumber}`);
      }
      out.coilId = coil.id; out.heatId = coil.heatId;
    } else if (heatNumber) {
      const heat = await prisma.heat.findFirst({ where: { heatNumber: { equals: heatNumber, mode: 'insensitive' } }, select: { id: true } });
      if (!heat) refuse(400, `No heat ${heatNumber} is on file`);
      out.heatId = heat.id;
    }
  }
  return { data: out, order };
}

function claimFields(body, creating, allowed = null) {
  const data = {};
  const may = (key) => (creating || body[key] !== undefined) && (!allowed || allowed.includes(key));
  if (may('defectType')) { if (!CLAIM_DEFECTS.includes(body.defectType)) refuse(400, 'Choose what kind of problem it is'); data.defectType = body.defectType; }
  if (may('description')) { data.description = text(body.description, 4000); if (!data.description || data.description.length < 10) refuse(400, 'Describe what the customer reported (at least 10 characters)'); }
  if (may('qtyAffected')) { data.qtyAffected = num(body.qtyAffected); if (!(data.qtyAffected > 0)) refuse(400, 'The quantity affected must be more than zero'); }
  if (may('unit')) { data.unit = String(body.unit || 'LB').toUpperCase(); if (!['LB', 'EA', 'FT'].includes(data.unit)) refuse(400, 'The unit is LB, EA or FT'); }
  if (may('claimedAmount')) { data.claimedAmount = num(body.claimedAmount) ?? 0; if (data.claimedAmount < 0 || data.claimedAmount > 100000000) refuse(400, 'The amount claimed is not valid'); }
  if (may('priority')) { data.priority = body.priority || 'NORMAL'; if (!CLAIM_PRIORITIES.includes(data.priority)) refuse(400, `Priority must be one of: ${CLAIM_PRIORITIES.join(', ')}`); }
  for (const [key, max] of [['contactName', 150], ['contactEmail', 200], ['contactPhone', 50], ['investigationNotes', 4000]]) if (may(key)) data[key] = text(body[key], max);
  if (data.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.contactEmail)) refuse(400, 'That email address is not valid');
  return data;
}

router.post('/claims', handle('enter the claim', async (req, res) => {
  const body = req.body || {};
  const data = claimFields(body, true);
  const links = await claimLinks({ orderId: body.orderId ?? null, invoiceId: body.invoiceId ?? null, shipmentId: body.shipmentId ?? null, coilId: body.coilId ?? null, coilNumber: body.coilNumber, heatNumber: body.heatNumber });
  const customerId = links.order?.buyerId || (body.customerId ? String(body.customerId) : null);
  if (!customerId) refuse(400, 'Choose the customer, or the sales order the claim is about');
  const customer = await prisma.organization.findFirst({ where: { id: customerId, type: { notIn: NOT_CUSTOMERS } }, select: { id: true } });
  if (!customer) refuse(400, 'That customer is not on file');
  if (body.customerId && links.order?.buyerId && body.customerId !== links.order.buyerId) refuse(400, 'That order belongs to a different customer');
  const received = body.receivedAt ? new Date(body.receivedAt) : new Date();
  if (Number.isNaN(received.getTime()) || received > new Date(Date.now() + 86400000)) refuse(400, 'The date the claim was received is not valid');
  const assignedToId = await staffId(prisma, body.assignedToId, 'The person assigned');
  const claim = await createNumbered({
    count: () => prisma.customerClaim.count(), format: padded('CLM', 6),
    create: (claimNumber) => prisma.$transaction(async (tx) => {
      const row = await tx.customerClaim.create({ data: { ...data, ...links.data, locationId: links.data.locationId || req.user.homeLocationId || null, customerId, claimNumber, receivedAt: received, assignedToId, createdById: req.user.id } });
      await audit(tx, req, 'CUSTOMER_CLAIM_ENTERED', 'CustomerClaim', row.id, { claimNumber, customerId, orderId: row.orderId, claimedAmount: data.claimedAmount }, 'CREATE');
      return row;
    }),
  });
  res.status(201).json(await claimOut(claim.id, req));
}));

router.put('/claims/:id', handle('save the claim', async (req, res) => {
  const row = await claimOr404(req.params.id);
  const body = req.body || {};
  const allowed = editableClaimFields(row.status);
  if (!allowed.length) refuse(409, 'This claim is closed and cannot be changed');
  const asked = Object.keys(body).filter((k) => !allowed.includes(k));
  if (asked.length) refuse(409, `A claim that is ${row.status.toLowerCase()} keeps what was decided on. These cannot be changed now: ${asked.join(', ')}`);
  const data = claimFields(body, false, allowed);
  const links = await claimLinks(body, row);
  if (links.order && links.order.buyerId && links.order.buyerId !== row.customerId) refuse(400, 'That order belongs to a different customer');
  if (body.assignedToId !== undefined) data.assignedToId = await staffId(prisma, body.assignedToId, 'The person assigned');
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.customerClaim.updateMany({ where: { id: row.id, status: row.status }, data: { ...data, ...links.data } });
    if (!claimed.count) refuse(409, 'This claim was just changed by someone else. Reload and try again.');
    await audit(tx, req, 'CUSTOMER_CLAIM_CHANGED', 'CustomerClaim', row.id, { claimNumber: row.claimNumber, changed: Object.keys({ ...data, ...links.data }) });
  });
  res.json(await claimOut(row.id, req));
}));

async function moveClaim(req, row, to, input) {
  const no = claimMoveDenial(row, to, input);
  if (no) refuse(409, no);
  const notes = text(input.notes, 2000);
  const now = new Date();
  const data = { status: to };
  if (to === 'ACCEPTED' || to === 'REJECTED') Object.assign(data, { decision: to, decisionNotes: notes, decisionById: req.user.id, decisionAt: now, approvedAmount: to === 'ACCEPTED' ? Number(input.approvedAmount) : 0 });
  if (to === 'INVESTIGATING') {
    if (row.status === 'TRIAGE') { if (notes) data.investigationNotes = [row.investigationNotes, notes].filter(Boolean).join('\n'); if (!row.assignedToId) data.assignedToId = req.user.id; }
    else Object.assign(data, { decision: null, decisionNotes: null, decisionById: null, decisionAt: null, approvedAmount: null, investigationNotes: [row.investigationNotes, `Decision reopened: ${notes}`].filter(Boolean).join('\n') });
  }
  if (to === 'CLOSED') Object.assign(data, { closedAt: now, closedById: req.user.id });
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.customerClaim.updateMany({ where: { id: row.id, status: row.status }, data });
    if (!claimed.count) refuse(409, 'This claim was just changed by someone else. Reload and try again.');
    await audit(tx, req, 'CUSTOMER_CLAIM_STATUS_CHANGED', 'CustomerClaim', row.id, { claimNumber: row.claimNumber, from: row.status, to, ...(to === 'ACCEPTED' && { approvedAmount: Number(input.approvedAmount) }), notes });
  });
}

router.post('/claims/:id/status', handle('move the claim', async (req, res) => {
  const row = await claimOr404(req.params.id);
  const to = String(req.body?.status || '').toUpperCase();
  if (to === 'ACCEPTED' || to === 'REJECTED') refuse(400, 'Accepting or rejecting a claim is a decision: use the decision step');
  await moveClaim(req, row, to, req.body || {});
  res.json(await claimOut(row.id, req));
}));

// Accepting or rejecting a claim is its own right (customerQuality:decide): the gate checks it.
router.post('/claims/:id/decision', handle('decide the claim', async (req, res) => {
  const row = await claimOr404(req.params.id);
  const to = String(req.body?.decision || '').toUpperCase();
  if (to !== 'ACCEPTED' && to !== 'REJECTED') refuse(400, 'The decision is ACCEPTED or REJECTED');
  await moveClaim(req, row, to, req.body || {});
  res.json(await claimOut(row.id, req));
}));

router.get('/claims/:id/returnable', handle('look up what can come back', async (req, res) => {
  const row = await claimOr404(req.params.id);
  if (!row.orderId) refuse(409, 'This claim names no sales order, so there is nothing to return against');
  const answer = await askReturns(req, { method: 'GET', url: '/eligible', query: { orderId: row.orderId } });
  res.status(answer.status).json(answer.body);
}));

router.post('/claims/:id/return', handle('open the return', async (req, res) => {
  const row = await claimOr404(req.params.id);
  const no = returnDenial(row);
  if (no) refuse(409, no);
  // The same right the Returns screen asks for.
  const denied = apiDenial(req.access, '/api/returns', 'POST');
  if (denied) refuse(403, 'Opening a return needs the right to create returns. Ask sales or a manager to open it.');
  const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
  if (!lines.length) refuse(400, 'List at least one line being returned');
  // The claim is taken first, so two people pressing at once make one return.
  const taken = await prisma.customerClaim.updateMany({ where: { id: row.id, status: 'ACCEPTED', returnOrderId: null }, data: { returnOrderId: 'PENDING' } });
  if (!taken.count) refuse(409, 'This claim already has a return');
  let answer;
  try {
    answer = await askReturns(req, { method: 'POST', url: '/from-claim', body: { claimId: row.id, claimNumber: row.claimNumber, orderId: row.orderId, reason: `Claim ${row.claimNumber}: ${row.description}`.slice(0, 500), lines: lines.map((l) => ({ orderLineId: l?.orderLineId, quantity: l?.quantity, disposition: l?.disposition || 'INSPECT', ...(l?.coilId && { coilId: l.coilId }), ...(l?.notes && { notes: l.notes }) })) } });
  } catch (error) {
    answer = { status: 500, body: { error: 'The return could not be made' } };
  }
  if (answer.status !== 201 || !answer.body?.id) {
    await prisma.customerClaim.updateMany({ where: { id: row.id, returnOrderId: 'PENDING' }, data: { returnOrderId: null } });
    return res.status(answer.status === 201 ? 500 : answer.status).json(answer.body);
  }
  await prisma.$transaction(async (tx) => {
    await tx.customerClaim.update({ where: { id: row.id }, data: { returnOrderId: answer.body.id } });
    await audit(tx, req, 'CUSTOMER_CLAIM_RETURN_OPENED', 'CustomerClaim', row.id, { claimNumber: row.claimNumber, returnNumber: answer.body.returnNumber, returnId: answer.body.id });
  });
  res.status(201).json({ claim: await claimOut(row.id, req), return: answer.body });
}));

// ── Corrective action requests ──────────────────────────────────────────────────────────────────
const CAR_INCLUDE = {
  steps: { orderBy: { step: 'asc' } }, actions: { orderBy: [{ createdAt: 'asc' }] },
  claims: { select: { claim: { select: { id: true, claimNumber: true, status: true, defectType: true, customerId: true, heatId: true, coilId: true, description: true } } } },
  scar: { select: { id: true, scarNumber: true, status: true, supplierId: true, title: true } },
};
/** { heatId: supplier id } for the heats whose maker on file is a mill or a distributor. */
async function supplierMillsOfHeats(heatIds) {
  const ids = [...new Set(heatIds.filter(Boolean))];
  if (!ids.length) return {};
  const heats = await prisma.heat.findMany({ where: { id: { in: ids } }, select: { id: true, mill: { select: { id: true, type: true } } } });
  return Object.fromEntries(heats.map((h) => [h.id, itemSupplierId(null, h.mill)]).filter(([, m]) => m));
}
async function decorateCars(rows) {
  const claims = rows.flatMap((r) => (r.claims || []).map((c) => c.claim));
  const [customers, suppliers, names] = await Promise.all([
    prisma.organization.findMany({ where: { id: { in: [...new Set(claims.map((c) => c.customerId))] } }, select: { id: true, name: true } }),
    prisma.organization.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.scar?.supplierId).filter(Boolean))] } }, select: { id: true, name: true, code: true } }),
    namesOf(rows.flatMap((r) => [r.ownerId, r.createdById, r.verifiedById, r.closedById, ...(r.steps || []).map((s) => s.completedById), ...(r.actions || []).flatMap((a) => [a.ownerId, a.completedById])])),
  ]);
  // Production nonconformances name their corrective action by its number (Nonconformance.carReference, free text).
  const cited = await prisma.nonconformance.findMany({ where: { carReference: { in: rows.map((r) => r.carNumber) } }, select: { id: true, ncrNumber: true, status: true, title: true, carReference: true }, orderBy: { ncrNumber: 'asc' } });
  const cust = Object.fromEntries(customers.map((c) => [c.id, c.name])); const sup = Object.fromEntries(suppliers.map((s) => [s.id, s]));
  const millOf = await supplierMillsOfHeats(claims.map((c) => c.heatId));
  const today = addDays(new Date(), 0);
  return rows.map((r) => {
    const steps = describeSteps(r.steps || []).map((s) => ({ ...s, completedBy: names[s.completedById] || null }));
    const live = CAR_LIVE.includes(r.status);
    return {
      ...r, steps, stepsDone: stepsDone(r.steps || []), currentStep: currentStep(r.steps || []),
      // millId: the supplier the claim's heat traces to; null when its maker on file is no mill or distributor.
      claims: (r.claims || []).map((c) => ({ ...c.claim, millId: millOf[c.claim.heatId] || null, customer: cust[c.claim.customerId] || null })),
      actions: (r.actions || []).map((a) => ({ ...a, owner: names[a.ownerId] || null, completedBy: names[a.completedById] || null, overdue: !a.completedAt && Boolean(a.dueDate) && a.dueDate < today })),
      scar: r.scar ? { ...r.scar, supplier: sup[r.scar.supplierId] || null } : null,
      ncrs: cited.filter((n) => n.carReference === r.carNumber).map(({ carReference, ...n }) => n),
      owner: names[r.ownerId] || null, createdBy: names[r.createdById] || null, verifiedBy: names[r.verifiedById] || null, closedBy: names[r.closedById] || null,
      overdue: live && Boolean(r.dueDate) && r.dueDate < today,
    };
  });
}
async function carOr404(id) {
  const row = await prisma.correctiveActionRequest.findUnique({ where: { id: String(id) }, include: CAR_INCLUDE });
  if (!row || !visible(row)) refuse(404, 'Corrective action not found');
  return row;
}
const carOut = async (id) => (await decorateCars([await carOr404(id)]))[0];
const liveCar = (row) => { if (!CAR_LIVE.includes(row.status)) refuse(409, `This corrective action is ${row.status.toLowerCase()}`); };
/** One guarded change of a CAR: refuses when someone else changed its status first. */
async function moveCar(tx, row, data) {
  const claimed = await tx.correctiveActionRequest.updateMany({ where: { id: row.id, status: row.status }, data });
  if (!claimed.count) refuse(409, 'This corrective action was just changed by someone else. Reload and try again.');
}

router.get('/cars', handle('load the corrective actions', async (req, res) => {
  const { take, skip } = paging(req.query);
  const where = { ...inBranch() };
  const status = text(req.query.status, 20);
  if (status === 'OPEN') where.status = { in: CAR_LIVE };
  else if (status) { if (!CAR_STATUSES.includes(status)) refuse(400, `status must be one of: ${CAR_STATUSES.join(', ')}, OPEN`); where.status = status; }
  const search = text(req.query.search, 80);
  if (search) where.AND = [{ OR: [{ carNumber: { contains: search, mode: 'insensitive' } }, { title: { contains: search, mode: 'insensitive' } }] }];
  const [rows, total, counts] = await Promise.all([
    prisma.correctiveActionRequest.findMany({ where, take, skip, orderBy: [{ createdAt: 'desc' }, { carNumber: 'desc' }], include: CAR_INCLUDE }),
    prisma.correctiveActionRequest.count({ where }),
    prisma.correctiveActionRequest.groupBy({ by: ['status'], where: inBranch(), _count: true }),
  ]);
  res.json({ data: await decorateCars(rows), meta: { total, limit: take, offset: skip, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) } });
}));
router.get('/cars/:id', handle('load the corrective action', async (req, res) => { res.json(await carOut(req.params.id)); }));

async function carFields(body, creating) {
  const data = {};
  if (creating || body.title !== undefined) { data.title = text(body.title, 200); if (!data.title) refuse(400, 'The corrective action needs a title'); }
  if (creating || body.problemStatement !== undefined) { data.problemStatement = text(body.problemStatement, 4000); if (!data.problemStatement || data.problemStatement.length < 10) refuse(400, 'Describe the problem (at least 10 characters)'); }
  if (creating || body.source !== undefined) { data.source = body.source || 'CUSTOMER_CLAIM'; if (!CAR_SOURCES.includes(data.source)) refuse(400, `Source must be one of: ${CAR_SOURCES.join(', ')}`); }
  if (body.rootCauseCategory !== undefined) { data.rootCauseCategory = body.rootCauseCategory || null; if (data.rootCauseCategory && !ROOT_CAUSE_CATEGORIES.includes(data.rootCauseCategory)) refuse(400, 'There is no such root cause category'); }
  if (body.rootCause !== undefined) data.rootCause = text(body.rootCause, 4000);
  if (body.containment !== undefined) data.containment = text(body.containment, 4000);
  if (body.ownerId !== undefined) data.ownerId = await staffId(prisma, body.ownerId, 'The owner');
  if (body.dueDate !== undefined) data.dueDate = dayField(body.dueDate, 'The due date');
  return data;
}

router.post('/cars', handle('open the corrective action', async (req, res) => {
  const body = req.body || {};
  const data = await carFields(body, true);
  const claimIds = [...new Set((Array.isArray(body.claimIds) ? body.claimIds : []).map(String))];
  const claims = [];
  for (const id of claimIds) claims.push(await claimOr404(id));
  if (data.source === 'CUSTOMER_CLAIM' && !claims.length) refuse(400, 'Choose the claim this corrective action answers, or pick another source');
  const car = await createNumbered({
    count: () => prisma.correctiveActionRequest.count(), format: padded('CAR', 6),
    create: (carNumber) => prisma.$transaction(async (tx) => {
      const row = await tx.correctiveActionRequest.create({ data: { ...data, carNumber, ownerId: data.ownerId || req.user.id, dueDate: data.dueDate === undefined ? addDays(new Date(), 45) : data.dueDate, locationId: claims[0]?.locationId || req.user.homeLocationId || null, createdById: req.user.id } });
      await createSteps(tx, { carId: row.id });
      if (claims.length) await tx.carClaimLink.createMany({ data: claims.map((c) => ({ carId: row.id, claimId: c.id })) });
      await audit(tx, req, 'CAR_OPENED', 'CorrectiveActionRequest', row.id, { carNumber, claims: claims.map((c) => c.claimNumber) }, 'CREATE');
      return row;
    }),
  });
  res.status(201).json(await carOut(car.id));
}));

router.put('/cars/:id', handle('save the corrective action', async (req, res) => {
  const row = await carOr404(req.params.id);
  liveCar(row);
  const data = await carFields(req.body || {}, false);
  if (row.scarId && data.rootCauseCategory !== undefined && data.rootCauseCategory !== 'MILL') refuse(409, `Supplier SCAR ${row.scar.scarNumber} was raised from this corrective action, so the root cause stays with the mill`);
  await prisma.$transaction(async (tx) => {
    await moveCar(tx, row, data);
    await audit(tx, req, 'CAR_CHANGED', 'CorrectiveActionRequest', row.id, { carNumber: row.carNumber, changed: Object.keys(data) });
  });
  res.json(await carOut(row.id));
}));

router.post('/cars/:id/claims', handle('link the claim', async (req, res) => {
  const row = await carOr404(req.params.id);
  liveCar(row);
  const claim = await claimOr404(req.body?.claimId);
  if (row.claims.some((c) => c.claim.id === claim.id)) refuse(409, `Claim ${claim.claimNumber} is already linked`);
  await prisma.carClaimLink.create({ data: { carId: row.id, claimId: claim.id } });
  res.status(201).json(await carOut(row.id));
}));
router.delete('/cars/:id/claims/:claimId', handle('unlink the claim', async (req, res) => {
  const row = await carOr404(req.params.id);
  liveCar(row);
  const done = await prisma.carClaimLink.deleteMany({ where: { carId: row.id, claimId: req.params.claimId } });
  if (!done.count) refuse(404, 'That claim is not linked to this corrective action');
  res.json(await carOut(row.id));
}));

async function actionFields(body, creating) {
  const data = {};
  if (creating || body.description !== undefined) { data.description = text(body.description, 1000); if (!data.description || data.description.length < 5) refuse(400, 'Say what has to be done'); }
  if (creating || body.actionType !== undefined) { data.actionType = body.actionType || 'CORRECTIVE'; if (!ACTION_TYPES.includes(data.actionType)) refuse(400, `The kind of action is one of: ${ACTION_TYPES.join(', ')}`); }
  if (body.ownerId !== undefined) data.ownerId = await staffId(prisma, body.ownerId, 'The person responsible');
  if (body.dueDate !== undefined) data.dueDate = dayField(body.dueDate, 'The due date');
  return data;
}
router.post('/cars/:id/actions', handle('add the action', async (req, res) => {
  const row = await carOr404(req.params.id);
  liveCar(row);
  await prisma.carAction.create({ data: { ...(await actionFields(req.body || {}, true)), carId: row.id } });
  res.status(201).json(await carOut(row.id));
}));
router.put('/cars/:id/actions/:actionId', handle('save the action', async (req, res) => {
  const row = await carOr404(req.params.id);
  liveCar(row);
  const action = row.actions.find((a) => a.id === req.params.actionId);
  if (!action) refuse(404, 'Action not found');
  const body = req.body || {};
  const data = await actionFields(body, false);
  if (body.completed !== undefined) Object.assign(data, body.completed ? { completedAt: action.completedAt || new Date(), completedById: action.completedById || req.user.id } : { completedAt: null, completedById: null });
  await prisma.carAction.update({ where: { id: action.id }, data });
  res.json(await carOut(row.id));
}));
router.delete('/cars/:id/actions/:actionId', handle('remove the action', async (req, res) => {
  const row = await carOr404(req.params.id);
  liveCar(row);
  const action = row.actions.find((a) => a.id === req.params.actionId);
  if (!action) refuse(404, 'Action not found');
  if (action.completedAt) refuse(409, 'A finished action stays on the record');
  await prisma.carAction.delete({ where: { id: action.id } });
  res.json(await carOut(row.id));
}));

router.put('/cars/:id/steps/:step', handle('save the step', async (req, res) => {
  const row = await carOr404(req.params.id);
  liveCar(row);
  const body = req.body || {};
  await prisma.$transaction((tx) => editStep(tx, { carId: row.id }, req.params.step, { ...(body.dueDate !== undefined && { dueDate: dayField(body.dueDate, 'The due date') }), ...(body.summary !== undefined && { summary: body.summary }) }));
  res.json(await carOut(row.id));
}));

router.post('/cars/:id/steps/:step/complete', handle('sign the step off', async (req, res) => {
  const row = await carOr404(req.params.id);
  const step = Number(req.params.step);
  if (CAR_LIVE.includes(row.status) && step === 4 && !text(row.rootCause)) refuse(409, 'Record the root cause before signing off D4');
  if (CAR_LIVE.includes(row.status) && step === 3 && !text(row.containment)) refuse(409, 'Record the containment before signing off D3');
  await prisma.$transaction(async (tx) => {
    const steps = await completeStep(tx, { carId: row.id }, step, req.body?.summary, req.user.id, { open: CAR_LIVE.includes(row.status), notOpenReason: `This corrective action is ${row.status.toLowerCase()}` });
    const status = carStatusFor(stepsDone(steps));
    if (status !== row.status) await moveCar(tx, row, { status });
    await audit(tx, req, 'CAR_STEP_SIGNED_OFF', 'CorrectiveActionRequest', row.id, { carNumber: row.carNumber, step });
  });
  res.json(await carOut(row.id));
}));

router.post('/cars/:id/steps/:step/reopen', handle('reopen the step', async (req, res) => {
  const row = await carOr404(req.params.id);
  await prisma.$transaction(async (tx) => {
    const steps = await reopenStep(tx, { carId: row.id }, req.params.step, { open: CAR_LIVE.includes(row.status) });
    const status = carStatusFor(stepsDone(steps));
    if (status !== row.status) await moveCar(tx, row, { status, ...(stepsDone(steps) < 6 && { verificationResult: null, verifiedAt: null, verifiedById: null }) });
    await audit(tx, req, 'CAR_STEP_REOPENED', 'CorrectiveActionRequest', row.id, { carNumber: row.carNumber, step: Number(req.params.step) });
  });
  res.json(await carOut(row.id));
}));

router.post('/cars/:id/verification', handle('record the verification', async (req, res) => {
  const row = await carOr404(req.params.id);
  liveCar(row);
  const result = String(req.body?.result || '').toUpperCase();
  const notes = text(req.body?.notes, 2000);
  const no = effectivenessDenial(row.steps, result, notes);
  if (no) refuse(409, no);
  await prisma.$transaction(async (tx) => {
    if (result === 'EFFECTIVE') await moveCar(tx, row, { verificationResult: result, verificationNotes: notes, verifiedAt: new Date(), verifiedById: req.user.id });
    else {
      await moveCar(tx, row, { status: 'IN_PROGRESS', verificationResult: result, verificationNotes: notes, verifiedAt: new Date(), verifiedById: req.user.id });
      await reopenSteps(tx, { carId: row.id }, stepsReopenedByFailedCheck());
    }
    await audit(tx, req, 'CAR_VERIFIED', 'CorrectiveActionRequest', row.id, { carNumber: row.carNumber, result });
  });
  res.json(await carOut(row.id));
}));

router.post('/cars/:id/close', handle('close the corrective action', async (req, res) => {
  const row = await carOr404(req.params.id);
  const no = carCloseDenial(row, row.actions) || closeDenial(row.steps, row.verificationResult);
  if (no) refuse(409, no);
  await prisma.$transaction(async (tx) => {
    await moveCar(tx, row, { status: 'CLOSED', closedAt: new Date(), closedById: req.user.id });
    await audit(tx, req, 'CAR_CLOSED', 'CorrectiveActionRequest', row.id, { carNumber: row.carNumber });
  });
  res.json(await carOut(row.id));
}));

router.post('/cars/:id/cancel', handle('cancel the corrective action', async (req, res) => {
  const row = await carOr404(req.params.id);
  liveCar(row);
  const reason = text(req.body?.reason, 1000);
  if (!reason || reason.length < 10) refuse(400, 'Say why the corrective action is cancelled');
  await prisma.$transaction(async (tx) => {
    await moveCar(tx, row, { status: 'CANCELLED', cancelReason: reason, closedAt: new Date(), closedById: req.user.id });
    await audit(tx, req, 'CAR_CANCELLED', 'CorrectiveActionRequest', row.id, { carNumber: row.carNumber, reason });
  });
  res.json(await carOut(row.id));
}));

// The root cause is the mill: raise a supplier SCAR for it, as a draft the quality team then issues.
router.post('/cars/:id/scar', handle('raise the supplier SCAR', async (req, res) => {
  const row = await carOr404(req.params.id);
  const no = scarFromCarDenial(row);
  if (no) refuse(409, no);
  // Raising a SCAR is supplier quality's work: the same right its own screen asks for.
  if (apiDenial(req.access, '/api/supplier-quality/scars', 'POST')) refuse(403, 'Raising a supplier SCAR needs the right to create supplier quality records. Ask the quality team.');
  let supplierId = req.body?.supplierId ? String(req.body.supplierId) : null;
  if (!supplierId) {
    // Only a heat whose maker is a mill or distributor names a supplier (a heat can name a customer's own company).
    const found = [...new Set(Object.values(await supplierMillsOfHeats(row.claims.map((c) => c.claim.heatId))))];
    if (found.length === 1) [supplierId] = found;
    else refuse(400, found.length ? 'The linked claims trace to more than one mill. Choose the supplier.' : 'The linked claims trace to no mill or distributor on file. Choose the supplier.');
  }
  const supplier = await prisma.organization.findFirst({ where: { id: supplierId, type: { in: SUPPLIER_TYPES } }, select: { id: true, name: true } });
  if (!supplier) refuse(400, 'That supplier is not on file');
  // The CAR is taken first, so two people pressing at once raise one SCAR.
  const taken = await prisma.correctiveActionRequest.updateMany({ where: { id: row.id, scarId: null, status: row.status }, data: { updatedAt: new Date() } });
  if (!taken.count) refuse(409, 'This corrective action was just changed by someone else. Reload and try again.');
  const scar = await createScar(req, {
    supplierId: supplier.id, title: `${row.carNumber}: ${row.title}`.slice(0, 200), severity: 'MAJOR', ownerId: row.ownerId,
    problemStatement: [row.problemStatement, row.rootCause && `Root cause found here: ${row.rootCause}`, row.claims.length && `Customer claims: ${row.claims.map((c) => c.claim.claimNumber).join(', ')}`].filter(Boolean).join('\n').slice(0, 4000),
  });
  const linked = await prisma.correctiveActionRequest.updateMany({ where: { id: row.id, scarId: null }, data: { scarId: scar.id } });
  if (!linked.count) {
    await prisma.scar.update({ where: { id: scar.id }, data: { status: 'CANCELLED', cancelReason: `Raised twice from ${row.carNumber}`, closedAt: new Date(), closedById: req.user.id } });
    refuse(409, 'This corrective action already has a supplier SCAR');
  }
  await audit(prisma, req, 'CAR_SCAR_RAISED', 'CorrectiveActionRequest', row.id, { carNumber: row.carNumber, scarNumber: scar.scarNumber, supplierId: supplier.id });
  res.status(201).json(await carOut(row.id));
}));

export default router;
