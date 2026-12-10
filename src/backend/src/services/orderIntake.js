/**
 * Order intake queue (2026-12-09, OB-003 and OB-004).
 *
 * Measured before this: 10,000 orders sent at the same moment to one server copy saved 3,554 to 8,038 of them;
 * the rest were answered "database busy" or turned away, because every order asked for one of a handful of
 * database connections at once. Here the request that hands orders in only checks them and saves one row each
 * (one statement for up to 1,000), and answers 202 at once. The orders and their work orders are then made a
 * few at a time by a drain, so a burst waits its turn instead of being refused.
 *
 *   enqueueOrders(bodies, user)        each body is exactly what POST /api/orders takes
 *   enqueueOnlineAccepts(ids, ...)     web orders from the Online Orders inbox, accepted in bulk
 *   processQueue()                     makes what is waiting; safe to run on many copies at once
 *   kickQueue()                        starts a drain in this copy without waiting for it
 *   batchStatus(batchId)               counts and rows of one hand-in
 *
 * Exactly once: a row is claimed with FOR UPDATE SKIP LOCKED, so two copies never take the same row, and the
 * order is saved in the same transaction that moves its row to ORDER_MADE. A copy that stops halfway leaves the
 * row claimed for two minutes; after that another copy takes it again and either makes the order (nothing was
 * saved) or only its work orders (the order was saved). Work orders are never made twice: workOrdersFor keeps a
 * line's existing work order.
 *
 * Each row runs inside the locations of the person who handed it in (their branch scope at that moment), so the
 * queue cannot do what that person could not do on the screen.
 */
import crypto from 'node:crypto';
import prisma from '../lib/db.js';
import { requestContext } from '../lib/requestContext.js';
import { isOverlap } from '../lib/numbering.js';
import { isServerless } from '../lib/dbUrl.js';

export const MAX_PER_REQUEST = 1000;
/** Rows made at the same moment by one copy. Small on purpose: the point is a steady pace. */
export const QUEUE_TOGETHER = Math.max(1, Math.min(16, Number(process.env.ORDER_QUEUE_TOGETHER) || 4));
export const CLAIM_MS = 2 * 60_000;
export const MAX_ATTEMPTS = 8;
const OPEN_STATUSES = ['WAITING', 'ORDER_MADE'];
/** How long one drain may run on Vercel: inside the 60-second function limit (vercel.json), with room to answer. */
export const DRAIN_BUDGET_SERVERLESS_MS = 45_000;

/** A failure worth trying again later: the database was busy or a connection was lost, not a refusal. */
export function isPassing(error) {
  if (isOverlap(error)) return true;
  const code = String(error?.code || '');
  if (['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2028'].includes(code)) return true;
  const text = String(error?.message || '');
  return /Timed out fetching a new connection|Can't reach database|Connection (terminated|reset|refused)|ECONNRESET|Server has closed the connection/i.test(text);
}

const scopeOfRequest = () => {
  const s = requestContext.getStore()?.branchScope;
  return s ? { branches: s.branches ?? null, home: s.home ?? null } : null;
};

/**
 * Checks each order the way POST /api/orders does before it touches the database and saves the good ones.
 * Returns { status, body }: 202 with the batch, 400 when nothing could be accepted.
 */
export async function enqueueOrders(bodies, user, { makeWorkOrders = true, precheck } = {}) {
  if (!Array.isArray(bodies) || !bodies.length) return { status: 400, body: { error: 'Send { orders: [ ... ] } with at least one order' } };
  if (bodies.length > MAX_PER_REQUEST) return { status: 413, body: { error: `At most ${MAX_PER_REQUEST} orders per request. Send the rest in another request.`, max: MAX_PER_REQUEST } };
  const batchId = crypto.randomUUID();
  const scope = scopeOfRequest();
  const rows = []; const refused = [];
  bodies.forEach((body, position) => {
    const why = precheck ? precheck(body) : null;
    if (why) { refused.push({ position, error: why.error, ...(why.code && { code: why.code }) }); return; }
    rows.push({ id: crypto.randomUUID(), batchId, position, kind: 'ORDER', payload: body, makeWorkOrders: body?.makeWorkOrders !== false && makeWorkOrders, createdById: user.id, scope });
  });
  if (!rows.length) return { status: 400, body: { error: 'None of the orders could be accepted', refused } };
  await prisma.orderIntake.createMany({ data: rows });
  kickQueue();
  return { status: 202, body: { batchId, accepted: rows.length, refused, statusUrl: `/api/orders/queue/${batchId}` } };
}

/**
 * Web orders accepted in bulk. `ids`, or every web order waiting for review (oldest first, up to the limit).
 * An order with no customer account, or one already decided, is listed as refused and stays in the inbox.
 */
