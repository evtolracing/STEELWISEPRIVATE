// Changes the assistant proposes and the person confirms (owner, 2026-12-01: "Also make changes now",
// each behind a confirm button and the person's own permissions).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import { CHANGES, proposeChange, confirmChange, signProposal, readProposal, PROPOSAL_TTL_MS } from '../src/services/ai/assistantActions.js';
import { runTool, loopbackRequest, callerHeaders } from '../src/services/ai/assistantTools.js';
import { runAgent, agentSystemPrompt, CLAIMS_CHANGED } from '../src/services/ai/assistantAgent.js';

// A stand-in app: boss may change orders, clerk may read but not change, and other branches' orders are 403.
function standIn() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  const seen = [];
  const orders = { o1: { id: 'o1', orderNumber: 'SO-1', status: 'CONFIRMED', updatedAt: '2026-12-01T10:00:00.000Z' }, o2: { id: 'o2', orderNumber: 'SO-2', status: 'PENDING', updatedAt: '2026-12-01T10:00:00.000Z' } };
  app.use((req, res, next) => { seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: req.body }); next(); });
  app.use((req, res, next) => {
    const who = { 'Bearer boss': { id: 'u-boss' }, 'Bearer clerk': { id: 'u-clerk' } }[req.headers.authorization];
    if (!who) return res.status(401).json({ error: 'Sign in' });
    req.user = who;
    if (req.method !== 'GET' && who.id === 'u-clerk') return res.status(403).json({ error: 'Your role cannot change orders.' });
    return next();
  });
  app.get('/api/orders/:id', (req, res) => (req.params.id === 'o2' && req.user.id === 'u-clerk' ? res.status(403).json({ error: 'Other branch' }) : orders[req.params.id] ? res.json(orders[req.params.id]) : res.status(404).json({ error: 'Order not found' })));
  app.put('/api/orders/:id', (req, res) => {
    const o = orders[req.params.id];
    if (req.body.expectedUpdatedAt !== o.updatedAt) return res.status(409).json({ error: 'Changed by someone else' });
    if (o.status === 'CONFIRMED' && req.body.status === 'PENDING') return res.status(409).json({ error: 'A confirmed order cannot go back to pending here.' });
    o.status = req.body.status; o.updatedAt = new Date().toISOString();
    return res.json(o);
  });
  return { app, seen, orders };
}
const fakeReq = (token, id) => ({ headers: { authorization: `Bearer ${token}` }, ip: '10.1.2.3', id: 'r1', user: { id } });
const call = (args) => ({ id: 'c1', name: 'propose_change', arguments: JSON.stringify(args) });
const asPerson = (app, token) => {
  const headers = callerHeaders({ headers: { authorization: `Bearer ${token}` } });
  return {
    read: async (p) => { const r = await loopbackRequest(app, 'GET', p, headers); return { statusCode: r.statusCode, body: JSON.parse(r.text) }; },
    send: (m, p, b) => loopbackRequest(app, m, p, headers, b),
  };
};

test('proposing a change reads the record as the person and changes nothing', async () => {
  const { app, seen, orders } = standIn();
  const r = await runTool(call({ change: 'order_status', id: 'o1', status: 'HOLD' }), { app, req: fakeReq('boss', 'u-boss') });
  assert.equal(r.action.type, 'confirm');
  assert.equal(r.action.summary, 'Put on hold order SO-1 (now confirmed).');
  assert.match(JSON.parse(r.text).note, /Never say it is done/);
  assert.ok(seen.every((x) => x.method === 'GET'), 'only reads');
  assert.equal(orders.o1.status, 'CONFIRMED');
  const p = readProposal(r.action.token);
  assert.deepEqual([p.u, p.m, p.p, p.was], ['u-boss', 'PUT', '/api/orders/o1', 'CONFIRMED']);
  assert.deepEqual(p.b, { status: 'HOLD', expectedUpdatedAt: '2026-12-01T10:00:00.000Z' });
});

