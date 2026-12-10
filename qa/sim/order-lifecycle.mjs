#!/usr/bin/env node
// The order life cycle, end to end, 100 orders (owner, 2026-12-10: "do a full audit on this process of all types then run
// 100 test orders transferring moving doing full life cycles ... this is the most important part of the software").
//
// Every order is taken the way the screens take it, then driven through the real server to delivered and invoiced:
//   order entry (desk order with or without a standard process template, quote turned into an order, multi-line orders)
//   -> work orders -> planning (by hand), or Planned Jobs from the template, reviewed and moved to production -> machine lists -> each step started and
//   finished by an operator at the step's location -> job transfers to the next location (ship, receive) -> inspection ->
//   packaging -> ready to ship (and a transfer to the ship-from location when the plan names one) -> shipment from the
//   dock where the job is -> dispatch -> invoice -> delivery -> order complete.
// At each move the database is read to check where the job is, who can see it, what the machines' lists hold, where its
// stock is, and that what should be refused is refused. A success answer alone is never counted as a pass.
//   node qa/sim/order-lifecycle.mjs [--base http://localhost:3011] [--orders 100] [--seed 1210] [--out qa/results/order-lifecycle.json]
// Local QA database only (lib.mjs refuses anything else). Nothing leaves the machine: no carrier, mail or payment.
import { writeFileSync } from 'node:fs';
import { assertSafeDatabase, prismaClient, rng, bcrypt, QA_USERS, QA_PASSWORD } from './lib.mjs';

assertSafeDatabase();
const prisma = prismaClient();
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const BASE = arg('base', 'http://localhost:3011');
const ORDERS = Number(arg('orders', 100));
const SEED = Number(arg('seed', 1210));
const OUT = arg('out', 'qa/results/order-lifecycle.json');
const R = rng(SEED).next;
const T = `OL${Date.now().toString(36).toUpperCase()}`;
const started = Date.now();

// ── results ─────────────────────────────────────────────────────────────────────────────────────────────────
const checks = new Map(); // name -> { pass, fail, examples }
const failures = [];
function check(name, ok, detail = '', order = null) {
  const c = checks.get(name) || { pass: 0, fail: 0, examples: [] };
  if (ok) c.pass += 1; else { c.fail += 1; if (c.examples.length < 5) c.examples.push(`${order || ''} ${String(detail).slice(0, 300)}`.trim()); failures.push({ name, order, detail: String(detail).slice(0, 500) }); }
  checks.set(name, c);
  return Boolean(ok);
}
class Stop extends Error {}
const must = (name, ok, detail, order) => { if (!check(name, ok, detail, order)) throw new Stop(`${name}: ${detail}`); };

// ── http ────────────────────────────────────────────────────────────────────────────────────────────────────
async function http(method, url, body, token) {
  const res = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 300) }; }
  return { status: res.status, body: json };
}
const err = (r) => `${r.status} ${r.body?.error || r.body?.message || JSON.stringify(r.body || {}).slice(0, 200)}`;
async function signIn(email) {
  const r = await http('POST', '/api/auth/login', { email, password: QA_PASSWORD });
  if (!r.body?.token) throw new Error(`sign in ${email}: ${err(r)}`);
  const t = r.body.token;
  return { get: (u) => http('GET', u, undefined, t), post: (u, b) => http('POST', u, b ?? {}, t), put: (u, b) => http('PUT', u, b ?? {}, t), patch: (u, b) => http('PATCH', u, b ?? {}, t) };
}

// ── the world: three locations, their machines, operators, managers; stock made per order ─────────────────────
const loc = {};
for (const code of ['QA-L01', 'QA-L02', 'QA-L03']) loc[code] = await prisma.location.findFirst({ where: { code } });
if (Object.values(loc).some((l) => !l)) throw new Error('The QA locations QA-L01..03 are not on file; build the QA data first (qa/README.md)');
const [L1, L2, L3] = [loc['QA-L01'], loc['QA-L02'], loc['QA-L03']];
const nameOf = { [L1.id]: 'L01', [L2.id]: 'L02', [L3.id]: 'L03' };
const adminUser = await prisma.user.findFirst({ where: { email: QA_USERS.admin } });
const house = adminUser.organizationId;
const admin = await signIn(QA_USERS.admin);

