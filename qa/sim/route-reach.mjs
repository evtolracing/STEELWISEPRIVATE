#!/usr/bin/env node
// Route reach, go-live pass (B-016, 2026-12-07): routes that change data and that no automated run had ever
// seen succeed. Each one is called the way its screen calls it, the answer is checked, and the record is read
// back from the database. What the run makes is named QA-RR and is removed or switched off at the end.
//   node qa/sim/route-reach.mjs [--base http://localhost:3011]
// Local QA database only.
import { api, assertSafeDatabase, prismaClient } from './lib.mjs';

assertSafeDatabase();
const base = process.argv.includes('--base') ? process.argv[process.argv.indexOf('--base') + 1] : 'http://localhost:3011';
const a = api(base);
const prisma = prismaClient();
let passed = 0;
const failed = [];
const check = (name, ok, detail = '') => { if (ok) passed += 1; else failed.push(`${name}: ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 240)}`); };
const group = async (name, fn) => { try { await fn(); } catch (e) { failed.push(`${name}: stopped, ${String(e?.message || e).split('\n')[0].slice(0, 200)}`); } };
const del = (url, who) => a.call('DELETE', url, undefined, who);
const stamp = Date.now().toString(36).toUpperCase();
const tag = `QA-RR-${stamp}`;

await Promise.all(['admin', 'custB', 'operator'].map((w) => a.login(w)));

await group('Sales tax rates', async () => {
  // A state code no branch uses, so no real rate is touched.
  const state = 'ZQ';
  await prisma.salesTaxRate.deleteMany({ where: { state } });
  const put = await a.put(`/api/tax-rates/${state}`, { percent: 6.25 });
  check('a manager sets a state rate', put.status === 200 && put.body?.percent === 6.25, put);
  const row = await prisma.salesTaxRate.findUnique({ where: { state } });
  check('the rate is saved as a fraction', Number(row?.rate) === 0.0625, String(row?.rate));
  const again = await a.put(`/api/tax-rates/${state}`, { percent: 7 });
  check('setting it again changes the one row', again.status === 200 && (await prisma.salesTaxRate.count({ where: { state } })) === 1 && again.body?.percent === 7, again);
  check('a rate above 20 percent is refused', (await a.put(`/api/tax-rates/${state}`, { percent: 21 })).status === 400);
  check('an operator cannot set a rate', (await a.put(`/api/tax-rates/${state}`, { percent: 1 }, 'operator')).status === 403);
  const gone = await del(`/api/tax-rates/${state}`);
  check('a manager removes the rate', gone.status === 200 && (await prisma.salesTaxRate.count({ where: { state } })) === 0, gone);
  check('removing it twice says it is not there', (await del(`/api/tax-rates/${state}`)).status === 404);
});

await group('Processing recipes', async () => {
  const code = `QARR${stamp}`.slice(0, 20);
  const made = await a.post('/api/processing-recipes', { code, name: `${tag} saw cut`, operationType: 'CUT', division: 'METALS', setupMinutes: 5, runMinutesPerUnit: 2, thicknessMin: 0, thicknessMax: 4 });
  const id = made.body?.data?.id;
  check('a recipe is added as a draft', made.status === 201 && made.body?.data?.status === 'DRAFT' && !!id, made);
  if (!id) return;
  try {
    check('the same code twice is refused', (await a.post('/api/processing-recipes', { code, name: 'again', operationType: 'CUT' })).status === 409);
    const put = await a.put(`/api/processing-recipes/${id}`, { runMinutesPerUnit: 3.5 });
    check('a change is saved and the version goes up', put.status === 200 && put.body?.data?.runMinutesPerUnit === 3.5 && put.body?.data?.version === 2, put);
    check('a thickness range that is upside down is refused', (await a.put(`/api/processing-recipes/${id}`, { thicknessMin: 9 })).status === 400);
    const act = await a.post(`/api/processing-recipes/${id}/activate`, {});
    check('the recipe is put in use', act.status === 200 && (await prisma.processingRecipe.findUnique({ where: { id } }))?.status === 'ACTIVE', act);
    const off = await del(`/api/processing-recipes/${id}`);
    check('deleting retires the recipe and keeps the row', off.status === 200 && (await prisma.processingRecipe.findUnique({ where: { id } }))?.status === 'DEPRECATED', off);
  } finally { await prisma.processingRecipe.deleteMany({ where: { id } }).catch(() => {}); }
});

