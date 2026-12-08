#!/usr/bin/env node
// Record dropdowns in a real browser (owner, 2026-12-05: "any drop downs such as customers, materials etc anywhere in
// the system should populate ... in a drop down to scroll and include search at top"). For each screen below it opens a
// dropdown that picks a record and checks:
//   - the list is there before anything is typed, and it scrolls instead of running off the screen;
//   - a search box sits at the top and has the cursor;
//   - typing part of a name narrows the list to the items that have it; Enter picks the first one;
//   - the field then shows what was picked.
// It also checks that Customer Look Up on order entry lists accounts before anything is typed.
// With --sweep it also opens every screen the app has (qa/.screen-audit.json, from qa/tools/screen-audit.mjs), opens
// each record dropdown on the screen itself, and lists any that open with nothing in them.
// It reads and fills forms; it saves nothing.
//   node qa/sim/ui-dropdowns.cjs --app http://localhost:5199 --api http://localhost:3001 [--out qa/results/ui-dropdowns.json] [--shots dir]
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-dropdowns.json');
const WHO = arg('who', 'admin@steelwise.com');
const PASSWORD = arg('password', 'password123');
const SHOTS = arg('shots', '');

// Screen, how to reach the dropdown, the dropdown's label.
const DROPDOWNS = [
  { name: 'Purchase order supplier', path: '/purchase-orders', open: (p) => p.getByRole('button', { name: 'New purchase order' }).click(), label: 'Supplier' },
  { name: 'Purchase order grade', path: '/purchase-orders', open: (p) => p.getByRole('button', { name: 'New purchase order' }).click(), label: 'Grade' },
  { name: 'Customer claim customer', path: '/customer-quality/claims', open: (p) => p.locator('[data-action="new-claim"]').click(), label: 'Customer' },
  { name: 'Receiving grade', path: '/receiving', open: async (p) => { const b = p.getByRole('button', { name: /receive/i }).first(); if (await b.count()) await b.click(); }, label: 'Grade' },
  { name: 'Receiving location', path: '/receiving', open: async (p) => { const b = p.getByRole('button', { name: /receive/i }).first(); if (await b.count()) await b.click(); }, label: 'Location' },
  { name: 'Staff location filter (Select inside a form control)', path: '/admin/staff', open: async () => {}, label: 'Location',
    locate: (scope) => scope.locator('main .MuiFormControl-root', { has: scope.locator('label', { hasText: /^Location$/ }) }).first().getByRole('combobox') },
];

async function signIn(context) {
  const r = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: WHO, password: PASSWORD }) });
  const body = await r.json().catch(() => null);
  if (!body?.token) throw new Error(`sign-in failed for ${WHO}: ${r.status}`);
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [body.token, body.user]);
}

const optionTexts = (page) => page.locator('ul[role="listbox"] li[role="option"]:not([aria-disabled="true"])').allInnerTexts();

