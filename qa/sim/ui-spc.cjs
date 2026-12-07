#!/usr/bin/env node
// SPC alerts, locked limits and the data-pack notice in a real browser, against a local QA database with the
// production quality data pack loaded (2026-12-07, owner: "do a full fix on all of it so it works great").
//   1. An inspection recorded on a data-pack machine with readings at the edge of the limits is flagged on
//      its control chart at once: the save says so, the alert is stored, and it reaches the alert channel and
//      the shop-floor exception feed. Data-pack readings are never alerted on.
//   2. On the SPC page: the data-pack notice matches the server's count; the alerts panel lists the new alerts.
//   3. One alert is acknowledged with a note, one is answered by an NCR, one by a maintenance work order;
//      the server has each link (SpcViolation.ncrId, MaintenanceOrder.spcViolationId) and the feed entry is cleared.
//   4. A chart's limits are locked, judged the same over a shorter period, refused for a baseline that broke
//      rules until a reason is given, recalculated and unlocked; every step survives a reload.
// Fails on any browser error, any 5xx, or sample/mock wording on the page.
//   node qa/sim/ui-spc.cjs --app http://localhost:5199 --api http://localhost:3001
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-spc.json');
const FORBIDDEN = /\b(sample|demo|mock(ed|up)?|test data|dummy|lorem ipsum|placeholder data|coming soon)\b/i;

