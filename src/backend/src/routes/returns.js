/**
 * Customer returns (RMAs).
 *
 *   GET  /api/returns                 list (orderId, customerId, status)
 *   GET  /api/returns/eligible?orderNumber=   what can still be returned on an order
 *   GET  /api/returns/:id             one return
 *   POST /api/returns                 { orderId, reason, lines: [{ orderLineId, quantity, disposition?, coilId?, notes? }] }
 *   POST /api/returns/:id/receive     material is back on the dock: restock or scrap it, and credit the customer
 *   POST /api/returns/:id/cancel      before anything has been received
 *   POST /api/returns/:id/inspect     lines held for inspection pass (released to stock) or fail (scrapped)
 *   GET  /api/returns/summary         how many returns are at each stage, and their value
 *   POST /api/returns/from-claim      { claimId?, claimNumber?, orderId | orderNumber, reason?, lines? } (services/rmaService.js)
 *
 * Stages shown on the RMA screen: AUTHORIZED (open, waiting for the material), INSPECTION (received, some
 * material held for inspection), CREDIT_PENDING (received, the credit could not be issued), CREDITED,
 * CLOSED (received, nothing invoiced to credit) and CANCELLED.
 *
 * Rules:
 *  - Only material that has shipped can come back, and never more than shipped
 *    minus what is already on another return.
 *  - Each line is RESTOCK (goes back into the stock item it shipped from) or
 *    SCRAP (written off; stock does not change).
 *  - Receiving a return issues a credit memo for what was invoiced on the
 *    returned quantity. Material that was never invoiced gets no credit.
 *  - A return that has been received cannot be cancelled.
 */
import { Router } from 'express';
import prisma from '../lib/db.js';
import { retryOverlap } from '../lib/numbering.js';
import { creditInvoice, BillingError } from '../services/billing.js';
import { placeHold, releaseHold } from '../lib/holds.js';
import { adjustStock } from '../lib/stockChanges.js';
import { createReturn, createReturnFromClaim, claimsOfReturns, returnedByLine, DISPOSITIONS, RETURN_INCLUDE } from '../services/rmaService.js';
import { unitKey } from '../lib/reservationRules.js';
import { CREDIT_NOT_ISSUED, CREDIT_ISSUED_LATER } from '../lib/orderCloseout.js';
import { recordMovement } from '../services/ledger.js';

const router = Router();
// RESTOCK: back on the shelf. INSPECT: back on the books but held until inspected (Phase 6). SCRAP: not restocked.
// (DISPOSITIONS and the rules for opening a return are in services/rmaService.js.)
const num = (d) => Number(d || 0);
const SERIALIZABLE = { isolationLevel: 'Serializable' };

class Refuse extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const refuse = (status, message) => { throw new Refuse(status, message); };
const handle = (label, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error instanceof Refuse || error instanceof BillingError || error?.refuse) {
      return res.status(error.status).json({ error: error.message, ...(error.busy && { code: 'BUSY' }) });
    }
    if (error?.code === 'P2003' || error?.name === 'PrismaClientValidationError') return res.status(400).json({ error: 'The return has a field that is not valid' });
    console.error(`Returns: ${label} failed:`, error);
    res.status(500).json({ error: `Failed to ${label}` });
  }
};

const INCLUDE = RETURN_INCLUDE;
/** The hold reason a received INSPECT line puts on its stock item; the inspection step finds the hold by it. */
const inspectReason = (returnNumber, lineNumber) => `Customer return ${returnNumber}, line ${lineNumber}: waiting for inspection.`;

/** Where a return stands, from its status, its holds and its credits. */
export function returnStage({ status, heldLines = 0, credits = 0, creditNotIssued = false }) {
  if (status === 'CANCELLED') return 'CANCELLED';
  if (status === 'PENDING') return 'AUTHORIZED';
  if (heldLines > 0) return 'INSPECTION';
  if (creditNotIssued) return 'CREDIT_PENDING';
  if (credits > 0) return 'CREDITED';
  return 'CLOSED';
}

