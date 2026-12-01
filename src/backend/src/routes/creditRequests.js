/**
 * Credit memo requests: a credit asked for against an invoice, approved by amount, then posted.
 *
 *   GET  /api/returns/credit-requests                 list (status, tier, search)
 *   GET  /api/returns/credit-requests/summary         counts and amounts by status, the approval levels
 *   GET  /api/returns/credit-requests/invoices?search= invoices that can still be credited, with what is left
 *   GET  /api/returns/credit-requests/:id             one request with its decisions
 *   POST /api/returns/credit-requests                 { invoiceId, amount, reasonCode, reason, returnId?, claimNumber? }
 *   POST /api/returns/credit-requests/:id/approve     { comments? }  posts the credit memo (services/billing.js creditInvoice)
 *   POST /api/returns/credit-requests/:id/reject      { comments }   a reason is required
 *   POST /api/returns/credit-requests/:id/cancel      { comments? }  while it waits
 *
 * A request is an ApprovalRequest (requestType CREDIT_MEMO, resource the invoice) and each decision an
 * ApprovalDecision. The level needed to approve follows the amount (lib/creditApproval.js). An approved
 * request is posted at once, exactly as a credit given on the invoice: the credit memo pays down what is
 * still owed and the ledger and the invoice history record it. If the credit cannot be posted the request
 * stays waiting and the reason is given. Money asked for on requests still waiting is held against the
 * invoice, so two requests cannot credit the same dollars.
 */
import { Router } from 'express';
import prisma from '../lib/db.js';
import { creditInvoice, BillingError } from '../services/billing.js';
import { CREDIT_REASONS, CREDIT_TIERS, approvalDenial, tierFor } from '../lib/creditApproval.js';

const router = Router();
const TYPE = 'CREDIT_MEMO';
const num = (d) => Number(d || 0);
const cents = (v) => Math.round(Number(v) * 100) / 100;
const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];

class Refuse extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const refuse = (status, message) => { throw new Refuse(status, message); };
const handle = (label, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error instanceof Refuse || error instanceof BillingError || error?.refuse) return res.status(error.status).json({ error: error.message });
    console.error(`Credit requests: ${label} failed:`, error);
    res.status(500).json({ error: `Failed to ${label}` });
  }
};

const person = { select: { id: true, firstName: true, lastName: true, email: true, role: true } };
const nameOf = (u) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email : null);
const INCLUDE = { requester: person, decisions: { orderBy: { createdAt: 'asc' }, include: { decider: person } } };

function toApi(r) {
  const d = r.requestData || {};
  const tier = tierFor(d.amount);
  return {
    id: r.id,
    number: d.number,
    status: r.status,
    amount: num(d.amount),
    tier: tier.tier,
    tierLabel: tier.label,
    approver: tier.who,
    reasonCode: d.reasonCode,
    reasonLabel: CREDIT_REASONS[d.reasonCode] || d.reasonCode,
    reason: r.justification,
    invoice: { id: r.resourceId, invoiceNumber: d.invoiceNumber, total: num(d.invoiceTotal) },
    order: d.orderId ? { id: d.orderId, orderNumber: d.orderNumber } : null,
    customer: d.customerId ? { id: d.customerId, name: d.customerName } : null,
    returnOrder: d.returnId ? { id: d.returnId, returnNumber: d.returnNumber } : null,
    claimNumber: d.claimNumber || null,
    creditMemo: d.creditMemoId ? { id: d.creditMemoId, invoiceNumber: d.creditMemoNumber, totalAmount: num(d.creditMemoTotal), postedAt: d.postedAt } : null,
    requestedBy: nameOf(r.requester),
    requesterId: r.requesterId,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    ageHours: Math.floor((Date.now() - new Date(r.createdAt).getTime()) / 3_600_000),
    decisions: (r.decisions || []).map((x) => ({ id: x.id, decision: x.decision, comments: x.comments, by: nameOf(x.decider), role: x.decider?.role, at: x.createdAt })),
  };
}

