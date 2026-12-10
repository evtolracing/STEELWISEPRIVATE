// Fixes from the 10,000-orders-at-once test (2026-12-09, findings OB-001 to OB-004).
import test from 'node:test';
import assert from 'node:assert/strict';
import { openExposure } from '../src/lib/creditControl.js';
import { uninvoiced } from '../src/lib/creditRules.js';

// A small in-memory account: open orders, some partly invoiced, one over-invoiced, one of zero, one closed.
const ORDERS = [
  { id: 'o1', totalAmount: 1000, status: 'CONFIRMED', invoices: [] },
  { id: 'o2', totalAmount: 2500.55, status: 'PARTIAL', invoices: [{ totalAmount: 1000.05, status: 'SENT', kind: 'INVOICE' }, { totalAmount: 99, status: 'CANCELLED', kind: 'INVOICE' }] },
  { id: 'o3', totalAmount: 300, status: 'PENDING', invoices: [{ totalAmount: 450, status: 'SENT', kind: 'INVOICE' }] },
  { id: 'o4', totalAmount: 0, status: 'CONFIRMED', invoices: [] },
  { id: 'o5', totalAmount: 800, status: 'COMPLETE', invoices: [{ totalAmount: 800, status: 'PAID', kind: 'INVOICE' }] },
  { id: 'o6', totalAmount: 120.1, status: 'CONFIRMED', invoices: [{ totalAmount: 20, status: 'SENT', kind: 'CREDIT_MEMO' }] },
];
const isOpen = (o, where) => ['PENDING', 'CONFIRMED', 'PARTIAL'].includes(o.status) && Number(o.totalAmount) > 0
  && (!where.id?.not || o.id !== where.id.not) && (!where.id?.in || where.id.in.includes(o.id));

function fakeDb(orders = ORDERS) {
  const calls = { wholeAccountReads: 0 };
  return {
    calls,
    order: {
      aggregate: async ({ where }) => ({ _sum: { totalAmount: orders.filter((o) => isOpen(o, where)).reduce((s, o) => s + o.totalAmount, 0) } }),
      findMany: async ({ where }) => {
        if (!where.id?.in) calls.wholeAccountReads += 1; // the old way: every open order of the account
        return orders.filter((o) => isOpen(o, where)).map((o) => ({ id: o.id, totalAmount: o.totalAmount, invoices: o.invoices.filter((i) => i.status !== 'CANCELLED' && i.kind === 'INVOICE') }));
      },
    },
    invoice: {
      groupBy: async ({ where }) => orders.filter((o) => isOpen(o, where.order)).map((o) => ({ orderId: o.id, _sum: { totalAmount: o.invoices.filter((i) => i.status !== 'CANCELLED' && i.kind === where.kind).reduce((s, i) => s + i.totalAmount, 0) } })).filter((r) => r._sum.totalAmount),
    },
  };
}

const reference = (orders, except = null) => orders.filter((o) => isOpen(o, { id: except ? { not: except } : undefined }))
  .reduce((s, o) => s + uninvoiced(o.totalAmount, o.invoices.filter((i) => i.status !== 'CANCELLED' && i.kind === 'INVOICE').reduce((n, i) => n + i.totalAmount, 0)), 0);

test('OB-001: open-order exposure is the same total as reading every order, without reading every order', async () => {
  const db = fakeDb();
  const got = await openExposure(db, ['c1']);
  assert.equal(got, Math.round(reference(ORDERS) * 100) / 100);
  assert.equal(got, 1000 + 1500.5 + 0 + 120.1);
  assert.equal(db.calls.wholeAccountReads, 0, 'the account\'s open orders must be summed by the database, not read one by one');
});

test('OB-001: the order being changed is left out, as before', async () => {
  const got = await openExposure(fakeDb(), ['c1'], 'o2');
  assert.equal(got, Math.round(reference(ORDERS, 'o2') * 100) / 100);
});

test('OB-001: an account with thousands of open orders costs the same few reads', async () => {
  const many = Array.from({ length: 5000 }, (_, i) => ({ id: `m${i}`, totalAmount: 250, status: 'CONFIRMED', invoices: [] }));
  const db = fakeDb(many);
  assert.equal(await openExposure(db, ['c1']), 1_250_000);
  assert.equal(db.calls.wholeAccountReads, 0);
});

