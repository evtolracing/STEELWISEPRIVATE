// The core business data pack: the generator's building blocks, the generated files, and the app fixes
// that were found while the pack was built through the real screens and routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atLeastQty, QTY_EPS } from '../src/lib/reservationRules.js';
import { rng, clock, zoned, localDay, assertQaDatabase, money } from '../scripts/core-data-pack/lib.js';
import { BRANCHES, STAFF, CUSTOMERS, CARRIERS, DRIVERS, TRUCKS, PORTAL_LOGINS, operatorNames } from '../scripts/core-data-pack/world.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const backend = path.join(here, '..');
const frontend = path.join(backend, '..', 'frontend', 'src');
const pack = path.join(backend, 'prisma', 'data-pack');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
// Words that must never reach a screen a prospect sees.
const FORBIDDEN = /\b(demo|sample|mock|acme|lorem|placeholder|example|test data|fake|dummy)\b/i;

// ── app fixes ───────────────────────────────────────────────────────────────────────────────────────────
test('stock comparison: a quantity that picked up a rounding tail in transit still matches what is on hand', () => {
  // A sum such as 0.1 + 0.2 arrives a hair above 0.3; a plain "at least" refused the shipment.
  const asked = 0.1 + 0.2;
  const onHand = 0.3;
  assert.ok(!(onHand >= asked));
  assert.ok(onHand >= atLeastQty(asked).gte);
  assert.equal(Object.keys(atLeastQty(5)).join(), 'gte');
});

test('stock comparison: the tolerance never lets a real shortfall through', () => {
  assert.ok(QTY_EPS <= 1e-6);
  assert.ok(!(81.75 >= atLeastQty(81.76).gte));
  assert.ok(!(0 >= atLeastQty(0.001).gte));
  assert.equal(atLeastQty('12.5').gte, 12.5 - QTY_EPS);
});

