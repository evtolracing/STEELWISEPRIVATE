#!/usr/bin/env node
// Demand-shaping tips on the order entry screen, driven in a real browser against the QA server (2026-12-07).
// A busy branch offers a later ship date; taking it shows the tip as taken and the discount in the Pricing
// Summary, saving the draft takes the discount off the saved prices, and moving the date earlier lets it go.
//   node qa/sim/ui-demand-shaping.cjs --app http://localhost:5199 --api http://localhost:3001
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-demand-shaping.json');
const DAY = 86400000;

(async () => {
  const { prismaClient } = await import('./lib.mjs');
  const prisma = prismaClient();
  const login = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'qa-csr@qa.test', password: 'qa-password-1' }) }).then((r) => r.json());
  if (!login.token) throw new Error(`login failed: ${JSON.stringify(login)}`);
  const api = (url) => fetch(API + url, { headers: { authorization: `Bearer ${login.token}` } }).then((r) => r.json());
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 300) }); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — ${String(detail).slice(0, 300)}`}`); };

  // The clerk's home branch is made busy for the next four days from its plan.
  const mine = await api('/api/orders/intake/branches');
  const home = mine.data.find((b) => b.id === mine.homeLocationId) || mine.data[0];
  const machines = await prisma.workCenter.count({ where: { locationId: home.id, isActive: true } });
  const sfx = Date.now().toString(36);
  const job = await prisma.job.create({ data: { jobNumber: `QA-UDS-${sfx}`, status: 'SCHEDULED' } });
  const plan = await prisma.dispatchJob.create({ data: { jobId: job.id, jobNumber: job.jobNumber, locationId: home.id } });
  const start = new Date(Date.now() + 3600000);
  for (let i = 0; i <= machines; i++) {
    await prisma.dispatchOperation.create({ data: { dispatchJobId: plan.id, sequence: i + 1, name: `Sim cut ${i}`, requiredWorkCenterType: 'SAW', scheduledStart: start, scheduledEnd: new Date(start.getTime() + 3.9 * DAY) } });
  }
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [login.token, login.user]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let orderId = null;
  try {
    check('the branch is busy', machines > 0, `${home.code} has ${machines} machines`);
    await page.goto(APP + '/orders/intake', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await page.getByRole('button', { name: 'Material', exact: true }).click();
    const row = page.locator('table tbody tr').first();
    const inputs = row.locator('input:not([type="hidden"])');
    // Description, quantity, unit price: the text boxes of the new line, in order.
    const boxes = await inputs.count();
    const texts = [];
    for (let i = 0; i < boxes; i++) if (await inputs.nth(i).isEditable().catch(() => false)) texts.push(inputs.nth(i));
    await texts[0].fill(`Sim bar ${sfx}`);
    await texts[1].fill('100');
    await texts[texts.length - 1].fill('10');
    await texts[texts.length - 1].blur();
    const take = page.getByRole('button', { name: 'Use This Date' }).first();
    await take.waitFor({ timeout: 15000 }).catch(() => {});
    check('a busy branch offers a later ship date', await take.isVisible().catch(() => false), await page.locator('body').innerText());
    const headline = await page.locator('text=/Save \\d+% — ship/').first().innerText().catch(() => '');
    const pct = Number((headline.match(/Save (\d+(?:\.\d+)?)%/) || [])[1]);
    await take.click();
    const taken = page.getByText(/^Taken: Save/).first();
    await taken.waitFor({ timeout: 5000 }).catch(() => {});
    check('the tip shows as taken', await taken.isVisible().catch(() => false), headline);
    const summary = page.locator('.MuiPaper-root', { hasText: 'Pricing Summary' }).first();
    const sumText = await summary.innerText().catch(() => '');
    const net = (1000 * (1 - pct / 100)).toFixed(2);
    check('the Pricing Summary shows the discount and the lower subtotal', sumText.includes(`Scheduling discount (${pct}%)`) && sumText.includes(`$${Number(net).toLocaleString('en-US', { minimumFractionDigits: 2 })}`), sumText);
    await page.getByRole('button', { name: 'Save Draft' }).first().click();
    const snack = page.getByText(/Draft saved — SO-/).first();
    await snack.waitFor({ timeout: 10000 }).catch(() => {});
    const snackText = await snack.innerText().catch(() => '');
    check('saving says the discount was taken off', /scheduling discount taken off/.test(snackText), snackText);
    const number = (snackText.match(/SO-\d+/) || [])[0];
    const saved = number ? await prisma.order.findFirst({ where: { orderNumber: number }, include: { lines: true } }) : null;
    orderId = saved?.id || null;
    check('the saved order carries the discounted price', saved && Number(saved.subtotal) === Number(net) && Number(saved.lines[0].priceBeforeDiscount) === 1000, JSON.stringify(saved && { subtotal: saved.subtotal, line: saved.lines[0] }));
    // An earlier date: the tip and its discount go.
    await page.getByLabel('Requested Date').fill(new Date(Date.now() + DAY).toISOString().slice(0, 10));
    await page.waitForTimeout(800);
    check('moving the date earlier lets the tip go', !(await page.getByText(/^Taken: Save/).first().isVisible().catch(() => false)));
    check('and the discount leaves the Pricing Summary', !(await summary.innerText().catch(() => '')).includes('Scheduling discount'));
    check('no script errors', errors.length === 0, errors.join(' | '));
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.mkdirSync('qa/results/gate-logs', { recursive: true });
    await page.screenshot({ path: 'qa/results/gate-logs/ui-demand-shaping.png' }).catch(() => {});
  } finally {
    await browser.close();
    await prisma.dispatchOperation.deleteMany({ where: { dispatchJobId: plan.id } });
    await prisma.dispatchJob.delete({ where: { id: plan.id } }).catch(() => {});
    await prisma.job.delete({ where: { id: job.id } }).catch(() => {});
    await prisma.$disconnect();
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), orderId, checks }, null, 2));
  const bad = checks.filter((c) => !c.ok).length;
  console.log(`ui demand shaping: ${checks.length - bad} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
