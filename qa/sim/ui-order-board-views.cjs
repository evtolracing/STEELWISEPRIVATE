#!/usr/bin/env node
// Owner, 2026-12-01: "on the Order Board the button to switch to Overdue doesn't work" and "online orders accepted
// didn't go to the Order Board". This drives both in a real browser against the QA server:
//   1. the Overdue, Hot and In Progress figures (header and toolbar) narrow the board, and a second press shows all;
//   2. accepting a web order in the Online Inbox puts its work orders under New Orders on the Order Board.
//   node qa/sim/ui-order-board-views.cjs --app http://localhost:5199 --api http://localhost:3001
// Local QA database only: the fixtures are written through the QA guard in lib.mjs.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-order-board-views.json');

(async () => {
  const { prismaClient } = await import('./lib.mjs');
  const prisma = prismaClient();
  const tag = `QA-OBV-${Date.now().toString(36).toUpperCase()}`;
  const signIn = (email) => fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'qa-password-1' }) }).then((r) => r.json());
  const boss = await signIn('qa-admin@qa.test');
  if (!boss.token) throw new Error('login failed');
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 300) }); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  — ${String(detail).slice(0, 200)}`}`); };

  // Fixture: one open job made late, so the board has at least one overdue job to show.
  const late = await prisma.job.findFirst({ where: { status: { in: ['ORDERED', 'SCHEDULED'] } }, orderBy: { createdAt: 'desc' } });
  if (!late) throw new Error('no open job in the QA database: run qa/sim/run.mjs first');
  await prisma.job.update({ where: { id: late.id }, data: { scheduledEnd: new Date(Date.now() - 3 * 86400000) } });

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [boss.token, boss.user]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cards = () => page.locator('[data-job-id], [data-testid^="job-card"]').count();
  const boardText = () => page.locator('main').first().innerText().catch(() => page.locator('body').innerText());

  try {
    // ── 1. The quick views ──
    await page.goto(`${APP}/order-board`, { waitUntil: 'domcontentloaded' });
    const overdueChip = page.getByTestId('board-view-overdue');
    await overdueChip.waitFor({ timeout: 20000 });
    const all = (await boardText());
    check('the board opens on every job, with no view notice', !(await page.getByTestId('board-view-notice').count()));
    const overdueCount = Number((await overdueChip.innerText()).match(/\d+/)?.[0] || 0);
    check('the toolbar counts at least one overdue job', overdueCount >= 1, await overdueChip.innerText());

    await overdueChip.click();
    const notice = page.getByTestId('board-view-notice');
    await notice.waitFor({ timeout: 5000 }).catch(() => {});
    const noticeText = await notice.innerText().catch(() => '');
    check('pressing Overdue narrows the board and says so', /Showing overdue only/.test(noticeText), noticeText || 'no notice');
    check('the notice counts what the Overdue figure counted', new RegExp(`only: ${overdueCount} jobs?`).test(noticeText), `${noticeText} vs ${overdueCount}`);
    check('the Overdue chip shows it is on', (await overdueChip.getAttribute('aria-pressed')) === 'true');
    const narrowed = await boardText();
    check('the late job is on the narrowed board', narrowed.includes(late.jobNumber), late.jobNumber);
    const onTime = await prisma.job.findFirst({ where: { status: { in: ['ORDERED', 'SCHEDULED', 'IN_PROCESS'] }, OR: [{ scheduledEnd: { gt: new Date(Date.now() + 86400000) } }], jobNumber: { not: late.jobNumber } } });
    if (onTime && all.includes(onTime.jobNumber)) check('a job due later is not on the narrowed board', !narrowed.includes(onTime.jobNumber), onTime.jobNumber);

    await overdueChip.click();
    await page.waitForTimeout(300);
    check('pressing Overdue again shows every job', !(await page.getByTestId('board-view-notice').count()) && (await overdueChip.getAttribute('aria-pressed')) === 'false');

    const header = page.getByTestId('header-view-overdue');
    await header.click();
    await notice.waitFor({ timeout: 5000 }).catch(() => {});
    check('the Overdue figure in the header is a button too', /Showing overdue only/.test(await notice.innerText().catch(() => '')));
    await page.getByRole('button', { name: 'Show all jobs' }).click();
    await page.waitForTimeout(300);
    check('Show all jobs clears the view', !(await page.getByTestId('board-view-notice').count()));

    await page.getByTestId('board-view-inProgress').click();
    check('the In Progress figure narrows the board', /Showing in progress only/.test(await notice.innerText({ timeout: 5000 }).catch(() => '')));
    await page.getByTestId('board-view-inProgress').click();

    await page.goto(`${APP}/order-board?view=overdue`, { waitUntil: 'domcontentloaded' });
    check('/order-board?view=overdue opens on the overdue jobs', /Showing overdue only/.test(await page.getByTestId('board-view-notice').innerText({ timeout: 20000 }).catch(() => '')));

    // ── 2. A web order accepted in the inbox reaches New Orders ──
    const customer = await prisma.organization.findFirst({ where: { isActive: true, code: { startsWith: 'QA' } }, orderBy: { code: 'asc' } });
    const product = await prisma.product.findFirst({ where: { isActive: true, priceUnit: 'EACH', basePriceCwt: { gt: 0 } }, orderBy: { sku: 'asc' } });
    const web = await prisma.onlineOrder.create({ data: { id: tag, externalOrderId: tag, customerName: customer.name, customerId: customer.id, status: 'NEEDS_REVIEW',
      items: [{ sku: product.sku, description: product.name, qty: 2, unitPrice: 10, extended: 20 }], subtotal: 20 } });
    await page.goto(`${APP}/orders/online-inbox`, { waitUntil: 'domcontentloaded' });
    const row = page.locator('tr', { hasText: tag });
    await row.waitFor({ timeout: 20000 });
    await row.getByRole('button').first().click(); // Accept
    await page.getByRole('button', { name: /Confirm accept/i }).click();
    const said = await page.getByText(/under New Orders on the Order Board/).first().innerText({ timeout: 15000 }).catch(() => '');
    check('accepting says the order went under New Orders on the Order Board', Boolean(said), said || 'no message');
    const accepted = await prisma.onlineOrder.findUnique({ where: { id: web.id } });
    const jobs = await prisma.job.findMany({ where: { orderId: accepted.internalOrderId } });
    check('the accepted order has its work order, waiting under New Orders', jobs.length === 1 && jobs[0].status === 'ORDERED', jobs.map((j) => j.status).join());
    const so = await prisma.order.findUnique({ where: { id: accepted.internalOrderId } });
    await page.goto(`${APP}/order-board?search=${encodeURIComponent(so.orderNumber)}`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('board-view-inProgress').waitFor({ timeout: 20000 });
    const found = await page.getByText(jobs[0]?.jobNumber || 'none').first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
    check('the Order Board shows its work order', found, jobs[0]?.jobNumber);
    check('no page error', !errors.length, errors.join(' | '));
  } finally {
    await browser.close();
    await prisma.$disconnect();
  }
  const failed = checks.filter((c) => !c.ok).length;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ when: new Date().toISOString(), checks, failed }, null, 2));
  console.log(`${failed ? '✗' : '✓'} Order Board views and web orders: ${checks.length - failed} of ${checks.length} checks pass`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
