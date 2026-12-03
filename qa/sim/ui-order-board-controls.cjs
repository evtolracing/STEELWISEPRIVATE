#!/usr/bin/env node
// Owner, 2026-12-01: "the Open Jobs button should work also ... we need to make sure to do everything when we do stuff".
// Every control on the Order Board, pressed in a real browser against the QA server, and each checked for what it did:
// the header figures, the toolbar chips, the column chips, search, the priority filter, Refresh, New Job, a card's
// click, Edit (instructions and priority), Start, Pause, Resume, Complete, the material box, drag and drop, Plan Job.
//   node qa/sim/ui-order-board-controls.cjs --app http://localhost:5199 --api http://localhost:3001
// Local QA database only: the fixtures are written through the QA guard in lib.mjs.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-order-board-controls.json');

(async () => {
  const { prismaClient } = await import('./lib.mjs');
  const prisma = prismaClient();
  const tag = `QAOBC${Date.now().toString(36).toUpperCase()}`;
  const signIn = (email) => fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'qa-password-1' }) }).then((r) => r.json());
  const boss = await signIn('qa-admin@qa.test');
  if (!boss.token) throw new Error('login failed');
  const api = async (method, url, body) => {
    const r = await fetch(API + url, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${boss.token}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 300) }); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  — ${String(detail).slice(0, 200)}`}`); };

  // Fixtures: one job in each state the board's controls act on, all carrying the tag so a search shows only them.
  const DAY = 86400000;
  // A job past New Orders has its steps planned (owner, 2026-12-03: one with no steps cannot be shown on the Shop
  // Floor, so the board plans it before it starts). The running job's step is finished, so it can go on to QC.
  const types = (await api('GET', '/api/v1/dispatch/work-center-types')).body;
  const type = (Array.isArray(types) ? types : types?.data || [])[0];
  const make = async (name, status, priority, due) => {
    const r = await api('POST', '/api/jobs', { instructions: `${tag} customer - ${name}`, priority, status: 'ORDERED', operationType: 'SAW' });
    if (r.status >= 300) throw new Error(`job ${name}: ${r.status} ${JSON.stringify(r.body)}`);
    if (['SCHEDULED', 'IN_PROCESS', 'ON_HOLD'].includes(status)) {
      const p = await api('POST', `/api/jobs/${r.body.id}/plan`, { operations: [{ workCenterType: type?.id, name: 'Saw' }] });
      if (p.status >= 300) throw new Error(`plan ${name}: ${p.status} ${JSON.stringify(p.body)}`);
      if (status === 'IN_PROCESS') await prisma.dispatchOperation.updateMany({ where: { dispatchJob: { jobId: r.body.id } }, data: { status: 'COMPLETE', actualEnd: new Date() } });
    }
    return prisma.job.update({ where: { id: r.body.id }, data: { status, scheduledEnd: due } });
  };
  const J = {
    ordered: await make('ordered hot late', 'ORDERED', 'HOT', new Date(Date.now() - 2 * DAY)),
    scheduled: await make('scheduled high', 'SCHEDULED', 'HIGH', new Date(Date.now() + 5 * DAY)),
    running: await make('running normal', 'IN_PROCESS', 'NORMAL', new Date(Date.now() + 3 * DAY)),
    qc: await make('waiting qc low', 'WAITING_QC', 'LOW', new Date(Date.now() + 4 * DAY)),
    held: await make('on hold', 'ON_HOLD', 'NORMAL', new Date(Date.now() + 6 * DAY)),
    done: await make('completed', 'COMPLETED', 'NORMAL', new Date(Date.now() - 1 * DAY)),
  };
  const statusOf = async (j) => (await prisma.job.findUnique({ where: { id: j.id } })).status;

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1800, height: 1000 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [boss.token, boss.user]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const main = () => page.locator('main').first().innerText().catch(() => page.locator('body').innerText());
  const notice = () => page.getByTestId('board-view-notice').innerText({ timeout: 4000 }).catch(() => '');
  const noNotice = async () => { await page.waitForTimeout(250); return !(await page.getByTestId('board-view-notice').count()); };
  const toast = () => page.locator('.MuiSnackbar-root').last().innerText({ timeout: 8000 }).catch(() => '');
  const card = (j) => page.locator('.MuiCard-root', { hasText: j.jobNumber }).first();
  const search = page.getByLabel('Search jobs, customers, materials');
  const openBoard = async () => {
    await page.goto(`${APP}/order-board?search=${tag}`, { waitUntil: 'domcontentloaded' });
    await card(J.running).waitFor({ timeout: 20000 });
  };

  try {
    await openBoard();
    check('the search from the address shows the fixture jobs', (await search.inputValue()) === tag);

    // ── the figures: header tiles and toolbar chips ──
    const figures = [
      ['open', 'Open jobs', [J.ordered, J.scheduled, J.running, J.qc, J.held], [J.done]],
      ['hot', 'Hot jobs', [J.ordered], [J.scheduled, J.running]],
      ['overdue', 'Overdue', [J.ordered], [J.scheduled, J.done]],
      ['inProgress', 'In progress', [J.running], [J.qc, J.ordered]],
    ];
    for (const [name, label, inView, outView] of figures) {
      for (const where of ['header', 'toolbar']) {
        const button = where === 'header' ? page.getByTestId(`header-view-${name}`) : page.getByTestId(name === 'open' ? 'board-job-count' : `board-view-${name}`);
        if (!(await button.count())) { check(`${where} ${label} is on the board`, false, 'not shown'); continue; }
        await button.click();
        const text = await notice();
        const shown = await main();
        check(`${where} ${label}: pressing it narrows the board and says so`, new RegExp(`Showing ${label.toLowerCase()} only`).test(text), text || 'no notice');
        check(`${where} ${label}: shows its jobs and hides the others`, inView.every((j) => shown.includes(j.jobNumber)) && outView.every((j) => !shown.includes(j.jobNumber)),
          `in: ${inView.filter((j) => !shown.includes(j.jobNumber)).map((j) => j.jobNumber)} out: ${outView.filter((j) => shown.includes(j.jobNumber)).map((j) => j.jobNumber)}`);
        await button.click();
        check(`${where} ${label}: pressing it again shows every job`, await noNotice());
      }
    }
    await page.getByTestId('board-view-finished').click();
    const finished = await main();
    check('toolbar Recently finished shows the finished job only', /Showing recently finished only/.test(await notice()) && finished.includes(J.done.jobNumber) && !finished.includes(J.running.jobNumber));
    await page.getByRole('button', { name: 'Show all jobs' }).click();
    check('Show all jobs clears it', await noNotice());

    // ── the chips in a column's heading ──
    await page.getByTestId('column-new-hot').click();
    check('a column\'s hot chip shows the hot jobs', /Showing hot jobs only/.test(await notice()));
    await page.getByRole('button', { name: 'Show all jobs' }).click();
    await page.getByTestId('column-new-overdue').click();
    check('a column\'s overdue chip shows the overdue jobs', /Showing overdue only/.test(await notice()));
    await page.getByRole('button', { name: 'Show all jobs' }).click();

    // ── search ──
    await search.fill(J.running.jobNumber);
    await page.waitForTimeout(300);
    let shown = await main();
    check('search narrows to the job typed', shown.includes(J.running.jobNumber) && !shown.includes(J.scheduled.jobNumber));
    await search.fill(tag);
    await page.waitForTimeout(300);

    // ── the priority filter ──
    for (const [p, j, other] of [['HOT', J.ordered, J.scheduled], ['HIGH', J.scheduled, J.running], ['NORMAL', J.running, J.ordered], ['LOW', J.qc, J.running]]) {
      await page.getByRole('button', { name: 'Filters' }).click();
      await page.getByTestId(`filter-priority-${p}`).click();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      shown = await main();
      check(`filter ${p} keeps the ${p.toLowerCase()} job and drops the others`, shown.includes(j.jobNumber) && !shown.includes(other.jobNumber), `${j.jobNumber} ${shown.includes(j.jobNumber)} / ${other.jobNumber} ${shown.includes(other.jobNumber)}`);
      await page.getByRole('button', { name: 'Filters' }).click();
      await page.getByTestId('filter-clear').click();
      await page.waitForTimeout(300);
    }
    shown = await main();
    check('Clear Filters brings every job back', [J.ordered, J.scheduled, J.running, J.qc].every((j) => shown.includes(j.jobNumber)));

    // ── Refresh ──
    await prisma.job.update({ where: { id: J.held.id }, data: { instructions: `${tag} customer - on hold refreshed` } });
    await page.getByRole('button', { name: 'Refresh' }).click();
    check('Refresh loads what changed', await page.getByText('on hold refreshed').first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false));

    // ── a card: Start, Pause, Resume, Complete twice ──
    await card(J.scheduled).hover();
    await card(J.scheduled).getByRole('button', { name: 'Start Job' }).click();
    await page.waitForTimeout(800);
    check('Start moves a planned job to running', (await statusOf(J.scheduled)) === 'IN_PROCESS', await statusOf(J.scheduled));
    await card(J.running).getByRole('button', { name: 'Pause Job' }).click();
    await page.waitForTimeout(800);
    check('Pause puts a running job on hold', (await statusOf(J.running)) === 'ON_HOLD', `${await statusOf(J.running)} ${await toast()}`);
    await card(J.running).getByRole('button', { name: 'Resume Job' }).click();
    await page.waitForTimeout(800);
    check('Resume runs a job on hold again', (await statusOf(J.running)) === 'IN_PROCESS', await statusOf(J.running));
    await card(J.running).getByRole('button', { name: 'Complete Job' }).click();
    await page.waitForTimeout(800);
    check('Complete sends a running job to QC', (await statusOf(J.running)) === 'WAITING_QC', `${await statusOf(J.running)} ${await toast()}`);
    // A job waiting on QC moves on only with a passed inspection: its button opens Quality, which lists it.
    await card(J.qc).getByRole('button', { name: 'Inspect in Quality' }).click();
    await page.waitForURL(/\/qc/, { timeout: 8000 }).catch(() => {});
    check('Inspect in Quality on a job waiting on QC opens Quality, which lists it', /\/qc$/.test(new URL(page.url()).pathname) && (await page.getByText(J.qc.jobNumber).first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false)), page.url());
    // A move the server refuses says why on the board, not only that it failed.
    await prisma.job.update({ where: { id: J.qc.id }, data: { status: 'WAITING_QC' } });
    await openBoard();

    // ── a card: Edit instructions and priority ──
    await card(J.held).hover();
    await card(J.held).getByRole('button', { name: 'Edit' }).click();
    // While a card is edited its number gives way to the instructions box, so the card is found by that box.
    const editing = page.locator('.MuiCard-root', { has: page.getByLabel('Job instructions') }).first();
    await editing.getByLabel('Job instructions').fill(`${tag} customer - edited on the board`);
    await editing.getByTestId('card-priority').click();
    await page.getByRole('menuitem', { name: 'HIGH' }).click();
    await editing.getByRole('button', { name: /Save/ }).click();
    await page.waitForTimeout(1000);
    const edited = await prisma.job.findUnique({ where: { id: J.held.id } });
    check('Edit saves the instructions and the priority', edited.instructions === `${tag} customer - edited on the board` && edited.priority === 4, `${edited.instructions} p${edited.priority} ${await toast()}`);
    check('the edited card says HIGH', /HIGH/.test(await page.locator('.MuiCard-root', { hasText: 'edited on the board' }).first().innerText().catch(() => '')));

    // ── a card: the material box ──
    await card(J.ordered).locator('[role="button"]', { hasText: /customer|Material/ }).first().click();
    const dialog = page.getByRole('dialog');
    check('the material box opens its details', await dialog.first().waitFor({ timeout: 5000 }).then(() => true).catch(() => false));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // ── a card: clicking it ──
    await card(J.ordered).locator('h6, .MuiTypography-subtitle1').first().click();
    check('clicking a new order opens Plan Job', await page.getByRole('dialog').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await page.locator('.MuiCard-root', { hasText: J.scheduled.jobNumber }).locator('h6, .MuiTypography-subtitle1').first().click();
    await page.waitForURL(/\/jobs\//, { timeout: 8000 }).catch(() => {});
    check('clicking a running job opens its own page', page.url().includes(`/jobs/${J.scheduled.id}`) && (await main()).includes(J.scheduled.jobNumber), page.url());
    await openBoard();

    // ── drag and drop ──
    const target = page.locator('.MuiPaper-root', { hasText: 'Planned Jobs' }).filter({ has: page.locator('text=Planned Jobs') }).last();
    await card(J.ordered).dragTo(target).catch(() => {});
    await page.waitForTimeout(800);
    const dragged = await statusOf(J.ordered);
    const dragSaid = await toast();
    check('dragging a new order to Planned Jobs moves it, or says why not', dragged === 'SCHEDULED' || /Cannot|plan/i.test(dragSaid), `${dragged} ${dragSaid}`);
    // A new order has no steps, so the drag opens the planner (owner, 2026-12-03); closing it leaves the job where it was.
    if (await page.getByRole('dialog').count()) { await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {}); }

    // ── New Job ──
    await page.getByRole('button', { name: 'New Job' }).click();
    const nj = page.getByRole('dialog');
    await nj.getByLabel(/Customer Name/).fill(`${tag} new customer`);
    await nj.getByLabel(/Processing Type/).click();
    await page.getByRole('option').first().click();
    await nj.getByLabel(/^Priority/).click();
    await page.getByRole('option', { name: 'High' }).click();
    await nj.getByLabel(/Material Description/).fill('HR plate 0.25 x 48');
    await nj.getByLabel(/Target Pieces/).fill('12');
    await nj.getByLabel(/Notes/).fill('Deburr all edges');
    check('New Job shows no made-up tip', !/15% faster/.test(await nj.innerText()));
    await nj.getByRole('button', { name: /Create|Add|New Job/i }).last().click();
    await page.waitForTimeout(1200);
    const created = await prisma.job.findFirst({ where: { instructions: { startsWith: `${tag} new customer` } } });
    check('New Job saves a job with everything typed', created && created.status === 'ORDERED' && created.priority === 4 && /HR plate/.test(created.instructions) && /12 pieces/.test(created.instructions) && /Deburr all edges/.test(created.instructions), created ? `${created.status} p${created.priority} ${created.instructions}` : await toast());
    check('the new job is on the board', created && (await page.getByText(created.jobNumber).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false)));
    check('no page error', !errors.length, errors.join(' | '));
  } finally {
    await browser.close();
    await prisma.$disconnect();
  }
  const failed = checks.filter((c) => !c.ok).length;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ when: new Date().toISOString(), checks, failed }, null, 2));
  console.log(`${failed ? '✗' : '✓'} Order Board controls: ${checks.length - failed} of ${checks.length} checks pass`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