export async function enqueueOnlineAccepts({ ids = null, all = false, input = {} }, user) {
  const where = all ? { status: 'NEEDS_REVIEW' } : { id: { in: (Array.isArray(ids) ? ids : []).map(String) } };
  if (!all && !where.id.in.length) return { status: 400, body: { error: 'Choose at least one web order, or send { all: true }' } };
  if (!all && where.id.in.length > MAX_PER_REQUEST) return { status: 413, body: { error: `At most ${MAX_PER_REQUEST} web orders per request`, max: MAX_PER_REQUEST } };
  const found = await prisma.onlineOrder.findMany({ where, orderBy: { receivedAt: 'asc' }, take: all ? 10 * MAX_PER_REQUEST : MAX_PER_REQUEST, select: { id: true, status: true, customerId: true, externalOrderId: true } });
  const known = new Set(found.map((o) => o.id));
  const refused = all ? [] : where.id.in.filter((id) => !known.has(id)).map((id) => ({ id, error: 'Online order not found' }));
  const batchId = crypto.randomUUID();
  const scope = scopeOfRequest();
  const rows = [];
  for (const o of found) {
    if (!['NEEDS_REVIEW', 'HOLD'].includes(o.status)) { refused.push({ id: o.id, externalOrderId: o.externalOrderId, error: `Online order is already ${o.status}` }); continue; }
    if (!o.customerId && !input.customerId) { refused.push({ id: o.id, externalOrderId: o.externalOrderId, error: 'This web order has no customer account. Choose the customer before accepting it.', code: 'CUSTOMER_REQUIRED' }); continue; }
    rows.push({ id: crypto.randomUUID(), batchId, position: rows.length, kind: 'ONLINE_ACCEPT', onlineOrderId: o.id, payload: { customerId: input.customerId || undefined, division: input.division || 'METALS', locationId: input.locationId || undefined }, makeWorkOrders: true, createdById: user.id, scope });
  }
  // A web order already waiting in the queue is not added twice (the partial unique index on onlineOrderId).
  const saved = rows.length ? (await prisma.orderIntake.createMany({ data: rows, skipDuplicates: true })).count : 0;
  if (saved) kickQueue();
  return { status: rows.length ? 202 : 400, body: { batchId, accepted: saved, alreadyWaiting: rows.length - saved, refused, statusUrl: `/api/orders/queue/${batchId}`, ...(!rows.length && { error: 'None of the web orders could be accepted' }) } };
}

/** Takes up to `limit` rows that are due. Rows another copy is working on are skipped, not waited for. */
async function claim(limit) {
  return prisma.$queryRawUnsafe(
    `UPDATE "OrderIntake" SET "claimedUntil" = now() + ($2 || ' milliseconds')::interval, "attempts" = "attempts" + 1, "updatedAt" = now()
      WHERE id IN (SELECT id FROM "OrderIntake" WHERE status IN ('WAITING', 'ORDER_MADE') AND ("claimedUntil" IS NULL OR "claimedUntil" < now())
                   ORDER BY "createdAt", "position" LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING *`,
    limit, String(CLAIM_MS),
  );
}

const finishRow = (row, data, db = prisma) => db.orderIntake.updateMany({ where: { id: row.id, status: { in: OPEN_STATUSES } }, data: { ...data, claimedUntil: null, ...(['DONE', 'FAILED'].includes(data.status) && { finishedAt: new Date() }) } });
const short = (v) => String(v ?? '').split('\n').pop().slice(0, 500);

/** Marks the row ORDER_MADE in the transaction that saved the order. Nothing saved if the row moved on. */
const markMade = (row) => async (tx, order) => {
  const moved = await tx.orderIntake.updateMany({ where: { id: row.id, status: 'WAITING' }, data: { status: 'ORDER_MADE', orderId: order.id, orderNumber: order.orderNumber } });
  if (moved.count !== 1) throw Object.assign(new Error('This queue row was already worked on'), { alreadyWorked: true });
};

