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

test('transfers name the branches by code and say how much moves', () => {
  const [t] = transferRows([{ id: 't', fromLocationId: 'x', toLocationId: 'y', fromLocation: { code: 'DTW' }, toLocation: { code: 'JKS' }, quantity: 800, catalogItem: { unit: 'LBS' }, materialCode: 'AL-6061-100' }]);
  assert.equal(t.from, 'DTW');
  assert.equal(t.to, 'JKS');
  assert.equal(t.amount, '800 LBS AL-6061-100');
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
