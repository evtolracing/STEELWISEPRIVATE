/**
 * Invoices, payments and credit memos.
 *
 * Rules (see lib/billingRules.js for the arithmetic):
 *  - A shipment is invoiced when it leaves the dock. `invoiceOrder` bills
 *    anything shipped that is not on an invoice yet (catch-up).
 *  - A line can never be invoiced for more than has shipped.
 *  - A payment cannot be more than what is owed.
 *  - A credit memo cannot credit more than the invoice billed. It pays down
 *    what is still owed on the invoice; whatever is left over is money owed
 *    back to the customer until a refund is recorded on the credit memo.
 *  - An invoice with payments or credits cannot be cancelled.
 *  - Nothing here sends anything to a customer.
 */
import { Prisma } from '@prisma/client';
import prisma from '../lib/db.js';
import { discountWording } from '../lib/demandDiscounts.js';
import { currentScope } from '../lib/branchScope.js';
import { retryOverlap } from '../lib/numbering.js';
import { recordBusinessEvent, kick } from './webhookService.js';
import * as ledger from './ledger.js';
import {
  money, lineAmount, chargesFor, dueDateFor, invoiceStatusFor, balanceOf, paymentError, PAYMENT_METHODS,
} from '../lib/billingRules.js';

export class BillingError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const refuse = (status, message) => { throw new BillingError(status, message); };
const num = (d) => Number(d || 0);
const SERIALIZABLE = { isolationLevel: 'Serializable' };

const INCLUDE = {
  lines: { orderBy: { lineNumber: 'asc' } },
  payments: { orderBy: { paymentDate: 'asc' } },
  order: { select: { id: true, orderNumber: true, buyerId: true, poReference: true, paymentTerms: true, buyer: { select: { id: true, name: true, code: true } } } },
};

/** Shape sent to the screens: numbers as numbers, plus balance and overdue. */
export function toApi(inv) {
  if (!inv) return inv;
  const balance = balanceOf(inv);
  const overdue = inv.kind !== 'CREDIT' && ['SENT', 'PARTIAL'].includes(inv.status) && inv.dueDate && new Date(inv.dueDate) < new Date() && balance > 0;
  return {
    ...inv,
    subtotal: num(inv.subtotal), taxAmount: num(inv.taxAmount), freightAmount: num(inv.freightAmount),
    totalAmount: num(inv.totalAmount), paidAmount: num(inv.paidAmount),
    balance,
    isOverdue: Boolean(overdue),
    displayStatus: overdue ? 'OVERDUE' : inv.status,
    lines: inv.lines?.map((l) => ({ ...l, quantity: num(l.quantity), unitPrice: l.unitPrice == null ? null : num(l.unitPrice), extendedPrice: num(l.extendedPrice) })),
    payments: inv.payments?.map((p) => ({ ...p, amount: num(p.amount) })),
  };
}

export const MONEY_EVENTS = ['INVOICE_ISSUED', 'PAYMENT_RECORDED', 'CREDIT_ISSUED', 'REFUND_RECORDED', 'INVOICE_CANCELLED'];

/** Who did what to an invoice, written in the same transaction as the money. */
export function recordMoney(tx, { invoice, eventType, userId, details }) {
  return tx.auditLog.create({
    data: {
      category: 'FINANCIAL', eventType, severity: 'INFO', action: eventType === 'INVOICE_CANCELLED' ? 'UPDATE' : 'CREATE',
      userId: userId || null, resourceType: 'Invoice', resourceId: invoice.id,
      details: { invoiceNumber: invoice.invoiceNumber, ...details },
    },
  });
}

/** One invoice with its lines, payments and the record of who issued, paid, credited, refunded or cancelled it. */
export async function getInvoice(id) {
  const invoice = await prisma.invoice.findUnique({ where: { id }, include: INCLUDE });
  if (!invoice) return invoice;
  const rows = await prisma.auditLog.findMany({
    where: { resourceType: 'Invoice', resourceId: id, eventType: { in: MONEY_EVENTS } },
    orderBy: { timestamp: 'asc' }, take: 200,
    include: { user: { select: { firstName: true, lastName: true, email: true } } },
  });
  const history = rows.map((r) => ({
    timestamp: r.timestamp, event: r.eventType,
    amount: r.details?.amount ?? null, method: r.details?.method || null, reference: r.details?.reference || null, note: r.details?.note || null,
    by: r.user ? [r.user.firstName, r.user.lastName].filter(Boolean).join(' ') || r.user.email : null,
  }));
  return { ...toApi(invoice), history };
}