await group('Work centers', async () => {
  const like = await prisma.workCenter.findFirst({ where: { isActive: true, type: { not: null } }, select: { locationId: true, type: true } });
  const made = await a.post('/api/v1/work-centers', { code: `QARR-${stamp}`, name: `${tag} saw`, locationId: like.locationId, type: like.type, hourlyRate: 99 });
  const id = made.body?.id;
  check('a work center is added, fields it does not have are ignored', made.status === 201 && !!id && made.body?.location?.id === like.locationId, made);
  if (!id) return;
  try {
    check('the same code twice is refused', (await a.post('/api/v1/work-centers', { code: `QARR-${stamp}`, name: 'again', locationId: like.locationId, type: like.type })).status === 409);
    const patch = await a.patch(`/api/v1/work-centers/${id}`, { name: `${tag} saw two`, capabilities: ['QA cut'] });
    const row = await prisma.workCenter.findUnique({ where: { id } });
    check('a change is saved', patch.status === 200 && row?.name === `${tag} saw two` && row?.capabilities?.[0] === 'QA cut', patch);
    check('a change with nothing in it is refused', (await a.patch(`/api/v1/work-centers/${id}`, {})).status === 400);
    const off = await a.patch(`/api/v1/work-centers/${id}`, { isActive: false });
    check('an idle work center can be switched off', off.status === 200 && (await prisma.workCenter.findUnique({ where: { id } }))?.isActive === false, off);
  } finally { await prisma.workCenter.deleteMany({ where: { id } }).catch(() => {}); }
});

await group('Kinds of work center and divisions', async () => {
  const id = `QARR_${stamp}`;
  const made = await a.post('/api/v1/dispatch/work-center-types', { id, label: `${tag} kind`, divisions: ['METALS'] });
  const kindId = made.body?.data?.id;
  check('a kind of work center is added', made.status === 201 && !!kindId, made);
  if (kindId) {
    try {
      const off = await del(`/api/v1/dispatch/work-center-types/${kindId}`);
      const row = await prisma.workCenterType.findUnique({ where: { id: kindId } });
      check('deleting a kind nothing uses switches it off and keeps the row', off.status === 200 && row?.isActive === false, off);
    } finally { await prisma.workCenterType.deleteMany({ where: { id: kindId } }).catch(() => {}); }
  }
  const used = await prisma.workCenter.findFirst({ where: { isActive: true, type: { not: null } }, select: { type: true } });
  check('a kind that machines use cannot be deleted', (await del(`/api/v1/dispatch/work-center-types/${used.type}`)).status === 409);
  const div = await a.post('/api/v1/dispatch/divisions', { id: `QARR_${stamp}`, label: `${tag} division` });
  const divId = div.body?.data?.id;
  check('a division is added', div.status === 201 && !!divId, div);
  if (divId) await prisma.division.deleteMany({ where: { id: divId } }).catch(() => {});
});

await group('Web store settings and listings', async () => {
  const KEY = 'online.allowedProcesses';
  const before = await prisma.appSetting.findUnique({ where: { key: KEY } });
  try {
    const put = await a.put('/api/admin/online-settings/processes?division=METALS', { codes: ['QA_RR_CUT'] });
    const read = await a.get('/api/admin/online-settings/processes?division=METALS');
    check('the processes the store offers are saved for one division', put.status === 200 && JSON.stringify(read.body?.data) === '["QA_RR_CUT"]', read);
    check('a list that is not a list is refused', (await a.put('/api/admin/online-settings/processes?division=METALS', { codes: 'CUT' })).status === 400);
  } finally {
    if (before) await prisma.appSetting.update({ where: { key: KEY }, data: { value: before.value } });
    else await prisma.appSetting.deleteMany({ where: { key: KEY } });
  }
  const product = await prisma.product.findFirst({ where: { isActive: true }, select: { id: true } });
  const listing = await prisma.storeListing.findUnique({ where: { productId: product.id } }).catch(() => null);
  try {
    const hide = await a.patch(`/api/admin/catalog/${product.id}/visibility`, { visible: false });
    const after = await prisma.storeListing.findUnique({ where: { productId: product.id } });
    check('a product is taken off the store', hide.status === 200 && after?.visible === false, hide);
    const meta = await a.patch(`/api/admin/catalog/${product.id}/metadata`, { featured: true, leadTimeDays: 3, minOrderQty: 2 });
    const after2 = await prisma.storeListing.findUnique({ where: { productId: product.id } });
    check('listing details are saved', meta.status === 200 && after2?.featured === true && Number(after2?.leadTimeDays) === 3 && Number(after2?.minOrderQty) === 2, meta);
    check('a product that is not on file is not found', (await a.patch('/api/admin/catalog/00000000-0000-4000-8000-000000000000/visibility', { visible: true })).status === 404);
    check('a customer login cannot change a listing', (await a.patch(`/api/admin/catalog/${product.id}/visibility`, { visible: true }, 'custB')).status === 403);
  } finally {
    if (listing) { const { productId, id, createdAt, updatedAt, ...rest } = listing; await prisma.storeListing.update({ where: { productId: product.id }, data: rest }).catch(() => {}); }
    else await prisma.storeListing.deleteMany({ where: { productId: product.id } }).catch(() => {});
  }
});

