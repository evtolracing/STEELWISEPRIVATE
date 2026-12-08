// The assistant on Qwen that looks records up as the person who asked (owner, 2026-12-01).
// Pure parts, plus the lookup runner against a small Express app standing in for the real one:
// it proves each lookup carries the person's own sign-in, that a refusal reaches the model as a
// refusal, and that only GET is ever sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { qwenSettings, QWEN_ADDRESSES } from '../src/services/ai/qwenSettings.js';
import { checkLookupPath, cleanParams, compactResult, routeList, runTool, aggregate, valueAt, MAX_CHARS, MAX_ROWS } from '../src/services/ai/assistantTools.js';
import { runAgent, agentSystemPrompt, describeUser, statusLine } from '../src/services/ai/assistantAgent.js';

test('qwen settings: no key, no provider', () => {
  assert.equal(qwenSettings({}), null);
  assert.equal(qwenSettings({ QWEN_API_KEY: '   ' }), null);
});

test('qwen settings: the international address and qwen-plus by default', () => {
  const s = qwenSettings({ QWEN_API_KEY: 'sk-abc' });
  assert.deepEqual(s, { apiKey: 'sk-abc', baseURL: QWEN_ADDRESSES.intl, model: 'qwen-plus', service: 'intl' });
});

test('qwen settings: region, OpenRouter keys, a custom address and a model override', () => {
  assert.equal(qwenSettings({ QWEN_API_KEY: 'sk-abc', QWEN_REGION: 'cn' }).baseURL, QWEN_ADDRESSES.cn);
  assert.equal(qwenSettings({ QWEN_API_KEY: 'sk-abc', QWEN_REGION: 'US' }).baseURL, QWEN_ADDRESSES.us);
  assert.equal(qwenSettings({ QWEN_API_KEY: 'sk-abc', QWEN_REGION: 'us', QWEN_WORKSPACE_ID: 'ws-Ab12' }).baseURL, 'https://ws-ab12.us-east-1.maas.aliyuncs.com/compatible-mode/v1');
  assert.equal(qwenSettings({ QWEN_API_KEY: 'sk-abc', QWEN_REGION: 'us', QWEN_WORKSPACE_ID: 'bad/../x' }).baseURL, QWEN_ADDRESSES.us);
  assert.equal(qwenSettings({ QWEN_API_KEY: 'sk-abc', QWEN_WORKSPACE_ID: 'ws1' }).baseURL, QWEN_ADDRESSES.intl);
  const or = qwenSettings({ QWEN_API_KEY: 'sk-or-v1-xyz' });
  assert.equal(or.baseURL, QWEN_ADDRESSES.openrouter);
  assert.equal(or.model, 'qwen/qwen-plus');
  assert.equal(qwenSettings({ QWEN_API_KEY: 'k', QWEN_BASE_URL: 'http://127.0.0.1:9/v1/' }).baseURL, 'http://127.0.0.1:9/v1');
  assert.equal(qwenSettings({ QWEN_API_KEY: 'k', QWEN_MODEL: 'qwen-max' }).model, 'qwen-max');
  assert.equal(qwenSettings({ DASHSCOPE_API_KEY: 'k' }).apiKey, 'k');
});

test('lookup addresses: records yes; the assistant itself, sign-in, files and tricks no', () => {
  for (const ok of ['/api/orders', '/api/orders/abc-123', '/api/invoices/aging', '/api/v1/inventory/units']) assert.equal(checkLookupPath(ok), null, ok);
  for (const bad of ['', 'orders', '/orders', '/api/ai/assistant', '/api/v1/ai/quote-assistant', '/api/auth/me', '/api/health',
    '/api/internal/tasks/run', '/api/v1/partner/customer/orders', '/api/documents/1/download', '/api/ledger/exports/1/file',
    '/api/orders?status=OPEN', '/api/../auth/me', '/api/orders/%2e%2e/x', '/api//orders', '/api/orders/1.pdf', `/api/${'x'.repeat(250)}`]) {
    assert.ok(checkLookupPath(bad), `${bad} should be refused`);
  }
});

test('lookup params: plain values only', () => {
  assert.deepEqual(cleanParams({ search: 'Acme', limit: 50, active: true, 'bad key': 'x', nested: { a: 1 }, long: 'x'.repeat(200) }), { search: 'Acme', limit: '50', active: 'true' });
  assert.deepEqual(cleanParams(null), {});
  assert.deepEqual(cleanParams(['a']), {});
});