/** Quantity of each order line already on a live invoice. */
async function invoicedByLine(tx, orderId) {
  const rows = await tx.invoiceLine.findMany({
    where: { orderLineId: { not: null }, invoice: { orderId, kind: 'INVOICE', status: { not: 'CANCELLED' } } },
    select: { orderLineId: true, quantity: true },
  });
  const map = new Map();
  for (const r of rows) map.set(r.orderLineId, (map.get(r.orderLineId) || 0) + num(r.quantity));
  return map;
}

async function buildInvoice(tx, order, wanted, { shipmentId, notes, next }) {
  const invoiced = await invoicedByLine(tx, order.id);
  const lines = [];
  for (const line of order.lines) {
    const open = num(line.qtyShipped) - (invoiced.get(line.id) || 0);
    const qty = Math.min(wanted ? (wanted.get(line.id) || 0) : open, open);
    if (qty <= 1e-9) continue;
    lines.push({
      // A demand-shaping discount is already in the line's price; the invoice says so (2026-12-07).
      orderLineId: line.id, lineNumber: lines.length + 1, description: discountWording(line.description, line.priceBeforeDiscount != null ? line.discountPct : null),
      quantity: qty, unit: line.unit, unitPrice: line.unitPrice, priceUnit: line.priceUnit,
      extendedPrice: lineAmount(line, qty),
    });
    invoiced.set(line.id, (invoiced.get(line.id) || 0) + qty);
  }
  if (!lines.length) return null;

  const earlier = await tx.invoice.findMany({
    where: { orderId: order.id, kind: 'INVOICE', status: { not: 'CANCELLED' } },
    select: { subtotal: true, taxAmount: true, freightAmount: true },
  });
  const billed = earlier.reduce((b, i) => ({ tax: b.tax + num(i.taxAmount), freight: b.freight + num(i.freightAmount) }), { tax: 0, freight: 0 });
  const final = order.lines.every((l) => l.lineStatus === 'CANCELLED' || (invoiced.get(l.id) || 0) + 1e-9 >= num(l.qtyOrdered));
  const subtotal = money(lines.reduce((s, l) => s + l.extendedPrice, 0));
  const { tax, freight } = chargesFor(order, billed, subtotal, final);
  const now = new Date();
  const total = money(subtotal + tax + freight);
  // The number is taken last, once it is certain an invoice will be written.
  const invoiceNumber = await next();
  const invoice = await tx.invoice.create({
    data: {
      invoiceNumber, orderId: order.id, shipmentId: shipmentId || null, kind: 'INVOICE', status: invoiceStatusFor(total, 0),
      invoiceDate: now, dueDate: dueDateFor(order.paymentTerms, now),
      subtotal, taxAmount: tax, freightAmount: freight, totalAmount: total,
      notes: notes || null, lines: { create: lines },
    },
    include: INCLUDE,
  });
  // The customer's own system is told in the same save, so an invoice cannot exist without its event.
  await ledger.record(tx, 'INVOICE_ISSUED', 'Invoice', invoice.id);
  await recordBusinessEvent(tx, 'invoice.issued', invoice.id, { invoiceId: invoice.id, invoiceNumber, orderId: order.id, orderNumber: order.orderNumber, totalAmount: total, dueDate: invoice.dueDate }, { customerOrgId: order.buyerId });
  return invoice;
}

/**
 * Invoice and credit memo numbers are never skipped and never repeated (owner decision of
 * 2026-11-13). The last number of each series is a row in DocumentCounter. It is advanced inside
 * the transaction that saves the document, at the moment the document is written, so a save that
 * is refused or fails gives its number back, and two saves at once cannot take the same one: the
 * second waits for the row and is run again.
 */
