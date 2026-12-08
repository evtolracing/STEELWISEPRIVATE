#!/usr/bin/env node
// A job that is started goes on the Shop Floor (owner, 2026-12-05: "the planned jobs that i move to in process are not
// showing up on the shop floor waiting on a machine"). Moving a planned job to In Process puts its waiting steps on
// machines, so its next step is in a machine's queue; a machine picked in Plan Job is kept; a step no machine can take
// stays waiting and the answer says why; Run Dispatch still places a job that was started before this fix.
// Asked on the QA server, checked in the QA database.
//   node qa/sim/start-to-floor.mjs [--base http://localhost:3011] [--out qa/results/start-to-floor.json]
import { writeFileSync } from 'node:fs';
import { QA_USERS, prismaClient, assertSafeDatabase } from './lib.mjs';

assertSafeDatabase(); const prisma = prismaClient();
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const BASE = arg('base', 'http://localhost:3011');
const OUT = arg('out', null);
let pass = 0; const failed = []; const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), ...(ok ? {} : { detail: String(detail) }) }); if (ok) pass += 1; else failed.push(`${name}${detail === '' ? '' : `: ${detail}`}`); };
const token = (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: QA_USERS.admin, password: 'qa-password-1' }) }).then((r) => r.json())).token;
if (!token) throw new Error('QA sign-in failed for admin');
const call = async (method, url, body) => { const r = await fetch(BASE + url, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };

const T = Date.now().toString(36).toUpperCase(); const SAW = `QASF-SAW-${T}`; const DEB = `QASF-DEB-${T}`; const NONE = `QASF-NONE-${T}`;
const a = await prisma.location.findFirst({ where: { code: 'QA-L01' } }); const b = await prisma.location.findFirst({ where: { code: 'QA-L02' } });
if (!a || !b) throw new Error('The QA branches QA-L01 and QA-L02 are not on file');
const made = { jobs: [], wcs: [] };
const stepsOf = (jobId) => prisma.dispatchOperation.findMany({ where: { dispatchJob: { jobId } }, orderBy: { sequence: 'asc' } });
const inQueue = async (wcId, opId) => { const q = await call('GET', `/api/v1/dispatch/queue?workCenterId=${wcId}&locationId=${a.id}`); return q.status === 200 && (q.body?.data?.queue || q.body?.data || []).some?.((o) => o.id === opId) || JSON.stringify(q.body || {}).includes(opId); };
try {
  for (const id of [SAW, DEB, NONE]) await prisma.workCenterType.create({ data: { id, label: `QA ${id}`, divisions: [], isActive: true } });
  const wc = async (name, type, loc, isActive = true) => { const w = await prisma.workCenter.create({ data: { code: `QASF-${T}-${made.wcs.length}`, name, type, locationId: loc.id, isActive } }); made.wcs.push(w.id); return w; };
  const saw1 = await wc('QA floor saw 1', SAW, a); const saw2 = await wc('QA floor saw 2', SAW, a); const sawOff = await wc('QA floor saw offline', SAW, a, false);
  const deb1 = await wc('QA floor deburr 1', DEB, a); const sawElsewhere = await wc('QA floor saw at another branch', SAW, b);
  const admin = await prisma.user.findFirst({ where: { email: QA_USERS.admin }, select: { id: true } });
  const mkJob = async (status = 'ORDERED') => { const job = await prisma.job.create({ data: { jobNumber: `QASF-${T}-${made.jobs.length}`, status, operationType: 'SAW', createdById: admin.id } }); made.jobs.push(job.id); return job; };
  const plan = (job, operations) => call('POST', `/api/jobs/${job.id}/plan`, { operations, locationId: a.id, thickness: 0.25 });

  // 1. The owner's case: planned with every step on Auto-assign, then moved to In Process.
  const j1 = await mkJob();
  const p1 = await plan(j1, [{ workCenterType: SAW, name: 'Cut' }, { workCenterType: DEB, name: 'Deburr' }]);
  check('a job is planned with its steps on Auto-assign', p1.status === 200 && (await stepsOf(j1.id)).every((s) => s.status === 'PENDING' && !s.assignedWorkCenterId), `${p1.status} ${p1.body?.error}`);
  const m1 = await call('POST', `/api/jobs/${j1.id}/status`, { status: 'IN_PROCESS' });
  const s1 = await stepsOf(j1.id);
  check('moving it to In Process is accepted', m1.status === 200 && m1.body?.status === 'IN_PROCESS', `${m1.status} ${m1.body?.error}`);
  check('its first step is put on a saw of its branch', s1[0]?.status === 'SCHEDULED' && [saw1.id, saw2.id].includes(s1[0]?.assignedWorkCenterId), JSON.stringify(s1.map((s) => [s.status, s.assignedWorkCenterId])));
  check('its next step is put on the deburr machine', s1[1]?.status === 'SCHEDULED' && s1[1]?.assignedWorkCenterId === deb1.id, JSON.stringify(s1.map((s) => [s.status, s.assignedWorkCenterId])));
  check('the first step is in that saw\'s Shop Floor queue', s1[0]?.assignedWorkCenterId && await inQueue(s1[0].assignedWorkCenterId, s1[0].id));
  check('the answer says which machine the next step is queued at', /in the queue at QA floor saw/.test(m1.body?.placement?.message || ''), m1.body?.placement?.message);

  // 2. A machine picked in Plan Job is kept, and the step is in that machine's queue.
  const j2 = await mkJob();
  const p2 = await plan(j2, [{ workCenterType: SAW, workCenterId: saw2.id, name: 'Cut on saw 2' }, { workCenterType: DEB, name: 'Deburr' }]);
  const s2 = await stepsOf(j2.id);
  check('a picked machine is kept on the plan', p2.status === 200 && s2[0]?.assignedWorkCenterId === saw2.id && s2[0]?.status === 'SCHEDULED', `${p2.status} ${p2.body?.error} ${JSON.stringify(s2.map((s) => [s.status, s.assignedWorkCenterId]))}`);
  check('a step left on Auto-assign still waits until the job starts', s2[1]?.status === 'PENDING' && !s2[1]?.assignedWorkCenterId);
  const m2 = await call('POST', `/api/jobs/${j2.id}/start`, {});
  const s2b = await stepsOf(j2.id);
  check('Start keeps the picked machine and places the rest', m2.status === 200 && s2b[0]?.assignedWorkCenterId === saw2.id && s2b[1]?.assignedWorkCenterId === deb1.id, `${m2.status} ${m2.body?.error}`);
  check('Start says the next step is queued at saw 2', /in the queue at QA floor saw 2/.test(m2.body?.placement?.message || ''), m2.body?.placement?.message);

  // 3. A picked machine that cannot take the step is refused, and nothing is planned.
  const j3 = await mkJob();
  for (const [name, wcId, pattern] of [['a machine of another kind', deb1.id, /does not do/], ['an offline machine', sawOff.id, /offline/], ['a machine at another location', sawElsewhere.id, /not at the location/]]) {
    const r = await plan(j3, [{ workCenterType: SAW, workCenterId: wcId }]);
    check(`${name} is refused when planning`, r.status === 400 && pattern.test(r.body?.error || ''), `${r.status} ${r.body?.error}`);
  }
  check('nothing was planned by the refused requests', (await stepsOf(j3.id)).length === 0 && (await prisma.job.findUnique({ where: { id: j3.id } })).status === 'ORDERED');

  // 4. A step no machine at the branch can take stays waiting, and the answer says why.
  const j4 = await mkJob();
  await plan(j4, [{ workCenterType: NONE, name: 'Polish' }]);
  const m4 = await call('POST', `/api/jobs/${j4.id}/status`, { status: 'IN_PROCESS' });
  const s4 = await stepsOf(j4.id);
  check('the job still starts', m4.status === 200 && m4.body?.status === 'IN_PROCESS', `${m4.status} ${m4.body?.error}`);
  check('its step stays waiting for a machine', s4[0]?.status === 'PENDING' && !s4[0]?.assignedWorkCenterId);
  check('the answer says why it waits', /waiting for a machine: This location has no/.test(m4.body?.placement?.message || ''), m4.body?.placement?.message);

  // 5. A job started before this fix (in process, steps never placed) is placed by Run Dispatch.
  const j5 = await mkJob('IN_PROCESS');
  await prisma.dispatchJob.create({ data: { jobId: j5.id, jobNumber: j5.jobNumber, locationId: a.id, operations: { create: [{ sequence: 1, name: 'Old cut', requiredWorkCenterType: SAW, status: 'PENDING' }] } } });
  const run = await call('POST', '/api/v1/dispatch/run', { locationId: a.id });
  const s5 = await stepsOf(j5.id);
  check('Run Dispatch still answers', run.status === 200 && run.body?.success === true, `${run.status} ${run.body?.error}`);
  check('Run Dispatch places a job that was started before', s5[0]?.status === 'SCHEDULED' && [saw1.id, saw2.id].includes(s5[0]?.assignedWorkCenterId));
} finally {
  await prisma.job.deleteMany({ where: { id: { in: made.jobs } } }).catch((e) => console.log('cleanup jobs', e.message.slice(-120)));
  await prisma.workCenter.deleteMany({ where: { id: { in: made.wcs } } }).catch((e) => console.log('cleanup machines', e.message.slice(-120)));
  await prisma.workCenterType.deleteMany({ where: { id: { in: [SAW, DEB, NONE] } } }).catch(() => {});
  await prisma.$disconnect();
}
for (const f of failed) console.log(`✗ ${f}`);
console.log(`start to floor: ${pass} passed, ${failed.length} failed`);
if (OUT) writeFileSync(OUT, JSON.stringify({ suite: 'start-to-floor', at: new Date().toISOString(), passed: pass, failed: failed.length, checks }, null, 2));
process.exit(failed.length ? 1 : 0);
