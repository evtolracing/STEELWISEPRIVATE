#!/usr/bin/env node
// The Master Schedule screen and the Shop Floor list, driven in a real browser against the QA server (owner, 2026-12-09).
// A production manager opens the schedule of QA-L01, reads a machine's list in plan order, marks a job hot and pins
// another with a reason, opens the Autopilot switches and the activity list; an operator then sees the pin and the
// start by time on the machine's list.
//   node qa/sim/ui-master-schedule.cjs --app http://localhost:5199 --api http://localhost:3001
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-master-schedule.json');
const H = 3600000;

(async () => {
  const lib = await import('./lib.mjs');
  lib.assertSafeDatabase();
  const prisma = lib.prismaClient();
  const T = Date.now().toString(36).toUpperCase();
  const N = String(Date.now()).slice(-7);
  const KIND = `QAUIMS-${T}`;
  const made = { jobs: [], wcs: [], users: [] };
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 300) }); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  — ${String(detail).slice(0, 200)}`}`); };
  const signIn = (email) => fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: lib.QA_PASSWORD }) }).then((r) => r.json());
  const api = async (method, url, who, body) => {
    const r = await fetch(API + url, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${who.token}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  let browser;
  try {
    const loc = await prisma.location.findFirst({ where: { code: 'QA-L01' } });
    const admin = await signIn(lib.QA_USERS.admin);
    const person = async (role) => {
      const email = `qa-uims-${role.toLowerCase().replace(/_/g, '-')}-${T.toLowerCase()}@qa.test`;
      const r = await api('POST', '/api/users', admin, { email, password: lib.QA_PASSWORD, firstName: 'Screen', lastName: role, role, homeLocationId: loc.id });
      if (![200, 201].includes(r.status)) throw new Error(`could not create ${role}: ${r.status}`);
      const u = await prisma.user.findUnique({ where: { email } });
      made.users.push(u.id);
      await prisma.user.update({ where: { id: u.id }, data: { homeLocationId: loc.id } });
      await prisma.userLocation.create({ data: { userId: u.id, locationId: loc.id, isPrimary: true } }).catch(() => {});
      return signIn(email);
    };
    const manager = await person('PRODUCTION_MANAGER');
    const operator = await person('OPERATOR_SAW');
    const adminRow = await prisma.user.findFirst({ where: { email: lib.QA_USERS.admin }, select: { id: true } });
    await prisma.workCenterType.create({ data: { id: KIND, label: `QA ${KIND}`, divisions: [], isActive: true } });
    const saw = await prisma.workCenter.create({ data: { code: `QAUIMS${T}`, name: `QA Master Saw ${T}`, type: KIND, locationId: loc.id, isActive: true, capacity: { shiftCapacityMinutesPerDay: 1440 } } });
    made.wcs.push(saw.id);
    const mkJob = async (tag, dueHours, minutes) => {
      const due = new Date(Date.now() + dueHours * H);
      const job = await prisma.job.create({ data: { jobNumber: `JS-7${N}${tag}`, status: 'SCHEDULED', operationType: KIND, priority: 3, createdById: adminRow.id, scheduledEnd: due } });
      made.jobs.push(job.id);
      await prisma.dispatchJob.create({ data: { jobId: job.id, jobNumber: job.jobNumber, locationId: loc.id, dueDate: due, customerName: `QA customer ${tag}`, operations: { create: [{ sequence: 1, name: 'Cut to length', requiredWorkCenterType: KIND, status: 'SCHEDULED', assignedWorkCenterId: saw.id, estimatedMinutes: minutes, estimateSource: 'PLANNER' }] } } });
      return job;
    };
    const first = await mkJob('1', 10, 60);
    const second = await mkJob('2', 30, 60);
    const third = await mkJob('3', 50, 60);

    browser = await chromium.launch();
    const contextFor = async (who) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [who.token, who.user]);
      return context;
    };
    const open = async (context, url) => { const page = await context.newPage(); page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message)); await page.goto(APP + url, { waitUntil: 'domcontentloaded' }); return page; };
    const office = await contextFor(manager);
    const page = await open(office, '/schedule/master');
    check('the Master Schedule screen opens', await page.getByRole('heading', { name: 'Master Schedule' }).waitFor({ timeout: 15000 }).then(() => true).catch(() => false));
    const combo = page.locator('main .MuiFormControl-root', { has: page.locator('label', { hasText: /^Location$/ }) }).first().getByRole('combobox');
    const current = await combo.innerText().catch(() => '');
    if (!current.includes(loc.name)) {
      await combo.click();
      await page.getByTestId('dropdown-search').fill(loc.name);
      await page.getByRole('option', { name: loc.name, exact: true }).click();
    }
    check('it opens at the manager\'s own location', (await combo.innerText()).includes(loc.name), await combo.innerText());
    check('the autopilot switches show', await page.getByText('Put work on machines: Auto').first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
    check('the timeline shows the saw', await page.getByText(saw.name).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false));

    await page.getByRole('tab', { name: 'Machine lists' }).click();
    const rowOf = (job) => page.getByTestId(`ms-row-${job.jobNumber}`);
    await rowOf(first).waitFor({ timeout: 10000 });
    const order = async () => {
      const all = await page.locator('[data-testid^="ms-row-"]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-testid').replace('ms-row-', '')));
      return all.filter((n) => [first, second, third].some((j) => j.jobNumber === n));
    };
    check('the saw\'s list is in start-by order', JSON.stringify(await order()) === JSON.stringify([first.jobNumber, second.jobNumber, third.jobNumber]), JSON.stringify(await order()));

    // Mark the last job hot.
    await rowOf(third).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByTestId('override-reason').fill('Customer line down');
    await dialog.getByTestId('override-priority-5').click();
    await dialog.getByTestId('override-save-priority').click();
    check('marking a job hot says so', await page.getByText(new RegExp(`Job ${third.jobNumber} is now priority 5`)).waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
    await page.waitForTimeout(1500);
    check('the hot job moves to the top of the list on screen', (await order())[0] === third.jobNumber, JSON.stringify(await order()));

    // Pin the middle job.
    await rowOf(second).click();
    await dialog.getByTestId('override-reason').fill('Truck leaves at 2');
    await dialog.getByTestId('override-pin').click();
    check('pinning a job says so', await page.getByText(new RegExp(`Job ${second.jobNumber} is pinned`)).waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
    await page.waitForTimeout(1500);
    check('the pinned job goes ahead of the hot job', JSON.stringify((await order()).slice(0, 2)) === JSON.stringify([second.jobNumber, third.jobNumber]), JSON.stringify(await order()));
    check('the pinned job shows the pin', await rowOf(second).getByLabel('Pinned').count() > 0);

    // The autopilot switches: the production manager may change them.
    await page.getByTestId('ms-autopilot').click();
    check('the Autopilot switches open and the production manager may save them', await page.getByTestId('autopilot-save').waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

    await page.getByRole('tab', { name: 'Activity' }).click();
    check('the activity list shows the pin and the priority with their reasons', await page.getByText(/Truck leaves at 2/).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false) && await page.getByText(/priority 3 to 5\. Customer line down/).first().isVisible());
    check('the Master Schedule screen raised no errors', page.errors.length === 0, page.errors.join(' | '));

    // The operator's list on the Shop Floor shows the same order, the pin and when to start.
    const floor = await contextFor(operator);
    const q = await open(floor, `/shopfloor/${saw.id}?locationId=${loc.id}`);
    check('the floor sees the pin', await q.getByTestId('queue-row-pinned').first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false));
    check('the floor sees when each job must start', await q.getByTestId('queue-row-start-by').first().isVisible().catch(() => false));
    const firstRow = await q.locator('tbody tr').first().innerText().catch(() => '');
    check('the pinned job is first on the floor too', firstRow.includes(second.jobNumber), firstRow);
    check('the Shop Floor list raised no errors', q.errors.length === 0, q.errors.join(' | '));
  } catch (e) {
    check('the browser check ran to the end', false, e.stack || e.message);
  } finally {
    if (browser) await browser.close();
    await prisma.job.deleteMany({ where: { id: { in: made.jobs } } }).catch(() => {});
    await prisma.workCenter.deleteMany({ where: { id: { in: made.wcs } } }).catch(() => {});
    await prisma.workCenterType.deleteMany({ where: { id: KIND } }).catch(() => {});
    await prisma.userLocation.deleteMany({ where: { userId: { in: made.users } } }).catch(() => {});
    await prisma.user.updateMany({ where: { id: { in: made.users } }, data: { isActive: false } }).catch(() => {});
    await prisma.$disconnect();
  }
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`${checks.length - failed} of ${checks.length} checks, ${failed} failed`);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ suite: 'ui-master-schedule', at: new Date().toISOString(), checks }, null, 2));
  process.exit(failed ? 1 : 0);
})();
