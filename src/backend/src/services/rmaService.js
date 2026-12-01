/**
 * Customer returns (RMAs): opening one, and opening one from a customer claim.
 *
 * Other modules call these instead of writing return orders themselves, so every return obeys the same
 * rules (routes/returns.js lists them): only shipped material comes back, never more than shipped minus
 * what is already on another return, and each line is RESTOCK, INSPECT or SCRAP.
 *
 *   createReturn({ orderId, reason, lines }, userId)
 *   createReturnFromClaim({ claimId, claimNumber, orderId | orderNumber, reason, lines }, userId)
 *
 * A return opened from a claim records the claim on the return (audit event RMA_FROM_CLAIM), and the
 * return then shows the claim number. returnsForClaim(claimId) lists the returns of a claim.
 */
import prisma from '../lib/db.js';
import { createNumbered, padded, retryOverlap } from '../lib/numbering.js';
import { positiveQty } from '../lib/workflowRules.js';
import { lineAmount } from '../lib/billingRules.js';

export const DISPOSITIONS = ['RESTOCK', 'INSPECT', 'SCRAP'];
const num = (d) => Number(d || 0);
const SERIALIZABLE = { isolationLevel: 'Serializable' };

export class ReturnRefused extends Error {
  constructor(status, message) { super(message); this.status = status; this.refuse = true; }
}
const refuse = (status, message) => { throw new ReturnRefused(status, message); };

export const RETURN_INCLUDE = {
  lines: { orderBy: { lineNumber: 'asc' } },
  buyer: { select: { id: true, name: true, code: true } },
};

/** Quantity of each original line already on a return that is not cancelled. */
export async function returnedByLine(db, orderId, ignoreReturnId) {
  const rows = await db.orderLine.findMany({
    where: { returnOfLineId: { not: null }, lineStatus: { not: 'CANCELLED' }, order: { returnOfOrderId: orderId, orderType: 'RETURN', status: { not: 'CANCELLED' }, ...(ignoreReturnId && { id: { not: ignoreReturnId } }) } },
    select: { returnOfLineId: true, qtyOrdered: true },
  });
  const map = new Map();
  for (const r of rows) map.set(r.returnOfLineId, (map.get(r.returnOfLineId) || 0) + num(r.qtyOrdered));
  return map;
}

/** Opens a return (status PENDING: authorised, waiting for the material). Returns the return order with its lines. */
export async function createReturn(body = {}, userId) {
  const reason = String(body.reason || '').trim();
  if (!body.orderId) refuse(400, 'orderId is required');
  if (!reason) refuse(400, 'A reason is required for a return');
  if (!Array.isArray(body.lines) || !body.lines.length) refuse(400, 'List at least one line being returned');
  const order = await prisma.order.findUnique({ where: { id: String(body.orderId) }, include: { lines: true } });
  if (!order) refuse(404, 'Order not found');
  if (order.orderType !== 'SO') refuse(409, 'Returns are made against a sales order');

  return createNumbered({
    count: () => prisma.order.count({ where: { orderType: 'RETURN' } }),
    format: padded('RMA', 6),
    create: (orderNumber) => retryOverlap(() => prisma.$transaction(async (tx) => {
      const already = await returnedByLine(tx, order.id);
      const seen = new Set();
      const lines = body.lines.map((raw, i) => {
        const line = order.lines.find((l) => l.id === raw?.orderLineId);
        if (!line) refuse(400, `Line ${i + 1}: that line is not on this order`);
        if (seen.has(line.id)) refuse(400, `Line ${i + 1}: order line ${line.lineNumber} is listed twice`);
        seen.add(line.id);
        const qty = positiveQty(raw.quantity);
        if (qty === null) refuse(400, `Line ${i + 1}: quantity must be more than zero`);
        const disposition = String(raw.disposition || 'RESTOCK').toUpperCase();
        if (!DISPOSITIONS.includes(disposition)) refuse(400, `Line ${i + 1}: disposition must be one of ${DISPOSITIONS.join(', ')}`);
        const open = num(line.qtyShipped) - (already.get(line.id) || 0);
        if (qty > open + 1e-9) {
          refuse(409, `Line ${line.lineNumber}: only ${Math.max(open, 0)} can be returned (shipped ${num(line.qtyShipped)}, already on returns ${already.get(line.id) || 0})`);
        }
        return {
          lineNumber: i + 1, productId: line.productId, gradeId: line.gradeId, description: line.description,
          thicknessIn: line.thicknessIn, widthIn: line.widthIn, lengthIn: line.lengthIn,
          qtyOrdered: qty, unit: line.unit, unitPrice: line.unitPrice, priceUnit: line.priceUnit,
          extendedPrice: lineAmount(line, qty), returnOfLineId: line.id, returnDisposition: disposition,
          notes: [raw.coilId ? `coil:${raw.coilId}` : null, raw.notes ? String(raw.notes) : null].filter(Boolean).join(' · ') || null,
        };
      });
      const total = lines.reduce((s, l) => s + l.extendedPrice, 0);
      const created = await tx.order.create({
        data: {
          orderNumber, orderType: 'RETURN', status: 'PENDING', buyerId: order.buyerId, sellerId: order.sellerId,
          returnOfOrderId: order.id, notes: reason, subtotal: total, totalAmount: total,
          createdById: userId, lines: { create: lines },
        },
        include: RETURN_INCLUDE,
      });
      if (body.claim) {
        await tx.auditLog.create({ data: {
          category: 'WORKFLOW', eventType: 'RMA_FROM_CLAIM', action: 'CREATE', userId: userId || null, resourceType: 'Order', resourceId: created.id,
          details: { claimId: body.claim.claimId || null, claimNumber: body.claim.claimNumber || null, returnNumber: created.orderNumber },
        } });
      }
      await tx.auditLog.create({ data: {
        category: 'WORKFLOW', eventType: 'RMA_AUTHORIZED', action: 'CREATE', userId: userId || null, resourceType: 'Order', resourceId: created.id,
        details: { returnNumber: created.orderNumber, originalOrderId: order.id, total, reason },
      } });
      return created;
    }, SERIALIZABLE)),
  });
}

