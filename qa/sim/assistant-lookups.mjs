// The assistant on Qwen looks records up as the person who asked (owner, 2026-12-01).
//
// Starts its own backend on the QA database with QWEN_BASE_URL pointing at a local stand-in for Qwen.
// The stand-in asks for one lookup, then answers with exactly what the lookup returned, so the test
// sees what the assistant was given for each login: the same records, limits and refusals as the
// screens. No outside service is called.
//
//   DATABASE_URL=postgresql://postgres:password@localhost:5432/steelwise_qa node qa/sim/assistant-lookups.mjs
import http from 'node:http';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { assertSafeDatabase, backendDir, QA_USERS, QA_PASSWORD, prismaClient } from './lib.mjs';

assertSafeDatabase();
const STUB_PORT = 3057;
const PORT = 3013;
const BASE = `http://127.0.0.1:${PORT}`;

// --- Qwen stand-in: OpenAI chat format with tool calls ---------------------------------------------
const hits = [];
const stub = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { /* not JSON */ }
    body.messages = Array.isArray(body.messages) ? body.messages : [];
    hits.push({ url: req.url, auth: req.headers.authorization, model: body.model, tools: (body.tools || []).map((t) => t.function.name), messages: body.messages });
    const toolResults = body.messages.filter((m) => m.role === 'tool');
    const question = body.messages.filter((m) => m.role === 'user').at(-1)?.content || '';
    let message;
    if (!toolResults.length && body.tools?.length) {
      // The question is the lookup to make: "LOOKUP <path> <json params>".
      // "ARGS <json>" passes the tool arguments as they are (group_by, sum, from, to, date_field).
      const opening = question.match(/^(OPEN|PROPOSE) (\{.*\})$/);
      if (opening) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_o', type: 'function', function: { name: opening[1] === 'OPEN' ? 'open_screen' : 'propose_change', arguments: opening[2] } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
        return;
      }
      const full = question.match(/^ARGS (\{.*\})$/);
      const [, p, params] = full ? [null, 'ARGS', null] : (question.match(/^LOOKUP (\S+)\s*(\{.*\})?$/) || []);
      const args = full ? JSON.parse(full[1]) : p ? { path: p, ...(params ? { params: JSON.parse(params) } : {}) } : { path: '/api/dashboard/kpis' };
      message = { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: p === 'LIST' ? 'list_addresses' : 'look_up', arguments: JSON.stringify(p === 'LIST' ? { prefix: JSON.parse(params).prefix } : args) } }] };
    } else {
      message = { role: 'assistant', content: `RESULT ${toolResults.map((t) => t.content).join(' | ')}` };
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: body.model, choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  });
});
await new Promise((r) => stub.listen(STUB_PORT, '127.0.0.1', r));

// --- Backend with Qwen configured ------------------------------------------------------------------
const server = spawn('node', ['src/server.js'], {
  cwd: backendDir,
  env: {
    ...process.env, DIRECT_URL: process.env.DATABASE_URL, PORT: String(PORT), LOG_REQUESTS: 'off', RATE_LIMIT_MAX: '1000000', LOGIN_RATE_LIMIT_MAX: '100000',
    JWT_SECRET: process.env.QA_JWT_SECRET || 'qa-jwt-secret-not-real-0123456789abcdef',
    QWEN_API_KEY: 'qa-not-a-real-qwen-key', QWEN_BASE_URL: `http://127.0.0.1:${STUB_PORT}/v1`, QWEN_MODEL: 'qwen-plus',
    DEEPSEEK_API_KEY: '', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', ELEVENLABS_API_KEY: '', AI_TIMEOUT_MS: '5000',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });
let up = false;
for (let i = 0; i < 60 && !up; i += 1) {
  try { up = (await fetch(`${BASE}/api/health`)).ok; } catch { /* starting */ }
  if (!up) await new Promise((r) => setTimeout(r, 500));
}
if (!up) { console.error(`The backend did not start:\n${serverLog.slice(-3000)}`); server.kill(); stub.close(); process.exit(1); }

const tokens = {};
async function login(who) {
  if (tokens[who]) return tokens[who];
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: QA_USERS[who], password: QA_PASSWORD }) });
  const b = await r.json();
  if (!b.token) throw new Error(`login ${who} failed: ${r.status}`);
  return (tokens[who] = b.token);
}
async function ask(who, question, { stream = false } = {}) {
  const r = await fetch(`${BASE}/api/ai/assistant${stream ? '/stream' : ''}`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await login(who)}` },
    body: JSON.stringify({ messages: [{ role: 'user', content: question }] }),
  });
  if (stream) return { status: r.status, text: await r.text() };
  return { status: r.status, body: await r.json().catch(() => null) };
}
async function direct(who, url) {
  const r = await fetch(`${BASE}${url}`, { headers: { authorization: `Bearer ${await login(who)}` } });
  return { status: r.status, body: await r.json().catch(() => null), total: r.headers.get('x-total-count') };
}
const resultOf = (content) => JSON.parse(String(content).replace(/^RESULT /, '').split(' | ')[0]);

const results = [];
function ok(name, pass, detail = '') {
  results.push({ name, pass: Boolean(pass), detail: pass ? '' : String(detail).slice(0, 400) });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : `  -- ${String(detail).slice(0, 400)}`}`);
}

