#!/usr/bin/env node
// Supplier quality and customer quality in a real browser, against a local QA database:
// Suppliers, Inbound Receiving, IQC Inspections, Supplier Nonconformances, SCAR Management,
// Supplier Scorecards, Claims Inbox and CAR Management. Every screen is operated (create, edit,
// status changes, filters) and reloaded to see that what was done is still there. The check fails
// if a screen shows sample, demo or mock wording, if the browser logs an error, or if a call to
// these two APIs fails.
//   node qa/sim/ui-supplier-quality.cjs --app http://localhost:5277 --api http://localhost:3477
// The QA database needs the data pack (prisma/data-pack/supplier-quality.sql); the run receives its own stock
// when fewer than three receipts are waiting.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5277');
const API = arg('api', 'http://localhost:3477');
const OUT = arg('out', 'qa/results/ui-supplier-quality.json');
const EMAIL = arg('email', 'qa-admin@qa.test');
const PASSWORD = 'qa-password-1';
const FORBIDDEN = /\b(sample|demo|mock(ed|up)?|test data|dummy|lorem ipsum|placeholder|coming soon)\b/i;
// A real one-pixel PNG, for the claim photo.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

(async () => {
  if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(API)) throw new Error('Refusing: the API is not local');
  const who = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) }).then((x) => x.json());
  if (!who.token) throw new Error('sign-in failed');
  const api = async (u, method = 'GET', body) => {
    const r = await fetch(`${API}/api${u}`, { method, headers: { authorization: `Bearer ${who.token}`, ...(body && { 'content-type': 'application/json' }) }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  };
  const SQ = '/supplier-quality'; const CQ = '/customer-quality';

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [who.token, who.user]);
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  const errors = []; const serverErrors = [];
  page.on('pageerror', (e) => errors.push(`page: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  const isApi = (r) => /\/api\/(supplier-quality|customer-quality)\//.test(r.url());
  page.on('response', (r) => { if (isApi(r) && r.status() >= 400) serverErrors.push(`${r.status()} ${r.request().method()} ${r.url()}`); });

  const checks = [];
  const check = (what, ok, detail = '') => { checks.push({ what, ok: Boolean(ok), detail: ok ? '' : String(detail).replace(/\s+/g, ' ').slice(0, 400) }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  -- ${String(detail).replace(/\s+/g, ' ').slice(0, 300)}`}`); };
  // Settled: no call to the two APIs has been in flight for 400 ms.
  let inFlight = 0; let lastActivity = Date.now();
  page.on('request', (r) => { if (isApi(r)) { inFlight += 1; lastActivity = Date.now(); } });
  for (const ev of ['requestfinished', 'requestfailed']) page.on(ev, (r) => { if (isApi(r)) { inFlight = Math.max(0, inFlight - 1); lastActivity = Date.now(); } });
  page.on('framenavigated', (fr) => { if (fr === page.mainFrame() && !/^about:/.test(fr.url())) inFlight = 0; });
  const settle = async () => { const until = Date.now() + 8000; await page.waitForTimeout(450); while (Date.now() < until && (inFlight > 0 || Date.now() - lastActivity < 400)) await page.waitForTimeout(60); };
  const soon = async (fn, ms = 7000) => { const until = Date.now() + ms; for (;;) { const ok = await fn().catch(() => false); if (ok || Date.now() > until) return ok; await page.waitForTimeout(120); } };
  const bodyText = () => page.locator('body').innerText();
  const clean = async (screen) => {
    // Record numbers and codes the QA database itself carries are data, not screen wording.
    const t = (await bodyText()).replace(/\b[A-Z0-9]+(?:-[A-Z0-9#]+)+\b/g, '#').replace(/\S+@\S+/g, '#'); const hit = t.match(FORBIDDEN);
    check(`${screen}: no sample, demo or mock wording`, !hit, hit ? `"${t.slice(Math.max(0, hit.index - 60), hit.index + 60)}"` : '');
    check(`${screen}: the browser logged no error`, errors.length === 0, errors.join(' | ')); errors.length = 0;
    check(`${screen}: no failed call to the server`, serverErrors.length === 0, serverErrors.join(' | ')); serverErrors.length = 0;
  };
  // A refusal the check asked for: the failed call and the browser's own line about it are dropped; any other error stays.
  const refused = () => { serverErrors.length = 0; for (let i = errors.length - 1; i >= 0; i -= 1) if (/^console: Failed to load resource: .*\b(400|404|409)\b/.test(errors[i])) errors.splice(i, 1); };
  const f = (name, scope = page) => scope.locator(`[data-field="${name}"]`).first();
  const act = (name, scope = page) => scope.locator(`[data-action="${name}"]`).first();
  const dlg = (name) => page.locator(`[data-dialog="${name}"]`).first();
  const pick = async (field, option, scope = page) => { await f(field, scope).click(); await page.getByRole('option', { name: option }).first().click(); };
  const pickLabel = async (label, option, scope = page) => { await scope.getByLabel(label, { exact: true }).first().click(); await page.getByRole('option', { name: option }).first().click(); };
  const open = async (route, heading) => { await page.goto(`${APP}${route}`, { waitUntil: 'domcontentloaded' }); await page.getByRole('heading', { name: heading, exact: true, level: 1 }).waitFor(); await settle(); };
  const rowsIn = (table) => page.locator(`[data-table="${table}"] tbody tr[data-row]`);
  const tile = (label) => page.locator(`[data-tile="${label}"]`).first();
  const tileValue = async (label) => (await tile(label).locator('h5').innerText()).trim();
  const noBanner = async (screen) => check(`${screen}: the sample banner is gone`, !(await page.getByText(/sample screen|not connected to|example data|this screen shows sample/i).count()));
  const run = Date.now().toString(36).toUpperCase();
  let crashed = ''; let rmaId = null;
  try {
    // ── Suppliers ──────────────────────────────────────────────────────────────────────────────
    let summary = await api(`${SQ}/summary`);
    await open('/sqm/suppliers', 'Suppliers');
    await noBanner('suppliers');
    check('suppliers: the approval counts are the server\'s', (await tileValue('Approved')) === String(summary.suppliers.APPROVED) && (await tileValue('Disqualified')) === String(summary.suppliers.DISQUALIFIED), `${await tileValue('Approved')} vs ${summary.suppliers.APPROVED}`);
    const conditional = await api(`${SQ}/suppliers?status=CONDITIONAL`);
    await tile('Approved with conditions').click(); await settle();
    check('suppliers: the tile filters the list to that status', (await rowsIn('suppliers').count()) === Math.min(25, conditional.data.length) && conditional.data.length > 0, `${await rowsIn('suppliers').count()} rows, server ${conditional.data.length}`);
    await page.getByRole('button', { name: 'Clear filters' }).click(); await settle();
    await f('search').fill('zzqx-no-such-supplier'); await settle();
    check('suppliers: a search with no match says so', await soon(async () => (await page.getByText('No supplier matches these filters.').count()) === 1));
    await f('search').fill(''); await settle();
    const supplierName = `Ohio Valley Bar & Tube ${run}`;
    await act('add-supplier').click();
    await f('supplier-name').fill(supplierName); await f('supplier-city').fill('Marietta'); await f('supplier-state').fill('OH'); await f('supplier-commodities').fill('Bar, tube');
    await page.getByRole('button', { name: 'Add supplier', exact: true }).last().click(); await settle();
    const record = dlg('supplier-record');
    check('suppliers: a new supplier opens as pending', await soon(async () => /Pending/.test(await record.innerText()) && (await record.innerText()).includes(supplierName)), await record.innerText().catch(() => 'no record'));
    await act('edit-supplier', record).click(); await f('supplier-phone').fill('(740) 555-0188'); await page.getByRole('button', { name: 'Save', exact: true }).last().click(); await settle();
    check('suppliers: an edit is shown on the record', await soon(async () => (await record.innerText()).includes('(740) 555-0188')));
    await act('approve-conditional', record).click();
    const saveApproval = page.getByRole('button', { name: 'Save approval' });
    check('suppliers: conditions are required to approve with conditions', await saveApproval.isDisabled());
    await f('reason').fill('First three lots inspected in full'); await saveApproval.click(); await settle();
    check('suppliers: the approval status changes and is in the history', await soon(async () => /Conditional/.test(await record.innerText()) && (await record.innerText()).includes('First three lots inspected in full')));
    await record.getByRole('tab', { name: /Contacts/ }).click(); await act('add-contact', record).click();
    await f('contact-name').fill('Elaine Marsh'); await f('contact-title').fill('Quality Manager'); await f('contact-email').fill('emarsh@ohiovalleybar.com');
    await page.getByRole('button', { name: 'Save contact' }).click(); await settle();
    check('suppliers: a contact is added', await soon(async () => (await record.locator('[data-contact="Elaine Marsh"]').count()) === 1));
    await record.getByRole('button', { name: 'Edit Elaine Marsh' }).click(); await f('contact-phone').fill('(740) 555-0190'); await page.getByRole('button', { name: 'Save contact' }).click(); await settle();
    check('suppliers: the contact is changed', await soon(async () => (await record.innerText()).includes('(740) 555-0190')));
    await record.getByRole('tab', { name: /Certificates/ }).click(); await act('add-certificate', record).click();
    const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    await f('cert-number').fill(`QMS-${run}`); await f('cert-issuer').fill('SRI Quality System Registrar'); await f('cert-issued').fill(inDays(-1000)); await f('cert-expires').fill(inDays(20));
    await page.getByRole('button', { name: 'Save certificate' }).click(); await settle();
    check('suppliers: a certificate about to expire is flagged', await soon(async () => /Expires soon/.test(await record.innerText())));
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByRole('heading', { name: 'Suppliers', exact: true, level: 1 }).waitFor(); await settle();
    await f('search').fill(supplierName); await settle();
    const supRow = page.locator(`[data-table="suppliers"] tr[data-row="${supplierName}"]`);
    check('suppliers: after a reload the supplier is listed with its status, contact and certificate flag', await soon(async () => /Conditional/.test(await supRow.innerText()) && /Elaine Marsh/.test(await supRow.innerText()) && /Expires soon/.test(await supRow.innerText())), await supRow.innerText().catch(() => 'row not found'));
    const made = (await api(`${SQ}/suppliers?search=${encodeURIComponent(supplierName)}`)).data[0];
    check('suppliers: the server holds the same record', made && made.approvalStatus === 'CONDITIONAL' && made.primaryContact?.name === 'Elaine Marsh', JSON.stringify(made || {}).slice(0, 300));
    await supRow.click(); await settle();
    await dlg('supplier-record').getByRole('tab', { name: /Certificates/ }).click();
    await dlg('supplier-record').getByRole('button', { name: /^Remove ISO 9001/ }).click(); await page.getByRole('button', { name: 'Remove', exact: true }).click(); await settle();
    check('suppliers: a certificate can be removed', await soon(async () => /No certificates on file/.test(await dlg('supplier-record').innerText())));
    await clean('suppliers');

    // ── Inbound receiving ──────────────────────────────────────────────────────────────────────
    // The run brings its own receipts when the database has too few (D-009: the nightly fixture data has one), by
    // receiving stock the way the dock does: against a heat whose mill is on file, at a QA branch.
    {
      const free = (r) => r.itemStatus === 'AVAILABLE' && r.thicknessIn > 0 && r.unit === 'LB';
      const have = (await api(`${SQ}/receipts?days=90&state=AWAITING&limit=60`)).data.filter(free).length;
      if (have < 3) {
        const at = ((await api('/coils?search=QA-&limit=50')) || []).find((c) => c.coilNumber?.startsWith('QA-') && c.locationId);
        const suppliers = new Set(((await api(`${SQ}/suppliers?limit=200`)).data || []).map((x) => x.id));
        const heats = await api('/heats?limit=200');
        const heat = (heats.data || heats || []).find((h) => suppliers.has(h.millId) && h.grade?.code);
        if (!at || !heat) throw new Error('No QA branch or no heat from a mill on file to receive against');
        for (let i = have; i < 3; i += 1) {
          await api('/inventory/receipts', 'POST', { coilNumber: `QA-SQ-${Date.now().toString(36).toUpperCase()}${i}`, form: 'PLATE', heatNumber: heat.heatNumber, gradeCode: heat.grade.code, thicknessIn: 0.5, widthIn: 48, lengthIn: 96, weightLb: 2000, locationId: at.locationId, notes: 'QA: receipt for the supplier quality walk-through' });
        }
      }
    }
    await open('/sqm/receiving', 'Inbound Receiving');
    await noBanner('receiving');
    let receipts = await api(`${SQ}/receipts?days=30&state=AWAITING&limit=25`);
    check('receiving: receipts awaiting inspection are the server\'s', (await tileValue('Awaiting inspection')) === String(receipts.meta.counts.AWAITING) && (await rowsIn('receipts').count()) === receipts.data.length, `${await tileValue('Awaiting inspection')} vs ${receipts.meta.counts.AWAITING}`);
    const wide = await api(`${SQ}/receipts?days=90&state=AWAITING&limit=1`);
    await pick('days-filter', '90 days'); await settle();
    check('receiving: the period filter asks the server again', (await tileValue('Awaiting inspection')) === String(wide.meta.counts.AWAITING), `${await tileValue('Awaiting inspection')} vs ${wide.meta.counts.AWAITING}`);
    const usable = (await api(`${SQ}/receipts?days=90&state=AWAITING&limit=60`)).data.filter((r) => r.itemStatus === 'AVAILABLE' && r.thicknessIn > 0 && r.unit === 'LB');
    if (usable.length < 3) throw new Error('This QA database has fewer than three free receipts from suppliers');
    const [first, second, third] = usable;
    await f('search').fill(first.coilNumber); await settle();
    check('receiving: the search finds one receipt by its tag', (await rowsIn('receipts').count()) === 1 && (await rowsIn('receipts').first().innerText()).includes(first.supplierName), await rowsIn('receipts').count());
    await act('inspect', rowsIn('receipts').first()).click();
    await pick('sampling-plan', 'Every piece'); await f('lot-pieces').fill('3'); await act('start-inspection').click();
    await page.waitForURL(/\/sqm\/inspections\?open=/); await settle();
    check('receiving: starting an inspection opens it on IQC Inspections', /\/sqm\/inspections\?open=/.test(page.url()), page.url());
    await clean('receiving');

    // ── IQC inspections: pass ──────────────────────────────────────────────────────────────────
    const inspId = new URL(page.url()).searchParams.get('open');
    let insp = await api(`${SQ}/inspections/${inspId}`);
    const idlg = dlg('inspection');
    await idlg.getByText(insp.inspectionNumber).waitFor();
    await noBanner('inspections');
    check('inspections: the new inspection shows its receipt and three pieces to check', (await idlg.innerText()).includes(first.coilNumber) && insp.sampleSize === 3, `${insp.sampleSize}`);
    const enter = async (plan, over = {}) => {
      for (const m of plan.measurements.filter((x) => x.kind === 'DIMENSION')) await f(`measure-${m.key}`, idlg).fill(String(over[m.key] ?? m.nominal));
      for (const m of plan.measurements.filter((x) => x.kind === 'VISUAL')) await act(`ok-${m.key}`, idlg).click();
      if (plan.heat) { await f('mtr-checked', idlg).check(); await f('mtr-matches', idlg).check(); }
    };
    await act('finish-inspection').click(); await settle();
    check('inspections: an inspection with nothing entered cannot be finished', await soon(async () => /Not everything is entered yet/.test(await idlg.locator('[data-alert="problem"]').innerText())));
    refused();
    await enter(insp); await f('inspection-notes', idlg).fill('Clean surface, tags legible'); await act('save-inspection').click(); await settle();
    check('inspections: saved measurements are judged by the server', await soon(async () => /can be passed/.test(await idlg.locator('[data-alert="verdict"]').innerText())), await idlg.locator('[data-alert="verdict"]').innerText().catch(() => ''));
    await page.reload({ waitUntil: 'domcontentloaded' }); await idlg.getByText(insp.inspectionNumber).waitFor(); await settle();
    const thick = insp.measurements.find((m) => m.key === 'thicknessIn');
    check('inspections: after a reload the entries are still there', (await f('measure-thicknessIn', idlg).inputValue()) === String(thick.nominal) && (await f('inspection-notes', idlg).inputValue()) === 'Clean surface, tags legible' && /In progress/.test(await idlg.innerText()), await f('measure-thicknessIn', idlg).inputValue());
    await act('finish-inspection').click(); await act('confirm-finish').click(); await settle();
    check('inspections: the lot is passed', await soon(async () => /Passed/.test(await idlg.locator('h2').innerText())));
    check('inspections: a finished inspection is read-only', await f('measure-thicknessIn', idlg).isDisabled() && !(await act('save-inspection').count()));
    await idlg.getByRole('button', { name: 'Close', exact: true }).last().click();
    const counts = (await api(`${SQ}/inspections?limit=1`)).meta.counts;
    await page.getByRole('tab', { name: /^Passed/ }).click(); await settle();
    check('inspections: the Passed tab shows the server\'s count', /Passed \((\d+)\)/.exec(await page.getByRole('tab', { name: /^Passed/ }).innerText())?.[1] === String(counts.PASSED) && (await rowsIn('inspections').count()) === Math.min(25, counts.PASSED), `${counts.PASSED}`);
    await f('search').fill(insp.inspectionNumber); await settle();
    check('inspections: the search finds it', (await rowsIn('inspections').count()) === 1 && (await rowsIn('inspections').first().innerText()).includes(first.coilNumber));
    await f('search').fill(''); await page.getByRole('tab', { name: /^All/ }).click(); await settle();

    // ── IQC inspections: fail, nonconformance and hold ─────────────────────────────────────────
    await act('new-inspection').click();
    await f('receipt-search').fill(second.coilNumber); await settle();
    await act('choose-receipt').click(); await f('lot-pieces').fill('1'); await act('start-inspection').click(); await settle();
    await page.waitForURL(/open=/);
    const insp2Id = new URL(page.url()).searchParams.get('open');
    const insp2 = await api(`${SQ}/inspections/${insp2Id}`);
    await idlg.getByText(insp2.inspectionNumber).waitFor();
    const thick2 = insp2.measurements.find((m) => m.key === 'thicknessIn');
    await enter(insp2, { thicknessIn: Math.round(thick2.min * 0.9 * 10000) / 10000 }); await act('save-inspection').click(); await settle();
    check('inspections: an undersize thickness is flagged out of limits', await soon(async () => /Outside the limits as saved: Thickness/.test(await idlg.locator('[data-alert="verdict"]').innerText()) && /Out of limits/.test(await idlg.locator('[data-measure="thicknessIn"]').innerText())));
    await act('finish-inspection').click();
    check('inspections: finishing a failed lot offers to fail it or accept a deviation', await soon(async () => /Fail the lot/.test(await dlg('finish-inspection').innerText()) && /Accept with a deviation/.test(await dlg('finish-inspection').innerText())));
    await act('confirm-finish').click(); await settle();
    check('inspections: the lot fails and a nonconformance is raised', await soon(async () => /Failed/.test(await idlg.locator('h2').innerText()) && /Supplier nonconformance SNC-\d+ was raised/.test(await idlg.innerText())), await idlg.innerText().catch(() => ''));
    const held = await api(`/coils/${second.coilId}`);
    check('inspections: the stock item is on a quality hold through the existing hold', held.status === 'HOLD' && held.holdCode === 'QUALITY', `${held.status} ${held.holdCode}`);

    // Accept with a deviation, on a third receipt.
    await idlg.getByRole('button', { name: 'Close', exact: true }).last().click();
    await act('new-inspection').click(); await f('receipt-search').fill(third.coilNumber); await settle();
    await act('choose-receipt').click(); await act('start-inspection').click(); await settle(); await page.waitForURL(/open=/);
    const insp3 = await api(`${SQ}/inspections/${new URL(page.url()).searchParams.get('open')}`);
    await idlg.getByText(insp3.inspectionNumber).waitFor();
    const thick3 = insp3.measurements.find((m) => m.key === 'thicknessIn');
    await enter(insp3, { thicknessIn: Math.round((thick3.max + 0.004) * 10000) / 10000 }); await act('save-inspection').click(); await settle();
    await act('finish-inspection').click(); await f('choose-deviation').check();
    check('inspections: a deviation needs its reason', await act('confirm-finish').isDisabled());
    await f('deviation-reason').fill('Customer order allows the heavier gauge'); await act('confirm-finish').click(); await settle();
    check('inspections: the lot is accepted with a deviation and the item stays available', await soon(async () => /Accepted with deviation/.test(await idlg.locator('h2').innerText())) && (await api(`/coils/${third.coilId}`)).status === 'AVAILABLE');
    await clean('inspections');

    // ── Supplier nonconformances ───────────────────────────────────────────────────────────────
    const failed = await api(`${SQ}/inspections/${insp2Id}`);
    const sncId = failed.nonconformances[0].id; const sncNumber = failed.nonconformances[0].sncNumber;
    await open('/sqm/snc', 'Supplier Nonconformances');
    await noBanner('nonconformances');
    const sncCounts = (await api(`${SQ}/nonconformances?limit=1`)).meta.counts;
    await page.getByRole('tab', { name: /^Open/ }).click(); await settle();
    check('nonconformances: the Open tab shows the server\'s count', (await rowsIn('nonconformances').count()) === Math.min(25, sncCounts.OPEN) && (await page.locator(`[data-table="nonconformances"] tr[data-row="${sncNumber}"]`).count()) === 1, `${sncCounts.OPEN}`);
    await page.locator(`[data-table="nonconformances"] tr[data-row="${sncNumber}"]`).click(); await settle();
    const sdlg = dlg('snc');
    check('nonconformances: the record shows the hold and the inspection that raised it', await soon(async () => /On quality hold/.test(await sdlg.locator('[data-panel="hold"]').innerText()) && (await sdlg.innerText()).includes(insp2.inspectionNumber)), await sdlg.innerText().catch(() => ''));
    await act('edit-snc', sdlg).click(); await f('edit-cost', sdlg).fill('412.50'); await act('save-edit', sdlg).click(); await settle();
    check('nonconformances: the cost is saved', await soon(async () => /\$412\.50/.test(await sdlg.innerText())));
    check('nonconformances: it cannot be closed before a disposition', !(await act('close-snc').count()));
    await pick('disposition', 'Return to vendor', sdlg); await f('disposition-notes', sdlg).fill('Mill agreed to take the lot back'); await act('save-disposition', sdlg).click(); await settle();
    check('nonconformances: return to vendor is recorded and the item stays on hold', await soon(async () => /Disposition decided/.test(await sdlg.locator('h2').innerText()) && /On quality hold/.test(await sdlg.locator('[data-panel="hold"]').innerText())));
    await page.reload({ waitUntil: 'domcontentloaded' }); await sdlg.getByText(sncNumber).first().waitFor(); await settle();
    check('nonconformances: after a reload the disposition is still there', /Return to vendor/.test(await sdlg.innerText()) && /Mill agreed to take the lot back/.test(await sdlg.innerText()));
    await pick('disposition', 'Use as is', sdlg); await f('disposition-notes', sdlg).fill('Customer accepted the gauge on a signed deviation'); await act('save-disposition', sdlg).click(); await settle();
    check('nonconformances: use as is releases the hold', await soon(async () => /Hold released/.test(await sdlg.locator('[data-panel="hold"]').innerText())) && (await api(`/coils/${second.coilId}`)).status === 'AVAILABLE');
    // One raised by hand, dispositioned and closed.
    await sdlg.getByRole('button', { name: 'Close window' }).click();
    await act('new-snc').click();
    await f('snc-item').fill(first.coilNumber); await f('snc-description').fill('Light rust bloom along one edge found at put-away'); await f('snc-qty').fill('120'); await f('snc-cost').fill('85.50');
    await act('save-snc').click(); await settle();
    check('nonconformances: one raised by hand takes its supplier from the heat and holds the item', await soon(async () => (await sdlg.innerText()).includes(first.supplierName) && /On quality hold/.test(await sdlg.locator('[data-panel="hold"]').innerText())), await sdlg.innerText().catch(() => ''));
    const handId = new URL(page.url()).searchParams.get('open');
    await pick('disposition', 'Rework', sdlg); await f('disposition-notes', sdlg).fill('Wire brush and re-oil the edge'); await act('save-disposition', sdlg).click(); await settle();
    await act('close-snc').click(); await settle();
    check('nonconformances: closing a reworked one releases the hold', await soon(async () => /Closed/.test(await sdlg.locator('h2').innerText()) && /Hold released/.test(await sdlg.locator('[data-panel="hold"]').innerText())) && (await api(`/coils/${first.coilId}`)).status === 'AVAILABLE');
    check('nonconformances: a closed one offers no change', !(await act('save-disposition', sdlg).count()) && !(await act('edit-snc', sdlg).count()));
    await clean('nonconformances');

    // ── SCARs ──────────────────────────────────────────────────────────────────────────────────
    await page.goto(`${APP}/sqm/snc?open=${sncId}`, { waitUntil: 'domcontentloaded' }); await sdlg.getByText(sncNumber).first().waitFor(); await settle();
    await act('raise-scar', sdlg).click(); await page.waitForURL(/\/sqm\/scar\?open=/); await settle();
    const scarId = new URL(page.url()).searchParams.get('open');
    const cdlg = dlg('scar');
    const scar = await api(`${SQ}/scars/${scarId}`);
    await cdlg.getByText(scar.scarNumber).first().waitFor();
    await noBanner('SCARs');
    check('SCARs: one drafted from a nonconformance carries its supplier and problem', /Draft/.test(await cdlg.locator('h2').innerText()) && (await cdlg.innerText()).includes(second.supplierName) && (await cdlg.innerText()).includes(sncNumber), await cdlg.locator('h2').innerText());
    check('SCARs: steps cannot be signed off on a draft', !(await act('sign-off-1', cdlg).count()));
    await act('edit-scar', cdlg).click(); await f('edit-title').fill(`Thickness under minimum ${run}`); await act('save-scar-edit').click(); await settle();
    check('SCARs: the draft is edited', await soon(async () => (await cdlg.innerText()).includes(`Thickness under minimum ${run}`)));
    await act('issue-scar').click(); await settle();
    check('SCARs: issuing sets the response due date', await soon(async () => /Issued, awaiting response/.test(await cdlg.locator('h2').innerText())) && Boolean((await api(`${SQ}/scars/${scarId}`)).responseDueDate));
    await act('sign-off-1', cdlg).click(); await f('step-summary').fill('Quality manager here; metallurgist and rolling supervisor at the mill'); await page.getByRole('button', { name: 'Sign off', exact: true }).last().click(); await settle();
    check('SCARs: D1 is signed off', await soon(async () => /1 of 8 signed off/.test(await cdlg.locator('[data-panel="eight-d"]').innerText())));
    await act('record-response', cdlg).click(); await f('scar-response').fill('Gauge control drifted after a work roll change; affected coils identified.'); await f('scar-contact').fill('Dana Whitfield'); await act('save-response').click(); await settle();
    check('SCARs: the supplier\'s response is recorded as on time', await soon(async () => /Supplier responded/.test(await cdlg.locator('h2').innerText()) && /On time/.test(await cdlg.innerText())));
    await act('close-scar').click(); await settle();
    check('SCARs: it cannot be closed with steps open, and says why', await soon(async () => /D2/.test(await cdlg.locator('[data-alert="problem"]').innerText())), await cdlg.locator('[data-alert="problem"]').innerText().catch(() => ''));
    refused();
    await page.reload({ waitUntil: 'domcontentloaded' }); await cdlg.getByText(scar.scarNumber).first().waitFor(); await settle();
    check('SCARs: after a reload the step, the response and the title are still there', /1 of 8 signed off/.test(await cdlg.innerText()) && /Dana Whitfield/.test(await cdlg.innerText()) && (await cdlg.innerText()).includes(`Thickness under minimum ${run}`));
    await act('reopen-1', cdlg).click(); await page.getByRole('button', { name: 'Reopen', exact: true }).click(); await settle();
    check('SCARs: a step can be reopened', await soon(async () => /0 of 8 signed off/.test(await cdlg.locator('[data-panel="eight-d"]').innerText())));
    await cdlg.getByRole('button', { name: 'Close window' }).click();
    const scarCounts = (await api(`${SQ}/scars?limit=1`)).meta.counts;
    await page.getByRole('tab', { name: /^Responded/ }).click(); await settle();
    check('SCARs: the Responded tab shows the server\'s count', (await rowsIn('scars').count()) === Math.min(25, scarCounts.RESPONDED) && (await page.locator(`[data-table="scars"] tr[data-row="${scar.scarNumber}"]`).count()) === 1, `${scarCounts.RESPONDED}`);
    await page.getByRole('tab', { name: /^All/ }).click();
    await act('new-scar').click();
    await pick('scar-supplier', supplierName); await f('scar-title').fill(`Late mill certificates ${run}`); await f('scar-problem').fill('Mill certificates arrive days after the material, holding up release.');
    await act('save-scar').click(); await settle();
    check('SCARs: one can be drafted without a nonconformance', await soon(async () => /Draft/.test(await cdlg.locator('h2').innerText()) && (await cdlg.innerText()).includes(supplierName)));
    await act('cancel-scar').click(); await f('reason').fill('Raised against the wrong supplier'); await page.getByRole('button', { name: 'Cancel SCAR', exact: true }).last().click(); await settle();
    check('SCARs: a SCAR is cancelled with its reason', await soon(async () => /Cancelled/.test(await cdlg.locator('h2').innerText()) && /Raised against the wrong supplier/.test(await cdlg.innerText())));
    await cdlg.getByRole('button', { name: 'Close window' }).click();
    await f('search').fill(`Late mill certificates ${run}`); await settle();
    check('SCARs: the search finds it by title', (await rowsIn('scars').count()) === 1);
    await clean('SCARs');

    // ── Scorecards ─────────────────────────────────────────────────────────────────────────────
    await open('/sqm/scorecards', 'Supplier Scorecards');
    await noBanner('scorecards');
    await act('recalculate').click();
    check('scorecards: recalculating works them out from the records', await soon(async () => /Scorecards worked out again/.test(await bodyText())));
    await settle();
    await f('month').click(); await page.getByRole('option').nth(0).click(); await settle();
    const cards = await api(`${SQ}/scorecards`);
    check('scorecards: the latest month lists what the server worked out, best first', (await rowsIn('scorecards').count()) === cards.data.length && cards.data.length > 0 && (await rowsIn('scorecards').first().innerText()).includes(cards.data[0].supplier.name), `${await rowsIn('scorecards').count()} vs ${cards.data.length}`);
    const top = cards.data[0];
    check('scorecards: the score and grade shown are the server\'s', (await rowsIn('scorecards').first().innerText()).includes(top.weightedScore.toFixed(1)) && new RegExp(`\\b${top.grade}\\b`).test(await rowsIn('scorecards').first().innerText()), await rowsIn('scorecards').first().innerText());
    const bad = cards.data.find((c) => c.supplierId === second.supplierId);
    check('scorecards: the supplier of the failed lot shows a rejected lot this month', bad && bad.lotsRejected >= 1 && (await page.locator(`[data-table="scorecards"] tr[data-row="${second.supplierName}"]`).innerText()).includes(`${bad.lotsRejected} of ${bad.lotsInspected}`), JSON.stringify(bad || {}).slice(0, 200));
    if (cards.meta.months.length > 1) {
      const other = cards.meta.months[1]; const otherCards = await api(`${SQ}/scorecards?month=${other}`);
      await f('month').click(); await page.getByRole('option').nth(1).click(); await settle();
      check('scorecards: choosing another month loads that month', (await rowsIn('scorecards').count()) === otherCards.data.length, `${await rowsIn('scorecards').count()} vs ${otherCards.data.length}`);
      await f('month').click(); await page.getByRole('option').nth(0).click(); await settle();
    }
    const gradeA = cards.data.filter((c) => c.grade === 'A').length;
    await tile('Grade A').click();
    check('scorecards: the grade tile filters the list', await soon(async () => (await rowsIn('scorecards').count()) === gradeA), `${await rowsIn('scorecards').count()} vs ${gradeA}`);
    await tile('Grade A').click();
    await f('search').fill(top.supplier.name);
    check('scorecards: the search narrows to one supplier', await soon(async () => (await rowsIn('scorecards').count()) === 1));
    await rowsIn('scorecards').first().click(); await settle();
    const history = await api(`${SQ}/scorecards/supplier/${top.supplierId}`);
    check('scorecards: a supplier opens its months', await soon(async () => (await dlg('scorecard-history').locator('tbody tr').count()) === history.data.length && history.data.length >= 1));
    await clean('scorecards');

    // ── Claims ─────────────────────────────────────────────────────────────────────────────────
    const orders = await api('/orders?orderType=SO&limit=200');
    let target = null;
    for (const o of (Array.isArray(orders) ? orders : orders.data || []).filter((x) => ['COMPLETE', 'PARTIAL'].includes(x.status))) {
      const e = await api(`/returns/eligible?orderNumber=${encodeURIComponent(o.orderNumber)}`);
      const line = (e.lines || []).find((l) => l.returnable >= 1);
      if (line) { target = { order: o, line, customer: e.customer }; break; }
    }
    if (!target) throw new Error('This QA database has no shipped sales order with something left to return');
    await open('/customer-quality/claims', 'Claims Inbox');
    await noBanner('claims');
    const claimSummary = await api(`${CQ}/summary`);
    check('claims: the open count is the server\'s', (await tileValue('Open claims')) === String(claimSummary.openClaims), `${await tileValue('Open claims')} vs ${claimSummary.openClaims}`);
    await page.getByRole('tab', { name: /^Investigating/ }).click(); await settle();
    check('claims: the Investigating tab shows the server\'s count', (await rowsIn('claims').count()) === Math.min(25, claimSummary.claims.INVESTIGATING), `${await rowsIn('claims').count()} vs ${claimSummary.claims.INVESTIGATING}`);
    await page.getByRole('tab', { name: /^All/ }).click();
    const high = (await api(`${CQ}/claims?priority=HIGH&limit=1`)).meta.total;
    await pick('priority-filter', 'High'); await settle();
    check('claims: the priority filter asks the server', (await rowsIn('claims').count()) === Math.min(25, high), `${await rowsIn('claims').count()} vs ${high}`);
    await page.getByRole('button', { name: 'Clear filters' }).click(); await settle();
    await act('new-claim').click();
    await f('claim-order').fill('NOT-AN-ORDER'); await act('find-order').click();
    check('claims: an unknown order number says so', await soon(async () => /No sales order found/.test(await page.locator('[data-alert="problem"]').last().innerText())));
    refused();
    await f('claim-order').fill(target.order.orderNumber); await act('find-order').click(); await settle();
    check('claims: the order number finds the customer and what shipped', await soon(async () => (await page.locator('[data-panel="trace"]').innerText()).includes(target.customer.name)));
    const claimText = `Customer measured the plate under the ordered thickness at receiving ${run}`;
    await f('claim-description').fill(claimText); await f('claim-qty').fill('1'); await f('claim-amount').fill('1250'); await f('claim-contact').fill('Marcus Reyes');
    await act('save-claim').click(); await settle();
    const qdlg = dlg('claim');
    check('claims: the claim is entered as new, against the order and its customer', await soon(async () => /New/.test(await qdlg.locator('h2').innerText()) && (await qdlg.innerText()).includes(target.order.orderNumber) && (await qdlg.innerText()).includes(target.customer.name)), await qdlg.innerText().catch(() => ''));
    const claimId = new URL(page.url()).searchParams.get('open');
    const claim = await api(`${CQ}/claims/${claimId}`);
    check('claims: a return cannot be opened before the claim is accepted', !(await act('open-return', qdlg).count()));
    await act('investigate').click(); await f('reason').fill('Asked the customer for micrometer readings'); await page.getByRole('button', { name: 'Start investigation' }).last().click(); await settle();
    check('claims: the claim moves to investigating', await soon(async () => /Investigating/.test(await qdlg.locator('h2').innerText())));
    await act('edit-claim', qdlg).click(); await f('investigation-notes', qdlg).fill('Readings received: 0.238 to 0.241 in.'); await f('edit-claimed', qdlg).fill('1400'); await act('save-claim-edit', qdlg).click(); await settle();
    check('claims: investigation notes and the amount are saved', await soon(async () => /0\.238 to 0\.241/.test(await qdlg.innerText()) && /\$1,400\.00/.test(await qdlg.innerText())));
    await f('claim-file', qdlg).setInputFiles({ name: 'plate-edge.png', mimeType: 'image/png', buffer: PNG });
    check('claims: a photo is attached through the document store', await soon(async () => /Photos and documents \(1\)/.test(await qdlg.locator('[data-panel="photos"]').innerText()) && /plate-edge|\.png/i.test(await qdlg.locator('[data-panel="photos"]').innerText()), 10000), await qdlg.locator('[data-panel="photos"]').innerText().catch(() => ''));
    await act('accept').click(); await f('approved-amount').fill('2000'); await f('decision-notes').fill('Confirmed under size on the retained piece'); await act('save-decision').click();
    check('claims: more than was claimed cannot be approved', await soon(async () => /cannot be more than/.test(await page.locator('[data-alert="problem"]').last().innerText())));
    refused();
    await f('approved-amount').fill('1400'); await act('save-decision').click(); await settle();
    check('claims: the claim is accepted with the amount approved', await soon(async () => /Accepted/.test(await qdlg.locator('h2').innerText()) && /Accepted for \$1,400\.00/.test(await qdlg.locator('[data-alert="decision"]').innerText())));
    await act('open-return', qdlg).click(); await settle();
    const rdlg = dlg('claim-return');
    await f('return-qty', rdlg).fill(String(target.line.returnable + 1000));
    check('claims: more than shipped cannot be returned', await act('save-return').isDisabled());
    await f('return-qty', rdlg).fill('1'); await act('save-return').click(); await settle();
    check('claims: a return is opened for the accepted claim', await soon(async () => /Return RMA-\S+ was opened/.test(await qdlg.locator('[data-alert="return"]').innerText())), await qdlg.innerText().catch(() => ''));
    const after = await api(`${CQ}/claims/${claimId}`);
    rmaId = after.return?.id || null;
    const rma = rmaId ? await api(`/returns/${rmaId}`) : {};
    check('claims: it is a real return on the Returns screen, against the same order, naming the claim', rma.originalOrder?.id === target.order.id && String(rma.reason || '').includes(claim.claimNumber), JSON.stringify(rma).slice(0, 300));
    await page.reload({ waitUntil: 'domcontentloaded' }); await qdlg.getByText(claim.claimNumber).first().waitFor(); await settle();
    check('claims: after a reload the decision, the photo and the return are still there', /Accepted for \$1,400\.00/.test(await qdlg.innerText()) && /Photos and documents \(1\)/.test(await qdlg.innerText()) && (await qdlg.innerText()).includes(after.return.returnNumber), await qdlg.innerText());
    check('claims: a claim gets one return', !(await act('open-return', qdlg).count()));
    await qdlg.getByRole('button', { name: 'Close window' }).click();
    await f('search').fill(claim.claimNumber); await settle();
    // The list narrows a moment after typing; looking at once failed about one run in ten.
    check('claims: the search finds the claim by its number', await soon(async () => (await rowsIn('claims').count()) === 1 && /Accepted/.test(await rowsIn('claims').first().innerText())));
    await clean('claims');

    // ── Corrective action requests ─────────────────────────────────────────────────────────────
    await rowsIn('claims').first().click(); await settle();
    await act('open-car', qdlg).click(); await page.waitForURL(/\/customer-quality\/car\?open=/); await settle();
    const carId = new URL(page.url()).searchParams.get('open');
    const car = await api(`${CQ}/cars/${carId}`);
    const kdlg = dlg('car');
    await kdlg.getByText(car.carNumber).first().waitFor();
    await noBanner('CARs');
    check('CARs: one opened from a claim is linked to it', /Open/.test(await kdlg.locator('h2').innerText()) && (await kdlg.locator(`[data-claim="${claim.claimNumber}"]`).count()) === 1);
    check('CARs: a SCAR is not offered until the root cause is the mill', !(await act('raise-scar', kdlg).count()));
    await f('car-containment', kdlg).fill('All plate from the heat on hold and measured');
    await pick('car-root-category', /Mill/, kdlg); await f('car-root-cause', kdlg).fill('Plate rolled under gauge at the mill and not caught at receiving');
    await act('save-car-edit', kdlg).click(); await settle();
    check('CARs: containment and root cause are saved', await soon(async () => (await api(`${CQ}/cars/${carId}`)).rootCauseCategory === 'MILL' && await act('save-car-edit', kdlg).isDisabled()));
    await act('add-action', kdlg).click(); await f('action-description').fill('Measure every plate of the heat still in stock'); await f('action-due').fill(inDays(3)); await act('save-action').click(); await settle();
    const actionRow = kdlg.locator('[data-action-row="Measure every plate of the heat still in stock"]');
    check('CARs: an action is added', await soon(async () => (await actionRow.count()) === 1));
    await act('sign-off-1', kdlg).click(); await f('step-summary').fill('Quality manager, inside sales and the receiving lead'); await page.getByRole('button', { name: 'Sign off', exact: true }).last().click(); await settle();
    check('CARs: signing off D1 moves it to in progress', await soon(async () => /In progress/.test(await kdlg.locator('h2').innerText()) && /1 of 8 signed off/.test(await kdlg.locator('[data-panel="eight-d"]').innerText())));
    await act('close-car').click(); await settle();
    check('CARs: it cannot be closed with steps open, and says why', await soon(async () => (await kdlg.locator('[data-alert="problem"]').count()) === 1));
    refused();
    await act('raise-scar', kdlg).click(); await settle();
    if (await act('confirm-scar').count()) { await pick('scar-supplier', supplierName); await act('confirm-scar').click(); await settle(); }
    check('CARs: a supplier SCAR is raised from the CAR and stays linked', await soon(async () => /SCAR-\d+ with /.test(await kdlg.locator('[data-alert="scar"]').innerText())), await kdlg.innerText().catch(() => ''));
    const linkedScar = (await api(`${CQ}/cars/${carId}`)).scar;
    check('CARs: the SCAR on the supplier quality side names the CAR', linkedScar && (await api(`${SQ}/scars/${linkedScar.id}`)).cars?.[0]?.id === carId);
    // The box shows the saved state, so it is ticked only when the server has answered. check() expects the tick
    // at once and failed whenever the save took longer (D-058); click, wait for the save, then look.
    await actionRow.getByRole('checkbox').click(); await settle();
    check('CARs: an action ticked done shows as done once it is saved', await soon(async () => actionRow.getByRole('checkbox').isChecked()));
    check('CARs: the action is marked done', await soon(async () => /Done /.test(await actionRow.innerText())));
    await page.reload({ waitUntil: 'domcontentloaded' }); await kdlg.getByText(car.carNumber).first().waitFor(); await settle();
    check('CARs: after a reload the root cause, the action, the step and the SCAR are still there', (await f('car-root-cause', kdlg).inputValue()).includes('rolled under gauge') && /1 of 1 done/.test(await kdlg.innerText()) && /1 of 8 signed off/.test(await kdlg.innerText()) && (await kdlg.innerText()).includes(linkedScar.scarNumber), await kdlg.innerText());
    await kdlg.getByRole('button', { name: 'Close window' }).click();
    const carCounts = (await api(`${CQ}/cars?limit=1`)).meta.counts;
    await page.getByRole('tab', { name: /^In progress/ }).click(); await settle();
    check('CARs: the In progress tab shows the server\'s count', (await rowsIn('cars').count()) === Math.min(25, carCounts.IN_PROGRESS) && (await page.locator(`[data-table="cars"] tr[data-row="${car.carNumber}"]`).count()) === 1, `${await rowsIn('cars').count()} vs ${carCounts.IN_PROGRESS}`);
    await page.getByRole('tab', { name: /^All/ }).click();
    await act('new-car').click();
    await pick('car-source', 'Audit'); await f('car-title').fill(`Certificates missing from packets ${run}`); await f('car-problem').fill('Internal audit found shipping packets with no mill certificate.');
    await act('save-car').click(); await settle();
    check('CARs: one can be opened from an audit with no claim', await soon(async () => /Open/.test(await kdlg.locator('h2').innerText()) && /No claim is linked/.test(await kdlg.innerText())));
    await act('link-claim', kdlg).click(); await pick('link-claim', new RegExp(claim.claimNumber)); await act('confirm-link').click(); await settle();
    check('CARs: a claim is linked afterwards', await soon(async () => (await kdlg.locator(`[data-claim="${claim.claimNumber}"]`).count()) === 1));
    await act('cancel-car').click(); await f('reason').fill('Duplicate of the audit finding already open'); await page.getByRole('button', { name: 'Cancel CAR', exact: true }).last().click(); await settle();
    check('CARs: a CAR is cancelled with its reason', await soon(async () => /Cancelled/.test(await kdlg.locator('h2').innerText()) && /Duplicate of the audit finding/.test(await kdlg.innerText())));
    await kdlg.getByRole('button', { name: 'Close window' }).click();
    await f('search').fill(`Certificates missing from packets ${run}`); await settle();
    check('CARs: the search finds it by title', (await rowsIn('cars').count()) === 1);
    await clean('CARs');
  } catch (e) { crashed = e.stack || e.message; check('the run finished', false, crashed); await page.screenshot({ path: 'qa/results/ui-supplier-quality-failure.png', fullPage: true }).catch(() => {}); }
  // The return this run opened is cancelled, so the order's returnable quantity is left as it was found.
  if (rmaId) { const c = await api(`/returns/${rmaId}/cancel`, 'POST', {}); check('tidy up: the return opened by this run is cancelled', c.status === 'CANCELLED', JSON.stringify(c).slice(0, 200)); }
  await browser.close();
  const failed = checks.filter((c) => !c.ok);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ ranAt: new Date().toISOString(), app: APP, api: API, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
  console.log(`\n${checks.length - failed.length} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