test('compacting: the list, the total, a match filter, and no secrets or empty fields', () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ id: `o${i}`, orderNumber: `SO-${1000 + i}`, buyerId: '667b2cdf-719d-448d-834a-c8ae52592713', notes: null, updatedAt: 'x', passwordHash: 'h', buyer: { name: i === 7 ? 'Acme Steel' : 'Other' } }));
  const all = JSON.parse(compactResult(rows, { total: '59' }));
  assert.equal(all.totalRecords, 59);
  assert.equal(all.shown, 20);
  assert.deepEqual(all.records[0], { id: 'o0', orderNumber: 'SO-1000', buyer: { name: 'Other' } });
  const one = JSON.parse(compactResult({ data: rows, meta: { total: 60 } }, { match: 'acme' }));
  assert.equal(one.matching, 1);
  assert.equal(one.records[0].orderNumber, 'SO-1007');
  assert.deepEqual(one.other, { meta: { total: 60 } });
  // The count a list carries in its body is the total when there is no header.
  assert.equal(JSON.parse(compactResult({ data: rows.slice(0, 2), meta: { total: 19 } })).totalRecords, 19);
  assert.equal(JSON.parse(compactResult(rows, { limit: 999 })).shown, MAX_ROWS);
  const big = Array.from({ length: 40 }, (_, i) => ({ id: i, text: 'y'.repeat(190), more: 'z'.repeat(190), again: 'w'.repeat(190) }));
  const cut = compactResult(big, { limit: 40 });
  assert.ok(cut.length <= MAX_CHARS + 10);
  assert.match(cut, /Cut to fit/);
  assert.deepEqual(JSON.parse(compactResult({ totalOnHand: '5', x: null })), { totalOnHand: '5' });
});

// A small app with the same shape as the real one: a gate that needs the sign-in, and one area a
// clerk may not read.
function standIn() {
  const app = express();
  app.set('trust proxy', 1); // as the real app (app.js)
  const seen = [];
  app.use('/api', (req, res, next) => {
    seen.push({ method: req.method, url: req.originalUrl, auth: req.headers.authorization, branch: req.headers['x-branch-id'], ip: req.ip });
    if (req.headers.authorization !== 'Bearer clerk' && req.headers.authorization !== 'Bearer boss') return res.status(401).json({ error: 'Sign in' });
    if (req.path.startsWith('/ledger') && req.headers.authorization === 'Bearer clerk') return res.status(403).json({ error: 'The ledger is for finance roles.' });
    next();
  });
  const orders = express.Router();
  orders.get('/', (req, res) => { if (req.query.limit) res.set('X-Total-Count', '2'); res.json([{ id: 'a', orderNumber: 'SO-1', status: req.query.status || 'ANY' }, { id: 'b', orderNumber: 'SO-2' }]); });
  orders.get('/:id', (req, res) => (req.params.id === 'a' ? res.json({ id: 'a', orderNumber: 'SO-1' }) : res.status(404).json({ error: 'Order not found' })));
  orders.post('/', (req, res) => res.status(201).json({ created: true }));
  app.use('/api/orders', orders);
  app.get('/api/ledger/status', (req, res) => res.json({ active: true }));
  // 250 orders over 3 pages, like the real list: X-Total-Count and limit/offset.
  const many = Array.from({ length: 250 }, (_, i) => ({ id: `m${i}`, orderNumber: `SO-${i}`, orderDate: i < 30 ? '2026-11-15T10:00:00Z' : '2026-10-01T10:00:00Z', totalAmount: String(i % 5 === 0 ? 100 : 10), buyer: { name: i % 5 === 0 ? 'Big Co' : `Small ${i % 3}` } }));
  app.get('/api/many', (req, res) => { const lim = Number(req.query.limit || 100); const off = Number(req.query.offset || 0); res.set('X-Total-Count', String(many.length)); res.json(many.slice(off, off + lim)); });
  // Takes one status at a time, like the real orders list: "PENDING,HOLD" is a 400.
  const byStatus = { PENDING: 10, CONFIRMED: 41, HOLD: 3, COMPLETE: 204 };
  app.get('/api/one-status', (req, res) => {
    const st = req.query.status;
    if (st !== undefined && !byStatus[st]) return res.status(400).json({ error: 'Invalid status' });
    const n = st ? byStatus[st] : 258;
    const lim = Number(req.query.limit || 100); const off = Number(req.query.offset || 0);
    res.set('X-Total-Count', String(n));
    res.json(Array.from({ length: Math.max(0, Math.min(lim, n - off)) }, (_, i) => ({ id: `${st}${off + i}`, status: st || 'ANY', totalAmount: 1, buyer: { name: i % 2 ? 'A' : 'B' } })));
  });
  app.get('/api/picky', (req, res) => (req.query.limit ? res.status(400).json({ error: 'no limit here' }) : res.json([{ id: 1 }])));
  app.get('/api/documents/:id/download', (req, res) => res.send('file'));
  app.get('/api/ai/assistant/x', (req, res) => res.json({}));
  return { app, seen };
}
const fakeReq = (token, extra = {}) => ({ headers: { authorization: `Bearer ${token}`, 'x-branch-id': 'L01', cookie: 'not-sent', ...extra }, ip: '10.1.2.3', id: 'r1' });
const call = (name, args) => ({ id: 'c1', name, arguments: JSON.stringify(args) });