test('a change is not proposed for a record the person cannot see, a bad id, a bad status or no change', async () => {
  const { app } = standIn();
  const run = async (args, who = 'boss') => runTool(call(args), { app, req: fakeReq(who, `u-${who}`) });
  const hidden = await run({ change: 'order_status', id: 'o2', status: 'HOLD' }, 'clerk');
  assert.equal(hidden.refused, true); assert.equal(hidden.action, undefined);
  for (const args of [
    { change: 'order_status', id: '../users', status: 'HOLD' },
    { change: 'order_status', id: 'o1', status: 'SHIPPED' },
    { change: 'order_status', id: 'o1', status: 'CONFIRMED' },
    { change: 'order_status', id: 'nope', status: 'HOLD' },
    { change: 'delete_everything', id: 'o1' },
    { change: '__proto__', id: 'o1' },
    { change: 'shipment_deliver', id: 's1' },
  ]) assert.equal((await run(args)).action, undefined, JSON.stringify(args));
});

test('Confirm runs the change through the app as the person, once', async () => {
  const { app, seen, orders } = standIn();
  const { action } = await proposeChange({ change: 'order_status', id: 'o1', status: 'HOLD' }, { ...asPerson(app, 'boss'), userId: 'u-boss' });
  const out = await confirmChange(action.token, { ...asPerson(app, 'boss'), userId: 'u-boss' });
  assert.equal(out.ok, true, out.message);
  assert.equal(out.message, 'Done: Put on hold order SO-1.');
  assert.equal(out.screen, '/orders/o1');
  assert.equal(orders.o1.status, 'HOLD');
  assert.deepEqual(seen.filter((x) => x.method === 'PUT').map((x) => [x.url, x.auth]), [['/api/orders/o1', 'Bearer boss']]);
  const again = await confirmChange(action.token, { ...asPerson(app, 'boss'), userId: 'u-boss' });
  assert.equal(again.ok, false);
  assert.equal(seen.filter((x) => x.method === 'PUT').length, 1, 'a second press changes nothing');
});

test('Confirm keeps every refusal: the app\'s own role check, someone else\'s token, expiry, tampering, a moved record', async () => {
  const { app, orders } = standIn();
  const boss = { ...asPerson(app, 'boss'), userId: 'u-boss' };
  const fresh = async () => (await proposeChange({ change: 'order_status', id: 'o1', status: 'HOLD' }, boss)).action.token;

  // The clerk can read but the app refuses the change: the token was made for the clerk, and the app says no.
  const clerkToken = (await proposeChange({ change: 'order_status', id: 'o1', status: 'HOLD' }, { ...asPerson(app, 'clerk'), userId: 'u-clerk' })).action.token;
  const byClerk = await confirmChange(clerkToken, { ...asPerson(app, 'clerk'), userId: 'u-clerk' });
  assert.equal(byClerk.ok, false); assert.match(byClerk.message, /Your role cannot change orders/);
  assert.equal(orders.o1.status, 'CONFIRMED');

  assert.equal((await confirmChange(await fresh(), { ...asPerson(app, 'clerk'), userId: 'u-clerk' })).status, 403, 'not the person it was proposed to');
  assert.equal((await confirmChange(await fresh(), { ...boss, now: Date.now() + PROPOSAL_TTL_MS + 1000 })).status, 410, 'expired');
  const t = await fresh();
  const [body, sig] = t.split('.');
  const altered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), b: { status: 'CANCELLED' } })).toString('base64url');
  assert.equal((await confirmChange(`${altered}.${sig}`, boss)).status, 400, 'altered');
  const p = readProposal(t);
  assert.equal((await confirmChange(signProposal({ ...p, p: '/api/admin/users/u1', m: 'DELETE' }), boss)).status, 400, 'a signed token still cannot become another call');
  orders.o1.status = 'PENDING';
  const moved = await confirmChange(t, boss);
  assert.equal(moved.status, 409); assert.match(moved.message, /changed since this was proposed/);
  assert.equal(orders.o1.status, 'PENDING');
});