// Machines each location needs for this run (made only where the location has none of the kind).
const NEED = { [L1.id]: ['SHEAR', 'SAW', 'LASER'], [L2.id]: ['SHEAR', 'SAW', 'PLASMA'], [L3.id]: ['SAW', 'SHEAR', 'WATERJET'] };
for (const [lid, kinds] of Object.entries(NEED)) {
  for (const kind of kinds) {
    const has = await prisma.workCenter.count({ where: { locationId: lid, type: kind, isActive: true } });
    if (!has) await prisma.workCenter.create({ data: { code: `${T}-${nameOf[lid]}-${kind}`, name: `QA ${nameOf[lid]} ${kind}`, type: kind, locationId: lid, isActive: true } });
  }
}
// One operator per location, qualified on every kind of work used here.
const operatorAt = {};
for (const l of [L1, L2, L3]) {
  const op = await prisma.operator.create({ data: { employeeCode: `${T}-${nameOf[l.id]}`, firstName: 'QA', lastName: `Operator ${nameOf[l.id]}`, homeLocationId: l.id, status: 'ACTIVE', isActive: true } });
  for (const k of ['SHEAR', 'SAW', 'LASER', 'PLASMA', 'WATERJET']) await prisma.operatorSkill.create({ data: { operatorId: op.id, workCenterTypeId: k, skillLevel: 'EXPERT' } });
  operatorAt[l.id] = op;
}
// A branch manager at each location, who sees only that location (the branch boundary is part of what is tested).
const mgr = {};
for (const l of [L1, L2, L3]) {
  const email = `${T.toLowerCase()}-mgr-${nameOf[l.id].toLowerCase()}@qa.test`;
  const u = await prisma.user.create({ data: { email, passwordHash: await bcrypt().hash(QA_PASSWORD, 10), firstName: 'QA', lastName: `Manager ${nameOf[l.id]}`, role: 'BRANCH_MANAGER', organizationId: house, homeLocationId: l.id } });
  await prisma.userLocation.create({ data: { userId: u.id, locationId: l.id, isPrimary: true } });
  mgr[l.id] = await signIn(email);
}
const csrA = await signIn(QA_USERS.branchA); // sales, QA-L01 only
const csrB = await signIn(QA_USERS.branchB); // sales, QA-L02 only
const salesAt = { [L1.id]: csrA, [L2.id]: csrB };

// Customers with room on their credit, so no order waits on a credit hold (credit holds are tested elsewhere).
const customers = await prisma.organization.findMany({ where: { name: { startsWith: 'QA' }, isActive: true, type: { in: ['OEM', 'FABRICATOR', 'DISTRIBUTOR'] } }, take: 6, orderBy: { name: 'asc' } });
if (!customers.length) throw new Error('No QA customers on file');
for (const c of customers) await prisma.organization.update({ where: { id: c.id }, data: { creditLimit: 1e9, creditHold: false } }).catch(() => null);
const sample = await prisma.coil.findFirst({ where: { locationId: L1.id, gradeId: { not: null } } });

/** A stock item at a location for one order line: plate of the sample's grade, `qty` LB on hand. */
async function stockAt(lid, qty) {
  const c = await prisma.coil.create({ data: {
    coilNumber: `${T}-S${Math.floor(R() * 1e9)}`, heatId: sample.heatId, gradeId: sample.gradeId, ownerId: sample.ownerId, form: 'PLATE', thicknessIn: 0.25, widthIn: 48, lengthIn: 96,
    grossWeightLb: qty, netWeightLb: qty, status: 'AVAILABLE', qcStatus: 'PASSED', locationId: lid, createdById: adminUser.id, unitCost: 0.45,
  } });
  await prisma.inventory.create({ data: { coilId: c.id, locationId: lid, qtyOnHand: qty, qtyAvailable: qty, unit: 'LB', unitCost: 0.45, status: 'ACTIVE' } });
  return c;
}

// ── standard process templates (made through the template screen's API) ────────────────────────────────────────
const procs = await prisma.processingOperation.findMany({ where: { code: { in: ['SHEAR', 'SAW-CUT', 'PLASMA', 'GRIND'] } } });
const proc = Object.fromEntries(procs.map((p) => [p.code, p]));
if (!proc.SHEAR || !proc['SAW-CUT'] || !proc.PLASMA) throw new Error('The order-entry processes SHEAR, SAW-CUT and PLASMA are not on file (npm run db:seed:demo)');
// The kind of work each process goes on, as a production manager sets it.
for (const [code, kind] of [['SHEAR', 'SHEAR'], ['SAW-CUT', 'SAW'], ['PLASMA', 'PLASMA']]) {
  const r = await admin.put(`/api/processing-recipes/operations/${proc[code].id}/kind`, { workCenterTypeId: kind });
  check('a process\'s kind of work can be set', r.status === 200 && r.body?.data?.workCenterTypeId === kind, err(r));
}
// GRIND has no kind of work and no machine at these locations: a job from a template with it lands in Planned Jobs with
// that step marked for review.
if (proc.GRIND) await prisma.processingOperation.update({ where: { id: proc.GRIND.id }, data: { workCenterTypeId: null } });
async function template(name, steps) {
  const r = await admin.post('/api/processing-recipes/process-templates', { name: `${T} ${name}`, division: 'METALS', steps });
  must('a standard process template can be made', r.status === 201, err(r));
  return r.body.data;
}
const TPL = {
  local: await template('Shear then saw (here)', [{ processId: proc.SHEAR.id }, { processId: proc['SAW-CUT'].id }]),
  toL2: await template('Shear at L01, plasma and saw at L02', [{ processId: proc.SHEAR.id, locationId: L1.id }, { processId: proc.PLASMA.id, locationId: L2.id }, { processId: proc['SAW-CUT'].id, locationId: L2.id }]),
  roundTrip: await template('Saw at L01, waterjet at L03, shear back at L01', [{ processId: proc['SAW-CUT'].id, locationId: L1.id }, { processId: proc.SHEAR.id, workCenterType: 'WATERJET', locationId: L3.id }, { processId: proc.SHEAR.id, locationId: L1.id }]),
  bad: proc.GRIND ? await template('Grind (no kind of work)', [{ processId: proc.GRIND.id }]) : null,
};
const tplList = await admin.get(`/api/processing-recipes/process-templates?locationId=${L1.id}`);
const mine = (tplList.body?.data || []).filter((t) => t.name.startsWith(T));
check('the template list says which templates need a step fixed', mine.find((t) => t.id === TPL.local.id)?.ready === true && (!TPL.bad || (mine.find((t) => t.id === TPL.bad.id)?.planned === true && /no kind of work/.test(mine.find((t) => t.id === TPL.bad.id)?.why || ''))), JSON.stringify(mine.map((t) => [t.name, t.ready, t.why])));
const sales = await csrA.get('/api/processing/templates?division=METALS');
check('sales sees the templates on order entry', (sales.body?.data || []).some((t) => t.id === TPL.local.id), err(sales));