/** The invoice ids this person may see (the branch rules apply to invoices). */
async function visibleInvoices(ids) {
  if (!ids.length) return new Set();
  const rows = await prisma.invoice.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

/** What is left to credit on an invoice: its total less credit memos issued and less requests still waiting. */
async function creditRoom(db, invoiceId, ignoreRequestId) {
  const [invoice, credits, waiting] = await Promise.all([
    db.invoice.findUnique({ where: { id: invoiceId }, select: { id: true, kind: true, status: true, totalAmount: true } }),
    db.invoice.aggregate({ _sum: { totalAmount: true }, where: { creditOfInvoiceId: invoiceId, kind: 'CREDIT', status: { not: 'CANCELLED' } } }),
    db.approvalRequest.findMany({ where: { requestType: TYPE, resourceId: invoiceId, status: 'PENDING', ...(ignoreRequestId && { id: { not: ignoreRequestId } }) }, select: { requestData: true } }),
  ]);
  if (!invoice) return null;
  const credited = -num(credits._sum.totalAmount);
  const held = waiting.reduce((s, w) => s + num(w.requestData?.amount), 0);
  return { invoice, credited: cents(credited), held: cents(held), left: cents(num(invoice.totalAmount) - credited - held) };
}

router.get('/', handle('fetch credit requests', async (req, res) => {
  const where = { requestType: TYPE };
  if (req.query.status && req.query.status !== 'ALL') {
    const status = String(req.query.status).toUpperCase();
    if (!STATUSES.includes(status)) refuse(400, `status must be one of: ${STATUSES.join(', ')}`);
    where.status = status;
  }
  const rows = await prisma.approvalRequest.findMany({ where, include: INCLUDE, orderBy: { createdAt: 'desc' }, take: 500 });
  const visible = await visibleInvoices(rows.map((r) => r.resourceId));
  let data = rows.filter((r) => visible.has(r.resourceId)).map(toApi);
  const tier = Number(req.query.tier);
  if (tier) data = data.filter((r) => r.tier === tier);
  const q = String(req.query.search || '').trim().toLowerCase();
  if (q) data = data.filter((r) => [r.number, r.invoice.invoiceNumber, r.customer?.name, r.order?.orderNumber, r.returnOrder?.returnNumber, r.claimNumber, r.reason].some((v) => String(v || '').toLowerCase().includes(q)));
  res.json({ data, meta: { total: data.length } });
}));

router.get('/summary', handle('summarise credit requests', async (req, res) => {
  const rows = await prisma.approvalRequest.findMany({ where: { requestType: TYPE }, select: { status: true, resourceId: true, requestData: true, createdAt: true } });
  const visible = await visibleInvoices(rows.map((r) => r.resourceId));
  const since = new Date(Date.now() - 30 * 86_400_000);
  const out = { PENDING: { count: 0, amount: 0 }, APPROVED: { count: 0, amount: 0 }, REJECTED: { count: 0, amount: 0 }, CANCELLED: { count: 0, amount: 0 } };
  let oldest = null; let approved30 = 0;
  const byTier = { 1: 0, 2: 0, 3: 0 };
  for (const r of rows) {
    if (!visible.has(r.resourceId) || !out[r.status]) continue;
    const a = num(r.requestData?.amount);
    out[r.status].count += 1; out[r.status].amount = cents(out[r.status].amount + a);
    if (r.status === 'PENDING') { byTier[tierFor(a).tier] += 1; if (!oldest || r.createdAt < oldest) oldest = r.createdAt; }
    if (r.status === 'APPROVED' && r.requestData?.postedAt && new Date(r.requestData.postedAt) >= since) approved30 = cents(approved30 + a);
  }
  res.json({
    byStatus: out,
    pendingByTier: byTier,
    oldestPendingHours: oldest ? Math.floor((Date.now() - oldest.getTime()) / 3_600_000) : null,
    postedLast30: approved30,
    tiers: CREDIT_TIERS.map((t) => ({ tier: t.tier, label: t.label, who: t.who })),
    reasons: Object.entries(CREDIT_REASONS).map(([code, label]) => ({ code, label })),
  });
}));

/** Invoices that can still be credited, found by invoice number, order number or customer. */
router.get('/invoices', handle('find invoices', async (req, res) => {
  const q = String(req.query.search || '').trim().slice(0, 100);
  const where = { kind: 'INVOICE', status: { notIn: ['DRAFT', 'CANCELLED'] } };
  if (q) where.OR = [
    { invoiceNumber: { contains: q, mode: 'insensitive' } },
    { order: { orderNumber: { contains: q, mode: 'insensitive' } } },
    { order: { buyer: { name: { contains: q, mode: 'insensitive' } } } },
  ];
  const rows = await prisma.invoice.findMany({ where, orderBy: { invoiceDate: 'desc' }, take: 25, select: { id: true, invoiceNumber: true, invoiceDate: true, totalAmount: true, paidAmount: true, status: true, order: { select: { id: true, orderNumber: true, buyer: { select: { id: true, name: true } } } } } });
  const data = [];
  for (const r of rows) {
    const room = await creditRoom(prisma, r.id);
    data.push({ id: r.id, invoiceNumber: r.invoiceNumber, invoiceDate: r.invoiceDate, status: r.status, total: num(r.totalAmount), paid: num(r.paidAmount), orderNumber: r.order?.orderNumber, customer: r.order?.buyer?.name || null, credited: room.credited, held: room.held, left: room.left });
  }
  res.json({ data });
}));

router.get('/:id', handle('fetch credit request', async (req, res) => {
  const r = await prisma.approvalRequest.findFirst({ where: { id: req.params.id, requestType: TYPE }, include: INCLUDE });
  if (!r || !(await visibleInvoices([r.resourceId])).has(r.resourceId)) refuse(404, 'Credit request not found');
  res.json(toApi(r));
}));

router.post('/', handle('create credit request', async (req, res) => {
  const body = req.body || {};
  if (!body.invoiceId) refuse(400, 'Choose the invoice to credit');
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) refuse(400, 'The amount must be more than zero');
  if (cents(amount) !== amount) refuse(400, 'The amount cannot have fractions of a cent');
  const reasonCode = String(body.reasonCode || '').toUpperCase();
  if (!CREDIT_REASONS[reasonCode]) refuse(400, `reasonCode must be one of: ${Object.keys(CREDIT_REASONS).join(', ')}`);
  const reason = String(body.reason || '').trim().slice(0, 1000);
  if (reason.length < 5) refuse(400, 'Say why the customer is being credited');
  const invoice = await prisma.invoice.findUnique({ where: { id: String(body.invoiceId) }, include: { order: { select: { id: true, orderNumber: true, buyer: { select: { id: true, name: true } } } } } });
  if (!invoice) refuse(404, 'Invoice not found');
  if (invoice.kind !== 'INVOICE') refuse(409, 'A credit memo cannot itself be credited');
  if (['DRAFT', 'CANCELLED'].includes(invoice.status)) refuse(409, `This invoice is ${invoice.status}`);
  let ret = null;
  if (body.returnId) {
    ret = await prisma.order.findFirst({ where: { id: String(body.returnId), orderType: 'RETURN' }, select: { id: true, orderNumber: true, returnOfOrderId: true } });
    if (!ret) refuse(404, 'Return not found');
    if (ret.returnOfOrderId !== invoice.orderId) refuse(409, 'That return is not for the order on this invoice');
  }
  const created = await prisma.$transaction(async (tx) => {
    // One request at a time per invoice and per number series, so the room left and the number are both right.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('credit-request-number'))`;
    const room = await creditRoom(tx, invoice.id);
    if (amount > room.left + 0.005) refuse(409, `Only ${room.left.toFixed(2)} of invoice ${invoice.invoiceNumber} is left to credit (${room.credited.toFixed(2)} credited, ${room.held.toFixed(2)} on requests waiting).`);
    const count = await tx.approvalRequest.count({ where: { requestType: TYPE } });
    const number = `CR-${String(count + 1).padStart(6, '0')}`;
    return tx.approvalRequest.create({
      data: {
        tenantId: req.user.organizationId || 'default', requestType: TYPE, resourceType: 'Invoice', resourceId: invoice.id,
        requesterId: req.user.id, status: 'PENDING', justification: reason,
        requestData: {
          number, amount, reasonCode, invoiceNumber: invoice.invoiceNumber, invoiceTotal: num(invoice.totalAmount),
          orderId: invoice.order?.id || null, orderNumber: invoice.order?.orderNumber || null,
          customerId: invoice.order?.buyer?.id || null, customerName: invoice.order?.buyer?.name || null,
          returnId: ret?.id || null, returnNumber: ret?.orderNumber || null,
          claimNumber: body.claimNumber ? String(body.claimNumber).slice(0, 60) : null, tier: tierFor(amount).tier,
        },
      },
      include: INCLUDE,
    });
  });
  await prisma.auditLog.create({ data: { category: 'FINANCIAL', eventType: 'CREDIT_REQUESTED', action: 'CREATE', userId: req.user.id, resourceType: 'Invoice', resourceId: invoice.id, details: { number: created.requestData.number, amount, reasonCode } } });
  res.status(201).json(toApi(created));
}));