async function toApi(ret, extra = {}) {
  if (!ret) return ret;
  const [original, credits, holds, claims, waiting] = await Promise.all([
    ret.returnOfOrderId ? prisma.order.findUnique({ where: { id: ret.returnOfOrderId }, select: { id: true, orderNumber: true } }) : null,
    prisma.invoice.findMany({ where: { kind: 'CREDIT', notes: { startsWith: `Return ${ret.orderNumber}:` } }, select: { id: true, invoiceNumber: true, totalAmount: true, creditOfInvoiceId: true, status: true, createdAt: true } }),
    prisma.qCHold.findMany({ where: { holdReason: { startsWith: `Customer return ${ret.orderNumber}, line ` } }, select: { id: true, status: true, holdReason: true, disposition: true, resolvedDate: true, resolutionNotes: true, coil: { select: { id: true, coilNumber: true } } } }),
    claimsOfReturns([ret.id]),
    extra.creditNotIssued === undefined ? creditWaiting([ret.id]) : null,
  ]);
  const creditNotIssued = extra.creditNotIssued ?? waiting.has(ret.id);
  const holdOf = (lineNumber) => holds.find((h) => h.holdReason.startsWith(inspectReason(ret.orderNumber, lineNumber)));
  const lines = ret.lines.map((l) => {
    const h = holdOf(l.lineNumber);
    return {
      id: l.id, lineNumber: l.lineNumber, orderLineId: l.returnOfLineId, description: l.description,
      quantity: num(l.qtyOrdered), qtyReceived: num(l.qtyReceived), unit: l.unit,
      disposition: l.returnDisposition, value: num(l.extendedPrice), status: l.lineStatus, notes: l.notes,
      inspection: h ? { holdId: h.id, status: h.status === 'ACTIVE' ? 'WAITING' : h.disposition === 'SCRAP' ? 'FAILED' : 'PASSED', coil: h.coil, decidedAt: h.resolvedDate, notes: h.resolutionNotes } : null,
    };
  });
  const heldLines = lines.filter((l) => l.inspection?.status === 'WAITING').length;
  const liveCredits = credits.filter((c) => c.status !== 'CANCELLED');
  return {
    id: ret.id, returnNumber: ret.orderNumber, status: ret.status, reason: ret.notes,
    stage: returnStage({ status: ret.status, heldLines, credits: liveCredits.length, creditNotIssued }),
    customer: ret.buyer, customerId: ret.buyerId, originalOrder: original,
    claim: claims.get(ret.id) || null,
    createdAt: ret.createdAt, updatedAt: ret.updatedAt, totalAmount: num(ret.totalAmount),
    creditNotIssued,
    lines,
    credits: credits.map((c) => ({ ...c, totalAmount: num(c.totalAmount) })),
    creditedAmount: Math.round(liveCredits.reduce((s2, c) => s2 - num(c.totalAmount), 0) * 100) / 100,
  };
}

/** Which of these returns came back without their credit and are still waiting for a manager (N-016). */
async function creditWaiting(ids) {
  const marks = ids.length ? await prisma.auditLog.findMany({ where: { resourceType: 'Order', resourceId: { in: ids }, eventType: { in: ['CREDIT_NOT_ISSUED', 'CREDIT_NOT_ISSUED_SETTLED'] } }, select: { resourceId: true, eventType: true } }) : [];
  const settled = new Set(marks.filter((m) => m.eventType === 'CREDIT_NOT_ISSUED_SETTLED').map((m) => m.resourceId));
  return new Set(marks.filter((m) => m.eventType === 'CREDIT_NOT_ISSUED' && !settled.has(m.resourceId)).map((m) => m.resourceId));
}

router.get('/', handle('fetch returns', async (req, res) => {
  const take = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
  const skip = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  const where = { orderType: 'RETURN' };
  if (req.query.orderId) where.returnOfOrderId = String(req.query.orderId);
  if (req.query.customerId) where.buyerId = String(req.query.customerId);
  if (req.query.status) {
    const status = String(req.query.status).toUpperCase();
    if (!['PENDING', 'COMPLETE', 'CANCELLED'].includes(status)) refuse(400, 'status must be one of: PENDING, COMPLETE, CANCELLED');
    where.status = status;
  }
  const q = String(req.query.search || '').trim().slice(0, 100);
  if (q) {
    where.OR = [
      { orderNumber: { contains: q, mode: 'insensitive' } },
      { notes: { contains: q, mode: 'insensitive' } },
      { buyer: { name: { contains: q, mode: 'insensitive' } } },
      { returnOf: { orderNumber: { contains: q, mode: 'insensitive' } } },
    ];
  }
  const [rows, total] = await Promise.all([
    prisma.order.findMany({ where, take, skip, orderBy: { createdAt: 'desc' }, include: INCLUDE }),
    prisma.order.count({ where }),
  ]);
  // Which of these came back without their credit and are still waiting for a manager (N-016).
  const waiting = await creditWaiting(rows.map((r) => r.id));
  const data = await Promise.all(rows.map((r) => toApi(r, { creditNotIssued: waiting.has(r.id) })));
  res.json({ data, meta: { total, limit: take, offset: skip } });
}));

