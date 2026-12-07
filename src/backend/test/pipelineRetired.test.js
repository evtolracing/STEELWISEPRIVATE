// D-049: the demo-era pipeline orchestrator and "AI decision engine" (src/pipeline, /api/v1/pipeline) are gone.
// They made up packages, carriers, freight rates, tracking numbers and invoices inside a JSON blob that no screen
// read, beside the real quotes, orders, jobs, shipments and invoices. Nothing real used them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PERMISSION_SET, RETIRED, CATALOG_VERSION, permissionFor } from '../src/lib/permissionCatalog.js';
import { ASK_ONLY_PREFIXES, apiRoleDenial } from '../src/lib/roleAccess.js';
import { storedRole, catalogMark } from '../src/lib/roleStore.js';
import { seedSql } from '../scripts/permission-defaults.js';
import * as store from '../src/routes/orderHubStore.js';

const src = (p) => new URL(`../src/${p}`, import.meta.url);

test('the pipeline module and its routes are gone and nothing mounts them', () => {
  assert.equal(fs.existsSync(src('pipeline')), false);
  assert.equal(fs.existsSync(src('routes/pipelineRoutes.js')), false);
  const app = fs.readFileSync(src('app.js'), 'utf8');
  assert.ok(!/pipeline/i.test(app.match(/^import .*$/gm).join('\n')), 'app.js imports no pipeline code');
  assert.ok(!app.includes("'/api/v1/pipeline'"), 'app.js mounts nothing at /api/v1/pipeline');
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : e.name.endsWith('.js') ? [`${dir}/${e.name}`] : []));
  for (const f of files(new URL('../src', import.meta.url).pathname)) {
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(!/from ['"][./]+(pipeline\/|routes\/pipelineRoutes)/.test(text), `${f} imports the removed pipeline`);
  }
});

test('no access rule speaks for the removed pipeline', () => {
  assert.ok(!ASK_ONLY_PREFIXES.some((p) => p.includes('/pipeline')));
  // The address now answers 404 from the server; the gate no longer has a rule naming it as the pipeline.
  assert.equal(permissionFor('/api/v1/pipeline/simulate', 'POST'), permissionFor('/api/v1/pipeline-x/simulate', 'POST'));
  assert.equal(apiRoleDenial({ role: 'CSR' }, '/api/v1/ingest/email-rfq', 'POST'), null, 'order intake stays with sales');
  assert.notEqual(apiRoleDenial({ role: 'OPERATOR_SAW' }, '/api/v1/ingest/email-rfq', 'POST'), null);
});

test('sales:ask, the what-if on the pipeline, is retired from the catalog in version 5', () => {
  assert.equal(RETIRED['sales:ask'], 5);
  assert.ok(CATALOG_VERSION >= 5);
  assert.equal(PERMISSION_SET.has('sales:ask'), false);
});

test('a role saved with sales:ask reads without it, so it can be saved again', () => {
  const read = storedRole({ id: 'r', name: 'CSR', isSystem: true, grants: ['sales:view', 'sales:ask', 'quotes:create', catalogMark(4)] });
  assert.ok(!read.grants.includes('sales:ask'));
  assert.ok(read.grants.includes('sales:view') && read.grants.includes('quotes:create'));
  const old = storedRole({ id: 'a', name: 'AUDITOR', isSystem: true, grants: ['sales:ask', 'orders:view'] });
  assert.ok(!old.grants.includes('sales:ask'));
});

test('database update 19 still reads as it was written; a seed for today has no sales:ask', () => {
  assert.ok(seedSql(1).includes('"sales:delete","sales:ask"'));
  assert.ok(seedSql(1).includes(`'AUDITOR', 'Auditor', '[]'::jsonb, '["sales:ask",`));
  assert.ok(!seedSql(CATALOG_VERSION).includes('sales:ask'));
});

test('the order hub store keeps no helpers that only the pipeline called', () => {
  for (const name of ['listContacts', 'updateQuote', 'updateJobStatus']) assert.equal(store[name], undefined, name);
  for (const name of ['findContactByEmail', 'acceptQuote', 'planOrder', 'saveJob']) assert.equal(typeof store[name], 'function', name);
});