const SERIES_WIDTH = 6;
export async function takeNumber(tx, series = 'INV') {
  // The counter row is advanced on its own. Only when the series has no row yet (its very first
  // document) is the invoice table read for the highest number already written. Before Phase 11
  // that read ran for every number: a scan of every invoice, inside the serializable save, so each
  // invoice cost more as the table grew and every other invoice written meanwhile counted as an
  // overlap and was run again (Z-001).
  let rows = await tx.$queryRaw`
    UPDATE "DocumentCounter" SET "lastNumber" = "lastNumber" + 1, "updatedAt" = CURRENT_TIMESTAMP
     WHERE "series" = ${series} RETURNING "lastNumber"`;
  if (!rows.length) {
    rows = await tx.$queryRaw`
      INSERT INTO "DocumentCounter" ("series", "lastNumber", "updatedAt")
      VALUES (${series},
              COALESCE((SELECT MAX(substring(i."invoiceNumber" from '[0-9]+$')::bigint) FROM "Invoice" i
                         WHERE i."invoiceNumber" ~ ('^' || ${series} || '-[0-9]{1,9}$')), 0) + 1,
              CURRENT_TIMESTAMP)
      ON CONFLICT ("series") DO UPDATE SET "lastNumber" = "DocumentCounter"."lastNumber" + 1, "updatedAt" = CURRENT_TIMESTAMP
      RETURNING "lastNumber"`;
  }
  return `${series}-${String(rows[0].lastNumber).padStart(SERIES_WIDTH, '0')}`;
}

/** Moves a series past numbers that were written without it (seed data, an import). */
export async function catchUp(series = 'INV') {
  await prisma.$executeRaw`
    UPDATE "DocumentCounter" SET "lastNumber" = GREATEST("lastNumber",
      COALESCE((SELECT MAX(substring(i."invoiceNumber" from '[0-9]+$')::bigint) FROM "Invoice" i
                 WHERE i."invoiceNumber" ~ ('^' || ${series} || '-[0-9]{1,9}$')), 0))
     WHERE "series" = ${series}`;
}

/**
 * Documents of one series are written one after another within this server process. Every one of
 * them advances the same counter row, so two written at the same moment can never both succeed:
 * the database refuses one and it is run again. With many branches dispatching at once that
 * became a pile-up (measured in qa/sim/phase95-load.mjs: 16 dispatches at a time, 10 of 240
 * invoices used up all 25 attempts and were not raised). Taking turns removes the collisions
 * inside one process. The database rule stays as it is and still settles two server processes
 * writing at once, by the same retry as before.
 */
const turns = new Map();
function inTurn(series, run) {
  const mine = (turns.get(series) || Promise.resolve()).then(run, run);
  const settled = mine.catch(() => {});
  turns.set(series, settled);
  settled.then(() => { if (turns.get(series) === settled) turns.delete(series); });
  return mine;
}

/**
 * Money recorded against one invoice takes turns inside this process (Phase 10, Y-020). Twenty
 * payments on one invoice at the same moment overlapped in the database; each was run again, and
 * some used up every attempt and answered 500. Taking turns removes those collisions here; the
 * serializable transaction still settles two server processes, and if it still cannot settle the
 * caller is told to try again (409) rather than shown a server error.
 */
const MONEY_ATTEMPTS = 12;
export function moneyTurn(invoiceId, run) { return inTurn(`money:${invoiceId}`, run); }

/**
 * Server processes take turns too (Phase 11, Z-002). The turn above is kept inside one process;
 * the host runs several. Two processes writing a numbered document at the same moment both read
 * the counter, the database refused the second ("could not serialize access due to concurrent
 * update") and it was run again from the start: measured on three processes with 48 jobs in
 * flight, 3,269 saves were rolled back and a dispatch took 7.2 seconds at the 95th percentile.
 *
 * A serializable transaction sees the data as it was at its first query, so the wait has to
 * happen BEFORE that query: LOCK TABLE is not a query and takes no snapshot. The transaction
 * waits here for the one in front to finish, then reads the counter fresh, so it is not refused.
 * The lock is on the counter table only, is released at commit or rollback (also if the process
 * dies), and changes nothing about what is written. The serializable rule and the unique rule
 * on the number stay exactly as they were and still decide if anything gets past this.
 */
const NUMBERED = { ...SERIALIZABLE, maxWait: 15000, timeout: 20000 };
async function waitForSeries(tx) {
  await tx.$executeRawUnsafe('LOCK TABLE "DocumentCounter" IN SHARE UPDATE EXCLUSIVE MODE');
}

/** What one numbered save does inside its transaction: wait for its turn, then write, taking the number when asked. */
async function inSeries(tx, series, create) {
  await waitForSeries(tx);
  return create(tx, () => takeNumber(tx, series));
}
export const numberedForTest = inSeries;

