#!/usr/bin/env node
// Owner, 2026-12-09: "if this system needed to process 10000 orders coming in at one time can we handle it", then
// "fix it all". This hands a burst of orders to the QA server and checks every one is made exactly once:
//   1. N sales orders through the intake queue (POST /api/orders/queue, 1,000 per request, all requests at once);
//   2. web orders accepted in bulk from the Online Orders inbox while a person presses Accept on some of the same;
//   3. a customer with thousands of open orders: a new order must not read every one of them (OB-001).
//   node qa/sim/order-burst.mjs --api http://localhost:3001 [--orders 10000] [--web 1000] [--out qa/results/order-burst.json]
// Local QA database only: fixtures are written through the QA guard in lib.mjs. Without OB-003 the queue does not
// exist (404); with a drain that stops after one pass, check 1 times out with orders still waiting.
import fs from 'node:fs';
import { prismaClient } from './lib.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const API = arg('api', 'http://localhost:3001');
const ORDERS = Number(arg('orders', 2000));
const WEB = Number(arg('web', 500));
const OUT = arg('out', 'qa/results/order-burst.json');
const LIMIT_S = Number(arg('limit-seconds', Math.max(120, ORDERS / 20)));

const prisma = prismaClient();
const tag = `QA-OB-${Date.now().toString(36).toUpperCase()}`;
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 300) }); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  — ${String(detail).slice(0, 200)}`}`); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

const login = await (await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'qa-admin@qa.test', password: 'qa-password-1' }) })).json();
if (!login.token) throw new Error('login failed: run qa/sim/fixtures.mjs first');
const H = { 'content-type': 'application/json', authorization: `Bearer ${login.token}` };
const api = async (method, path, body, headers = {}) => { const r = await fetch(`${API}${path}`, { method, headers: { ...H, ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };

// Fixtures: 200 customers with a credit limit, one product.
const product = await prisma.product.findFirst({ select: { id: true, sku: true } });
if (!product) throw new Error('no product in the QA database');
const customers = [];
for (let i = 1; i <= 200; i++) customers.push({ id: `${tag}-C${i}`, code: `${tag}-C${i}`, name: `${tag} customer ${i}`, type: 'OEM' });
await prisma.organization.createMany({ data: customers });
await prisma.customerPricingTier.createMany({ data: customers.map((c) => ({ customerId: c.id, tierCode: 'STANDARD', marginFloor: 0.1, marginTarget: 0.2, creditLimit: 100_000_000 })) });
const result = { tag, at: new Date().toISOString(), api: API, orders: ORDERS, web: WEB };

// ── 0. Who may hand orders in ──
for (const who of ['qa-operator@qa.test', 'qa-cust-a@qa.test']) {
  const t = (await (await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'qa-password-1' }) })).json()).token;
  const q = await fetch(`${API}/api/orders/queue`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: JSON.stringify({ orders: [{ orderType: 'SO', status: 'DRAFT', buyerId: customers[0].id }] }) });
  const w = await fetch(`${API}/api/orders/online/accept-many`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: JSON.stringify({ all: true }) });
  check(`${who} may not hand orders in or accept web orders in bulk`, [401, 403].includes(q.status) && [401, 403].includes(w.status), `${q.status} ${w.status}`);
}