await group('Web orders: hold and reject', async () => {
  const prod = await prisma.product.findFirst({ where: { isActive: true, storeListing: { isNot: null } } }).catch(() => null) || await prisma.product.findFirst({ where: { isActive: true } });
  const place = async () => (await a.post('/api/ecom/checkout/submit', { items: [{ productId: prod.id, quantity: 1, extended: 10, sku: prod.sku }], deliveryMethod: 'PICKUP' }, 'custB')).body?.data?.id;
  const [one, two] = [await place(), await place()];
  check('two web orders are placed for the run', !!one && !!two, `${one} ${two}`);
  if (!one || !two) return;
  const hold = await a.post(`/api/orders/online/${one}/hold`, { reason: `${tag} waiting on the customer` });
  const held = await prisma.onlineOrder.findUnique({ where: { id: one } });
  check('a web order is put on hold with its reason', hold.status === 200 && held?.status === 'HOLD' && held?.holdReason === `${tag} waiting on the customer`, hold);
  const reject = await a.post(`/api/orders/online/${two}/reject`, { reason: `${tag} cannot supply` });
  const rejected = await prisma.onlineOrder.findUnique({ where: { id: two } });
  check('a web order is rejected with its reason and the time', reject.status === 200 && rejected?.status === 'REJECTED' && rejected?.rejectReason === `${tag} cannot supply` && !!rejected?.decidedAt && !rejected?.internalOrderId, reject);
  check('a rejected web order cannot be put on hold', (await a.post(`/api/orders/online/${two}/hold`, {})).status === 409);
  check('a customer login cannot reject a web order', (await a.post(`/api/orders/online/${one}/reject`, {}, 'custB')).status === 403);
  const stillHeld = await a.post(`/api/orders/online/${one}/reject`, { reason: `${tag} closed out` });
  check('an order on hold can still be rejected', stillHeld.status === 200, stillHeld);
});

await group('Jobs through the second address (/api/v1/jobs)', async () => {
  const wc = await prisma.workCenter.findFirst({ where: { isActive: true, type: 'SAW' }, select: { id: true, type: true } }) || await prisma.workCenter.findFirst({ where: { isActive: true }, select: { id: true, type: true } });
  const made = await a.post('/api/v1/jobs', { workCenterId: wc.id, operationType: wc.type, instructions: `${tag} second address` });
  const job = made.body;
  check('a job is made', made.status === 201 && !!job?.id && !!job?.jobNumber, made);
  if (!job?.id) return;
  const edit = await a.patch(`/api/v1/jobs/${job.id}`, { instructions: `${tag} edited`, priority: 2 });
  const row = await prisma.job.findUnique({ where: { id: job.id } });
  check('the job is edited', edit.status === 200 && row?.instructions === `${tag} edited`, edit);
  const put = await a.put(`/api/v1/jobs/${job.id}`, { instructions: `${tag} edited again` });
  check('the older edit address saves too', put.status === 200 && (await prisma.job.findUnique({ where: { id: job.id } }))?.instructions === `${tag} edited again`, put);
  const sched = await a.post(`/api/v1/jobs/${job.id}/status`, { status: 'SCHEDULED' });
  check('the job is scheduled', sched.status === 200 && (await prisma.job.findUnique({ where: { id: job.id } }))?.status === 'SCHEDULED', sched);
  const start = await a.patch(`/api/v1/jobs/${job.id}/status`, { status: 'IN_PROCESS' });
  check('the job is started', start.status === 200 && (await prisma.job.findUnique({ where: { id: job.id } }))?.status === 'IN_PROCESS', start);
  check('skipping straight to shipped is refused', (await a.post(`/api/v1/jobs/${job.id}/status`, { status: 'SHIPPED' })).status >= 400);
  // A new job with a machine starts as SCHEDULED, so only the start is a move.
  const moves = await prisma.auditLog.findMany({ where: { resourceType: 'Job', resourceId: job.id, eventType: 'JOB_STATUS_CHANGED' } });
  const real = (job.status === 'SCHEDULED' ? 0 : 1) + 1;
  check('each move is in the job history, with who made it', moves.length === real && moves.every((m) => !!m.userId) && moves.some((m) => m.details?.to === 'IN_PROCESS'), `${moves.length} record(s), job began as ${job.status}`);

  // Print queue: a tag is queued for the job, then another copy.
  const tagged = await a.post('/api/print-queue/trigger', { jobId: job.id, type: 'DTL_TAG', force: true });
  const printId = tagged.body?.printJobId;
  check('a tag is queued for the job', tagged.status === 200 && !!printId, tagged);
  if (printId) {
    const again = await a.post(`/api/print-queue/${printId}/reprint`, {});
    check('another copy is queued as its own print job', again.status === 200 && !!again.body?.printJob?.id && again.body.printJob.id !== printId, again);
    check('a print job that is not there cannot be copied', (await a.post('/api/print-queue/00000000-0000-4000-8000-000000000000/reprint', {})).status === 404);
  }
});