try {
  // 1. The assistant is on Qwen and offers its two read-only tools and open_screen.
  const first = await ask('admin', 'LOOKUP /api/orders {"view":"summary"}');
  ok('the assistant answers through the Qwen address with the configured model', first.status === 200 && hits[0]?.model === 'qwen-plus' && hits[0]?.auth === 'Bearer qa-not-a-real-qwen-key', `${first.status} ${JSON.stringify(hits[0]?.model)}`);
  ok('it offers its two read-only tools, open_screen and propose_change', JSON.stringify(hits[0]?.tools) === '["look_up","list_addresses","open_screen","propose_change"]', JSON.stringify(hits[0]?.tools));
  ok('the instructions name the person asking and their role', /QA admin \(role [A-Z_]+\)/.test(hits[0]?.messages?.[0]?.content || ''), hits[0]?.messages?.[0]?.content?.slice(0, 200));

  // 2. What it reads is what the person's own screen reads: same total for the admin.
  const adminOrders = resultOf(first.body.content);
  const adminDirect = await direct('admin', '/api/orders?view=summary');
  ok('the admin\'s lookup of orders gives the same total as the orders screen', String(adminOrders.totalRecords) === adminDirect.total, `${adminOrders.totalRecords} vs ${adminDirect.total}`);
  ok('the answer says it used live records, and which kind', first.body.hasDbData === true && JSON.stringify(first.body.queryTypes) === '["orders"]', JSON.stringify(first.body));

  // 3. Branch limits hold: a branch-only seller sees their branch's total, not the company's.
  const branchAsk = resultOf((await ask('branchA', 'LOOKUP /api/orders {"view":"summary"}')).body.content);
  const branchDirect = await direct('branchA', '/api/orders?view=summary');
  ok('a branch-limited seller\'s lookup matches their own orders screen', String(branchAsk.totalRecords) === branchDirect.total, `${branchAsk.totalRecords} vs ${branchDirect.total}`);
  ok('and it is fewer than the whole company sees', Number(branchAsk.totalRecords) < Number(adminOrders.totalRecords), `${branchAsk.totalRecords} vs ${adminOrders.totalRecords}`);

  // 4. Role refusals reach the model as refusals, for every area the role is refused on its screens.
  for (const [who, url] of [['operator', '/api/invoices/aging'], ['shipping', '/api/ledger/status'], ['branchWh', '/api/invoices']]) {
    const screen = await direct(who, url);
    const viaAi = resultOf((await ask(who, `LOOKUP ${url}`)).body.content);
    if (screen.status === 403) ok(`${who} asking about ${url}: refused, as on the screen`, viaAi.notAllowed === true && viaAi.reason === screen.body.error, JSON.stringify(viaAi));
    else ok(`${who} asking about ${url}: gets what the screen gets (${screen.status})`, !viaAi.notAllowed, JSON.stringify(viaAi).slice(0, 200));
  }

  // 5. Stock cost stays with the roles that manage it (stockCostGuard): nothing the screen hides leaks.
  const pieceScreen = await direct('csr', '/api/coils?limit=3');
  const pieceAi = resultOf((await ask('csr', 'LOOKUP /api/coils {"limit":"3"}')).body.content);
  const costKeys = (o) => Object.keys(o || {}).filter((k) => /cost/i.test(k));
  ok('stock cost fields a clerk\'s screen does not get, the assistant does not get either', costKeys(pieceAi.records?.[0]).every((k) => k in (pieceScreen.body?.[0] || {})), `${costKeys(pieceAi.records?.[0])}`);

  // 6. Blocked addresses never run; the address list comes from the real routes.
  const blocked = resultOf((await ask('admin', 'LOOKUP /api/auth/me')).body.content);
  ok('the assistant cannot read sign-in addresses', /does not look up/.test(blocked.error || ''), JSON.stringify(blocked));
  const listed = resultOf((await ask('admin', 'LOOKUP LIST {"prefix":"/api/safety"}')).body.content);
  ok('list_addresses gives the real safety addresses', Array.isArray(listed.addresses) && listed.addresses.includes('/api/safety/incidents'), JSON.stringify(listed).slice(0, 300));

  // 7. Customer logins cannot use the staff assistant at all.
  const cust = await ask('custA', 'LOOKUP /api/orders');
  ok('a customer login cannot use the staff assistant', cust.status === 403, `${cust.status} ${JSON.stringify(cust.body)}`);

  // 8. The streaming version (what the robot uses): status lines, then the answer, then done.
  const s = await ask('admin', 'LOOKUP /api/jobs/overview', { stream: true });
  ok('the robot\'s stream shows a status line, the answer and done', s.status === 200 && /event: status\ndata: \{"text":"Checking jobs…"\}/.test(s.text) && /event: delta/.test(s.text) && /event: done/.test(s.text), s.text.slice(0, 400));

  // 9. Every question leaves one audit line naming the areas read, not the question.
  const prisma = prismaClient();
  const audit = await prisma.auditLog.findMany({ where: { eventType: 'AI_ASSISTANT_ASKED' }, orderBy: { timestamp: 'desc' }, take: 1 });
  await prisma.$disconnect();
  ok('the audit line names the areas read and how many lookups, without the question', audit[0]?.details?.mode === 'lookups' && JSON.stringify(audit[0]?.details?.recordKinds) === '["jobs"]' && !JSON.stringify(audit[0]).includes('LOOKUP'), JSON.stringify(audit[0]?.details));

  // 10. Every address in the guide answers for the admin, and any total the assistant is given is the
  // same total the screen's own request reports.
  const { ADDRESS_GUIDE } = await import('../../src/backend/src/services/ai/assistantAgent.js');
  const guidePaths = [...new Set(ADDRESS_GUIDE.match(/\/api\/[a-z0-9\-/]+/gi))].filter((p) => !p.includes('{') && !/\/$/.test(p));
  const broken = [];
  const wrongTotals = [];
  for (const p of guidePaths) {
    if (['/api/production-quality', '/api/supplier-quality', '/api/customer-quality', '/api/safety', '/api/maintenance', '/api/assets', '/api/executive', '/api/ops-cockpit'].includes(p)) continue; // list_addresses prefixes
    const got = resultOf((await ask('admin', `LOOKUP ${p}`)).body.content);
    if (got.error || got.notFound) { broken.push(`${p}: ${got.error || got.reason}`); continue; }
    const screen = await direct('admin', `${p}?limit=100`);
    const screenTotal = screen.total ?? screen.body?.meta?.total ?? screen.body?.total;
    if (screenTotal !== undefined && screenTotal !== null && String(got.totalRecords ?? got.total ?? got.meta?.total) !== String(screenTotal)) wrongTotals.push(`${p}: ${got.totalRecords ?? got.total} vs ${screenTotal}`);
  }
  ok(`every address in the guide answers (${guidePaths.length} checked)`, broken.length === 0, broken.join('; '));
  ok('every total the assistant is given matches the screen\'s own count', wrongTotals.length === 0, wrongTotals.join('; '));
  const confirmed = resultOf((await ask('admin', 'LOOKUP /api/orders {"status":"CONFIRMED"}')).body.content);
  const confirmedScreen = await direct('admin', '/api/orders?status=CONFIRMED&limit=100');
  ok('a status filter gives the full count of that status, not one page', String(confirmed.totalRecords) === confirmedScreen.total, `${confirmed.totalRecords} vs ${confirmedScreen.total}`);

  // 10b. The field names the guide gives are the real ones: customers on orders, money and dates on invoices, aging buckets.
  const byCustomer = resultOf((await ask('admin', 'ARGS {"path":"/api/orders","group_by":"buyer.name"}')).body.content);
  const ordersScreen = await direct('admin', '/api/orders?limit=100');
  ok('top customers by orders group on the real customer field, with every order counted', !byCustomer.error && byCustomer.groups?.length > 1 && byCustomer.groups[0].value !== '(none)' && String(byCustomer.counted) === ordersScreen.total, JSON.stringify(byCustomer).slice(0, 300));
  const sales = resultOf((await ask('admin', 'ARGS {"path":"/api/invoices","sum":"totalAmount","from":"2000-01-01","to":"2999-12-31","date_field":"invoiceDate"}')).body.content);
  ok('sales in a period sum the real invoice amount by invoice date', !sales.error && sales.dateField === 'invoiceDate' && sales.counted > 0 && sales.sum > 0, JSON.stringify(sales).slice(0, 300));
  const wrong = resultOf((await ask('admin', 'ARGS {"path":"/api/orders","group_by":"customerName"}')).body.content);
  ok('a field the records lack is refused with the real fields instead of "(none)"', /customerName/.test(wrong.error || '') && (wrong.fieldsAvailable || []).includes('buyer.name'), JSON.stringify(wrong).slice(0, 300));
  const aging = await direct('admin', '/api/invoices/aging');
  const agingRow = (aging.body?.customers || [])[0] || {};
  ok('the aging buckets the guide calls past due exist on the aging screen', ['notDue', 'days1to30', 'days31to60', 'days61to90', 'over90'].every((k) => k in agingRow), Object.keys(agingRow).join(','));

  // 10c. Open orders: several statuses in one filter are counted one by one and added, never the whole list.
  const open = resultOf((await ask('admin', 'ARGS {"path":"/api/orders","params":{"status":"PENDING,CONFIRMED,PARTIAL,HOLD"}}')).body.content);
  let openScreen = 0;
  for (const st of ['PENDING', 'CONFIRMED', 'PARTIAL', 'HOLD']) openScreen += Number((await direct('admin', `/api/orders?status=${st}&limit=100`)).total || 0);
  const allScreen = Number((await direct('admin', '/api/orders?limit=100')).total);
  ok('open orders asked as several statuses at once give the sum of each status screen, not every order', open.totalRecords === openScreen && openScreen < allScreen, `${JSON.stringify(open).slice(0, 300)} vs ${openScreen} of ${allScreen}`);

  // 10d. Opening screens: a record page opens only for someone who may read it; a module screen by name.
  // An order at another branch than the branch-limited seller's, read from the database: the first page of the
  // order list can be all the seller's own branch once the simulation cycles have added orders (gate, 2026-12-07).
  const adminList = (await direct('admin', '/api/orders?limit=100')).body || [];
  const odb = prismaClient();
  const sellerBranch = (await odb.user.findFirst({ where: { email: QA_USERS.branchA }, select: { userLocations: { select: { locationId: true } }, homeLocationId: true } })) || {};
  const sellerBranches = [...(sellerBranch.userLocations || []).map((l) => l.locationId), sellerBranch.homeLocationId].filter(Boolean);
  const branchIds = new Set(((await direct('branchA', '/api/orders?limit=100')).body || []).map((o) => o.id));
  const otherBranch = adminList.find((o) => !branchIds.has(o.id)) || await odb.order.findFirst({ where: { locationId: { notIn: sellerBranches, not: null } }, orderBy: { createdAt: 'desc' }, select: { id: true } });
  await odb.$disconnect();
  const openAdmin = await ask('admin', `OPEN ${JSON.stringify({ record: 'order', id: otherBranch?.id })}`);
  ok('"pull up" an order opens its page for someone who may read it', openAdmin.body?.action?.path === `/orders/${otherBranch?.id}`, JSON.stringify(openAdmin.body).slice(0, 300));
  const openBranch = await ask('branchA', `OPEN ${JSON.stringify({ record: 'order', id: otherBranch?.id })}`);
  ok('a branch-limited seller cannot open another branch\'s order', otherBranch && !openBranch.body?.action, JSON.stringify(openBranch.body).slice(0, 300));
  const openBoard = await ask('branchA', 'OPEN {"screen":"order_board"}');
  ok('a module screen opens by name', openBoard.body?.action?.path === '/order-board', JSON.stringify(openBoard.body).slice(0, 300));

  // 10e. A job found by its number, even the oldest one, past the first page of a list with no search filter.
  // The jobs list has no search filter; its oldest job sits past the 20 records a plain lookup shows.
  const jobsScreen = await direct('admin', '/api/jobs?limit=100');
  const jobTotal = Number(jobsScreen.total);
  const oldest = (jobsScreen.body || []).at(-1)?.jobNumber;
  const found = resultOf((await ask('admin', `ARGS ${JSON.stringify({ path: '/api/jobs', params: { search: oldest } })}`)).body.content);
  ok('the oldest job is found by its number, past the records a plain lookup shows', Boolean(oldest) && jobTotal > 20 && found.records?.some((j) => j.jobNumber === oldest), `${oldest} of ${jobTotal}: ${JSON.stringify(found).slice(0, 300)}`);

  // 10f. Changes: proposed by the assistant, made only on Confirm, through the app's own route as the person.
  const confirmAs = async (who, token) => {
    const r = await fetch(`${BASE}/api/ai/assistant/confirm`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await login(who)}` }, body: JSON.stringify({ token }) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const pdb = prismaClient();
  const target = (adminList || []).find((o) => o.status === 'CONFIRMED' && o.orderType === 'SO');
  const proposed = await ask('admin', `PROPOSE ${JSON.stringify({ change: 'order_status', id: target?.id, status: 'HOLD' })}`);
  const stillConfirmed = (await pdb.order.findUnique({ where: { id: target.id }, select: { status: true } })).status;
  ok('proposing a change changes nothing and gives a Confirm card', proposed.body?.action?.type === 'confirm' && stillConfirmed === 'CONFIRMED' && /Put on hold order/.test(proposed.body.action.summary), `${stillConfirmed} ${JSON.stringify(proposed.body).slice(0, 300)}`);
  const otherConfirms = await confirmAs('operator', proposed.body?.action?.token);
  ok('someone else cannot press Confirm on it', otherConfirms.status === 403 || otherConfirms.status === 401, JSON.stringify(otherConfirms));
  const done = await confirmAs('admin', proposed.body?.action?.token);
  const nowHeld = (await pdb.order.findUnique({ where: { id: target.id }, select: { status: true } })).status;
  const trail = await pdb.auditLog.findMany({ where: { OR: [{ eventType: 'ORDER_STATUS_CHANGED', resourceId: target.id }, { eventType: 'AI_ASSISTANT_CHANGE' }] }, orderBy: { timestamp: 'desc' }, take: 2 });
  ok('Confirm puts the order on hold through the orders route, with both audit rows', done.status === 200 && done.body?.ok && nowHeld === 'HOLD' && trail.some((t) => t.eventType === 'ORDER_STATUS_CHANGED') && trail.some((t) => t.eventType === 'AI_ASSISTANT_CHANGE' && t.details?.outcome === 'DONE'), `${nowHeld} ${JSON.stringify(done)} ${JSON.stringify(trail.map((t) => t.eventType))}`);
  const twice = await confirmAs('admin', proposed.body?.action?.token);
  ok('pressing Confirm again changes nothing', twice.status === 409 && !twice.body?.ok, JSON.stringify(twice));
  const opProposal = await ask('operator', `PROPOSE ${JSON.stringify({ change: 'order_status', id: target.id, status: 'CONFIRMED' })}`);
  const opConfirm = opProposal.body?.action?.token ? await confirmAs('operator', opProposal.body.action.token) : { status: 0, body: { refusedEarly: true, text: opProposal.body?.content } };
  const afterOp = (await pdb.order.findUnique({ where: { id: target.id }, select: { status: true } })).status;
  ok('a role the orders screen refuses cannot change the order through the assistant', afterOp === 'HOLD' && !opConfirm.body?.ok, `${afterOp} ${JSON.stringify(opConfirm).slice(0, 300)}`);
  const back = await ask('admin', `PROPOSE ${JSON.stringify({ change: 'order_status', id: target.id, status: 'CONFIRMED' })}`);
  const restored = back.body?.action?.token ? await confirmAs('admin', back.body.action.token) : null;
  const finalStatus = (await pdb.order.findUnique({ where: { id: target.id }, select: { status: true } })).status;
  ok('the order goes back to confirmed the same way', restored?.body?.ok && finalStatus === 'CONFIRMED', `${finalStatus} ${JSON.stringify(restored)}`);
  await pdb.$disconnect();

  // 11. A provider failure is a plain error, not the provider's words.
  stub.removeAllListeners('request');
  stub.on('request', (req, res) => { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'internal detail sk-SECRET' } })); });
  const down = await ask('admin', 'hello');
  ok('when Qwen fails the person gets a plain 502 with nothing from the provider', down.status === 502 && !/SECRET|internal detail/.test(JSON.stringify(down.body)), `${down.status} ${JSON.stringify(down.body)}`);
} catch (e) {
  ok('the scenario ran to the end', false, `${e.stack}\n${serverLog.slice(-6000)}`);
} finally {
  server.kill();
  stub.close();
}

const passed = results.filter((r) => r.pass).length;
const out = path.resolve(backendDir, '../../qa/results/assistant-lookups.json');
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ ranAt: new Date().toISOString(), passed, failed: results.length - passed, results }, null, 2)}\n`);
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