async function checkDropdown(page, d) {
  const out = { name: d.name, path: d.path, label: d.label, checks: {} };
  await page.goto(`${APP}${d.path}`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle').catch(() => {});
  await d.open(page);
  const dialog = page.getByRole('dialog').last();
  const scope = (await dialog.count()) ? dialog : page;
  const field = d.locate ? d.locate(scope) : scope.getByRole('combobox', { name: new RegExp(`^${d.label}`) }).first();
  await field.waitFor({ timeout: 10000 });
  await page.waitForTimeout(800); // let the lists load
  await field.click();
  const search = page.locator('[data-testid="dropdown-search"]');
  await search.waitFor({ timeout: 5000 });
  await page.waitForTimeout(400); // the menu's opening transition
  const before = (await optionTexts(page)).map((t) => t.trim()).filter(Boolean);
  out.checks.searchBoxAtTop = await page.evaluate(() => {
    const list = document.querySelector('ul[role="listbox"]');
    const box = document.querySelector('[data-testid="dropdown-search"]');
    return Boolean(list && box && list.firstElementChild.contains(box));
  });
  out.checks.searchHasCursor = await search.evaluate((el) => document.activeElement === el);
  out.checks.listShowsBeforeTyping = before.length > 0;
  out.optionsBeforeTyping = before.length;
  out.checks.listScrolls = await page.evaluate(() => {
    const paper = document.querySelector('ul[role="listbox"]')?.closest('.MuiPaper-root');
    if (!paper) return false;
    const cs = getComputedStyle(paper);
    return /auto|scroll/.test(cs.overflowY) && parseFloat(cs.maxHeight) <= 420;
  });
  const real = before.filter((t) => !/^(any|all|none|anyone)\b/i.test(t));
  if (real.length) {
    const target = real[real.length - 1];
    const word = (target.split(/[\s(),·]+/).filter((w) => w.length >= 2).sort((a, b) => b.length - a.length)[0] || target).slice(0, 12);
    await search.fill(word);
    await page.waitForTimeout(150);
    const after = (await optionTexts(page)).map((t) => t.trim()).filter(Boolean);
    out.typed = word; out.optionsAfterTyping = after.length;
    out.checks.typingNarrows = after.length > 0 && after.length <= before.length && after.filter((t) => !/^(any|all|none|anyone)\b/i.test(t)).every((t) => t.toLowerCase().includes(word.toLowerCase()));
    const pick = after.find((t) => !/^(any|all|none|anyone)\b/i.test(t)) || after[0];
    await search.press('Enter');
    await page.locator('ul[role="listbox"]').waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
    out.checks.enterPicks = (await page.locator('ul[role="listbox"]').count()) === 0 && (await field.innerText()).trim() === pick;
    out.picked = pick;
  } else {
    out.checks.typingNarrows = false; out.checks.enterPicks = false;
  }
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${d.name.replace(/\W+/g, '-')}.png`) });
  await page.keyboard.press('Escape').catch(() => {});
  return out;
}

async function checkCustomerLookup(page) {
  const out = { name: 'Order entry customer look up', path: '/orders/intake', checks: {} };
  await page.goto(`${APP}/orders/intake`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.getByRole('button', { name: /^(Look Up|Change)$/ }).first().click();
  const dialog = page.getByRole('dialog', { name: /Customer Lookup/ });
  await dialog.waitFor({ timeout: 5000 });
  await page.waitForTimeout(1200);
  const rows = dialog.locator('.MuiListItemButton-root');
  out.accountsBeforeTyping = await rows.count();
  out.checks.listShowsBeforeTyping = out.accountsBeforeTyping > 0;
  if (out.accountsBeforeTyping) {
    const first = (await rows.first().innerText()).split('\n')[0].trim();
    const word = first.split(/\s+/).sort((a, b) => b.length - a.length)[0];
    await dialog.getByPlaceholder(/Name, code, or phone/).fill(word);
    await page.waitForTimeout(1200);
    const texts = await rows.allInnerTexts();
    out.typed = word; out.accountsAfterTyping = texts.length;
    out.checks.typingNarrows = texts.length > 0 && texts.length <= out.accountsBeforeTyping;
  }
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'customer-lookup.png') });
  return out;
}

// Filters that offer only the values found in the rows the screen shows. On a database with none of those rows they
// open empty, and that is right: there is nothing to filter. Reviewed 2026-12-05 (D-050).
const EMPTY_WHEN_NO_ROWS = {
  '/training/matrix Location': 'locations where operators are based',
  '/maintenance/assets Type': 'kinds of the machines listed',
  '/maintenance/parts Category': 'categories of the parts listed',
  '/freight/planner Selling location': 'locations the listed orders were sold at',
  '/time-tracking Location': 'locations in the time entries listed',
  '/time-tracking Work Center': 'machines in the time entries listed',
  '/time-tracking Operator': 'people in the time entries listed',
};

// Every record dropdown on each screen (not inside a dialog): does it open with something in it?
async function sweep(page) {
  const audit = JSON.parse(fs.readFileSync(path.join(__dirname, '../.screen-audit.json'), 'utf8'));
  const routes = [...new Set(audit.rows.map((r) => `/${r.route}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/'))]
    .filter((r) => r !== '/login' && !r.includes('*') && !r.includes(':'));
  const found = [];
  for (const route of routes) {
    try {
      await page.goto(`${APP}${route}`, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(500);
      const boxes = page.locator('main [role="combobox"].MuiSelect-select, [role="main"] [role="combobox"].MuiSelect-select');
      const n = Math.min(await boxes.count(), 12);
      for (let i = 0; i < n; i += 1) {
        const box = boxes.nth(i);
        if (!(await box.isVisible().catch(() => false)) || (await box.getAttribute('aria-disabled')) === 'true') continue;
        await box.click({ timeout: 3000 }).catch(() => {});
        const search = page.locator('[data-testid="dropdown-search"]');
        if (await search.count()) {
          await page.waitForTimeout(250);
          const label = await box.evaluate((el) => el.closest('.MuiFormControl-root')?.querySelector('label')?.textContent?.replace(/\s*\*$/, '') || el.textContent);
          const options = (await optionTexts(page)).map((t) => t.trim()).filter((t) => t && !/^(any|all|none|anyone)\b/i.test(t));
          found.push({ route, label, options: options.length });
        }
        await page.keyboard.press('Escape').catch(() => {});
        await page.locator('ul[role="listbox"]').waitFor({ state: 'detached', timeout: 2000 }).catch(() => {});
      }
    } catch (e) { found.push({ route, error: String(e.message || e).split('\n')[0] }); }
  }
  return found;
}

(async () => {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await signIn(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e)));
  const results = [];
  for (const d of DROPDOWNS) {
    try { results.push(await checkDropdown(page, d)); } catch (e) { results.push({ name: d.name, path: d.path, error: String(e.message || e).split('\n')[0], checks: { reached: false } }); }
  }
  try { results.push(await checkCustomerLookup(page)); } catch (e) { results.push({ name: 'Order entry customer look up', error: String(e.message || e).split('\n')[0], checks: { reached: false } }); }
  let swept = null;
  if (process.argv.includes('--sweep')) {
    swept = await sweep(page);
    const empty = swept.filter((f) => f.options === 0 && !EMPTY_WHEN_NO_ROWS[`${f.route} ${f.label}`]);
    const expected = swept.filter((f) => f.options === 0 && EMPTY_WHEN_NO_ROWS[`${f.route} ${f.label}`]);
    console.log(`sweep: ${swept.filter((f) => f.options != null).length} record dropdowns opened on ${new Set(swept.map((f) => f.route)).size} screens; ${empty.length} opened empty${expected.length ? ` (and ${expected.length} filters with no rows to filter)` : ''}`);
    for (const e of empty) console.log(`  empty: ${e.route} "${e.label}"`);
    for (const e of expected) console.log(`  no rows to filter: ${e.route} "${e.label}" (${EMPTY_WHEN_NO_ROWS[`${e.route} ${e.label}`]})`);
    if (empty.length) results.push({ name: 'Sweep: record dropdowns that open empty', checks: { noneEmpty: false }, empty });
  }
  await browser.close();
  let failed = 0;
  for (const r of results) {
    const bad = Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => k);
    if (bad.length) failed += 1;
    console.log(`${bad.length ? 'FAIL' : 'ok  '} ${r.name}${r.error ? `: ${r.error}` : ''}${bad.length ? ` (${bad.join(', ')})` : ''}${r.optionsBeforeTyping != null ? ` [${r.optionsBeforeTyping} listed, "${r.typed}" left ${r.optionsAfterTyping}]` : ''}${r.accountsBeforeTyping != null ? ` [${r.accountsBeforeTyping} listed, "${r.typed}" left ${r.accountsAfterTyping}]` : ''}`);
  }
  if (errors.length) console.log(`page errors: ${errors.length}\n  ${errors.slice(0, 5).join('\n  ')}`);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), app: APP, results, swept, pageErrors: errors }, null, 1));
  console.log(`${results.length - failed} of ${results.length} dropdowns behave`);
  process.exit(failed || errors.length ? 1 : 0);
})();