/** How many returns are at each stage, and what they are worth. */
router.get('/summary', handle('summarise returns', async (req, res) => {
  const since = new Date(Date.now() - 90 * 86_400_000);
  const rows = await prisma.order.findMany({ where: { orderType: 'RETURN', OR: [{ status: 'PENDING' }, { createdAt: { gte: since } }] }, include: INCLUDE });
  const waiting = await creditWaiting(rows.map((r) => r.id));
  const all = await Promise.all(rows.map((r) => toApi(r, { creditNotIssued: waiting.has(r.id) })));
  const stages = { AUTHORIZED: 0, INSPECTION: 0, CREDIT_PENDING: 0, CREDITED: 0, CLOSED: 0, CANCELLED: 0 };
  let openValue = 0; let credited90 = 0;
  for (const r of all) {
    stages[r.stage] = (stages[r.stage] || 0) + 1;
    if (['AUTHORIZED', 'INSPECTION', 'CREDIT_PENDING'].includes(r.stage)) openValue += r.totalAmount;
    if (new Date(r.createdAt) >= since) credited90 += r.creditedAmount;
  }
  res.json({ stages, open: stages.AUTHORIZED + stages.INSPECTION + stages.CREDIT_PENDING, openValue: Math.round(openValue * 100) / 100, creditedLast90: Math.round(credited90 * 100) / 100 });
}));

/** Opens a return for a customer claim (the Claims screen calls this). */
router.post('/from-claim', handle('create return from claim', async (req, res) => {
  const ret = await createReturnFromClaim(req.body || {}, req.user.id);
  res.status(201).json(await toApi(ret));
}));

/** What can still come back on an order: looked up by order number for the "new return" form. */
router.get('/eligible', handle('look up order', async (req, res) => {
  const key = String(req.query.orderNumber || req.query.orderId || '').trim();
  if (!key) refuse(400, 'orderNumber is required');
  const order = await prisma.order.findFirst({
    where: { orderType: 'SO', OR: [{ id: key }, { orderNumber: { equals: key, mode: 'insensitive' } }] },
    include: { lines: { orderBy: { lineNumber: 'asc' } }, buyer: { select: { id: true, name: true } } },
  });
  if (!order) refuse(404, `No sales order found for "${key}"`);
  const already = await returnedByLine(prisma, order.id);
  res.json({
    orderId: order.id, orderNumber: order.orderNumber, customer: order.buyer,
    lines: order.lines.map((l) => ({
      orderLineId: l.id, lineNumber: l.lineNumber, description: l.description, unit: l.unit,
      shipped: num(l.qtyShipped), alreadyReturned: already.get(l.id) || 0,
      returnable: Math.max(num(l.qtyShipped) - (already.get(l.id) || 0), 0),
    })),
  });
}));

router.get('/:id', handle('fetch return', async (req, res) => {
  const ret = await prisma.order.findFirst({ where: { id: req.params.id, orderType: 'RETURN' }, include: INCLUDE });
  if (!ret) refuse(404, 'Return not found');
  res.json(await toApi(ret));
}));

router.post('/', handle('create return', async (req, res) => {
  const ret = await createReturn(req.body || {}, req.user.id);
  res.status(201).json(await toApi(ret));
}));

/** The stock item a returned line goes back into: the one named, else the only one that line's shipments drew from. */
async function restockTarget(tx, ret, line) {
  const named = (line.notes || '').match(/coil:([0-9a-f-]{36})/i)?.[1];
  const shipped = await tx.materialMovement.findMany({
    where: { movementType: 'SHIP', orderId: ret.returnOfOrderId, shipment: { items: { some: { orderLineId: line.returnOfLineId } } } },
    select: { coilId: true },
  });
  const coils = [...new Set(shipped.map((m) => m.coilId))];
  if (named) {
    if (!(await tx.inventory.findUnique({ where: { coilId: named }, select: { id: true } }))) refuse(400, `Line ${line.lineNumber}: the stock item named for restocking was not found`);
    return named;
  }
  if (coils.length === 1) return coils[0];
  refuse(409, coils.length
    ? `Line ${line.lineNumber}: this material shipped from more than one stock item. Say which one it goes back into (coilId), or scrap it.`
    : `Line ${line.lineNumber}: this material shipped without a stock item. Say which stock item it goes back into (coilId), or scrap it.`);
}

