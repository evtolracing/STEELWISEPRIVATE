#!/usr/bin/env node
// The screens cleaned of invented and demo data (2026-12-01), operated in a real browser:
// My Dashboard widgets read the server and show empty states instead of made-up rows; Provenance Lookup finds
// a stock item and a heat and keeps the search over a reload; the account page opens on the signed-in customer
// (or, for staff, a real customer) with its orders, shipments, documents and balance, and its location filter
// and export work; the retired sample addresses open the live screens. Fails on the words sample, demo, mock,
// test data, Acme or lorem on these screens, and on console errors.
//   node qa/sim/ui-cleanup.cjs --app http://localhost:5199 --api http://localhost:3001
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-cleanup.json');
const FORBIDDEN = /\bsample\b|\bdemo\b|\bmock\b|test data|\bacme\b|lorem|placeholder/i;

const login = (email) => fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'qa-password-1' }) }).then((r) => r.json());

(async () => {
  const browser = await chromium.launch();
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 300) }); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  — ${String(detail).slice(0, 200)}`}`); };
  const contextFor = async (email) => {
    const who = await login(email);
    if (!who.token) throw new Error(`login failed for ${email}`);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [who.token, who.user]);
    return context;
  };
  const errorsOf = (page) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message)));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    return errors;
  };
  const body = (page) => page.locator('body').innerText({ timeout: 5000 }).catch(() => '');
  const settle = (page) => page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  const clean = async (page, label, errors) => {
    const text = await body(page);
    check(`${label}: no sample, demo, mock or Acme wording`, !FORBIDDEN.test(text), text.match(new RegExp(`.{0,40}(${FORBIDDEN.source}).{0,40}`, 'i'))?.[0]);
    check(`${label}: no console errors`, errors.length === 0, errors.join(' | '));
  };

  const staff = await contextFor('qa-admin@qa.test');

  // My Dashboard: every widget is either a real figure, an empty state or an error, never an invented row.
  {
    const page = await staff.newPage(); const errors = errorsOf(page);
    await page.goto(`${APP}/role-dashboard`, { waitUntil: 'domcontentloaded' }); await settle(page); await page.waitForTimeout(1500);
    const text = await body(page);
    check('my dashboard: opens with its widgets', /SLA|Utilization|Exceptions|Forecast|Shipping/i.test(text), text.slice(0, 200));
    check('my dashboard: none of the old invented rows', !/J-2026-00\d|Acme Corp|BuildRight|Steel Masters|WAREHOUSE-DETROIT|Standard Saw Cut - Aluminum|EXC-00\d/.test(text), text.match(/.{0,30}(J-2026-00\d|Acme Corp|BuildRight|WAREHOUSE-DETROIT).{0,30}/)?.[0]);
    await clean(page, 'my dashboard', errors);
    await page.close();
  }
  // With every widget source empty, the widgets say so instead of inventing rows.
  {
    const page = await staff.newPage(); const errors = errorsOf(page);
    await page.route(/\/api\/(jobs|v1\/(jobs\/sla-risk|analytics\/work-centers\/utilization|analytics\/inventory\/risk|inventory\/transfers|shipments|events\/exceptions))(\?|$)/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    await page.route(/\/api\/processing-recipes(\?|$)/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[],"total":0}' }));
    await page.goto(`${APP}/role-dashboard`, { waitUntil: 'domcontentloaded' }); await settle(page); await page.waitForTimeout(1500);
    const empties = await page.getByTestId('widget-empty').count();
    const text = await body(page);
    check('my dashboard with no data: widgets show empty states', empties >= 2, `${empties} empty states; ${text.slice(0, 200)}`);
    check('my dashboard with no data: no invented rows', !/J-2026-00\d|Acme Corp|Saw Line 1|INV-00\d|TRF-00\d/.test(text), text.slice(0, 300));
    check('my dashboard with no data: no console errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // Provenance Lookup: a stock item, a heat, an unknown number, and the search kept over a reload.
  {
    const page = await staff.newPage(); const errors = errorsOf(page);
    await page.goto(`${APP}/provenance`, { waitUntil: 'domcontentloaded' }); await settle(page);
    await clean(page, 'provenance (empty)', errors);
    await page.getByTestId('provenance-search').fill('JKS-L0891');
    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByTestId('provenance-result').waitFor({ timeout: 10000 }).catch(() => {});
    let text = await body(page);
    check('provenance: a stock item shows its heat, mill, tests and receipt', /JKS-L0891/.test(text) && /H24-0891/.test(text) && /Cleveland-Cliffs Burns Harbor/.test(text) && /Chemistry test/.test(text) && /Received/.test(text), text.slice(0, 400));
    check('provenance: the search is kept in the address', /q=JKS-L0891/.test(page.url()), page.url());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('provenance-result').waitFor({ timeout: 10000 }).catch(() => {});
    check('provenance: the lookup survives a reload', /H24-0891/.test(await body(page)), (await body(page)).slice(0, 200));
    await page.getByTestId('provenance-search').fill('H24-1150');
    await page.getByTestId('provenance-search').press('Enter');
    await page.waitForURL(/q=H24-1150/, { timeout: 8000 }).catch(() => {});
    await page.getByText('Stock items from this heat').waitFor({ timeout: 10000 }).catch(() => {});
    text = await body(page);
    check('provenance: a heat number finds the heat and its stock', /H24-1150/.test(text) && /Steel Dynamics Butler/.test(text) && /Stock items from this heat/.test(text), text.slice(0, 300));
    await page.getByRole('button', { name: /Open heat/ }).click();
    await page.waitForURL(/\/heats\//, { timeout: 8000 }).catch(() => {});
    check('provenance: "Open heat" opens the heat record', /\/heats\//.test(page.url()), page.url());
    await page.goto(`${APP}/provenance?q=NO-SUCH-ITEM-77`, { waitUntil: 'domcontentloaded' }); await settle(page);
    check('provenance: an unknown number says so', await page.getByText(/No stock item or heat numbered NO-SUCH-ITEM-77/).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false), (await body(page)).slice(0, 300));
    await clean(page, 'provenance', errors.filter((e) => !/404/.test(e)));
    await page.close();
  }

  // The account page for staff: a real customer, with real orders, shipments, documents and balance.
  {
    const page = await staff.newPage(); const errors = errorsOf(page);
    await page.addInitScript(() => localStorage.removeItem('steelwise_customer_session'));
    await page.goto(`${APP}/account/dashboard`, { waitUntil: 'domcontentloaded' }); await settle(page);
    await page.getByTestId('account-name').waitFor({ timeout: 10000 }).catch(() => {});
    const name = (await page.getByTestId('account-name').innerText().catch(() => '')).trim();
    const res = await page.request.get(`${API}/api/enterprise/default-account`, { headers: { authorization: `Bearer ${(await login('qa-admin@qa.test')).token}` } });
    const expected = (await res.json()).data?.name;
    check('account (staff): opens on the real customer the server names', name && name === expected, `${name} vs ${expected}`);
    await page.getByTestId('account-recent-orders').getByRole('table').waitFor({ timeout: 10000 }).catch(() => {});
    const orders = await page.getByTestId('account-recent-orders').locator('tbody tr').count();
    check('account (staff): recent orders are listed', orders > 0, `${orders} rows`);
    check('account (staff): shipments and documents sections load', (await page.getByTestId('account-recent-shipments').count()) === 1 && (await page.getByTestId('account-recent-documents').count()) === 1);
    check('account (staff): the balance is shown', /\$[\d,]+/.test(await page.getByTestId('account-balance').innerText().catch(() => '')));
    if (await page.getByTestId('account-branch').count()) {
      await page.getByTestId('account-branch').click();
      const options = page.getByRole('option');
      const n = await options.count();
      if (n > 1) {
        const pick = (await options.nth(1).innerText()).trim();
        await options.nth(1).click();
        await settle(page); await page.waitForTimeout(800);
        const branches = await page.getByTestId('account-recent-orders').locator('tbody tr td:first-child').allInnerTexts();
        check('account (staff): the location filter narrows the orders', branches.every((b) => b.includes(pick)), `${pick}: ${branches.join(' | ').slice(0, 200)}`);
      }
    }
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }).catch(() => null), page.getByTestId('account-export').click().catch(() => null)]);
    check('account (staff): export orders downloads a CSV', download && /\.csv$/.test(download.suggestedFilename()), download?.suggestedFilename());
    await clean(page, 'account (staff)', errors);
    await page.close();
  }

  // The account page for a customer login: its own account, whatever the store session says.
  {
    const cust = await contextFor('qa-cust-a@qa.test');
    const me = await (await fetch(`${API}/api/auth/me`, { headers: { authorization: `Bearer ${(await login('qa-cust-a@qa.test')).token}` } })).json();
    const own = (me.user || me).customer?.name;
    const page = await cust.newPage(); const errors = errorsOf(page);
    await page.addInitScript(() => localStorage.setItem('steelwise_customer_session', JSON.stringify({ customerId: 'ACME', customerName: 'Acme Manufacturing' })));
    await page.goto(`${APP}/account/dashboard`, { waitUntil: 'domcontentloaded' }); await settle(page);
    await page.getByTestId('account-name').waitFor({ timeout: 10000 }).catch(() => {});
    const name = (await page.getByTestId('account-name').innerText().catch(() => '')).trim();
    check('account (customer login): shows the login\'s own account, not an old saved one', own && name === own, `${name} vs ${own}`);
    await clean(page, 'account (customer login)', errors);
    await page.close();
    await cust.close();
  }

  // Retired sample addresses open the live screens.
  for (const [from, to] of [['/pos', '/pos/retail'], ['/qaqc', '/qc'], ['/qaqc/test-entry', '/qc'], ['/boms', '/bom'], ['/logistics/tracking', '/freight/tracking'], ['/logistics/dispatch', '/freight/planner'], ['/logistics/route-optimization', '/freight/planner']]) {
    const page = await staff.newPage();
    await page.goto(APP + from, { waitUntil: 'domcontentloaded' });
    await page.waitForURL((u) => u.pathname.startsWith(to), { timeout: 8000 }).catch(() => {});
    check(`${from} opens ${to}`, new URL(page.url()).pathname.startsWith(to), page.url());
    await page.close();
  }

  await browser.close();
  const failed = checks.filter((c) => !c.ok);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ app: APP, at: new Date().toISOString(), checks: checks.length, failed: failed.length, results: checks }, null, 1));
  console.log(`\n${checks.length} checks, ${failed.length} failed → ${OUT}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
