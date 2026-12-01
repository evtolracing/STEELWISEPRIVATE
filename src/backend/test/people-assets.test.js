// People and assets (2026-12-01): the business rules of training, the contractor portal, preventive
// maintenance and spare parts (lib/peopleAssetsRules.js), and who may change them (the gate's rules).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addMonths, advanceSchedule, assignmentStatus, certificateExpiry, certificateStatus, checkInBlockers, courseStanding,
  hoursOnSite, insuranceStatus, isCompliant, nextCalendarDue, pmDueState, needsWorkOrder, positiveQuantity, reliability,
  scorePasses, stockState, suggestedOrder,
} from '../src/lib/peopleAssetsRules.js';
import { permissionFor } from '../src/lib/permissionCatalog.js';
import { staffWriteDenial } from '../src/lib/roleAccess.js';

const NOW = new Date('2026-12-01T12:00:00Z');
const days = (n) => new Date(NOW.getTime() + n * 86400000);

// ── Training ───────────────────────────────────────────────────────────────────────────────────
test('a certificate runs out the course validity after completion, on the last day of a short month', () => {
  assert.equal(certificateExpiry('2026-01-31T00:00:00Z', 1).toISOString().slice(0, 10), '2026-02-28');
  assert.equal(certificateExpiry('2026-03-15T00:00:00Z', 12).toISOString().slice(0, 10), '2027-03-15');
  assert.equal(certificateExpiry('2026-03-15T00:00:00Z', null), null, 'a course with no validity never runs out');
  assert.equal(addMonths('2024-01-31T00:00:00Z', 1).toISOString().slice(0, 10), '2024-02-29');
});

test('a certificate is valid, running out within 30 days, or expired', () => {
  assert.equal(certificateStatus(days(90), NOW), 'VALID');
  assert.equal(certificateStatus(days(30), NOW), 'EXPIRING');
  assert.equal(certificateStatus(days(1), NOW), 'EXPIRING');
  assert.equal(certificateStatus(days(0), NOW), 'EXPIRED');
  assert.equal(certificateStatus(days(-5), NOW), 'EXPIRED');
  assert.equal(certificateStatus(null, NOW), 'NO_EXPIRY');
});

test('a score below the passing score does not pass; a course with no passing score needs none', () => {
  assert.equal(scorePasses(84, 85), false);
  assert.equal(scorePasses(85, 85), true);
  assert.equal(scorePasses(null, 80), false);
  assert.equal(scorePasses(null, null), true);
});

test('an open assignment past its due date is overdue; a completed one never is', () => {
  assert.equal(assignmentStatus({ status: 'ASSIGNED', dueDate: days(-1) }, NOW), 'OVERDUE');
  assert.equal(assignmentStatus({ status: 'ASSIGNED', dueDate: days(3) }, NOW), 'ASSIGNED');
  assert.equal(assignmentStatus({ status: 'ASSIGNED', dueDate: days(-10), completion: { id: 'c' } }, NOW), 'COMPLETED');
  assert.equal(assignmentStatus({ status: 'WAIVED', dueDate: days(-10) }, NOW), 'WAIVED');
});

test('standing on a course and compliance: an expired or overdue course makes a person non-compliant', () => {
  assert.equal(courseStanding({ completion: { passed: true, expiresAt: days(100) } }, NOW), 'VALID');
  assert.equal(courseStanding({ completion: { passed: true, expiresAt: null } }, NOW), 'VALID');
  assert.equal(courseStanding({ completion: { passed: true, expiresAt: days(-1) } }, NOW), 'EXPIRED');
  assert.equal(courseStanding({ assignment: { status: 'ASSIGNED', dueDate: days(-2) } }, NOW), 'OVERDUE');
  assert.equal(courseStanding({}, NOW), 'NONE');
  assert.equal(isCompliant(['VALID', 'EXPIRING', 'NA']), true);
  assert.equal(isCompliant(['VALID', 'EXPIRED']), false);
  assert.equal(isCompliant(['OVERDUE']), false);
});

// ── Contractors ────────────────────────────────────────────────────────────────────────────────
const company = { companyName: 'Great Lakes Crane & Hoist Service', approvalStatus: 'APPROVED', insuranceExpiresAt: days(200), isActive: true };
const worker = { firstName: 'Rick', lastName: 'Bauman', orientationCompletedAt: days(-100), siteTrainingExpires: days(200), siteAccessApproved: true, isActive: true };

