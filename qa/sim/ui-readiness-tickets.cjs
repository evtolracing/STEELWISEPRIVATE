#!/usr/bin/env node
// Readiness tickets of 2026-12-06, in a real browser on the QA server and QA database.
//   D-005  a job card on the role dashboard's flow board opens its job (it looked pressable and did nothing)
//   D-012  the page of a received return shows no "Order not found" warning (closeout exists for sales orders only)
//   node qa/sim/ui-readiness-tickets.cjs --app http://localhost:5199 --api http://localhost:3001
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
let passed = 0;
const failed = [];
const check = (name, ok, detail = '') => { if (ok) { passed += 1; console.log(`✓ ${name}`); } else { failed.push(name); console.log(`✗ ${name} ${detail}`); } };

(async () => {
  const login = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'qa-admin@qa.test', password: 'qa-password-1' }) }).then((r) => r.json());
  if (!login.token) throw new Error('QA sign-in failed. Is the QA server running with the fixtures loaded?');
  const call = async (method, path, body) => {
    const r = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${login.token}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [login.token, login.user]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));

  // D-005: the flow board on the role dashboard.
  await page.goto(`${APP}/role-dashboard`, { waitUntil: 'networkidle' }).catch(() => {});
  const card = page.locator('[data-testid="flow-board-job"]').first();
  await card.waitFor({ timeout: 15000 }).catch(() => {});
  const cards = await page.locator('[data-testid="flow-board-job"]').count();
  check('D-005: the role dashboard shows job cards on its flow board', cards > 0, `(${cards})`);
  if (cards > 0) {
    const jobId = await card.getAttribute('data-job-id');
    await card.click();
    await page.waitForURL(/\/jobs\/[^/]+$/, { timeout: 8000 }).catch(() => {});
    check('D-005: pressing a job card opens that job', page.url().endsWith(`/jobs/${jobId}`), page.url());
    await page.goBack().catch(() => {});
    const again = page.locator('[data-testid="flow-board-job"]').first();
    await again.waitFor({ timeout: 15000 }).catch(() => {});
    await again.focus().catch(() => {});
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/jobs\/[^/]+$/, { timeout: 8000 }).catch(() => {});
    check('D-005: Enter on a focused job card opens the job too', /\/jobs\/[^/]+$/.test(page.url()), page.url());
  }

  // D-012: a received return. Made through the app's own routes from a shipped sales order.
  const list = await call('GET', '/api/orders?limit=100');
  const rows = (list.body?.data || list.body?.orders || (Array.isArray(list.body) ? list.body : [])).filter((o) => o.orderType === 'SO' && ['COMPLETE', 'PARTIAL'].includes(o.status)).slice(0, 25);
  let ret = null;
  let lastRefusal = '';
  for (const row of rows) {
    const order = (await call('GET', `/api/orders/${row.id}`)).body;
    const line = (order?.lines || []).find((l) => Number(l.qtyShipped) > 0);
    if (!line) continue;
    const made = await call('POST', '/api/returns', { orderId: order.id, reason: 'QA D-012', lines: [{ orderLineId: line.id, quantity: 1, disposition: 'SCRAP' }] });
    if (made.status !== 201) { lastRefusal = `${made.status} ${made.body?.error || ''}`; continue; }
    const received = await call('POST', `/api/returns/${made.body.id}/receive`, {});
    if (received.status < 300) { ret = made.body; break; }
  }
  check('D-012: a return was made and received through the app', !!ret, `(${rows.length} shipped orders tried; ${lastRefusal})`);
  if (ret) {
    await page.goto(`${APP}/orders/${ret.id}`, { waitUntil: 'networkidle' }).catch(() => {});
    await page.getByText(ret.returnNumber).first().waitFor({ timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const text = await page.locator('body').innerText();
    check('D-012: the return opens with its number', text.includes(ret.returnNumber));
    check('D-012: the return page shows no "Order not found" warning', !/Order not found/i.test(text));
    // The sales order it came from still has its closeout panel.
    await page.goto(`${APP}/orders/${ret.originalOrder.id}`, { waitUntil: 'networkidle' }).catch(() => {});
    await page.waitForTimeout(1500);
    check('D-012: the sales order still shows its closeout', /closeout|close out|not closed|closed/i.test(await page.locator('body').innerText()));
  }

  check('no page error on the way', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log(`\nReadiness tickets: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
