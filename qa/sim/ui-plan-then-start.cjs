#!/usr/bin/env node
// Owner, 2026-12-03: "planned jobs put into process on the Order Board aren't showing up on the Shop Floor waiting
// for a machine". The jobs had been put in Planned with no steps (a drag, or older data), so once started the Shop
// Floor could only count them as not planned. This drives the fix in a real browser against the QA server:
//   1. the server refuses Planned for a job with no steps, and says why;
//   2. on the board, such a job says it has no steps, and Start opens the planner, which plans and then starts it;
//   3. the started job is under Waiting for a machine on the Shop Floor at its branch;
//   4. a job that was started with no steps (older data) opens the planner, and once planned it is waiting for a machine;
//   5. dragging a new order to Planned opens the planner instead of moving a job with no steps.
//   node qa/sim/ui-plan-then-start.cjs --app http://localhost:5199 --api http://localhost:3001
// Local QA database only: the fixtures are written through the QA guard in lib.mjs.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-plan-then-start.json');

(async () => {
  const { prismaClient, assertSafeDatabase } = await import('./lib.mjs');
  assertSafeDatabase();
  const prisma = prismaClient();
  const tag = `QAPTS${Date.now().toString(36).toUpperCase()}`;
  const signIn = (email) => fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'qa-password-1' }) }).then((r) => r.json());
  const boss = await signIn('qa-admin@qa.test');
  if (!boss.token) throw new Error('login failed');
  const api = async (method, url, body) => {
    const r = await fetch(API + url, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${boss.token}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 300) }); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  — ${String(detail).slice(0, 200)}`}`); };
  const make = async (name, status) => {
    const r = await api('POST', '/api/jobs', { instructions: `${tag} customer - ${name}`, priority: 'NORMAL', status: 'ORDERED', operationType: 'SAW' });
    if (r.status >= 300) throw new Error(`job ${name}: ${r.status} ${JSON.stringify(r.body)}`);
    // Older data: a job past New Orders with no steps, as a drag to Planned could leave it before this fix.
    return status === 'ORDERED' ? r.body : prisma.job.update({ where: { id: r.body.id }, data: { status } });
  };
  const statusOf = async (j) => (await prisma.job.findUnique({ where: { id: j.id } })).status;
  const stepsOf = (j) => prisma.dispatchOperation.findMany({ where: { dispatchJob: { jobId: j.id } } });
  const stageOf = async (j) => (await api('GET', '/api/jobs/overview')).body?.jobs?.find((r) => r.id === j.id)?.stage;

  // ── 1. The server ──
  const fresh = await make('new order', 'ORDERED');
  const toPlanned = await api('POST', `/api/jobs/${fresh.id}/status`, { status: 'SCHEDULED' });
  check('the server refuses Planned for a job with no steps, and says why', toPlanned.status === 409 && /no steps yet/.test(toPlanned.body?.error || ''), `${toPlanned.status} ${JSON.stringify(toPlanned.body)}`);
  check('the refused job is still a new order', (await statusOf(fresh)) === 'ORDERED');

  const J = { planned: await make('in planned with no steps', 'SCHEDULED'), started: await make('started with no steps', 'IN_PROCESS') };

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1800, height: 1000 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [boss.token, boss.user]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const toast = () => page.locator('.MuiSnackbar-root').last().innerText({ timeout: 8000 }).catch(() => '');
  const card = (j) => page.locator('.MuiCard-root', { hasText: j.jobNumber }).first();
  const dialog = page.getByRole('dialog');
  const openBoard = async () => {
    await page.goto(`${APP}/order-board?search=${tag}`, { waitUntil: 'domcontentloaded' });
    await card(J.planned).waitFor({ timeout: 20000 });
  };
  const addStep = async () => {
    await dialog.getByRole('button', { name: 'Add Step' }).click();
    await dialog.getByLabel(/Work Center Type/).first().click();
    await page.getByRole('option').first().click();
  };

  try {
    // ── 2. Start on a job with no steps ──
    await openBoard();
    check('a job in Planned with no steps says so on its card', await card(J.planned).getByTestId('card-unplanned').isVisible().catch(() => false));
    await card(J.planned).hover();
    await card(J.planned).getByRole('button', { name: 'Start Job' }).click();
    const opened = await dialog.first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
    check('Start on a job with no steps opens the planner', opened && /Plan Job/.test(await dialog.innerText().catch(() => '')));
    check('the board says why', /has no steps yet/.test(await toast()));
    check('the job is not started before it is planned', (await statusOf(J.planned)) === 'SCHEDULED');
    await page.waitForTimeout(1200);
    await addStep();
    await dialog.getByRole('button', { name: 'Plan and start' }).click();
    const said = await page.getByText(/planned and started/).first().innerText({ timeout: 15000 }).catch(() => '');
    check('Plan and start plans the job and starts it', (await statusOf(J.planned)) === 'IN_PROCESS' && (await stepsOf(J.planned)).length === 1, `${await statusOf(J.planned)} ${said || await toast()}`);
    check('the board says it is waiting for a machine on the Shop Floor', /Waiting for a machine/.test(said), said);
    check('the started job counts under Waiting for a machine', (await stageOf(J.planned)) === 'NO_MACHINE', await stageOf(J.planned));

    // ── 3. The Shop Floor at the job's branch ──
    const branchId = (await prisma.dispatchJob.findUnique({ where: { jobId: J.planned.id } })).locationId;
    const branch = (await api('GET', '/api/v1/dispatch/locations')).body?.data?.find((l) => l.id === branchId);
    const ov = (await api('GET', `/api/jobs/overview?locationId=${branchId}`)).body;
    check('the branch overview has the job under Waiting for a machine', ov?.jobs?.some((r) => r.id === J.planned.id && r.stage === 'NO_MACHINE'), branchId);
    await page.goto(`${APP}/shopfloor`);
    await page.getByTestId('shopfloor-summary').waitFor({ timeout: 15000 }).catch(() => {});
    if (branch && !(await page.getByLabel('Location').first().innerText().catch(() => '')).includes(branch.name)) {
      await page.getByLabel('Location').first().click();
      await page.getByRole('option', { name: branch.name, exact: true }).click();
      await page.waitForTimeout(1500);
    }
    const tiles = await page.getByTestId('shopfloor-summary').innerText().catch(() => '');
    const waiting = Number(/Waiting for a machine\s*\n\s*(\d+)/.exec(tiles)?.[1] ?? -1);
    check('the Shop Floor shows it: Waiting for a machine is the branch\'s count, at least this job', waiting === ov.counts.NO_MACHINE && waiting >= 1, `${waiting} vs ${ov?.counts?.NO_MACHINE} at ${branch?.name}`);

    // ── 4. A job started with no steps ──
    await openBoard();
    check('a started job with no steps says so on its card', await card(J.started).getByTestId('card-unplanned').isVisible().catch(() => false));
    await card(J.started).locator('h6, .MuiTypography-subtitle1').first().click();
    check('clicking it opens the planner, not its page', await dialog.first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false) && !page.url().includes('/jobs/'), page.url());
    await page.waitForTimeout(1200);
    await addStep();
    await dialog.getByRole('button', { name: 'Plan Job' }).click();
    await page.waitForTimeout(1500);
    check('once planned it stays running and is waiting for a machine', (await statusOf(J.started)) === 'IN_PROCESS' && (await stageOf(J.started)) === 'NO_MACHINE', `${await statusOf(J.started)} ${await stageOf(J.started)} ${await toast()}`);

    // ── 5. Drag a new order to Planned ──
    await openBoard();
    const target = page.locator('.MuiPaper-root', { hasText: 'Planned Jobs' }).filter({ has: page.locator('text=Planned Jobs') }).last();
    await card(fresh).dragTo(target).catch(() => {});
    const dragOpened = await dialog.first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
    check('dragging a new order to Planned opens the planner instead of moving it with no steps', dragOpened && (await statusOf(fresh)) === 'ORDERED', `${await statusOf(fresh)} ${await toast()}`);
    await page.keyboard.press('Escape');
    check('no page error', !errors.length, errors.join(' | '));
  } finally {
    await browser.close();
    await prisma.$disconnect();
  }
  const failed = checks.filter((c) => !c.ok).length;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ when: new Date().toISOString(), checks, failed }, null, 2));
  console.log(`${failed ? '✗' : '✓'} Plan, then start: ${checks.length - failed} of ${checks.length} checks pass`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