/** Makes one row. Returns 'done' | 'failed' | 'again'. Never throws. */
export async function processOne(row, deps = {}) {
  const { createOrderFromBody, acceptOnline, workOrdersFor } = deps.createOrderFromBody ? deps : await loadDeps();
  const db = deps.db || prisma;
  const finish = (r, data) => finishRow(r, data, db);
  // Always a context of its own: a drain started by one person's request must not work inside their locations.
  const run = (fn) => requestContext.run(row.scope ? { branchScope: { branches: row.scope.branches ?? null, home: row.scope.home ?? null, bypass: 0 } } : {}, fn);
  try {
    return await run(async () => {
      const user = await db.user.findUnique({ where: { id: row.createdById }, select: { id: true, email: true, role: true, homeLocationId: true, isActive: true } });
      if (!user || user.isActive === false) { await finish(row, { status: 'FAILED', error: 'The person who handed this order in no longer has an active login' }); return 'failed'; }
      let orderId = row.orderId; let orderNumber = row.orderNumber; let held = false;
      if (row.status === 'WAITING') {
        const made = row.kind === 'ONLINE_ACCEPT'
          ? await acceptOnline(row.onlineOrderId, row.payload, user, { within: markMade(row), workOrders: false })
          : await createOrderFromBody(row.payload, user, { within: markMade(row) });
        const ok = row.kind === 'ONLINE_ACCEPT' ? made.status === 200 : made.status === 201;
        if (!ok) { await finish(row, { status: 'FAILED', error: short(made.body?.error || `Refused (${made.status})`), result: { status: made.status, ...(made.body?.code && { code: made.body.code }) } }); return 'failed'; }
        orderId = row.kind === 'ONLINE_ACCEPT' ? made.order.id : made.body.id;
        orderNumber = row.kind === 'ONLINE_ACCEPT' ? made.order.orderNumber : made.body.orderNumber;
        held = Boolean(row.kind === 'ONLINE_ACCEPT' ? made.creditHold : made.body.creditHold);
      } else {
        held = (await db.order.findUnique({ where: { id: orderId }, select: { status: true } }))?.status === 'HOLD';
      }
      const orderType = row.kind === 'ORDER' ? (row.payload?.orderType || 'SO') : 'SO';
      if (held) { await finish(row, { status: 'DONE', orderId, orderNumber, result: { board: 'credit-hold' }, error: null }); return 'done'; }
      if (!row.makeWorkOrders || orderType !== 'SO') { await finish(row, { status: 'DONE', orderId, orderNumber, result: { board: null }, error: null }); return 'done'; }
      const wo = await workOrdersFor(orderId, user, { creditChecked: true });
      if (wo.jobs) { await finish(row, { status: 'DONE', orderId, orderNumber, result: { board: 'on-board', workOrders: wo.jobs.length, jobNumbers: wo.jobs.map((j) => j.jobNumber).slice(0, 50) }, error: null }); return 'done'; }
      // The order is saved; its work orders were refused. It is offered again from the order and the inbox.
      await finish(row, { status: 'DONE', orderId, orderNumber, result: { board: 'needs-work-orders' }, error: short(wo.body?.error || 'The work orders could not be created') });
      return 'done';
    });
  } catch (error) {
    if (error?.alreadyWorked) return 'done';
    const passing = isPassing(error);
    if (passing && row.attempts < MAX_ATTEMPTS) {
      // Back off: the next copy tries it after a pause that grows with each attempt.
      const pause = Math.min(1000 * 2 ** row.attempts, 60_000);
      await db.orderIntake.updateMany({ where: { id: row.id, status: { in: OPEN_STATUSES } }, data: { claimedUntil: new Date(Date.now() + pause), error: short(error?.message) } }).catch(() => {});
      return 'again';
    }
    if (error?.code === 'P2003' || error?.name === 'PrismaClientValidationError') {
      await finish(row, { status: 'FAILED', error: 'Order has a field that is not valid (check product, grade and unit values)' }).catch(() => {});
      return 'failed';
    }
    console.error(JSON.stringify({ level: 'error', msg: 'order_queue_row_failed', id: row.id, kind: row.kind, reason: short(error?.message).slice(0, 200) }));
    await finish(row, { status: 'FAILED', error: passing ? `Gave up after ${row.attempts} tries: ${short(error?.message)}` : 'The order could not be made. The server log has the reason.' }).catch(() => {});
    return 'failed';
  }
}

async function loadDeps() {
  const [{ createOrderFromBody }, { acceptOnline }, { workOrdersFor }] = await Promise.all([
    import('../routes/orders.js'), import('../routes/onlineOrders.js'), import('../routes/intakeOrders.js'),
  ]);
  return { createOrderFromBody, acceptOnline, workOrdersFor };
}

/** Makes what is waiting, `together` rows at a time, until nothing is due or the time budget is spent. */
export async function processQueue({ limit = 1000, together = QUEUE_TOGETHER, budgetMs = 45_000 } = {}) {
  const started = Date.now();
  const tally = { claimed: 0, done: 0, failed: 0, again: 0, ms: 0 };
  while (tally.claimed < limit && Date.now() - started < budgetMs) {
    const rows = await claim(Math.min(together * 5, limit - tally.claimed));
    if (!rows.length) break;
    tally.claimed += rows.length;
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(together, rows.length) }, async () => {
      while (next < rows.length) {
        const row = rows[next++];
        // A row claimed but not started inside the budget is let go at once for the next drain.
        if (Date.now() - started > budgetMs) { await prisma.orderIntake.updateMany({ where: { id: row.id, status: { in: OPEN_STATUSES } }, data: { claimedUntil: null, attempts: { decrement: 1 } } }).catch(() => {}); continue; }
        tally[await processOne(row)] += 1;
      }
    }));
  }
  tally.ms = Date.now() - started;
  return tally;
}