/** Credits what was invoiced for the returned quantity, newest invoice first. */
async function creditReturn(ret, userId) {
  const credits = [];
  const byInvoice = new Map();
  for (const line of ret.lines) {
    let left = num(line.qtyReceived);
    const invoiceLines = await prisma.invoiceLine.findMany({
      where: { orderLineId: line.returnOfLineId, invoice: { kind: 'INVOICE', status: { notIn: ['CANCELLED', 'DRAFT'] } } },
      include: { invoice: { select: { id: true, createdAt: true } } },
    });
    invoiceLines.sort((a, b) => b.invoice.createdAt - a.invoice.createdAt);
    for (const il of invoiceLines) {
      if (left <= 1e-9) break;
      const credited = await prisma.invoiceLine.aggregate({
        _sum: { quantity: true },
        where: { orderLineId: il.orderLineId, invoice: { kind: 'CREDIT', creditOfInvoiceId: il.invoiceId, status: { not: 'CANCELLED' } } },
      });
      const open = num(il.quantity) + num(credited._sum.quantity); // credit quantities are negative
      const qty = Math.min(left, open);
      if (qty <= 1e-9) continue;
      if (!byInvoice.has(il.invoiceId)) byInvoice.set(il.invoiceId, []);
      byInvoice.get(il.invoiceId).push({ invoiceLineId: il.id, quantity: qty });
      left -= qty;
    }
  }
  for (const [invoiceId, lines] of byInvoice) {
    credits.push(await creditInvoice(invoiceId, { reason: `Return ${ret.orderNumber}: ${ret.notes || 'returned material'}`, lines }, userId));
  }
  return credits;
}