import { poolUrl, describeDbUrl, connectionSetupCheck, SERVERLESS_POOL_SIZE } from '../src/lib/dbUrl.js';
import fs from 'node:fs';

const DIRECT = 'postgresql://postgres:qa-not-a-real-password@db.abcd.supabase.co:5432/postgres';
const POOLER = 'postgresql://postgres.abcd:qa-not-a-real-password@aws-0-us-west-1.pooler.supabase.com:6543/postgres';
const q = (url) => new URL(url).searchParams;

test('OB-002: on Vercel each copy keeps a small fixed pool and waits longer for a connection', () => {
  const p = q(poolUrl(DIRECT, { VERCEL: '1' }));
  assert.equal(p.get('connection_limit'), String(SERVERLESS_POOL_SIZE));
  assert.equal(p.get('pool_timeout'), '20');
});

test('OB-002: the transaction pooler gets pgbouncer=true, which Prisma needs there', () => {
  assert.equal(q(poolUrl(POOLER, { VERCEL: '1' })).get('pgbouncer'), 'true');
  assert.equal(q(poolUrl(POOLER, {})).get('pgbouncer'), 'true');
});

test('OB-002: what the owner wrote in the connection string wins, and env settings are honoured', () => {
  const own = `${POOLER}?connection_limit=7&pool_timeout=5&pgbouncer=false`;
  assert.equal(poolUrl(own, { VERCEL: '1' }), own);
  const p = q(poolUrl(DIRECT, { DB_POOL_SIZE: '12', DB_POOL_TIMEOUT_S: '45' }));
  assert.equal(p.get('connection_limit'), '12');
  assert.equal(p.get('pool_timeout'), '45');
  assert.equal(poolUrl('postgresql://postgres:password@localhost:5432/steelwise_qa', {}), 'postgresql://postgres:password@localhost:5432/steelwise_qa', 'a plain server is left as it was');
  assert.equal(q(poolUrl(DIRECT, { DB_POOL_SIZE: 'lots', VERCEL: '1' })).get('connection_limit'), String(SERVERLESS_POOL_SIZE));
});

test('OB-002: the password never appears in what is reported about the connection', () => {
  const d = describeDbUrl(DIRECT);
  assert.equal(d.kind, 'supabase-direct');
  assert.ok(!JSON.stringify(d).includes('qa-not-a-real-password'));
  assert.equal(describeDbUrl(POOLER).kind, 'supabase-pooler-transaction');
  assert.ok(!JSON.stringify(connectionSetupCheck(DIRECT, { VERCEL: '1' })).includes('qa-not-a-real-password'));
});

test('OB-002: the system check fails when serverless copies connect straight to the database', () => {
  assert.equal(connectionSetupCheck(DIRECT, { VERCEL: '1' }).ok, false);
  assert.equal(connectionSetupCheck(POOLER, { VERCEL: '1' }).ok, true);
  assert.equal(connectionSetupCheck(DIRECT, {}).ok, true, 'one long-running server is not affected');
});

test('OB-002: the server builds its database client from the pool settings, and the check is in the system checks', () => {
  const db = fs.readFileSync(new URL('../src/lib/db.js', import.meta.url), 'utf8');
  assert.match(db, /datasourceUrl: poolUrl\(process\.env\.DATABASE_URL\)/);
  const ops = fs.readFileSync(new URL('../src/lib/opsChecks.js', import.meta.url), 'utf8');
  assert.match(ops, /'DATABASE_CONNECTION_SETUP', async \(\) => connectionSetupCheck\(process\.env\.DATABASE_URL\)/);
});

import { processOne, kickQueue, enqueueOrders, MAX_PER_REQUEST, MAX_ATTEMPTS, isPassing } from '../src/services/orderIntake.js';
import { precheck } from '../src/routes/orderQueue.js';
import { requestContext, } from '../src/lib/requestContext.js';
import { canBulkAccept, bulkProgress } from '../../frontend/src/pages/Orders/onlineInbox.js';

