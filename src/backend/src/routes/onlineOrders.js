/**
 * Online order inbox (web store orders waiting for a CSR).
 *
 *   GET  /api/orders/online?status=
 *   POST /api/orders/online/:id/accept   { customerId?, division?, locationId? }
 *   POST /api/orders/online/:id/hold     { reason }
 *   POST /api/orders/online/:id/reject   { reason }
 *
 *   POST /api/orders/online/:id/work-orders                 (an accepted order not yet on the Order Board)
 *   POST /api/orders/online/accept-many  { ids: [...] } or { all: true }, plus { customerId?, division?, locationId? }
 *        202 { batchId, accepted, refused, statusUrl }: the web orders are accepted, with their work orders, a few at
 *        a time through the order intake queue (services/orderIntake.js); GET /api/orders/queue/:batchId follows them.
 *
 * Accepting creates the sales order (Order + OrderLines), links it, and makes its work orders, so the
 * order is under New Orders on the Order Board at once, as an order submitted at the order desk is.
 * An order that waits on credit hold gets its work orders when a manager releases it.
 */
import { statusAfterCreditCheck, recordCreditHold } from '../lib/creditControl.js';
import { Router } from 'express';
import prisma from '../lib/db.js';
import { packNotes, createSalesOrder, workOrdersFor } from './intakeOrders.js';
import { orderTax, branchStateFor, sellingBranch } from '../lib/orderTax.js';
import { money } from '../lib/billingRules.js';
import { enqueueOnlineAccepts } from '../services/orderIntake.js';

const router = Router();
const iso = (d) => (d ? d.toISOString() : null);

/**
 * What an accepted web order still needs to reach the Order Board. 'credit-hold' waits for a manager;
 * 'needs-work-orders' is an accepted order whose sales order has no work orders (one accepted before
 * accepting made them); 'on-board' has them. Any other web order is not on its way to the board.
 */
export function boardState(online, { jobs = 0, orderStatus = null } = {}) {
  if (online?.status !== 'ACCEPTED' || !online.internalOrderId) return null;
  if (jobs > 0) return 'on-board';
  if (orderStatus === 'HOLD') return 'credit-hold';
  if (['DRAFT', 'PENDING', 'CONFIRMED'].includes(orderStatus)) return 'needs-work-orders';
  return null;
}

function toApi(o) {
  const out = {
    id: o.id,
    externalOrderId: o.externalOrderId,
    source: o.source,
    status: o.status,
    customerName: o.customerName,
    customerEmail: o.customerEmail,
    customerId: o.customerId,
    receivedAt: iso(o.receivedAt),
    items: Array.isArray(o.items) ? o.items : [],
    subtotal: Number(o.subtotal),
    shippingMethod: o.shippingMethod,
    notes: o.notes || '',
  };
  if (o.holdReason) out.holdReason = o.holdReason;
  if (o.rejectReason) out.rejectReason = o.rejectReason;
  if (o.internalOrderId) out.internalOrderId = o.internalOrderId;
  if (o.decidedAt) out.decidedAt = iso(o.decidedAt);
  return out;
}

const OPEN = ['NEEDS_REVIEW', 'HOLD'];

async function loadOpen(id, res) {
  const order = await prisma.onlineOrder.findUnique({ where: { id } });
  if (!order) { res.status(404).json({ error: 'Online order not found' }); return null; }
  if (!OPEN.includes(order.status)) {
    res.status(409).json({ error: `Online order is already ${order.status}` });
    return null;
  }
  return order;
}

router.get('/', async (req, res) => {
  try {
    const { status } = req.query;
    const [rows, needsReview] = await Promise.all([
      prisma.onlineOrder.findMany({
        where: status ? { status: String(status) } : {},
        orderBy: { receivedAt: 'desc' },
        take: 500,
      }),
      prisma.onlineOrder.count({ where: { status: 'NEEDS_REVIEW' } }),
    ]);
    // Each accepted order says whether it reached the Order Board, so the inbox can offer the step it missed.
    const orderIds = rows.filter((r) => r.status === 'ACCEPTED' && r.internalOrderId).map((r) => r.internalOrderId);
    const [jobCounts, orders] = orderIds.length ? await Promise.all([
      prisma.job.groupBy({ by: ['orderId'], where: { orderId: { in: orderIds }, status: { not: 'CANCELLED' } }, _count: { _all: true } }),
      prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, orderNumber: true, status: true } }),
    ]) : [[], []];
    const jobsOf = new Map(jobCounts.map((g) => [g.orderId, g._count._all]));
    const orderOf = new Map(orders.map((o) => [o.id, o]));
    const data = rows.map((r) => {
      const out = toApi(r);
      const order = r.internalOrderId ? orderOf.get(r.internalOrderId) : null;
      if (order) out.internalOrderNumber = order.orderNumber;
      const board = boardState(r, { jobs: jobsOf.get(r.internalOrderId) || 0, orderStatus: order?.status || null });
      if (board) out.board = board;
      return out;
    });
    res.json({ data, meta: { total: rows.length, needsReview } });
  } catch (error) {
    console.error('Failed to list online orders:', error);
    res.status(500).json({ error: 'Failed to list online orders' });
  }
});

