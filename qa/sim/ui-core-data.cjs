#!/usr/bin/env node
// Core business data pack: opens every core screen in a real browser on a QA database that has the pack loaded
// (src/backend/prisma/data-pack/core-business.sql) and checks what a prospect would see:
//   - the screen shows the pack's data (a customer, an order number, a stock tag: whatever belongs on it);
//   - nothing on it reads like made-up data (sample, demo, mock, test data, lorem, placeholder, Acme);
//   - the browser console has no errors and no API call the screen made failed.
// It reads; it presses nothing that changes data.
//   node qa/sim/ui-core-data.cjs --app http://localhost:5471 --api http://localhost:3472 \
//        --who admin@steelwise.com --password password123 [--shopper buyer@customer --shopper-password ...] [--shots dir]
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5471');
const API = arg('api', 'http://localhost:3472');
const OUT = arg('out', 'qa/results/ui-core-data.json');
const WHO = arg('who', 'admin@steelwise.com');
const PASSWORD = arg('password', 'password123');
const SHOPPER = arg('shopper', '');
const SHOPPER_PASSWORD = arg('shopper-password', PASSWORD);
const SHOTS = arg('shots', '');
const ONLY = arg('only', '');

// Words that give made-up data away. "demonstration books" is the ledger's own honest notice and is allowed.
const FORBIDDEN = /\b(sample|demo|mock|mocked|test data|lorem|placeholder|acme|foo|bar baz|john doe|jane doe)\b/i;
// Each screen and something from the pack that has to be on it. A pattern, because the rows on top change with the day.
const SO = /SO-04\d{3}/; const TAG = /(JX|BC|CT|L2|PV)-2[56]-[12]\d{5}/; const JOB = /JOB-04\d{3}-\d+/;
const SCREENS = [
  // The list is alphabetical (137 customers on the live site), so a pack customer near the top of the alphabet (D-008).
  ['Customers', '/customers', /Albion Machine & Hydraulics|Grand River Fabricating|Cascade Standard|Capital City Welding/],
  ['Customer preferences', '/customers/preferences', /./],
  ['Quotes and requests', '/sales/rfq-inbox', /RFQ-0023\d\d/],
  ['Sales dashboard', '/sales/dashboard', /\$\s?[\d,]{3,}|RFQ-0023\d\d|QT-0027\d\d/],
  ['Order board', '/order-board', JOB],
  ['Orders', '/orders', SO],
  ['Order entry', '/orders/intake', /./],
  ['Credit holds', '/orders/credit-holds', SO],
  ['Invoices', '/orders/invoices', /INV-0052\d\d/],
  ['Returns', '/orders/returns', /RMA-0001\d\d/],
  ['Web orders', '/orders/online-inbox', /WEB-20\d\d-\d+/],
  ['Planning', '/planning', /[1-9]\d* (Running|Queued)/],
  ['Schedule', '/schedule', /JOB-04\d{3}|[1-9]\d* Jobs/],
  ['Work orders', '/work-orders', /WO-016\d\d/],
  ['Shop floor', '/shopfloor', /(In production|Queued|Running|Not planned)\s*[1-9]|JOB-04\d{3}/],
  ['Time tracking', '/time-tracking', /\d+(\.\d+)?\s?(h|hr|hrs|hours|min)/i],
  ['Inventory', '/inventory', TAG],
  ['Heats', '/heats', /[A-Z]6\d{5}|[A-Z]{1,2}\d{6}/],
  ['Receiving', '/receiving', /(JX|BC|CT|L2|PV)-26-2\d{5}|PO-012\d\d/],
  ['Purchase orders', '/purchase-orders', /PO-012\d\d/],
  ['Transfers', '/transfers', /TRF-0004\d\d/],
  ['Shipping', '/shipping', /SHP-039\d\d|SHP-040\d\d/],
  ['Freight planner', '/freight/planner', /SHP-0\d{4}|SO-04\d{3}/],
  ['Freight tracking', '/freight/tracking', /SHP-0\d{4}/],
  ['Material tracking', '/material-tracking', /PKG-00184\d\d|JOB-04\d{3}|DT-/],
  ['Packages', '/material-tracking/packages', /PKG-00184\d\d|PKG-00185\d\d/],
  ['Staging', '/material-tracking/staging', /PKG-0018\d{3}|SO-04\d{3}|JOB-04\d{3}/],
  ['Tags', '/material-tracking/tags', /DT-00213\d\d|DT-00214\d\d/],
  ['Sales counter', '/pos', /./],
  ['Finance ledger', '/finance', /JE-\d{8}|Accounts Receivable|Trial balance/i],
  ['Operations cockpit', '/ops-cockpit', /\d/],
];
const SHOP_SCREENS = [
  ['Store', '/shop', /\$\s?\d/],
  ['Store orders', '/shop/orders', /WEB-20\d\d-\d+|SO-04\d{3}/],
  ['My account', '/account/dashboard', /\d/],
  ['My account orders', '/account/orders', /SO-04\d{3}|WEB-20\d\d-\d+/],
  ['My account shipments', '/account/shipments', /SHP-0\d{4}|No shipments/i],
];

