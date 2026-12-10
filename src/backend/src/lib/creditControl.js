/**
 * Credit holds on sales orders (rule 32, see creditRules.js).
 *
 * The limit is the one on the customer's top-level account (set under
 * Customers > Preferences). Divisions and branches of a customer share it.
 * Holds and releases are written to the audit log; an order that a manager
 * has released is not held again.
 */
import prisma from './db.js';
import { accountTier } from './customerPricing.js';
import { balanceOf, money } from './billingRules.js';
import { COMMITTED_STATUSES, OPEN_EXPOSURE_STATUSES, creditPosition, uninvoiced, creditHoldMessage } from './creditRules.js';

export { COMMITTED_STATUSES, creditHoldMessage };
export const HOLD_PLACED = 'CREDIT_HOLD_PLACED';
export const HOLD_RELEASED = 'CREDIT_HOLD_RELEASED';

/** The top-level account and every division or branch under it. */
async function accountFamily(db, topId) {
  const ids = [topId];
  let level = [topId];
  for (let depth = 0; depth < 5 && level.length; depth++) {
    const children = await db.organization.findMany({ where: { parentId: { in: level } }, select: { id: true } });
    level = children.map((c) => c.id).filter((id) => !ids.includes(id));
    ids.push(...level);
  }
  return ids;
}

/**
 * What the account's open orders still add to its credit exposure: for each open sales order, its total less
 * what has been invoiced on it, never below zero (creditRules.uninvoiced).
 *
 * The database adds it up (2026-12-09). Before, every open order of the account was read on every new order,
 * with its invoices: a customer with 21,000 open orders took about 1 second per new order (18 a second instead
 * of 325), measured in the 10,000-order burst test. Now it is one sum, plus one row for each open order that is
 * already partly invoiced, however many open orders the account has. The total is the same: an order's total
 * less its uninvoiced part is the smaller of its total and its invoiced amount, so
 * sum(uninvoiced) = sum(totals) - sum(min(total, invoiced)) over the partly invoiced orders.
 * Branch scope applies exactly as before, because every read still goes through the client given.
 */
export async function openExposure(db, buyers, orderId = null) {
  const open = { orderType: 'SO', buyerId: { in: buyers }, status: { in: OPEN_EXPOSURE_STATUSES }, ...(orderId && { id: { not: orderId } }),
    // An order of zero or less adds nothing (uninvoiced never goes below zero), so it is left out of the sum.
    totalAmount: { gt: 0 } };
  const [all, invoiced] = await Promise.all([
    db.order.aggregate({ where: open, _sum: { totalAmount: true } }),
    db.invoice.groupBy({ by: ['orderId'], where: { status: { not: 'CANCELLED' }, kind: 'INVOICE', order: open }, _sum: { totalAmount: true } }),
  ]);
  let total = money(all._sum.totalAmount || 0);
  const partly = invoiced.filter((r) => r.orderId && Number(r._sum.totalAmount || 0) !== 0);
  if (partly.length) {
    const totals = await db.order.findMany({ where: { ...open, id: { in: partly.map((r) => r.orderId) } }, select: { id: true, totalAmount: true } });
    const byId = new Map(totals.map((o) => [o.id, o.totalAmount]));
    for (const r of partly) {
      if (!byId.has(r.orderId)) continue;
      total = money(total - (money(byId.get(r.orderId)) - uninvoiced(byId.get(r.orderId), r._sum.totalAmount || 0)));
    }
  }
  return Math.max(total, 0);
}

/** Where the account stands if this order is committed. null when the customer has no credit limit. */
export async function creditCheck(db, { customerId, orderId = null, orderTotal = 0 }) {
  if (!customerId) return null;
  const tier = await accountTier(customerId);
  if (!tier || tier.creditLimit === null || tier.creditLimit === undefined) return null;
  const buyers = await accountFamily(db, tier.customerId);
  const [invoices, openOrders] = await Promise.all([
    // Summed by the database: an account's invoices only grow, and reading each one made every order slower.
    db.invoice.aggregate({ where: { status: { not: 'CANCELLED' }, order: { buyerId: { in: buyers } } }, _sum: { totalAmount: true, paidAmount: true } }),
    openExposure(db, buyers, orderId),
  ]);
  const owed = balanceOf({ totalAmount: invoices._sum.totalAmount || 0, paidAmount: invoices._sum.paidAmount || 0 });
  return { accountId: tier.customerId, ...creditPosition({ limit: Number(tier.creditLimit), owed, openOrders, thisOrder: Number(orderTotal) || 0 }) };
}

