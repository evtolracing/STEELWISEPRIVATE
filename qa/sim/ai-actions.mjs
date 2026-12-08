#!/usr/bin/env node
// Every AI-driven or automatic action, run end to end on the QA server and checked in the QA database
// (owner, 2026-12-07: "do a full run audit and make sure AI processes are correct").
//
// For each action: it does what its label says, changes the right records and nothing else, follows the
// real workflow (shop-floor steps, not just a column on the job), refuses roles that may not do it, and
// writes its audit row. The assistant's proposals and Confirm are covered by assistant-lookups.mjs and
// the expedite path by the expedite tests; this file covers the rest.
//
//   node qa/sim/ai-actions.mjs [--base http://localhost:3011] [--out qa/results/ai-actions.json]
import { writeFileSync } from 'node:fs';
import { QA_USERS, QA_PASSWORD, prismaClient, assertSafeDatabase } from './lib.mjs';

assertSafeDatabase(); const prisma = prismaClient();
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const BASE = arg('base', 'http://localhost:3011');
const OUT = arg('out', null);
const TASKS_SECRET = process.env.QA_TASKS_SECRET || 'qa-tasks-secret-not-real';
let pass = 0; const failed = []; const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), ...(ok ? {} : { detail: String(detail).slice(0, 400) }) }); if (ok) pass += 1; else failed.push(`${name}${detail === '' ? '' : `: ${String(detail).slice(0, 400)}`}`); };

const send = async (method, url, token, body, extra = {}) => {
  const r = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, body: json };
};
const login = async (email) => { const r = await send('POST', '/api/auth/login', null, { email, password: QA_PASSWORD }); if (!r.body?.token) throw new Error(`login ${email} failed: ${r.status}`); return r.body.token; };

const T = Date.now().toString(36).toUpperCase();
// Job numbers in the stock-job series (JS-), so the recommendations name them as they name real jobs.
const N = String(Date.now()).slice(-8);
const KIND = `QAAI-SAW-${T}`;
const a = await prisma.location.findFirst({ where: { code: 'QA-L01' } });
const b = await prisma.location.findFirst({ where: { code: 'QA-L02' } });
if (!a || !b) throw new Error('The QA branches QA-L01 and QA-L02 are not on file');
const made = { jobs: [], wcs: [], users: [], overrides: [] };
const admin = await login(QA_USERS.admin);
const adminRow = await prisma.user.findFirst({ where: { email: QA_USERS.admin }, select: { id: true } });

// Logins for the roles the checks need. The scheduler works at QA-L01 only.
async function person(role, locationId) {
  const email = `qa-ai-${role.toLowerCase().replace(/_/g, "-")}${locationId ? `-${locationId.slice(0, 4)}` : ""}-${T.toLowerCase()}@qa.test`;
  const r = await send('POST', '/api/users', admin, { email, password: QA_PASSWORD, firstName: 'AI audit', lastName: role, role, ...(locationId ? { homeLocationId: locationId } : {}) });
  if (![200, 201].includes(r.status)) throw new Error(`could not create ${role}: ${r.status} ${JSON.stringify(r.body)}`);
  const u = await prisma.user.findUnique({ where: { email } });
  made.users.push(u.id);
  if (locationId) {
    await prisma.user.update({ where: { id: u.id }, data: { homeLocationId: locationId } });
    await prisma.userLocation.create({ data: { userId: u.id, locationId, isPrimary: true } }).catch(() => {});
  }
  return { id: u.id, token: await login(email) };
}

const stepsOf = (jobId) => prisma.dispatchOperation.findMany({ where: { dispatchJob: { jobId } }, orderBy: { sequence: 'asc' } });
const latestAudit = (eventType, since) => prisma.auditLog.findFirst({ where: { eventType, timestamp: { gte: since } }, orderBy: { timestamp: 'desc' } });