(async () => {
  const signIn = async (email, password) => {
    const r = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const body = await r.json().catch(() => null);
    if (!body?.token) throw new Error(`sign-in failed for ${email}: ${r.status}`);
    return body;
  };
  const staff = await signIn(WHO, PASSWORD);
  const shopper = SHOPPER ? await signIn(SHOPPER, SHOPPER_PASSWORD) : null;
  const browser = await chromium.launch();
  const contextFor = async (who) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Detroit', locale: 'en-US' });
    await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [who.token, who.user]);
    return context;
  };
  const results = [];
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  async function visit(context, [name, url, expect], group) {
    if (ONLY && !ONLY.split(',').includes(url)) return;
    const page = await context.newPage();
    const consoleErrors = []; const failedCalls = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 240)); });
    page.on('pageerror', (e) => consoleErrors.push(`page error: ${e.message.slice(0, 240)}`));
    page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) failedCalls.push(`${r.status()} ${r.request().method()} ${r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 140)}`); });
    await page.goto(APP + url, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    const read = () => page.locator('main').first().innerText({ timeout: 4000 }).catch(() => page.locator('body').innerText().catch(() => ''));
    let text = await read();
    for (let i = 0; i < 12 && !expect.test(text); i += 1) { await page.waitForTimeout(500); text = await read(); }
    const whole = await page.locator('body').innerText().catch(() => text);
    const bad = FORBIDDEN.exec(whole);
    const found = expect.test(text);
    // A console line for a refused call repeats the failed call; it is counted once, as the failed call.
    const errors = consoleErrors.filter((e) => !/Failed to load resource/.test(e));
    const problems = [];
    if (!found) problems.push(`the pack's data is not on the screen (looked for ${expect})`);
    if (bad) problems.push(`reads like made-up data: "${whole.slice(Math.max(0, bad.index - 40), bad.index + 40).replace(/\s+/g, ' ')}"`);
    if (errors.length) problems.push(`console: ${errors.slice(0, 3).join(' | ')}`);
    if (failedCalls.length) problems.push(`failed calls: ${[...new Set(failedCalls)].slice(0, 4).join(' | ')}`);
    if (/Something went wrong|Unexpected error|Cannot read properties|is not a function|NaN|undefined|Invalid Date|\[object Object\]/.test(text)) problems.push(`broken text on the screen: "${(/.{0,40}(Something went wrong|Unexpected error|Cannot read properties|is not a function|NaN|undefined|Invalid Date|\[object Object\]).{0,40}/.exec(text) || [''])[0].replace(/\s+/g, ' ')}"`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${group}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`), fullPage: false }).catch(() => {});
    results.push({ group, name, url, ok: problems.length === 0, problems, chars: text.length, text: text.replace(/\s+/g, ' ').slice(0, 600) });
    console.log(`${problems.length ? '✗' : '✓'} ${name} (${url})${problems.length ? `  — ${problems.join('; ').slice(0, 420)}` : ''}`);
    await page.close();
  }
  const office = await contextFor(staff);
  for (const s of SCREENS) await visit(office, s, 'staff');
  if (shopper) { const shop = await contextFor(shopper); for (const s of SHOP_SCREENS) await visit(shop, s, 'store'); }
  else console.log('- store and account screens skipped: no --shopper given');
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, `${JSON.stringify({ app: APP, api: API, screens: results.length, passed: results.length - failed.length, failed: failed.length, results }, null, 1)}\n`);
  console.log(`\n${results.length - failed.length} of ${results.length} screens passed. Results: ${OUT}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