// ── the 100 orders ─────────────────────────────────────────────────────────────────────────────────────────────
// kind: how the order is taken and planned. route: the plan's step locations. shipFrom: where it must leave from.
const MIX = [
  ['template-local', 25], ['template-two-line', 10], ['template-to-L02', 15], ['template-round-trip', 10], ['template-needs-review', 5],
  ['planner-local', 10], ['planner-L02-L03-ship-L02', 10], ['planner-ship-from-L01', 5], ['quote-to-order', 5], ['planner-local-L02', 5],
];
const plan = [];
for (const [kind, count] of MIX) for (let i = 0; i < count; i++) plan.push(kind);
while (plan.length < ORDERS) plan.push('template-local');
plan.length = Math.min(plan.length, ORDERS);

const stats = { orders: 0, complete: 0, jobs: 0, jobsShipped: 0, templated: 0, toPlanning: 0, transfers: 0, stepsRun: 0, invoices: 0, invoiceTotal: 0, byKind: {} };
const opsOf = (jobId) => prisma.dispatchOperation.findMany({ where: { dispatchJob: { jobId } }, orderBy: { sequence: 'asc' } });
const planOf = (jobId) => prisma.dispatchJob.findUnique({ where: { jobId } });
const inQueue = async (who, wcId, opId) => {
  const q = await who.get(`/api/v1/dispatch/queue?workCenterId=${wcId}`);
  return q.status === 200 && JSON.stringify(q.body || {}).includes(opId);
};

async function makeOrder(kind, n) {
  const soldAt = ['planner-L02-L03-ship-L02', 'planner-local-L02'].includes(kind) ? L2 : L1;
  const cust = customers[n % customers.length];
  const qty = 500 + Math.floor(R() * 20) * 100;
  if (kind === 'quote-to-order') {
    const rfq = await salesAt[soldAt.id].post('/api/rfqs', { customerId: cust.id, requestedDate: new Date(Date.now() + 10 * 864e5).toISOString(), lines: [{ description: `${T} quoted plate ${n}`, requestedQty: qty, unit: 'LB' }] });
    must('a request for quote is taken', rfq.status === 201, err(rfq));
    const q = await salesAt[soldAt.id].post(`/api/rfqs/${rfq.body.id}/quotes`, { lines: [{ rfqLineId: rfq.body.lines[0].id, unitPrice: 60, priceUnit: 'CWT' }] });
    must('the quote is priced', q.status === 201, err(q));
    await salesAt[soldAt.id].post(`/api/quotes/${q.body.id}/send`, {});
    const acc = await salesAt[soldAt.id].post(`/api/quotes/${q.body.id}/accept`, {});
    must('the accepted quote becomes an order', [200, 201].includes(acc.status) && acc.body?.order?.id, err(acc));
    const wo = await salesAt[soldAt.id].post(`/api/orders/intake/${acc.body.order.id}/create-work-orders`, {});
    must('work orders are made for the quoted order', wo.status === 200 && wo.body?.data?.count === 1, err(wo));
    return { orderId: acc.body.order.id, orderNumber: acc.body.order.orderNumber, soldAt, lines: [{ qty, template: null }], jobs: wo.body.data.workOrders };
  }
  const tplFor = { 'template-local': TPL.local, 'template-two-line': TPL.local, 'template-to-L02': TPL.toL2, 'template-round-trip': TPL.roundTrip, 'template-needs-review': TPL.bad };
  const lines = [{ qty, template: tplFor[kind] || null }];
  if (kind === 'template-two-line') lines.push({ qty: 400 + Math.floor(R() * 10) * 100, template: null });
  const body = {
    source: 'PHONE', division: 'METALS', location: soldAt.id, priority: R() < 0.2 ? 'RUSH' : 'STANDARD', customerId: cust.id, poNumber: `${T}-PO-${n}`,
    requestedDate: new Date(Date.now() + (5 + Math.floor(R() * 10)) * 864e5).toISOString(), status: 'SUBMITTED',
    lines: lines.map((l, i) => ({ description: `${T} plate ${n}-${i + 1}`, qty: l.qty, uom: 'LB', unitPrice: 0.62, ...(l.template && { processTemplateId: l.template.id, processes: (l.template.steps || []).map((s) => ({ id: s.processId })) }) })),
  };
  const made = await salesAt[soldAt.id].post('/api/orders/intake', body);
  must('the order is taken at the desk', made.status === 201, err(made));
  check('the line keeps the template sales picked', (made.body.data.lines || []).every((l, i) => (l.processTemplateId || null) === (lines[i].template?.id || null)), JSON.stringify(made.body.data.lines?.map((l) => l.processTemplateId)));
  const sub = await salesAt[soldAt.id].post(`/api/orders/intake/${made.body.data.id}/submit`, { createWorkOrders: true });
  must('submitting the order makes its work orders', sub.status === 200 && Array.isArray(sub.body?.workOrders) && sub.body.workOrders.length === lines.length, err(sub));
  return { orderId: made.body.data.id, orderNumber: made.body.data.orderNumber, soldAt, lines, jobs: sub.body.workOrders };
}