test('an approved, insured, oriented contractor may check in', () => {
  assert.deepEqual(checkInBlockers({ company, worker }, NOW), []);
});

test('a contractor is refused for lapsed insurance, no approval, no orientation, expired site training or no access', () => {
  assert.match(checkInBlockers({ company: { ...company, insuranceExpiresAt: days(-1) }, worker }, NOW).join(' '), /insurance expired/);
  assert.match(checkInBlockers({ company: { ...company, insuranceExpiresAt: null }, worker }, NOW).join(' '), /no certificate of insurance/);
  assert.match(checkInBlockers({ company: { ...company, approvalStatus: 'PENDING' }, worker }, NOW).join(' '), /not approved/);
  assert.match(checkInBlockers({ company, worker: { ...worker, orientationCompletedAt: null } }, NOW).join(' '), /site orientation/);
  assert.match(checkInBlockers({ company, worker: { ...worker, siteTrainingExpires: days(-3) } }, NOW).join(' '), /site training expired/);
  assert.match(checkInBlockers({ company, worker: { ...worker, siteAccessApproved: false } }, NOW).join(' '), /site access/);
  assert.equal(checkInBlockers({ worker }, NOW).length, 1, 'no company on file');
});

test('insurance status and hours on site', () => {
  assert.equal(insuranceStatus(null, NOW), 'MISSING');
  assert.equal(insuranceStatus(days(10), NOW), 'EXPIRING');
  assert.equal(insuranceStatus(days(-10), NOW), 'EXPIRED');
  assert.equal(hoursOnSite(new Date(NOW.getTime() - 90 * 60000), null, NOW), 1.5);
  assert.equal(hoursOnSite(days(-1), new Date(days(-1).getTime() + 8 * 3600000), NOW), 8);
});

// ── Preventive maintenance ─────────────────────────────────────────────────────────────────────
test('the next calendar due date follows the interval unit', () => {
  assert.equal(nextCalendarDue('2026-11-01T00:00:00Z', 7, 'DAYS').toISOString().slice(0, 10), '2026-11-08');
  assert.equal(nextCalendarDue('2026-11-01T00:00:00Z', 2, 'WEEKS').toISOString().slice(0, 10), '2026-11-15');
  assert.equal(nextCalendarDue('2026-11-30T00:00:00Z', 3, 'MONTHS').toISOString().slice(0, 10), '2027-02-28');
  assert.equal(nextCalendarDue(null, 7, 'DAYS'), null);
});

test('a schedule is overdue, due, due soon or not due by date or by meter', () => {
  assert.equal(pmDueState({ status: 'ACTIVE', nextDueDate: days(-2) }, {}, NOW).state, 'OVERDUE');
  assert.equal(pmDueState({ status: 'ACTIVE', nextDueDate: days(-2), overdueThresholdDays: 3 }, {}, NOW).state, 'DUE');
  assert.equal(pmDueState({ status: 'ACTIVE', nextDueDate: days(3) }, {}, NOW).state, 'DUE_SOON');
  assert.equal(pmDueState({ status: 'ACTIVE', nextDueDate: days(30) }, {}, NOW).state, 'NOT_DUE');
  assert.equal(pmDueState({ status: 'ACTIVE', nextDueHours: 1000 }, { currentHours: 1010 }, NOW).state, 'OVERDUE');
  assert.equal(pmDueState({ status: 'ACTIVE', nextDueHours: 1000 }, { currentHours: 990 }, NOW).state, 'DUE_SOON');
  assert.equal(pmDueState({ status: 'SUSPENDED', nextDueDate: days(-20) }, {}, NOW).state, 'INACTIVE');
  assert.equal(needsWorkOrder(pmDueState({ status: 'ACTIVE', nextDueDate: days(30) }, {}, NOW)), false);
  assert.equal(needsWorkOrder(pmDueState({ status: 'ACTIVE', nextDueDate: days(-1) }, {}, NOW)), true);
});

