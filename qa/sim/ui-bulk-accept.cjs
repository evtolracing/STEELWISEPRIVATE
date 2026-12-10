#!/usr/bin/env node
// Owner, 2026-12-09: "fix it all" (10,000 orders at once). The Online Order Inbox accepts many web orders at once:
// the checkboxes, "Accept selected", the confirmation, the progress bar and the result, in a real browser.
//   node qa/sim/ui-bulk-accept.cjs --app http://localhost:5199 --api http://localhost:3001
// Local QA database only: the fixtures are written through the QA guard in lib.mjs.
const fs = require('node:fs');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-bulk-accept.json');
const SHOT = arg('shot', '');

(async () => {
  const { prismaClient } = await import('./lib.mjs');
  const prisma = prismaClient();
  const tag = `QA-UBA-${Date.now().toString(36).toUpperCase()}`;
  const boss = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'qa-admin@qa.test', password: 'qa-password-1' }) }).then((r) => r.json());
  if (!boss.token) throw new Error('login failed: run qa/sim/fixtures.mjs first');
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 300) }); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  — ${String(detail).slice(0, 200)}`}`); };

  // Fixture: 6 web orders with a customer and 1 without, all waiting for review, received just now.
  const customer = await prisma.organization.findFirst({ where: { isActive: true, type: { not: 'MILL' } }, select: { id: true, name: true } });
  const product = await prisma.product.findFirst({ select: { sku: true } });
  const rows = Array.from({ length: 6 }, (_, i) => ({ id: `${tag}-${i}`, externalOrderId: `${tag}-${i}`, customerName: customer.name, customerId: customer.id, items: [{ qty: 1, sku: product.sku, unitPrice: 25, description: 'Plate' }], subtotal: 25 }));
  rows.push({ id: `${tag}-NC`, externalOrderId: `${tag}-NC`, customerName: 'Walk-in', items: [{ qty: 1, sku: product.sku, unitPrice: 10 }], subtotal: 10 });
  await prisma.onlineOrder.createMany({ data: rows });

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [boss.token, boss.user]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(`${APP}/orders/online-inbox`, { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder(/Search by order/).fill(tag);
    await page.getByLabel(`Select ${tag}-0`).waitFor({ timeout: 20000 });
    check('a web order with a customer has a checkbox', await page.getByLabel(`Select ${tag}-0`).isEnabled());
    check('a web order without a customer cannot be picked for bulk accept', await page.getByLabel(`${tag}-NC has no customer account`).isDisabled());
    await page.getByLabel('Select every web order shown that can be accepted').check();
    const button = page.getByRole('button', { name: /Accept selected \(6\)/ });
    check('the select-all box picks the six that can be accepted', await button.isEnabled(), await page.locator('main').innerText().catch(() => ''));
    check('Accept all waiting shows how many wait in all', /Accept all waiting \([\d,]+\)/.test(await page.getByRole('button', { name: /Accept all waiting/ }).innerText()));
    await button.click();
    const dialog = page.getByRole('dialog');
    check('the confirmation says how many and what happens', /6 web orders are accepted/.test(await dialog.innerText()) && /credit hold/.test(await dialog.innerText()));
    await dialog.getByRole('button', { name: 'Accept' }).click();
    const progress = page.getByTestId('bulk-accept-progress');
    await progress.waitFor({ timeout: 10000 });
    await page.waitForFunction(() => /6 of 6 web orders accepted/.test(document.querySelector('[data-testid="bulk-accept-progress"]')?.innerText || ''), null, { timeout: 60000 });
    check('the progress note ends with all six accepted', true);
    if (SHOT) await page.screenshot({ path: SHOT });
    const accepted = await prisma.onlineOrder.count({ where: { id: { startsWith: tag }, status: 'ACCEPTED' } });
    const jobs = await prisma.job.count({ where: { order: { poReference: { startsWith: tag } } } });
    check('the six are accepted in the database with their work orders; the one without a customer still waits', accepted === 6 && jobs === 6 && (await prisma.onlineOrder.findUnique({ where: { id: `${tag}-NC` } })).status === 'NEEDS_REVIEW', `${accepted} accepted, ${jobs} work orders`);
    await page.waitForFunction((t) => !document.querySelector(`[aria-label="Select ${t}-0"]`), tag, { timeout: 15000 }).catch(() => {});
    check('the inbox shows them as accepted afterwards (no checkbox left)', (await page.getByLabel(`Select ${tag}-0`).count()) === 0);
    check('Accept all waiting can be pressed again once the accept is done', await page.getByRole('button', { name: /Accept all waiting/ }).isEnabled());
    if (SHOT) { await page.getByPlaceholder(/Search by order/).fill(''); await page.waitForTimeout(1500); await page.screenshot({ path: SHOT.replace(/\.png$/, '-after.png') }); }
    check('no script error on the page', errors.length === 0, errors.join(' | '));
  } catch (error) {
    check('the walk-through ran to the end', false, error.message);
  }
  await browser.close();
  const passed = checks.filter((c) => c.ok).length;
  fs.mkdirSync('qa/results', { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), tag, passed, failed: checks.length - passed, checks }, null, 1));
  console.log(`\n${passed} of ${checks.length} checks passed. ${OUT}`);
  await prisma.$disconnect();
  process.exit(passed === checks.length ? 0 : 1);
})();