await group('Jobs through the second address: assign, start, complete', async () => {
  const wc = await prisma.workCenter.findFirst({ where: { isActive: true, type: 'SAW' }, select: { id: true, type: true } }) || await prisma.workCenter.findFirst({ where: { isActive: true }, select: { id: true, type: true } });
  const job = (await a.post('/api/v1/jobs', { workCenterId: wc.id, operationType: wc.type, instructions: `${tag} assign start complete` })).body;
  check('a second job is made', !!job?.id, job);
  if (!job?.id) return;
  const me = await prisma.user.findFirst({ where: { email: 'qa-operator@qa.test' }, select: { id: true } });
  const assign = await a.post(`/api/v1/jobs/${job.id}/assign`, { userId: me.id });
  check('the job is given to a person', assign.status === 200 && (await prisma.job.findUnique({ where: { id: job.id } }))?.assignedToId === me.id, assign);
  check('a person who is not on file cannot be given a job', (await a.post(`/api/v1/jobs/${job.id}/assign`, { userId: '00000000-0000-4000-8000-000000000000' })).status === 400);
  const start = await a.post(`/api/v1/jobs/${job.id}/start`, { note: `${tag} started` });
  const started = await prisma.job.findUnique({ where: { id: job.id } });
  check('the job is started and the start time is kept', start.status === 200 && started?.status === 'IN_PROCESS' && !!started?.actualStart, start);
  check('a started job cannot be started again', (await a.post(`/api/v1/jobs/${job.id}/start`, {})).status >= 400);
  const done = await a.post(`/api/v1/jobs/${job.id}/complete`, { note: `${tag} done` });
  const after = await prisma.job.findUnique({ where: { id: job.id } });
  check('finishing the job moves it on from In Process', done.status === 200 && after?.status !== 'IN_PROCESS' && after?.status !== 'SCHEDULED', { status: done.status, now: after?.status, body: done.body?.error });
});

await group('Shifts', async () => {
  // The fixture database has no operator, so one is added the way the Staff screen adds one, and removed at the end.
  const added = await a.post('/api/staff/operators', { firstName: 'Route', lastName: `Reach ${stamp}` });
  const op = added.body?.data;
  check('an operator is added for the shift', added.status === 201 && !!op?.id, added);
  if (!op?.id) return;
  const day = '2031-03-03';
  const made = await a.post('/api/staff/shifts', { operatorId: op.id, shiftDate: day, startTime: `${day}T07:00:00Z`, endTime: `${day}T15:00:00Z`, notes: tag });
  const id = made.body?.data?.id;
  check('a shift is added', made.status === 201 && !!id && made.body.data.shiftType === 'DAY' && made.body.data.breakMinutes === 30, made);
  if (!id) return;
  try {
    check('a shift with no times is refused', (await a.post('/api/staff/shifts', { operatorId: op.id, shiftDate: day })).status === 400);
    const patch = await a.patch(`/api/staff/shifts/${id}`, { breakMinutes: 45, shiftType: 'NIGHT' });
    const row = await prisma.shift.findUnique({ where: { id } });
    check('the shift is changed', patch.status === 200 && row?.breakMinutes === 45 && row?.shiftType === 'NIGHT', patch);
    const gone = await del(`/api/staff/shifts/${id}`);
    const after = await prisma.shift.findUnique({ where: { id } });
    check('the shift is taken off the schedule', gone.status === 200 && (!after || after.status === 'CANCELLED'), { status: gone.status, after: after?.status });
  } finally { await prisma.shift.deleteMany({ where: { operatorId: op.id } }).catch(() => {}); await prisma.operator.deleteMany({ where: { id: op.id } }).catch(() => {}); }
});