/** The planner's plan for a job that went to planning, by kind. */
function plannerSteps(kind) {
  const SHEAR = { workCenterType: 'SHEAR', name: 'Shear to size' }; const SAW = { workCenterType: 'SAW', name: 'Saw cut' };
  if (kind === 'planner-L02-L03-ship-L02') return { locationId: L2.id, operations: [{ ...SHEAR, locationId: L2.id }, { workCenterType: 'WATERJET', name: 'Waterjet profile', locationId: L3.id }], shipFromLocationId: L2.id };
  if (kind === 'planner-ship-from-L01') return { locationId: L1.id, operations: [{ ...SAW, locationId: L3.id }, { ...SHEAR, locationId: L3.id }], shipFromLocationId: L1.id };
  if (kind === 'planner-local-L02') return { locationId: L2.id, operations: [SHEAR, SAW] };
  return { locationId: L1.id, operations: [SAW, SHEAR] };
}

/** Runs one job from where it is to ready to ship. Returns the location it ships from. */
async function runJob(job, kind, o) {
  const tag = `${o.orderNumber}/${job.jobNumber}`;
  let p = await planOf(job.id);
  // Planning (owner, 2026-12-10, after JOB-04298-1): a job whose line has a standard process lands in Planned Jobs,
  // planned from it, with nothing on machines; a person reviews it and moves it to In Process, which puts its steps on
  // machines. A step the template could not resolve is kept and marked for review. Any other job goes to planning.
  if (job.template?.planned) {
    stats.templated += 1;
    let ops = await opsOf(job.id);
    const firstAt = ops[0].locationId;
    const status = (await prisma.job.findUnique({ where: { id: job.id } })).status;
    check('a templated job skips planning: it lands in Planned Jobs, planned from the template', p?.templateId === job.template.id && status === 'SCHEDULED', JSON.stringify({ templateId: p?.templateId, status }), tag);
    check('a templated job waits for review: none of its steps is on a machine yet', ops.every((s) => s.status === 'PENDING' && !s.assignedWorkCenterId), JSON.stringify(ops.map((s) => [s.status, s.assignedWorkCenterId])), tag);
    if (kind === 'template-needs-review') {
      check('a step the template could not resolve is kept and marked for review', (job.template.review || []).some((w) => /kind of work|machine/.test(w)) && ops.some((s) => /^To review: /.test(s.details?.notes || '')), JSON.stringify({ review: job.template.review, notes: ops.map((s) => s.details?.notes) }), tag);
      // The reviewer fixes the plan (Change plan / Plan Job), keeping its location.
      const fix = await admin.post(`/api/jobs/${job.id}/plan`, { locationId: firstAt, operations: [{ workCenterType: 'SAW', name: 'Saw cut' }, { workCenterType: 'SHEAR', name: 'Shear to size' }], thickness: 0.25 });
      must('the reviewer corrects the plan', fix.status === 200, err(fix), tag);
    }
    const st = await admin.post(`/api/jobs/${job.id}/status`, { status: 'IN_PROCESS' });
    must('the reviewed job is moved to production', st.status === 200, err(st), tag);
    ops = await opsOf(job.id);
    p = await planOf(job.id);
    check('moving it to production puts its first step on a machine', ops[0].status === 'SCHEDULED' && ops[0].assignedWorkCenterId, JSON.stringify(ops.map((s) => [s.status, s.assignedWorkCenterId])), tag);
    check('a templated job\'s step at another location waits for the job', ops.filter((s) => s.locationId && s.locationId !== p.locationId).every((s) => s.status === 'PENDING' && !s.assignedWorkCenterId), JSON.stringify(ops.map((s) => [nameOf[s.locationId], s.status])), tag);
    check('the first step is in that machine\'s list for the location', await inQueue(mgr[p.locationId], ops[0].assignedWorkCenterId, ops[0].id), ops[0].id, tag);
  } else {
    stats.toPlanning += 1;
    const status = (await prisma.job.findUnique({ where: { id: job.id } })).status;
    check('a job with no standard process goes to planning (New Orders)', status === 'ORDERED' && !p, `${status} ${p?.id || ''}`, tag);
    const steps = plannerSteps(kind);
    const pr = await admin.post(`/api/jobs/${job.id}/plan`, { ...steps, thickness: 0.25 });
    must('the planner plans the job', pr.status === 200, err(pr), tag);
    const st = await admin.post(`/api/jobs/${job.id}/status`, { status: 'IN_PROCESS' });
    must('the planned job is started', st.status === 200, err(st), tag);
    p = await planOf(job.id);
    const ops = await opsOf(job.id);
    check('a started job\'s steps at its location are on machines', ops.filter((s) => s.locationId === p.locationId).slice(0, 1).every((s) => s.status === 'SCHEDULED' && s.assignedWorkCenterId), JSON.stringify(ops.map((s) => [nameOf[s.locationId], s.status])), tag);
    check('a planned step at another location waits for the job', ops.filter((s) => s.locationId !== p.locationId).every((s) => s.status === 'PENDING'), JSON.stringify(ops.map((s) => [nameOf[s.locationId], s.status])), tag);
  }

  // Steps, in order, each at its location; job transfers between them.
  for (let guard = 0; guard < 12; guard++) {
    const ops = await opsOf(job.id);
    const next = ops.find((s) => s.status !== 'COMPLETE');
    if (!next) break;
    p = await planOf(job.id);
    const at = p.locationId;
    if (next.locationId && next.locationId !== at) {
      // The job must travel first.
      const t = await prisma.stockTransfer.findFirst({ where: { jobId: job.id, status: { in: ['READY', 'SHIPPED'] } } });
      must('a job transfer to the next step\'s location is made when the work here is done', t && t.fromLocationId === at && t.toLocationId === next.locationId, JSON.stringify(t), tag);
      stats.transfers += 1;
      const tryEarly = await admin.post(`/api/v1/operations/${next.id}/start`, { operatorId: operatorAt[next.locationId].id, workCenterId: next.assignedWorkCenterId || (await prisma.workCenter.findFirst({ where: { locationId: next.locationId, type: next.requiredWorkCenterType } })).id });
      check('a step cannot start before its job arrives', tryEarly.status === 409 && /transfer|on its way|still at/i.test(tryEarly.body?.error || ''), err(tryEarly), tag);
      const outList = await mgr[at].get('/api/inventory/transfers?direction=out&kind=job&status=READY');
      const inList = await mgr[next.locationId].get('/api/inventory/transfers?direction=in&kind=job&status=READY');
      check('the sending location sees the job transfer as outgoing', JSON.stringify(outList.body || {}).includes(t.id), err(outList), tag);
      check('the receiving location sees the job transfer as incoming', JSON.stringify(inList.body || {}).includes(t.id), err(inList), tag);
      const seenThere = await mgr[next.locationId].get(`/api/jobs/${job.id}`);
      check('the next location can open the job before it arrives', seenThere.status === 200, err(seenThere), tag);
      const earlyReceive = await mgr[next.locationId].post(`/api/inventory/transfers/${t.id}/receive`, {});
      check('a job transfer cannot be received before it is shipped', earlyReceive.status === 409, err(earlyReceive), tag);
      const wrongShip = await mgr[next.locationId].post(`/api/inventory/transfers/${t.id}/ship`, {});
      check('only the location the job is at ships it', wrongShip.status === 403, err(wrongShip), tag);
      const held = await prisma.orderLineAllocation.findMany({ where: { orderLineId: job.orderLineId }, select: { coilId: true } });
      const shipped = await mgr[at].post(`/api/inventory/transfers/${t.id}/ship`, { carrier: 'QA truck', reference: `${T}-${tag}` });
      must('the sending location ships the job transfer', shipped.status === 200 && shipped.body?.status === 'SHIPPED', err(shipped), tag);
      const onRoad = await prisma.inventory.findMany({ where: { coilId: { in: held.map((h) => h.coilId) } } });
      check('the stock reserved for the job travels with it', held.length > 0 && onRoad.every((i) => i.status === 'IN_TRANSIT') && shipped.body.lines.length === held.length, JSON.stringify({ held: held.length, lines: shipped.body.lines?.length, st: onRoad.map((i) => i.status) }), tag);
      const cancel = await mgr[at].post(`/api/inventory/transfers/${t.id}/cancel`, { reason: 'QA tries to call a job back' });
      check('a job transfer is not called back from the stock screen', cancel.status === 409, err(cancel), tag);
      const recv = await mgr[next.locationId].post(`/api/inventory/transfers/${t.id}/receive`, {});
      must('the receiving location receives the job', recv.status === 200 && recv.body?.status === 'RECEIVED' && recv.body?.jobArrived, err(recv), tag);
      const after = await planOf(job.id);
      check('the job is at the receiving location after receipt', after.locationId === next.locationId, `${nameOf[after.locationId]} vs ${nameOf[next.locationId]}`, tag);
      const arrived = await prisma.inventory.findMany({ where: { coilId: { in: held.map((h) => h.coilId) } } });
      check('its stock is on the receiving location\'s books', arrived.every((i) => i.locationId === next.locationId && i.status === 'ACTIVE'), JSON.stringify(arrived.map((i) => [nameOf[i.locationId], i.status])), tag);
      const placed = (await opsOf(job.id)).find((s) => s.id === next.id);
      check('its next step goes on a machine at the receiving location', placed.status === 'SCHEDULED' && placed.assignedWorkCenterId && (await prisma.workCenter.findUnique({ where: { id: placed.assignedWorkCenterId } })).locationId === next.locationId, JSON.stringify([placed.status, placed.assignedWorkCenterId]), tag);
      check('the step is in that machine\'s list at the receiving location', await inQueue(mgr[next.locationId], placed.assignedWorkCenterId, placed.id), placed.id, tag);
      continue;
    }
    // Work the step at its location.
    const fresh = (await opsOf(job.id)).find((s) => s.id === next.id);
    let wcId = fresh.assignedWorkCenterId;
    if (!wcId) {
      // A step not yet placed (a later step at the same location) is placed by the location's Run Dispatch.
      const rd = await mgr[at].post('/api/v1/dispatch/run', { locationId: at });
      wcId = (await opsOf(job.id)).find((s) => s.id === next.id).assignedWorkCenterId;
      check('Run Dispatch places a waiting step at the job\'s location', Boolean(wcId), err(rd), tag);
    }
    must('the step has a machine', wcId, 'no machine', tag);
    const wc = await prisma.workCenter.findUnique({ where: { id: wcId } });
    check('a step is worked on a machine at its own location', wc.locationId === (fresh.locationId || at), `${nameOf[wc.locationId]} vs ${nameOf[fresh.locationId]}`, tag);
    const s1 = await admin.post(`/api/v1/operations/${fresh.id}/start`, { operatorId: operatorAt[wc.locationId].id, workCenterId: wcId });
    must('the operator starts the step', s1.status === 200, err(s1), tag);
    const s2 = await admin.post(`/api/v1/operations/${fresh.id}/complete`, {});
    must('the operator finishes the step', s2.status === 200, err(s2), tag);
    stats.stepsRun += 1;
  }

  // Inspection, packaging, ready to ship.
  let j = await prisma.job.findUnique({ where: { id: job.id } });
  check('a job whose steps are all done waits for inspection', j.status === 'WAITING_QC', j.status, tag);
  const insp = await admin.post('/api/qc/inspections', { jobId: job.id });
  must('inspection is opened', insp.status === 201, err(insp), tag);
  const pass = await admin.post(`/api/qc/inspections/${insp.body.data.id}/pass`, { checklist: (insp.body.data.checklist || []).map((c) => ({ ...c, result: 'PASS' })) });
  must('inspection is passed', pass.status === 200, err(pass), tag);
  j = await prisma.job.findUnique({ where: { id: job.id } });
  if (j.status !== 'PACKAGING') { const m = await admin.post(`/api/jobs/${job.id}/status`, { status: 'PACKAGING' }); check('the job moves to packaging', m.status === 200, err(m), tag); }
  const rts = await admin.post(`/api/jobs/${job.id}/status`, { status: 'READY_TO_SHIP' });
  must('the packed job is ready to ship', rts.status === 200, err(rts), tag);

  // A plan that ships from elsewhere: the job goes there now.
  p = await planOf(job.id);
  if (p.shipFromLocationId && p.shipFromLocationId !== p.locationId) {
    const t = await prisma.stockTransfer.findFirst({ where: { jobId: job.id, status: 'READY' } });
    must('a job ready to ship gets its transfer to the ship-from location', t && t.toLocationId === p.shipFromLocationId, JSON.stringify(t), tag);
    stats.transfers += 1;
    const sh = await mgr[p.locationId].post(`/api/inventory/transfers/${t.id}/ship`, {});
    must('the finished job is shipped to its ship-from location', sh.status === 200, err(sh), tag);
    const rc = await mgr[p.shipFromLocationId].post(`/api/inventory/transfers/${t.id}/receive`, {});
    must('the ship-from location receives the finished job', rc.status === 200, err(rc), tag);
    p = await planOf(job.id);
    check('the finished job is at its ship-from location', p.locationId === p.shipFromLocationId, nameOf[p.locationId], tag);
  }
  return p.locationId;
}