test('every change uses a real route of the app and names its record', () => {
  const src = (f) => readFileSync(new URL(`../src/routes/${f}`, import.meta.url), 'utf8');
  const routes = { orders: src('orders.js'), jobs: src('jobs.js'), shipments: src('shipments.js'), quotes: src('quotes.js') };
  for (const [name, c] of Object.entries(CHANGES)) {
    const [, area, ...rest] = c.path.replace('/api/', '/').split('/');
    const sub = `/${rest.join('/').replace('{id}', ':id')}`;
    assert.match(routes[area], new RegExp(`router\\.${c.method.toLowerCase()}\\('${sub.replace(/[/]/g, '\\/')}'`), `${name}: ${c.method} ${c.path}`);
    assert.ok(c.say({ status: c.statuses?.[0], received_by: 'Pat' }, { orderNumber: 'SO-1', jobNumber: 'J-1', shipmentNumber: 'SH-1', quoteNumber: 'Q-1', status: 'X' }).length > 10, name);
  }
});

test('the agent hands the proposal to the robot window, and never says a change was made', async () => {
  const { app } = standIn();
  const steps = [
    { content: '', toolCalls: [{ id: 't1', name: 'propose_change', arguments: JSON.stringify({ change: 'order_status', id: 'o1', status: 'HOLD' }) }] },
    { content: 'Press Confirm to put SO-1 on hold.', toolCalls: [] },
  ];
  const ai = { toolProvider: async () => 'qwen', chatWithTools: async () => steps.shift() };
  const out = await runAgent({ messages: [{ role: 'user', content: 'put SO-1 on hold' }], app, req: fakeReq('boss', 'u-boss'), ai });
  assert.equal(out.action.type, 'confirm');
  assert.equal(out.content, 'Press Confirm to put SO-1 on hold.');

  const liar = [{ content: "I've put SO-1 on hold. It ships Friday.", toolCalls: [] }, { content: "I've put SO-1 on hold. It ships Friday.", toolCalls: [] }];
  const ai2 = { toolProvider: async () => 'qwen', chatWithTools: async () => liar.shift() };
  const out2 = await runAgent({ messages: [{ role: 'user', content: 'put SO-1 on hold' }], app, req: fakeReq('boss', 'u-boss'), ai: ai2 });
  assert.doesNotMatch(out2.content, /I've put/);
  assert.match(out2.content, /It ships Friday\. Nothing was changed\./);
  assert.equal(CLAIMS_CHANGED.test('Order SO-1 is on HOLD.'), false);
  assert.match(agentSystemPrompt('x'), /never say a change is done/);
  assert.match(agentSystemPrompt('x'), /You change nothing yourself/);
});

test('the robot window shows Confirm and Cancel, and the confirm route logs every change', () => {
  const ui = readFileSync(new URL('../../frontend/src/components/layout/HeaderAIAssistant.jsx', import.meta.url), 'utf8');
  assert.match(ui, /CONFIRM_API = '\/api\/ai\/assistant\/confirm'/);
  assert.match(ui, /data\.type === 'confirm'/);
  assert.match(ui, /settleChange\(idx, true\)/);
  assert.match(ui, /settleChange\(idx, false\)/);
  assert.match(ui, /Cancelled\. Nothing was changed\./);
  const route = readFileSync(new URL('../src/routes/aiAssistant.js', import.meta.url), 'utf8');
  assert.match(route, /router\.post\('\/confirm'/);
  assert.match(route, /eventType: 'AI_ASSISTANT_CHANGE'/);
});

test('the robot window declares its messages before anything that reads them (the app crashed on load without this)', () => {
  const ui = readFileSync(new URL('../../frontend/src/components/layout/HeaderAIAssistant.jsx', import.meta.url), 'utf8');
  const declared = ui.indexOf('const [messages, setMessages] = useState(');
  assert.ok(declared > 0);
  // Every hook dependency list or body that names messages must come after the declaration.
  for (const m of ui.matchAll(/\[messages\]|messages\[|messages\.map/g)) assert.ok(m.index > declared, `messages used at ${m.index} before it is declared at ${declared}`);
});