test('completing a PM work order moves the schedule on from the day it was done, or from the meter', () => {
  const cal = advanceSchedule({ intervalType: 'TIME_BASED', intervalValue: 1, intervalUnit: 'MONTHS' }, '2026-11-20T10:00:00Z', 4000);
  assert.equal(cal.nextDueDate.toISOString().slice(0, 10), '2026-12-20');
  assert.equal(cal.lastCompletedDate.toISOString().slice(0, 10), '2026-11-20');
  const meter = advanceSchedule({ intervalType: 'METER_BASED', intervalValue: 250, intervalUnit: 'HOURS' }, '2026-11-20T10:00:00Z', 4010);
  assert.equal(meter.nextDueHours, 4260);
  assert.equal(meter.lastCompletedHours, 4010);
});

test('MTBF and MTTR from breakdowns over a period', () => {
  const r = reliability([{ durationMinutes: 120 }, { durationMinutes: 240 }], 720);
  assert.equal(r.failures, 2);
  assert.equal(r.downtimeHours, 6);
  assert.equal(r.mttrHours, 3);
  assert.equal(r.mtbfHours, 357);
  assert.deepEqual(reliability([], 720), { failures: 0, downtimeHours: 0, mtbfHours: null, mttrHours: null });
});

// ── Spare parts ────────────────────────────────────────────────────────────────────────────────
test('stock state and how many to reorder up to the maximum', () => {
  assert.equal(stockState({ quantityOnHand: 0, reorderPoint: 2 }), 'OUT');
  assert.equal(stockState({ quantityOnHand: 2, reorderPoint: 2 }), 'LOW');
  assert.equal(stockState({ quantityOnHand: 9, reorderPoint: 2, maxQuantity: 8 }), 'OVER');
  assert.equal(stockState({ quantityOnHand: 5, reorderPoint: 2, maxQuantity: 8 }), 'OK');
  assert.equal(suggestedOrder({ quantityOnHand: 1, quantityOnOrder: 0, reorderPoint: 2, maxQuantity: 8 }), 7);
  assert.equal(suggestedOrder({ quantityOnHand: 1, quantityOnOrder: 4, reorderPoint: 2, maxQuantity: 8 }), 0, 'already on order');
  assert.equal(suggestedOrder({ quantityOnHand: 1, reorderPoint: 2, reorderQuantity: 5 }), 5);
  assert.equal(suggestedOrder({ quantityOnHand: 6, reorderPoint: 2, maxQuantity: 8 }), 0);
  assert.equal(positiveQuantity('3'), 3);
  assert.equal(positiveQuantity(0), null);
  assert.equal(positiveQuantity(-1), null);
  assert.equal(positiveQuantity('x'), null);
});

// ── Who may change it ──────────────────────────────────────────────────────────────────────────
test('preventive maintenance and parts need the maintenance right; training records the operator records right', () => {
  assert.equal(permissionFor('/api/maintenance/pm-schedules', 'POST'), 'maintenance:create');
  assert.equal(permissionFor('/api/maintenance/parts/x/issue', 'POST'), 'maintenance:create');
  assert.equal(permissionFor('/api/maintenance/parts/x', 'PATCH'), 'maintenance:edit');
  assert.equal(permissionFor('/api/maintenance-orders/x', 'PATCH'), 'maintenance:edit');
  assert.equal(permissionFor('/api/training/courses', 'POST'), 'staff:create');
  assert.equal(permissionFor('/api/training/assignments/x/complete', 'POST'), 'staff:create');
  assert.equal(permissionFor('/api/contractors/sign-ins', 'POST'), 'general:create', 'any staff member may run the kiosk');
  assert.equal(permissionFor('/api/training/summary', 'GET'), null, 'reading is open to staff');
});

test('the built-in department rules agree: a saw operator cannot change training records or parts as a CSR', () => {
  assert.match(staffWriteDenial('OPERATOR_SAW', '/api/training/courses', 'POST') || '', /Training records/);
  assert.equal(staffWriteDenial('PRODUCTION_MANAGER', '/api/training/courses', 'POST'), null);
  assert.equal(staffWriteDenial('MAINTENANCE_MANAGER', '/api/maintenance/parts', 'POST'), null);
  assert.match(staffWriteDenial('CSR', '/api/maintenance/parts', 'POST') || '', /Preventive maintenance and spare parts/);
});
