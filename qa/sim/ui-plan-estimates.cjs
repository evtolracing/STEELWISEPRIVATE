#!/usr/bin/env node
// Owner, 2026-12-10: the run-time estimates must "work together like a world class system". In a real browser, as the
// QA administrator, against the QA server:
//   1. Plan Job shows each step's time with where it comes from, and the job's total, and follows the pieces typed;
//   2. the planner's own minutes replace the standard, are saved with the plan, and show on the job's panel;
//   3. Admin > Processing Recipes > Measured times lists the shop's kinds of machine with the recipe that times each;
//   4. a recipe's work center is picked from the shop's own kinds of machine.
//   node qa/sim/ui-plan-estimates.cjs --app http://localhost:5199 --api http://localhost:3001
// Local QA database only: the fixtures are written through the QA guard in lib.mjs.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-plan-estimates.json');
const SHOT = arg('shot', 'qa/results/ui-plan-estimates.png');

(async () => {
  const { prismaClient, assertSafeDatabase } = await import('./lib.mjs');
  assertSafeDatabase();
  const prisma = prismaClient();
  const tag = `QAPE${Date.now().toString(36).toUpperCase()}`;
  const boss = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'qa-admin@qa.test', password: 'qa-password-1' }) }).then((r) => r.json());
  if (!boss.token) throw new Error('login failed');
  const call = async (method, url, body) => {
    const r = await fetch(API + url, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${boss.token}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 300) }); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  — ${String(detail).slice(0, 240)}`}`); };

  const L1 = await prisma.location.findFirst({ where: { code: 'QA-L01' } });
  const saw1 = L1 && await prisma.workCenter.findFirst({ where: { locationId: L1.id, type: 'SAW', isActive: true } });
  if (!L1 || !saw1) throw new Error('QA fixtures missing: run qa/sim/fixtures.mjs');
  const made = await call('POST', '/api/jobs', { instructions: `${tag} customer - time the plan`, priority: 'NORMAL', status: 'ORDERED', operationType: 'SAW' });
  if (made.status >= 300) throw new Error(`job: ${made.status} ${JSON.stringify(made.body)}`);
  const job = await prisma.job.update({ where: { id: made.body.id }, data: { workCenterId: saw1.id, gradeOverride: 'A36', thicknessIn: 0.75 } });
  // What the server says a saw step of 10 pieces and of 20 pieces takes: the box must show the same.
  const ask = async (qty) => (await call('POST', `/api/jobs/${job.id}/plan/estimate`, { operations: [{ workCenterType: 'SAW', details: { qty } }], grade: 'A36', thickness: 0.75, division: 'METALS' })).body?.data;
  const [ten, twenty] = [await ask(10), await ask(20)];
  const words = (m) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1800, height: 1100 }, deviceScaleFactor: 2 });
    await context.addInitScript(([t, u, br]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); localStorage.setItem('sw.branchId', br); }, [boss.token, boss.user, L1.id]);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const openJob = async () => {
      await page.goto(`${APP}/planning/workflow`);
      await page.locator(`[data-testid="workflow-job"][data-job="${job.jobNumber}"]`).click({ timeout: 20000 });
      const dlg = page.getByRole('dialog').filter({ hasText: job.jobNumber });
      await dlg.waitFor({ timeout: 10000 });
      return dlg;
    };

    // ── 1. The box times the step ──
    const dlg = await openJob();
    await dlg.getByRole('button', { name: 'Add Step' }).click();
    await dlg.getByLabel('Work Center Type').first().click();
    await page.getByRole('option', { name: /^Saw$/ }).click();
    await dlg.getByTestId('step-qty').first().fill('10');
    const line = dlg.getByTestId('step-estimate').first();
    const total = dlg.getByTestId('plan-total-time');
    await page.waitForFunction((want) => document.querySelector('[data-testid="step-estimate"]')?.textContent.includes(want), `Standard ${words(ten.steps[0].minutes)}`, { timeout: 10000 }).catch(() => {});
    let text = await line.innerText();
    check('a step shows its standard time, its set-up and run, and the recipe it comes from', ten.steps[0].source === 'RECIPE' && text.includes(`Standard ${words(ten.steps[0].minutes)}: ${ten.steps[0].standard.setupMinutes} set-up + ${ten.steps[0].standard.runMinutes} run for 10 pieces, `) && text.includes(`recipe ${ten.steps[0].standard.recipe.code}.`), text);
    check('the job\'s total is shown', (await total.innerText().catch(() => '')) === `About ${words(ten.totalMinutes)}`, await total.innerText().catch(() => 'no total'));
    await dlg.getByTestId('step-qty').first().fill('20');
    await page.waitForFunction((want) => document.querySelector('[data-testid="plan-total-time"]')?.textContent.includes(want), `About ${words(twenty.totalMinutes)}`, { timeout: 10000 }).catch(() => {});
    check('the time follows the pieces typed', twenty.totalMinutes > ten.totalMinutes && (await total.innerText()) === `About ${words(twenty.totalMinutes)}`, await total.innerText());

    // ── 1b. The time follows the piece's size (owner, 2026-12-11: "I increase size of the pieces the run time doesn't change") ──
    const sized = (await call('POST', `/api/jobs/${job.id}/plan/estimate`, { operations: [{ workCenterType: 'SAW', details: { qty: 20, lengthIn: 240 } }], grade: 'A36', thickness: 0.75, division: 'METALS', widthIn: 96 })).body?.data;
    await dlg.getByTestId('plan-width').fill('96');
    await dlg.getByTestId('step-lengthIn').first().fill('240');
    await page.waitForFunction((want) => document.querySelector('[data-testid="plan-total-time"]')?.textContent.includes(want), `About ${words(sized.totalMinutes)}`, { timeout: 10000 }).catch(() => {});
    check('the time follows the size typed, and says what the size did', sized.totalMinutes > twenty.totalMinutes && (await total.innerText()) === `About ${words(sized.totalMinutes)}` && (await line.innerText()).includes('240 x 96 in, 23,040 sq in a piece, size factor x1.5'), `${await total.innerText()} | ${await line.innerText()}`);
    await dlg.getByTestId('step-lengthIn').first().fill('');
    await dlg.getByTestId('plan-width').fill('');
    await page.waitForFunction((want) => document.querySelector('[data-testid="plan-total-time"]')?.textContent.includes(want), `About ${words(twenty.totalMinutes)}`, { timeout: 10000 }).catch(() => {});

    // ── 2. The planner's own minutes ──
    await dlg.getByTestId('step-minutes').first().fill('0');
    check('minutes that cannot be are said so at once', /whole minutes from 1 to 10,000/.test(await line.innerText()), await line.innerText());
    await dlg.getByTestId('step-minutes').first().fill('90');
    await page.waitForFunction(() => document.querySelector('[data-testid="plan-total-time"]')?.textContent.includes('About 1 h 30 min'), null, { timeout: 10000 }).catch(() => {});
    text = await line.innerText();
    check('the planner\'s own minutes replace the standard, which stays in view', text.includes('Planned at your 1 h 30 min.') && text.includes(`Standard ${words(twenty.steps[0].minutes)}`) && (await total.innerText()) === 'About 1 h 30 min', `${text} | ${await total.innerText()}`);
    fs.mkdirSync(path.dirname(SHOT), { recursive: true });
    await dlg.screenshot({ path: SHOT });
    await dlg.getByRole('button', { name: /^Plan Job$/ }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
    const saved = await prisma.dispatchOperation.findMany({ where: { dispatchJob: { jobId: job.id } }, orderBy: { sequence: 'asc' } });
    check('the plan is saved with the planner\'s minutes', saved.length === 1 && saved[0].estimatedMinutes === 90 && saved[0].estimateSource === 'PLANNER', JSON.stringify(saved.map((o) => [o.estimatedMinutes, o.estimateSource])));
    // The planned job's panel on the board says each step's time and the work still to do.
    await page.goto(`${APP}/planning/workflow`);
    await page.locator(`[data-testid="workflow-job"][data-job="${job.jobNumber}"]`).click({ timeout: 20000 });
    const steps = page.getByTestId('panel-steps');
    await steps.waitFor({ timeout: 10000 });
    check('the planned job\'s panel shows the step\'s time and that the planner set it', /about 1 h 30 min \(planner's time\)/.test(await steps.innerText()), await steps.innerText());
    check('and the work still to do', /About 1 h 30 min of work still to do/.test(await page.getByTestId('panel-time-left').innerText().catch(() => '')), await page.getByTestId('panel-time-left').innerText().catch(() => 'not shown'));

    // ── 3 and 4. Processing Recipes ──
    await page.goto(`${APP}/admin/processing-recipes`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('tab-measured-times').click();
    await page.getByTestId('measured-times').waitFor({ timeout: 20000 });
    const sawRow = await page.getByTestId('measured-SAW').innerText().catch(() => '');
    const jet = await page.getByTestId('measured-WATERJET').innerText().catch(() => '');
    check('Measured times lists a kind of machine with the recipe that times it', /Saw/.test(sawRow) && /SAW-STD/.test(sawRow), sawRow);
    check('and says so where no recipe covers a kind of machine', /No recipe/.test(jet) && /typical minutes/.test(jet), jet);
    await page.getByTestId('measured-WATERJET').getByRole('button', { name: 'Add a recipe' }).click();
    const editor = page.getByRole('dialog');
    await editor.waitFor({ timeout: 10000 });
    check('Add a recipe opens a new recipe for that kind of machine', /Waterjet \(WATERJET\)/.test(await editor.innerText()), (await editor.innerText()).slice(0, 300));
    await editor.getByRole('combobox').filter({ hasText: 'Waterjet (WATERJET)' }).click();
    const options = await page.getByRole('option').allInnerTexts();
    await page.keyboard.press('Escape');
    check('a recipe\'s work center is picked from the shop\'s own kinds of machine', options.some((o) => /Plastic Saw \(PLASTIC_SAW\)/.test(o)) && options.some((o) => /Packout \(PACKOUT\)/.test(o)), options.join(' | '));
    check('no page errors', errors.length === 0, errors.join('; '));
    await context.close();
  } finally {
    await browser.close();
    await prisma.job.update({ where: { id: job.id }, data: { status: 'CANCELLED' } }).catch(() => {});
    await prisma.$disconnect();
  }
  const failed = checks.filter((c) => !c.ok).length;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ when: new Date().toISOString(), checks, failed }, null, 2));
  console.log(`${failed ? '✗' : '✓'} Plan estimates on screen: ${checks.length - failed} of ${checks.length} checks pass`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