async function loadPending(id) {
  const r = await prisma.approvalRequest.findFirst({ where: { id, requestType: TYPE }, include: INCLUDE });
  if (!r || !(await visibleInvoices([r.resourceId])).has(r.resourceId)) refuse(404, 'Credit request not found');
  if (r.status !== 'PENDING') refuse(409, `This credit request is ${r.status} and cannot be decided again`);
  return r;
}

router.post('/:id/approve', handle('approve credit request', async (req, res) => {
  const r = await loadPending(req.params.id);
  const d = r.requestData || {};
  const denial = approvalDenial({ amount: d.amount, requesterId: r.requesterId }, req.user);
  if (denial) refuse(403, denial);
  const comments = String(req.body?.comments || '').trim().slice(0, 1000) || null;
  // Only one decision wins.
  const claimed = await prisma.approvalRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'APPROVED' } });
  if (!claimed.count) refuse(409, 'Someone decided this credit request just now. Reload to see what was decided.');
  let credit;
  try {
    credit = await creditInvoice(r.resourceId, { amount: num(d.amount), reason: `Credit request ${d.number}: ${CREDIT_REASONS[d.reasonCode] || d.reasonCode}. ${r.justification || ''}`.trim() }, req.user.id);
  } catch (error) {
    await prisma.approvalRequest.updateMany({ where: { id: r.id, status: 'APPROVED' }, data: { status: 'PENDING' } });
    if (error instanceof BillingError) refuse(error.status, `The credit could not be posted, so the request is still waiting: ${error.message}`);
    throw error;
  }
  const updated = await prisma.$transaction(async (tx) => {
    await tx.approvalDecision.create({ data: { requestId: r.id, deciderId: req.user.id, decision: 'APPROVE', comments } });
    await tx.auditLog.create({ data: { category: 'FINANCIAL', eventType: 'CREDIT_REQUEST_APPROVED', action: 'UPDATE', userId: req.user.id, resourceType: 'Invoice', resourceId: r.resourceId, details: { number: d.number, amount: num(d.amount), creditMemo: credit.invoiceNumber } } });
    return tx.approvalRequest.update({
      where: { id: r.id },
      data: { requestData: { ...d, creditMemoId: credit.id, creditMemoNumber: credit.invoiceNumber, creditMemoTotal: num(credit.totalAmount), postedAt: new Date().toISOString() } },
      include: INCLUDE,
    });
  });
  res.json(toApi(updated));
}));