/** A queue row and the database it lives in, in memory. */
function queueWorld(row, { user = { id: 'u1', email: 'u@x', role: 'CSR', homeLocationId: 'L1', isActive: true }, orderStatus = 'CONFIRMED' } = {}) {
  const state = { row: { attempts: 1, makeWorkOrders: true, scope: null, ...row }, finished: null, made: 0, workOrders: 0, scopes: [] };
  const db = {
    user: { findUnique: async () => user },
    order: { findUnique: async () => ({ status: orderStatus }) },
    orderIntake: {
      updateMany: async ({ where, data }) => {
        const okStatus = typeof where.status === 'string' ? where.status === state.row.status : where.status.in.includes(state.row.status);
        if (!okStatus) return { count: 0 };
        Object.assign(state.row, data); if (data.status && ['DONE', 'FAILED'].includes(data.status)) state.finished = data.status;
        return { count: 1 };
      },
    },
  };
  const tx = db;
  const deps = {
    db,
    createOrderFromBody: async (body, u, { within }) => {
      state.scopes.push(requestContext.getStore()?.branchScope?.branches ?? 'none');
      if (body.refuse) return { status: 400, body: { error: 'lines must be a list' } };
      if (body.throwCode) throw Object.assign(new Error('Timed out fetching a new connection from the connection pool'), { code: body.throwCode });
      state.made += 1; const order = { id: `o${state.made}`, orderNumber: `SO-0${state.made}` };
      await within(tx, order);
      return { status: 201, body: { ...order, ...(body.hold && { creditHold: { over: true } }) } };
    },
    acceptOnline: async () => { throw new Error('not used'); },
    workOrdersFor: async () => { state.workOrders += 1; return { jobs: [{ jobNumber: 'JOB-1' }] }; },
  };
  return { state, deps };
}

test('OB-003: a waiting order is made in the same save that marks its row, then its work orders', async () => {
  const { state, deps } = queueWorld({ id: 'r1', kind: 'ORDER', status: 'WAITING', payload: {} });
  assert.equal(await processOne(state.row, deps), 'done');
  assert.equal(state.made, 1);
  assert.equal(state.workOrders, 1);
  assert.equal(state.row.status, 'DONE');
  assert.equal(state.row.orderNumber, 'SO-01');
  assert.equal(state.row.result.board, 'on-board');
});

test('OB-003: a row whose order was already saved (the copy stopped halfway) only gets its work orders: never a second order', async () => {
  const { state, deps } = queueWorld({ id: 'r2', kind: 'ORDER', status: 'ORDER_MADE', orderId: 'o9', orderNumber: 'SO-09', payload: {} });
  assert.equal(await processOne(state.row, deps), 'done');
  assert.equal(state.made, 0, 'the order must not be made again');
  assert.equal(state.workOrders, 1);
  assert.equal(state.row.status, 'DONE');
});

test('OB-003: a refused order fails at once with the reason; a busy database is tried again later', async () => {
  const refused = queueWorld({ id: 'r3', kind: 'ORDER', status: 'WAITING', payload: { refuse: true } });
  assert.equal(await processOne(refused.state.row, refused.deps), 'failed');
  assert.equal(refused.state.row.status, 'FAILED');
  assert.match(refused.state.row.error, /lines must be a list/);

  const busy = queueWorld({ id: 'r4', kind: 'ORDER', status: 'WAITING', payload: { throwCode: 'P2024' } });
  assert.equal(await processOne(busy.state.row, busy.deps), 'again');
  assert.equal(busy.state.row.status, 'WAITING');
  assert.ok(busy.state.row.claimedUntil > new Date(), 'the row waits a moment before it is tried again');

  const tired = queueWorld({ id: 'r5', kind: 'ORDER', status: 'WAITING', attempts: MAX_ATTEMPTS, payload: { throwCode: 'P2024' } });
  assert.equal(await processOne(tired.state.row, tired.deps), 'failed');
  assert.match(tired.state.row.error, /Gave up after/);
  assert.equal(isPassing({ code: 'P2002' }), false, 'a duplicate is not a passing failure');
});

