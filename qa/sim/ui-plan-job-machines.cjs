#!/usr/bin/env node
// Owner, 2026-12-05: "from Production Workflow, Plan Job isn't loading work centers in the dropdowns". The box asked
// for every machine, and the server answered with the machines of the branch picked in the top bar only, so a job
// planned at any other branch (sold at one branch, cut at another, or a branch picked in the box) offered no machine.
// A job in Planned with no steps also opened with no branch at all. This drives the fix against the QA server:
//   1. the server answers for a branch the person works at, whichever branch the top bar shows;
//   2. it still answers with none of the machines of a branch outside the person's own;
//   3. on the Production Workflow board, Plan Job lists the machines of the job's branch with another branch in the
//      top bar, and those of the branch picked in the box;
//   4. a job in Planned with no steps opens at its branch.
//   node qa/sim/ui-plan-job-machines.cjs --app http://localhost:5199 --api http://localhost:3001
// Local QA database only: the fixtures are written through the QA guard in lib.mjs.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-plan-job-machines.json');

(async () => {
  const { prismaClient, assertSafeDatabase } = await import('./lib.mjs');
  assertSafeDatabase();
  const prisma = prismaClient();
  const tag = `QAPJM${Date.now().toString(36).toUpperCase()}`;
  const signIn = (email) => fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'qa-password-1' }) }).then((r) => r.json());
  const [boss, salesB, regional] = await Promise.all(['qa-admin@qa.test', 'qa-branch-b@qa.test', 'qa-regional@qa.test'].map(signIn));
  if (!boss.token || !salesB.token || !regional.token) throw new Error('login failed');
  const call = async (who, method, url, body, branchId) => {
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${who.token}` };
    if (branchId) headers['x-branch-id'] = branchId;
    const r = await fetch(API + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 300) }); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  — ${String(detail).slice(0, 200)}`}`); };

  const [L1, L2] = await Promise.all(['QA-L01', 'QA-L02'].map((code) => prisma.location.findFirst({ where: { code } })));
  const saw = async (loc) => prisma.workCenter.findFirst({ where: { locationId: loc.id, type: 'SAW', isActive: true } });
  const [saw1, saw2] = [await saw(L1), await saw(L2)];
  if (!L1 || !L2 || !saw1 || !saw2) throw new Error('QA fixtures missing: run qa/sim/fixtures.mjs');

  // ── 1 and 2. The server ──
  const machinesAt = async (who, loc, topBar) => {
    const r = await call(who, 'GET', `/api/v1/dispatch/work-centers?locationId=${loc.id}`, null, topBar?.id);
    return { status: r.status, list: r.body?.data || [] };
  };
  const a = await machinesAt(boss, L1, L2);
  check('an administrator with branch 2 in the top bar gets the machines of branch 1 when Plan Job asks for them', a.status === 200 && a.list.some((w) => w.id === saw1.id) && a.list.every((w) => w.locationId === L1.id), `${a.status} ${a.list.length}`);
  const r = await machinesAt(regional, L2, L1);
  check('a regional manager with branch 1 in the top bar gets the machines of branch 2, one of their own', r.status === 200 && r.list.some((w) => w.id === saw2.id) && r.list.every((w) => w.locationId === L2.id), `${r.status} ${r.list.length}`);
  const s = await machinesAt(salesB, L1);
  check('a login held to branch 2 still gets none of the machines of branch 1', s.list.length === 0, `${s.status} ${s.list.map((w) => w.code)}`);
  const all = await call(boss, 'GET', '/api/v1/dispatch/work-centers?', null, L2.id);
  check('with no branch asked for, the list is still the top bar branch only', all.status === 200 && all.body.data.length > 0 && all.body.data.every((w) => w.locationId === L2.id), `${all.status}`);

  // A job cut at branch 2 (its machine is there), not yet planned.
  const made = await call(boss, 'POST', '/api/jobs', { instructions: `${tag} customer - plan at branch 2`, priority: 'NORMAL', status: 'ORDERED', operationType: 'SAW' });
  if (made.status >= 300) throw new Error(`job: ${made.status} ${JSON.stringify(made.body)}`);
  const job = await prisma.job.update({ where: { id: made.body.id }, data: { workCenterId: saw2.id } });

  const browser = await chromium.launch();
  try {
    const open = async (topBar) => {
      const context = await browser.newContext({ viewport: { width: 1800, height: 1000 } });
      await context.addInitScript(([t, u, br]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); if (br) localStorage.setItem('sw.branchId', br); }, [boss.token, boss.user, topBar?.id || '']);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${APP}/planning/workflow`);
      await page.locator(`[data-testid="workflow-job"][data-job="${job.jobNumber}"]`).click({ timeout: 20000 });
      const dlg = page.getByRole('dialog').filter({ hasText: job.jobNumber });
      await dlg.waitFor({ timeout: 10000 });
      // The Location select (left empty before the fix for a job in Planned with no steps).
      const branch = dlg.getByTestId('plan-branch');
      return { context, page, dlg, branch, errors };
    };
    const machineOptions = async (page, dlg) => {
      if (!(await dlg.getByLabel('Work Center', { exact: true }).count())) {
        await dlg.getByRole('button', { name: 'Add Step' }).click();
        await dlg.getByLabel('Work Center Type').first().click();
        await page.getByRole('option', { name: /^Saw$/ }).click();
      }
      await page.waitForTimeout(800);
      await dlg.getByLabel('Work Center', { exact: true }).first().click();
      const options = await page.getByRole('option').allInnerTexts();
      await page.keyboard.press('Escape');
      return options;
    };

    // ── 3. The board, with another branch in the top bar ──
    {
      const { context, page, dlg, branch, errors } = await open(L2);
      check('Plan Job opens at the job\'s branch', /QA Branch 2\b/.test(await branch.innerText()), await branch.innerText());
      let options = await machineOptions(page, dlg);
      check('the job\'s branch machines are offered', options.some((o) => o.includes(saw2.code)), options.join(' | '));
      await branch.click();
      await page.getByRole('option', { name: /^QA Branch 1 \(/ }).click();
      options = await machineOptions(page, dlg);
      check('with branch 2 in the top bar, picking branch 1 in the box offers branch 1\'s machines', options.some((o) => o.includes(saw1.code)) && !options.some((o) => o.includes(saw2.code)), options.join(' | '));
      check('no page errors', errors.length === 0, errors.join('; '));
      await context.close();
    }

    // ── 4. A job in Planned with no steps opens at its branch ──
    await prisma.job.update({ where: { id: job.id }, data: { status: 'SCHEDULED' } });
    {
      const { context, page, dlg, branch } = await open(null);
      check('a job in Planned with no steps opens at its branch, not with none', /QA Branch 2\b/.test(await branch.innerText()), await branch.innerText());
      const options = await machineOptions(page, dlg);
      check('and offers only that branch\'s machines', options.some((o) => o.includes(saw2.code)) && !options.some((o) => o.includes(saw1.code)), options.join(' | '));
      await context.close();
    }
  } finally {
    await browser.close();
    await prisma.job.update({ where: { id: job.id }, data: { status: 'CANCELLED' } }).catch(() => {});
    await prisma.$disconnect();
  }
  const failed = checks.filter((c) => !c.ok).length;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ when: new Date().toISOString(), checks, failed }, null, 2));
  console.log(`${failed ? '✗' : '✓'} Plan Job machines: ${checks.length - failed} of ${checks.length} checks pass`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
