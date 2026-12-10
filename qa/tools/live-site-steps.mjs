#!/usr/bin/env node
// Steps done on the live site through its screens (not by a database update), repeated on the nightly live copy so
// the copy matches the live site. Each uses the app's own code, as pressing the button did.
//   2026-12-07 5:05 PM Pacific: Create Work Orders on the 5 demo web orders (D-001).
// Refuses any database that is not a local QA database.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const url = process.env.DATABASE_URL || '';
if (!/(localhost|127\.0\.0\.1).*qa/.test(url)) { console.error('Refusing: DATABASE_URL is not a local QA database'); process.exit(2); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { workOrdersFor } = await import(path.join(root, 'src/backend/src/routes/intakeOrders.js'));
const { default: prisma } = await import(path.join(root, 'src/backend/src/lib/db.js'));
const user = (await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' }, orderBy: { createdAt: 'asc' }, select: { id: true, role: true } }))
  || (await prisma.user.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true, role: true } }));
let made = 0;
for (const orderNumber of ['SO-04212', 'SO-04222', 'SO-04235', 'SO-04246', 'SO-04253']) {
  const order = await prisma.order.findFirst({ where: { orderNumber }, select: { id: true } });
  if (!order) { console.log(`${orderNumber}: not on this copy`); continue; }
  const r = await workOrdersFor(order.id, user);
  if (!r.jobs) { console.log(`${orderNumber}: ${r.status} ${r.body?.error}`); continue; }
  made += r.jobs.filter((j) => !j.existing).length;
}
console.log(`live-site steps: ${made} work orders made`);
await prisma.$disconnect();
process.exit(0);