/** Runs `create(tx, next)` in one serializable transaction. `next()` gives the document its number. */
async function numbered(series, create) {
  for (let i = 0; ; i++) {
    try {
      return await inTurn(series, () => retryOverlap(() => prisma.$transaction((tx) => inSeries(tx, series, create), NUMBERED), 25));
    } catch (error) {
      const taken = error?.code === 'P2002' && String(error?.meta?.target || '').includes('invoiceNumber');
      if (!taken || i >= 2) throw error;
      await catchUp(series);
    }
  }
}

/** Bills one dispatched shipment. Returns the existing invoice if it was already billed. */
export async function invoiceShipment(shipmentId, userId = null) {
  const shipment = await prisma.shipment.findUnique({ where: { id: shipmentId }, include: { items: true } });
  if (!shipment) refuse(404, 'Shipment not found');
  if (!['IN_TRANSIT', 'DELIVERED', 'EXCEPTION'].includes(shipment.status)) refuse(409, 'A shipment is invoiced once it has left the dock');
  const wanted = new Map();
  for (const it of shipment.items) wanted.set(it.orderLineId, (wanted.get(it.orderLineId) || 0) + num(it.qtyShipped));

  const invoice = await numbered('INV', async (tx, next) => {
    const existing = await tx.invoice.findFirst({ where: { shipmentId, kind: 'INVOICE', status: { not: 'CANCELLED' } }, include: INCLUDE });
    if (existing) return existing;
    const order = await tx.order.findUnique({ where: { id: shipment.orderId }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
    const made = await buildInvoice(tx, order, wanted, { shipmentId, next });
    if (made) await recordMoney(tx, { invoice: made, eventType: 'INVOICE_ISSUED', userId, details: { amount: num(made.totalAmount), note: `Shipment ${shipment.shipmentNumber || ''}`.trim() } });
    return made;
  });
  kick();
  return toApi(invoice);
}

/** Bills everything shipped on the order that is not on an invoice yet. */
export async function invoiceOrder(orderId, { notes } = {}, userId = null) {
  const found = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, orderType: true, status: true } });
  if (!found) refuse(404, 'Order not found');
  if (found.orderType !== 'SO') refuse(409, 'Only sales orders are invoiced');
  const invoice = await numbered('INV', async (tx, next) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
    const made = await buildInvoice(tx, order, null, { notes, next });
    if (made) await recordMoney(tx, { invoice: made, eventType: 'INVOICE_ISSUED', userId, details: { amount: num(made.totalAmount), note: notes || null } });
    return made;
  });
  if (!invoice) refuse(409, 'Nothing has shipped on this order that is not already invoiced');
  kick();
  return toApi(invoice);
}

async function applyPayment(tx, invoice, amount, data, userId = null) {
  const payment = await tx.payment.create({ data: { ...data, invoiceId: invoice.id, amount } });
  // A credit applied to an invoice moves no money: the credit memo's own entry already reduced what is owed.
  if (data.paymentMethod !== 'CREDIT') await ledger.record(tx, amount < 0 ? 'REFUND_RECORDED' : 'PAYMENT_RECORDED', 'Payment', payment.id, { userId });
  const paid = money(num(invoice.paidAmount) + amount);
  return tx.invoice.update({
    where: { id: invoice.id },
    data: { paidAmount: paid, status: invoiceStatusFor(invoice.totalAmount, paid) },
    include: INCLUDE,
  });
}

export async function recordPayment(invoiceId, body = {}, userId = null) {
  const amount = Number(body.amount);
  const method = String(body.paymentMethod || body.method || '').toUpperCase();
  let paymentDate;
  if (body.paymentDate != null) {
    paymentDate = new Date(body.paymentDate);
    if (Number.isNaN(paymentDate.getTime())) refuse(400, 'paymentDate is not a valid date');
    // A payment is recorded once it has been received (Phase 8, N-007). A day is allowed for time zones.
    if (paymentDate.getTime() > Date.now() + 24 * 60 * 60_000) refuse(400, 'paymentDate cannot be in the future');
  }
  if (method === 'CREDIT') refuse(400, 'Credits are applied by issuing a credit memo, not by recording a payment');
  const updated = await moneyTurn(invoiceId, () => retryOverlap(() => prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({ where: { id: invoiceId } });
    if (!invoice) refuse(404, 'Invoice not found');
    const why = paymentError(invoice, amount, method);
    if (why) refuse(/must be|cannot have/.test(why) ? 400 : 409, why);
    const reference = body.referenceNumber ? String(body.referenceNumber) : null;
    await recordMoney(tx, { invoice, eventType: 'PAYMENT_RECORDED', userId, details: { amount, method, reference, note: body.notes ? String(body.notes) : null } });
    return applyPayment(tx, invoice, amount, {
      paymentMethod: method, referenceNumber: reference,
      notes: body.notes ? String(body.notes) : null, ...(paymentDate && { paymentDate }),
    }, userId);
  }, SERIALIZABLE), MONEY_ATTEMPTS));
  return toApi(updated);
}