/**
 * Opens a return for a customer claim. The claim is named by its id and number (either is enough);
 * the order by its id or number. Lines are { orderLineId, quantity, disposition?, notes? }; with no lines,
 * every shipped line of the order that is not yet on a return is returned in full for inspection.
 */
export async function createReturnFromClaim(body = {}, userId) {
  const claimId = body.claimId ? String(body.claimId).slice(0, 100) : null;
  const claimNumber = body.claimNumber ? String(body.claimNumber).slice(0, 60) : null;
  if (!claimId && !claimNumber) refuse(400, 'Name the claim (claimId or claimNumber)');
  const key = String(body.orderId || body.orderNumber || '').trim();
  if (!key) refuse(400, 'Name the sales order the claim is about (orderId or orderNumber)');
  const order = await prisma.order.findFirst({
    where: { orderType: 'SO', OR: [{ id: key }, { orderNumber: { equals: key, mode: 'insensitive' } }] },
    include: { lines: true },
  });
  if (!order) refuse(404, `No sales order found for "${key}"`);
  let lines = Array.isArray(body.lines) ? body.lines : [];
  if (!lines.length) {
    const already = await returnedByLine(prisma, order.id);
    lines = order.lines
      .map((l) => ({ orderLineId: l.id, quantity: num(l.qtyShipped) - (already.get(l.id) || 0), disposition: 'INSPECT' }))
      .filter((l) => l.quantity > 1e-9);
    if (!lines.length) refuse(409, `Nothing shipped on ${order.orderNumber} is left to return`);
  }
  const reason = String(body.reason || '').trim() || `Customer claim ${claimNumber || claimId}`;
  return createReturn({ orderId: order.id, reason: claimNumber && !reason.includes(claimNumber) ? `${reason} (claim ${claimNumber})` : reason, lines, claim: { claimId, claimNumber } }, userId);
}

/** The returns opened for a claim, newest first: [{ id, returnNumber, status }]. */
export async function returnsForClaim({ claimId, claimNumber } = {}) {
  if (!claimId && !claimNumber) return [];
  const marks = await prisma.auditLog.findMany({
    where: { eventType: 'RMA_FROM_CLAIM', resourceType: 'Order', OR: [claimId ? { details: { path: ['claimId'], equals: claimId } } : null, claimNumber ? { details: { path: ['claimNumber'], equals: claimNumber } } : null].filter(Boolean) },
    select: { resourceId: true }, orderBy: { timestamp: 'desc' },
  });
  if (!marks.length) return [];
  const rows = await prisma.order.findMany({ where: { id: { in: marks.map((m) => m.resourceId) }, orderType: 'RETURN' }, select: { id: true, orderNumber: true, status: true, totalAmount: true } });
  return rows.map((r) => ({ id: r.id, returnNumber: r.orderNumber, status: r.status, totalAmount: num(r.totalAmount) }));
}

/** The claim each return was opened for: Map(returnId -> { claimId, claimNumber }). */
export async function claimsOfReturns(returnIds) {
  if (!returnIds.length) return new Map();
  const marks = await prisma.auditLog.findMany({ where: { eventType: 'RMA_FROM_CLAIM', resourceType: 'Order', resourceId: { in: returnIds } }, select: { resourceId: true, details: true } });
  return new Map(marks.map((m) => [m.resourceId, { claimId: m.details?.claimId || null, claimNumber: m.details?.claimNumber || null }]));
}