// Many web orders at once (OB-004): 10,000 web orders were 10,000 presses of Accept, one at a time.
router.post('/accept-many', async (req, res) => {
  try {
    const { ids, all, customerId, division, locationId } = req.body || {};
    const out = await enqueueOnlineAccepts({ ids, all: all === true, input: { customerId, division, locationId } }, req.user);
    res.status(out.status).json(out.body);
  } catch (error) {
    console.error('Failed to accept web orders in bulk:', error);
    res.status(500).json({ error: 'The web orders could not be handed in' });
  }
});

router.post('/:id/accept', async (req, res) => {
  try {
    const out = await acceptOnline(req.params.id, req.body || {}, req.user);
    res.status(out.status).json(out.body);
  } catch (error) {
    console.error('Failed to accept online order:', error);
    res.status(500).json({ error: 'Failed to accept online order' });
  }
});

/**
 * Accepts one web order: makes its sales order and, unless told not to, its work orders. Returns
 * { status, body } (and the order made). Shared by the accept button and the bulk accept through the intake
 * queue (services/orderIntake.js), which passes `within` to mark its row in the same transaction and makes the
 * work orders itself.
 */
export async function acceptOnline(id, input = {}, user, { within = null, workOrders = true } = {}) {
  const online = await prisma.onlineOrder.findUnique({ where: { id } });
  if (!online) return { status: 404, body: { error: 'Online order not found' } };
  if (!OPEN.includes(online.status)) return { status: 409, body: { error: `Online order is already ${online.status}` } };
  const { customerId, division = 'METALS', locationId } = input || {};

  // The person who accepts the web order is recorded as entering the sales order.
  const createdById = user.id;

  const buyerId = customerId || online.customerId || null;
  // A sales order needs the account it bills, checks credit for and taxes (J-010). A web order
  // placed without one is matched to a customer by the CSR first.
  if (!buyerId) return { status: 400, body: { error: 'This web order has no customer account. Choose the customer before accepting it.', code: 'CUSTOMER_REQUIRED' } };
  // These reads do not depend on each other, so they are asked together (the accept step had crept past its
  // response-time limit one read at a time). The refusals below keep their order.
  const items = Array.isArray(online.items) ? online.items : [];
  const [buyer, namedBranch, homeBranch, products, branchState] = await Promise.all([
    prisma.organization.findUnique({ where: { id: buyerId }, select: { id: true, isActive: true } }),
    locationId ? prisma.location.findUnique({ where: { id: String(locationId) }, select: { id: true } }) : null,
    locationId ? null : sellingBranch(user, null),
    prisma.product.findMany({ where: { sku: { in: items.map((i) => i.sku).filter(Boolean) } }, select: { id: true, sku: true, gradeId: true } }),
    branchStateFor(user, locationId),
  ]);
  if (!buyer) return { status: 400, body: { error: 'Customer not found' } };
  if (buyer.isActive === false) return { status: 409, body: { error: 'This customer account is inactive. Reactivate it before accepting the order.', code: 'CUSTOMER_INACTIVE' } };
  if (locationId && !namedBranch) return { status: 400, body: { error: 'Location not found' } };

  // The order belongs to a branch: the one named, else the home branch of the person accepting it (whose tax it
  // already paid). Without one its work orders were counted at no branch on the shop floor (owner, 2026-12-02).
  const branchId = locationId ? String(locationId) : homeBranch?.id || null;

  const bySku = new Map(products.map((p) => [p.sku, p]));

  const lines = items.map((item, idx) => {
    const product = bySku.get(item.sku);
    const qty = Number(item.qty) || 1;
    // Store checkouts carry the line's extended price (weight-priced items).
    const ext = item.extended != null ? Number(item.extended) : null;
    const price = ext != null ? ext / qty : Number(item.unitPrice) || 0;
    return {
      lineNumber: idx + 1,
      description: item.description || item.sku || 'Material',
      productId: product?.id || null,
      gradeId: product?.gradeId || null,
      qtyOrdered: qty,
      unit: 'EA',
      // The price is per piece; without this the line said "per CWT" on the invoice (J-005).
      priceUnit: 'EACH',
      unitPrice: price,
      extendedPrice: ext != null ? money(ext) : money(qty * price),
    };
  });
  // The order carries what is owed: the lines, plus tax by rule 27 (the selling
  // branch's state; a tax-exempt customer pays none). Invoices take their tax from here.
  const subtotal = money(lines.reduce((sum, l) => sum + l.extendedPrice, 0));
  const tax = await orderTax({ subtotal, customerId: buyerId, branchState });
  const totalAmount = money(subtotal + tax.taxAmount);

  // Rule 32: an accepted web order waits on hold when it would pass the credit limit.
  const gate = await statusAfterCreditCheck(prisma, { customerId: buyerId, orderTotal: totalAmount, wanted: 'PENDING' });
  let order;
  try {
    order = await createSalesOrder((orderNumber) => prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: {
          orderNumber,
          orderType: 'SO',
          status: gate.status,
          buyerId,
          // The order belongs to the branch it was taxed for (J-005). With no branch named it is the
          // branch of the person accepting it, as before, and the tax is that branch's too.
          ...(branchId && { locationId: branchId }),
          poReference: online.externalOrderId,
          subtotal,
          taxAmount: tax.taxAmount,
          totalAmount,
          notes: packNotes(online.notes, {
            source: 'ONLINE', division, location: locationId || null,
            customerName: online.customerName, shippingMethod: online.shippingMethod,
          }),
          createdById,
          lines: { create: lines },
        },
        select: { id: true, orderNumber: true },
      });
      if (gate.creditHold) await recordCreditHold(tx, { orderId: created.id, orderNumber: created.orderNumber, creditHold: gate.creditHold, user });
      // Only a web order still open is accepted. Two accepts at the same moment (a person and the bulk accept)
      // both passed the check above; the second finds it accepted here and its sales order is not kept (OB-005).
      const moved = await tx.onlineOrder.updateMany({
        where: { id: online.id, status: { in: OPEN } },
        data: { status: 'ACCEPTED', customerId: buyerId, internalOrderId: created.id, decidedAt: new Date() },
      });
      if (moved.count !== 1) throw Object.assign(new Error('already decided'), { alreadyDecided: true });
      const accepted = await tx.onlineOrder.findUnique({ where: { id: online.id } });
      if (within) await within(tx, created);
      return { ...created, accepted };
    }));
  } catch (error) {
    if (!error?.alreadyDecided) throw error;
    const now = await prisma.onlineOrder.findUnique({ where: { id: online.id }, select: { status: true } });
    return { status: 409, body: { error: `Online order is already ${now?.status || 'decided'}` } };
  }

  // The order goes on the Order Board (New Orders) now, as an order submitted at the order desk does.
  // An order on credit hold waits for a manager. The order stays accepted if this step fails; the
  // inbox and the order page then offer it again.
  let made = null;
  if (!gate.creditHold && workOrders) {
    try { made = await workOrdersFor(order.id, user, { creditChecked: true }); } catch (error) {
      console.error('Failed to make work orders for an accepted online order:', error);
      made = { body: { error: 'The work orders could not be created' } };
    }
  }

  return { status: 200, order, creditHold: gate.creditHold, body: { ...toApi(order.accepted), internalOrderNumber: order.orderNumber,
    ...(made?.jobs && { workOrders: made.jobs, board: 'on-board' }),
    ...(made && !made.jobs && { workOrdersError: made.body?.error || 'The work orders could not be created', board: 'needs-work-orders' }),
    ...(gate.creditHold && { board: 'credit-hold' }), totals: { subtotal, taxAmount: tax.taxAmount, totalAmount, taxState: tax.taxState, taxRate: tax.taxRate, exempt: tax.exempt, rateFound: tax.rateFound }, ...(gate.creditHold && { creditHold: gate.creditHold, warning: gate.creditHold.message }) } };
}