try {
  const scheduler = await person('SCHEDULER', a.id);
  const schedulerB = await person('SCHEDULER', b.id);
  const auditor = await person('AUDITOR');
  const csr = { token: await login(QA_USERS.csr) };

  // ── A small shop at QA-L01: a busy saw, an idle saw, an offline saw, and a saw at QA-L02 ──────────────
  await prisma.workCenterType.create({ data: { id: KIND, label: `QA ${KIND}`, divisions: [], isActive: true } });
  const wc = async (code, loc, isActive = true) => { const w = await prisma.workCenter.create({ data: { code: `QAAI${T}${code}`, name: `QA AI ${code}`, type: KIND, locationId: loc.id, isActive } }); made.wcs.push(w.id); return w; };
  const busy = await wc('BUSY', a); const idle = await wc('IDLE', a); const off = await wc('OFF', a, false); const far = await wc('FAR', b); const running = await wc('RUN', a);
  const mkJob = async ({ status = 'SCHEDULED', workCenterId = null, steps = [], loc = a, priority = 3, scheduledEnd = null } = {}) => {
    const job = await prisma.job.create({ data: { jobNumber: `JS-9${N}${String(made.jobs.length).padStart(2, '0')}`, status, operationType: KIND, priority, createdById: adminRow.id, workCenterId, scheduledEnd } });
    made.jobs.push(job.id);
    if (steps.length) {
      await prisma.dispatchJob.create({ data: { jobId: job.id, jobNumber: job.jobNumber, locationId: loc.id, operations: { create: steps.map((s, i) => ({ sequence: i + 1, name: s.name || `Cut ${i + 1}`, requiredWorkCenterType: KIND, status: s.status, assignedWorkCenterId: s.at || null })) } } });
    }
    return job;
  };
  // Ten planned jobs queued at the busy saw (it reads as a bottleneck), one of them already cutting there.
  const queued = [];
  for (let i = 0; i < 9; i += 1) queued.push(await mkJob({ workCenterId: busy.id, steps: [{ status: 'SCHEDULED', at: busy.id }], priority: i === 0 ? 5 : 3, scheduledEnd: i === 1 ? new Date(Date.now() + 60_000) : null }));
  const cutting = await mkJob({ status: 'IN_PROCESS', workCenterId: busy.id, steps: [{ status: 'IN_PROCESS', at: busy.id }] });
  // The idle saw has one waiting job and no steps, so it reads as under-used.
  await mkJob({ status: 'ORDERED', workCenterId: idle.id });
  // A saw with only a step being cut (the job names no machine of its own): it is busy now.
  await mkJob({ status: 'IN_PROCESS', steps: [{ status: 'IN_PROCESS', at: running.id }] });
  // A job at QA-L02 that no QA-L01 action may touch.
  const farJob = await mkJob({ loc: b, workCenterId: far.id, steps: [{ status: 'SCHEDULED', at: far.id }] });

  // ── 1. Ops Cockpit: recommendations ────────────────────────────────────────────────────────────────
  const cockpit = await send('GET', '/api/ops-cockpit', scheduler.token);
  const recs = cockpit.body?.recommendations || [];
  const rebalance = recs.find((r) => r.title === `Rebalance ${busy.code} bottleneck`);
  check('Ops Cockpit answers the scheduler', cockpit.status === 200, cockpit.status);
  check('Ops Cockpit recommends moving work off the busy saw to the idle saw', rebalance && rebalance.action.startsWith(`Move jobs to ${idle.code}`), JSON.stringify(recs.map((r) => r.title)));
  // D-062: a job with no order used to show its customer as "Unknown" on the risk list and in the recommendations.
  check('Ops Cockpit never names a customer "Unknown"', !/Unknown/.test(JSON.stringify([cockpit.body?.promiseRisk, recs.map((r) => r.title), cockpit.body?.exceptions])), JSON.stringify(cockpit.body?.promiseRisk || {}).match(/.{0,40}Unknown.{0,20}/)?.[0]);
  const runRow = (cockpit.body?.workCenterUtilization || []).find((w) => w.id === running.code);
  check('a saw with a step being cut shows one step running', runRow && runRow.stepsRunning === 1, JSON.stringify(runRow));
  const busyRow = (cockpit.body?.workCenterUtilization || []).find((w) => w.id === busy.code);
  check('the busy saw shows its real counts: 9 steps waiting, 1 running', busyRow && busyRow.stepsQueued === 9 && busyRow.stepsRunning === 1 && busyRow.status === 'bottleneck', JSON.stringify(busyRow));
  check('machine load carries no made-up percentage, queue hours or confidence (owner, 2026-12-07: show honest counts)', !JSON.stringify(cockpit.body?.workCenterUtilization || []).match(/"(utilization|queue)":/) && !recs.some((r) => 'confidence' in r), JSON.stringify(busyRow));
  const fc = cockpit.body?.forecast || {};
  check('today\'s jobs are counts with no made-up probability or scenarios (owner, 2026-12-07)', !('probability' in fc) && !('scenarios' in fc) && Number.isInteger(fc.dueToday) && ['notStarted', 'inProcess', 'inQualityOrPacking', 'readyToShip', 'onHold'].reduce((n, k) => n + fc[k], 0) <= fc.dueToday && fc.overdue <= fc.dueToday && fc.notStarted >= 1, JSON.stringify(fc).slice(0, 300));
  check('the rebalance says why in counts', rebalance && /9 steps waiting/.test(rebalance.why), rebalance?.why);
  check('the scheduler at QA-L01 is not shown QA-L02 machines', !(cockpit.body?.workCenterUtilization || []).some((w) => w.id === far.code), 'QA-L02 saw listed');

  const rec = rebalance || { id: 1, title: `Rebalance ${busy.code} bottleneck`, action: `Move jobs to ${idle.code} (same type, lower utilization)` };
  const snapshot = async () => JSON.stringify(await prisma.dispatchOperation.findMany({ where: { dispatchJob: { jobId: { in: made.jobs } } }, orderBy: { id: 'asc' }, select: { id: true, status: true, assignedWorkCenterId: true } }));
  const before = await snapshot();
  for (const [who, p] of [['a sales clerk', csr], ['an auditor', auditor]]) {
    const r = await send('POST', '/api/ops-cockpit/recommendations/accept', p.token, { recommendation: rec });
    check(`${who} cannot accept a rebalance`, r.status === 403, `${r.status} ${JSON.stringify(r.body)}`);
  }
  check('a refused accept moved nothing', before === await snapshot());

  const t1 = new Date();
  const acc = await send('POST', '/api/ops-cockpit/recommendations/accept', scheduler.token, { recommendation: rec });
  const moved = (acc.body?.results || []).filter((x) => x.action === 'reassigned');
  check('accepting the rebalance answers with the jobs moved', acc.status === 200 && moved.length > 0, `${acc.status} ${JSON.stringify(acc.body)}`);
  const movedJobs = await prisma.job.findMany({ where: { jobNumber: { in: moved.map((m) => m.jobNumber) } }, select: { id: true, workCenterId: true } });
  const movedSteps = (await Promise.all(movedJobs.map((j) => stepsOf(j.id)))).flat();
  check('the moved jobs\' queued steps are now in the idle saw\'s Shop Floor queue', movedSteps.length > 0 && movedSteps.every((s) => s.assignedWorkCenterId === idle.id && s.status === 'SCHEDULED'), JSON.stringify(movedSteps.map((s) => [s.status, s.assignedWorkCenterId === idle.id ? 'IDLE' : s.assignedWorkCenterId === busy.id ? 'BUSY' : s.assignedWorkCenterId])));
  check('the moved jobs show the idle saw as their machine', movedJobs.length > 0 && movedJobs.every((j) => j.workCenterId === idle.id));
  check('the hottest queued job is among those moved', moved.some((m) => m.jobNumber === queued[0].jobNumber), JSON.stringify(moved));
  check('the step already being cut stays on the busy saw', (await stepsOf(cutting.id))[0].assignedWorkCenterId === busy.id && (await stepsOf(cutting.id))[0].status === 'IN_PROCESS');
  check('no job changed status', (await prisma.job.findMany({ where: { id: { in: made.jobs } }, select: { status: true } })).filter((j) => j.status === 'SCHEDULED').length === 10);
  check('the QA-L02 job was not touched', (await stepsOf(farJob.id))[0].assignedWorkCenterId === far.id);
  const accAudit = await latestAudit('AI_RECOMMENDATION_ACCEPTED', t1);
  check('the accept is in the audit log with who did it and what moved', accAudit && accAudit.userId === scheduler.id && (accAudit.details?.results || []).length === moved.length, JSON.stringify(accAudit && { userId: accAudit.userId, n: accAudit.details?.results?.length }));

  for (const [what, target, why] of [['offline', off, /offline/], ['another location\'s', far, /another location|not on file|not found/]]) {
    const pre = await snapshot();
    const r = await send('POST', '/api/ops-cockpit/recommendations/accept', scheduler.token, { recommendation: { id: 9, title: `Rebalance ${busy.code} bottleneck`, action: `Move jobs to ${target.code} (same type, lower utilization)` } });
    const said = JSON.stringify(r.body?.results || r.body);
    check(`a rebalance to an ${what} saw moves nothing and says why`, r.status !== 500 && pre === await snapshot() && !(r.body?.results || []).some((x) => x.action === 'reassigned') && why.test(said), `${r.status} ${said}`);
  }

  // Accept with modifications: the target the person typed is the one used.
  const mod = await send('POST', '/api/ops-cockpit/recommendations/accept', scheduler.token, { recommendation: rec, modifications: { action: `Move jobs to ${running.code} (same type, lower utilization)` } });
  const modMoved = (mod.body?.results || []).filter((x) => x.action === 'reassigned');
  const modSteps = (await Promise.all((await prisma.job.findMany({ where: { jobNumber: { in: modMoved.map((m) => m.jobNumber) } }, select: { id: true } })).map((j) => stepsOf(j.id)))).flat();
  check('accept with modifications moves the work to the saw the person typed', mod.status === 200 && modMoved.length > 0 && modMoved.every((m) => m.to === running.code) && modSteps.every((st) => st.assignedWorkCenterId === running.id), `${mod.status} ${JSON.stringify(mod.body?.results)}`);

  // Expedite: priority up, status unchanged. (The shop-floor queue order is the expedite fix's own test.)
  const hot = await mkJob({ status: 'SCHEDULED', steps: [{ status: 'SCHEDULED', at: busy.id }], priority: 3 });
  const exp = await send('POST', '/api/ops-cockpit/recommendations/accept', scheduler.token, { recommendation: { id: 7, title: `Expedite ${(await prisma.job.findUnique({ where: { id: hot.id } })).jobNumber} (QA)`, action: 'Prioritize in queue, assign dedicated operator' } });
  const hotAfter = await prisma.job.findUnique({ where: { id: hot.id } });
  check('expediting raises the job\'s priority', exp.status === 200 && hotAfter.priority === 4, `${exp.status} ${hotAfter.priority}`);
  check('expediting does not move the job along the workflow', hotAfter.status === 'SCHEDULED', hotAfter.status);
  check('expediting does not skip the job\'s shop-floor step', (await stepsOf(hot.id))[0].status === 'SCHEDULED');

  // Review allocated material: lists, changes nothing.
  const coilsBefore = await prisma.coil.count({ where: { status: 'ALLOCATED' } });
  const rev = await send('POST', '/api/ops-cockpit/recommendations/accept', scheduler.token, { recommendation: { id: 8, title: 'Review allocated material', action: 'verify' } });
  check('"Review allocated material" lists coils and changes none', rev.status === 200 && rev.body?.results?.[0]?.action === 'review_flagged' && coilsBefore === await prisma.coil.count({ where: { status: 'ALLOCATED' } }), `${rev.status} ${JSON.stringify(rev.body).slice(0, 200)}`);

  // Dismiss and explain.
  const t2 = new Date();
  const dis = await send('POST', '/api/ops-cockpit/recommendations/dismiss', scheduler.token, { recommendation: rec, reason: 'QA audit' });
  const disAudit = await latestAudit('AI_RECOMMENDATION_DISMISSED', t2);
  check('dismissing is recorded with who and why', dis.status === 200 && disAudit?.details?.dismissReason === 'QA audit' && disAudit.userId === scheduler.id, JSON.stringify(disAudit && { userId: disAudit.userId }));
  const pre3 = await snapshot();
  const ex = await send('POST', '/api/ops-cockpit/recommendations/explain', auditor.token, { recommendation: rec });
  check('an auditor may ask for an explanation, which changes nothing', ex.status === 200 && typeof ex.body?.explanation === 'string' && ex.body.explanation.length > 20 && pre3 === await snapshot(), `${ex.status} ${JSON.stringify(ex.body).slice(0, 200)}`);
  const hist = await send('GET', '/api/ops-cockpit/recommendations/history', scheduler.token);
  check('the history lists the accept and the dismiss', hist.status === 200 && JSON.stringify(hist.body).includes('ACCEPT') && JSON.stringify(hist.body).includes('DISMISS'), hist.status);

  // ── 2. AI schedule optimizer ───────────────────────────────────────────────────────────────────────
  const waiting = await mkJob({ status: 'SCHEDULED', workCenterId: busy.id, steps: [{ status: 'SCHEDULED', at: busy.id }, { status: 'PENDING', name: 'Second cut' }] });
  const inProc = await mkJob({ status: 'IN_PROCESS', workCenterId: busy.id, steps: [{ status: 'IN_PROCESS', at: busy.id }] });
  const pre4 = await snapshot();
  const jobsBefore = JSON.stringify(await prisma.job.findMany({ where: { id: { in: made.jobs } }, orderBy: { id: 'asc' }, select: { id: true, workCenterId: true, scheduledStart: true, status: true } }));
  const prev = await send('POST', '/api/v1/ai/work-order-optimize/preview', scheduler.token, { locationId: a.id, jobIds: [waiting.id] });
  check('the optimizer preview answers and saves nothing', prev.status === 200 && pre4 === await snapshot() && jobsBefore === JSON.stringify(await prisma.job.findMany({ where: { id: { in: made.jobs } }, orderBy: { id: 'asc' }, select: { id: true, workCenterId: true, scheduledStart: true, status: true } })), prev.status);
  const start = new Date(Date.now() + 3600_000).toISOString(); const end = new Date(Date.now() + 7200_000).toISOString();
  const proposal = [{ id: waiting.id, workCenterId: idle.id, scheduledStart: start, scheduledEnd: end }];
  for (const [who, p] of [['an auditor', auditor], ['a sales clerk', csr]]) {
    const r = await send('POST', '/api/v1/ai/work-order-optimize/apply', p.token, { optimizedJobs: proposal });
    check(`${who} cannot apply an optimized schedule`, r.status === 403, `${r.status} ${JSON.stringify(r.body)}`);
  }
  check('a refused apply changed nothing', (await prisma.job.findUnique({ where: { id: waiting.id } })).workCenterId === busy.id);
  const app = await send('POST', '/api/v1/ai/work-order-optimize/apply', scheduler.token, { optimizedJobs: [...proposal, { id: inProc.id, workCenterId: idle.id, scheduledStart: start }, { id: farJob.id, workCenterId: far.id, scheduledStart: start }] });
  const w2 = await prisma.job.findUnique({ where: { id: waiting.id } }); const ws = await stepsOf(waiting.id);
  check('applying the schedule moves the waiting job to the chosen saw with its times', app.status === 200 && app.body?.appliedCount === 1 && w2.workCenterId === idle.id && w2.scheduledStart?.toISOString() === start, `${app.status} ${JSON.stringify(app.body)}`);
  check('the job\'s not-started steps follow it to the chosen saw on the Shop Floor', ws.every((s) => s.assignedWorkCenterId === idle.id && s.status === 'SCHEDULED'), JSON.stringify(ws.map((s) => [s.status, s.assignedWorkCenterId === idle.id ? 'IDLE' : s.assignedWorkCenterId === busy.id ? 'BUSY' : s.assignedWorkCenterId])));
  check('a job being cut is skipped, not moved', (await prisma.job.findUnique({ where: { id: inProc.id } })).workCenterId === busy.id && (await stepsOf(inProc.id))[0].assignedWorkCenterId === busy.id && app.body?.skipped?.some((s) => s.id === inProc.id), JSON.stringify(app.body?.skipped));
  // A saw that is out of service (its machine record says so) is offline for the AI schedule, as in the preview.
  const lockedSaw = await wc('LOCK', a);
  const aType = await prisma.assetType.findFirst() || await prisma.assetType.create({ data: { code: `QAAI-${T}`, name: 'QA saw' } });
  const asset = await prisma.asset.create({ data: { assetNumber: `QAAI-${T}`, name: 'QA AI locked saw', assetTypeId: aType.id, siteId: a.id, workCenterId: lockedSaw.id, status: 'OUT_OF_SERVICE' } });
  made.assets = [asset.id];
  const waiting2 = await mkJob({ status: 'SCHEDULED', workCenterId: busy.id, steps: [{ status: 'SCHEDULED', at: busy.id }] });
  const lockApply = await send('POST', '/api/v1/ai/work-order-optimize/apply', scheduler.token, { optimizedJobs: [{ id: waiting2.id, workCenterId: lockedSaw.id, scheduledStart: start }] });
  check('the AI schedule cannot put work on a saw that is out of service', lockApply.status === 200 && lockApply.body?.appliedCount === 0 && (await prisma.job.findUnique({ where: { id: waiting2.id } })).workCenterId === busy.id && (await stepsOf(waiting2.id))[0].assignedWorkCenterId === busy.id, `${lockApply.status} ${JSON.stringify(lockApply.body)}`);
  check('a QA-L01 scheduler cannot schedule a QA-L02 job', (await prisma.job.findUnique({ where: { id: farJob.id } })).scheduledStart === null && app.body?.skipped?.some((s) => s.id === farJob.id), JSON.stringify(app.body?.skipped));

  // ── 3. Run Dispatch (auto-placing waiting steps) ───────────────────────────────────────────────────
  const started = await mkJob({ status: 'IN_PROCESS', steps: [{ status: 'PENDING' }] });
  for (const [who, p] of [['a sales clerk', csr], ['an auditor', auditor]]) {
    const r = await send('POST', '/api/v1/dispatch/run', p.token, { locationId: a.id });
    check(`${who} cannot run dispatch`, r.status === 403, r.status);
  }
  const other = await send('POST', '/api/v1/dispatch/run', schedulerB.token, { locationId: a.id });
  check('a QA-L02 scheduler cannot run dispatch for QA-L01', other.status === 403, other.status);
  check('the waiting step is still waiting after the refusals', (await stepsOf(started.id))[0].status === 'PENDING');
  const run = await send('POST', '/api/v1/dispatch/run', scheduler.token, { locationId: a.id });
  const sp = (await stepsOf(started.id))[0];
  check('Run Dispatch puts the started job\'s waiting step on an online saw of its branch', run.status === 200 && sp.status === 'SCHEDULED' && [busy.id, idle.id, running.id].includes(sp.assignedWorkCenterId), `${run.status} ${sp.status} ${sp.assignedWorkCenterId}`);
  check('Run Dispatch puts nothing on the offline saw', !(await prisma.dispatchOperation.count({ where: { assignedWorkCenterId: off.id } })));
  check('Run Dispatch changed no job status', (await prisma.job.findUnique({ where: { id: started.id } })).status === 'IN_PROCESS');

  // ── 4. The daily background run ────────────────────────────────────────────────────────────────────
  const noKey = await send('POST', '/api/internal/tasks/run', null, {});
  const badKey = await send('POST', '/api/internal/tasks/run', null, {}, { authorization: 'Bearer wrong' });
  check('the scheduled run refuses a caller without the secret', noKey.status === 401 && badKey.status === 401, `${noKey.status} ${badKey.status}`);
  const beforeRun = await snapshot();
  const keyRun = await send('POST', '/api/internal/tasks/run', null, {}, { authorization: `Bearer ${TASKS_SECRET}` });
  const last = await prisma.appSetting.findFirst({ where: { key: 'tasks.lastRun' } }).catch(() => null);
  check('the scheduled run does its work and records when it ran', keyRun.status === 200 && keyRun.body?.by === 'schedule' && Array.isArray(keyRun.body?.checksFailing) && (!last || JSON.stringify(last).includes(keyRun.body.at)), `${keyRun.status} ${JSON.stringify(keyRun.body).slice(0, 200)}`);
  const csrRun = await send('POST', '/api/admin/integrations/run', csr.token, {});
  const afterRun = await snapshot();
  check('a sales clerk cannot start the periodic run by hand', csrRun.status === 403, csrRun.status);
  check('the run changed no shop-floor step', beforeRun === afterRun);

  // ── 5. Automatic tags: a job moved through the job route (the assistant's Confirm, the job screens) queues its tag ──
  const tagged = await mkJob({ status: 'SCHEDULED', steps: [{ status: 'SCHEDULED', at: idle.id }] });
  const mv = await send('POST', `/api/jobs/${tagged.id}/status`, scheduler.token, { status: 'IN_PROCESS' });
  let tag = null;
  for (let i = 0; i < 20 && !tag; i += 1) { tag = await prisma.printQueueJob.findFirst({ where: { jobId: tagged.id, type: 'DTL_TAG', status: 'PENDING' } }); if (!tag) await new Promise((r) => setTimeout(r, 250)); }
  check('starting a job through the job route queues its job tag, as the boards do', mv.status === 200 && Boolean(tag), `${mv.status} ${JSON.stringify(mv.body?.error || '')} tag=${Boolean(tag)}`);
  await send('POST', `/api/jobs/${tagged.id}/status`, scheduler.token, { status: 'SCHEDULED' });
  await send('POST', `/api/jobs/${tagged.id}/status`, scheduler.token, { status: 'IN_PROCESS' });
  await new Promise((r) => setTimeout(r, 500));
  check('moving it again does not queue a second copy of the same tag', (await prisma.printQueueJob.count({ where: { jobId: tagged.id, type: 'DTL_TAG', status: 'PENDING' } })) === 1);

  // ── 6. Other AI and suggestion routes ──────────────────────────────────────────────────────────────
  const usage = await send('DELETE', '/api/ai/usage', auditor.token);
  check('an auditor cannot reset the AI usage figures', usage.status === 403, usage.status);
  const usageAdmin = await send('DELETE', '/api/ai/usage', admin);
  check('an administrator can reset the AI usage figures', usageAdmin.status === 200, usageAdmin.status);
  const recipesBefore = await prisma.bomRecipe.count();
  const sug = await send('POST', '/api/v1/bom/ai-suggest', scheduler.token, { description: 'saw cut plate to length', form: 'PLATE' });
  check('the routing suggestion suggests a saw step and saves nothing', sug.status === 200 && JSON.stringify(sug.body).includes('SAW') && recipesBefore === await prisma.bomRecipe.count(), `${sug.status} ${JSON.stringify(sug.body).slice(0, 200)}`);
  const exq = await send('POST', '/api/executive/ai/query', admin, { query: 'how are we doing' });
  check('the executive question box says it is not built and gives no figures', exq.status === 501 && exq.body?.sample === true, exq.status);
  const ov = await send('POST', '/api/sales/pricing/override', csr.token, { originalPrice: 100, overridePrice: 90, reason: 'QA audit', requestedById: adminRow.id, customerTier: 'B' });
  if (ov.body?.override?.id) made.overrides.push(ov.body.override.id);
  const csrRow = await prisma.user.findFirst({ where: { email: QA_USERS.csr }, select: { id: true } });
  check('a price override request is recorded as the person who sent it, not whoever the form names', ov.status === 200 && ov.body?.override?.requestedById === csrRow.id, `${ov.status} ${ov.body?.override?.requestedById === adminRow.id ? 'recorded as the administrator' : JSON.stringify(ov.body).slice(0, 200)}`);
  const opOv = await send('POST', '/api/sales/pricing/override', await login(QA_USERS.operator), { originalPrice: 100, overridePrice: 90, reason: 'QA audit' });
  check('a machine operator cannot request a price override', opOv.status === 403, opOv.status);
} finally {
  await prisma.pricingOverride.deleteMany({ where: { id: { in: made.overrides } } }).catch(() => {});
  await prisma.printQueueJob.deleteMany({ where: { jobId: { in: made.jobs } } }).catch(() => {});
  await prisma.job.deleteMany({ where: { id: { in: made.jobs } } }).catch((e) => console.log('cleanup jobs', e.message.slice(-160)));
  await prisma.asset.deleteMany({ where: { id: { in: made.assets || [] } } }).catch((e) => console.log('cleanup assets', e.message.slice(-160)));
  await prisma.workCenter.deleteMany({ where: { id: { in: made.wcs } } }).catch((e) => console.log('cleanup machines', e.message.slice(-160)));
  await prisma.workCenterType.deleteMany({ where: { id: KIND } }).catch(() => {});
  await prisma.userLocation.deleteMany({ where: { userId: { in: made.users } } }).catch(() => {});
  await prisma.user.updateMany({ where: { id: { in: made.users } }, data: { isActive: false } }).catch(() => {});
  await prisma.$disconnect();
}
for (const f of failed) console.log(`✗ ${f}`);
console.log(`AI actions: ${pass} passed, ${failed.length} failed`);
if (OUT) writeFileSync(OUT, JSON.stringify({ suite: 'ai-actions', at: new Date().toISOString(), passed: pass, failed: failed.length, checks }, null, 2));
process.exit(failed.length ? 1 : 0);