test('a lookup runs as the person: their sign-in, branch and address, GET only', async () => {
  const { app, seen } = standIn();
  const r = await runTool(call('look_up', { path: '/api/orders', params: { status: 'OPEN' } }), { app, req: fakeReq('clerk') });
  const body = JSON.parse(r.text);
  assert.equal(body.totalRecords, 2);
  assert.equal(body.records[0].status, 'OPEN');
  assert.equal(r.area, 'orders');
  assert.deepEqual(seen[0], { method: 'GET', url: '/api/orders?status=OPEN&limit=100', auth: 'Bearer clerk', branch: 'L01', ip: '10.1.2.3' });
});

test('a list without a limit is asked with limit=100 so the server gives the full count; a refused limit is dropped', async () => {
  const { app, seen } = standIn();
  const counted = JSON.parse((await runTool(call('look_up', { path: '/api/orders' }), { app, req: fakeReq('boss') })).text);
  assert.equal(counted.totalRecords, 2);
  assert.equal(counted.note, undefined);
  const own = JSON.parse((await runTool(call('look_up', { path: '/api/orders', params: { limit: '1' } }), { app, req: fakeReq('boss') })).text);
  assert.equal(own.totalRecords, 2);
  assert.equal(seen.at(-1).url, '/api/orders?limit=1');
  const picky = JSON.parse((await runTool(call('look_up', { path: '/api/picky' }), { app, req: fakeReq('boss') })).text);
  assert.equal(picky.shown, 1);
  assert.match(picky.note, /no total/);
  assert.deepEqual(seen.slice(-2).map((x) => x.url), ['/api/picky?limit=100', '/api/picky']);
});

test('a refusal reaches the model as a refusal, and a missing record as not found', async () => {
  const { app } = standIn();
  const no = await runTool(call('look_up', { path: '/api/ledger/status' }), { app, req: fakeReq('clerk') });
  assert.deepEqual(JSON.parse(no.text), { notAllowed: true, reason: 'The ledger is for finance roles.' });
  assert.equal(no.refused, true);
  const yes = await runTool(call('look_up', { path: '/api/ledger/status' }), { app, req: fakeReq('boss') });
  assert.deepEqual(JSON.parse(yes.text), { active: true });
  const missing = await runTool(call('look_up', { path: '/api/orders/zzz' }), { app, req: fakeReq('boss') });
  assert.equal(JSON.parse(missing.text).notFound, true);
});

test('blocked addresses are never sent to the app', async () => {
  const { app, seen } = standIn();
  for (const path of ['/api/documents/1/download', '/api/ai/assistant/x', '/api/orders?x=1']) {
    const r = await runTool(call('look_up', { path }), { app, req: fakeReq('boss') });
    assert.ok(JSON.parse(r.text).error, path);
  }
  const bad = await runTool({ id: 'c', name: 'look_up', arguments: '{not json' }, { app, req: fakeReq('boss') });
  assert.ok(JSON.parse(bad.text).error);
  const other = await runTool(call('delete_order', { id: 'a' }), { app, req: fakeReq('boss') });
  assert.match(JSON.parse(other.text).error, /no tool/);
  assert.equal(seen.length, 0);
});

test('the address list holds the GET routes only, without blocked ones', () => {
  const { app } = standIn();
  assert.deepEqual(routeList(app), ['/api/ledger/status', '/api/many', '/api/one-status', '/api/orders', '/api/orders/:id', '/api/picky']);
});