test('OB-003: an order on credit hold gets no work orders', async () => {
  const { state, deps } = queueWorld({ id: 'r6', kind: 'ORDER', status: 'WAITING', payload: { hold: true } });
  assert.equal(await processOne(state.row, deps), 'done');
  assert.equal(state.workOrders, 0);
  assert.equal(state.row.result.board, 'credit-hold');
});

test('OB-003: each row works inside the locations of the person who handed it in, not those of whoever started the drain', async () => {
  const mine = queueWorld({ id: 'r7', kind: 'ORDER', status: 'WAITING', payload: {}, scope: { branches: ['L1'], home: 'L1' } });
  const everyone = queueWorld({ id: 'r8', kind: 'ORDER', status: 'WAITING', payload: {}, scope: null });
  await requestContext.run({ branchScope: { branches: ['OTHER'], home: 'OTHER', bypass: 0 } }, async () => {
    await processOne(mine.state.row, mine.deps);
    await processOne(everyone.state.row, everyone.deps);
  });
  assert.deepEqual(mine.state.scopes, [['L1']]);
  assert.deepEqual(everyone.state.scopes, ['none']);
});

test('OB-003: a drain keeps going until nothing is left, not one pass (8,000 of 10,000 were left waiting)', async () => {
  const claims = [1000, 1000, 1000, 0];
  let passes = 0;
  const work = kickQueue({ pass: async () => ({ claimed: claims[passes++] ?? 0 }) });
  assert.ok(work, 'a drain started');
  await work;
  assert.equal(passes, 4);
});

test('OB-003: the hand-in refuses a bad order at once and limits one request to 1,000 orders', async () => {
  assert.equal(precheck({ orderType: 'SO', status: 'CONFIRMED', buyerId: 'c', lines: [{ qtyOrdered: 5, unitPrice: 1 }] }), null);
  assert.match(precheck({ orderType: 'RETURN' }).error, /Returns are created/);
  assert.match(precheck({ status: 'SHIPPED' }).error, /DRAFT, PENDING or CONFIRMED/);
  assert.match(precheck({ status: 'CONFIRMED', buyerId: 'c', lines: [] }).error, /at least one line/);
  assert.match(precheck({ lines: [{ qtyOrdered: 0 }] }).error, /qtyOrdered must be more than zero/);
  assert.match(precheck([1, 2]).error, /must be an object/);
  const tooMany = await enqueueOrders(Array.from({ length: MAX_PER_REQUEST + 1 }, () => ({})), { id: 'u1' });
  assert.equal(tooMany.status, 413);
});

test('OB-004: the inbox offers bulk accept only for open web orders with a customer, and says how far it got', () => {
  assert.equal(canBulkAccept({ status: 'NEEDS_REVIEW', customerId: 'c1' }), true);
  assert.equal(canBulkAccept({ status: 'HOLD', customerId: 'c1' }), true);
  assert.equal(canBulkAccept({ status: 'NEEDS_REVIEW', customerId: null }), false);
  assert.equal(canBulkAccept({ status: 'ACCEPTED', customerId: 'c1' }), false);
  const going = bulkProgress({ total: 10000, counts: { WAITING: 6000, ORDER_MADE: 10, DONE: 3990, FAILED: 0 }, finished: false });
  assert.equal(going.percent, 40);
  assert.match(going.text, /3,990 of 10,000 done/);
  const done = bulkProgress({ total: 10000, counts: { DONE: 9990, FAILED: 10 }, finished: true, needsWorkOrders: 2 });
  assert.equal(done.severity, 'warning');
  assert.match(done.text, /9,990 of 10,000 web orders accepted\. 10 were not accepted by this run .*\. 2 have no work orders yet/);
});

test('OB-005: accepting a web order moves it only while it is still open, so two accepts cannot make two sales orders', () => {
  const src = fs.readFileSync(new URL('../src/routes/onlineOrders.js', import.meta.url), 'utf8');
  assert.match(src, /tx\.onlineOrder\.updateMany\(\{\s*where: \{ id: online\.id, status: \{ in: OPEN \} \}/);
  assert.match(src, /if \(moved\.count !== 1\) throw Object\.assign\(new Error\('already decided'\), \{ alreadyDecided: true \}\);/);
});
