// The assistant opening screens for the person (owner, 2026-12-01): every screen it can open is a real
// route, a record page opens only when the person may read that record, and the agent hands the
// screen back to the robot window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import { SCREENS, RECORD_SCREENS, openScreen } from '../src/services/ai/assistantScreens.js';
import { runTool, TOOLS } from '../src/services/ai/assistantTools.js';
import { runAgent, agentSystemPrompt, statusLine } from '../src/services/ai/assistantAgent.js';

const routerSrc = readFileSync(new URL('../../frontend/src/router/AppRouter.jsx', import.meta.url), 'utf8');
const routes = new Set([...routerSrc.matchAll(/path:\s*['"]([^'"]+)['"]/g)].map((m) => `/${m[1].replace(/^\//, '')}`.replace(/\/\*$/, '')));
const asRoute = (p) => p.replace(/\{id\}/g, ':id');

test('every screen the assistant can open is a route the app has', () => {
  const missing = [...Object.values(SCREENS), ...Object.values(RECORD_SCREENS)]
    .map((s) => asRoute(s.path))
    .filter((p) => !routes.has(p) && !routes.has(p.replace(/:id$/, ':quoteId')));
  assert.deepEqual(missing, []);
});

test('the robot is offered open_screen and propose_change next to its read-only tools', () => {
  assert.deepEqual(TOOLS.map((t) => t.function.name), ['look_up', 'list_addresses', 'open_screen', 'propose_change']);
  assert.match(agentSystemPrompt('x'), /open_screen/);
  assert.equal(statusLine({ name: 'open_screen', arguments: '{}' }), 'Opening the screen…');
});

test('a record page opens only when the person may read that record', async () => {
  const reads = [];
  const canRead = (status) => async (p) => { reads.push(p); return status; };
  const ok = await openScreen({ record: 'order', id: 'abc-123' }, { canRead: canRead(200) });
  assert.deepEqual(ok.action, { type: 'navigate', path: '/orders/abc-123', label: 'Open order' });
  assert.equal(reads.at(-1), '/api/orders/abc-123');
  const no = await openScreen({ record: 'order', id: 'abc-123' }, { canRead: canRead(403) });
  assert.equal(no.action, undefined);
  assert.equal(no.refused, true);
  const gone = await openScreen({ record: 'job', id: 'zzz' }, { canRead: canRead(404) });
  assert.equal(gone.action, undefined);
  const before = reads.length;
  for (const id of ['../admin', 'a/b', '', 'x'.repeat(65), 'SO 1']) {
    const bad = await openScreen({ record: 'order', id }, { canRead: canRead(200) });
    assert.equal(bad.action, undefined, id);
  }
  assert.equal(reads.length, before, 'a bad id is never read');
});

test('a module screen opens by name; anything else is refused', async () => {
  const r = await openScreen({ screen: 'order_board' }, { canRead: async () => 200 });
  assert.deepEqual(r.action, { type: 'navigate', path: '/order-board', label: 'Order Board' });
  for (const args of [{ screen: 'https://evil.example' }, { screen: '__proto__' }, {}, { record: 'invoice', id: 'a' }]) {
    assert.equal((await openScreen(args, { canRead: async () => 200 })).action, undefined, JSON.stringify(args));
  }
});

function standIn() {
  const app = express();
  app.set('trust proxy', 1);
  const seen = [];
  app.use((req, res, next) => { seen.push({ url: req.url, auth: req.headers.authorization }); next(); });
  app.get('/api/orders/:id', (req, res) => {
    if (req.headers.authorization !== 'Bearer boss') return res.status(403).json({ error: 'Not your branch' });
    return req.params.id === 'o1' ? res.json({ id: 'o1', orderNumber: 'SO-1' }) : res.status(404).json({ error: 'Order not found' });
  });
  app.get('/api/orders', (req, res) => { res.set('X-Total-Count', '1'); res.json([{ id: 'o1', orderNumber: 'SO-1' }]); });
  return { app, seen };
}
const fakeReq = (token) => ({ headers: { authorization: `Bearer ${token}` }, ip: '10.1.2.3', id: 'r1' });
const call = (args) => ({ id: 'c1', name: 'open_screen', arguments: JSON.stringify(args) });