/**
 * Issues a credit memo against an invoice.
 *   lines:  [{ invoiceLineId, quantity }]  credit by quantity at the invoiced price, with its share of tax
 *   amount: a plain money credit (no tax)  — use one or the other
 */
export async function creditInvoice(invoiceId, body = {}, userId = null, steps = {}) {
  // steps.before(tx) and steps.after(tx, credit) run inside the credit's own transaction, so a
  // caller whose credit is one part of a larger change (voiding a counter sale: C-010) gets
  // all of it or none of it.
  const reason = String(body.reason || '').trim();
  if (!reason) refuse(400, 'A reason is required for a credit');
  const run = async (tx, next) => {
    if (steps.before) await steps.before(tx);
    const invoice = await tx.invoice.findUnique({ where: { id: invoiceId }, include: { lines: true } });
    if (!invoice) refuse(404, 'Invoice not found');
    if (invoice.kind !== 'INVOICE') refuse(409, 'A credit memo cannot itself be credited');
    if (invoice.status === 'CANCELLED' || invoice.status === 'DRAFT') refuse(409, `This invoice is ${invoice.status}`);
    const earlier = await tx.invoice.findMany({ where: { creditOfInvoiceId: invoice.id, status: { not: 'CANCELLED' } }, include: { lines: true } });
    const creditedTotal = money(earlier.reduce((s, c) => s - num(c.totalAmount), 0));
    const creditedQty = new Map();
    for (const c of earlier) for (const l of c.lines) if (l.orderLineId) creditedQty.set(l.orderLineId, (creditedQty.get(l.orderLineId) || 0) - num(l.quantity));

    let lines = [];
    let subtotal;
    let tax = 0;
    let freight = 0;
    const room0 = money(num(invoice.totalAmount) - creditedTotal);
    // "The rest" (a load that never arrived, N-027): every quantity not yet credited, its tax and the freight.
    const rest = body.rest === true;
    if (rest) {
      if (room0 <= 0.005) refuse(409, 'Nothing is left to credit on this invoice');
      const left = invoice.lines.filter((l) => l.orderLineId).map((l) => ({ invoiceLineId: l.id, quantity: num(l.quantity) - (creditedQty.get(l.orderLineId) || 0) })).filter((r) => r.quantity > 1e-9);
      body = left.length ? { ...body, lines: left, amount: undefined } : { ...body, lines: undefined, amount: room0 };
    }
    if (Array.isArray(body.lines) && body.lines.length) {
      for (const [i, raw] of body.lines.entries()) {
        const line = invoice.lines.find((l) => l.id === raw?.invoiceLineId || (raw?.orderLineId && l.orderLineId === raw.orderLineId));
        if (!line) refuse(400, `Credit line ${i + 1}: that line is not on this invoice`);
        const qty = Number(raw.quantity);
        if (!Number.isFinite(qty) || qty <= 0) refuse(400, `Credit line ${i + 1}: quantity must be more than zero`);
        const left = num(line.quantity) - (creditedQty.get(line.orderLineId) || 0);
        if (qty > left + 1e-9) refuse(409, `Credit line ${i + 1}: only ${Math.max(left, 0)} of this line is left to credit`);
        creditedQty.set(line.orderLineId, (creditedQty.get(line.orderLineId) || 0) + qty);
        lines.push({
          orderLineId: line.orderLineId, lineNumber: i + 1, description: line.description, quantity: -qty, unit: line.unit,
          unitPrice: line.unitPrice, priceUnit: line.priceUnit, extendedPrice: -money((num(line.extendedPrice) * qty) / num(line.quantity)),
        });
      }
      subtotal = money(lines.reduce((s, l) => s - l.extendedPrice, 0));
      tax = num(invoice.subtotal) > 0 ? money((num(invoice.taxAmount) * subtotal) / num(invoice.subtotal)) : 0;
    } else {
      subtotal = Number(body.amount);
      if (!Number.isFinite(subtotal) || subtotal <= 0) refuse(400, 'Give the lines being credited, or an amount more than zero');
      if (money(subtotal) !== subtotal) refuse(400, 'amount cannot have fractions of a cent');
      lines = [{ lineNumber: 1, description: reason, quantity: -1, unit: 'EA', extendedPrice: -subtotal }];
    }
    const room = room0;
    if (rest && Array.isArray(body.lines)) {
      if (subtotal + tax > room + 0.02) {
        // Earlier credits by amount already took part of these lines: credit what is left as one amount.
        lines = [{ lineNumber: 1, description: reason, quantity: -1, unit: 'EA', extendedPrice: -room }]; subtotal = room; tax = 0; body = { ...body, lines: undefined };
      } else freight = Math.max(0, money(Math.min(num(invoice.freightAmount), room - subtotal - tax)));
    }
    let total = money(subtotal + tax + freight);
    if (total > room + 0.005) {
      // Rounding on the last credit of an invoice, where the tax was worked out line by line. A typed
      // amount is not rounded: more than is left is refused, to the cent (N-021).
      const over = money(total - room);
      if (Array.isArray(body.lines) && body.lines.length && over <= 0.02 && tax >= over) { tax = money(tax - over); total = room; }
      else refuse(409, `Only ${room.toFixed(2)} of this invoice is left to credit`);
    }

    const applied = Math.min(total, Math.max(balanceOf(invoice), 0));
    const invoiceNumber = await next();
    const credit = await tx.invoice.create({
      data: {
        invoiceNumber, orderId: invoice.orderId, kind: 'CREDIT', creditOfInvoiceId: invoice.id,
        invoiceDate: new Date(), subtotal: -subtotal, taxAmount: -tax, freightAmount: freight ? -freight : 0, totalAmount: -total,
        paidAmount: -applied, status: invoiceStatusFor(total, applied) === 'PAID' ? 'PAID' : 'SENT',
        notes: reason, lines: { create: lines },
        ...(applied > 0 && { payments: { create: [{ amount: -applied, paymentMethod: 'CREDIT', referenceNumber: invoice.invoiceNumber, notes: 'Applied to the invoice' }] } }),
      },
      include: INCLUDE,
    });
    if (applied > 0) {
      await applyPayment(tx, invoice, applied, { paymentMethod: 'CREDIT', referenceNumber: invoiceNumber, notes: reason });
    }
    // On the invoice it reduces and on the credit memo itself, so either screen shows who issued it.
    await ledger.record(tx, 'CREDIT_ISSUED', 'Invoice', credit.id, { userId });
    await recordMoney(tx, { invoice, eventType: 'CREDIT_ISSUED', userId, details: { amount: total, reference: invoiceNumber, note: reason } });
    await recordMoney(tx, { invoice: credit, eventType: 'CREDIT_ISSUED', userId, details: { amount: total, reference: invoice.invoiceNumber, note: reason } });
    if (steps.after) return (await steps.after(tx, credit)) || credit;
    return credit;
  };
  return toApi(await moneyTurn(invoiceId, () => numbered('CM', run)));
}

