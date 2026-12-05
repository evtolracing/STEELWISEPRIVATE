#!/usr/bin/env node
// Owner, 2026-12-05: "every job card should show the facility right below the job number at all times". Drives the
// boards with job cards in a real browser against the QA server and checks, for each:
//   - every card has the facility line, and it sits directly under the job number;
//   - the facility shown is the one the server places the job at (lib/productionView.js jobFacility);
// on the Order Board, the Production Workflow board and the Packaging queue; and (owner, 2026-12-05: "it needs to be
// on the shop floor job cards and any other cards tags etc") on a machine's Shop Floor queue and its job in hand, the
// job's own page, the QC queue, Staging, and the printed DTL tag.
//   node qa/sim/ui-job-facility.cjs --app http://localhost:5199 --api http://localhost:3001
// Local QA database only: the fixtures are written through the QA guard in lib.mjs.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const APP = arg('app', 'http://localhost:5199');
const API = arg('api', 'http://localhost:3001');
const OUT = arg('out', 'qa/results/ui-job-facility.json');

(async () => {
  const { prismaClient, assertSafeDatabase } = await import('./lib.mjs');
  assertSafeDatabase();
  const prisma = prismaClient();
  const tag = `QAFAC${Date.now().toString(36).toUpperCase()}`;
  const boss = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'qa-admin@qa.test', password: 'qa-password-1' }) }).then((r) => r.json());
  if (!boss.token) throw new Error('login failed');
  const api = async (method, url, body) => {
    const r = await fetch(API + url, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${boss.token}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 300) }); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  — ${String(detail).slice(0, 200)}`}`); };

  // Two jobs at two different facilities: one placed by its plan, one by its machine. A third waits in packaging.
  const [l1, l2] = await Promise.all(['QA-L01', 'QA-L02'].map((code) => prisma.location.findFirst({ where: { code } })));
  const wc2 = await prisma.workCenter.findFirst({ where: { locationId: l2.id, isActive: true } });
  const made = [];
  const job = async (name, data = {}) => {
    const r = await api('POST', '/api/jobs', { instructions: `${tag} customer - ${name}`, priority: 'NORMAL', status: 'ORDERED', operationType: 'SAW' });
    if (r.status >= 300) throw new Error(`job ${name}: ${r.status} ${JSON.stringify(r.body)}`);
    made.push(r.body.id);
    return Object.keys(data).length ? prisma.job.update({ where: { id: r.body.id }, data }) : r.body;
  };
  const planned = await job('planned at L01');
  const type = (await prisma.workCenter.findFirst({ where: { locationId: l1.id, isActive: true, type: { not: null } } })).type;
  const p = await api('POST', `/api/jobs/${planned.id}/plan`, { operations: [{ workCenterType: type, name: 'Cut' }], locationId: l1.id, thickness: 0.25 });
  if (p.status !== 200) throw new Error(`plan: ${p.status} ${JSON.stringify(p.body)}`);
  const onMachine = await job('on a machine at L02', { workCenterId: wc2.id });
  const packing = await job('in packaging at L02', { workCenterId: wc2.id, status: 'PACKAGING' });
  const waitingQc = await job('waiting QC at L02', { workCenterId: wc2.id, status: 'WAITING_QC' });
  const toShip = await job('ready to ship at L02', { workCenterId: wc2.id, status: 'READY_TO_SHIP' });
  // The planned job's step on a machine at L01, so it is in that machine's Shop Floor queue.
  const step = (await prisma.dispatchOperation.findMany({ where: { dispatchJob: { jobId: planned.id } } }))[0];
  const wc1 = await prisma.workCenter.findFirst({ where: { locationId: l1.id, isActive: true, type } });
  await prisma.dispatchOperation.update({ where: { id: step.id }, data: { status: 'SCHEDULED', assignedWorkCenterId: wc1.id } });
  const listed = (await api('GET', '/api/jobs?limit=5000')).body || [];
  const facilityOf = (j) => listed.find((x) => x.id === j.id)?.locationName;
  check('the job list sends each job\'s facility', facilityOf(planned) === l1.name && facilityOf(onMachine) === l2.name && facilityOf(packing) === l2.name, `${facilityOf(planned)} / ${facilityOf(onMachine)} / ${facilityOf(packing)}`);

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1800, height: 1000 } });
  await context.addInitScript(([t, u]) => { localStorage.setItem('token', t); if (u) localStorage.setItem('user', JSON.stringify(u)); }, [boss.token, boss.user]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // Is the facility line directly under the job number on this card? The job number's box ends, then the facility begins.
  const underNumber = async (card, number) => {
    const n = await card.getByText(number, { exact: true }).first().boundingBox();
    const f = await card.getByTestId('card-facility').first().boundingBox();
    return Boolean(n && f && f.y >= n.y + n.height - 3 && f.y <= n.y + n.height + 12);
  };
  const board = async (name, url, cardSel, jobs) => {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.locator(cardSel, { hasText: jobs[0].jobNumber }).first().waitFor({ timeout: 25000 });
    await page.waitForTimeout(800);
    const cards = page.locator(cardSel);
    const total = await cards.count();
    const withLine = await page.locator(cardSel).filter({ has: page.getByTestId('card-facility') }).count();
    check(`${name}: every card has the facility line (${withLine} of ${total})`, total > 0 && withLine === total, `${withLine} of ${total}`);
    for (const j of jobs) {
      const card = page.locator(cardSel, { hasText: j.jobNumber }).first();
      const shown = (await card.getByTestId('card-facility').first().innerText().catch(() => '')).trim();
      check(`${name}: ${j.jobNumber} shows ${facilityOf(j)}`, shown === facilityOf(j), `shown "${shown}"`);
      check(`${name}: ${j.jobNumber}'s facility is right below its job number`, await underNumber(card, j.jobNumber));
    }
  };

  try {
    await board('Order Board', `${APP}/order-board?search=${tag}`, '[data-testid="job-card"]', [planned, onMachine]);
    await board('Production Workflow', `${APP}/planning/workflow`, '[data-testid="workflow-job"]', [planned, onMachine]);
    await board('Packaging queue', `${APP}/material-tracking/packaging`, '[data-testid="job-card"]', [packing]);
    await board('Staging', `${APP}/material-tracking/staging`, 'tbody tr', [toShip]);
    await board('QC queue', `${APP}/qc`, 'tbody tr', [waitingQc]);

    // The Shop Floor: the machine's queue lists the job with its facility under the number, and so does the job in hand.
    await page.goto(`${APP}/shopfloor/${wc1.id}?locationId=${l1.id}`, { waitUntil: 'domcontentloaded' });
    const row = page.locator('tr', { hasText: planned.jobNumber }).first();
    await row.waitFor({ timeout: 25000 });
    check('Shop Floor queue: the job shows its facility', (await row.getByTestId('card-facility').innerText().catch(() => '')).trim() === l1.name);
    check('Shop Floor queue: the facility is right below the job number', await underNumber(row, planned.jobNumber));
    const rows = await page.locator('tbody tr').filter({ hasText: /\S/ }).count();
    const rowsWith = await page.locator('tbody tr').filter({ has: page.getByTestId('card-facility') }).count();
    check(`Shop Floor queue: every job in the queue has the facility line (${rowsWith} of ${rows})`, rows > 0 && rowsWith === rows, `${rowsWith} of ${rows}`);
    await row.click();
    const head = page.getByTestId('queue-detail');
    check('Shop Floor job in hand: the facility is under the job number', (await head.getByTestId('card-facility').first().innerText().catch(() => '')).trim() === l1.name
      && await underNumber(head, planned.jobNumber));

    // The job's own page.
    await page.goto(`${APP}/jobs/${onMachine.id}`, { waitUntil: 'domcontentloaded' });
    const pageHead = page.locator('main');
    await pageHead.getByTestId('card-facility').first().waitFor({ timeout: 20000 }).catch(() => {});
    check('Job page: the facility is shown under the job number', (await pageHead.getByTestId('card-facility').first().innerText().catch(() => '')).trim() === l2.name);

    // The printed DTL tag: the facility right below the job number.
    const queued = await api('POST', '/api/print-queue/trigger', { jobId: planned.id, type: 'DTL_TAG', force: true });
    const html = queued.body?.printJobId ? await fetch(`${API}/api/print-queue/${queued.body.printJobId}/render`, { headers: { authorization: `Bearer ${boss.token}` } }).then((r) => r.text()) : '';
    check('DTL tag: the facility is printed right below the job number', new RegExp(`${planned.jobNumber}</div><div class="job-facility" data-facility>${l1.name.replace(/[()]/g, '\\$&')}</div>`).test(html), `${queued.status} ${html.slice(html.indexOf('job-head'), html.indexOf('job-head') + 200)}`);
    if (queued.body?.printJobId) await prisma.printQueueJob.delete({ where: { id: queued.body.printJobId } }).catch(() => {});

    check('no page error', !errors.length, errors.join(' | '));
  } finally {
    await browser.close();
    await prisma.job.deleteMany({ where: { id: { in: made } } }).catch((e) => console.log('cleanup', e.message.slice(-120)));
    await prisma.$disconnect();
  }
  const failed = checks.filter((c) => !c.ok).length;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ suite: 'ui-job-facility', at: new Date().toISOString(), passed: checks.length - failed, failed, checks }, null, 2));
  console.log(`${failed ? '✗' : '✓'} Job facility on every card: ${checks.length - failed} of ${checks.length} checks pass`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
