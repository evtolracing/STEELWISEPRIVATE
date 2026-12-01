#!/usr/bin/env node
// Supplier quality and customer quality, end to end through the API on the QA server.
//
//   supplier        add, change, contact, certificate, approval (and who may not approve)
//   inspection      start from a real receipt, measure, pass; a second one fails, raises a
//                   nonconformance and puts the stock item on hold through the existing hold
//   nonconformance  disposition (the hold follows it), close
//   SCAR            draft, issue, response, D1 to D8 in order, effectiveness, close
//   scorecard       worked out from the records; every stored score equals scoreOf() of its own numbers
//   claim           enter against a shipped order, trace to the heat, decide, open a return through
//                   the returns route, close
//   CAR             open from the claim, root cause at the mill raises a supplier SCAR, verify, close
//
//   node qa/sim/api-supplier-quality.mjs --api http://localhost:3477
// The QA database must hold receipts from suppliers (the working inventory, or the data pack).
import { scoreOf } from '../../src/backend/src/lib/supplierQualityRules.js';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const API = arg('api', 'http://localhost:3011');
const PASSWORD = 'qa-password-1';
let pass = 0; let fail = 0;
const ok = (name, cond, detail = '') => { if (cond) pass += 1; else { fail += 1; console.log(`  FAILED: ${name}${detail ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`); } };

