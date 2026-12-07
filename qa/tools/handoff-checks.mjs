#!/usr/bin/env node
// Handoff checks: records that one module finished with and the next module never picked up. Each check is a
// read-only query that returns the records stuck between two modules, with a few of their numbers so a person can
// open them. db-facts.mjs checks that the numbers add up; this checks that work moves along.
// Example of what it catches: a web order accepted in Online Orders that sits in the sales order list but never
// reaches the Order Board, because no job was made for it.
//   DATABASE_URL=postgresql://…/steelwise_qa_daily node qa/tools/handoff-checks.mjs [--out file] [--strict]
// The connection is opened read-only (default_transaction_read_only), so it changes nothing wherever it points.
// It refuses any database that is not a local QA database unless HANDOFF_READ_ONLY_URL is given instead, which is
// for a read-only login the owner may make for the live database; the owner decides whether to set one.
// --strict: exit 1 when a check marked "defect" finds records. "Watch" checks only report.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(path.join(root, 'src/backend/package.json'));
const { Client } = require('pg');

const arg = (n, f) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : f; };
const OUT = arg('out', 'qa/results/handoff-checks.json');
const STRICT = process.argv.includes('--strict');
const liveUrl = process.env.HANDOFF_READ_ONLY_URL || '';
const url = liveUrl || process.env.DATABASE_URL || '';
if (!liveUrl && !/(localhost|127\.0\.0\.1).*qa/.test(url)) { console.error('Refusing: DATABASE_URL is not a local QA database'); process.exit(2); }