// An accepted order that has no work orders yet (accepted before accepting made them, or the step failed).
router.post('/:id/work-orders', async (req, res) => {
  try {
    const online = await prisma.onlineOrder.findUnique({ where: { id: req.params.id } });
    if (!online) return res.status(404).json({ error: 'Online order not found' });
    if (online.status !== 'ACCEPTED' || !online.internalOrderId) {
      return res.status(409).json({ error: 'Only an accepted online order has a sales order to make work orders for' });
    }
    const made = await workOrdersFor(online.internalOrderId, req.user);
    if (!made.jobs) return res.status(made.status).json(made.body);
    res.json({ data: { workOrders: made.jobs, count: made.jobs.length, board: 'on-board' } });
  } catch (error) {
    console.error('Failed to make work orders for an online order:', error);
    res.status(500).json({ error: 'Failed to create work orders' });
  }
});

router.post('/:id/hold', async (req, res) => {
  try {
    const online = await loadOpen(req.params.id, res);
    if (!online) return;
    const updated = await prisma.onlineOrder.update({
      where: { id: online.id },
      data: { status: 'HOLD', holdReason: req.body?.reason || 'On hold' },
    });
    res.json(toApi(updated));
  } catch (error) {
    res.status(500).json({ error: 'Failed to hold online order' });
  }
});

router.post('/:id/reject', async (req, res) => {
  try {
    const online = await loadOpen(req.params.id, res);
    if (!online) return;
    const updated = await prisma.onlineOrder.update({
      where: { id: online.id },
      data: { status: 'REJECTED', rejectReason: req.body?.reason || 'Rejected', decidedAt: new Date() },
    });
    res.json(toApi(updated));
  } catch (error) {
    res.status(500).json({ error: 'Failed to reject online order' });
  }
});

export default router;