router.post('/:id/receive', handle('receive return', async (req, res) => {
  const body = req.body || {};
  const overrides = new Map((Array.isArray(body.lines) ? body.lines : []).map((l) => [l?.lineId || l?.id, l]));
  const ret = await retryOverlap(() => prisma.$transaction(async (tx) => {
    const found = await tx.order.findFirst({ where: { id: req.params.id, orderType: 'RETURN' }, include: INCLUDE });
    if (!found) refuse(404, 'Return not found');
    if (found.status !== 'PENDING') refuse(409, `This return is ${found.status} and cannot be received`);
    // Only one receipt can win.
    const claimed = await tx.order.updateMany({ where: { id: found.id, status: 'PENDING' }, data: { status: 'COMPLETE' } });
    if (!claimed.count) refuse(409, 'This return was just changed by someone else. Reload and try again.');
    for (const line of found.lines) {
      const o = overrides.get(line.id) || {};
      let disposition = line.returnDisposition;
      if (o.disposition) {
        disposition = String(o.disposition).toUpperCase();
        if (!DISPOSITIONS.includes(disposition)) refuse(400, `Line ${line.lineNumber}: disposition must be one of ${DISPOSITIONS.join(', ')}`);
      }
      let qty = num(line.qtyOrdered);
      if (o.qtyReceived != null) {
        qty = Number(o.qtyReceived);
        if (!Number.isFinite(qty) || qty < 0) refuse(400, `Line ${line.lineNumber}: qtyReceived must be zero or more`);
        if (qty > num(line.qtyOrdered) + 1e-9) refuse(409, `Line ${line.lineNumber}: only ${num(line.qtyOrdered)} was authorised to come back`);
      }
      // The stock item it goes back into can be named by its number, as people read it off the tag.
      if (!o.coilId && o.coilNumber && String(o.coilNumber).trim()) {
        const named = await tx.coil.findFirst({ where: { coilNumber: { equals: String(o.coilNumber).trim(), mode: 'insensitive' } }, select: { id: true } });
        if (!named) refuse(404, `Line ${line.lineNumber}: there is no stock item ${String(o.coilNumber).trim()}`);
        o.coilId = named.id;
      }
      const withCoil = o.coilId ? { ...line, notes: `coil:${o.coilId}` } : line;
      if (qty > 1e-9) {
        if (disposition === 'RESTOCK' || disposition === 'INSPECT') {
          const coilId = await restockTarget(tx, found, withCoil);
          const stock = await tx.inventory.findUnique({ where: { coilId }, select: { unit: true, status: true, coil: { select: { coilNumber: true, unitCost: true } } } });
          // The quantity goes back in the unit the stock is counted in (Phase 6): 3 pieces are not 3 pounds.
          if (unitKey(stock.unit) !== unitKey(line.unit)) {
            refuse(409, `Line ${line.lineNumber}: the return is counted in ${line.unit} and stock item ${stock.coil.coilNumber} in ${stock.unit}. Receive it into a stock item counted in ${line.unit}, or scrap it.`);
          }
          if (stock.status === 'IN_TRANSIT') refuse(409, `Line ${line.lineNumber}: stock item ${stock.coil.coilNumber} is on its way to another location. Name another stock item, or receive the return after the transfer arrives.`);
          const inv = await tx.inventory.update({
            where: { coilId },
            data: { qtyOnHand: { increment: qty }, qtyAvailable: { increment: qty }, lastMovement: new Date() },
          });
          await recordMovement(tx, await tx.materialMovement.create({
            // It comes back at the cost it carries (Phase 8, N-017), so the cost of the sale falls by what returned.
            data: { coilId, movementType: 'RECEIVE', toLocationId: inv.locationId, qtyMoved: qty, unit: inv.unit, orderId: found.id, reasonCode: 'CUSTOMER_RETURN', notes: found.orderNumber, createdById: req.user.id, unitCost: stock.coil.unitCost ?? null },
          }), { userId: req.user.id });
          await tx.coil.updateMany({ where: { id: coilId, status: { in: ['SHIPPED', 'CONSUMED'] } }, data: { status: 'AVAILABLE' } });
          // INSPECT: back on the books, but held until someone has looked at it (Phase 6).
          if (disposition === 'INSPECT') {
            const now = await tx.coil.findUnique({ where: { id: coilId }, select: { status: true } });
            const why = `${inspectReason(found.orderNumber, line.lineNumber)} ${o.notes ? String(o.notes).slice(0, 300) : ''}`.trim();
            if (now.status !== 'HOLD') await placeHold(tx, { coilId, holdType: 'PENDING_TEST', reason: why, userId: req.user.id });
            else await tx.qCHold.create({ data: { coilId, holdType: 'PENDING_TEST', holdReason: why, holdById: req.user.id } });
          }
        } else {
          const named = (withCoil.notes || '').match(/coil:([0-9a-f-]{36})/i)?.[1];
          const shipped = named ? null : await tx.materialMovement.findFirst({
            where: { movementType: 'SHIP', orderId: found.returnOfOrderId, shipment: { items: { some: { orderLineId: line.returnOfLineId } } } }, select: { coilId: true },
          });
          const coilId = named || shipped?.coilId;
          // The scrap record needs a stock item to hang on; with none, the return line itself is the record.
          // It came back and it was scrapped: both are written, so the item's history still adds up to
          // its balance (Phase 6). Writing only the scrap took weight off an item that never got it back.
          if (coilId) {
            const at = await tx.inventory.findUnique({ where: { coilId }, select: { locationId: true, unit: true, coil: { select: { unitCost: true } } } });
            const unitCost = at?.coil?.unitCost ?? null;
            const unit = at?.unit || line.unit;
            await recordMovement(tx, await tx.materialMovement.create({
              data: { coilId, movementType: 'RECEIVE', toLocationId: at?.locationId || null, qtyMoved: qty, unit, orderId: found.id, reasonCode: 'CUSTOMER_RETURN', notes: `${found.orderNumber}: returned for scrap`, createdById: req.user.id, unitCost },
            }), { userId: req.user.id });
            await recordMovement(tx, await tx.materialMovement.create({
              data: { coilId, movementType: 'SCRAP', fromLocationId: at?.locationId || null, qtyMoved: qty, unit, orderId: found.id, reasonCode: 'CUSTOMER_RETURN', notes: found.orderNumber, createdById: req.user.id, unitCost },
            }), { userId: req.user.id });
          }
        }
      }
      await tx.orderLine.update({
        where: { id: line.id },
        data: { qtyReceived: qty, qtyOrdered: qty > 1e-9 ? qty : line.qtyOrdered, returnDisposition: disposition, lineStatus: qty > 1e-9 ? 'COMPLETE' : 'CANCELLED' },
      });
    }
    return tx.order.findUnique({ where: { id: found.id }, include: INCLUDE });
  }, SERIALIZABLE), 12);

  let creditError = null;
  try {
    await creditReturn(ret, req.user?.id);
  } catch (error) {
    // The material is back and stays back. The missing credit is put on record, said in the answer,
    // shown on the order's closeout and listed in the integration report until it is settled (N-016).
    const reason = String(error?.message || error).slice(0, 300);
    console.error(JSON.stringify({ level: 'error', msg: 'credit_not_issued', returnNumber: ret.orderNumber, reason }));
    creditError = `The material was received, but the credit memo could not be issued: ${error instanceof BillingError ? reason : 'the credit failed'}. A manager can issue it from the return.`;
    await prisma.auditLog.create({ data: { category: 'FINANCIAL', eventType: CREDIT_NOT_ISSUED, severity: 'ERROR', action: 'CREATE', userId: req.user?.id || null, resourceType: 'Order', resourceId: ret.id, details: { returnNumber: ret.orderNumber, originalOrderId: ret.returnOfOrderId, reason } } }).catch(() => {});
  }
  res.json({ ...(await toApi(ret)), ...(creditError && { warning: creditError }) });
}));