/**
 * Starts a drain in this copy without waiting for it. One drain at a time per copy; a kick during a drain asks
 * it to look again when it finishes. On Vercel the copy is kept alive until the drain ends (waitUntil), within
 * the function's time limit; anything left is taken by the next kick, the batch status page, or the scheduled run.
 */
let draining = false;
let askedAgain = false;
export function kickQueue({ pass = processQueue } = {}) {
  if (draining) { askedAgain = true; return null; }
  draining = true;
  // Its own context, outside the request that kicked it (see processOne).
  const work = requestContext.run({}, async () => {
    try {
      // Keeps going while there is work: one pass takes at most `limit` rows, and a burst is many passes (OB-003:
      // the first version stopped after one pass and left 8,000 of 10,000 waiting). On a serverless host the
      // whole drain stays inside the function's time limit; what is left is taken by the next kick.
      const started = Date.now();
      const budget = isServerless() ? DRAIN_BUDGET_SERVERLESS_MS : Infinity;
      let tally;
      do {
        askedAgain = false;
        tally = await pass({ budgetMs: Math.min(45_000, budget - (Date.now() - started)) });
      } while ((askedAgain || tally.claimed > 0) && Date.now() - started < budget);
    } catch (error) {
      console.error(JSON.stringify({ level: 'error', msg: 'order_queue_drain_failed', reason: short(error?.message).slice(0, 200) }));
    } finally { draining = false; }
  });
  keepAlive(work);
  return work;
}

/** Vercel's waitUntil, read the way @vercel/functions reads it, without the package. Elsewhere a no-op. */
export function keepAlive(promise) {
  try { globalThis[Symbol.for('@vercel/request-context')]?.get?.()?.waitUntil?.(promise); } catch { /* not on Vercel */ }
}

const COUNTED = ['WAITING', 'ORDER_MADE', 'DONE', 'FAILED'];

/** Where one hand-in stands. Only its sender, or someone who sees every location, may read it. */
export async function batchStatus(batchId, user, { limit = 200, offset = 0, only = null } = {}) {
  const first = await prisma.orderIntake.findFirst({ where: { batchId }, select: { createdById: true, kind: true, createdAt: true } });
  if (!first) return { status: 404, body: { error: 'No hand-in with that id' } };
  const everyone = ['SUPER_ADMIN', 'TENANT_OWNER', 'ADMIN'].includes(user.role);
  if (first.createdById !== user.id && !everyone) return { status: 404, body: { error: 'No hand-in with that id' } };
  const where = { batchId, ...(only && COUNTED.includes(only) && { status: only }) };
  const [groups, rows, board] = await Promise.all([
    prisma.orderIntake.groupBy({ by: ['status'], where: { batchId }, _count: { _all: true } }),
    prisma.orderIntake.findMany({ where, orderBy: { position: 'asc' }, take: Math.min(Number(limit) || 200, 1000), skip: Math.max(Number(offset) || 0, 0), select: { id: true, position: true, kind: true, status: true, onlineOrderId: true, orderId: true, orderNumber: true, result: true, error: true, attempts: true, finishedAt: true } }),
    prisma.orderIntake.count({ where: { batchId, status: 'DONE', error: { not: null } } }),
  ]);
  const counts = Object.fromEntries(COUNTED.map((s) => [s, 0]));
  for (const g of groups) counts[g.status] = g._count._all;
  const total = COUNTED.reduce((n, s) => n + counts[s], 0);
  const open = counts.WAITING + counts.ORDER_MADE;
  if (open) kickQueue();
  return { status: 200, body: { batchId, kind: first.kind, handedInAt: first.createdAt, total, counts, finished: open === 0, needsWorkOrders: board, data: rows } };
}

/** For the system checks: rows waiting longer than they should, and rows that failed in the last day. */
export async function queueStats(now = new Date()) {
  const [waiting, late, failedToday] = await Promise.all([
    prisma.orderIntake.count({ where: { status: { in: OPEN_STATUSES } } }),
    prisma.orderIntake.count({ where: { status: { in: OPEN_STATUSES }, createdAt: { lt: new Date(now.getTime() - 15 * 60_000) } } }),
    prisma.orderIntake.count({ where: { status: 'FAILED', finishedAt: { gte: new Date(now.getTime() - 24 * 3600_000) } } }),
  ]);
  return { waiting, waitingOver15Minutes: late, failedToday };
}

/** queueStats for a person watching the queue; a look at a queue with work in it starts a drain too. */
export async function queueStatsAndKick() {
  const stats = await queueStats();
  if (stats.waiting) kickQueue();
  return stats;
}
