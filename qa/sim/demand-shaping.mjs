// Demand-shaping discounts on real orders (2026-12-07, owner's decision D-DS-1). Before this, accepting
// "Save 4%" moved the date and no price changed anywhere, the report counted clicks as savings, the date tip
// showed on every order, the off-peak slot claimed open capacity with nothing checked, and checkout showed
// tips it could not act on. Runs against a QA server and checks every answer against the database.
//   node qa/sim/demand-shaping.mjs [--base http://localhost:3011]
import { prismaClient, api } from './lib.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const BASE = arg('base', 'http://localhost:3011');
const prisma = prismaClient();
const A = api(BASE);
let pass = 0; const failed = [];
const check = (name, ok, detail) => { if (ok) pass++; else failed.push(`${name}${detail !== undefined ? ` — ${detail}` : ''}`); };
const DAY = 86400000;
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const cents = (n) => Math.round(n * 100) / 100;

for (const who of ['admin', 'csr']) await A.login(who);
const sfx = Date.now().toString(36);
const shapingBefore = await prisma.appSetting.findUnique({ where: { key: 'demandShaping.config' } });
const made = { jobs: [], orders: [], tips: [] };

try {
  await prisma.appSetting.deleteMany({ where: { key: 'demandShaping.config' } }); // the shipped defaults
  const loads = (await A.get('/api/demand-shaping/config')).body.data.branches;
  // The branch made busy is one the order clerk sells from.
  const mine = new Set((await A.get('/api/orders/intake/branches', 'csr')).body.data.map((b) => b.id));
  const withMachines = Object.entries(loads).filter(([, b]) => b.machines > 0).sort(([, a], [, b]) => Number(mine.has(b.id)) - Number(mine.has(a.id)));
  const [busyCode, busyBefore] = withMachines[0];
  const [quietCode] = withMachines.find(([k, b]) => k !== busyCode && b.load !== null && b.load < 0.5) || [];

  // Make one branch busy for the next four days: one plan step per machine, four working days each (40 hours),
  // plus one more, so the week is past 80% and the following week stays quiet.
  const job = await prisma.job.create({ data: { jobNumber: `QA-DS-${sfx}`, status: 'SCHEDULED' } });
  made.jobs.push(job.id);
  const plan = await prisma.dispatchJob.create({ data: { jobId: job.id, jobNumber: job.jobNumber, locationId: busyBefore.id } });
  const start = new Date(Date.now() + 3600000);
  for (let i = 0; i <= busyBefore.machines; i++) {
    await prisma.dispatchOperation.create({ data: { dispatchJobId: plan.id, sequence: i + 1, name: `Sim cut ${i}`, requiredWorkCenterType: 'SAW', scheduledStart: start, scheduledEnd: new Date(start.getTime() + 3.9 * DAY) } });
  }
  const busy = (await A.get('/api/demand-shaping/config')).body.data.branches[busyCode];
  check('the branch is busy from its plan', busy.load >= 0.8, `${busy.load}`);
  check('each off-peak window has a load figure from the plan', Array.isArray(busy.windows) && busy.windows.length === 2 && busy.windows.every((w) => w.start && w.load !== undefined), JSON.stringify(busy.windows));

  const tomorrow = iso(Date.now() + DAY);
  const ctx = { branchKey: busyCode, priority: 'STANDARD', division: 'METALS', requestedDate: tomorrow, lines: [{ lineTotal: 1000 }], source: 'CSR' };

  // ── Which tips are offered ──
  const tips = (await A.post('/api/demand-shaping/suggestions', ctx, 'csr')).body.data;
  const dateTip = tips.find((s) => s.type === 'ALT_DATE');
  check('a busy branch is offered a later ship date with a discount', dateTip && dateTip.savingsPct > 0 && dateTip.actionPayload.value > tomorrow, JSON.stringify(tips.map((s) => s.type)));
  const off = tips.find((s) => s.type === 'OFF_PEAK');
  const quietWindow = busy.windows.find((w) => w.load !== null && w.load < 0.8);
  check('an off-peak slot is offered only for a window the plan shows quiet', off ? Boolean(quietWindow) && off.actionPayload.value === quietWindow.start : !quietWindow, `${off?.actionPayload?.value} ${JSON.stringify(busy.windows)}`);
  const shown = await prisma.demandSuggestionEvent.findMany({ where: { suggestionId: { in: tips.map((s) => s.id) }, action: 'SHOWN' } });
  check('every tip shown is logged with what it offered and asked', shown.length === tips.length && shown.every((e) => e.actionField && e.savingsPct !== null), `${shown.length} of ${tips.length}`);
  if (quietCode) {
    const calm = (await A.post('/api/demand-shaping/suggestions', { ...ctx, branchKey: quietCode }, 'csr')).body.data;
    check('a quiet branch with a ship date gets no "ship later" tip (it used to on every order)', !calm.some((s) => s.type === 'ALT_DATE' || s.type === 'OFF_PEAK'), JSON.stringify(calm.map((s) => s.type)));
  }
  const online = (await A.post('/api/demand-shaping/suggestions', { ...ctx, source: 'ECOMMERCE' }, 'csr')).body.data;
  check('online checkout is offered only the branch tip', online.every((s) => s.type === 'ALT_BRANCH'), JSON.stringify(online.map((s) => s.type)));
  const rush = (await A.post('/api/demand-shaping/suggestions', { ...ctx, branchKey: quietCode || busyCode, priority: 'RUSH' }, 'csr')).body.data.find((s) => s.type === 'NON_RUSH');
  check('moving from rush is suggested with no discount (owner\'s decision)', rush && rush.savingsPct === 0 && rush.savingsAmount === 0, JSON.stringify(rush));

  // ── An order that takes the date tip ──
  const customer = await prisma.organization.findFirst({ where: { code: { startsWith: 'QA-C' } }, select: { id: true } });
  const pct = dateTip.savingsPct;
  const line = (over = {}) => ({ description: `Sim bar ${sfx}`, qty: 100, uom: 'LB', unitPrice: 10, ...over });
  const order = { source: 'PHONE', division: 'METALS', location: busyCode, priority: 'STANDARD', customerId: customer.id, status: 'DRAFT' };
  const one = await A.post('/api/orders/intake', { ...order, requestedDate: dateTip.actionPayload.value, lines: [line()], demandShapingTips: [dateTip.id] }, 'csr');
  made.orders.push(one.body?.data?.id);
  const net = cents(1000 * (1 - pct / 100));
  check('the discount comes off the order\'s price', one.status === 201 && one.body.data.subtotal === net && one.body.demandShapingResult?.pct === pct, `${one.status} ${one.body?.data?.subtotal} want ${net}`);
  const saved = await prisma.orderLine.findFirst({ where: { orderId: one.body.data.id } });
  check('the line keeps its price before the discount and the percentage', Number(saved.extendedPrice) === net && Number(saved.priceBeforeDiscount) === 1000 && Number(saved.discountPct) === pct);
  check('the entry screen gets the price before the discount back, so an edit is not discounted twice', one.body.data.lines[0].extPrice === 1000 && one.body.data.lines[0].netPrice === net);
  check('the tax is on the discounted price', Math.abs(one.body.data.totalAmount - one.body.data.subtotal - one.body.data.taxAmount) < 0.011);
  let linked = await prisma.demandSuggestionEvent.findFirst({ where: { suggestionId: dateTip.id, action: 'ACCEPTED' } });
  check('the tip is recorded as taken on this order, with what it saved', linked?.orderId === one.body.data.id && Number(linked.savingsAmount) === cents(1000 - net), JSON.stringify(linked));

  const two = await A.post('/api/orders/intake', { ...order, requestedDate: dateTip.actionPayload.value, lines: [line()], demandShapingTips: [dateTip.id] }, 'csr');
  made.orders.push(two.body?.data?.id);
  check('the same tip cannot discount a second order', two.status === 201 && two.body.data.subtotal === 1000 && two.body.demandShapingResult.refused.some((r) => r.reason === 'on another order'), JSON.stringify(two.body?.demandShapingResult));
  const fake = await A.post('/api/orders/intake', { ...order, requestedDate: dateTip.actionPayload.value, lines: [line()], demandShapingTips: ['ds-made-up'] }, 'csr');
  made.orders.push(fake.body?.data?.id);
  check('a tip the server never showed gives no discount', fake.status === 201 && fake.body.data.subtotal === 1000, `${fake.body?.data?.subtotal}`);

  // ── Editing the order ──
  const id = one.body.data.id;
  const sooner = await A.patch(`/api/orders/intake/${id}`, { requestedDate: tomorrow }, 'csr');
  check('moving the ship date earlier drops the discount', sooner.status === 200 && sooner.body.data.subtotal === 1000 && !sooner.body.data.demandShaping, `${sooner.status} ${sooner.body?.data?.subtotal}`);
  linked = await prisma.demandSuggestionEvent.findFirst({ where: { suggestionId: dateTip.id, action: 'ACCEPTED' } });
  check('the dropped tip no longer counts as taken on the order', linked && linked.orderId === null);
  const back = await A.patch(`/api/orders/intake/${id}`, { requestedDate: dateTip.actionPayload.value, lines: [line()], demandShapingTips: [dateTip.id] }, 'csr');
  check('taking the tip again brings the discount back', back.status === 200 && back.body.data.subtotal === net, `${back.body?.data?.subtotal}`);
  const edit = await A.patch(`/api/orders/intake/${id}`, { lines: back.body.data.lines, notes: 'edited' }, 'csr');
  check('an edit that sends the lines back (order page) keeps one discount, not two', edit.status === 200 && edit.body.data.subtotal === net && edit.body.data.demandShaping?.pct === pct, `${edit.body?.data?.subtotal}`);
  const bigger = await A.patch(`/api/orders/intake/${id}`, { lines: [line({ qty: 200 })] }, 'csr');
  check('changing the lines re-works the discount on the new prices', bigger.body.data.subtotal === cents(2000 * (1 - pct / 100)), `${bigger.body?.data?.subtotal}`);

  // ── The invoice ──
  await prisma.orderLine.updateMany({ where: { orderId: id }, data: { qtyShipped: 200 } });
  const inv = await A.post('/api/invoices', { orderId: id }, 'admin');
  const want = cents(2000 * (1 - pct / 100));
  check('the invoice bills the discounted price and says so', inv.status === 201 && Number(inv.body.subtotal) === want && /less \d+(\.\d+)?% scheduling discount/.test(inv.body.lines?.[0]?.description || ''), `${inv.status} ${inv.body?.subtotal} ${inv.body?.lines?.[0]?.description}`);

  // ── An old tip ──
  const late = tips.find((s) => s.type === 'ALT_DATE' && s.id !== dateTip.id) || tips.find((s) => s.type === 'OFF_PEAK');
  if (late) {
    await prisma.demandSuggestionEvent.updateMany({ where: { suggestionId: late.id, action: 'SHOWN' }, data: { createdAt: new Date(Date.now() - 2 * DAY) } });
    const old = await A.post('/api/orders/intake', { ...order, requestedDate: late.actionPayload.value, lines: [line()], demandShapingTips: [late.id] }, 'csr');
    made.orders.push(old.body?.data?.id);
    check('a tip shown more than a day ago gives no discount', old.body.data.subtotal === 1000 && old.body.demandShapingResult.refused.some((r) => r.reason === 'expired'), JSON.stringify(old.body?.demandShapingResult));
  }

  // ── The report ──
  const clickOnly = tips.find((s) => s.type === 'ALT_BRANCH') || online[0];
  if (clickOnly) await A.post('/api/demand-shaping/accept', { suggestionId: clickOnly.id }, 'csr');
  const report = (await A.get('/api/demand-shaping/analytics?period=LAST_7', 'csr')).body.data;
  const onOrders = await prisma.demandSuggestionEvent.findMany({ where: { action: 'ACCEPTED', orderId: { not: null }, createdAt: { gte: new Date(Date.now() - 7 * DAY) } } });
  const live = new Set((await prisma.order.findMany({ where: { id: { in: onOrders.map((e) => e.orderId) }, status: { not: 'CANCELLED' } }, select: { id: true } })).map((o) => o.id));
  const counted = onOrders.filter((e) => live.has(e.orderId));
  check('the report counts tips taken on saved orders, not clicks', report.period === 'LAST_7' && report.accepted === counted.length, `${report.accepted} vs ${counted.length}`);
  check('the report\'s discounts are what the orders saved', report.totalSavingsAccepted === Math.round(counted.reduce((s, e) => s + Number(e.savingsAmount), 0)), `${report.totalSavingsAccepted}`);
  if (clickOnly) check('a click never saved on an order is counted apart', report.acceptedNotOnOrder >= 1, `${report.acceptedNotOnOrder}`);
} finally {
  await prisma.appSetting.deleteMany({ where: { key: 'demandShaping.config' } });
  if (shapingBefore) await prisma.appSetting.create({ data: { key: 'demandShaping.config', value: shapingBefore.value } });
  for (const jobId of made.jobs) {
    await prisma.dispatchOperation.deleteMany({ where: { dispatchJob: { jobId } } });
    await prisma.dispatchJob.deleteMany({ where: { jobId } });
    await prisma.job.delete({ where: { id: jobId } }).catch(() => {});
  }
  await prisma.$disconnect();
}
console.log(`demand shaping: ${pass} passed, ${failed.length} failed`);
for (const f of failed) console.log(`  FAILED: ${f}`);
process.exit(failed.length ? 1 : 0);