// A provider stand-in that asks for a lookup first and then answers from what it was given.
function scriptedAi(steps) {
  const seen = [];
  return {
    seen,
    toolProvider: async () => 'qwen',
    chatWithTools: async ({ messages, tools }) => {
      seen.push({ messages: messages.map((m) => ({ ...m })), tools: Boolean(tools) });
      const next = steps.shift();
      return { provider: 'qwen', model: 'qwen-plus', ...(typeof next === 'function' ? next(messages) : next) };
    },
  };
}

test('the assistant looks up, then answers from the result, and reports what it read', async () => {
  const { app } = standIn();
  const ai = scriptedAi([
    { content: '', toolCalls: [{ id: 't1', name: 'look_up', arguments: JSON.stringify({ path: '/api/orders' }) }, { id: 't2', name: 'look_up', arguments: JSON.stringify({ path: '/api/ledger/status' }) }] },
    (messages) => ({ content: `There are ${JSON.parse(messages.find((m) => m.tool_call_id === 't1').content).totalRecords} orders.`, toolCalls: [] }),
  ]);
  const status = [];
  const out = await runAgent({ messages: [{ role: 'user', content: 'how many orders?' }], user: { firstName: 'Pat', lastName: 'Lee', role: 'CSR' }, app, req: fakeReq('clerk'), ai, onStatus: (s) => status.push(s) });
  assert.equal(out.content, 'There are 2 orders.');
  assert.deepEqual(out.areas.sort(), ['ledger', 'orders']);
  assert.equal(out.lookups, 2);
  assert.equal(out.refused, 1);
  assert.deepEqual(status, ['Checking orders…', 'Checking ledger…']);
  const second = ai.seen[1].messages;
  assert.equal(second[0].role, 'system');
  assert.match(second[0].content, /Pat Lee \(role CSR\)/);
  assert.equal(second.at(-1).role, 'tool');
  assert.match(second.at(-1).content, /notAllowed/);
});

test('the assistant stops looking up after its last round and answers without tools', async () => {
  const { app } = standIn();
  const ask = { content: '', toolCalls: [{ id: 't', name: 'look_up', arguments: JSON.stringify({ path: '/api/orders' }) }] };
  const ai = scriptedAi([ask, ask, ask, ask, ask, { content: 'Done.', toolCalls: [] }]);
  const out = await runAgent({ messages: [{ role: 'user', content: 'loop' }], user: null, app, req: fakeReq('boss'), ai });
  assert.equal(out.content, 'Done.');
  assert.equal(ai.seen.length, 6);
  assert.equal(ai.seen.at(-1).tools, false);
  // Out of time: the next round is the last one.
  let t = 0;
  const ai2 = scriptedAi([ask, { content: 'Partial.', toolCalls: [] }]);
  const out2 = await runAgent({ messages: [{ role: 'user', content: 'slow' }], user: null, app, req: fakeReq('boss'), ai: ai2, now: () => (t += 20_000) });
  assert.equal(out2.content, 'Partial.');
  assert.equal(ai2.seen.at(-1).tools, false);
});

test('without a provider that can look up, the agent refuses to start', async () => {
  await assert.rejects(runAgent({ messages: [], ai: { toolProvider: async () => null } }), /look records up/);
});

test('the instructions name the person and keep the ground rules', () => {
  const p = agentSystemPrompt(describeUser({ firstName: 'A', lastName: 'B', role: 'SALES_REP' }), new Date('2026-12-01T17:00:00Z'));
  assert.match(p, /A B \(role SALES_REP\)/);
  assert.match(p, /2026-12-01/);
  assert.match(p, /You change nothing yourself/);
  assert.match(p, /only when the person presses Confirm/);
  assert.match(p, /\/api\/invoices\/aging/);
  assert.match(p, /"open" orders are PENDING, CONFIRMED, PARTIAL and HOLD/);
  assert.doesNotMatch(p, /picked one branch/);
  assert.match(agentSystemPrompt('x', new Date(), true), /picked one location in the top bar/);
  assert.equal(describeUser(null), 'a signed-in user');
  assert.equal(statusLine({ name: 'look_up', arguments: '{"path":"/api/work-centers/1"}' }), 'Checking work centers…');
});