// kind "defect": the record is stuck and a person would have to notice it to move it. "watch": usually a queue that
// a person is expected to work, reported so a growing pile is seen.
// Each query returns one row per stuck record, with a column "ref" a person can search for.
const OPEN_SO = `o."orderType" = 'SO' AND o.status IN ('PENDING','CONFIRMED','PARTIAL') AND o."returnOfOrderId" IS NULL`;
const checks = [
  { kind: 'defect', from: 'Online Orders', to: 'Sales orders', name: 'web orders accepted with no sales order behind them',
    sql: `SELECT oo."externalOrderId" AS ref FROM "OnlineOrder" oo LEFT JOIN "Order" o ON o.id = oo."internalOrderId" WHERE oo.status = 'ACCEPTED' AND o.id IS NULL` },
  { kind: 'defect', from: 'Online Orders', to: 'Order Board', name: 'web orders accepted more than 4 hours ago whose sales order has no job, so they never reach the Order Board',
    sql: `SELECT oo."externalOrderId" || ' / ' || o."orderNumber" AS ref FROM "OnlineOrder" oo JOIN "Order" o ON o.id = oo."internalOrderId"
          WHERE oo.status = 'ACCEPTED' AND oo."decidedAt" < now() - interval '4 hours' AND ${OPEN_SO}
            AND NOT EXISTS (SELECT 1 FROM "Job" j WHERE j."orderId" = o.id) AND NOT EXISTS (SELECT 1 FROM "Shipment" s WHERE s."orderId" = o.id)` },
  { kind: 'watch', from: 'Sales orders', to: 'Order Board', name: 'open sales orders more than 2 days old with no job and no shipment',
    sql: `SELECT o."orderNumber" AS ref FROM "Order" o WHERE ${OPEN_SO} AND o."createdAt" < now() - interval '2 days'
            AND NOT EXISTS (SELECT 1 FROM "Job" j WHERE j."orderId" = o.id) AND NOT EXISTS (SELECT 1 FROM "Shipment" s WHERE s."orderId" = o.id)` },
  { kind: 'defect', from: 'Sales orders', to: 'Order Board', name: 'jobs still active on a cancelled sales order',
    sql: `SELECT j."jobNumber" AS ref FROM "Job" j JOIN "Order" o ON o.id = j."orderId" WHERE o.status = 'CANCELLED' AND j.status NOT IN ('CANCELLED','COMPLETED','SHIPPED')` },
  { kind: 'watch', from: 'Order Board', to: 'Shipping', name: 'jobs ready to ship for more than 3 days with no open or finished shipment on their order',
    sql: `SELECT j."jobNumber" AS ref FROM "Job" j WHERE j.status = 'READY_TO_SHIP' AND j."updatedAt" < now() - interval '3 days'
            AND NOT EXISTS (SELECT 1 FROM "Shipment" s WHERE s."orderId" = j."orderId" AND s.status <> 'CANCELLED')` },
  { kind: 'defect', from: 'Order Board', to: 'Shipping', name: 'jobs marked shipped whose order has no shipment that left',
    sql: `SELECT j."jobNumber" AS ref FROM "Job" j WHERE j.status = 'SHIPPED' AND j."orderId" IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM "Shipment" s WHERE s."orderId" = j."orderId" AND s.status IN ('IN_TRANSIT','DELIVERED'))` },
  { kind: 'defect', from: 'Shipping', to: 'Invoicing', name: 'shipments delivered more than a day ago whose order has no live invoice',
    sql: `SELECT s."shipmentNumber" AS ref FROM "Shipment" s JOIN "Order" o ON o.id = s."orderId" WHERE s.status = 'DELIVERED' AND COALESCE(s."deliveredAt", s."updatedAt") < now() - interval '1 day'
            AND o."orderType" = 'SO' AND NOT EXISTS (SELECT 1 FROM "Invoice" i WHERE i."orderId" = s."orderId" AND i.kind = 'INVOICE' AND i.status <> 'CANCELLED')` },
  // The live server's own check "shipped goods invoiced" (lib/opsChecks.js, SHIPPED_NOT_INVOICED) counts the same; on
  // 2026-12-07 it raised 51 demonstration orders the copy did not have (D-023).
  { kind: 'defect', from: 'Shipping', to: 'Invoicing', name: 'sales orders with goods shipped that are on no invoice line',
    sql: `SELECT DISTINCT o."orderNumber" AS ref FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId" AND o."orderType" = 'SO'
            LEFT JOIN (SELECT il."orderLineId", SUM(il.quantity) AS q FROM "InvoiceLine" il JOIN "Invoice" i ON i.id = il."invoiceId"
                        WHERE i.kind = 'INVOICE' AND i.status <> 'CANCELLED' AND il."orderLineId" IS NOT NULL GROUP BY il."orderLineId") b ON b."orderLineId" = l.id
           WHERE l."qtyShipped" - COALESCE(b.q, 0) > 0.000001 AND o."updatedAt" < now() - interval '15 minutes'` },
  { kind: 'watch', from: 'Shipping', to: 'Shipping', name: 'shipments in transit for more than 14 days',
    sql: `SELECT s."shipmentNumber" AS ref FROM "Shipment" s WHERE s.status = 'IN_TRANSIT' AND COALESCE(s."shippedAt", s."updatedAt") < now() - interval '14 days'` },
  { kind: 'defect', from: 'Shipping', to: 'Sales orders', name: 'sales orders marked complete with a line not fully shipped',
    sql: `SELECT DISTINCT o."orderNumber" AS ref FROM "Order" o JOIN "OrderLine" l ON l."orderId" = o.id WHERE o."orderType" = 'SO' AND o.status = 'COMPLETE' AND o."returnOfOrderId" IS NULL AND l."qtyShipped" < l."qtyOrdered"` },
  // Overdue is not stored: an open invoice past its due date is shown as overdue when it is read (services/billing.js).
  { kind: 'defect', from: 'Invoicing', to: 'Receivables', name: 'invoices paid in full not marked paid',
    sql: `SELECT i."invoiceNumber" AS ref FROM "Invoice" i WHERE i.kind = 'INVOICE' AND i.status IN ('SENT','PARTIAL','OVERDUE') AND i."totalAmount" > 0 AND i."paidAmount" >= i."totalAmount"` },
  { kind: 'watch', from: 'Online Orders', to: 'Online Orders', name: 'web orders waiting for review for more than 2 days',
    sql: `SELECT oo."externalOrderId" AS ref FROM "OnlineOrder" oo WHERE oo.status = 'NEEDS_REVIEW' AND oo."receivedAt" < now() - interval '2 days'` },
];

const client = new Client({ connectionString: url, options: '-c default_transaction_read_only=on -c statement_timeout=20000' });
await client.connect();
const results = [];
for (const c of checks) {
  try {
    const { rows } = await client.query(c.sql);
    results.push({ kind: c.kind, from: c.from, to: c.to, name: c.name, count: rows.length, examples: rows.slice(0, 8).map((r) => r.ref) });
  } catch (e) {
    // A query that no longer matches the schema is itself a finding: the check must be kept up to date.
    results.push({ kind: 'error', from: c.from, to: c.to, name: c.name, count: null, error: String(e.message).slice(0, 200) });
  }
}
await client.end();
const out = { at: new Date().toISOString(), database: liveUrl ? 'live (read-only login)' : url.replace(/\/\/[^@]*@/, '//').split('?')[0], results };
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
for (const r of results) {
  const mark = r.kind === 'error' ? '!' : r.count === 0 ? '✓' : r.kind === 'defect' ? '✗' : '~';
  console.log(`${mark} [${r.from} → ${r.to}] ${r.name}: ${r.count ?? r.error}${r.examples?.length ? `  e.g. ${r.examples.slice(0, 4).join(', ')}` : ''}`);
}
const bad = results.filter((r) => r.kind === 'error' || (r.kind === 'defect' && r.count > 0));
console.log(`handoff checks: ${results.length} run, ${bad.length} found stuck records or failed`);
process.exit(STRICT && bad.length ? 1 : 0);