/** Money handed back to the customer for the part of a credit memo that was not used against the invoice. */
export async function recordRefund(creditId, body = {}, userId = null) {
  const updated = await moneyTurn(creditId, () => retryOverlap(() => prisma.$transaction((tx) => refundWithin(tx, creditId, body, userId), SERIALIZABLE), MONEY_ATTEMPTS));
  return toApi(updated);
}

/** The refund itself, inside a transaction the caller already holds. */
export async function refundWithin(tx, creditId, body = {}, userId = null) {
  const amount = Number(body.amount);
  const method = String(body.paymentMethod || body.method || '').toUpperCase();
  if (!Number.isFinite(amount) || amount <= 0) refuse(400, 'amount must be more than zero');
  if (money(amount) !== amount) refuse(400, 'amount cannot have fractions of a cent');
  if (!PAYMENT_METHODS.includes(method) || method === 'CREDIT') refuse(400, `paymentMethod must be one of: ${PAYMENT_METHODS.filter((m) => m !== 'CREDIT').join(', ')}`);
  const credit = await tx.invoice.findUnique({ where: { id: creditId } });
  if (!credit) refuse(404, 'Credit memo not found');
  if (credit.kind !== 'CREDIT') refuse(409, 'Refunds are recorded on a credit memo');
  if (credit.status === 'CANCELLED') refuse(409, 'This credit memo is cancelled');
  const owed = money(num(credit.paidAmount) - num(credit.totalAmount)); // both negative
  if (amount > owed + 0.005) refuse(409, `Only ${owed.toFixed(2)} is still owed back on this credit memo`);
  const reference = body.referenceNumber ? String(body.referenceNumber) : null;
  await recordMoney(tx, { invoice: credit, eventType: 'REFUND_RECORDED', userId, details: { amount, method, reference, note: body.notes ? String(body.notes) : null } });
  return applyPayment(tx, credit, -amount, {
    paymentMethod: method, referenceNumber: reference, notes: body.notes ? String(body.notes) : 'Refund',
  }, userId);
}