(async () => {
  if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(API)) throw new Error('Refusing: the API is not local');
  const who = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'qa-admin@qa.test', password: 'qa-password-1' }) }).then((x) => x.json());
  if (!who.token) throw new Error('sign-in failed');
  const call = async (method, u, body) => {
    const r = await fetch(`${API}/api${u}`, { method, headers: { authorization: `Bearer ${who.token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: r.status, body: json };
  };
  const pq = async (u) => (await call('GET', `/production-quality${u}`)).body;

  const checks = [];
  const check = (what, ok, detail = '') => { checks.push({ what, ok: Boolean(ok), detail: ok ? '' : String(detail).replace(/\s+/g, ' ').slice(0, 400) }); console.log(`${ok ? '✓' : '✗'} ${what}${ok ? '' : `  — ${String(detail).slice(0, 300)}`}`); };
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [who.token, who.user]);
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  const errors = []; const serverErrors = [];
  page.on('pageerror', (e) => errors.push(`page: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('response', (r) => { if (/\/api\//.test(r.url()) && r.status() >= 500) serverErrors.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
  const settle = async () => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(300); };
  const main = () => page.locator('main').first();
  const text = async () => main().innerText();
  const clean = async (screen) => {
    const t = (await text()).replace(/\b[A-Z0-9]+(?:-[A-Z0-9#]+)+\b/g, '#'); const hit = t.match(FORBIDDEN);
    check(`${screen}: no sample, demo or mock wording`, !hit, hit ? `"${t.slice(Math.max(0, hit.index - 60), hit.index + 60)}"` : '');
    check(`${screen}: the browser logged no error`, errors.length === 0, errors.join(' | ')); errors.length = 0;
    check(`${screen}: no server error`, serverErrors.length === 0, serverErrors.join(' | ')); serverErrors.length = 0;
  };
  const choose = async (scope, label, option) => { await scope.getByLabel(label, { exact: true }).first().click(); await page.getByRole('option', { name: option }).first().click(); };
  let crashed = '';
  try {
    // ── 1. A data-pack machine and a fresh inspection at the edge of its limits ──────────────────────
    const series = await pq('/spc/series?days=90');
    const sawLength = series.data.find((s) => s.characteristicId === 'pqdp-char-saw-1' && s.workCenterId);
    if (!sawLength) throw new Error('the production quality data pack is not loaded (no saw chart)');
    const wc = sawLength.workCenterId; const code = sawLength.workCenter.code;
    check('data pack: the server counts its inspections as made-up', series.meta.demoInspections > 0 && series.meta.demoInspections <= series.meta.inspections, JSON.stringify(series.meta));
    const quietBefore = await call('GET', `/v1/events/exceptions?type=SPC_OUT_OF_CONTROL&workCenterId=${wc}&limit=50`);
    check('data pack: its own rule breaks raise no shop-floor alert', Array.isArray(quietBefore.body) && quietBefore.body.length === 0, JSON.stringify(quietBefore.body).slice(0, 200));
    const scan = await call('POST', '/production-quality/spc/scan', {});
    check('scan: the data pack\'s rule breaks are stored, marked, and alert nobody', scan.status === 200 && scan.body.stored === scan.body.demo && scan.body.alerted === 0, JSON.stringify(scan.body));

    // An asset for the machine, so a work order can be raised against it (the asset registry is not what is tested).
    let assets = (await call('GET', `/assets?workCenterId=${wc}`)).body;
    if (!assets.length) {
      const types = (await call('GET', '/assets/types')).body;
      const centers = (await pq('/options')).workCenters;
      const site = centers.find((w) => w.id === wc)?.locationId;
      await call('POST', '/assets', { assetNumber: `EQ-SPC-${Date.now().toString(36).toUpperCase()}`, name: `${code} machine`, assetTypeId: types[0].id, siteId: site, workCenterId: wc });
      assets = (await call('GET', `/assets?workCenterId=${wc}`)).body;
    }
    const plan = await pq('/plans/pqdp-plan-saw');
    const readings = plan.characteristics.map((c) => (c.basis === 'DEVIATION'
      ? { characteristicId: c.id, target: 48, values: Array.from({ length: c.sampleSize }, () => 48 + c.usl * 0.97) }
      : { characteristicId: c.id, values: Array.from({ length: c.sampleSize }, () => (c.usl ?? 0) * 0.98) }));
    const rec = await call('POST', '/production-quality/records', { planId: plan.id, stage: 'IN_PROCESS', workCenterId: wc, readings });
    check('record: an inspection at the edge of its limits is saved and passes', rec.status === 201 && rec.body.result === 'PASS', JSON.stringify(rec.body).slice(0, 300));
    const flaggedChars = [...new Set((rec.body.spcViolations || []).map((v) => v.characteristicId))];
    check('record: the save says which control charts it broke', flaggedChars.length === plan.characteristics.length, JSON.stringify(rec.body.spcViolations));
    const feed = (await call('GET', `/v1/events/exceptions?type=SPC_OUT_OF_CONTROL&workCenterId=${wc}&limit=50`)).body;
    check('record: one shop-floor alert per broken chart', feed.length === plan.characteristics.length && feed.every((e) => !e.acknowledged && e.message.includes(code)), JSON.stringify(feed).slice(0, 300));
    const checksPage = (await call('GET', '/admin/integrations/checks')).body;
    check('record: the alert is on the alert channel (Integrations page)', (checksPage.alerts || []).some((a) => a.kind === 'SPC_OUT_OF_CONTROL' && a.details?.workCenterId === wc), JSON.stringify(checksPage.alerts || []).slice(0, 300));

    // The save as the inspector sees it: the Inspections screen tells them, with a way to the chart.
    // (Recorded through the API above; the screen's own message is checked by recording one there.)
    await page.goto(`${APP}/production-quality/spc`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'SPC charts', exact: true }).waitFor(); await settle();

    // ── 2. The data-pack notice and the alerts panel ───────────────────────────────────────────────
    const notice = page.getByTestId('spc-data-pack-notice');
    check('page: the data-pack notice is shown with the server\'s count', await notice.isVisible() && (await notice.innerText()).includes(String(series.meta.demoInspections)), await notice.innerText().catch((e) => e.message));
    check('page: the made-up charts are marked in the list', (await page.getByRole('list', { name: 'Charts' }).getByText('Data pack', { exact: true }).count()) > 0);
    const alertsTable = page.getByRole('table', { name: 'Alerts' });
    const row = (name) => alertsTable.locator('tbody tr', { hasText: `${name} on ${code}` }).filter({ hasNotText: 'Data pack' }).first();
    const [lengthName, squareName, burrName] = plan.characteristics.map((c) => c.name);
    check('alerts: the new alerts are waiting, not marked as data pack', await row(lengthName).isVisible() && await row(squareName).isVisible() && await row(burrName).isVisible(), await alertsTable.innerText().catch((e) => e.message));
    await clean('SPC alerts');

    // ── 3a. Acknowledge one with a note ──────────────────────────────────────────────────────────────
    await row(squareName).getByRole('button', { name: 'Acknowledge', exact: true }).click();
    let dialog = page.getByRole('dialog');
    check('acknowledge: a note is required', await dialog.getByRole('button', { name: 'Acknowledge', exact: true }).isDisabled());
    await dialog.getByLabel(/What was found or done/).fill('Squared the blade guide; next cuts checked.');
    await dialog.getByRole('button', { name: 'Acknowledge', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' }); await settle();
    const all = async () => (await pq(`/spc/alerts?status=ALL&workCenterId=${wc}`)).data;
    const of = async (id) => (await all()).find((a) => a.characteristicId === id);
    const acked = await of(plan.characteristics[1].id);
    check('acknowledge: the server has it acknowledged with the note and who', acked?.status === 'ACKNOWLEDGED' && /blade guide/.test(acked.note) && acked.acknowledgedBy, JSON.stringify(acked).slice(0, 300));
    check('acknowledge: it leaves the waiting list', !(await row(squareName).count()));

    // ── 3b. Raise an NCR from one ────────────────────────────────────────────────────────────────────
    await row(lengthName).getByRole('button', { name: 'Raise NCR', exact: true }).click();
    dialog = page.getByRole('dialog');
    const title = await dialog.getByLabel(/^What is wrong, in a few words/).inputValue();
    check('NCR: the dialog comes filled in from the alert', title.includes(lengthName) && /SPC alert/.test(await dialog.innerText()), title);
    await dialog.getByRole('button', { name: 'Raise NCR', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' }); await settle();
    const withNcr = await of(plan.characteristics[0].id);
    check('NCR: the alert is answered by the NCR', withNcr?.status === 'ACTIONED' && withNcr.ncr?.ncrNumber, JSON.stringify(withNcr).slice(0, 300));
    const ncr = withNcr?.ncr ? (await pq(`/ncrs/${withNcr.ncr.id}`)) : null;
    check('NCR: the NCR names the machine and its defect', ncr && ncr.workCenter?.id === wc && ncr.defectCode === 'DIM_LENGTH' && ncr.status === 'OPEN', JSON.stringify(ncr).slice(0, 300));

    // ── 3c. Raise a maintenance work order from one ──────────────────────────────────────────────────
    await row(burrName).getByRole('button', { name: 'Work order', exact: true }).click();
    dialog = page.getByRole('dialog');
    if (assets.length > 1) await choose(dialog, /^Asset/, new RegExp(assets[0].assetNumber));
    await dialog.getByRole('button', { name: 'Raise work order', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' }); await settle();
    const withOrder = await of(plan.characteristics[2].id);
    check('work order: the alert is answered by the work order', withOrder?.status === 'ACTIONED' && withOrder.maintenanceOrder?.woNumber, JSON.stringify(withOrder).slice(0, 300));
    const mo = withOrder?.maintenanceOrder ? (await call('GET', `/maintenance-orders/${withOrder.maintenanceOrder.id}`)).body : null;
    check('work order: it is quality-related, on the machine\'s asset, and linked to the violation', mo && mo.type === 'QUALITY_RELATED' && mo.spcViolationId && assets.some((a) => a.id === mo.assetId), JSON.stringify(mo).slice(0, 300));
    const feedAfter = (await call('GET', `/v1/events/exceptions?type=SPC_OUT_OF_CONTROL&workCenterId=${wc}&limit=50`)).body;
    check('feed: every shop-floor alert of the three charts is cleared', feedAfter.length === 3 && feedAfter.every((e) => e.acknowledged), JSON.stringify(feedAfter).slice(0, 300));
    check('alerts: none of the three waits any more', !(await row(lengthName).count()) && !(await row(burrName).count()));
    await page.getByRole('group', { name: 'Which alerts' }).getByRole('button', { name: 'All', exact: true }).click(); await settle();
    await alertsTable.locator('tbody tr', { hasText: withNcr.ncr.ncrNumber }).first().waitFor({ timeout: 8000 }).catch(() => {});
    check('alerts: the "All" view keeps the answered ones, with their NCR and work order', (await alertsTable.innerText()).includes(withNcr.ncr.ncrNumber) && (await alertsTable.innerText()).includes(withOrder.maintenanceOrder.woNumber) && /alerts=all/.test(page.url()));
    await clean('SPC alerts answered');

    // ── 4. Lock, judge, refuse, recalculate, unlock ──────────────────────────────────────────────────
    await page.goto(`${APP}/production-quality/spc?characteristicId=${plan.characteristics[0].id}&workCenterId=${wc}`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Lock these limits', exact: true }).waitFor(); await settle();
    await page.getByRole('button', { name: 'Lock these limits', exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByTestId('spc-lock-preview').waitFor();
    check('lock: the dialog shows the limits before anything is locked', /From 25 inspections/.test(await dialog.getByTestId('spc-lock-preview').innerText()));
    await dialog.getByLabel(/^Why/).fill('Steady since the new blade');
    await dialog.getByRole('button', { name: 'Lock limits', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' }); await settle();
    const lockedChart = await pq(`/spc/chart?characteristicId=${plan.characteristics[0].id}&workCenterId=${wc}&days=90`);
    check('lock: the server has the limits locked', lockedChart.lock && lockedChart.locked && lockedChart.lock.baselineCount === 25, JSON.stringify(lockedChart.lock));
    check('lock: the page says so', /Limits locked/.test(await text()) && await page.getByRole('button', { name: 'Recalculate limits', exact: true }).isVisible());
    const shortChart = await pq(`/spc/chart?characteristicId=${plan.characteristics[0].id}&workCenterId=${wc}&days=30&baseline=all`);
    check('lock: a shorter period and another baseline choice are judged against the same locked limits', shortChart.primary.ucl === lockedChart.primary.ucl && shortChart.primary.center === lockedChart.primary.center, `${shortChart.primary.ucl} vs ${lockedChart.primary.ucl}`);
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByRole('button', { name: 'Recalculate limits', exact: true }).waitFor(); await settle();
    check('lock: it survives a reload', /Limits locked/.test(await text()));

    await page.getByRole('button', { name: 'Recalculate limits', exact: true }).click();
    dialog = page.getByRole('dialog');
    await choose(dialog, 'Work the limits out from', /^Every inspection/);
    await dialog.getByText(/break.? a rule, so the process was not stable/).waitFor();
    check('recalculate: a baseline that broke rules is refused until a reason is given', await dialog.getByRole('button', { name: 'Recalculate and lock', exact: true }).isDisabled());
    const refused = await call('POST', '/production-quality/spc/limits', { characteristicId: plan.characteristics[0].id, workCenterId: wc, baseline: 'all', days: 90 });
    check('recalculate: the server refuses it too without the person saying they mean it', refused.status === 409 && refused.body.flagged > 0, JSON.stringify(refused.body).slice(0, 200));
    await dialog.getByLabel(/^Why lock them anyway/).fill('Accepting the shift: new standard length tolerance');
    await dialog.getByLabel(/^Lock anyway/).check();
    await dialog.getByRole('button', { name: 'Recalculate and lock', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' }); await settle();
    const recalculated = await pq(`/spc/chart?characteristicId=${plan.characteristics[0].id}&workCenterId=${wc}&days=90`);
    check('recalculate: the server has the new limits from every inspection, with the reason', recalculated.lock && recalculated.lock.baselineCount > 25 && /new standard/.test(recalculated.lock.reason) && recalculated.lock.primary.ucl !== lockedChart.lock.primary.ucl, JSON.stringify(recalculated.lock));
    await page.getByRole('button', { name: 'Unlock', exact: true }).click(); await settle();
    await page.getByRole('button', { name: 'Lock these limits', exact: true }).waitFor({ timeout: 8000 }).catch(() => {});
    const unlocked = await pq(`/spc/chart?characteristicId=${plan.characteristics[0].id}&workCenterId=${wc}&days=90`);
    check('unlock: the chart works its limits out from the baseline again', unlocked.lock === null && unlocked.locked === false, JSON.stringify(unlocked.lock));
    check('unlock: the page offers to lock again', await page.getByRole('button', { name: 'Lock these limits', exact: true }).isVisible());
    await clean('SPC limits');

    // ── The inspector's view: recording on the screen tells them the chart flagged it ───────────────
    // A plan of its own with eight steady inspections on the machine, then one on the screen that is inside
    // its limit but far outside the chart's: the screen tells the inspector and offers the chart.
    const run = Date.now().toString(36).toUpperCase();
    const flat = `Flatness ${run}`;
    const own = await call('POST', '/production-quality/plans', { name: `SPC check ${run}`, operationType: 'SAW', characteristics: [{ name: flat, usl: 0.1, sampleSize: 1 }] });
    check('inspections: a plan for the check is made', own.status === 201, JSON.stringify(own.body).slice(0, 200));
    const ownChar = own.body.characteristics[0].id;
    for (const v of [0.02, 0.021, 0.019, 0.02, 0.022, 0.018, 0.02, 0.021]) await call('POST', '/production-quality/records', { planId: own.body.id, workCenterId: wc, readings: [{ characteristicId: ownChar, values: [v] }] });
    await page.goto(`${APP}/production-quality/inspections`, { waitUntil: 'domcontentloaded' });
    await page.getByLabel(/^Inspection plan/).waitFor(); await settle();
    await choose(page, /^Inspection plan/, new RegExp(`SPC check ${run}`));
    await choose(page, 'Work center', new RegExp(`^${code} ·`));
    await page.getByLabel(`${flat} reading 1`).fill('0.09');
    await page.getByRole('button', { name: 'Save inspection', exact: true }).click();
    const flagged = page.getByTestId('spc-check-result');
    await flagged.waitFor();
    check('inspections: the screen says the machine\'s chart flagged the inspection', new RegExp(`flagged this inspection: ${flat}`).test(await flagged.innerText()), await flagged.innerText());
    await flagged.getByRole('button', { name: 'Open the chart', exact: true }).click();
    await page.getByRole('heading', { name: 'SPC charts', exact: true }).waitFor(); await settle();
    check('inspections: "Open the chart" opens that machine\'s chart', page.url().includes(`characteristicId=${ownChar}`) && page.url().includes(`workCenterId=${wc}`) && await alertsTable.locator('tbody tr', { hasText: `${flat} on ${code}` }).count() === 1, page.url());
    await clean('inspection flagged');
    await page.goto(`${APP}/production-quality/inspections?tab=records`, { waitUntil: 'domcontentloaded' }); await settle();
    check('inspections: data-pack inspections are marked in the list', (await main().getByText('Data pack', { exact: true }).count()) > 0);
    await call('POST', `/production-quality/plans/${own.body.id}/status`, { status: 'RETIRED' });

    // ── The quality dashboard counts the alerts waiting ──────────────────────────────────────────────
    const dash = await pq('/dashboard?days=90');
    await page.goto(`${APP}/production-quality/dashboard?days=90`, { waitUntil: 'domcontentloaded' }); await page.getByRole('heading', { name: 'Production quality', exact: true }).waitFor(); await settle();
    check('dashboard: the alerts waiting are counted apart from the data pack\'s', typeof dash.kpis.spcAlertsOpen === 'number' && dash.kpis.spcAlertsOpenDemo > 0 && new RegExp(`${dash.kpis.spcAlertsOpen} alerts? waiting`).test(await text()), JSON.stringify({ open: dash.kpis.spcAlertsOpen, demo: dash.kpis.spcAlertsOpenDemo }));
    await clean('quality dashboard');
  } catch (e) { crashed = e.stack || e.message; check('the run finished', false, crashed); await page.screenshot({ path: 'qa/results/ui-spc-failure.png', fullPage: true }).catch(() => {}); }
  await browser.close();
  const failed = checks.filter((c) => !c.ok);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ ranAt: new Date().toISOString(), app: APP, api: API, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
  console.log(`\n${checks.length - failed.length} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