test('aggregating: counts and sums by a field, biggest first', () => {
  assert.equal(valueAt({ buyer: { name: 'A' } }, 'buyer.name'), 'A');
  const rows = [{ c: 'A', t: '5' }, { c: 'B', t: 1 }, { c: 'A', t: 2.5 }, { t: 'x' }];
  assert.deepEqual(aggregate(rows, { groupBy: 'c' }), { counted: 4, groupedBy: 'c', distinctValues: 3, groups: [{ value: 'A', count: 2 }, { value: '(none)', count: 1 }, { value: 'B', count: 1 }] });
  assert.deepEqual(aggregate(rows, { groupBy: 'c', sum: 't' }).groups[0], { value: 'A', count: 2, sum: 7.5 });
  assert.deepEqual(aggregate(rows, { sum: 't' }), { counted: 4, sum: 8.5, sumOf: 't' });
});

test('group_by reads every page, so a top-N covers all records, not the first page', async () => {
  const { app, seen } = standIn();
  const r = JSON.parse((await runTool(call('look_up', { path: '/api/many', group_by: 'buyer.name', sum: 'totalAmount' }), { app, req: fakeReq('boss') })).text);
  assert.equal(r.totalRecords, 250);
  assert.equal(r.counted, 250);
  assert.deepEqual(r.groups[0], { value: 'Big Co', count: 50, sum: 5000 });
  assert.equal(r.groups.reduce((a, g) => a + g.count, 0), 250);
  assert.deepEqual(seen.map((x) => x.url).sort(), ['/api/many?limit=100', '/api/many?limit=100&offset=100', '/api/many?limit=100&offset=200']);
  const only = JSON.parse((await runTool(call('look_up', { path: '/api/many', sum: 'totalAmount', match: 'Big Co' }), { app, req: fakeReq('boss') })).text);
  assert.deepEqual([only.counted, only.sum], [50, 5000]);
});

test('a record looked up by its number instead of its id gets a hint to search the list', async () => {
  const { app } = standIn();
  const r = JSON.parse((await runTool(call('look_up', { path: '/api/orders/SO-1' }), { app, req: fakeReq('boss') })).text);
  assert.equal(r.notFound, true);
  assert.match(r.hint, /search=<number>/);
});

test('from/to keep only the records of a period, over every page', async () => {
  const { app } = standIn();
  const r = JSON.parse((await runTool(call('look_up', { path: '/api/many', from: '2026-11-01', to: '2026-11-30', sum: 'totalAmount' }), { app, req: fakeReq('boss') })).text);
  assert.equal(r.dateField, 'orderDate');
  assert.equal(r.counted, 30);
  assert.equal(r.sum, 6 * 100 + 24 * 10);
  const list = JSON.parse((await runTool(call('look_up', { path: '/api/many', from: '2026-11-01', limit: 5 }), { app, req: fakeReq('boss') })).text);
  assert.equal(list.counted, 30);
  assert.equal(list.records.length, 5);
});

test('a group_by, sum or date_field no record has is refused with the real fields, never counted as "(none)" or $0', async () => {
  const { app } = standIn();
  const g = JSON.parse((await runTool(call('look_up', { path: '/api/many', group_by: 'customerName' }), { app, req: fakeReq('boss') })).text);
  assert.match(g.error, /"customerName"/);
  assert.ok(g.fieldsAvailable.includes('buyer.name'));
  assert.equal(g.groups, undefined);
  const s = JSON.parse((await runTool(call('look_up', { path: '/api/many', sum: 'amount' }), { app, req: fakeReq('boss') })).text);
  assert.match(s.error, /"amount"/);
  assert.equal(s.sum, undefined);
  const d = JSON.parse((await runTool(call('look_up', { path: '/api/many', from: '2026-11-01', date_field: 'date', sum: 'totalAmount' }), { app, req: fakeReq('boss') })).text);
  assert.match(d.error, /"date"/);
});

test('fieldsOf lists top-level fields and one level into nested records', async () => {
  const { fieldsOf } = await import('../src/services/ai/assistantTools.js');
  assert.deepEqual(fieldsOf({ a: 1, b: { c: 2, d: { e: 3 } }, lines: [1] }), ['a', 'b.c']);
});

test('D-060: the fields offered after a wrong field come from every record, not only the first', async () => {
  const { fieldsOfAll } = await import('../src/services/ai/assistantTools.js');
  // The newest order has no customer: its record has no buyer.* fields at all.
  const rows = [{ id: 1, orderNumber: 'SO-2', buyer: null }, { id: 2, orderNumber: 'SO-1', buyer: { name: 'Acme', code: 'ACM' } }];
  assert.deepEqual(fieldsOfAll(rows), ['id', 'orderNumber', 'buyer.name', 'buyer.code']);
  assert.deepEqual(fieldsOfAll([]), []);
});

