// Nothing a viewer sees is invented or says demo (2026-12-01, before the Dec 3 showing): the My Dashboard
// widgets read the server and show nothing rather than made-up rows, the store opens on a real customer,
// the old sample screens are gone, and the starter data carries plausible names.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recipeHealth, bomHealthRows, slaRiskRows, transferRows, shippingPanel } from '../../frontend/src/dashboard/widgetData.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const front = (rel) => path.join(here, '../../frontend/src', rel);
const back = (rel) => path.join(here, '..', rel);
const read = (file) => fs.readFileSync(file, 'utf8');

test('an empty or failed widget answer is an empty list, never invented rows', () => {
  for (const nothing of [null, undefined, {}, []]) {
    assert.deepEqual(slaRiskRows(nothing), []);
    assert.deepEqual(transferRows(nothing), []);
    assert.deepEqual(bomHealthRows(nothing), []);
    assert.deepEqual(shippingPanel(nothing, nothing).shipments, []);
  }
});

test('SLA risk: the server grades become hot, at risk and safe, and an unknown customer shows the order number', () => {
  const rows = slaRiskRows({ jobs: [
    { id: 'a', riskLevel: 'OVERDUE', hoursRemaining: -2, customerName: 'Unknown', orderNumber: 'SO-24101' },
    { id: 'b', riskLevel: 'CRITICAL', hoursRemaining: 1, customerName: 'Maumee Valley Manufacturing' },
    { id: 'c', riskLevel: 'HIGH', hoursRemaining: 6 },
    { id: 'd', riskLevel: 'LOW', hoursRemaining: 40 },
  ] });
  assert.deepEqual(rows.map((r) => r.risk), ['HOT', 'HOT', 'AT_RISK', 'SAFE']);
  assert.equal(rows[0].customerName, 'SO-24101');
  assert.equal(rows[0].hoursUntilDue, -2);
  assert.equal(rows[1].customerName, 'Maumee Valley Manufacturing');
});

test('the dashboard transfers are the real transfers: number, branch codes, items and a plain status', () => {
  const real = { id: 't', transferNumber: 'TRF-000012', status: 'SHIPPED', fromLocationId: 'x', toLocationId: 'y', fromLocation: { code: 'CT' }, toLocation: { code: 'JX' }, lines: [{ id: 'a' }, { id: 'b' }] };
  const [t] = transferRows({ data: [real], meta: { total: 1 } });
  assert.equal(t.from, 'CT');
  assert.equal(t.to, 'JX');
  assert.equal(t.amount, 'TRF-000012 • 2 items');
  assert.equal(t.statusLabel, 'On its way');
  assert.equal(transferRows([{ ...real, status: 'RECEIVED', lines: [{ id: 'a' }] }])[0].amount, 'TRF-000012 • 1 item');
  assert.equal(transferRows([{ ...real, status: 'RECEIVED' }])[0].statusLabel, 'Received');
});