/**
 * The credit of a return that was received without one (N-016). A manager either issues it now,
 * or records that it was settled another way (a credit already given by hand) with the reason.
 * It can be issued only once: a return that already has a credit memo is refused.
 */
router.post('/:id/credit', handle('credit return', async (req, res) => {
  const ret = await prisma.order.findFirst({ where: { id: req.params.id, orderType: 'RETURN' }, include: INCLUDE });
  if (!ret) refuse(404, 'Return not found');
  if (ret.status !== 'COMPLETE') refuse(409, `This return is ${ret.status}. A return is credited once it has been received.`);
  const body = req.body || {};
  const [flagged, settled, credited] = await Promise.all([
    prisma.auditLog.count({ where: { eventType: CREDIT_NOT_ISSUED, resourceType: 'Order', resourceId: ret.id } }),
    prisma.auditLog.count({ where: { eventType: CREDIT_ISSUED_LATER, resourceType: 'Order', resourceId: ret.id } }),
    prisma.invoice.count({ where: { kind: 'CREDIT', status: { not: 'CANCELLED' }, notes: { startsWith: `Return ${ret.orderNumber}:` } } }),
  ]);
  if (credited) refuse(409, 'This return already has a credit memo.');
  if (!flagged) refuse(409, 'This return was not received without its credit.');
  if (settled) refuse(409, 'The credit of this return was already settled.');
  let credits = [];
  let note;
  if (body.settledAnotherWay) {
    note = String(body.reason || '').trim();
    if (note.length < 5) refuse(400, 'Say how the credit was settled (for example the number of the credit memo given by hand).');
  } else {
    credits = await creditReturn(ret, req.user?.id);
    if (!credits.length) refuse(409, 'Nothing on the invoices of this order is left to credit for this return. If the credit was given another way, record that with the reason.');
    note = `Credit ${credits.map((c) => c.invoiceNumber).join(', ')} issued`;
  }
  // One settlement per return: the return's row is locked while it is checked and written, so two
  // managers pressing at the same moment leave one record.
  const first = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${ret.id} FOR UPDATE`;
    if (await tx.auditLog.count({ where: { eventType: CREDIT_ISSUED_LATER, resourceType: 'Order', resourceId: ret.id } })) return false;
  await tx.auditLog.create({ data: { category: 'FINANCIAL', eventType: CREDIT_ISSUED_LATER, severity: 'INFO', action: 'UPDATE', userId: req.user?.id || null, resourceType: 'Order', resourceId: ret.id, details: { returnNumber: ret.orderNumber, originalOrderId: ret.returnOfOrderId, note, credits: credits.map((c) => c.invoiceNumber) } } });
    return true;
  });
  if (!first) refuse(409, 'The credit of this return was already settled.');
  res.status(201).json({ ...(await toApi(ret)), settled: note });
}));

/**
 * The inspection of material that came back for inspection. Each line held for inspection passes or fails:
 *   PASS: the hold comes off and the material is free stock again.
 *   FAIL: the hold comes off and the returned quantity is scrapped (written off the stock item).
 * { lines: [{ lineId, result: 'PASS' | 'FAIL', notes? }] }. Notes are required for a failed line.
 */
router.post('/:id/inspect', handle('record the inspection', async (req, res) => {
  const body = req.body || {};
  const asked = Array.isArray(body.lines) ? body.lines : [];
  if (!asked.length) refuse(400, 'List the lines inspected');
  const done = await retryOverlap(() => prisma.$transaction(async (tx) => {
    const ret = await tx.order.findFirst({ where: { id: req.params.id, orderType: 'RETURN' }, include: INCLUDE });
    if (!ret) refuse(404, 'Return not found');
    if (ret.status !== 'COMPLETE') refuse(409, `This return is ${ret.status}. Material is inspected after it has been received.`);
    const results = [];
    const seen = new Set();
    for (const [i, raw] of asked.entries()) {
      const line = ret.lines.find((l) => l.id === raw?.lineId);
      if (!line) refuse(400, `Line ${i + 1}: that line is not on this return`);
      if (seen.has(line.id)) refuse(400, `Line ${line.lineNumber} is listed twice`);
      seen.add(line.id);
      const result = String(raw.result || '').toUpperCase();
      if (!['PASS', 'FAIL'].includes(result)) refuse(400, `Line ${line.lineNumber}: result must be PASS or FAIL`);
      const notes = String(raw.notes || '').trim().slice(0, 500);
      if (result === 'FAIL' && notes.length < 5) refuse(400, `Line ${line.lineNumber}: say why it failed inspection`);
      const hold = await tx.qCHold.findFirst({ where: { status: 'ACTIVE', holdReason: { startsWith: inspectReason(ret.orderNumber, line.lineNumber) } }, include: { coil: { select: { id: true, coilNumber: true } } } });
      if (!hold) refuse(409, `Line ${line.lineNumber} is not waiting for inspection`);
      const others = await tx.qCHold.count({ where: { coilId: hold.coilId, status: 'ACTIVE', id: { not: hold.id } } });
      const qty = num(line.qtyReceived);
      const note = `${ret.orderNumber} line ${line.lineNumber} inspection ${result === 'PASS' ? 'passed' : 'failed'}${notes ? `: ${notes}` : ''}`;
      if (others) {
        if (result === 'FAIL') refuse(409, `Stock item ${hold.coil.coilNumber} has other holds on it as well. Release those on the stock item first, then record this inspection.`);
        // The item stays held for its other reasons; this return's hold is settled.
        await tx.qCHold.update({ where: { id: hold.id }, data: { status: 'RELEASED', disposition: 'USE_AS_IS', resolvedDate: new Date(), resolvedById: req.user.id, resolutionNotes: note } });
      } else {
        await releaseHold(tx, { coilId: hold.coilId, notes: note, userId: req.user.id });
      }
      if (result === 'FAIL') {
        if (qty > 1e-9) await adjustStock(tx, { coilId: hold.coilId, change: -qty, reason: 'SCRAP', notes: note, userId: req.user.id });
        await tx.qCHold.update({ where: { id: hold.id }, data: { disposition: 'SCRAP' } });
        await tx.orderLine.update({ where: { id: line.id }, data: { returnDisposition: 'SCRAP', notes: [line.notes, `Failed inspection: ${notes}`].filter(Boolean).join(' · ').slice(0, 1000) } });
      }
      results.push({ lineNumber: line.lineNumber, result, coilNumber: hold.coil.coilNumber, quantity: qty });
    }
    await tx.auditLog.create({ data: { category: 'WORKFLOW', eventType: 'RMA_INSPECTED', action: 'UPDATE', userId: req.user.id, resourceType: 'Order', resourceId: ret.id, details: { returnNumber: ret.orderNumber, results } } });
    return tx.order.findUnique({ where: { id: ret.id }, include: INCLUDE });
  }, SERIALIZABLE), 12);
  res.json(await toApi(done));
}));

router.post('/:id/cancel', handle('cancel return', async (req, res) => {
  const changed = await prisma.order.updateMany({ where: { id: req.params.id, orderType: 'RETURN', status: 'PENDING' }, data: { status: 'CANCELLED' } });
  if (!changed.count) {
    const ret = await prisma.order.findFirst({ where: { id: req.params.id, orderType: 'RETURN' }, select: { status: true } });
    if (!ret) refuse(404, 'Return not found');
    refuse(409, `This return is ${ret.status} and cannot be cancelled`);
  }
  const ret = await prisma.order.findUnique({ where: { id: req.params.id }, include: INCLUDE });
  res.json(await toApi(ret));
}));

export default router;