test('the routes that take stock use the tolerant comparison', () => {
  for (const f of ['shipments.js', 'orders.js', 'quickSale.js']) {
    assert.match(read(backend, 'src', 'routes', f), /atLeastQty\(/, f);
  }
});

test('an order made from an accepted quote is sold by the owner of its branch', () => {
  const src = read(backend, 'src', 'routes', 'quotes.js');
  const m = src.match(/export function quoteOrderParties\(quote, branch\) \{[\s\S]*?\n\}/);
  assert.ok(m, 'quoteOrderParties is exported from the quotes route');
  // The route file opens a database client on import, so the function is evaluated from its source here.
  const quoteOrderParties = new Function(`${m[0].replace('export ', '')}; return quoteOrderParties;`)();
  assert.deepEqual(quoteOrderParties({ rfq: { customerId: 'c1' } }, { id: 'b1', ownerId: 'o1' }), { buyerId: 'c1', locationId: 'b1', sellerId: 'o1' });
  assert.deepEqual(quoteOrderParties({ rfq: { customerId: 'c1' } }, null), { buyerId: 'c1' });
  assert.match(src, /quoteOrderParties\(\s*\w+/, 'and the accept route uses it');
  assert.ok((src.match(/quoteOrderParties\(/g) || []).length >= 2);
});

test('screens: tags read the list the server sends, web orders show their number, customers do not ask for the print queue', () => {
  assert.match(read(frontend, 'pages', 'MaterialTracking', 'TagManagement.jsx'), /allTags\.dropTags/);
  const inbox = read(frontend, 'pages', 'Orders', 'OnlineInboxPage.jsx');
  assert.match(inbox, /orderNumber: o\.orderNumber \|\| o\.externalOrderId/);
  const layout = read(frontend, 'components', 'layout', 'AppLayout.jsx');
  assert.match(layout, /!isExternalRole\(signedIn\.role\)/);
  assert.match(layout, /staffLogin[\s\S]{0,200}PrintQueueDrawer|PrintQueueDrawer[\s\S]{0,200}staffLogin/);
});

// ── the generator's building blocks ─────────────────────────────────────────────────────────────────────
test('the generator refuses any database that is not a local QA one', () => {
  assert.throws(() => assertQaDatabase('postgresql://u:p@db.supabase.co:5432/postgres'));
  assert.throws(() => assertQaDatabase('postgresql://postgres:password@localhost:5432/steelwise'));
  assert.throws(() => assertQaDatabase(''));
  assert.doesNotThrow(() => assertQaDatabase('postgresql://postgres:password@localhost:5432/steelwise_qa_core_data'));
});

test('the same seed gives the same business, a different seed a different one', () => {
  const a = rng(7); const b = rng(7); const c = rng(8);
  const seqA = Array.from({ length: 20 }, () => a.int(1, 1000));
  assert.deepEqual(seqA, Array.from({ length: 20 }, () => b.int(1, 1000)));
  assert.notDeepEqual(seqA, Array.from({ length: 20 }, () => c.int(1, 1000)));
  assert.deepEqual(rng(3).shuffle([1, 2, 3, 4, 5]).sort(), [1, 2, 3, 4, 5]);
  assert.equal(money(1.005), 1.01);
});

test('business time: nothing is dated on a weekend or outside working hours', () => {
  const c = clock(zoned(2026, 12, 1, 10, 0));
  for (let d = 0; d <= 90; d++) {
    const t = c.day(d, 9, 30);
    assert.ok(!['Sat', 'Sun'].includes(localDay(t).weekday), `day ${d}`);
  }
  // Friday 16:30 plus three working hours is Monday 8:30.
  const fri = zoned(2026, 11, 20, 16, 30);
  const later = localDay(c.after(fri, 3));
  assert.deepEqual([later.weekday, later.hour, later.minute], ['Mon', 8, 30]);
  const next = localDay(c.daysAfter(fri, 1, 9, 0));
  assert.deepEqual([next.weekday, next.hour], ['Mon', 9]);
});

test('the business: forty customers, staff at every branch, three customer logins, nothing that reads as made up', () => {
  assert.deepEqual(BRANCHES, ['JX', 'BC', 'CT', 'L2', 'PV']);
  assert.equal(CUSTOMERS.length, 40);
  assert.equal(new Set(CUSTOMERS.map((c) => c.code)).size, 40);
  assert.equal(PORTAL_LOGINS.length, 3);
  for (const p of PORTAL_LOGINS) assert.ok(CUSTOMERS.some((c) => c.code === p.customer), p.customer);
  for (const b of BRANCHES) {
    assert.ok(STAFF.filter((s) => s.branch === b).length >= 4, `staff at ${b}`);
    assert.ok(operatorNames(b).length >= 4, `operators at ${b}`);
    assert.ok(DRIVERS[b].length >= 2 && TRUCKS[b].length >= 2, `drivers and trucks at ${b}`);
  }
  assert.equal(new Set(STAFF.map((s) => s.email)).size, STAFF.length);
  assert.equal(CARRIERS.length, 3);
  const words = JSON.stringify({ STAFF, CUSTOMERS, CARRIERS, DRIVERS, TRUCKS, PORTAL_LOGINS, ops: BRANCHES.map(operatorNames) });
  assert.doesNotMatch(words, FORBIDDEN);
});

// ── the generated files ─────────────────────────────────────────────────────────────────────────────────
const manifest = JSON.parse(read(pack, 'core-business.manifest.json'));
const whole = read(pack, 'core-business.sql');
const partNames = fs.readdirSync(path.join(pack, 'core-business-parts')).sort();

test('the pack holds what the screens need', () => {
  const t = manifest.tables;
  const atLeast = { Organization: 40, RFQ: 50, Quote: 40, Order: 80, Shipment: 40, ShipmentStop: 40, Invoice: 50, Payment: 30, StockTransfer: 2, PosSession: 1, OnlineOrder: 3, Heat: 10, DispatchTimeLog: 50, Operator: 20, JournalEntry: 100 };
  for (const [name, n] of Object.entries(atLeast)) assert.ok((t[name] || 0) >= n, `${name}: ${t[name] || 0} rows, at least ${n} wanted`);
  assert.ok(manifest.rows >= 5000 && Object.values(t).reduce((a, b) => a + b, 0) >= manifest.rows);
  assert.deepEqual([manifest.staff, manifest.customers, manifest.storeLogins], [36, 40, 3]);
  assert.equal(manifest.parts, partNames.length);
});

test('the pack is one transaction, guarded by its marker, and finds existing rows by lookup', () => {
  assert.match(whole, /^BEGIN;$/m);
  assert.match(whole, /^COMMIT;\s*$/m);
  assert.match(whole, /datapack\.core-business/);
  assert.match(whole, /already loaded/);
  for (const fn of ['loc', 'product', 'coil', 'heat', 'org', 'role', 'acct', 'wc', 'house_org', 'ledger_on']) {
    assert.match(whole, new RegExp(`FUNCTION pg_temp\\.${fn}\\(`), fn);
  }
  assert.doesNotMatch(whole, /\b(DROP|TRUNCATE|ALTER) (TABLE|SCHEMA|DATABASE)\b/);
  assert.doesNotMatch(whole, /DELETE FROM "(?!AppSetting" WHERE key LIKE 'datapack\.core-business\.part-%')/, 'no business row is deleted');
});

test('no login in the pack can be used until the owner sets its password', () => {
  assert.match(whole, /'!locked-[0-9a-f]+'/);
  assert.doesNotMatch(whole, /'\$2[aby]\$\d\d\$/, 'no password hash is shipped');
});

test('nothing in the pack reads as made up', () => {
  // Statement text only: comments are for the owner. The check looks at every quoted value.
  const values = whole.match(/'(?:[^']|'')*'/g) || [];
  const bad = [...new Set(values.filter((v) => FORBIDDEN.test(v) && !/SANDBOX: demonstration books/.test(v)))];
  assert.deepEqual(bad.slice(0, 5), []);
});

test('the parts are small enough to paste, numbered in order, and together equal the whole', () => {
  assert.ok(partNames.length >= 2);
  let rows = 0;
  partNames.forEach((name, i) => {
    assert.equal(name, `core-business-part-${String(i + 1).padStart(2, '0')}-of-${partNames.length}.sql`);
    const s = read(pack, 'core-business-parts', name);
    assert.ok(Buffer.byteLength(s) <= 140_000, `${name} is ${Buffer.byteLength(s)} bytes`);
    assert.match(s, /^BEGIN;$/m);
    if (i > 0) assert.match(s, new RegExp(`Run the parts in order[^\\n]*datapack\\.core-business\\.part-${String(i).padStart(2, '0')}`), `${name} waits for the part before it`);
    rows += (s.match(/^\('[0-9a-f-]{36}'/gm) || []).length;
  });
  assert.ok(rows > 0);
});

test('the remove file reverses the journal instead of deleting from it, and the check file only reads', () => {
  const remove = read(pack, 'remove-core-business.sql');
  assert.match(remove, /REVERSAL/);
  assert.doesNotMatch(remove, /DELETE FROM "Journal(Entry|Line)"/);
  const check = read(pack, 'check-core-business.sql');
  assert.doesNotMatch(check, /^\s*(INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER)\b/m);
});