const lastEvent = (db, orderId, eventType) => db.auditLog.findFirst({ where: { eventType, resourceType: 'Order', resourceId: orderId }, orderBy: { timestamp: 'desc' } });

/** The open credit hold on an order (placed and not yet released), or null. */
export async function openCreditHold(db, orderId) {
  const placed = await lastEvent(db, orderId, HOLD_PLACED);
  if (!placed) return null;
  const released = await lastEvent(db, orderId, HOLD_RELEASED);
  return released && released.timestamp >= placed.timestamp ? null : placed;
}

/**
 * Decides the status an order is saved with when someone moves it to `wanted`.
 * Returns { status, creditHold } where creditHold is null unless the order was put on hold.
 * Call inside the transaction that saves the order, then recordCreditHold() once it has an id.
 */
export async function statusAfterCreditCheck(db, { customerId, orderId, orderTotal, wanted }) {
  if (!COMMITTED_STATUSES.includes(wanted)) return { status: wanted, creditHold: null };
  if (orderId && (await lastEvent(db, orderId, HOLD_RELEASED))) return { status: wanted, creditHold: null };
  const position = await creditCheck(db, { customerId, orderId, orderTotal });
  if (!position || !position.over) return { status: wanted, creditHold: null };
  return { status: 'HOLD', creditHold: { ...position, wantedStatus: wanted, message: creditHoldMessage(position) } };
}

export function recordCreditHold(db, { orderId, orderNumber, creditHold, user }) {
  return db.auditLog.create({
    data: {
      category: 'FINANCIAL', eventType: HOLD_PLACED, severity: 'WARNING', action: 'UPDATE', userId: user?.id || null,
      resourceType: 'Order', resourceId: orderId,
      details: { orderNumber, wantedStatus: creditHold.wantedStatus, accountId: creditHold.accountId, limit: creditHold.limit, owed: creditHold.owed, openOrders: creditHold.openOrders, thisOrder: creditHold.thisOrder, exposure: creditHold.exposure, overBy: creditHold.overBy, by: user?.email || null },
    },
  });
}

/** A manager lets a held order go ahead. Returns the order, or throws { status, message }. */
export async function releaseCreditHold({ orderId, user, note }) {
  const fail = (status, message) => Object.assign(new Error(message), { status, refuse: true });
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, orderNumber: true, status: true, buyerId: true, totalAmount: true } });
    if (!order) throw fail(404, 'Order not found');
    const hold = await openCreditHold(tx, order.id);
    if (!hold || order.status !== 'HOLD') throw fail(409, 'This order is not on credit hold');
    const wanted = COMMITTED_STATUSES.includes(hold.details?.wantedStatus) ? hold.details.wantedStatus : 'CONFIRMED';
    const moved = await tx.order.updateMany({ where: { id: order.id, status: 'HOLD' }, data: { status: wanted } });
    if (!moved.count) throw fail(409, 'This order was just changed by someone else. Reload and try again.');
    const now = await creditCheck(tx, { customerId: order.buyerId, orderId: order.id, orderTotal: order.totalAmount });
    await tx.auditLog.create({
      data: {
        category: 'FINANCIAL', eventType: HOLD_RELEASED, severity: 'WARNING', action: 'APPROVE', userId: user.id,
        resourceType: 'Order', resourceId: order.id,
        details: { orderNumber: order.orderNumber, releasedTo: wanted, note: note || null, limit: now?.limit ?? null, exposure: now?.exposure ?? null, overBy: now?.overBy ?? null, by: user.email },
      },
    });
    return tx.order.findUnique({ where: { id: order.id }, include: { lines: true, buyer: true } });
  });
}