async function login(email) {
  const r = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) });
  const j = await r.json();
  if (!j.token) throw new Error(`sign-in failed for ${email}`);
  return j.token;
}
const caller = (token) => async (method, path, body) => {
  const r = await fetch(`${API}/api${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const run = Date.now().toString(36).toUpperCase();
const SQ = '/supplier-quality'; const CQ = '/customer-quality';

const admin = caller(await login('qa-admin@qa.test'));
const csr = caller(await login('qa-csr@qa.test'));
const operator = caller(await login('qa-operator@qa.test'));

// ── Supplier ────────────────────────────────────────────────────────────────────────────────────
console.log('Supplier');
let r = await admin('POST', `${SQ}/suppliers`, { name: `Lakeshore Plate & Bar ${run}`, type: 'DISTRIBUTOR', city: 'Toledo', state: 'OH', commodities: 'Plate, bar', riskLevel: 'LOW' });
ok('a supplier is added', r.status === 201 && r.body.id, r.body);
const supplierId = r.body.id;
r = await admin('GET', '/purchase-orders/suppliers');
ok('the new supplier is the one purchase orders choose from', r.body.some((s) => s.id === supplierId));
r = await admin('POST', `${SQ}/suppliers`, { name: 'No type' });
ok('a supplier with no type is refused', r.status === 400, r.body);
r = await admin('PUT', `${SQ}/suppliers/${supplierId}`, { phone: '419-555-0142', nextAuditDate: '2027-03-15', notes: 'Stocking distributor for A36 plate' });
ok('its details are saved', r.status === 200, r.body);
r = await admin('POST', `${SQ}/suppliers/${supplierId}/contacts`, { name: 'Dana Whitfield', title: 'Quality Manager', department: 'QUALITY', email: 'dwhitfield@lakeshoreplate.com', isPrimary: true });
ok('a contact is added', r.status === 201, r.body);
const contactId = r.body.id;
r = await admin('PUT', `${SQ}/contacts/${contactId}`, { phone: '419-555-0199' });
ok('the contact is changed', r.status === 200 && r.body.phone === '419-555-0199', r.body);
r = await admin('POST', `${SQ}/suppliers/${supplierId}/certifications`, { certType: 'ISO 9001:2015', certNumber: `Q-${run}`, issuedBy: 'SRI Quality System Registrar', issueDate: '2024-02-01', expiryDate: '2027-01-15' });
ok('a certificate is added and flagged as expiring', r.status === 201 && r.body.state === 'EXPIRING', r.body);
r = await admin('POST', `${SQ}/suppliers/${supplierId}/certifications`, { certType: 'ISO 9001', issueDate: '2026-02-01', expiryDate: '2025-02-01' });
ok('a certificate that expires before it was issued is refused', r.status === 400, r.body);
r = await admin('POST', `${SQ}/suppliers/${supplierId}/approval`, { status: 'CONDITIONAL' });
ok('a conditional approval with no condition is refused', r.status === 409, r.body);
r = await admin('POST', `${SQ}/suppliers/${supplierId}/approval`, { status: 'CONDITIONAL', reason: 'First three lots inspected in full' });
ok('the supplier is approved with conditions', r.status === 200 && r.body.approvalStatus === 'CONDITIONAL', r.body);
r = await admin('POST', `${SQ}/suppliers/${supplierId}/approval`, { status: 'APPROVED' });
ok('and then approved', r.status === 200 && r.body.approvalStatus === 'APPROVED', r.body);
r = await admin('GET', `${SQ}/suppliers/${supplierId}`);
ok('its record shows the contact, the certificate and both approval changes', r.body.contacts?.length === 1 && r.body.certifications?.length === 1 && r.body.approvalHistory?.length === 2 && r.body.profile?.approvalStatus === 'APPROVED', { c: r.body.contacts?.length, h: r.body.approvalHistory?.length });
r = await csr('POST', `${SQ}/suppliers/${supplierId}/approval`, { status: 'DISQUALIFIED', reason: 'A sales login must not do this' });
ok('a sales login cannot change an approval', r.status === 403, r.body);
r = await csr('POST', `${SQ}/suppliers`, { name: 'Should not save', type: 'MILL' });
ok('a sales login cannot add a supplier', r.status === 403, r.body);
r = await csr('GET', `${SQ}/suppliers?search=Lakeshore`);
ok('a sales login can read suppliers', r.status === 200 && r.body.data.length >= 1, r.status);

// ── Inspection: pass ────────────────────────────────────────────────────────────────────────────
console.log('Incoming inspection');
r = await admin('GET', `${SQ}/receipts?days=400&state=AWAITING&limit=60`);
ok('receipts awaiting inspection are listed from the receiving data', r.status === 200 && r.body.data.length >= 2 && r.body.meta.counts.AWAITING >= 2, { n: r.body.data?.length, status: r.status });
const usable = (r.body.data || []).filter((x) => x.itemStatus === 'AVAILABLE' && x.thicknessIn > 0 && x.unit === 'LB');
if (usable.length < 2) { console.log('This QA database has fewer than two free receipts from suppliers; the rest cannot run.'); process.exit(1); }
const [first, second] = usable;
r = await operator('POST', `${SQ}/inspections`, { receiptMovementId: first.id });
ok('a saw operator cannot start an inspection', r.status === 403, r.body);
r = await admin('POST', `${SQ}/inspections`, { receiptMovementId: first.id, samplingPlan: 'AQL_1_0', lotPieces: 40 });
ok('an inspection is started for a receipt', r.status === 201 && /^IQC-\d{6}$/.test(r.body.inspectionNumber) && r.body.sampleSize === 13 && r.body.status === 'PENDING', r.body);
const insp1 = r.body;
ok('its plan has the sizes and the look-overs, and is not ready', insp1.measurements.some((m) => m.key === 'thicknessIn') && insp1.measurements.filter((m) => m.kind === 'VISUAL').length === 3 && insp1.verdict.ready === false);
r = await admin('POST', `${SQ}/inspections`, { receiptMovementId: first.id });
ok('a receipt is inspected once', r.status === 409, r.body);
r = await admin('POST', `${SQ}/inspections/${insp1.id}/complete`, {});
ok('an inspection with nothing entered cannot be finished', r.status === 409 && Array.isArray(r.body.missing), r.body);
const within = (m) => (m.kind === 'VISUAL' ? 'PASS' : m.nominal ?? m.measured ?? m.min ?? m.max);
const good = (insp) => Object.fromEntries(insp.measurements.filter((m) => m.kind === 'DIMENSION' || m.kind === 'VISUAL').map((m) => [m.key, within(m)]));
r = await admin('PUT', `${SQ}/inspections/${insp1.id}`, { measured: good(insp1), mtrChecked: true, mtrMatches: true, mtrNotes: 'Heat number and chemistry agree with the certificate', notes: 'Clean surface' });
ok('measurements are saved and the inspection is in progress', r.status === 200 && r.body.status === 'IN_PROGRESS' && r.body.verdict.ready && r.body.verdict.result === 'PASSED', r.body.verdict);
r = await admin('PUT', `${SQ}/inspections/${insp1.id}`, { measured: { thicknessIn: 0.5 }, measurements: [{ key: 'thicknessIn', min: 0, max: 99 }] });
const limits = r.body.measurements?.find((m) => m.key === 'thicknessIn');
ok('limits cannot be changed by the sender', limits && limits.min === insp1.measurements.find((m) => m.key === 'thicknessIn').min);
await admin('PUT', `${SQ}/inspections/${insp1.id}`, { measured: good(insp1) });
r = await admin('POST', `${SQ}/inspections/${insp1.id}/complete`, {});
ok('the inspection passes', r.status === 200 && r.body.status === 'PASSED' && r.body.inspectedAt && r.body.nonconformances.length === 0, r.body);
r = await admin('PUT', `${SQ}/inspections/${insp1.id}`, { notes: 'after the fact' });
ok('a finished inspection cannot be changed', r.status === 409, r.body);

// ── Inspection: fail -> nonconformance -> hold ──────────────────────────────────────────────────
r = await admin('POST', `${SQ}/inspections`, { receiptMovementId: second.id, samplingPlan: 'FULL', lotPieces: 3 });
const insp2 = r.body;
ok('a second inspection is started', r.status === 201 && insp2.sampleSize === 3, r.body);
const thick = insp2.measurements.find((m) => m.key === 'thicknessIn');
r = await admin('PUT', `${SQ}/inspections/${insp2.id}`, { measured: { ...good(insp2), thicknessIn: Math.round(thick.min * 0.9 * 10000) / 10000 }, mtrChecked: true, mtrMatches: true });
ok('an undersize thickness makes the verdict FAILED', r.body.verdict?.result === 'FAILED' && r.body.verdict.failures[0].key === 'thicknessIn', r.body.verdict);
r = await admin('GET', `/coils/${second.coilId}`);
const before = r.body;
r = await admin('POST', `${SQ}/inspections/${insp2.id}/complete`, {});
ok('the inspection fails and raises a nonconformance', r.status === 200 && r.body.status === 'FAILED' && r.body.nonconformances.length === 1, r.body);
const sncId = r.body.nonconformances[0]?.id;
r = await admin('GET', `${SQ}/nonconformances/${sncId}`);
const snc = r.body;
ok('the nonconformance names the defect, the quantity and the hold', /^SNC-\d{6}$/.test(snc.sncNumber) && snc.defectType === 'DIMENSIONAL' && snc.qtyAffected === second.qty && snc.status === 'OPEN' && snc.hold?.status === 'ACTIVE' && snc.inspection?.id === insp2.id, snc);
r = await admin('GET', `/coils/${second.coilId}`);
ok('the stock item is on hold through the existing hold', r.body.status === 'HOLD' && r.body.holdCode === 'QUALITY' && before.status === 'AVAILABLE', { status: r.body.status, holdCode: r.body.holdCode });
r = await admin('GET', `${SQ}/receipts?days=400&state=FAILED&search=${encodeURIComponent(second.coilNumber)}`);
ok('the receipt now shows as failed', r.body.data?.[0]?.inspectionNumber === insp2.inspectionNumber, r.body.data?.[0]);

// ── Nonconformance ──────────────────────────────────────────────────────────────────────────────
console.log('Nonconformance');
r = await admin('POST', `${SQ}/nonconformances/${sncId}/close`, {});
ok('a nonconformance cannot be closed before its disposition', r.status === 409, r.body);
r = await admin('POST', `${SQ}/nonconformances/${sncId}/disposition`, { disposition: 'RETURN_TO_VENDOR', notes: 'no' });
ok('a disposition needs a reason', r.status === 409, r.body);
r = await admin('POST', `${SQ}/nonconformances/${sncId}/disposition`, { disposition: 'RETURN_TO_VENDOR', notes: 'Mill agreed to take the lot back, RGA to follow' });
ok('return to vendor is recorded and the item stays on hold', r.status === 200 && r.body.disposition === 'RETURN_TO_VENDOR' && r.body.status === 'DISPOSITIONED' && r.body.hold.status === 'ACTIVE' && r.body.hold.disposition === 'RETURN' && r.body.item.status === 'HOLD', r.body);
r = await admin('POST', `${SQ}/nonconformances/${sncId}/disposition`, { disposition: 'USE_AS_IS', notes: 'Customer accepted the thickness on a signed deviation' });
ok('changing it to use as is releases the hold', r.status === 200 && r.body.disposition === 'USE_AS_IS' && r.body.hold.status === 'RELEASED' && r.body.item.status !== 'HOLD', r.body);
r = await admin('GET', `/coils/${second.coilId}`);
ok('the stock item is available again with its quantity', r.body.status === before.status && Number(r.body.inventory?.qtyAvailable ?? -1) === Number(before.inventory?.qtyAvailable ?? -2), { status: r.body.status, a: r.body.inventory?.qtyAvailable, b: before.inventory?.qtyAvailable });
r = await admin('POST', `${SQ}/nonconformances`, { coilNumber: first.coilNumber, defectType: 'SURFACE', severity: 'MINOR', description: 'Light rust bloom along one edge found at put-away', qtyAffected: 120, unit: 'LB', costImpact: 85.5 });
ok('a nonconformance can be raised by hand against a stock item, with its supplier taken from the heat', r.status === 201 && r.body.supplier?.id === first.supplierId && r.body.hold?.status === 'ACTIVE', r.body);
const snc2 = r.body;
r = await admin('POST', `${SQ}/nonconformances/${snc2.id}/disposition`, { disposition: 'REWORK', notes: 'Wire brush and re-oil the edge' });
ok('rework keeps the hold', r.body.hold?.status === 'ACTIVE' && r.body.item?.status === 'HOLD', r.body);
r = await admin('POST', `${SQ}/nonconformances/${snc2.id}/close`, {});
ok('closing a reworked nonconformance releases the hold', r.status === 200 && r.body.status === 'CLOSED' && r.body.hold.status === 'RELEASED' && r.body.item.status !== 'HOLD', r.body);
r = await admin('POST', `${SQ}/nonconformances/${snc2.id}/disposition`, { disposition: 'SCRAP', notes: 'Trying to change a closed record' });
ok('a closed nonconformance cannot be changed', r.status === 409, r.body);

// ── SCAR ────────────────────────────────────────────────────────────────────────────────────────
console.log('SCAR');
r = await admin('POST', `${SQ}/scars`, { nonconformanceId: sncId });
ok('a SCAR is drafted from the nonconformance', r.status === 201 && /^SCAR-\d{6}$/.test(r.body.scarNumber) && r.body.status === 'DRAFT' && r.body.steps.length === 8 && r.body.supplier.id === snc.supplier.id, r.body);
const scar = r.body;
r = await admin('POST', `${SQ}/scars`, { nonconformanceId: sncId });
ok('a nonconformance gets one SCAR', r.status === 409, r.body);
r = await admin('POST', `${SQ}/scars/${scar.id}/steps/1/complete`, { summary: 'Quality manager and the mill metallurgist' });
ok('steps cannot be signed off before the SCAR is issued', r.status === 409 && /Issue/.test(r.body.error), r.body);
r = await admin('POST', `${SQ}/scars/${scar.id}/issue`, {});
ok('the SCAR is issued with a response due date', r.status === 200 && r.body.status === 'ISSUED' && r.body.responseDueDate && r.body.steps[0].dueDate, r.body);
r = await admin('POST', `${SQ}/scars/${scar.id}/steps/2/complete`, { summary: 'Skipping the team step' });
ok('D2 cannot be signed off before D1', r.status === 409 && /D1/.test(r.body.error), r.body);
for (const [n, s] of [[1, 'Quality manager here, metallurgist and rolling supervisor at the mill'], [2, 'Thickness under the ordered minimum on the full lot'], [3, 'Remaining stock from the heat measured and segregated']]) {
  r = await admin('POST', `${SQ}/scars/${scar.id}/steps/${n}/complete`, { summary: s });
  ok(`D${n} is signed off`, r.status === 200 && r.body.stepsDone === n, r.body);
}
r = await admin('POST', `${SQ}/scars/${scar.id}/steps/4/complete`, { summary: 'Root cause without the supplier' });
ok('the root cause waits for the supplier\'s response', r.status === 409 && /response/.test(r.body.error), r.body);
r = await admin('POST', `${SQ}/scars/${scar.id}/response`, { response: 'Gauge control drifted after a work roll change; affected coils identified.', contactName: 'Dana Whitfield' });
ok('the supplier\'s response is recorded', r.status === 200 && r.body.status === 'RESPONDED' && r.body.respondedOnTime === true, r.body);
for (const [n, s] of [[4, 'Automatic gauge control not re-zeroed after the roll change'], [5, 'Re-zero added to the roll change checklist with a sign-off'], [6, 'Checklist in use since the 12th; three heats measured in size']]) {
  r = await admin('POST', `${SQ}/scars/${scar.id}/steps/${n}/complete`, { summary: s });
  ok(`D${n} is signed off`, r.status === 200 && r.body.stepsDone === n, r.body);
}
ok('with the action in place the SCAR waits for its effectiveness check', r.body.status === 'VERIFYING' && r.body.effectivenessDueDate, r.body.status);
r = await admin('POST', `${SQ}/scars/${scar.id}/close`, {});
ok('it cannot be closed with steps open', r.status === 409 && /D7/.test(r.body.error), r.body);
r = await admin('POST', `${SQ}/scars/${scar.id}/effectiveness`, { result: 'NOT_EFFECTIVE', notes: 'Next lot was still under size on one coil' });
ok('a failed check sends it back to the root cause', r.status === 200 && r.body.status === 'RESPONDED' && r.body.stepsDone === 3 && r.body.effectivenessResult === 'NOT_EFFECTIVE', r.body);
for (const [n, s] of [[4, 'Gauge head calibration was also overdue'], [5, 'Calibration put on the weekly maintenance round'], [6, 'Calibrated and verified on five heats'], [7, 'Work instruction and operator training updated'], [8, 'Results reviewed with the mill; team thanked']]) {
  r = await admin('POST', `${SQ}/scars/${scar.id}/steps/${n}/complete`, { summary: s });
  ok(`D${n} is signed off again`, r.status === 200 && r.body.stepsDone === n, r.body);
}
r = await admin('POST', `${SQ}/scars/${scar.id}/close`, {});
ok('it cannot be closed while the last check says not effective', r.status === 409 && /effectiveness/.test(r.body.error), r.body);
r = await admin('POST', `${SQ}/scars/${scar.id}/effectiveness`, { result: 'EFFECTIVE', notes: 'Five consecutive lots inspected in full, all in size' });
ok('the check is recorded as effective', r.status === 200 && r.body.effectivenessResult === 'EFFECTIVE', r.body);
r = await admin('POST', `${SQ}/scars/${scar.id}/close`, {});
ok('the SCAR is closed', r.status === 200 && r.body.status === 'CLOSED' && r.body.closedAt, r.body);
r = await admin('POST', `${SQ}/scars/${scar.id}/steps/8/reopen`, {});
ok('a closed SCAR stays closed', r.status === 409, r.body);
r = await admin('POST', `${SQ}/scars`, { supplierId, title: 'Late certificates', problemStatement: 'Mill certificates arrive days after the material', severity: 'MINOR' });
const scar2 = r.body;
r = await admin('POST', `${SQ}/scars/${scar2.id}/cancel`, { reason: 'Raised against the wrong supplier' });
ok('a SCAR can be raised with no nonconformance, and cancelled with a reason', r.status === 200 && r.body.status === 'CANCELLED', r.body);

// ── Scorecards ──────────────────────────────────────────────────────────────────────────────────
console.log('Scorecards');
r = await admin('POST', `${SQ}/scorecards/compute`, {});
ok('scorecards are worked out for the last three months', r.status === 200 && r.body.scorecards > 0, r.body);
r = await csr('POST', `${SQ}/scorecards/compute`, {});
ok('a sales login cannot work them out', r.status === 403, r.body);
const thisMonth = new Date().toISOString().slice(0, 7);
r = await admin('GET', `${SQ}/scorecards?month=${thisMonth}`);
const cards = r.body.data || [];
ok('this month has scorecards, best first', cards.length > 0 && cards.every((c, i) => i === 0 || cards[i - 1].weightedScore >= c.weightedScore), cards.length);
let agree = 0; const wrong = [];
for (const month of r.body.meta.months.slice(0, 3)) {
  for (const c of (await admin('GET', `${SQ}/scorecards?month=${month}`)).body.data) {
    const s = scoreOf({ qtyReceivedLb: c.qtyReceivedLb, qtyRejectedLb: c.qtyRejectedLb, lotsInspected: c.lotsInspected, lotsRejected: c.lotsRejected, deliveries: c.deliveries, onTimeDeliveries: c.onTimeDeliveries, scarsDue: c.scarsDue, scarsOnTime: c.scarsOnTime });
    const near = (a, b) => (a == null && b == null) || (a != null && b != null && Math.abs(a - b) <= 0.011);
    if (s && near(s.weightedScore, c.weightedScore) && near(s.ppm, c.ppm) && near(s.qualityScore, c.qualityScore) && near(s.onTimePct, c.onTimePct) && near(s.scarResponsePct, c.scarResponsePct) && (s.grade === c.grade || Math.abs(s.weightedScore - c.weightedScore) > 0)) agree += 1;
    else wrong.push({ month, supplier: c.supplier?.code, stored: c.weightedScore, worked: s?.weightedScore });
  }
}
ok('every stored scorecard equals scoreOf() of its own numbers', agree > 0 && wrong.length === 0, wrong.slice(0, 3));
const mine = cards.find((c) => c.supplier?.id === snc.supplier.id);
ok('the supplier of the failed lot has a rejected lot and rejected weight this month', mine && mine.lotsRejected >= 1 && mine.qtyRejectedLb >= second.qty - 0.01, mine);
r = await admin('GET', `${SQ}/scorecards/supplier/${snc.supplier.id}`);
ok('a supplier\'s scorecards read month by month', r.status === 200 && r.body.data.length >= 1, r.body);
r = await admin('POST', `${SQ}/scorecards/compute`, { from: '2030-01', to: '2030-02' });
ok('a month that has not started has no scorecard', r.status === 400, r.body);

// ── Customer claim ──────────────────────────────────────────────────────────────────────────────
console.log('Customer claim');
// A sales login enters claims for the orders its branch can see; orders with no branch are seen by an all-branch login.
const shippedOrders = async (who) => { const x = await who('GET', '/orders?orderType=SO&limit=200'); return (Array.isArray(x.body) ? x.body : x.body.data || []).filter((o) => ['COMPLETE', 'PARTIAL'].includes(o.status)); };
let orders = await shippedOrders(csr);
const entry = orders.length ? csr : admin;
if (!orders.length) { orders = await shippedOrders(admin); console.log('  note: the sales login sees no shipped order in its branch, so the claim is entered by the all-branch login'); }
let traced = null; let returnable = null;
// An order with item-level shipping records is preferred; orders shipped before those records still take a claim,
// and the stock item is then named by its number.
for (const wantItems of [true, false]) {
  for (const o of orders) {
    const t = await entry('GET', `${CQ}/trace?orderNumber=${encodeURIComponent(o.orderNumber)}`);
    if (t.status !== 200 || (wantItems && !t.body.items.length)) continue;
    const e = await admin('GET', `/returns/eligible?orderNumber=${encodeURIComponent(o.orderNumber)}`);
    const line = (e.body.lines || []).find((l) => l.returnable > 0);
    if (line) { traced = t.body; returnable = line; break; }
  }
  if (traced) break;
}
ok('a shipped sales order is traced to its customer, shipments and invoices', traced && traced.customer?.id && traced.order?.id, traced ? '' : 'no shipped order in this QA database');
if (!traced) { console.log('This QA database has no shipped sales order with a returnable line; the rest cannot run.'); process.exit(1); }
const itemLevel = traced.items.length > 0;
if (!itemLevel) console.log('  note: no order here has item-level shipping records, so the stock item is named by number (NOT VERIFIED: refusal of an item that shipped on another order)');
r = await admin('GET', `${CQ}/trace?orderNumber=NOT-AN-ORDER`);
ok('an unknown order number is answered with 404', r.status === 404, r.body);
r = await operator('POST', `${CQ}/claims`, { customerId: traced?.customer.id, defectType: 'SURFACE', description: 'Should not be saved by an operator', qtyAffected: 1 });
ok('a saw operator cannot enter a claim', r.status === 403, r.body);
const item = itemLevel ? traced.items[0] : { id: second.coilId, heat: null, mill: { id: snc.supplier.id } };
r = await entry('POST', `${CQ}/claims`, { orderId: traced.order.id, invoiceId: traced.invoices[0]?.id, shipmentId: traced.shipments[0]?.id, ...(itemLevel ? { coilId: item.id } : { coilNumber: second.coilNumber }), defectType: 'DIMENSIONAL', description: 'Customer measured the plate under the ordered thickness on receipt', qtyAffected: 1, unit: returnable.unit, claimedAmount: 1250, priority: 'HIGH', contactName: 'Marcus Reyes', contactEmail: 'mreyes@reyesfab.com' });
ok('a claim is entered against the order', r.status === 201 && /^CLM-\d{6}$/.test(r.body.claimNumber) && r.body.status === 'TRIAGE' && r.body.customer.id === traced.customer.id && r.body.item?.id === item.id && (item.heat ? r.body.heat?.id === item.heat.id : true), r.body);
const claim = r.body;
r = await entry('POST', `${CQ}/claims`, { orderId: traced.order.id, coilId: first.coilId, defectType: 'SURFACE', description: 'A stock item that never shipped on this order', qtyAffected: 1 });
if (itemLevel) ok('a stock item that did not ship on the order is refused', r.status === 400, r.body);
else if (r.status === 201) await admin('POST', `${CQ}/claims/${r.body.id}/decision`, { decision: 'REJECTED', notes: 'Entered against the wrong stock item' });
r = await entry('POST', `${CQ}/claims`, { customerId: traced.customer.id, heatNumber: 'NO-SUCH-HEAT-0000', defectType: 'SURFACE', description: 'A heat that is not on file', qtyAffected: 1 });
ok('a heat number that is not on file is refused', r.status === 400, r.body);
r = await entry('POST', `${CQ}/claims/${claim.id}/status`, { status: 'INVESTIGATING', notes: 'Asked the customer for micrometer readings' });
ok('the claim moves to investigating', r.status === 200 && r.body.status === 'INVESTIGATING', r.body);
r = await entry('PUT', `${CQ}/claims/${claim.id}`, { investigationNotes: 'Readings received: 0.238 to 0.241', claimedAmount: 1400 });
ok('it can be changed while it is open', r.status === 200 && r.body.claimedAmount === 1400, r.body);
r = await csr('POST', `${CQ}/claims/${claim.id}/decision`, { decision: 'ACCEPTED', approvedAmount: 1400, notes: 'Confirmed under size' });
ok('a sales login cannot accept a claim', r.status === 403, r.body);
r = await entry('POST', `${CQ}/claims/${claim.id}/status`, { status: 'ACCEPTED', approvedAmount: 1400, notes: 'Trying the other door' });
ok('and not through the status step either', r.status === 400, r.body);
r = await admin('POST', `${CQ}/claims/${claim.id}/return`, { lines: [{ orderLineId: returnable.orderLineId, quantity: 1 }] });
ok('a return cannot be opened before the claim is accepted', r.status === 409, r.body);
r = await admin('POST', `${CQ}/claims/${claim.id}/decision`, { decision: 'ACCEPTED', approvedAmount: 2000, notes: 'Confirmed under size on the retained sample' });
ok('more than was claimed cannot be approved', r.status === 409, r.body);
r = await admin('POST', `${CQ}/claims/${claim.id}/decision`, { decision: 'ACCEPTED', approvedAmount: 1400, notes: 'Confirmed under size on the retained sample' });
ok('the claim is accepted', r.status === 200 && r.body.status === 'ACCEPTED' && r.body.approvedAmount === 1400 && r.body.decisionBy, r.body);
r = await admin('PUT', `${CQ}/claims/${claim.id}`, { claimedAmount: 9999 });
ok('a decided claim keeps what was decided on', r.status === 409, r.body);
r = await admin('GET', `${CQ}/claims/${claim.id}/returnable`);
ok('what can come back is read from the returns route', r.status === 200 && r.body.lines?.some((l) => l.orderLineId === returnable.orderLineId && l.returnable === returnable.returnable), r.body);
const returnsBefore = (await admin('GET', `/returns?orderId=${traced.order.id}`)).body.meta.total;
r = await admin('POST', `${CQ}/claims/${claim.id}/return`, { lines: [{ orderLineId: returnable.orderLineId, quantity: returnable.returnable + 1000 }] });
ok('the returns route\'s own rule refuses more than shipped, and the claim is left without a return', r.status === 409 && /can be returned/.test(r.body.error), r.body);
r = await admin('POST', `${CQ}/claims/${claim.id}/return`, { lines: [{ orderLineId: returnable.orderLineId, quantity: Math.min(1, returnable.returnable), disposition: 'INSPECT' }] });
ok('a return is opened for the accepted claim', r.status === 201 && /^RMA-/.test(r.body.return?.returnNumber) && r.body.claim.return?.id === r.body.return.id, r.body);
const rma = r.body.return;
r = await admin('GET', `/returns/${rma?.id}`);
ok('it is a real return on the Returns screen, against the same order, naming the claim', r.status === 200 && r.body.originalOrder?.id === traced.order.id && r.body.reason.includes(claim.claimNumber) && r.body.status === 'PENDING', r.body);
ok('exactly one return was made', (await admin('GET', `/returns?orderId=${traced.order.id}`)).body.meta.total === returnsBefore + 1);
r = await admin('POST', `${CQ}/claims/${claim.id}/return`, { lines: [{ orderLineId: returnable.orderLineId, quantity: 1 }] });
ok('a claim gets one return', r.status === 409, r.body);
r = await admin('POST', `${CQ}/claims/${claim.id}/status`, { status: 'INVESTIGATING', notes: 'Reopening after the return was opened' });
ok('a decision with a return on it cannot be reopened', r.status === 409, r.body);

// ── CAR ─────────────────────────────────────────────────────────────────────────────────────────
console.log('Corrective action');
r = await entry('POST', `${CQ}/cars`, { title: 'No claim chosen', problemStatement: 'A corrective action for a claim needs the claim' });
ok('a CAR for a claim needs the claim', r.status === 400, r.body);
r = await entry('POST', `${CQ}/cars`, { title: 'Plate shipped under thickness', problemStatement: 'Plate from one heat shipped under the ordered thickness', claimIds: [claim.id] });
ok('a CAR is opened from the claim', r.status === 201 && /^CAR-\d{6}$/.test(r.body.carNumber) && r.body.status === 'OPEN' && r.body.claims[0].id === claim.id && r.body.steps.length === 8 && r.body.dueDate, r.body);
const car = r.body;
r = await admin('POST', `${CQ}/cars/${car.id}/scar`, {});
ok('a supplier SCAR is not raised until the root cause is the mill', r.status === 409, r.body);
r = await admin('POST', `${CQ}/cars/${car.id}/actions`, { description: 'Measure every plate of the heat still in stock', actionType: 'CONTAINMENT', dueDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) });
ok('an action is added', r.status === 201 && r.body.actions.length === 1, r.body);
const actionId = r.body.actions[0].id;
for (const [n, s] of [[1, 'Quality manager, inside sales and the receiving lead'], [2, 'One plate measured 0.238 against 0.250 ordered']]) r = await admin('POST', `${CQ}/cars/${car.id}/steps/${n}/complete`, { summary: s });
ok('D1 and D2 are signed off and the CAR is in progress', r.body.stepsDone === 2 && r.body.status === 'IN_PROGRESS', r.body);
r = await admin('POST', `${CQ}/cars/${car.id}/steps/3/complete`, { summary: 'Stock from the heat put on hold' });
ok('D3 needs the containment written down', r.status === 409 && /containment/.test(r.body.error), r.body);
r = await admin('PUT', `${CQ}/cars/${car.id}`, { containment: 'All plate from the heat on hold and measured', rootCauseCategory: 'MILL', rootCause: 'Plate rolled under gauge at the mill and not caught at receiving' });
ok('containment and a root cause at the mill are recorded', r.status === 200 && r.body.rootCauseCategory === 'MILL', r.body);
r = await admin('POST', `${CQ}/cars/${car.id}/scar`, item.mill ? {} : { supplierId });
ok('a supplier SCAR is raised from the CAR, for the mill of the claim\'s heat', r.status === 201 && r.body.scar?.status === 'DRAFT' && (item.mill ? r.body.scar.supplier.id === item.mill.id : true), r.body);
const raised = r.body.scar;
r = await admin('GET', `${SQ}/scars/${raised.id}`);
ok('the SCAR is on the supplier quality screen and names the CAR', r.status === 200 && r.body.cars[0]?.id === car.id && r.body.title.includes(car.carNumber), r.body);
r = await admin('POST', `${CQ}/cars/${car.id}/scar`, {});
ok('a CAR raises one SCAR', r.status === 409, r.body);
r = await admin('PUT', `${CQ}/cars/${car.id}`, { rootCauseCategory: 'HANDLING' });
ok('with a SCAR raised the root cause stays with the mill', r.status === 409, r.body);
for (const [n, s] of [[3, 'Stock from the heat held and measured'], [4, 'Mill rolled under gauge; receiving check was a tape, not a micrometer'], [5, 'Micrometer check added to receiving for plate'], [6, 'Receiving instruction updated and in use']]) r = await admin('POST', `${CQ}/cars/${car.id}/steps/${n}/complete`, { summary: s });
ok('through D6 the CAR is in verification', r.body.stepsDone === 6 && r.body.status === 'VERIFICATION', r.body);
r = await admin('POST', `${CQ}/cars/${car.id}/verification`, { result: 'EFFECTIVE', notes: 'Ten plate receipts checked with a micrometer, all in size' });
ok('the verification is recorded', r.status === 200 && r.body.verificationResult === 'EFFECTIVE' && r.body.verifiedBy, r.body);
for (const [n, s] of [[7, 'Receiving procedure and training record updated'], [8, 'Reviewed with sales and the customer; closed']]) r = await admin('POST', `${CQ}/cars/${car.id}/steps/${n}/complete`, { summary: s });
r = await admin('POST', `${CQ}/cars/${car.id}/close`, {});
ok('it cannot be closed with an action unfinished', r.status === 409 && /action/.test(r.body.error), r.body);
r = await admin('PUT', `${CQ}/cars/${car.id}/actions/${actionId}`, { completed: true });
ok('the action is finished', r.status === 200 && r.body.actions[0].completedAt, r.body);
r = await admin('DELETE', `${CQ}/cars/${car.id}/actions/${actionId}`);
ok('a finished action stays on the record', r.status === 409, r.body);
r = await admin('POST', `${CQ}/cars/${car.id}/close`, {});
ok('the CAR is closed', r.status === 200 && r.body.status === 'CLOSED', r.body);
r = await admin('POST', `${CQ}/claims/${claim.id}/status`, { status: 'CLOSED' });
ok('the claim is closed', r.status === 200 && r.body.status === 'CLOSED' && r.body.decision === 'ACCEPTED' && r.body.cars[0].id === car.id, r.body);
r = await admin('GET', `${CQ}/claims?status=CLOSED&search=${claim.claimNumber}`);
ok('it is found in the list by number and status', r.body.data?.length === 1 && r.body.meta.counts.CLOSED >= 1, r.body.meta);
r = await entry('POST', `${CQ}/claims`, { customerId: traced.customer.id, defectType: 'DAMAGE', description: 'Bundle arrived with a bent corner, no order number given yet', qtyAffected: 2, unit: 'EA', claimedAmount: 300 });
const claim2 = r.body;
r = await admin('POST', `${CQ}/claims/${claim2.id}/decision`, { decision: 'REJECTED', notes: 'Delivery was signed for clean and the damage is from a forklift' });
ok('a claim with no order can be entered and rejected with a reason', r.status === 200 && r.body.status === 'REJECTED' && r.body.approvedAmount === 0, r.body);
r = await admin('POST', `${CQ}/claims/${claim2.id}/return`, { lines: [{ orderLineId: 'x', quantity: 1 }] });
ok('a rejected claim gets no return', r.status === 409, r.body);
r = await admin('GET', `${CQ}/summary`);
ok('the summary counts them', r.status === 200 && r.body.claims.CLOSED >= 1 && r.body.claims.REJECTED >= 1, r.body);

// Cancel the return the scenario opened, so the order's returnable quantity is left as it was found.
r = await admin('POST', `/returns/${rma.id}/cancel`, {});
ok('the return opened by this run is cancelled again', r.status === 200 && r.body.status === 'CANCELLED', r.body);

console.log(`\nSupplier and customer quality through the API: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
