#!/usr/bin/env node
// Production Quality in a real browser, against a local QA database: the dashboard, inspections
// (record, look back, plans, mill and lab tests), NCRs through the material review board, SPC charts
// and the traceability search. Every screen is operated and reloaded; the check fails if a screen
// shows sample, demo or mock wording, if the browser logs an error, or if the API answers 5xx.
//   node qa/sim/ui-production-quality.cjs --app http://localhost:5261 --api http://localhost:3161
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5261');
const API = arg('api', 'http://localhost:3161');
const OUT = arg('out', 'qa/results/ui-production-quality.json');
const EMAIL = arg('email', 'qa-admin@qa.test');
const PASSWORD = 'qa-password-1';
const FORBIDDEN = /\b(sample|demo|mock(ed|up)?|test data|dummy|lorem ipsum|placeholder data|coming soon)\b/i;

(async () => {
  if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(API)) throw new Error('Refusing: the API is not local');
  const who = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) }).then((x) => x.json());
  if (!who.token) throw new Error('sign-in failed');
  const api = async (u) => { const r = await fetch(`${API}/api/production-quality${u}`, { headers: { authorization: `Bearer ${who.token}` } }); return r.json(); };

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [who.token, who.user]);
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  const errors = []; const serverErrors = [];
  page.on('pageerror', (e) => errors.push(`page: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('response', (r) => { if (/\/api\/production-quality/.test(r.url()) && r.status() >= 400) serverErrors.push(`${r.status()} ${r.request().method()} ${r.url()}`); });

  const checks = [];
  const check = (what, ok, detail = '') => { checks.push({ what, ok: Boolean(ok), detail: ok ? '' : String(detail).replace(/\s+/g, ' ').slice(0, 400) }); console.log(`${ok ? '✓' : '✗'} ${what}${ok ? '' : `  — ${String(detail).slice(0, 300)}`}`); };
  // Settled: no call to the API has been in flight for 400 ms.
  let inFlight = 0; let lastActivity = Date.now();
  const isApi = (r) => /\/api\/production-quality\//.test(r.url());
  page.on('request', (r) => { if (isApi(r)) { inFlight += 1; lastActivity = Date.now(); } });
  for (const ev of ['requestfinished', 'requestfailed']) page.on(ev, (r) => { if (isApi(r)) { inFlight = Math.max(0, inFlight - 1); lastActivity = Date.now(); } });
  page.on('framenavigated', (fr) => { if (fr === page.mainFrame() && !/^about:/.test(fr.url())) inFlight = 0; });
  const settle = async () => { const until = Date.now() + 6000; await page.waitForTimeout(500); while (Date.now() < until && (inFlight > 0 || Date.now() - lastActivity < 400)) await page.waitForTimeout(60); };
  const soon = async (fn, ms = 6000) => { const until = Date.now() + ms; for (;;) { const ok = await fn().catch(() => false); if (ok || Date.now() > until) return ok; await page.waitForTimeout(120); } };
  const main = () => page.locator('main').first();
  const text = async () => (await main().count() ? main().innerText() : page.locator('body').innerText());
  const clean = async (screen) => {
    // Record numbers that the QA database itself carries (J-DEMO-010, DEMO-SHEAR-01) are data, not
    // screen wording, so hyphenated upper-case codes are taken out before the wording is judged.
    const t = (await text()).replace(/\b[A-Z0-9]+(?:-[A-Z0-9#]+)+\b/g, '#'); const hit = t.match(FORBIDDEN);
    check(`${screen}: no sample, demo or mock wording`, !hit, hit ? `"${t.slice(Math.max(0, hit.index - 60), hit.index + 60)}"` : '');
    check(`${screen}: the browser logged no error`, errors.length === 0, errors.join(' | ')); errors.length = 0;
    check(`${screen}: no failed call to the server`, serverErrors.length === 0, serverErrors.join(' | ')); serverErrors.length = 0;
  };
  const choose = async (scope, label, option) => { await scope.getByLabel(label, { exact: true }).first().click(); await page.getByRole('option', { name: option }).first().click(); };
  const lookup = async (scope, label, typed) => {
    const box = scope.getByLabel(label, { exact: true }).first();
    await box.click(); if (typed) await box.fill(typed);
    const first = page.getByRole('listbox').getByRole('option').first();
    await first.waitFor(); const picked = (await first.innerText()).split('\n')[0]; await first.click(); return picked;
  };
  const run = Date.now().toString(36).toUpperCase();
  let crashed = '';
  try {
    // ── Dashboard ────────────────────────────────────────────────────────────────────────────
    const dash = await api('/dashboard?days=90');
    await page.goto(`${APP}/production-quality/dashboard`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Production quality', exact: true }).waitFor(); await settle();
    check('dashboard: the old sample banner is gone', !(await page.getByText(/sample screen|not connected|example data/i).count()));
    await choose(page, 'Period', 'Last 90 days'); await settle();
    check('dashboard: the period is kept in the address', /days=90/.test(page.url()), page.url());
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByRole('heading', { name: 'Production quality', exact: true }).waitFor(); await settle();
    const dashText = await text();
    check('dashboard: first pass yield matches the server after a reload', dashText.includes(`${dash.kpis.firstPassYield}%`), `${dash.kpis.firstPassYield}% not in page`);
    check('dashboard: NCR count matches the server', new RegExp(`NCRs raised\\s*${dash.kpis.ncrsRaised}\\b`).test(dashText), `expected ${dash.kpis.ncrsRaised}`);
    check('dashboard: defects and work centers are listed', (await page.getByRole('list').count()) >= 2);
    check('dashboard: the MRB queue is listed', await page.getByRole('table', { name: 'NCRs waiting for the material review board' }).locator('tbody tr').count() > 0);
    check('dashboard: out-of-control characteristics are listed', await page.getByRole('table', { name: 'Characteristics out of control' }).locator('tbody tr').count() > 0);
    await page.getByText('By cost', { exact: true }).first().click();
    await clean('dashboard');
    await page.getByRole('table', { name: 'Characteristics out of control' }).locator('tbody tr').first().click();
    await page.getByRole('heading', { name: 'SPC charts', exact: true }).waitFor();
    check('dashboard: an out-of-control row opens its chart', /characteristicId=/.test(page.url()), page.url());

    // ── Inspection plans ─────────────────────────────────────────────────────────────────────
    const planName = `Deburr check ${run}`;
    await page.goto(`${APP}/production-quality/inspections?tab=plans`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'New plan', exact: true }).click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Plan name/).fill(planName);
    await choose(dialog, /^Kind of work/, /.+/);
    await dialog.getByLabel('Characteristic 1 name').fill('Edge burr height');
    await dialog.getByLabel('Characteristic 1 upper limit').fill('0.012');
    await dialog.getByLabel('Characteristic 1 readings per inspection').fill('3');
    await dialog.getByRole('button', { name: 'Add a characteristic' }).click();
    await dialog.getByLabel('Characteristic 2 name').fill('Flatness');
    await dialog.getByLabel('Characteristic 2 upper limit').fill('0.125');
    await dialog.getByRole('button', { name: 'Create plan', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' }); await settle();
    const card = () => page.locator('.MuiPaper-root', { hasText: planName }).last();
    check('plans: a new plan is saved with both characteristics', /Flatness/.test(await card().innerText()) && /Revision 1/.test(await card().innerText()), await card().innerText().catch((e) => e.message));
    await card().getByRole('button', { name: 'Edit', exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Characteristic 1 upper limit').fill('0.010');
    await dialog.getByRole('button', { name: 'Remove characteristic 2' }).click();
    await dialog.getByRole('button', { name: 'Save plan', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' }); await settle();
    await card().getByRole('button', { name: 'Retire', exact: true }).click(); await settle();
    check('plans: a plan can be retired', await soon(async () => /Retired/.test(await card().innerText())));
    await choose(page, 'Status', 'Active'); await settle();
    check('plans: the status filter hides the retired plan', !(await page.getByText(planName).count()));
    await choose(page, 'Status', 'Every status'); await settle();
    await card().getByRole('button', { name: 'Make active', exact: true }).click(); await settle();
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByText(planName).first().waitFor(); await settle();
    const cardText = await card().innerText();
    check('plans: the edit and the activation survive a reload', /Active/.test(cardText) && /0\.01\b/.test(cardText) && !/Flatness/.test(cardText) && /Revision 2/.test(cardText), cardText);
    await clean('inspection plans');

    // ── Record an inspection that passes, then one that fails and raises an NCR ───────────────
    await page.goto(`${APP}/production-quality/inspections`, { waitUntil: 'domcontentloaded' });
    await page.getByLabel(/^Inspection plan/).waitFor();
    await choose(page, /^Inspection plan/, new RegExp(planName));
    await choose(page, 'Work center', /·/);
    for (const [i, v] of [[1, '0.004'], [2, '0.006'], [3, '0.005']]) await page.getByLabel(`Edge burr height reading ${i}`).fill(v);
    await page.getByRole('button', { name: 'Save inspection', exact: true }).click();
    const savedAlert = page.getByRole('alert').filter({ hasText: /IR-\d+ saved/ });
    await savedAlert.waitFor();
    check('record: an inspection inside its limits is saved as passed', /every reading is inside its limits/.test(await savedAlert.innerText()), await savedAlert.innerText());
    await page.getByRole('button', { name: 'Record another', exact: true }).click();
    for (const [i, v] of [[1, '0.004'], [2, '0.019'], [3, '0.005']]) await page.getByLabel(`Edge burr height reading ${i}`).fill(v);
    check('record: a reading outside its limits is flagged before saving', await page.getByText('Out of limits', { exact: true }).isVisible());
    await page.getByRole('button', { name: 'Save as failed', exact: true }).click();
    await savedAlert.waitFor();
    const failedNumber = (await savedAlert.innerText()).match(/IR-\d+/)[0];
    check('record: the failed inspection says what failed', /1 reading is outside the limits \(Edge burr height\)/.test(await savedAlert.innerText()), await savedAlert.innerText());
    await savedAlert.getByRole('button', { name: 'Raise NCR', exact: true }).click();
    dialog = page.getByRole('dialog');
    const ncrTitle = `Edge burr over limit ${run}`;
    await choose(dialog, /^Defect/, /Burr/i);
    await dialog.getByLabel(/^What is wrong, in a few words/).fill(ncrTitle);
    await dialog.getByLabel('Quantity affected').fill('12');
    await dialog.getByRole('button', { name: 'Raise NCR', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const raised = (await savedAlert.innerText()).match(/NCR-\d+/);
    check('record: the NCR is raised from the failed inspection', Boolean(raised), await savedAlert.innerText());
    await clean('record an inspection');

    // ── Recorded inspections ─────────────────────────────────────────────────────────────────
    await page.getByRole('tab', { name: 'Recorded inspections' }).click();
    await page.getByRole('table', { name: 'Recorded inspections' }).locator('tbody tr').first().waitFor(); await settle();
    await choose(page, 'Result', 'Failed'); await settle();
    const recordRows = page.getByRole('table', { name: 'Recorded inspections' }).locator('tbody tr');
    const rowTexts = await recordRows.allInnerTexts();
    check('records: the result filter shows only failed inspections', rowTexts.length > 0 && rowTexts.every((t) => /Failed/.test(t)) && rowTexts.some((t) => t.includes(failedNumber)), rowTexts.slice(0, 3).join(' / '));
    await page.reload({ waitUntil: 'domcontentloaded' }); await recordRows.first().waitFor(); await settle();
    check('records: the filter survives a reload', /result=FAIL/.test(page.url()) && (await recordRows.allInnerTexts()).every((t) => /Failed/.test(t)));
    await recordRows.filter({ hasText: failedNumber }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('table', { name: 'Readings of this inspection' }).waitFor();
    const detail = await dialog.innerText();
    check('records: the detail shows the readings and the NCR', detail.includes('0.019') && raised && detail.includes(raised[0]), detail);
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await page.getByLabel('Search', { exact: true }).fill(failedNumber); await page.getByRole('button', { name: 'Search', exact: true }).click(); await settle();
    check('records: search finds one inspection by number', (await recordRows.count()) === 1 && (await recordRows.first().innerText()).includes(failedNumber), `${page.url()} ${(await recordRows.allInnerTexts()).join(' / ')}`);
    await clean('recorded inspections');

    // ── Mill and lab tests ───────────────────────────────────────────────────────────────────
    await page.getByRole('tab', { name: 'Mill and lab tests' }).click();
    await page.getByRole('button', { name: 'Enter a test result', exact: true }).click();
    dialog = page.getByRole('dialog');
    const heatNumber = await lookup(dialog, 'Heat', '');
    const cert = `MTR-${run}`;
    await dialog.getByLabel('Certificate number').fill(cert);
    await dialog.getByLabel('Mill or lab').fill('Nucor Steel Berkeley');
    await dialog.getByLabel('Result 1 value').fill('52.4'); await dialog.getByLabel('Result 1 minimum').fill('50');
    await dialog.getByLabel('Result 2 value').fill('71.8'); await dialog.getByLabel('Result 2 minimum').fill('65');
    await dialog.getByLabel('Result 3 value').fill('17'); await dialog.getByLabel('Result 3 minimum').fill('21');
    check('tests: a result under its minimum is called out', /Elongation outside the limits/.test(await dialog.innerText()));
    await dialog.getByRole('button', { name: 'Save test', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' }); await settle();
    const testRowsUi = page.getByRole('table', { name: 'Mill and lab test results' }).locator('tbody tr');
    await page.getByLabel('Search', { exact: true }).fill(cert); await page.getByRole('button', { name: 'Search', exact: true }).click(); await settle();
    const testRow = await testRowsUi.first().innerText();
    check('tests: the entered test is listed with its verdict', (await testRowsUi.count()) === 1 && testRow.includes(cert) && /Fail/.test(testRow) && testRow.includes(heatNumber.split(' ')[0]), testRow);
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByRole('table', { name: 'Mill and lab test results' }).waitFor(); await settle();
    check('tests: the tab survives a reload', await page.getByRole('tab', { name: 'Mill and lab tests' }).getAttribute('aria-selected') === 'true');
    await choose(page, 'Verdict', 'Fail'); await settle();
    check('tests: the verdict filter keeps the failed test', (await testRowsUi.allInnerTexts()).some((t) => t.includes(cert)));
    await clean('mill and lab tests');

    // ── NCRs: edit, propose, sign off, close; raise with a hold and cancel ────────────────────
    await page.goto(`${APP}/production-quality/ncr`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Nonconformances', exact: true }).waitFor(); await settle();
    const ncrRows = page.getByRole('table', { name: 'Nonconformance reports' }).locator('tbody tr');
    await page.getByText(/^Waiting for MRB \(\d+\)$/).click(); await settle();
    check('NCRs: the status filter shows only NCRs waiting for the board', (await ncrRows.count()) > 0 && (await ncrRows.allInnerTexts()).every((t) => /MRB/.test(t)), (await ncrRows.allInnerTexts()).slice(0, 2).join(' / '));
    await page.getByText(/^All open \(\d+\)$/).click();
    await page.getByLabel('Search', { exact: true }).fill(ncrTitle); await page.getByRole('button', { name: 'Search', exact: true }).click(); await settle();
    check('NCRs: search finds the NCR raised from the inspection', (await ncrRows.count()) === 1 && (await ncrRows.first().innerText()).includes(ncrTitle), await ncrRows.first().innerText().catch(() => 'no row'));
    await ncrRows.first().click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Edit', exact: true }).waitFor();
    check('NCRs: the detail links the failed inspection', (await dialog.innerText()).includes(failedNumber));
    await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
    await dialog.getByLabel('Quantity affected').fill('14');
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await dialog.getByText('Saved.').waitFor();
    await dialog.getByRole('button', { name: 'Propose disposition', exact: true }).click();
    await choose(dialog, /^Disposition/, /Rework/);
    await dialog.getByLabel(/^Why this is the right disposition/).fill('Burr can be removed on the deburring line; no dimensional loss.');
    await dialog.getByLabel('Rework ($)').fill('185.50');
    await dialog.getByRole('button', { name: 'Send to MRB', exact: true }).click();
    await dialog.getByText(/Sent to the material review board/).waitFor();
    await page.reload({ waitUntil: 'domcontentloaded' });
    dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Sign off (MRB)', exact: true }).waitFor();
    const afterReload = await dialog.innerText();
    check('NCRs: the open NCR, its edit and its proposal survive a reload', afterReload.includes('14') && /Rework/.test(afterReload) && afterReload.includes('$185.50'), afterReload);
    await dialog.getByRole('button', { name: 'Sign off (MRB)', exact: true }).click();
    await dialog.getByRole('button', { name: 'Sign off', exact: true }).click();
    await dialog.getByText(/Disposition signed off/).waitFor();
    await dialog.getByRole('button', { name: 'Close NCR', exact: true }).click();
    await dialog.getByLabel(/^Root cause/).fill('Shear blade clearance had opened up after the last blade change.');
    await dialog.getByLabel(/^What was done about it/).fill('Clearance reset to 8 percent of thickness; first-piece burr check added to the setup sheet.');
    await dialog.getByRole('button', { name: 'Close NCR', exact: true }).last().click();
    await dialog.getByText(/NCR closed/).waitFor();
    const history = await dialog.innerText();
    check('NCRs: the history shows every step', /raised/i.test(history) && /signed|approved/i.test(history) && /closed/i.test(history), history.slice(-600));
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    const viaApi = (await api(`/ncrs?status=CLOSED&q=${encodeURIComponent(ncrTitle)}`)).data[0];
    check('NCRs: the server has it closed with its cost', viaApi && viaApi.status === 'CLOSED' && Number(viaApi.costTotal) === 185.5 && Number(viaApi.qtyAffected) === 14, JSON.stringify(viaApi || null).slice(0, 300));

    await page.goto(`${APP}/production-quality/ncr`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Raise NCR', exact: true }).click();
    dialog = page.getByRole('dialog');
    const heldTitle = `Coil edge damage ${run}`;
    await choose(dialog, 'Found at', /Receiving|Incoming/i);
    await choose(dialog, /^Defect/, /.+/);
    await dialog.getByLabel(/^What is wrong, in a few words/).fill(heldTitle);
    const tag = await lookup(dialog, 'Stock item (tag number)', '');
    await dialog.getByRole('button', { name: 'Raise NCR', exact: true }).click();
    // The new NCR opens as soon as it is raised.
    await dialog.getByRole('button', { name: 'Cancel NCR', exact: true }).waitFor(); await settle();
    check('NCRs: a raised NCR opens and is in the address', /ncr=/.test(page.url()) && (await dialog.innerText()).includes(heldTitle), page.url());
    const held = (await api(`/ncrs?q=${encodeURIComponent(heldTitle)}`)).data[0];
    check('NCRs: raising against a stock item puts it on hold', held && held.hold && held.hold.status === 'ACTIVE' && /hold/i.test(await dialog.innerText()), `${tag}: ${JSON.stringify(held && held.hold)}`);
    await dialog.getByRole('button', { name: 'Cancel NCR', exact: true }).click();
    await dialog.getByLabel(/^Why it is cancelled/).fill('Raised against the wrong tag.');
    await dialog.getByRole('button', { name: 'Cancel NCR', exact: true }).last().click();
    await dialog.getByText(/NCR cancelled/).waitFor();
    const cancelled = (await api(`/ncrs?status=CANCELLED&q=${encodeURIComponent(heldTitle)}`)).data[0];
    check('NCRs: cancelling releases the hold', cancelled && cancelled.status === 'CANCELLED' && cancelled.hold && cancelled.hold.status !== 'ACTIVE', JSON.stringify(cancelled || null).slice(0, 300));
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await clean('NCRs');

    // ── SPC charts ───────────────────────────────────────────────────────────────────────────
    await page.goto(`${APP}/production-quality/spc`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('list', { name: 'Charts' }).waitFor(); await settle();
    await page.getByLabel('Out of control only').check();
    const chartItems = page.getByRole('list', { name: 'Charts' }).getByRole('button');
    check('SPC: charts that are out of control are listed', (await chartItems.count()) > 0 && (await chartItems.allInnerTexts()).every((t) => /Out of control/.test(t)));
    await chartItems.first().click(); await settle();
    check('SPC: the chosen chart is in the address', /characteristicId=.+workCenterId=/.test(page.url()), page.url());
    check('SPC: two control charts are drawn', (await page.locator('main svg[role="img"]').count()) >= 2);
    check('SPC: flagged points and their rules are listed', (await page.getByRole('table', { name: 'Rule violations' }).locator('tbody tr').count()) > 0);
    check('SPC: capability is worked out', /Cpk/.test(await text()) && /Ppk/.test(await text()));
    await choose(page, 'Period', 'Last 60 days'); await settle();
    await choose(page, 'Control limits from', 'Every inspection in the period'); await settle();
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByRole('list', { name: 'Charts' }).waitFor(); await settle();
    check('SPC: period, baseline and chart survive a reload', /days=60/.test(page.url()) && /baseline=all/.test(page.url()) && (await page.locator('main svg[role="img"]').count()) >= 2 && /limits from all of them/.test(await text()), page.url());
    await page.locator('main svg[role="img"]').first().hover({ position: { x: 300, y: 100 } });
    await page.getByRole('button', { name: /readings|table/i }).first().click();
    check('SPC: the readings behind the chart open as a table', (await page.getByRole('table', { name: 'Readings behind the chart' }).locator('tbody tr').count()) > 5);
    await page.getByLabel('Find a characteristic or machine').fill(planName.slice(0, 4) === 'Debu' ? 'Edge burr height' : '');
    await clean('SPC charts');

    // ── Traceability search ──────────────────────────────────────────────────────────────────
    const anNcr = (await api('/ncrs?status=CLOSED&limit=50')).data.find((n) => n.job);
    await page.goto(`${APP}/production-quality/trace`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Traceability search', exact: true }).waitFor();
    await page.getByLabel('Number or name').fill('zzqx-none'); await page.getByRole('button', { name: 'Search', exact: true }).click();
    check('trace: a search with no match says so', await page.getByText(/Nothing found for/).waitFor().then(() => true).catch(() => false));
    await page.getByLabel('Number or name').fill(anNcr.job.jobNumber); await page.getByRole('button', { name: 'Search', exact: true }).click();
    const results = page.getByRole('list', { name: 'Search results' }).getByRole('button');
    await results.first().waitFor();
    await results.filter({ hasText: anNcr.job.jobNumber }).first().click(); await settle();
    check('trace: picking a result puts it in the address', /type=job/.test(page.url()) && /id=/.test(page.url()), page.url());
    const traceText = await text();
    check('trace: the job trace shows its NCR and inspections', traceText.includes(anNcr.ncrNumber) && /Timeline/.test(traceText), traceText.slice(0, 500));
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByRole('tab', { name: /Timeline/ }).waitFor(); await settle();
    check('trace: the trace survives a reload', (await text()).includes(anNcr.ncrNumber));
    await choose(page, 'Look for', /Heat/); await page.getByLabel('Number or name').fill(heatNumber.split(' ')[0]); await page.getByRole('button', { name: 'Search', exact: true }).click();
    await results.first().waitFor(); await results.first().click(); await settle();
    check('trace: a heat trace opens', /type=heat/.test(page.url()) && (await text()).includes(heatNumber.split(' ')[0]), page.url());
    await clean('traceability search');

    // ── Tidy up: retire the plan made for this run so it stops being offered ──────────────────
    await page.goto(`${APP}/production-quality/inspections?tab=plans`, { waitUntil: 'domcontentloaded' });
    await page.getByText(planName).first().waitFor();
    await card().getByRole('button', { name: 'Retire', exact: true }).click(); await settle();
    check('plans: a plan with inspections can be retired but not deleted', await soon(async () => /Retired/.test(await card().innerText()) && !(await card().getByRole('button', { name: 'Delete', exact: true }).count())), await card().innerText());
    await clean('retire plan');
  } catch (e) { crashed = e.stack || e.message; check('the run finished', false, crashed); await page.screenshot({ path: 'qa/results/ui-production-quality-failure.png', fullPage: true }).catch(() => {}); }
  await browser.close();
  const failed = checks.filter((c) => !c.ok);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ ranAt: new Date().toISOString(), app: APP, api: API, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
  console.log(`\n${checks.length - failed.length} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