// ── 1. A burst through the intake queue ──
{
  const body = (i) => ({ orderType: 'SO', status: 'CONFIRMED', buyerId: customers[i % customers.length].id, poReference: `${tag}-Q${i}`, lines: [{ productId: product.id, description: `Burst plate ${i}`, qtyOrdered: 500, unit: 'LB', unitPrice: 50, priceUnit: 'CWT' }] });
  const groups = Array.from({ length: Math.ceil(ORDERS / 1000) }, (_, g) => Array.from({ length: Math.min(1000, ORDERS - g * 1000) }, (_, k) => body(g * 1000 + k)));
  // One bad order in the first request: refused at once, the rest accepted.
  groups[0][0] = { ...groups[0][0], lines: [{ qtyOrdered: 0 }] };
  const t0 = Date.now();
  const answers = await Promise.all(groups.map((orders, g) => api('POST', '/api/orders/queue', { orders }, { 'Idempotency-Key': `${tag}-batch-${g}` })));
  const handIn = (Date.now() - t0) / 1000;
  const accepted = answers.reduce((n, a) => n + (a.body.accepted || 0), 0);
  check(`the hand-in of ${ORDERS.toLocaleString('en-US')} orders answers 202 for every request`, answers.every((a) => a.status === 202), JSON.stringify(answers.map((a) => a.status)));
  check('a bad order is refused at once with its reason and the rest are accepted', answers[0].body.refused?.[0]?.position === 0 && /qtyOrdered/.test(answers[0].body.refused?.[0]?.error) && accepted === ORDERS - 1, JSON.stringify(answers[0].body.refused));
  check(`the hand-in takes under 10 seconds (${handIn.toFixed(1)} s)`, handIn < 10, handIn);
  const again = await api('POST', '/api/orders/queue', { orders: groups[1] || groups[0] }, { 'Idempotency-Key': `${tag}-batch-${groups[1] ? 1 : 0}` });
  check('a resend of the same request with its Idempotency-Key is answered from the first and queues nothing', again.body.batchId === (answers[groups[1] ? 1 : 0].body.batchId), JSON.stringify(again).slice(0, 200));
  let waiting = 1;
  while (waiting && (Date.now() - t0) / 1000 < LIMIT_S) { await sleep(2000); waiting = (await api('GET', '/api/orders/queue')).body.waiting; }
  const seconds = (Date.now() - t0) / 1000;
  check(`every queued order is made within ${LIMIT_S} s (${seconds.toFixed(0)} s)`, waiting === 0, `${waiting} still waiting`);
  const counts = { DONE: 0, FAILED: 0, WAITING: 0, ORDER_MADE: 0 };
  for (const a of answers) { const s = await api('GET', `/api/orders/queue/${a.body.batchId}?limit=1`); for (const k of Object.keys(counts)) counts[k] += s.body.counts?.[k] || 0; }
  check('every queued order is done, none failed', counts.DONE === accepted && counts.FAILED === 0, JSON.stringify(counts));
  const made = await prisma.order.findMany({ where: { poReference: { startsWith: `${tag}-Q` } }, select: { id: true, poReference: true, status: true } });
  check('each order is in the database exactly once', made.length === accepted && new Set(made.map((o) => o.poReference)).size === accepted, `${made.length} rows for ${accepted}`);
  const jobs = await prisma.job.count({ where: { order: { poReference: { startsWith: `${tag}-Q` } } } });
  check('each order has its one work order on the Order Board', jobs === accepted, `${jobs} work orders for ${accepted}`);
  const csr = await (await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'qa-csr@qa.test', password: 'qa-password-1' }) })).json();
  const peek = await fetch(`${API}/api/orders/queue/${answers[0].body.batchId}`, { headers: { authorization: `Bearer ${csr.token}` } });
  check('another person cannot read someone else\'s hand-in', peek.status === 404, peek.status);
  result.queue = { handInSeconds: handIn, finishedSeconds: seconds, ordersPerSecond: +(accepted / seconds).toFixed(1), counts, jobs };
}

