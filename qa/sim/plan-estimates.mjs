#!/usr/bin/env node
// Run-time estimates as one connected system, end to end on the QA server and checked in the QA database (owner,
// 2026-12-10: "fix it all and make it work together like a world class system"). Plan Job shows each step's time and the
// job's total; the plan is saved with those estimates; a planner's own minutes are kept; a recipe changed afterwards
// reaches the waiting steps; finished steps are compared with their estimates; the optimizer uses the plan's times.
//
//   node qa/sim/plan-estimates.mjs [--base http://localhost:3011] [--out qa/results/plan-estimates.json]
import { writeFileSync } from 'node:fs';
import { QA_USERS, QA_PASSWORD, prismaClient, assertSafeDatabase } from './lib.mjs';

assertSafeDatabase(); const prisma = prismaClient();
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const BASE = arg('base', 'http://localhost:3011');
const OUT = arg('out', null);
let pass = 0; const failed = []; const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), ...(ok ? {} : { detail: String(detail).slice(0, 500) }) }); if (ok) pass += 1; else failed.push(`${name}${detail === '' ? '' : `: ${String(detail).slice(0, 500)}`}`); };
const send = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, body: json };
};
const login = async (email) => { const r = await send('POST', '/api/auth/login', null, { email, password: QA_PASSWORD }); if (!r.body?.token) throw new Error(`login ${email} failed: ${r.status}`); return r.body.token; };

const T = Date.now().toString(36).toUpperCase();
const N = String(Date.now()).slice(-8);
const KIND = `QAPE-CUT-${T}`;       // a kind of machine with a recipe of its own
const BARE = `QAPE-BARE-${T}`;      // a kind of machine no recipe covers
const a = await prisma.location.findFirst({ where: { code: 'QA-L01' } });
const b = await prisma.location.findFirst({ where: { code: 'QA-L02' } });
if (!a || !b) throw new Error('The QA locations QA-L01 and QA-L02 are not on file');
const made = { jobs: [], users: [], recipes: [] };
const admin = await login(QA_USERS.admin);
const adminRow = await prisma.user.findFirst({ where: { email: QA_USERS.admin }, select: { id: true } });
const savedFactors = await prisma.appSetting.findUnique({ where: { key: 'processing.timeFactors' } });

async function person(role, locationId) {
  const email = `qa-pe-${role.toLowerCase().replace(/_/g, '-')}-${locationId.slice(0, 4)}-${T.toLowerCase()}@qa.test`;
  const r = await send('POST', '/api/users', admin, { email, password: QA_PASSWORD, firstName: 'Estimate', lastName: role, role, homeLocationId: locationId });
  if (![200, 201].includes(r.status)) throw new Error(`could not create ${role}: ${r.status} ${JSON.stringify(r.body)}`);
  const u = await prisma.user.findUnique({ where: { email } });
  made.users.push(u.id);
  await prisma.user.update({ where: { id: u.id }, data: { homeLocationId: locationId } });
  await prisma.userLocation.create({ data: { userId: u.id, locationId, isPrimary: true } }).catch(() => {});
  return { id: u.id, token: await login(email) };
}
const stepsOf = (jobId) => prisma.dispatchOperation.findMany({ where: { dispatchJob: { jobId } }, orderBy: { sequence: 'asc' } });