test('"today" is the asker\'s own day: 11 PM in Los Angeles is still November 30', async () => {
  const m = await import('../src/services/ai/assistantAgent.js');
  const late = new Date('2026-12-01T07:13:00Z');
  assert.equal(m.localDay?.(late, 'America/Los_Angeles'), '2026-11-30');
  assert.equal(m.localDay?.(late, 'America/Detroit'), '2026-12-01');
  assert.equal(m.zoneOrDefault?.('Not/AZone'), 'America/Detroit');
  assert.match(agentSystemPrompt('x', late, false, 'America/Los_Angeles'), /Today is 2026-11-30 where they are/);
});

test('the guide names the field for the customer on orders and treats every aged bucket as past due', () => {
  const p = agentSystemPrompt('x');
  assert.match(p, /buyer\.name = the customer/);
  assert.match(p, /days1to30, days31to60, days61to90 and over90 are all PAST DUE/);
  assert.match(p, /fieldsAvailable/);
});

test('a filter with several values the address refuses is looked up one value at a time and added, never dropped', async () => {
  const { app, seen } = standIn();
  const r = JSON.parse((await runTool(call('look_up', { path: '/api/one-status', params: { status: 'PENDING,CONFIRMED,PARTIAL,HOLD' } }), { app, req: fakeReq('boss') })).text);
  // PARTIAL is refused by this address, so it reports an error and the rest still add up.
  assert.equal(r.totalRecords, undefined);
  assert.deepEqual(r.perValue.map((p) => [p.status, p.totalRecords]), [['PENDING', 10], ['CONFIRMED', 41], ['PARTIAL', undefined], ['HOLD', 3]]);
  const ok = JSON.parse((await runTool(call('look_up', { path: '/api/one-status', params: { status: ['PENDING', 'CONFIRMED', 'HOLD'] } }), { app, req: fakeReq('boss') })).text);
  assert.equal(ok.totalRecords, 54);
  assert.equal(ok.splitBy, 'status');
  assert.ok(!seen.some((x) => x.url === '/api/one-status?limit=100'), 'never falls back to the unfiltered list');
  const grouped = JSON.parse((await runTool(call('look_up', { path: '/api/one-status', params: { status: 'PENDING,HOLD' }, group_by: 'buyer.name', sum: 'totalAmount' }), { app, req: fakeReq('boss') })).text);
  assert.equal(grouped.counted, 13);
  assert.equal(grouped.groups.reduce((a, g) => a + g.sum, 0), 13);
  assert.equal(grouped.groups.reduce((a, g) => a + g.count, 0), 13);
});

test('lookups for answers run at a low temperature whatever the screen asks for', async () => {
  const seenCfg = [];
  const ai = { toolProvider: async () => ({}), chatWithTools: async ({ config }) => { seenCfg.push(config); return { content: 'ok', toolCalls: [] }; } };
  await runAgent({ messages: [{ role: 'user', content: 'hi' }], ai, config: { temperature: 0.7 } });
  assert.equal(seenCfg[0].temperature, 0.2);
});

test('the guide says how to count open orders and what a "(none)" group is', () => {
  const p = agentSystemPrompt('x');
  assert.match(p, /"Open" never means all orders/);
  assert.match(p, /status=PENDING,CONFIRMED,PARTIAL,HOLD/);
  assert.match(p, /leave it out of a top-N ranking/);
});

test('a record number is found on any page, even when the list ignores its search filter', async () => {
  const { app, seen } = standIn();
  // /api/many has no search filter and SO-245 is on its third page.
  const r = JSON.parse((await runTool(call('look_up', { path: '/api/many', params: { search: 'SO-245' } }), { app, req: fakeReq('boss') })).text);
  assert.equal(r.counted, 1);
  assert.equal(r.records[0].orderNumber, 'SO-245');
  assert.ok(seen.some((x) => x.url.includes('offset=200')), 'read past the first page');
  // Whole numbers only: SO-24 is not SO-240 to SO-249.
  const exact = JSON.parse((await runTool(call('look_up', { path: '/api/many', match: 'SO-24' }), { app, req: fakeReq('boss') })).text);
  assert.deepEqual(exact.records.map((x) => x.orderNumber), ['SO-24']);
  // Free text still matches anywhere.
  const text = JSON.parse((await runTool(call('look_up', { path: '/api/many', match: 'Big Co' }), { app, req: fakeReq('boss') })).text);
  assert.equal(text.counted, 50);
});