// ── 2. Web orders accepted in bulk while a person accepts some of the same ──
{
  await prisma.onlineOrder.createMany({ data: Array.from({ length: WEB }, (_, i) => ({ id: `${tag}-W${i}`, externalOrderId: `${tag}-W${i}`, customerName: customers[i % customers.length].name, customerId: customers[i % customers.length].id, items: [{ qty: 2, sku: product.sku, unitPrice: 120.5, description: 'Plate' }], subtotal: 241 })) });
  await prisma.onlineOrder.create({ data: { id: `${tag}-WNC`, externalOrderId: `${tag}-WNC`, customerName: 'Walk-in', items: [{ qty: 1, sku: product.sku, unitPrice: 10 }], subtotal: 10 } });
  const ids = [...Array.from({ length: WEB }, (_, i) => `${tag}-W${i}`), `${tag}-WNC`];
  const t0 = Date.now();
  // At most 1,000 web orders per request (the server answers 413 past that).
  const parts = Array.from({ length: Math.ceil(ids.length / 1000) }, (_, k) => ids.slice(k * 1000, (k + 1) * 1000));
  const bulks = await Promise.all(parts.map((part) => api('POST', '/api/orders/online/accept-many', { ids: part })));
  const refused = bulks.flatMap((b) => b.body.refused || []);
  check('the bulk accept answers 202 and leaves the web order without a customer in the inbox', bulks.every((b) => b.status === 202) && bulks.reduce((n, b) => n + (b.body.accepted || 0), 0) === WEB && refused.length === 1 && refused[0].code === 'CUSTOMER_REQUIRED', JSON.stringify(bulks.map((b) => b.body)).slice(0, 300));
  const tooMany = await api('POST', '/api/orders/online/accept-many', { ids: Array.from({ length: 1001 }, (_, i) => `x${i}`) });
  check('more than 1,000 web orders in one request is refused with the limit', tooMany.status === 413 && tooMany.body.max === 1000, JSON.stringify(tooMany));
  const singles = await Promise.all(ids.slice(0, 10).map((id) => api('POST', `/api/orders/online/${id}/accept`, {})));
  const s = { body: { finished: true, counts: { DONE: 0, FAILED: 0 }, data: [] } };
  for (const b of bulks) {
    let one;
    do { await sleep(1500); one = await api('GET', `/api/orders/queue/${b.body.batchId}?status=FAILED&limit=20`); } while (one.status === 200 && !one.body.finished && (Date.now() - t0) / 1000 < LIMIT_S);
    s.body.finished = s.body.finished && Boolean(one.body.finished);
    s.body.counts.DONE += one.body.counts?.DONE || 0; s.body.counts.FAILED += one.body.counts?.FAILED || 0;
    s.body.data.push(...(one.body.data || []));
  }
  check('the bulk accept finishes', s.body.finished, JSON.stringify(s.body.counts));
  const so = await prisma.order.findMany({ where: { poReference: { startsWith: `${tag}-W` } }, select: { poReference: true } });
  check('a web order accepted by a person and by the bulk accept at the same moment has one sales order (OB-005)', so.length === WEB && new Set(so.map((o) => o.poReference)).size === WEB, `${so.length} sales orders for ${WEB} web orders; person: ${JSON.stringify(singles.map((x) => x.status))}`);
  const lost = s.body.data?.filter((r) => !/already ACCEPTED/.test(r.error || '')) || [];
  check('a bulk row that lost to the person says so, and nothing else failed', lost.length === 0 && (s.body.counts.FAILED || 0) === singles.filter((x) => x.status === 200).length, JSON.stringify(s.body.data?.slice(0, 3)));
  const wo = await prisma.job.count({ where: { order: { poReference: { startsWith: `${tag}-W` } } } });
  check('every accepted web order is on the Order Board', wo === WEB, `${wo} work orders for ${WEB}`);
  result.web = { seconds: (Date.now() - t0) / 1000, counts: s.body.counts };
}

// ── 3. A customer with thousands of open orders (OB-001) ──
// Before the fix the credit check read every open order of the account: 1 second per new order at 11,600 open
// orders. Here a customer with 20,000 open orders must be answered about as fast as one with a few.
{
  const big = customers[0].id; const few = customers[customers.length - 1].id;
  const open = await prisma.order.count({ where: { buyerId: big, status: { in: ['PENDING', 'CONFIRMED', 'PARTIAL'] } } });
  const extra = Math.max(0, 20000 - open);
  const base = await prisma.order.findFirst({ where: { buyerId: big }, select: { createdById: true } });
  for (let k = 0; k < extra; k += 1000) await prisma.order.createMany({ data: Array.from({ length: Math.min(1000, extra - k) }, (_, i) => ({ orderNumber: `${tag}-BIG-${k + i}`, orderType: 'SO', status: 'CONFIRMED', buyerId: big, totalAmount: 250, subtotal: 250, createdById: base.createdById })) });
  const median = async (buyerId) => {
    const times = [];
    for (let i = 0; i < 15; i++) {
      const t = Date.now();
      const r = await api('POST', '/api/orders', { orderType: 'SO', status: 'CONFIRMED', buyerId, lines: [{ productId: product.id, qtyOrdered: 100, unit: 'LB', unitPrice: 50, priceUnit: 'CWT' }] });
      if (r.status === 201) times.push(Date.now() - t);
    }
    times.sort((x, y) => x - y);
    return { n: times.length, p50: times[Math.floor(times.length / 2)] };
  };
  const small = await median(few); const large = await median(big);
  check(`a new order for a customer with 20,000 open orders is about as fast as for one with a few (median ${large.p50} ms against ${small.p50} ms)`, small.n === 15 && large.n === 15 && large.p50 <= Math.max(3 * small.p50, small.p50 + 60), JSON.stringify({ small, large }));
  result.bigCustomer = { openOrders: Math.max(open, 20000), p50: large.p50, fewOrdersP50: small.p50 };
}

result.checks = checks;
result.passed = checks.filter((c) => c.ok).length;
result.failed = checks.filter((c) => !c.ok).length;
fs.mkdirSync('qa/results', { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
console.log(`\n${result.passed} of ${checks.length} checks passed. ${OUT}`);
await prisma.$disconnect();
process.exit(result.failed ? 1 : 0);
