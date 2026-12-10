#!/usr/bin/env node
// Expediting a job raises its priority and keeps it in production (owner, 2026-12-07: "WHEN I USE AI ACTIONS FROM THE
// OPS COCKPIT THE JOB THAT I EXPEDITED SKIPPED TO WAITING QC AND NEVER WENT TO THE SHOP FLOOR").
// Asked on the QA server, checked in the QA database.
//   node qa/sim/expedite.mjs [--base http://localhost:3011] [--out qa/results/expedite.json] [--keep]
// --keep leaves the jobs behind (used to try the repair SQL on a copy of the QA database).
import { writeFileSync } from 'node:fs';
import { QA_USERS, prismaClient, assertSafeDatabase } from './lib.mjs';

assertSafeDatabase(); const prisma = prismaClient();
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const BASE = arg('base', 'http://localhost:3011');
const OUT = arg('out', null);
const KEEP = process.argv.includes('--keep');
let pass = 0; const failed = []; const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), ...(ok ? {} : { detail: String(detail) }) }); if (ok) pass += 1; else failed.push(`${name}${detail === '' ? '' : `: ${detail}`}`); };
const token = (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: QA_USERS.admin, password: 'qa-password-1' }) }).then((r) => r.json())).token;
if (!token) throw new Error('QA sign-in failed for admin');
const call = async (method, url, body) => { const r = await fetch(BASE + url, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };

const N = String(Date.now() % 1e6).padStart(6, '0'); const SAW = `QAEX-SAW-${N}`;
const a = await prisma.location.findFirst({ where: { code: 'QA-L01' } });
if (!a) throw new Error('The QA branch QA-L01 is not on file');
const made = { jobs: [], wcs: [] };
const admin = await prisma.user.findFirst({ where: { email: QA_USERS.admin }, select: { id: true } });
const mkJob = async (priority = 3) => { const job = await prisma.job.create({ data: { jobNumber: `JOB-QAEX-${N}${made.jobs.length}`, status: 'ORDERED', priority, operationType: 'SAW', createdById: admin.id } }); made.jobs.push(job.id); return job; };
const jobOf = (id) => prisma.job.findUnique({ where: { id }, select: { status: true, priority: true, dispatchJob: { select: { priority: true } } } });
const cockpitExpedite = (job) => call('POST', '/api/ops-cockpit/recommendations/accept', { recommendation: { id: 1, title: `Expedite ${job.jobNumber} (QA customer)`, action: 'Prioritize in queue, assign dedicated operator' } });
// The autopilot's own expedite (check 8) is switched off until then, so the suggestion and its accept can be seen.
const modesBefore = (await call('GET', '/api/v1/dispatch/autopilot')).body?.modes;
const setExpedite = (mode) => call('PUT', '/api/v1/dispatch/autopilot', { expedite: mode });
try {
  const sw = await setExpedite('MANUAL');
  if (sw.status !== 200) throw new Error(`Could not switch the autopilot expedite off: ${sw.status} ${sw.body?.error || ''}`);
  await prisma.workCenterType.create({ data: { id: SAW, label: `QA ${SAW}`, divisions: [], isActive: true } });
  const saw = await prisma.workCenter.create({ data: { code: `QAEX-${N}`, name: 'QA expedite saw', type: SAW, locationId: a.id, isActive: true } }); made.wcs.push(saw.id);
  const plan = (job) => call('POST', `/api/jobs/${job.id}/plan`, { operations: [{ workCenterType: SAW, name: 'Cut' }], locationId: a.id, thickness: 0.25 });

  // 1. The owner's case: a job that has not started is not sent past production by hand (the assistant's "move job" and the boards use this route).
  const j1 = await mkJob();
  const r1 = await call('POST', `/api/jobs/${j1.id}/status`, { status: 'WAITING_QC', note: 'expedite' });
  check('a job that has not started cannot be sent to Waiting QC', r1.status === 409 && (await jobOf(j1.id)).status === 'ORDERED', `${r1.status} ${r1.body?.error || ''} now ${(await jobOf(j1.id)).status}`);
  const r1b = await call('PATCH', `/api/jobs/${j1.id}/status`, { status: 'PACKAGING' });
  check('nor to packaging', r1b.status === 409 && (await jobOf(j1.id)).status === 'ORDERED', `${r1b.status} ${r1b.body?.error || ''}`);
  const r1c = await call('PATCH', `/api/jobs/${j1.id}`, { status: 'READY_TO_SHIP' });
  check('nor to ready to ship through a job edit', r1c.status === 409 && (await jobOf(j1.id)).status === 'ORDERED', `${r1c.status} ${r1c.body?.error || ''}`);

  // 2. The Ops Cockpit expedite: a planned job keeps its stage, and its plan (what the Shop Floor queues by) gets the priority.
  const j2 = await mkJob(3);
  const p2 = await plan(j2);
  check('a job is planned', p2.status === 200 && (await jobOf(j2.id)).status === 'SCHEDULED', `${p2.status} ${p2.body?.error || ''}`);
  const e2 = await cockpitExpedite(j2);
  const after2 = await jobOf(j2.id);
  check('the Ops Cockpit expedite keeps the job planned', e2.status === 200 && after2.status === 'SCHEDULED', `${e2.status} now ${after2.status}`);
  check('the Ops Cockpit expedite raises the job and its Shop Floor plan', after2.priority === 4 && after2.dispatchJob?.priority === 'RUSH', JSON.stringify(after2));
  const e2b = await cockpitExpedite(j2);
  const again = await jobOf(j2.id);
  check('expediting again makes it hot on the job and on the Shop Floor', e2b.status === 200 && again.priority === 5 && again.dispatchJob?.priority === 'HOT' && again.status === 'SCHEDULED', JSON.stringify(again));

  // 3. Started work stays started, and its step stays on the floor.
  const j3 = await mkJob(3); await plan(j3);
  const s3 = await call('POST', `/api/jobs/${j3.id}/status`, { status: 'IN_PROCESS' });
  const e3 = await cockpitExpedite(j3);
  const after3 = await jobOf(j3.id);
  const steps3 = await prisma.dispatchOperation.findMany({ where: { dispatchJob: { jobId: j3.id } }, select: { status: true, assignedWorkCenterId: true } });
  check('a started job that is expedited stays in process with its step on a machine', s3.status === 200 && e3.status === 200 && after3.status === 'IN_PROCESS' && after3.dispatchJob?.priority === 'RUSH' && steps3.every((s) => s.status !== 'COMPLETE' && s.assignedWorkCenterId), `${s3.status} ${e3.status} ${JSON.stringify(after3)} ${JSON.stringify(steps3)}`);

  // 4. The expedite route the assistant's Confirm uses.
  const j4 = await mkJob(4); await plan(j4);
  const r4 = await call('POST', `/api/jobs/${j4.id}/expedite`);
  const after4 = await jobOf(j4.id);
  check('the expedite route raises the priority and keeps the stage', r4.status === 200 && after4.priority === 5 && after4.dispatchJob?.priority === 'HOT' && after4.status === 'SCHEDULED', `${r4.status} ${r4.body?.error || ''} ${JSON.stringify(after4)}`);
  const audit = await prisma.auditLog.findFirst({ where: { eventType: 'JOB_EXPEDITED', resourceId: j4.id } });
  check('the expedite is in the audit log', Boolean(audit));
  await prisma.job.update({ where: { id: j4.id }, data: { status: 'COMPLETED' } });
  const r4b = await call('POST', `/api/jobs/${j4.id}/expedite`);
  check('a completed job is not expedited', r4b.status === 409, `${r4b.status} ${r4b.body?.error || ''}`);

  // 6. The Ops Cockpit suggests expediting only work still in production (owner, 2026-12-08: the job expedited from
  // there, JS-00221, was already waiting for inspection, so it never showed on the Shop Floor).
  // The cockpit lists the most overdue first, so these two come first.
  const overdue = new Date('2001-01-01T00:00:00Z');
  const inQc = await mkJob(3); await prisma.job.update({ where: { id: inQc.id }, data: { status: 'WAITING_QC', scheduledEnd: overdue } });
  const notStarted = await mkJob(3); await prisma.job.update({ where: { id: notStarted.id }, data: { scheduledEnd: new Date('2001-01-02T00:00:00Z') } });
  const ck = await call('GET', '/api/ops-cockpit');
  const hot = ck.body?.promiseRisk?.hotJobs || [];
  const recs = (ck.body?.recommendations || []).filter((r) => /^Expedite /.test(r.title || ''));
  const statusOf = Object.fromEntries(hot.map((h) => [h.id, h.status]));
  check('the cockpit lists the overdue job in Waiting QC as at risk', ck.status === 200 && statusOf[inQc.jobNumber] === 'WAITING_QC', `${ck.status} ${JSON.stringify(hot.slice(0, 5))}`);
  const offered = recs.flatMap((r) => r.jobs || [r.title.split(' ')[1]]);
  check('but never suggests expediting a job that is not in production', offered.length > 0 && !offered.includes(inQc.jobNumber) && offered.includes(notStarted.jobNumber), JSON.stringify(recs.map((r) => r.title)));
  await prisma.job.update({ where: { id: inQc.id }, data: { scheduledEnd: null } }); await prisma.job.update({ where: { id: notStarted.id }, data: { scheduledEnd: null } });

  // 7. Every at-risk job still in production is expedited, not just the first two (owner, 2026-12-10: "WE NEED TO MAKE
  // SURE ALL AT RISK JOBS ARE EXPEDIDTED").
  const hoursAhead = (h) => new Date(Date.now() + h * 3600000);
  const late = [];
  for (let i = 0; i < 4; i += 1) { const j = await mkJob(i === 0 ? 1 : 3); await prisma.job.update({ where: { id: j.id }, data: { scheduledEnd: new Date(`2001-02-0${i + 1}T00:00:00Z`) } }); late.push(j); }
  await plan(late[1]); // planned: its Shop Floor plan must be raised too
  const soon = await mkJob(2); await prisma.job.update({ where: { id: soon.id }, data: { status: 'IN_PROCESS', scheduledEnd: hoursAhead(6) } });
  const qcLate = await mkJob(3); await prisma.job.update({ where: { id: qcLate.id }, data: { status: 'WAITING_QC', scheduledEnd: new Date('2001-02-01T00:00:00Z') } });
  const later = await mkJob(3); await prisma.job.update({ where: { id: later.id }, data: { scheduledEnd: hoursAhead(30) } });
  const ck7 = await call('GET', '/api/ops-cockpit');
  const all = (ck7.body?.recommendations || []).find((r) => /^Expedite all /.test(r.title || ''));
  const mine = [...late, soon].map((j) => j.jobNumber);
  check('the cockpit offers one expedite for every at-risk job in production', ck7.status === 200 && all && mine.every((n) => all.jobs?.includes(n)) && !all.jobs.includes(qcLate.jobNumber) && !all.jobs.includes(later.jobNumber), JSON.stringify(all || (ck7.body?.recommendations || []).map((r) => r.title)));
  const acc7 = await call('POST', '/api/ops-cockpit/recommendations/accept', { recommendation: { id: 1, title: all?.title || 'Expedite all at-risk jobs', action: all?.action || '' } });
  const after7 = Object.fromEntries(await Promise.all([...late, soon, qcLate, later].map(async (j) => [j.jobNumber, await jobOf(j.id)])));
  check('accepting it makes every overdue job HOT and the one due in 6 hours RUSH, stages unchanged',
    acc7.status === 200 && late.every((j) => after7[j.jobNumber].priority === 5 && after7[j.jobNumber].status === (j === late[1] ? 'SCHEDULED' : 'ORDERED')) && after7[late[1].jobNumber].dispatchJob?.priority === 'HOT' && after7[soon.jobNumber].priority === 4 && after7[soon.jobNumber].status === 'IN_PROCESS',
    `${acc7.status} ${acc7.body?.message?.slice(0, 200)} ${JSON.stringify(after7)}`);
  check('a job in Waiting QC and a job due in 30 hours are left alone', after7[qcLate.jobNumber].priority === 3 && after7[later.jobNumber].priority === 3, JSON.stringify([after7[qcLate.jobNumber], after7[later.jobNumber]]));
  await call('POST', '/api/ops-cockpit/recommendations/accept', { recommendation: { id: 1, title: all?.title || 'Expedite all at-risk jobs', action: '' } });
  check('accepting it again raises nothing further', (await jobOf(soon.id)).priority === 4, JSON.stringify(await jobOf(soon.id)));
  for (const j of [...late, soon, later]) await prisma.job.update({ where: { id: j.id }, data: { scheduledEnd: null } });

  // 8. With the autopilot's expedite switch on Auto, at-risk jobs are raised without anyone accepting anything
  // (owner, 2026-12-10: "yes do that run them").
  const autoLate = await mkJob(3); await plan(autoLate); await prisma.job.update({ where: { id: autoLate.id }, data: { scheduledEnd: new Date('2001-03-01T00:00:00Z') } });
  const autoSoon = await mkJob(1); await prisma.job.update({ where: { id: autoSoon.id }, data: { scheduledEnd: hoursAhead(7) } });
  const autoQc = await mkJob(3); await prisma.job.update({ where: { id: autoQc.id }, data: { status: 'WAITING_QC', scheduledEnd: new Date('2001-03-01T00:00:00Z') } });
  await call('GET', '/api/ops-cockpit');
  check('with the switch on Manual, reading the cockpit raises nothing', (await jobOf(autoLate.id)).priority === 3 && (await jobOf(autoSoon.id)).priority === 1);
  const on8 = await setExpedite('AUTO');
  // The autopilot looks at most every half minute per server copy, so a run just before may make it wait that long.
  let raised = null;
  for (let i = 0; i < 9 && !raised; i += 1) {
    if (i) await new Promise((r) => { setTimeout(r, 5000); });
    await call('GET', '/api/ops-cockpit');
    const [l, s8] = [await jobOf(autoLate.id), await jobOf(autoSoon.id)];
    if (l.priority === 5) raised = { l, s8 };
  }
  check('switched to Auto, the overdue job becomes HOT on the job and the Shop Floor, and keeps its stage', on8.status === 200 && raised?.l.dispatchJob?.priority === 'HOT' && raised?.l.status === 'SCHEDULED', `${on8.status} ${JSON.stringify(raised)}`);
  check('and the job due in 7 hours becomes RUSH', raised?.s8.priority === 4 && raised?.s8.status === 'ORDERED', JSON.stringify(raised?.s8));
  check('a job in Waiting QC is left alone', (await jobOf(autoQc.id)).priority === 3);
  const auto8 = await prisma.auditLog.findFirst({ where: { eventType: 'JOB_EXPEDITED', resourceId: autoLate.id, userId: null } });
  check('the autopilot\'s raise is in the activity list', auto8?.details?.by === 'autopilot' && auto8?.details?.priority === 5, JSON.stringify(auto8?.details));
  const ck8 = await call('GET', '/api/ops-cockpit');
  check('the cockpit no longer suggests expediting jobs the autopilot already raised', !(ck8.body?.recommendations || []).some((r) => (r.jobs || []).some((n) => [autoLate.jobNumber, autoSoon.jobNumber].includes(n))), JSON.stringify((ck8.body?.recommendations || []).filter((r) => r.jobs).map((r) => r.jobs.length)));
  for (const j of [autoLate, autoSoon, autoQc]) await prisma.job.update({ where: { id: j.id }, data: { scheduledEnd: null } });

  // 5. A priority edit on the job reaches the Shop Floor too.
  const j5 = await mkJob(3); await plan(j5);
  const r5 = await call('PATCH', `/api/jobs/${j5.id}`, { priority: 'HOT' });
  const after5 = await jobOf(j5.id);
  check('a priority edit reaches the plan', r5.status === 200 && after5.dispatchJob?.priority === 'HOT', `${r5.status} ${JSON.stringify(after5)}`);
} finally {
  if (modesBefore) await call('PUT', '/api/v1/dispatch/autopilot', modesBefore).catch(() => {});
  if (!KEEP) {
    await prisma.job.deleteMany({ where: { id: { in: made.jobs } } }).catch((e) => console.log('cleanup jobs', e.message.slice(-120)));
    await prisma.workCenter.deleteMany({ where: { id: { in: made.wcs } } }).catch((e) => console.log('cleanup machines', e.message.slice(-120)));
    await prisma.workCenterType.deleteMany({ where: { id: SAW } }).catch(() => {});
  }
  await prisma.$disconnect();
}
for (const f of failed) console.log(`✗ ${f}`);
console.log(`expedite: ${pass} passed, ${failed.length} failed`);
if (OUT) writeFileSync(OUT, JSON.stringify({ suite: 'expedite', at: new Date().toISOString(), passed: pass, failed: failed.length, checks }, null, 2));
process.exit(failed.length ? 1 : 0);