router.post('/:id/reject', handle('reject credit request', async (req, res) => {
  const r = await loadPending(req.params.id);
  if (r.requesterId === req.user.id) refuse(403, 'You raised this credit request. Cancel it instead, or ask someone else to decide it.');
  const comments = String(req.body?.comments || '').trim().slice(0, 1000);
  if (comments.length < 5) refuse(400, 'Say why the credit is rejected');
  const claimed = await prisma.approvalRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'REJECTED' } });
  if (!claimed.count) refuse(409, 'Someone decided this credit request just now. Reload to see what was decided.');
  await prisma.approvalDecision.create({ data: { requestId: r.id, deciderId: req.user.id, decision: 'REJECT', comments } });
  await prisma.auditLog.create({ data: { category: 'FINANCIAL', eventType: 'CREDIT_REQUEST_REJECTED', action: 'UPDATE', userId: req.user.id, resourceType: 'Invoice', resourceId: r.resourceId, details: { number: r.requestData?.number, comments } } });
  res.json(toApi(await prisma.approvalRequest.findUnique({ where: { id: r.id }, include: INCLUDE })));
}));

router.post('/:id/cancel', handle('cancel credit request', async (req, res) => {
  const r = await loadPending(req.params.id);
  const comments = String(req.body?.comments || '').trim().slice(0, 1000) || null;
  const claimed = await prisma.approvalRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
  if (!claimed.count) refuse(409, 'Someone decided this credit request just now. Reload to see what was decided.');
  await prisma.auditLog.create({ data: { category: 'FINANCIAL', eventType: 'CREDIT_REQUEST_CANCELLED', action: 'UPDATE', userId: req.user.id, resourceType: 'Invoice', resourceId: r.resourceId, details: { number: r.requestData?.number, comments } } });
  res.json(toApi(await prisma.approvalRequest.findUnique({ where: { id: r.id }, include: INCLUDE })));
}));

export default router;
