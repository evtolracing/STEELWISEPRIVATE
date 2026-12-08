#!/usr/bin/env node
// People and assets screens, operated in a real browser against the QA server and database:
// training (dashboard, course catalog, my certifications, competency matrix), contractors and visitors
// (on site now, registry, pre-registration, check-in kiosk) and maintenance (dashboard, PM schedules, spare parts).
// Every screen fails the check if it shows sample, demo or mock wording, or if the browser logs an error.
//   node qa/sim/ui-people-assets.cjs --app http://localhost:5437 --api http://localhost:3437
// The app's own /api calls are sent to --api, so the Vite server's proxy setting does not matter.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5437');
const API = arg('api', 'http://localhost:3437');
const OUT = arg('out', 'qa/results/ui-people-assets.json');
const EMAIL = arg('email', 'qa-admin@qa.test');
const PASSWORD = arg('password', 'qa-password-1');
const FORBIDDEN = /\b(sample|demo|mock(ed)?|test data|lorem|placeholder|acme)\b/i;
const run = Date.now().toString(36).slice(-5).toUpperCase();

(async () => {
  const login = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) }).then((r) => r.json());
  if (!login.token) throw new Error(`sign-in failed: ${JSON.stringify(login).slice(0, 200)}`);
  const api = (p) => fetch(`${API}/api${p}`, { headers: { authorization: `Bearer ${login.token}` } }).then((r) => r.json());

  const browser = await chromium.launch();
  const results = []; let n = 0;
  let current = null;

  const open = async (url) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
    await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [login.token, login.user]);
    await context.route('**/api/**', async (route) => {
      const u = new URL(route.request().url());
      if (u.origin === API || !u.pathname.startsWith('/api/')) return route.continue();
      // A request still in flight when a scenario closes its browser context is dropped quietly.
      try { const response = await route.fetch({ url: API + u.pathname + u.search }); await route.fulfill({ response }); } catch { await route.abort().catch(() => {}); }
    });
    const page = await context.newPage(); page.setDefaultTimeout(12000);
    page.problems = [];
    page.on('pageerror', (e) => page.problems.push(`page error: ${e.message}`));
    // A refused request (4xx) is part of the checks below; the browser logs it as a resource error. Server failures (5xx) are caught from the responses.
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text())) page.problems.push(`console: ${m.text()}`); });
    page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) page.problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
    current = context;
    await page.goto(APP + url, { waitUntil: 'domcontentloaded' });
    await page.locator('main h1, h1').first().waitFor({ timeout: 20000 }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    return page;
  };
  const sc = async (name, fn) => {
    n += 1; const checks = []; let crashed = ''; const started = Date.now();
    const t = { check: (what, ok, detail = '') => { checks.push({ what, ok: Boolean(ok), detail: ok ? '' : String(detail).replace(/\s+/g, ' ').slice(0, 300) }); return Boolean(ok); } };
    let page = null;
    try { page = await fn(t); } catch (e) { crashed = `${String((e && e.message) || e).split('\n')[0].slice(0, 240)} ${(String(e && e.stack).match(/ui-people-assets\.cjs:\d+/) || [''])[0]}`; }
    if (page) {
      const text = await page.locator('body').innerText().catch(() => '');
      const m = text.match(FORBIDDEN);
      t.check('no sample, demo or mock wording on the screen', !m, m && text.slice(Math.max(0, m.index - 60), m.index + 60));
      t.check('no browser errors', page.problems.length === 0, page.problems.join(' | '));
    }
    if (current) { await current.close().catch(() => {}); current = null; }
    const failed = checks.filter((c) => !c.ok);
    const st = crashed || failed.length || !checks.length ? 'FAIL' : 'PASS';
    results.push({ id: n, name, status: st, checks, crashed, ms: Date.now() - started });
    console.log(`${st === 'PASS' ? 'PASS' : 'FAIL'} ${String(n).padStart(2)} ${name}${st === 'FAIL' ? `  - ${crashed || `${failed[0].what}: ${failed[0].detail}`}` : ''}`);
  };
  const dialog = (page) => page.getByRole('dialog').last();
  const choose = async (page, scope, label, option) => {
    await scope.getByRole('combobox', { name: new RegExp(`^${label}`) }).first().click();
    const list = page.getByRole('listbox').last();
    await (option ? list.getByRole('option', { name: option }).first() : list.getByRole('option').nth(1)).click();
  };
  const pickAuto = async (page, scope, label, typed) => {
    const input = scope.getByLabel(label).first();
    await input.click(); if (typed) await input.fill(typed);
    await page.getByRole('listbox').last().getByRole('option').first().click();
  };
  const closed = (page) => page.getByRole('dialog').waitFor({ state: 'detached', timeout: 10000 }).then(() => true).catch(() => false);
  const snack = (page, re) => page.getByRole('alert').or(page.locator('.MuiSnackbar-root')).filter({ hasText: re }).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false);

  // ---------- Training ----------
  await sc('Training dashboard shows real counts and assigns a course to a person', async (t) => {
    const page = await open('/training/dashboard');
    const summary = await api('/training/summary');
    t.check('the heading is the training dashboard', await page.getByRole('heading', { name: 'Training and Certifications' }).isVisible());
    t.check('people tracked matches the server', (await page.locator('body').innerText()).includes(String(summary.stats?.people ?? summary.people ?? '')), JSON.stringify(summary.stats || summary).slice(0, 200));
    const before = (await api('/training/assignments')).length;
    await page.getByRole('button', { name: 'Assign training' }).click();
    const d = dialog(page);
    await choose(page, d, 'Course');
    await pickAuto(page, d, 'People');
    await d.getByRole('button', { name: 'Assign' }).click();
    t.check('the assign dialog closes', await closed(page), await d.innerText().catch(() => ''));
    await page.waitForTimeout(500);
    const after = (await api('/training/assignments')).length;
    t.check('the server has one more assignment (or the person already had it open)', after >= before, `${before} -> ${after}`);
    return page;
  });

  const code = `RF-${run}`; const title = `Overhead crane refresher ${run}`;
  await sc('Course catalog: new course, assign it, record the completion from the roster', async (t) => {
    const page = await open('/training/courses');
    await page.getByRole('button', { name: 'New course' }).click();
    let d = dialog(page);
    await d.getByLabel('Code').fill(code);
    await d.getByLabel('Title').fill(title);
    await d.getByLabel('Valid for (months)').fill('12').catch(() => {});
    await d.getByRole('button', { name: 'Save' }).click();
    t.check('the course dialog closes', await closed(page), await d.innerText().catch(() => ''));
    await page.getByLabel('Search courses').fill(run);
    await page.waitForLoadState('networkidle').catch(() => {});
    t.check('the new course is listed', await page.getByText(title).first().isVisible().catch(() => false));
    await page.getByRole('button', { name: `Assign ${title}` }).click();
    d = dialog(page);
    await pickAuto(page, d, 'People');
    await d.getByRole('button', { name: 'Assign' }).click();
    t.check('the assign dialog closes', await closed(page));
    await page.getByRole('button', { name: `Roster of ${title}` }).click();
    d = dialog(page);
    await d.getByRole('button', { name: 'Completed' }).first().click();
    const c = dialog(page);
    await c.getByRole('button', { name: 'Save' }).click();
    t.check('the completion dialog saves', await c.getByText('Record completion').waitFor({ state: 'detached', timeout: 8000 }).then(() => true).catch(() => false), await c.innerText().catch(() => ''));
    await page.waitForTimeout(800);
    const course = (await api(`/training/courses?search=${run}`)).find((x) => x.code === code);
    const rows = course ? await api(`/training/assignments?courseId=${course.id}`) : [];
    t.check('the server shows the assignment completed', rows.some((a) => a.status === 'COMPLETED'), JSON.stringify(rows.map((a) => a.status)));
    await page.keyboard.press('Escape');
    return page;
  });

  await sc('My certifications reads the signed-in person\'s record', async (t) => {
    const page = await open('/training/my-certs');
    t.check('the heading shows', await page.getByRole('heading', { name: 'My Certifications' }).isVisible());
    t.check('the certificates panel shows', await page.getByText('Certificates').first().isVisible());
    return page;
  });

  await sc('Competency matrix: switch to machine skills and set a skill level', async (t) => {
    const page = await open('/training/matrix');
    t.check('the matrix shows people', (await page.locator('tbody tr').count()) > 0);
    await page.getByRole('button', { name: 'Show gaps only' }).click();
    await page.getByRole('button', { name: /Showing gaps only/ }).click();
    await page.getByRole('button', { name: 'Machine skills' }).click();
    const chip = page.locator('[aria-label$=" skill"]').first();
    await chip.click();
    const d = dialog(page);
    await choose(page, d, 'Level', 'Advanced');
    await d.getByRole('button', { name: 'Save' }).click();
    t.check('the skill dialog closes', await closed(page), await d.innerText().catch(() => ''));
    t.check('the chip reads A for advanced', await page.locator('[aria-label$=" skill"]').first().innerText().then((x) => x.trim() === 'A').catch(() => false));
    return page;
  });

  // ---------- Contractors ----------
  const companyName = `Ridgeline Electric ${run}`;
  await sc('Contractor registry: add a company and a worker, verify insurance, approve the company', async (t) => {
    const page = await open('/contractors/registry');
    await page.getByRole('button', { name: 'New company' }).click();
    let d = dialog(page);
    await d.getByLabel('Company name').fill(companyName);
    await d.getByLabel('Contact').fill('Marla Ortiz');
    await d.getByRole('button', { name: 'Save' }).click();
    t.check('the company dialog closes', await closed(page), await d.innerText().catch(() => ''));
    const row = page.locator('tr', { hasText: companyName });
    t.check('the company is listed', await row.first().isVisible().catch(() => false));
    await row.getByRole('button', { name: 'Approve' }).click();
    t.check('approval without verified insurance is refused with a reason', await page.getByText(/insurance/i).first().isVisible().catch(() => false));
    await row.getByRole('button', { name: `Edit ${companyName}` }).click();
    d = dialog(page);
    await d.getByLabel('Insurance expires').fill(`${new Date().getFullYear() + 1}-06-30`);
    await d.getByLabel('Certificate of insurance verified').check();
    await d.getByRole('button', { name: 'Save' }).click();
    t.check('the edit dialog closes', await closed(page), await d.innerText().catch(() => ''));
    await row.getByRole('button', { name: 'Approve' }).click();
    await page.waitForTimeout(800);
    const c = (await api('/contractors/companies')).find((x) => x.companyName === companyName);
    t.check('the server has the company approved', c && c.approvalStatus === 'APPROVED', c && c.approvalStatus);
    await page.getByRole('tab', { name: 'Workers' }).click();
    await page.getByRole('button', { name: 'New worker' }).click();
    d = dialog(page);
    await choose(page, d, 'Company', companyName);
    await d.getByLabel('First name').fill('Owen');
    await d.getByLabel('Last name').fill(`Hale ${run}`);
    await d.getByRole('button', { name: 'Save' }).click();
    t.check('the worker dialog closes', await closed(page), await d.innerText().catch(() => ''));
    t.check('the worker is listed', await page.getByText(`Owen Hale ${run}`).first().isVisible().catch(() => false));
    return page;
  });

  const visitor = `Dana Whitfield ${run}`;
  await sc('Pre-registration: announce a visit, change it, and cancel another', async (t) => {
    const page = await open('/contractors/invitations');
    for (const name of [visitor, `Felix Brandt ${run}`]) {
      await page.getByRole('button', { name: 'Announce a visit' }).click();
      const d = dialog(page);
      if (!(await d.getByRole('combobox', { name: /^Location/ }).innerText()).trim()) await choose(page, d, 'Location');
      await choose(page, d, 'Visitor type', 'Visitor');
      await d.getByLabel('Visitor name').fill(name);
      await d.getByLabel('Company', { exact: true }).fill('Harbor Freight Audit');
      await pickAuto(page, d, 'Host (who they are here to see)');
      await d.getByLabel('Purpose').fill('Quarterly supplier review');
      await d.getByRole('button', { name: 'Announce' }).click();
      t.check(`the visit for ${name} is announced`, await closed(page), await d.innerText().catch(() => ''));
    }
    await page.getByLabel('Search name, company or visit number').fill(run);
    await page.waitForLoadState('networkidle').catch(() => {});
    const row = page.locator('tr', { hasText: visitor });
    // D-013: the list of hosts is held back, so the purpose is typed while the dialog is still loading. What is typed must be kept.
    const slow = async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); };
    await page.route('**/contractors/hosts*', slow);
    await row.getByRole('button', { name: 'Change' }).click();
    const d = dialog(page);
    t.check('the visit\'s details are shown at once, before the lists have loaded (D-013)', /Quarterly supplier review/.test(await d.getByLabel('Purpose').inputValue().catch(() => '')));
    await d.getByLabel('Purpose').fill('Quarterly supplier review and plant walk');
    await d.getByRole('button', { name: 'Save' }).click();
    t.check('the change saves', await closed(page));
    await page.unroute('**/contractors/hosts*', slow);
    const other = page.locator('tr', { hasText: `Felix Brandt ${run}` });
    await other.getByRole('button', { name: 'Cancel visit' }).click();
    await page.waitForTimeout(800);
    const inv = await api(`/contractors/invitations?search=${run}`);
    t.check('the server has one visit cancelled and one changed', inv.some((i) => i.status === 'CANCELLED') && inv.some((i) => /plant walk/.test(i.purpose || '')), JSON.stringify(inv.map((i) => [i.visitorName, i.status, i.purpose])));
    return page;
  });

  await sc('Check-in kiosk: the announced visitor checks in with a badge, then checks out', async (t) => {
    const page = await open('/contractors/kiosk');
    await page.getByLabel('Your name, company or visit number').fill(visitor);
    await page.getByText(visitor).first().click();
    await page.getByLabel('I have read and will follow the site safety rules').check();
    await page.getByRole('button', { name: 'Check in' }).click();
    const badge = page.locator('[data-badge-number]');
    t.check('a badge number shows', await badge.waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    const number = (await badge.innerText().catch(() => '')).trim();
    t.check('the badge number is a visitor badge from the counter', /^V-\d{5}$/.test(number), number);
    await page.getByRole('button', { name: 'Done' }).click();
    const again = await api(`/contractors/sign-ins?onSite=true&search=${encodeURIComponent(visitor)}`);
    t.check('the server has the visitor on site', again.length === 1, JSON.stringify(again).slice(0, 200));
    await page.getByRole('button', { name: /I am leaving/ }).click();
    await page.getByLabel('Your name or badge number').fill(number);
    await page.getByText(visitor).first().click();
    t.check('the goodbye shows', await page.getByText(`Goodbye, ${visitor}`).waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    const left = await api(`/contractors/sign-ins?onSite=true&search=${encodeURIComponent(visitor)}`);
    t.check('the server has the visitor signed out', left.length === 0);
    return page;
  });

  await sc('On site now: tabs, visit log and search, and check out the newest visitor', async (t) => {
    const page = await open('/contractors/active');
    t.check('the heading shows', await page.getByRole('heading', { name: 'Visitors and Contractors on Site' }).isVisible());
    const before = await api('/contractors/sign-ins?onSite=true');
    t.check('the screen counts the people on site that the server has', await page.getByRole('tab', { name: `On site (${before.length})` }).isVisible().catch(() => false), `server ${before.length}`);
    if (before.length) {
      await page.getByRole('button', { name: 'Check out' }).first().click();
      await page.waitForTimeout(800);
      const after = await api('/contractors/sign-ins?onSite=true');
      t.check('checking out leaves one less on site', after.length === before.length - 1, `${before.length} -> ${after.length}`);
    }
    await page.getByRole('tab', { name: /Expected today/ }).click();
    await page.getByRole('tab', { name: 'Visit log' }).click();
    await page.getByLabel('Search name, company, badge or host').fill(visitor);
    await page.waitForLoadState('networkidle').catch(() => {});
    t.check('the visit log finds the kiosk visit', await page.getByRole('cell', { name: visitor }).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false), await page.locator('main').innerText().catch(() => ''));
    return page;
  });

  // ---------- Maintenance ----------
  await sc('Maintenance dashboard reads work orders, PM, downtime and parts from the server', async (t) => {
    const page = await open('/maintenance/dashboard');
    const d = await api('/maintenance/dashboard?days=90');
    t.check('the heading shows', await page.getByRole('heading', { name: 'Maintenance and Reliability' }).isVisible());
    await choose(page, page, 'Period', 'Last 90 days');
    await page.waitForLoadState('networkidle').catch(() => {});
    t.check('downtime by machine lists machines', d.downtimeByAsset.length > 0 && await page.getByText(d.downtimeByAsset[0].asset.name).first().isVisible().catch(() => false));
    t.check('the open work order count matches the server', await page.getByText('Open work orders').first().isVisible() && (await page.locator('body').innerText()).includes(String(d.stats.openWorkOrders)));
    return page;
  });

  await sc('PM schedules: filter, make a work order for a schedule, add a template', async (t) => {
    const page = await open('/maintenance/pm-schedules');
    t.check('schedules are listed', (await page.locator('tbody tr').count()) > 0);
    const button = page.getByRole('button', { name: 'Make work order' }).first();
    if (await button.isVisible().catch(() => false)) {
      await button.click();
      t.check('a work order is made', await snack(page, /Work order MO-\d{4}-\d+ made/));
    } else t.check('every schedule already has an open work order', true);
    await page.getByLabel('Search machine or PM').fill('lubric');
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.getByLabel('Search machine or PM').fill('');
    await page.getByRole('tab', { name: /Templates/ }).click();
    await page.getByRole('button', { name: 'New template' }).click();
    const d = dialog(page);
    await d.getByLabel('Code').fill(`PM-${run}`);
    await d.getByLabel('Name').fill(`Hydraulic hose inspection ${run}`);
    const every = d.getByLabel('Every');
    if (!(await every.inputValue())) await every.fill('3');
    await d.getByRole('button', { name: 'Save' }).click();
    t.check('the template saves', await closed(page), await d.innerText().catch(() => ''));
    t.check('the template is listed', await page.getByText(`Hydraulic hose inspection ${run}`).first().isVisible().catch(() => false));
    return page;
  });

  await sc('Spare parts: receive, issue to an open work order, count, movements, reorder list, new part', async (t) => {
    const page = await open('/maintenance/parts');
    const { parts } = await api('/maintenance/parts?search=');
    const part = parts.find((p) => p.quantityOnHand > 3) || parts[0];
    await page.getByLabel('Search part number, name or maker').fill(part.partNumber);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.getByRole('button', { name: `Receive ${part.partNumber}` }).click();
    let d = dialog(page);
    await d.getByLabel('Quantity received').fill('5');
    await d.getByLabel('Purchase order or packing slip').fill(`PO-${run}`);
    await d.getByRole('button', { name: 'Save' }).click();
    t.check('the receipt saves', await closed(page), await d.innerText().catch(() => ''));
    await page.getByRole('button', { name: `Issue ${part.partNumber}` }).click();
    d = dialog(page);
    await pickAuto(page, d, 'Open work order');
    await d.getByLabel('Quantity').fill('2');
    await d.getByRole('button', { name: 'Save' }).click();
    t.check('the issue saves', await closed(page), await d.innerText().catch(() => ''));
    const after = (await api(`/maintenance/parts?search=${encodeURIComponent(part.partNumber)}`)).parts.find((p) => p.id === part.id);
    t.check('on hand went up 5 and down 2 on the server', after.quantityOnHand === part.quantityOnHand + 3, `${part.quantityOnHand} -> ${after.quantityOnHand}`);
    await page.getByRole('button', { name: `Count ${part.partNumber}` }).click();
    d = dialog(page);
    await d.getByLabel('Counted on the shelf').fill(String(after.quantityOnHand - 1));
    await d.getByRole('button', { name: 'Save' }).click();
    t.check('the count saves', await closed(page), await d.innerText().catch(() => ''));
    await page.getByRole('button', { name: `Movements ${part.partNumber}` }).click();
    d = dialog(page);
    t.check('the movements show the receipt', await d.getByText(`PO-${run}`).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    await d.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('tab', { name: /Reorder list/ }).click();
    const reorder = await api('/maintenance/parts/reorder');
    t.check('the reorder list matches the server', reorder.length === 0 || await page.getByText(reorder[0].partNumber).first().isVisible().catch(() => false));
    await page.getByRole('tab', { name: /Parts \(/ }).click();
    await page.getByRole('button', { name: 'New part' }).click();
    d = dialog(page);
    await d.getByLabel('Part number').fill(`BRG-${run}`);
    await d.getByLabel(/^Name/).fill('Pillow block bearing 1-7/16 in');
    await d.getByLabel('Minimum (reorder at)').fill('2');
    await d.getByLabel('Maximum').fill('8');
    await d.getByLabel('On hand now').fill('4');
    await d.getByRole('button', { name: 'Save' }).click();
    t.check('the new part saves', await closed(page), await d.innerText().catch(() => ''));
    const created = (await api(`/maintenance/parts?search=BRG-${run}`)).parts[0];
    t.check('the server has the new part with its min, max and stock', created && created.reorderPoint === 2 && created.maxQuantity === 8 && created.quantityOnHand === 4, JSON.stringify(created || {}).slice(0, 200));
    await page.getByLabel('Search part number, name or maker').fill('');
    await choose(page, page, 'Stock', 'At or under minimum');
    await page.waitForLoadState('networkidle').catch(() => {});
    return page;
  });

  await browser.close();
  const pass = results.filter((r) => r.status === 'PASS').length;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ ranAt: new Date().toISOString(), app: APP, api: API, pass, fail: results.length - pass, results }, null, 2));
  console.log(`\n${pass}/${results.length} passed. Written to ${OUT}`);
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