await group('Freight carriers', async () => {
  const code = `QR${stamp}`.slice(0, 12);
  const made = await a.post('/api/shipments/freight/carriers', { name: `${tag} carrier`, code });
  const id = made.body?.id;
  check('a carrier is added', made.status === 201 && !!id, made);
  if (!id) return;
  try {
    const gone = await del(`/api/shipments/freight/carriers/${id}`);
    check('a carrier no shipment used is removed', gone.status === 200 && gone.body?.removed === true && !(await prisma.freightCarrier.findUnique({ where: { id } })), gone);
    check('the removal is in the audit log', (await prisma.auditLog.count({ where: { eventType: 'FREIGHT_CARRIER_REMOVED', resourceId: id } })) === 1);
    check('removing it twice says it is not there', (await del(`/api/shipments/freight/carriers/${id}`)).status === 404);
    const used = await prisma.freightCarrier.findFirst({ where: { shipments: { some: {} } }, select: { id: true } });
    if (used) check('a carrier that shipments used is kept', (await del(`/api/shipments/freight/carriers/${used.id}`)).status === 409);
  } finally { await prisma.freightCarrier.deleteMany({ where: { id } }).catch(() => {}); }
});

await group('Demand suggestions: accepted and dismissed', async () => {
  const ids = [`${tag}-A`, `${tag}-B`];
  await prisma.demandSuggestionEvent.createMany({ data: ids.map((suggestionId) => ({ suggestionId, action: 'SHOWN', type: 'ALT_DATE', savingsAmount: 12, source: 'CSR', branchKey: null })) });
  try {
    const yes = await a.post('/api/demand-shaping/accept', { suggestionId: ids[0] });
    check('an accepted suggestion is recorded', yes.status < 300 && (await prisma.demandSuggestionEvent.count({ where: { suggestionId: ids[0], action: 'ACCEPTED' } })) === 1, yes);
    check('it cannot be answered twice', (await a.post('/api/demand-shaping/dismiss', { suggestionId: ids[0] })).status === 409);
    const no = await a.post('/api/demand-shaping/dismiss', { suggestionId: ids[1], reason: 'customer needs it sooner' });
    const row = await prisma.demandSuggestionEvent.findFirst({ where: { suggestionId: ids[1], action: 'DISMISSED' } });
    check('a dismissed suggestion is recorded with its reason', no.status < 300 && row?.reason === 'customer needs it sooner', no);
    check('a suggestion that was never shown is not found', (await a.post('/api/demand-shaping/accept', { suggestionId: `${tag}-none` })).status === 404);
  } finally { await prisma.demandSuggestionEvent.deleteMany({ where: { suggestionId: { in: ids } } }).catch(() => {}); }
});

await group('Assets', async () => {
  const [type, site] = await Promise.all([prisma.assetType.upsert({ where: { code: 'QA-RR-TYPE' }, update: {}, create: { code: 'QA-RR-TYPE', name: 'QA route reach type', category: 'FORKLIFT' }, select: { id: true } }), prisma.location.findFirst({ where: { isActive: true, isBranch: true }, select: { id: true } })]);
  const made = await a.post('/api/assets', { assetNumber: `QARR-${stamp}`, name: `${tag} forklift`, assetTypeId: type.id, siteId: site.id });
  const id = made.body?.id;
  check('an asset is added', made.status === 201 && !!id, made);
  if (!id) return;
  try {
    check('an asset with no number is refused', (await a.post('/api/assets', { name: 'x', assetTypeId: type.id, siteId: site.id })).status === 400);
    const gone = await del(`/api/assets/${id}`);
    const row = await prisma.asset.findUnique({ where: { id } });
    check('deleting an asset retires it and keeps the row', gone.status === 200 && row?.isActive === false && row?.status === 'DECOMMISSIONED', gone);
  } finally { await prisma.asset.deleteMany({ where: { id } }).catch(() => {}); await prisma.assetType.deleteMany({ where: { code: 'QA-RR-TYPE' } }).catch(() => {}); }
});

await prisma.$disconnect();
console.log(`route-reach: ${passed} passed, ${failed.length} failed`);
for (const f of failed) console.log(`  ✗ ${f}`);
process.exit(failed.length ? 1 : 0);