export async function cancelInvoice(invoiceId, body = {}, userId = null) {
  const updated = await moneyTurn(invoiceId, () => retryOverlap(() => prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({ where: { id: invoiceId }, include: { payments: true } });
    if (!invoice) refuse(404, 'Invoice not found');
    if (invoice.status === 'CANCELLED') refuse(409, 'This invoice is already cancelled');
    if (invoice.kind === 'CREDIT') refuse(409, 'A credit memo cannot be cancelled once issued');
    if (invoice.payments.length) refuse(409, 'This invoice has payments or credits on it. Issue a credit memo instead of cancelling.');
    const note = body.reason ? `Cancelled: ${String(body.reason)}` : 'Cancelled';
    await recordMoney(tx, { invoice, eventType: 'INVOICE_CANCELLED', userId, details: { amount: num(invoice.totalAmount), note: body.reason ? String(body.reason) : null } });
    await ledger.reverseEvent(tx, 'INVOICE_ISSUED', 'Invoice', invoice.id, { reason: note, userId });
    return tx.invoice.update({
      where: { id: invoiceId },
      data: { status: 'CANCELLED', notes: [invoice.notes, note].filter(Boolean).join(' · ') },
      include: INCLUDE,
    });
  }, SERIALIZABLE), MONEY_ATTEMPTS));
  return toApi(updated);
}

export async function listInvoices(query = {}, customerId) {
  const take = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 200);
  const skip = Math.max(parseInt(query.offset, 10) || 0, 0);
  const where = {};
  if (query.orderId) where.orderId = String(query.orderId);
  if (query.kind) where.kind = String(query.kind).toUpperCase();
  const status = query.status ? String(query.status).toUpperCase() : null;
  if (status === 'OVERDUE') Object.assign(where, { kind: 'INVOICE', status: { in: ['SENT', 'PARTIAL'] }, dueDate: { lt: new Date() } });
  else if (status === 'OPEN') where.status = { in: ['SENT', 'PARTIAL'] };
  else if (status) {
    if (!['DRAFT', 'SENT', 'PARTIAL', 'PAID', 'CANCELLED'].includes(status)) refuse(400, 'status must be one of: OPEN, SENT, PARTIAL, PAID, OVERDUE, CANCELLED');
    where.status = status;
  }
  const buyerId = customerId || (query.customerId ? String(query.customerId) : null);
  if (buyerId) where.order = { buyerId };
  if (query.search) {
    const q = String(query.search);
    where.OR = [{ invoiceNumber: { contains: q, mode: 'insensitive' } }, { order: { orderNumber: { contains: q, mode: 'insensitive' } } }];
  }
  const [rows, total, open] = await Promise.all([
    prisma.invoice.findMany({ where, take, skip, orderBy: { createdAt: 'desc' }, include: INCLUDE }),
    prisma.invoice.count({ where }),
    prisma.invoice.findMany({ where: { ...where, status: { in: ['SENT', 'PARTIAL'] } }, select: { totalAmount: true, paidAmount: true, kind: true, dueDate: true } }),
  ]);
  const now = new Date();
  const summary = open.reduce((s, i) => {
    const bal = balanceOf(i);
    if (i.kind === 'CREDIT') s.creditsOwed = money(s.creditsOwed - bal);
    else {
      s.openBalance = money(s.openBalance + bal);
      if (i.dueDate && new Date(i.dueDate) < now) s.overdueBalance = money(s.overdueBalance + bal);
    }
    return s;
  }, { openBalance: 0, overdueBalance: 0, creditsOwed: 0 });
  return { data: rows.map(toApi), meta: { total, limit: take, offset: skip }, summary };
}