try {
  const scheduler = await person('SCHEDULER', a.id);
  const schedulerB = await person('SCHEDULER', b.id);
  const manager = await person('PRODUCTION_MANAGER', a.id);
  // The shop's factors at their defaults, so the arithmetic below is exact.
  await prisma.appSetting.deleteMany({ where: { key: 'processing.timeFactors' } });
  await prisma.workCenterType.createMany({ data: [{ id: KIND, label: `QA cut ${T}`, divisions: [], isActive: true }, { id: BARE, label: `QA bare ${T}`, divisions: [], isActive: true }] });
  const recipe = await send('POST', '/api/processing-recipes', admin, { code: `QAPE-${T}`, name: `QA cut recipe ${T}`, operationType: 'CUT', division: 'METALS', workCenter: KIND, setupMinutes: 5, runMinutesPerUnit: 2, minRunMinutes: 0 });
  const recipeId = recipe.body?.data?.id || recipe.body?.id;
  if (recipeId) made.recipes.push(recipeId);
  const active = await send('POST', `/api/processing-recipes/${recipeId}/activate`, admin);
  check('a recipe can be made for one of the shop\'s own kinds of machine', [200, 201].includes(recipe.status) && active.status === 200, `${recipe.status} ${active.status} ${JSON.stringify(recipe.body).slice(0, 200)}`);

  const mkJob = async (tag) => { const job = await prisma.job.create({ data: { jobNumber: `JS-7${N}${tag}`, status: 'ORDERED', operationType: KIND, priority: 3, createdById: adminRow.id, gradeOverride: 'A36', thicknessIn: 0.75 } }); made.jobs.push(job.id); return job; };
  const job = await mkJob('01');
  const plan = { division: 'METALS', locationId: a.id, grade: 'A36', thickness: 0.75, operations: [
    { workCenterType: KIND, name: 'Cut', details: { qty: 10 } },
    { workCenterType: BARE, name: 'Finish', details: { qty: 4 }, estimatedMinutes: 90 },
    { workCenterType: BARE, name: 'Pack', details: { qty: 4 } },
  ] };

  // ── Plan Job asks for the time of a plan being made ─────────────────────────────────────────────────────
  const est = await send('POST', `/api/jobs/${job.id}/plan/estimate`, scheduler.token, plan);
  const s = est.body?.data?.steps || [];
  check('each step is timed: from its recipe, at the planner\'s own minutes, or at the shop\'s typical minutes', est.status === 200 && s[0]?.minutes === 25 && s[0]?.source === 'RECIPE' && s[1]?.minutes === 90 && s[1]?.source === 'PLANNER' && s[2]?.minutes === 8 && s[2]?.source === 'TYPICAL', `${est.status} ${JSON.stringify(s.map((x) => [x.minutes, x.source]))}`);
  check('the recipe\'s set-up and run are told apart, with the recipe\'s name', s[0]?.standard?.setupMinutes === 5 && s[0]?.standard?.runMinutes === 20 && s[0]?.standard?.recipe?.code === `QAPE-${T}`, JSON.stringify(s[0]?.standard));
  check('the standard is still shown beside a planner\'s own minutes', s[1]?.standard?.minutes === 8 && s[1]?.standard?.source === 'TYPICAL', JSON.stringify(s[1]?.standard));
  check('the job\'s total is the steps added up', est.body?.data?.totalMinutes === 123, est.body?.data?.totalMinutes);
  check('asking for the time changes nothing', (await prisma.dispatchJob.count({ where: { jobId: job.id } })) === 0 && (await prisma.job.findUnique({ where: { id: job.id } })).status === 'ORDERED');
  const stainless = await send('POST', `/api/jobs/${job.id}/plan/estimate`, scheduler.token, { ...plan, grade: '304', thickness: 0.75 });
  check('the material typed in the box changes the run time, not the set-up', stainless.body?.data?.steps?.[0]?.minutes === 32 && stainless.body?.data?.steps?.[0]?.standard?.setupMinutes === 5, JSON.stringify(stainless.body?.data?.steps?.[0]));
  const bad = await send('POST', `/api/jobs/${job.id}/plan/estimate`, scheduler.token, { ...plan, operations: [{ workCenterType: KIND, estimatedMinutes: 0 }] });
  check('minutes that are not from 1 to 10,000 are refused with the step named', bad.status === 400 && /Step 1/.test(bad.body?.error || ''), `${bad.status} ${bad.body?.error}`);
  const anon = await send('POST', `/api/jobs/${job.id}/plan/estimate`, null, plan);
  check('nobody without a login is answered', anon.status === 401, anon.status);
  const other = await send('POST', `/api/jobs/${job.id}/plan/estimate`, schedulerB.token, plan);
  const otherPlan = await send('POST', `/api/jobs/${job.id}/plan`, schedulerB.token, plan);
  check('a person is answered for the same jobs they may plan', (other.status === 200) === (otherPlan.status === 200) || [403, 404].includes(other.status), `estimate ${other.status}, plan ${otherPlan.status}`);
  if (otherPlan.status === 200) { await prisma.dispatchJob.deleteMany({ where: { jobId: job.id } }); await prisma.job.update({ where: { id: job.id }, data: { status: 'ORDERED' } }); }

  // ── The plan is saved with the estimates the box showed ─────────────────────────────────────────────────
  const refused = await send('POST', `/api/jobs/${job.id}/plan`, scheduler.token, { ...plan, operations: [{ ...plan.operations[0], estimatedMinutes: 99999 }] });
  check('a plan with minutes out of range is refused and nothing is saved', refused.status === 400 && (await prisma.dispatchJob.count({ where: { jobId: job.id } })) === 0, `${refused.status} ${refused.body?.error}`);
  const saved = await send('POST', `/api/jobs/${job.id}/plan`, scheduler.token, plan);
  let ops = await stepsOf(job.id);
  check('the plan is saved with each step\'s estimate and where it came from', saved.status === 200 && JSON.stringify(ops.map((o) => [o.estimatedMinutes, o.estimateSource])) === JSON.stringify([[25, 'RECIPE'], [90, 'PLANNER'], [8, 'TYPICAL']]), `${saved.status} ${JSON.stringify(ops.map((o) => [o.estimatedMinutes, o.estimateSource]))} ${saved.body?.error || ''}`);
  check('the answer says the job\'s total', saved.body?.estimatedMinutes === 123, saved.body?.estimatedMinutes);
  const read = await send('GET', `/api/jobs/${job.id}/plan`, scheduler.token);
  check('the saved plan is read back with its estimates, so Edit Plan shows the planner\'s minutes', read.body?.operations?.[1]?.estimatedMinutes === 90 && read.body?.operations?.[1]?.estimateSource === 'PLANNER' && read.body?.operations?.[0]?.estimateSource === 'RECIPE', JSON.stringify(read.body?.operations?.map((o) => [o.estimatedMinutes, o.estimateSource])));

  // ── A recipe changed afterwards reaches the waiting steps; the planner's minutes stay ───────────────────
  const changed = await send('PUT', `/api/processing-recipes/${recipeId}`, admin, { runMinutesPerUnit: 4 });
  const replan = await send('POST', '/api/v1/dispatch/master-schedule/replan', manager.token, { locationId: a.id });
  ops = await stepsOf(job.id);
  check('after the recipe\'s run time is changed, the waiting step is timed again on the next plan run', changed.status === 200 && replan.status === 200 && ops[0].estimatedMinutes === 45 && ops[0].estimateSource === 'RECIPE', `${changed.status} ${replan.status} ${ops[0].estimatedMinutes} ${ops[0].estimateSource}`);
  check('the planner\'s own minutes are not touched by a plan run', ops[1].estimatedMinutes === 90 && ops[1].estimateSource === 'PLANNER', `${ops[1].estimatedMinutes} ${ops[1].estimateSource}`);
  const recipe2 = await send('POST', '/api/processing-recipes', admin, { code: `QAPB-${T}`, name: `QA bare recipe ${T}`, operationType: 'FINISH', division: 'METALS', workCenter: BARE, setupMinutes: 10, runMinutesPerUnit: 5, minRunMinutes: 0 });
  const recipe2Id = recipe2.body?.data?.id || recipe2.body?.id;
  if (recipe2Id) made.recipes.push(recipe2Id);
  await send('POST', `/api/processing-recipes/${recipe2Id}/activate`, admin);
  await send('POST', '/api/v1/dispatch/master-schedule/replan', manager.token, { locationId: a.id });
  ops = await stepsOf(job.id);
  check('a recipe added for a kind of machine replaces the typical minutes on its waiting steps', ops[2].estimatedMinutes === 30 && ops[2].estimateSource === 'RECIPE' && ops[1].estimatedMinutes === 90, JSON.stringify(ops.map((o) => [o.estimatedMinutes, o.estimateSource])));
  const again = await prisma.dispatchOperation.findMany({ where: { dispatchJob: { jobId: job.id } }, select: { updatedAt: true, createdAt: true } });
  check('a plan run that changes an estimate does not look like a person\'s edit', again.every((o) => o.updatedAt.getTime() - o.createdAt.getTime() < 1000), JSON.stringify(again));

  // ── The optimizer times the planned job from its plan ───────────────────────────────────────────────────
  const preview = await send('POST', '/api/v1/ai/work-order-optimize/preview', manager.token, { locationId: a.id, jobIds: [job.id] });
  const flat = JSON.stringify(preview.body || {});
  check('the work order optimizer uses the plan\'s step times (45 + 90 + 30)', preview.status === 200 && /"estimatedMinutes":165/.test(flat) && /PLAN_STEPS/.test(flat), `${preview.status} ${flat.slice(0, 300)}`);

  // ── Finished steps are compared with their estimates ────────────────────────────────────────────────────
  const done = await mkJob('02');
  const t0 = Date.now() - 5 * 3600000;
  await prisma.dispatchJob.create({ data: { jobId: done.id, jobNumber: done.jobNumber, locationId: a.id, dueDate: new Date(), operations: { create: Array.from({ length: 6 }, (_, i) => ({
    sequence: i + 1, name: `Cut ${i + 1}`, requiredWorkCenterType: KIND, status: 'COMPLETE', estimatedMinutes: 25, estimateSource: 'RECIPE', details: { qty: 10 },
    actualStart: new Date(t0), actualEnd: new Date(t0 + 50 * 60000), timeLogs: { create: [{ status: 'COMPLETE', startAt: new Date(t0), endAt: new Date(t0 + 50 * 60000) }] },
  })) } } });
  await prisma.job.update({ where: { id: done.id }, data: { status: 'COMPLETED' } }).catch(() => {});
  const measured = await send('GET', '/api/processing-recipes/measured?days=30', manager.token);
  const row = (measured.body?.data || []).find((r) => r.kind === KIND);
  check('finished steps are compared with the estimate each carried: twice as long here', measured.status === 200 && row?.finished === 6 && row?.compared === 6 && row?.ratio === 2 && row?.verdict === 'SLOWER', `${measured.status} ${JSON.stringify(row)}`);
  check('the run time measured is suggested: 4 x (50 - 5 set-up) / (25 - 5 set-up)', row?.suggestedRunMinutesPerUnit === 9 && row?.recipe?.code === `QAPE-${T}`, JSON.stringify(row));
  const bare = (measured.body?.data || []).find((r) => r.kind === BARE);
  check('every kind of machine is listed with the recipe that times it', bare?.recipe?.code === `QAPB-${T}` && bare?.finished === 0, JSON.stringify(bare));
  const before = await prisma.processingRecipe.findUnique({ where: { id: recipeId } });
  check('reading the comparison changes no recipe', before.runMinutesPerUnit === 4, before.runMinutesPerUnit);
} finally {
  if (savedFactors) await prisma.appSetting.upsert({ where: { key: 'processing.timeFactors' }, update: { value: savedFactors.value }, create: { key: 'processing.timeFactors', value: savedFactors.value } }).catch(() => {});
  await prisma.job.deleteMany({ where: { id: { in: made.jobs } } }).catch((e) => console.log('cleanup jobs', e.message.slice(-160)));
  await prisma.processingRecipe.deleteMany({ where: { id: { in: made.recipes } } }).catch((e) => console.log('cleanup recipes', e.message.slice(-160)));
  await prisma.workCenterType.deleteMany({ where: { id: { in: [KIND, BARE] } } }).catch(() => {});
  await prisma.userLocation.deleteMany({ where: { userId: { in: made.users } } }).catch(() => {});
  await prisma.user.updateMany({ where: { id: { in: made.users } }, data: { isActive: false } }).catch(() => {});
  await prisma.$disconnect();
}
for (const f of failed) console.log(`✗ ${f}`);
console.log(`Plan estimates: ${pass} passed, ${failed.length} failed`);
if (OUT) writeFileSync(OUT, JSON.stringify({ suite: 'plan-estimates', at: new Date().toISOString(), passed: pass, failed: failed.length, checks }, null, 2));
process.exit(failed.length ? 1 : 0);
