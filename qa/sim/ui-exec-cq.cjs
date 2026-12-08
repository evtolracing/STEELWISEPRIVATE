#!/usr/bin/env node
// Executive cockpit, forecasts, decision log, returns (RMA) and credit requests, driven in a real browser
// against the QA server and database. Every screen is checked for live data (no sample, demo or mock
// wording), for console errors, and for its controls doing what they say and surviving a reload.
//   node qa/sim/ui-exec-cq.cjs --app http://localhost:5917 --api http://localhost:3917
// Needs the frontend dev server proxied to the QA backend, and the exec-cq data pack loaded.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5917');
const API = arg('api', 'http://localhost:3917');
const OUT = arg('out', 'qa/results/ui-exec-cq.json');
const PASSWORD = 'qa-password-1';
const BANNED = /\b(sample|samples|demo|mock|mocked)\b|test data|placeholder data/i;
const run = Date.now().toString(36);

(async () => {
  const signIn = async (email) => {
    const r = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) }).then((x) => x.json());
    if (!r.token) throw new Error(`sign-in failed for ${email}`);
    return r;
  };
  const admin = await signIn('qa-admin@qa.test');
  const api = async (who, method, url, body) => {
    const r = await fetch(API + url, { method, headers: { authorization: `Bearer ${who.token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  // A customer service rep at the branch that sold an invoiced order (the QA logins sit at branches with no sales).
  const someInvoice = (await api(admin, 'GET', '/api/returns/credit-requests/invoices')).body.data.find((i) => i.left >= 200);
  const soldAt = someInvoice && (await api(admin, 'GET', `/api/orders/${(await api(admin, 'GET', `/api/returns/eligible?orderNumber=${someInvoice.orderNumber}`)).body.orderId}`)).body;
  const csrEmail = `qa-execcq-csr-${run}@qa.test`;
  const made = await api(admin, 'POST', '/api/users', { email: csrEmail, password: PASSWORD, firstName: 'Riley', lastName: `Branch CSR ${run}`, role: 'CSR', homeLocationId: (soldAt?.data || soldAt)?.locationId });
  if (made.status >= 300) throw new Error(`could not add the branch CSR: ${JSON.stringify(made.body)}`);
  const csr = await signIn(csrEmail);

  const browser = await chromium.launch();
  const contexts = [];
  const open = async (who, url) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 } }); contexts.push(context);
    await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [who.token, who.user]);
    const page = await context.newPage(); page.setDefaultTimeout(15000); page.errors = [];
    page.on('pageerror', (e) => page.errors.push(`page: ${e.message}`));
    // A refusal the screen shows (a 4xx answer) is logged by the browser too; it is not an error of the page.
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text())) page.errors.push(`console: ${m.text()}`); });
    await page.goto(APP + url, { waitUntil: 'domcontentloaded' });
    await page.locator('main h1').first().waitFor({ timeout: 25000 }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    return page;
  };
  const reload = async (page) => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('main h1').first().waitFor({ timeout: 25000 }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  };
  const results = []; let n = 0;
  const sc = async (name, fn) => {
    n += 1; const checks = []; let crashed = ''; const before = contexts.length; const started = Date.now();
    const t = { check: (what, ok, detail = '') => { checks.push({ what, ok: Boolean(ok), detail: ok ? '' : String(detail).replace(/\s+/g, ' ').slice(0, 300) }); return Boolean(ok); } };
    try { await fn(t); } catch (e) { crashed = `${String((e && e.message) || e).split('\n')[0].slice(0, 240)} ${(String(e && e.stack).match(/ui-exec-cq\.cjs:\d+/) || [''])[0]}`; }
    for (const c of contexts.splice(before)) await c.close().catch(() => {});
    const failed = checks.filter((c) => !c.ok);
    const st = crashed || failed.length || !checks.length ? 'FAIL' : 'PASS';
    results.push({ id: n, name, status: st, checks, crashed, ms: Date.now() - started });
    console.log(`${st === 'PASS' ? 'PASS' : 'FAIL'} ${String(n).padStart(2)} ${name}${st === 'FAIL' ? `  :: ${crashed || `${failed[0].what}: ${failed[0].detail}`}` : ''}`);
  };
  const live = async (t, page, where) => {
    const text = await page.locator('body').innerText();
    const m = text.match(BANNED);
    t.check(`${where}: no sample, demo or mock wording`, !m, m && text.slice(Math.max(0, m.index - 80), m.index + 80));
    t.check(`${where}: no page or console error`, page.errors.length === 0, page.errors.join(' | '));
  };
  const choose = async (page, scope, label, option) => {
    await scope.getByRole('combobox', { name: label }).first().click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  const dialog = (page) => page.getByRole('dialog').last();

  // ── Executive cockpit ──────────────────────────────────────────────────────────────────────────
  await sc('Cockpit shows live figures from the records and logs a decision from an action', async (t) => {
    const data = (await api(admin, 'GET', '/api/executive/cockpit')).body;
    t.check('the cockpit API answers with tiles and a risk score', data?.tiles?.bookings && typeof data.risk?.score === 'number', JSON.stringify(data).slice(0, 200));
    const page = await open(admin, '/executive/cockpit');
    for (const h of ['Bookings', 'Gross Margin', 'On-Time Delivery', 'Backlog', 'Inventory', 'Receivables', 'Throughput', 'Safety']) {
      t.check(`tile ${h} is shown`, await page.getByText(h, { exact: false }).first().isVisible().catch(() => false));
    }
    const v = data.tiles.backlog.backlogValue;
    const backlog = v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e4 ? `$${Math.round(v / 1e3).toLocaleString('en-US')}K` : `$${Math.round(v).toLocaleString('en-US')}`;
    t.check('the backlog figure is the one the server worked out', (await page.locator('main').innerText()).includes(backlog), backlog);
    t.check('the risk score is shown', await page.getByText(`RISK (${data.risk.score})`).isVisible().catch(() => false));
    const logs = page.getByRole('button', { name: 'Log decision' });
    if (t.check('there is a suggested action to log a decision from', (await logs.count()) > 0, `${data.risk.actions.length} actions`)) {
      await logs.first().click();
      const title = `Cockpit follow-up ${run}`;
      await dialog(page).getByLabel('Decision').fill(title);
      await dialog(page).getByRole('button', { name: 'Log decision' }).click();
      await page.getByText(/Decision .* logged/).first().waitFor({ timeout: 10000 }).catch(() => {});
      const found = (await api(admin, 'GET', `/api/executive/decisions?search=${encodeURIComponent(title)}`)).body;
      t.check('the decision is saved on the server', found?.data?.length === 1 && found.data[0].status === 'PENDING', JSON.stringify(found).slice(0, 200));
    }
    await page.getByRole('button', { name: 'Refresh' }).click();
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await reload(page);
    t.check('the cockpit comes back after a reload', await page.getByText('Receivables').first().isVisible().catch(() => false));
    await live(t, page, 'cockpit');
  });

  // ── Forecast explorer ──────────────────────────────────────────────────────────────────────────
  await sc('Forecast by branch in pounds shows its method, and a saved forecast survives a reload', async (t) => {
    const page = await open(admin, '/executive/forecast');
    t.check('the method rules are explained', await page.getByText(/moving average/i).first().isVisible().catch(() => false));
    await choose(page, page.locator('main'), 'Forecast by', 'Location');
    await page.getByRole('button', { name: 'Pounds' }).click();
    await page.getByRole('button', { name: '26 weeks' }).click();
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(800);
    const body = await page.locator('main').innerText();
    t.check('a forecast method is named for the series', /Holt|moving average|Not enough history/i.test(body), body.slice(0, 300));
    t.check('the P10 to P90 band is shown', /P10/.test(body) && /P90/.test(body));
    const note = `Branch plan ${run}`;
    await page.getByRole('button', { name: 'Save forecast' }).click();
    await dialog(page).getByLabel('Note (optional)').fill(note);
    await dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText('Forecast saved').waitFor({ timeout: 15000 }).catch(() => {});
    await reload(page);
    const row = page.getByRole('row').filter({ hasText: note });
    t.check('the saved forecast is listed after a reload', await row.first().isVisible().catch(() => false));
    const snaps = (await api(admin, 'GET', '/api/executive/forecast/snapshots')).body;
    const mine = snaps?.data?.find((s) => s.note === note);
    t.check('the saved forecast is by branch, in pounds, 26 weeks', mine && mine.groupBy === 'branch' && mine.measure === 'weight' && mine.horizon === '26W', JSON.stringify(mine));
    if (await row.first().isVisible().catch(() => false)) {
      await row.first().click();
      t.check('the saved forecast opens against what was ordered', await dialog(page).getByText('Saved forecast against what was ordered').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
      await dialog(page).getByRole('button', { name: 'Close' }).click();
    }
    await live(t, page, 'forecast');
  });

  // ── Decision log ───────────────────────────────────────────────────────────────────────────────
  await sc('A decision is logged, edited, approved, carried out and measured, and stays so after a reload', async (t) => {
    const page = await open(admin, '/executive/decisions');
    const title = `Add a second shift on the slitter ${run}`;
    await page.getByRole('button', { name: 'Log decision' }).click();
    const d = dialog(page);
    await choose(page, d, 'Type', 'Capacity');
    await d.getByLabel(/^Decision\b/).fill(title);
    await d.getByLabel('Why, and what was weighed').fill('Slitter backlog is over two weeks.');
    await d.getByLabel('Conditions (one per line)').fill('Two operators hired\nOvertime ends');
    await d.getByLabel('Expected outcome (one per line, name: figure)').fill('backlog days: 5\nmargin: +1 pts');
    await d.getByRole('button', { name: 'Log decision' }).click();
    // Once saved, the new decision opens.
    t.check('the new decision is saved and opens', await dialog(page).getByText(title).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
    await dialog(page).getByRole('button', { name: 'Edit' }).click();
    await dialog(page).getByLabel(/^Decision\b/).fill(`${title} (night)`);
    await dialog(page).getByRole('button', { name: 'Save changes' }).click();
    await page.waitForTimeout(800);
    await dialog(page).getByRole('button', { name: 'Approve' }).click();
    await page.waitForTimeout(800);
    await dialog(page).getByRole('button', { name: 'Mark carried out' }).click();
    await page.waitForTimeout(800);
    await dialog(page).getByRole('button', { name: 'Record outcome' }).first().click();
    await dialog(page).getByLabel('Actual outcome (one per line, name: figure)').fill('backlog days: 6\nmargin: +1.2 pts');
    await dialog(page).getByRole('button', { name: 'Record outcome' }).click();
    await page.waitForTimeout(1000);
    await page.keyboard.press('Escape');
    await reload(page);
    await page.locator('main').getByLabel('Search', { exact: true }).fill(run);
    await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(800);
    const after = page.getByRole('row').filter({ hasText: `${title} (night)` });
    t.check('after a reload the edited decision is listed as executed', /Executed/.test(await after.first().innerText().catch(() => '')), await after.first().innerText().catch(() => 'missing'));
    const saved = (await api(admin, 'GET', `/api/executive/decisions?search=${encodeURIComponent(run)}`)).body?.data?.find((x) => x.title === `${title} (night)`);
    t.check('the server has the edit, the status and both outcomes', saved && saved.status === 'EXECUTED' && saved.actualOutcome && saved.predictedOutcome && saved.conditions?.length === 2, JSON.stringify(saved).slice(0, 300));
    await choose(page, page.locator('main'), 'Status', 'Executed');
    await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(600);
    t.check('the status filter keeps it', await after.first().isVisible().catch(() => false));
    await page.getByRole('button', { name: 'Board summary' }).click();
    t.check('the board summary opens', await dialog(page).getByText(/Board summary/).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await live(t, page, 'decision log');
  });

  // ── Returns (RMA) ──────────────────────────────────────────────────────────────────────────────
  await sc('An RMA is authorized, received for inspection, failed at inspection and credited', async (t) => {
    // Free stock to take the return back into, in the unit the order line is counted in.
    const stock = (await api(admin, 'GET', '/api/inventory?limit=1000')).body;
    const freeIn = (unit) => (Array.isArray(stock) ? stock : stock?.data || []).find((s) => s.unit === unit && s.status === 'ACTIVE' && s.coil?.status === 'AVAILABLE');
    let order = null; let line = null; let into = null;
    for (let i = 1; i <= 160 && !order; i++) {
      const num = `SO-2${String(i).padStart(5, '0')}`;
      const r = await api(admin, 'GET', `/api/returns/eligible?orderNumber=${num}`);
      const l = r.status === 200 && r.body.lines.find((x) => x.returnable >= 1 && freeIn(x.unit));
      if (l) { order = r.body; line = l; into = freeIn(l.unit); }
    }
    if (!t.check('the data pack has a shipped order with something left to return, and free stock to take it into', order)) return;
    const page = await open(admin, '/customer-quality/rma');
    t.check('the stage cards are shown', await page.getByText('Received, in inspection').first().isVisible().catch(() => false));
    await page.getByRole('button', { name: 'New RMA' }).click();
    const d = dialog(page);
    await d.getByLabel('Sales order number').fill(order.orderNumber);
    await d.getByRole('button', { name: 'Find order' }).click();
    await d.getByLabel(`Quantity to return for line ${line.lineNumber}`).fill('1');
    await d.getByLabel('Reason for the return (required)').fill(`Edge damage on arrival ${run}`);
    await d.getByRole('button', { name: 'Authorize return' }).click();
    const notice = page.getByText(/RMA-\d+ authorized/);
    await notice.waitFor({ timeout: 10000 }).catch(() => {});
    const number = ((await notice.innerText().catch(() => '')).match(/RMA-\d+/) || [])[0];
    if (!t.check('the RMA is authorized and numbered', number)) return;
    await page.waitForTimeout(500);
    await dialog(page).getByRole('button', { name: 'Receive' }).click();
    await dialog(page).getByLabel('Stock item for line 1').fill(into.coil.coilNumber);
    await dialog(page).getByRole('button', { name: 'Receive' }).click();
    await page.getByText(new RegExp(`${number} received`)).waitFor({ timeout: 10000 }).catch(() => {});
    let ret = (await api(admin, 'GET', `/api/returns?search=${number}`)).body.data.find((r) => r.returnNumber === number);
    t.check('received for inspection, the RMA waits in inspection with the material on hold', ret?.stage === 'INSPECTION' && ret.lines.some((l) => l.inspection?.status === 'WAITING'), JSON.stringify(ret?.lines?.map((l) => l.inspection)));
    await dialog(page).getByRole('button', { name: 'Record inspection' }).click();
    await choose(page, dialog(page), 'Result', 'Failed: scrap it');
    await dialog(page).getByLabel('Why it failed (required)').fill('Edges cracked beyond tolerance');
    await dialog(page).getByRole('button', { name: 'Record inspection' }).click();
    await page.getByText(`${number}: inspection recorded.`).waitFor({ timeout: 10000 }).catch(() => {});
    await page.keyboard.press('Escape');
    await reload(page);
    await page.locator('main').getByLabel('Search', { exact: true }).fill(number);
    await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(800);
    ret = (await api(admin, 'GET', `/api/returns?search=${number}`)).body.data.find((r) => r.returnNumber === number);
    t.check('after the failed inspection the material is scrapped and the hold is off', ret.lines.every((l) => !l.inspection || l.inspection.status === 'FAILED') && ret.lines.some((l) => l.disposition === 'SCRAP'), JSON.stringify(ret.lines));
    t.check('the RMA is credited or closed', ['CREDITED', 'CLOSED', 'CREDIT_PENDING'].includes(ret.stage), ret.stage);
    const rowText = await page.getByRole('row').filter({ hasText: number }).first().innerText().catch(() => '');
    t.check('after a reload the list shows the RMA at its stage', /Credited|Closed|credit not issued/.test(rowText), rowText);
    const before = (await api(admin, 'GET', '/api/returns/summary')).body;
    await page.locator('main').getByLabel('Search', { exact: true }).fill('');
    await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(600);
    await page.getByText('Authorized, waiting for material').first().click();
    await page.waitForTimeout(400);
    const rows = await page.locator('tbody tr').count();
    t.check('clicking a stage card lists that stage only', rows === Math.max(before.stages.AUTHORIZED, 1) || rows === before.stages.AUTHORIZED, `${rows} rows vs ${before.stages.AUTHORIZED}`);
    await live(t, page, 'RMA');
  });

  await sc('An authorized RMA can be cancelled, and stays cancelled after a reload', async (t) => {
    // An RMA authorized for this run (the earlier runs may have received or cancelled the ones on file).
    let order = null;
    for (let i = 1; i <= 160 && !order; i++) {
      const r = await api(admin, 'GET', `/api/returns/eligible?orderNumber=SO-2${String(i).padStart(5, '0')}`);
      if (r.status === 200 && r.body.lines.some((l) => l.returnable >= 1)) order = r.body;
    }
    const l = order?.lines.find((x) => x.returnable >= 1);
    const made = order && await api(admin, 'POST', '/api/returns', { orderId: order.orderId, reason: `Customer ordered the wrong size ${run}`, lines: [{ orderLineId: l.orderLineId, quantity: 1, disposition: 'SCRAP' }] });
    const pending = made?.status === 201 ? made.body : null;
    if (!t.check('an RMA is authorized for this run', pending?.stage === 'AUTHORIZED', JSON.stringify(made?.body))) return;
    const page = await open(admin, '/customer-quality/rma');
    await page.locator('main').getByLabel('Search', { exact: true }).fill(pending.returnNumber);
    await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(800);
    await page.getByRole('row').filter({ hasText: pending.returnNumber }).first().click();
    await dialog(page).getByRole('button', { name: 'Cancel RMA' }).click();
    await page.getByText(`${pending.returnNumber} cancelled.`).waitFor({ timeout: 10000 }).catch(() => {});
    await page.keyboard.press('Escape');
    await reload(page);
    const again = (await api(admin, 'GET', `/api/returns?search=${pending.returnNumber}`)).body.data.find((r) => r.id === pending.id);
    t.check('the RMA is cancelled on the server', again?.stage === 'CANCELLED', again?.stage);
    await live(t, page, 'RMA cancel');
  });

  // ── Credit memo requests ───────────────────────────────────────────────────────────────────────
  await sc('A CSR raises a credit request; a manager approves it and the credit memo posts to the invoice', async (t) => {
    const invoices = (await api(csr, 'GET', '/api/returns/credit-requests/invoices')).body?.data || [];
    const inv = invoices.find((i) => i.left >= 200);
    if (!t.check('the CSR can see an invoice with room to credit', inv, JSON.stringify(invoices.slice(0, 2)))) return;
    const page = await open(csr, '/customer-quality/credits');
    t.check('the approval levels are explained', await page.getByText('Who approves').isVisible().catch(() => false));
    await page.getByRole('button', { name: 'New credit request' }).click();
    const d = dialog(page);
    await d.getByLabel('Find the invoice').fill(inv.invoiceNumber);
    await page.waitForTimeout(900);
    await d.getByRole('row').filter({ hasText: inv.invoiceNumber }).first().click();
    await d.getByLabel('Amount to credit').fill('125.50');
    await choose(page, d, 'Reason', 'Pricing error on the invoice');
    await d.getByLabel('Explain the credit (required)').fill(`Quoted price not applied ${run}`);
    await d.getByRole('button', { name: 'Submit for approval' }).click();
    const notice = page.getByText(/CR-\d+ submitted for approval/);
    await notice.waitFor({ timeout: 10000 }).catch(() => {});
    const number = ((await notice.innerText().catch(() => '')).match(/CR-\d+/) || [])[0];
    if (!t.check('the request is raised and numbered', number)) return;
    await reload(page);
    t.check('after a reload the request is waiting', await page.getByRole('row').filter({ hasText: number }).first().isVisible().catch(() => false));
    await live(t, page, 'credits (CSR)');

    const boss = await open(admin, '/customer-quality/credits');
    await boss.locator('main').getByLabel('Search', { exact: true }).fill(number);
    await boss.waitForLoadState('networkidle').catch(() => {}); await boss.waitForTimeout(800);
    await boss.getByRole('row').filter({ hasText: number }).first().click();
    await dialog(boss).getByRole('button', { name: 'Approve and post' }).click();
    const posted = boss.getByText(new RegExp(`${number} approved. Credit memo`));
    t.check('the approval posts a credit memo', await posted.waitFor({ timeout: 15000 }).then(() => true).catch(() => false));
    await reload(boss);
    const req = (await api(admin, 'GET', `/api/returns/credit-requests?status=ALL&search=${number}`)).body.data[0];
    t.check('the request is approved with its credit memo and decision', req?.status === 'APPROVED' && req.creditMemo?.invoiceNumber && req.decisions.some((x) => x.decision === 'APPROVE'), JSON.stringify(req).slice(0, 300));
    const after = (await api(admin, 'GET', `/api/returns/credit-requests/invoices?search=${inv.invoiceNumber}`)).body.data.find((i) => i.id === inv.id);
    t.check('the invoice shows the credit', after && Math.abs(after.credited - inv.credited - 125.5) < 0.01, JSON.stringify(after));
    await live(t, boss, 'credits (manager)');
  });

  await sc('A credit request is rejected with a reason; the requester can neither approve nor reject their own', async (t) => {
    const invoices = (await api(csr, 'GET', '/api/returns/credit-requests/invoices')).body.data;
    const inv = invoices.find((i) => i.left >= 200);
    const mine = await api(csr, 'POST', '/api/returns/credit-requests', { invoiceId: inv.id, amount: 60, reasonCode: 'GOODWILL', reason: `Goodwill on a late load ${run}` });
    if (!t.check('a request is raised through the API', mine.status === 201, JSON.stringify(mine.body))) return;
    const own = await api(admin, 'POST', '/api/returns/credit-requests', { invoiceId: inv.id, amount: 40, reasonCode: 'OTHER', reason: `Freight rounding ${run}` });
    const selfApprove = await api(admin, 'POST', `/api/returns/credit-requests/${own.body.id}/approve`, {});
    t.check('the requester is refused approval of their own request', selfApprove.status === 403 || selfApprove.status === 409, `${selfApprove.status} ${JSON.stringify(selfApprove.body)}`);
    const selfReject = await api(admin, 'POST', `/api/returns/credit-requests/${own.body.id}/reject`, { comments: 'Not needed after all' });
    t.check('the requester is refused rejection of their own request', selfReject.status === 403 || selfReject.status === 409, `${selfReject.status} ${JSON.stringify(selfReject.body)}`);
    const page = await open(admin, '/customer-quality/credits');
    // The requester withdraws their own instead.
    await page.locator('main').getByLabel('Search', { exact: true }).fill(own.body.number);
    await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(800);
    await page.getByRole('row').filter({ hasText: own.body.number }).first().click();
    await dialog(page).getByRole('button', { name: 'Withdraw' }).click();
    await page.getByText(`${own.body.number} withdrawn.`).waitFor({ timeout: 10000 }).catch(() => {});
    t.check('the requester withdraws their own request', (await api(admin, 'GET', `/api/returns/credit-requests/${own.body.id}`)).body.status === 'CANCELLED');
    const number = mine.body.number;
    await page.locator('main').getByLabel('Search', { exact: true }).fill(number);
    await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(800);
    await page.getByRole('row').filter({ hasText: number }).first().click();
    t.check('reject stays off until a reason is given', await dialog(page).getByRole('button', { name: 'Reject' }).isDisabled());
    await dialog(page).getByLabel('Comments (required to reject)').fill('Already settled on the next order');
    await dialog(page).getByRole('button', { name: 'Reject' }).click();
    await page.getByText(`${number} rejected.`).waitFor({ timeout: 10000 }).catch(() => {});
    await reload(page);
    await choose(page, page.locator('main'), 'Status', 'Rejected');
    await page.locator('main').getByLabel('Search', { exact: true }).fill(number);
    await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(800);
    t.check('after a reload it is listed as rejected', await page.getByRole('row').filter({ hasText: number }).first().isVisible().catch(() => false));
    const req = (await api(admin, 'GET', `/api/returns/credit-requests/${mine.body.id}`)).body;
    t.check('the rejection keeps its reason', req.status === 'REJECTED' && req.decisions.some((x) => x.decision === 'REJECT' && /settled/.test(x.comments)), JSON.stringify(req.decisions));
    await live(t, page, 'credits reject');
  });

  await browser.close();
  const failed = results.filter((r) => r.status !== 'PASS').length;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), app: APP, api: API, passed: results.length - failed, failed, results }, null, 2));
  console.log(`${results.length - failed} passed, ${failed} failed → ${OUT}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