/** Pure: which column an open invoice falls in, by whole days past its due date. No due date counts as not yet due. */
export function agingBucket(dueDate, now = new Date()) {
  if (!dueDate) return 'notDue';
  const days = Math.floor((new Date(now).getTime() - new Date(dueDate).getTime()) / 86_400_000);
  if (days <= 0) return 'notDue';
  if (days <= 30) return 'days1to30';
  if (days <= 60) return 'days31to60';
  if (days <= 90) return 'days61to90';
  return 'over90';
}
export const AGING_COLUMNS = ['notDue', 'days1to30', 'days31to60', 'days61to90', 'over90'];

/**
 * What customers owe, by how long it has been due (Phase 8). Open invoices only; credit still owed
 * back to a customer is shown beside it and is not netted off, because it is not applied until
 * someone applies or refunds it. Held to the reader's branches. Read only.
 */
export async function agingReport({ customerId = null, limit = 200 } = {}) {
  const scope = currentScope();
  const branches = scope && scope.branches !== null && !(scope.bypass > 0) ? scope.branches : null;
  const conds = [Prisma.sql`i."status" IN ('SENT', 'PARTIAL')`];
  if (branches) conds.push(branches.length ? Prisma.sql`o."locationId" IN (${Prisma.join(branches)})` : Prisma.sql`FALSE`);
  if (customerId) conds.push(Prisma.sql`o."buyerId" = ${String(customerId)}`);
  const take = Math.min(Math.max(parseInt(limit, 10) || 200, 1), 500);
  const due = Prisma.sql`FLOOR(EXTRACT(EPOCH FROM (NOW() - i."dueDate")) / 86400)`;
  const bal = Prisma.sql`(i."totalAmount" - i."paidAmount")`;
  const inv = Prisma.sql`i."kind" <> 'CREDIT'`;
  const rows = await prisma.$queryRaw(Prisma.sql`
    SELECT o."buyerId" AS "customerId", b."name" AS "customerName", b."code" AS "customerCode",
      COUNT(*) FILTER (WHERE ${inv})::int AS "invoices",
      COALESCE(SUM(${bal}) FILTER (WHERE ${inv} AND (i."dueDate" IS NULL OR ${due} <= 0)), 0)::float AS "notDue",
      COALESCE(SUM(${bal}) FILTER (WHERE ${inv} AND ${due} BETWEEN 1 AND 30), 0)::float AS "days1to30",
      COALESCE(SUM(${bal}) FILTER (WHERE ${inv} AND ${due} BETWEEN 31 AND 60), 0)::float AS "days31to60",
      COALESCE(SUM(${bal}) FILTER (WHERE ${inv} AND ${due} BETWEEN 61 AND 90), 0)::float AS "days61to90",
      COALESCE(SUM(${bal}) FILTER (WHERE ${inv} AND ${due} > 90), 0)::float AS "over90",
      COALESCE(SUM(${bal}) FILTER (WHERE ${inv}), 0)::float AS "total",
      COALESCE(SUM(i."paidAmount" - i."totalAmount") FILTER (WHERE i."kind" = 'CREDIT'), 0)::float AS "creditOwedBack",
      MIN(i."dueDate") FILTER (WHERE ${inv}) AS "oldestDue"
    FROM "Invoice" i JOIN "Order" o ON o."id" = i."orderId" LEFT JOIN "Organization" b ON b."id" = o."buyerId"
    WHERE ${Prisma.join(conds, ' AND ')}
    GROUP BY o."buyerId", b."name", b."code"
    ORDER BY COALESCE(SUM(${bal}) FILTER (WHERE ${inv} AND ${due} > 0), 0) DESC, COALESCE(SUM(${bal}) FILTER (WHERE ${inv}), 0) DESC, b."name" ASC`);
  const totals = Object.fromEntries([...AGING_COLUMNS, 'total', 'creditOwedBack'].map((k) => [k, money(rows.reduce((a, r) => a + r[k], 0))]));
  return {
    asOf: new Date().toISOString(), customers: rows.slice(0, take).map((r) => ({ ...r, ...Object.fromEntries([...AGING_COLUMNS, 'total', 'creditOwedBack'].map((k) => [k, money(r[k])])) })),
    totals, meta: { customers: rows.length, shown: Math.min(rows.length, take) },
    note: 'Open invoices by whole days past the due date. Credit owed back is listed beside what is owed and is not taken off it.',
  };
}