async function runOrder(kind, n) {
  stats.byKind[kind] = stats.byKind[kind] || { orders: 0, complete: 0 };
  stats.byKind[kind].orders += 1; stats.orders += 1;
  const o = await makeOrder(kind, n);
  const order = await prisma.order.findUnique({ where: { id: o.orderId }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
  // Stock for each line, reserved where the line's job starts (its first step's location, or the planner's).
  const jobs = await prisma.job.findMany({ where: { orderId: o.orderId }, orderBy: { jobNumber: 'asc' } });
  stats.jobs += jobs.length;
  for (const job of jobs) {
    const made = o.jobs.find((w) => w.id === job.id) || {};
    job.template = made.template || null;
    const line = order.lines.find((l) => l.id === job.orderLineId);
    const firstAt = job.template?.planned ? (await opsOf(job.id))[0].locationId : plannerSteps(kind).operations[0].locationId || plannerSteps(kind).locationId;
    const coil = await stockAt(firstAt, Number(line.qtyOrdered));
    const res = await admin.post(`/api/orders/${o.orderId}/allocate`, { lineId: line.id, coilId: coil.id, qty: Number(line.qtyOrdered) });
    must('the line\'s stock is reserved', res.status === 201, err(res), o.orderNumber);
  }
  const shipFrom = {};
  for (const job of jobs) shipFrom[job.id] = await runJob(job, kind, o);

  // Ship each dock's ready jobs from that dock.
  const docks = [...new Set(Object.values(shipFrom))];
  for (const dock of docks) {
    const lineIds = jobs.filter((j) => shipFrom[j.id] === dock).map((j) => j.orderLineId);
    const lines = order.lines.filter((l) => lineIds.includes(l.id));
    const ready = await mgr[dock].get('/api/shipments/ready-orders');
    check('the dock where the job is sees the order ready to ship, whichever location sold it', (ready.body || []).some?.((r) => r.id === o.orderId), err(ready), o.orderNumber);
    // A shipment from a dock where the job is not is refused at dispatch.
    const wrongDock = [L1, L2, L3].find((l) => l.id !== dock);
    const bad = await admin.post('/api/shipments', { orderId: o.orderId, fromLocationId: wrongDock.id, items: lines.map((l) => ({ orderLineId: l.id, qtyShipped: Number(l.qtyOrdered) })) });
    if (bad.status === 201) {
      const badGo = await admin.put(`/api/shipments/${bad.body.id}/dispatch`, { carrierName: 'QA' });
      check('a shipment from a dock where the job is not is refused', badGo.status === 409 && /^Job \S+ is at /.test(badGo.body?.error || ''), err(badGo), o.orderNumber);
      await admin.patch(`/api/shipments/${bad.body.id}/status`, { status: 'CANCELLED', note: 'QA wrong dock' });
    }
    const shp = await mgr[dock].post('/api/shipments', { orderId: o.orderId, fromLocationId: dock, items: lines.map((l) => ({ orderLineId: l.id, qtyShipped: Number(l.qtyOrdered) })) });
    must('the dock where the job is makes the shipment', shp.status === 201, err(shp), o.orderNumber);
    const go = await mgr[dock].put(`/api/shipments/${shp.body.id}/dispatch`, { carrierName: 'QA carrier', bolNumber: `${T}-BOL-${n}` });
    must('the shipment is dispatched', go.status === 200, err(go), o.orderNumber);
    check('dispatch raises the invoice', Boolean(go.body?.invoice?.id), JSON.stringify(go.body?.invoiceWarning || go.body?.invoice || null), o.orderNumber);
    const del = await mgr[dock].put(`/api/shipments/${shp.body.id}/deliver`, { podSignature: 'QA Receiver' });
    check('the shipment is delivered', del.status === 200, err(del), o.orderNumber);
  }
  const final = await prisma.order.findUnique({ where: { id: o.orderId }, include: { lines: true, invoices: true, jobs: true } });
  const shippedAll = final.lines.every((l) => Number(l.qtyShipped) === Number(l.qtyOrdered));
  check('every line shipped in full', shippedAll, JSON.stringify(final.lines.map((l) => [Number(l.qtyShipped), Number(l.qtyOrdered)])), o.orderNumber);
  check('every job is shipped', final.jobs.every((j) => ['SHIPPED', 'COMPLETED'].includes(j.status)), JSON.stringify(final.jobs.map((j) => j.status)), o.orderNumber);
  check('the order is complete', final.status === 'COMPLETE', final.status, o.orderNumber);
  const invs = final.invoices.filter((i) => i.kind !== 'CREDIT_MEMO' && i.status !== 'CANCELLED');
  const billed = invs.reduce((s, i) => s + Number(i.subtotal ?? 0), 0);
  check('the invoices bill what the order sold', invs.length === docks.length && Math.abs(billed - Number(final.subtotal || 0)) < 0.02, JSON.stringify({ invoices: invs.length, billed, subtotal: Number(final.subtotal) }), o.orderNumber);
  const open = await prisma.stockTransfer.count({ where: { job: { orderId: o.orderId }, status: { in: ['READY', 'SHIPPED'] } } });
  check('no job transfer is left open', open === 0, open, o.orderNumber);
  stats.jobsShipped += final.jobs.filter((j) => j.status === 'SHIPPED').length;
  stats.invoices += invs.length; stats.invoiceTotal += invs.reduce((s, i) => s + Number(i.totalAmount || 0), 0);
  if (final.status === 'COMPLETE' && shippedAll) { stats.complete += 1; stats.byKind[kind].complete += 1; }
}

// One order of each kind is cancelled half way, while its job is waiting at the dock to travel: nothing must be left behind.
async function cancelMidTransfer() {
  const o = await makeOrder('template-to-L02', 999);
  const job = await prisma.job.findFirst({ where: { orderId: o.orderId } });
  const line = await prisma.orderLine.findFirst({ where: { orderId: o.orderId } });
  const coil = await stockAt(L1.id, Number(line.qtyOrdered));
  await admin.post(`/api/orders/${o.orderId}/allocate`, { lineId: line.id, coilId: coil.id, qty: Number(line.qtyOrdered) });
  await admin.post(`/api/jobs/${job.id}/status`, { status: 'IN_PROCESS' });
  const first = (await opsOf(job.id))[0];
  await admin.post(`/api/v1/operations/${first.id}/start`, { operatorId: operatorAt[L1.id].id, workCenterId: first.assignedWorkCenterId });
  await admin.post(`/api/v1/operations/${first.id}/complete`, {});
  const t = await prisma.stockTransfer.findFirst({ where: { jobId: job.id } });
  check('cancel mid-route: the job transfer is waiting', t?.status === 'READY', t?.status);
  const c = await admin.post(`/api/jobs/${job.id}/status`, { status: 'CANCELLED', note: 'QA: customer cancelled' });
  check('cancel mid-route: the job can be cancelled', c.status === 200, err(c));
  const t2 = await prisma.stockTransfer.findUnique({ where: { id: t.id } });
  check('cancel mid-route: its transfer waiting at the dock is called off', t2.status === 'CANCELLED', t2.status);
  const inv = await prisma.inventory.findUnique({ where: { coilId: coil.id } });
  check('cancel mid-route: its stock never left the shelf', inv.locationId === L1.id && inv.status !== 'IN_TRANSIT', JSON.stringify([nameOf[inv.locationId], inv.status]));
}

// A job left in New Orders although sales picked a standard process (JOB-04298-1 on live, 2026-12-10, made before the
// Planned Jobs rule) is planned from it on request and lands in Planned Jobs; a job with no standard process, or one
// already planned, is refused.
async function planOldJobFromTemplate() {
  const o = await makeOrder('template-local', 998);
  const job = await prisma.job.findFirst({ where: { orderId: o.orderId } });
  await prisma.dispatchJob.deleteMany({ where: { jobId: job.id } });
  await prisma.job.update({ where: { id: job.id }, data: { status: 'ORDERED' } });
  const r = await admin.post(`/api/jobs/${job.id}/plan/from-template`, {});
  const after = await prisma.job.findUnique({ where: { id: job.id }, include: { dispatchJob: true } });
  check('a job left in New Orders with a standard process can be planned from it into Planned Jobs', r.status === 200 && after.status === 'SCHEDULED' && after.dispatchJob?.templateId === TPL.local.id, err(r));
  const again = await admin.post(`/api/jobs/${job.id}/plan/from-template`, {});
  check('a job already planned is not planned from its standard process again', again.status === 409, err(again));
  const plain = await makeOrder('planner-local', 997);
  const pj = await prisma.job.findFirst({ where: { orderId: plain.orderId } });
  const none = await admin.post(`/api/jobs/${pj.id}/plan/from-template`, {});
  check('a job with no standard process is sent to Plan Job', none.status === 409 && /No standard process/.test(none.body?.error || ''), err(none));
}

// ── run ─────────────────────────────────────────────────────────────────────────────────────────────────────
const errors = [];
for (const [i, kind] of plan.entries()) {
  try { await runOrder(kind, i + 1); } catch (e) {
    if (!(e instanceof Stop)) { errors.push({ order: i + 1, kind, error: String(e?.stack || e).slice(0, 600) }); check('the order runs without a crash', false, String(e?.message || e), `#${i + 1} ${kind}`); }
  }
  if ((i + 1) % 10 === 0) console.log(`${i + 1} orders: ${stats.complete} complete, ${failures.length} failed checks`);
}
try { await planOldJobFromTemplate(); } catch (e) { if (!(e instanceof Stop)) errors.push({ order: 'old-job', error: String(e?.stack || e).slice(0, 600) }); }
try { await cancelMidTransfer(); } catch (e) { if (!(e instanceof Stop)) errors.push({ order: 'cancel', error: String(e?.stack || e).slice(0, 600) }); }

const out = {
  ran: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), seed: SEED, tag: T, base: BASE, stats,
  passedChecks: [...checks.values()].reduce((s, c) => s + c.pass, 0), failedChecks: failures.length,
  checks: Object.fromEntries([...checks.entries()].map(([k, v]) => [k, v])), errors,
};
writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ seconds: out.seconds, stats, passedChecks: out.passedChecks, failedChecks: out.failedChecks, errors: errors.length }, null, 2));
for (const [k, v] of checks) if (v.fail) console.log(`FAIL ${k}: ${v.fail} (pass ${v.pass}) e.g. ${v.examples[0]}`);
await prisma.$disconnect();
process.exit(failures.length || errors.length ? 1 : 0);