test('no screen reads the retired second stock list, and its address answers 410 for every method (B-009)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const url = await import('node:url');
  const here = path.dirname(url.fileURLToPath(import.meta.url));
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(js|jsx)$/.test(e.name) ? [path.join(dir, e.name)] : []));
  const readers = walk(path.join(here, '..', '..', 'frontend', 'src')).filter((f) => /v1\/inventory/.test(fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')));
  assert.deepEqual(readers.map((f) => path.basename(f)), []);
  const { default: router } = await import('../src/routes/inventoryV1.js');
  for (const [method, p] of [['GET', '/'], ['GET', '/transfers'], ['GET', '/summary'], ['POST', '/adjust'], ['PUT', '/INV-1'], ['DELETE', '/INV-1']]) {
    let status; let body;
    const res = { status(s) { status = s; return this; }, json(b) { body = b; return this; } };
    await new Promise((done) => { router.handle({ method, url: p, path: p, headers: {} }, Object.assign(res, { end: done, json(b) { body = b; done(); return this; } }), done); });
    assert.equal(status, 410, `${method} ${p}`);
    assert.equal(body.code, 'RETIRED');
    assert.match(body.error, /\/api\//);
  }
});

test('BOM health lists what a recipe is missing, unfinished first, retired ones left out', () => {
  assert.deepEqual(recipeHealth({ id: 'r', name: 'Saw cut', workCenter: 'SAW', pricePerUnit: 4, runMinutesPerUnit: 2, applicableMaterials: ['A36'] }).warnings, []);
  assert.deepEqual(recipeHealth({ id: 'r', code: 'X', pricePerUnit: 0 }).warnings, ['work center', 'price', 'run time', 'materials']);
  const rows = bomHealthRows({ data: [
    { id: '1', name: 'B ready', workCenter: 'SAW', pricePerUnit: 1, runMinutesPerUnit: 1, applicableMaterials: ['A36'], status: 'ACTIVE' },
    { id: '2', name: 'A unfinished', status: 'DRAFT' },
    { id: '3', name: 'Old', status: 'DEPRECATED' },
  ] });
  assert.deepEqual(rows.map((r) => r.id), ['2', '1']);
});

test('the widgets carry no made-up fallback and the mock file is gone', () => {
  const widgets = read(front('dashboard/widgets/index.jsx'));
  assert.doesNotMatch(widgets, /getMock|mockDashboardData/);
  assert.equal(fs.existsSync(front('services/mockDashboardData.js')), false);
  // Every widget the engine renders is loaded from the server, BOM health included.
  const engine = read(front('dashboard/DashboardEngine.jsx'));
  assert.match(engine, /loadBomQuality\(\)/);
});

test('the store and the account pages never open on a hardcoded customer', () => {
  const session = read(front('contexts/CustomerSessionContext.jsx'));
  assert.doesNotMatch(session, /customerId: 'ACME'|Acme Manufacturing/);
  assert.match(session, /getDefaultAccount/);
  const account = read(front('services/customerAccountApi.js'));
  assert.doesNotMatch(account, /DEFAULT_ACCOUNT = 'ACME'/);
  assert.match(account, /enterprise\/default-account/);
  assert.doesNotMatch(read(front('services/intakeCustomersApi.js')), /MOCK_CUSTOMERS|USE_MOCK/);
  assert.match(read(back('src/routes/portal.js')), /enterpriseRouter\.get\('\/default-account'/);
});

test('the old sample screens redirect to the live ones and their files are gone', () => {
  const router = read(front('router/AppRouter.jsx'));
  for (const [from, to] of [['qaqc', '/qc'], ['qaqc/test-entry', '/qc'], ['logistics/route-optimization', '/freight/planner'], ['logistics/tracking', '/freight/tracking'], ['logistics/dispatch', '/freight/planner'], ['boms', '/bom'], ['pos', '/pos/retail']]) {
    assert.ok(router.includes(`{ path: '${from}', element: <Navigate to="${to}" replace />`), `${from} -> ${to}`);
  }
  assert.doesNotMatch(router, /<SampleScreen what="Provenance lookup"/);
  for (const gone of ['pages/POSPage.jsx', 'pages/QAQC', 'screens', 'apps/boms', 'components/demo', 'contexts/DemoContext.jsx', 'components/pos/screens']) {
    assert.equal(fs.existsSync(front(gone)), false, gone);
  }
  assert.doesNotMatch(read(front('pages/Provenance/ProvenanceLookupPage.jsx')), /DEMO_MODE|mockProvenance|Acme/);
  assert.doesNotMatch(read(front('hooks/useAuth.jsx')), /DEMO_MODE|demo-token/);
  assert.doesNotMatch(read(front('components/layout/AppLayout.jsx')), /Demo/);
});

test('the starter data carries no demo or Acme names a viewer could see', () => {
  const files = [...fs.readdirSync(back('src/seeds/demo')).map((f) => back(`src/seeds/demo/${f}`)), back('prisma/seed.js')];
  // Record ids (DEMO-JOB-001 and the like) are not shown; codes, names, numbers and e-mails are.
  const shown = /'(?:STEELWISE-DEMO|DEMO-(?:JAX|DET|KZO|GR|SAW-\d\d|SHEAR-\d\d|ROUTER-\d\d|[LRH]-\d{4})|SO-DEMO-\d+|J-DEMO-\d+)'|SteelWise Demo|Acme|ACME|acme|csr\.steelwise\.demo|example\.com|'demo'/;
  for (const f of files) {
    const hit = read(f).split('\n').find((line) => shown.test(line));
    assert.equal(hit, undefined, `${path.basename(f)}: ${hit}`);
  }
});

test('the rename file for a database loaded with the old starter data has a matching undo', () => {
  const fwd = read(back('prisma/data-pack/rename-seed-names.sql'));
  const rev = read(back('prisma/data-pack/rename-seed-names-reverse.sql'));
  for (const pair of ["('org', 'STEELWISE-DEMO', 'GLSS')", "('loc', 'DEMO-JAX', 'JKS')", "('wc', 'DEMO-SAW-01', 'JKS-SAW-01')", "('job', 'J-DEMO-010', 'J-24110')"]) {
    assert.ok(fwd.includes(pair) && rev.includes(pair), pair);
  }
  // Forward renames old to new where the new value is free; the undo goes the other way.
  assert.match(fwd, /SET "code" = r\.new_value[\s\S]*?x\."code" = r\.new_value/);
  assert.match(rev, /SET "code" = r\.old_value[\s\S]*?x\."code" = r\.old_value/);
});

const qaDb = /localhost.*qa|127\.0\.0\.1.*qa/.test(process.env.DATABASE_URL || '');
test('the default account is a real active customer, or the login\'s own', { skip: !qaDb && 'needs a local QA database' }, async () => {
  const { defaultAccount } = await import('../src/services/portalService.js');
  const { default: prisma } = await import('../src/lib/db.js');
  const staff = await defaultAccount();
  assert.ok(staff?.id, 'a customer is named');
  const org = await prisma.organization.findUnique({ where: { id: staff.id } });
  assert.equal(org.isActive, true);
  assert.ok(['OEM', 'FABRICATOR', 'DISTRIBUTOR'].includes(org.type));
  assert.doesNotMatch(org.name, /acme|demo/i);
  const other = await prisma.organization.findFirst({ where: { type: 'FABRICATOR', id: { not: staff.id } } });
  assert.equal((await defaultAccount(other.id)).id, other.id);
  await prisma.$disconnect();
});