test('open_screen checks the record as the person asking, through the app itself', async () => {
  const { app, seen } = standIn();
  const boss = await runTool(call({ record: 'order', id: 'o1' }), { app, req: fakeReq('boss') });
  assert.equal(boss.action.path, '/orders/o1');
  assert.deepEqual(seen.at(-1), { url: '/api/orders/o1', auth: 'Bearer boss' });
  const clerk = await runTool(call({ record: 'order', id: 'o1' }), { app, req: fakeReq('clerk') });
  assert.equal(clerk.action, undefined);
  assert.equal(clerk.refused, true);
});

test('"pull up SO-1": the agent looks it up, opens it, and hands the screen to the robot window', async () => {
  const { app } = standIn();
  const steps = [
    { content: '', toolCalls: [{ id: 't1', name: 'look_up', arguments: JSON.stringify({ path: '/api/orders', params: { search: 'SO-1' } }) }] },
    { content: '', toolCalls: [{ id: 't2', name: 'open_screen', arguments: JSON.stringify({ record: 'order', id: 'o1' }) }] },
    { content: 'Opening SO-1.', toolCalls: [] },
  ];
  const ai = { toolProvider: async () => 'qwen', chatWithTools: async () => steps.shift() };
  const out = await runAgent({ messages: [{ role: 'user', content: 'pull up SO-1' }], app, req: fakeReq('boss'), ai });
  assert.equal(out.content, 'Opening SO-1.');
  assert.deepEqual(out.action, { type: 'navigate', path: '/orders/o1', label: 'Open order' });
});

test('the robot window follows the action event and keeps a link back to the screen', () => {
  const src = readFileSync(new URL('../../frontend/src/components/layout/HeaderAIAssistant.jsx', import.meta.url), 'utf8');
  assert.match(src, /eventType === 'action'/);
  assert.match(src, /data\.path\.startsWith\('\/'\) && !data\.path\.startsWith\('\/\/'\)/);
  assert.match(src, /navigate\(data\.path\)/);
  assert.match(src, /navigate\(msg\.action\.path\)/);
  const route = readFileSync(new URL('../src/routes/aiAssistant.js', import.meta.url), 'utf8');
  assert.match(route, /sendSSE\('action', answer\.action\)/);
  assert.match(route, /action: answer\.action/);
});

test('an answer that says "I opened" without opening anything is sent back once to really open it', async () => {
  const { app } = standIn();
  const seenMsgs = [];
  const steps = [
    { content: '', toolCalls: [{ id: 't1', name: 'look_up', arguments: JSON.stringify({ path: '/api/orders', params: { search: 'SO-1' } }) }] },
    { content: "I've opened SO-1 for you.", toolCalls: [] },
    { content: '', toolCalls: [{ id: 't2', name: 'open_screen', arguments: JSON.stringify({ record: 'order', id: 'o1' }) }] },
    { content: 'Opened SO-1.', toolCalls: [] },
  ];
  const ai = { toolProvider: async () => 'qwen', chatWithTools: async ({ messages }) => { seenMsgs.push(messages.at(-1)); return steps.shift(); } };
  const out = await runAgent({ messages: [{ role: 'user', content: 'pull up SO-1' }], app, req: fakeReq('boss'), ai });
  assert.deepEqual(out.action, { type: 'navigate', path: '/orders/o1', label: 'Open order' });
  assert.match(seenMsgs[2].content, /nothing was opened/);
});

test('if it still opens nothing, the answer does not claim a screen opened', async () => {
  const { app } = standIn();
  const steps = [{ content: "I've opened SO-1 for you. It is on hold.", toolCalls: [] }, { content: "I've opened SO-1 for you. It is on hold.", toolCalls: [] }];
  const ai = { toolProvider: async () => 'qwen', chatWithTools: async () => steps.shift() };
  const out = await runAgent({ messages: [{ role: 'user', content: 'pull up SO-1' }], app, req: fakeReq('boss'), ai });
  assert.equal(out.action, null);
  assert.doesNotMatch(out.content, /opened SO-1/);
  assert.match(out.content, /It is on hold\. I could not open that screen/);
});

test('answers that open nothing and say nothing of opening are left alone', async () => {
  const steps = [{ content: 'There are 54 open orders.', toolCalls: [] }];
  const ai = { toolProvider: async () => 'qwen', chatWithTools: async () => steps.shift() };
  const out = await runAgent({ messages: [{ role: 'user', content: 'how many open orders' }], ai });
  assert.equal(out.content, 'There are 54 open orders.');
});
