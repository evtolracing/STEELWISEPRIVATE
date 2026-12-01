// Safety and EHS module (2026-12-01): the rules the /api/safety routes enforce, the OSHA rate arithmetic,
// the permission each request needs, and the assistant's answer built from the records when no AI
// service is set up.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../src/lib/safetyRules.js';
import { permissionFor } from '../src/lib/permissionCatalog.js';
import { recordsAnswer, topicsOf, companyTenant } from '../src/routes/safety.js';
import fs from 'node:fs';

// ── Incidents ──
test('an incident moves only along its steps', () => {
  assert.equal(R.incidentMoveError('SUBMITTED', 'TRIAGED'), null);
  assert.equal(R.incidentMoveError('TRIAGED', 'INVESTIGATING'), null);
  assert.equal(R.incidentMoveError('CLOSED', 'REOPENED'), null);
  assert.match(R.incidentMoveError('SUBMITTED', 'CLOSED'), /cannot be moved/);
  assert.match(R.incidentMoveError('CLOSED', 'INVESTIGATING'), /cannot be moved/);
  assert.match(R.incidentMoveError('TRIAGED', 'TRIAGED'), /already/);
  assert.match(R.incidentMoveError('TRIAGED', 'DONE'), /must be one of/);
});

test('an incident cannot close with open actions, an unfinished investigation or no OSHA class', () => {
  const minor = { severity: 'NEAR_MISS', oshaRecordable: false };
  assert.deepEqual(R.incidentCloseProblems(minor, { capas: [] }), []);
  assert.match(R.incidentCloseProblems(minor, { capas: [{ status: 'IN_PROGRESS', capaNumber: 'CAPA-2026-0001' }] })[0], /CAPA-2026-0001/);
  assert.deepEqual(R.incidentCloseProblems(minor, { capas: [{ status: 'VERIFIED' }, { status: 'CLOSED' }] }), []);
  const recordable = { severity: 'MINOR', oshaRecordable: true, oshaClassification: null };
  const p = R.incidentCloseProblems(recordable, { investigation: null });
  assert.ok(p.some((x) => /investigation/.test(x)) && p.some((x) => /OSHA classification/.test(x)));
  assert.deepEqual(R.incidentCloseProblems({ ...recordable, oshaClassification: 'RECORDABLE_OTHER' }, { investigation: { completedAt: new Date() } }), []);
  assert.ok(R.incidentCloseProblems({ severity: 'SERIOUS' }, {}).some((x) => /investigation/.test(x)), 'a serious case needs an investigation even if not recordable');
});

test('OSHA recordability follows 29 CFR 1904.7', () => {
  assert.deepEqual(R.oshaClassify({ type: 'NEAR_MISS', treatmentType: 'MEDICAL_TREATMENT' }), { recordable: false, classification: 'NOT_RECORDABLE' });
  assert.deepEqual(R.oshaClassify({ type: 'INJURY', treatmentType: 'FIRST_AID' }), { recordable: false, classification: 'NOT_RECORDABLE' });
  assert.equal(R.oshaClassify({ type: 'INJURY', treatmentType: 'MEDICAL_TREATMENT' }).classification, 'RECORDABLE_OTHER');
  assert.equal(R.oshaClassify({ type: 'INJURY', treatmentType: 'FIRST_AID', lostConsciousness: true }).classification, 'RECORDABLE_OTHER');
  assert.equal(R.oshaClassify({ type: 'INJURY', daysRestricted: 3 }).classification, 'RECORDABLE_RESTRICTED');
  assert.equal(R.oshaClassify({ type: 'ILLNESS', daysAway: 2, daysRestricted: 3 }).classification, 'RECORDABLE_DAW');
  assert.equal(R.oshaClassify({ type: 'INJURY', death: true, daysAway: 5 }).classification, 'FATALITY');
  assert.equal(R.isDartCase({ oshaClassification: 'RECORDABLE_RESTRICTED' }), true);
  assert.equal(R.isDartCase({ oshaClassification: 'RECORDABLE_OTHER', oshaRecordable: true }), false);
  assert.equal(R.isDartCase({ oshaClassification: 'FATALITY', oshaRecordable: true }), false);
});

test('TRIR and DART are per 200,000 hours, and blank without hours', () => {
  assert.deepEqual(R.incidentRates({ recordables: 2, dartCases: 1, hours: 625000 }), { trir: 0.64, dart: 0.32, hours: 625000 });
  assert.deepEqual(R.incidentRates({ recordables: 3, dartCases: 0, hours: 0 }), { trir: null, dart: null, hours: 0 });
  assert.equal(R.incidentRates({ recordables: 1, hours: 200000 }).trir, 1);
});

test('days since counts whole calendar days', () => {
  const now = new Date(2026, 11, 1, 8, 0);
  assert.equal(R.daysSince(new Date(2026, 10, 30, 23, 0), now), 1);
  assert.equal(R.daysSince(new Date(2026, 11, 1, 7, 0), now), 0);
  assert.equal(R.daysSince(null, now), null);
});

// ── Corrective actions ──
test('a corrective action is done, then verified, then closed', () => {
  assert.equal(R.capaMoveError('ASSIGNED', 'IN_PROGRESS'), null);
  assert.equal(R.capaMoveError('IN_PROGRESS', 'PENDING_VERIFICATION'), null);
  assert.equal(R.capaMoveError('PENDING_VERIFICATION', 'VERIFIED'), null);
  assert.equal(R.capaMoveError('VERIFIED', 'CLOSED'), null);
  assert.match(R.capaMoveError('IN_PROGRESS', 'CLOSED'), /cannot be moved/);
  assert.match(R.capaMoveError('ASSIGNED', 'VERIFIED'), /cannot be moved/);
  assert.match(R.capaMoveError('CLOSED', 'IN_PROGRESS'), /cannot be moved/);
  assert.equal(R.statusAfterVerification('NOT_EFFECTIVE'), 'IN_PROGRESS');
  assert.equal(R.statusAfterVerification('PARTIALLY_EFFECTIVE'), 'VERIFIED');
});

test('a corrective action is overdue only while work is still owed', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const past = '2026-11-20T17:00:00Z';
  assert.equal(R.capaOverdue({ status: 'IN_PROGRESS', dueDate: past }, now), true);
  assert.equal(R.capaOverdue({ status: 'ASSIGNED', dueDate: '2026-12-20' }, now), false);
  assert.equal(R.capaOverdue({ status: 'PENDING_VERIFICATION', dueDate: past }, now), false);
  assert.equal(R.capaOverdue({ status: 'VERIFIED', dueDate: past }, now), false);
});

// ── Inspections ──
const sections = [{ title: 'Eyewash', items: [{ ref: '1.1', text: 'Flow' }, { ref: '1.2', text: 'Caps' }] }, { title: 'Shower', items: [{ ref: '2.1', text: 'Pull rod' }] }];
test('an inspection is scored on items answered pass or fail', () => {
  const items = R.templateItems(sections);
  assert.deepEqual(items.map((i) => `${i.section}:${i.ref}`), ['Eyewash:1.1', 'Eyewash:1.2', 'Shower:2.1']);
  assert.deepEqual(R.templateItems(null), []);
  assert.deepEqual(R.inspectionResult([{ result: 'PASS' }, { result: 'PASS' }, { result: 'NA' }]), { score: 100, passed: true });
  assert.deepEqual(R.inspectionResult([{ result: 'PASS' }, { result: 'PASS' }, { result: 'PASS' }, { result: 'PASS' }, { result: 'FAIL' }]), { score: 80, passed: false });
  assert.deepEqual(R.inspectionResult([{ result: 'PASS' }, { result: 'PASS' }, { result: 'PASS' }, { result: 'PASS' }, { result: 'FAIL' }], { threshold: 80 }), { score: 80, passed: true });
  assert.equal(R.inspectionResult([{ result: 'PASS' }], { threshold: 50, defects: [{ severity: 'CRITICAL' }] }).passed, false, 'a critical defect fails it');
  assert.deepEqual(R.inspectionResult([{ result: 'NA' }]), { score: null, passed: false });
});

test('every item needs an answer and every failed item a defect', () => {
  const items = R.templateItems(sections);
  assert.match(R.inspectionAnswerProblems(items, [{ ref: '1.1', result: 'PASS' }])[0], /2 checklist items have no answer/);
  const answers = [{ ref: '1.1', result: 'PASS' }, { ref: '1.2', result: 'FAIL' }, { ref: '2.1', result: 'NA' }];
  assert.match(R.inspectionAnswerProblems(items, answers, [])[0], /1\.2/);
  assert.deepEqual(R.inspectionAnswerProblems(items, answers, [{ questionRef: '1.2' }]), []);
});

test('an inspection is overdue from the day after it was due', () => {
  const now = new Date(2026, 11, 1, 9, 0);
  assert.equal(R.inspectionOverdue({ status: 'SCHEDULED', scheduledDate: new Date(2026, 10, 30) }, now), true);
  assert.equal(R.inspectionOverdue({ status: 'SCHEDULED', scheduledDate: new Date(2026, 11, 1) }, now), false);
  assert.equal(R.inspectionOverdue({ status: 'COMPLETED', scheduledDate: new Date(2026, 10, 1) }, now), false);
});

// ── Permits ──
test('a permit is requested, approved, started, suspended, resumed and closed in order', () => {
  assert.equal(R.permitMoveError('PENDING_REVIEW', 'APPROVED'), null);
  assert.equal(R.permitMoveError('APPROVED', 'ACTIVE'), null);
  assert.equal(R.permitMoveError('ACTIVE', 'SUSPENDED'), null);
  assert.equal(R.permitMoveError('SUSPENDED', 'ACTIVE'), null);
  assert.equal(R.permitMoveError('ACTIVE', 'COMPLETED'), null);
  assert.match(R.permitMoveError('PENDING_REVIEW', 'ACTIVE'), /cannot be moved/);
  assert.match(R.permitMoveError('COMPLETED', 'ACTIVE'), /cannot be moved/);
});

test('work under a lockout waits for its signatures, energy list and try-start', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const loto = { type: 'LOTO', validFrom: '2026-12-01T11:00:00Z', validTo: '2026-12-01T16:00:00Z', lotoData: { energySources: [], tryStartCompleted: false } };
  const p = R.permitActivationProblems(loto, [{ signoffType: 'SUPERVISOR' }], now);
  assert.ok(p.some((x) => /Authorized employee/i.test(x)), p.join(' | '));
  assert.ok(p.some((x) => /energy sources/.test(x)) && p.some((x) => /try-start/.test(x)));
  const ready = { ...loto, lotoData: { energySources: ['480V disconnect'], tryStartCompleted: true } };
  assert.deepEqual(R.permitActivationProblems(ready, [{ signoffType: 'SUPERVISOR' }, { signoffType: 'AUTHORIZED_EMPLOYEE' }], now), []);
  assert.ok(R.permitActivationProblems({ ...ready, validTo: '2026-12-01T11:30:00Z' }, [{ signoffType: 'SUPERVISOR' }, { signoffType: 'AUTHORIZED_EMPLOYEE' }], now).some((x) => /run out/.test(x)));
  assert.deepEqual(R.permitCloseProblems(ready), ['Every lock must be removed before the lockout is closed.']);
  assert.deepEqual(R.permitCloseProblems({ ...ready, lotoData: { allLocksRemoved: true } }), []);
});

test('hot work needs a fire watch and cleared combustibles; confined space a safe atmosphere test', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const base = { validFrom: '2026-12-01T11:00:00Z', validTo: '2026-12-01T16:00:00Z' };
  const hot = R.permitActivationProblems({ ...base, type: 'HOT_WORK', hotWorkData: {} }, [{ signoffType: 'PERMIT_ISSUER' }, { signoffType: 'FIRE_WATCH' }], now);
  assert.ok(hot.some((x) => /Combustibles/.test(x)) && hot.some((x) => /fire watch/.test(x)));
  const signed = R.REQUIRED_SIGNOFFS.CONFINED_SPACE.map((t) => ({ signoffType: t }));
  const cs = (tests) => R.permitActivationProblems({ ...base, type: 'CONFINED_SPACE', confinedSpaceData: { atmosphereTestResults: tests, entryAttendantName: 'Dale Ruiz' } }, signed, now);
  assert.ok(cs([]).some((x) => /atmosphere test/.test(x)));
  assert.ok(cs([{ oxygen: 18.9, lel: 0 }]).some((x) => /outside safe limits/.test(x)));
  assert.deepEqual(cs([{ oxygen: 18.9 }, { oxygen: 20.9, lel: 2, h2s: 0, co: 4 }]), [], 'the latest test counts');
  assert.equal(R.atmosphereSafe({ oxygen: 20.9, lel: 10 }), false);
  assert.equal(R.atmosphereSafe({ oxygen: 20.9, co: 35 }), false);
  assert.equal(R.atmosphereSafe({ oxygen: 23.5, h2s: 9 }), true);
});

test('a permit past its end time has lapsed unless it was closed', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  assert.equal(R.permitLapsed({ status: 'ACTIVE', validTo: '2026-12-01T11:00:00Z' }, now), true);
  assert.equal(R.permitLapsed({ status: 'COMPLETED', validTo: '2026-12-01T11:00:00Z' }, now), false);
  assert.equal(R.permitLapsed({ status: 'APPROVED', validTo: '2026-12-01T13:00:00Z' }, now), false);
});

// ── Observations and training ──
test('the observation trend counts safe and at-risk per week, oldest first', () => {
  const now = new Date(2026, 11, 2, 10, 0); // a Wednesday
  const obs = [
    { observedAt: new Date(2026, 11, 1, 9), type: 'SAFE_BEHAVIOR' },
    { observedAt: new Date(2026, 11, 2, 8), type: 'HAZARD' },
    { observedAt: new Date(2026, 10, 25, 8), type: 'AT_RISK_BEHAVIOR' },
    { observedAt: new Date(2026, 6, 1), type: 'HAZARD' }, // outside the window
  ];
  const t = R.weeklyTrend(obs, 3, now);
  assert.equal(t.length, 3);
  assert.deepEqual(t.map((w) => [w.safe, w.atRisk]), [[0, 0], [0, 1], [1, 1]]);
  assert.ok(t[0].weekStart < t[2].weekStart);
});

test('training expires after its validity and passes at the pass mark', () => {
  assert.deepEqual(R.trainingExpiry(new Date(2026, 0, 15), 12), new Date(2027, 0, 15));
  assert.equal(R.trainingExpiry(new Date(2026, 0, 15), null), null);
  assert.equal(R.trainingPassed(80, 80), true);
  assert.equal(R.trainingPassed(79, 80), false);
  assert.equal(R.trainingPassed(null, null), true);
  const now = new Date('2026-12-01T12:00:00Z');
  assert.equal(R.trainingOverdue({ status: 'ASSIGNED', dueDate: '2026-11-30' }, now), true);
  assert.equal(R.trainingOverdue({ status: 'COMPLETED', dueDate: '2026-11-30' }, now), false);
});

test('record numbers run per year', () => {
  assert.equal(R.yearNumber('INC', 2026)(7), 'INC-2026-0007');
  assert.equal(R.yearNumber('LOTO', 2027)(1234), 'LOTO-2027-1234');
});

// ── Permissions ──
test('supervisor sign-offs need safety:clear; the rest of the module needs safety rights', () => {
  for (const p of ['/api/safety/incidents/X/close', '/api/safety/incidents/X/reopen', '/api/safety/permits/X/approve', '/api/safety/permits/X/close', '/api/safety/corrective-actions/X/verify', '/api/safety/corrective-actions/X/close', '/api/safety/stop-work/X/clearance']) {
    assert.equal(permissionFor(p, 'POST'), 'safety:clear', p);
  }
  assert.equal(permissionFor('/api/safety/incidents', 'POST'), 'safety:create');
  assert.equal(permissionFor('/api/safety/incidents/X', 'PATCH'), 'safety:edit');
  assert.equal(permissionFor('/api/safety/permits/X/signoffs', 'POST'), 'safety:create');
  assert.equal(permissionFor('/api/safety/dashboard', 'GET'), null, 'reads are open to staff; the branch boundary limits the rows');
});

// ── Assistant ──
test('the assistant picks the topics a question is about', () => {
  assert.deepEqual(topicsOf('Which corrective actions are overdue?'), ['capas']);
  assert.ok(topicsOf('What is our TRIR?').includes('rates'));
  assert.ok(topicsOf('Is any stop-work in force?').includes('stopWork'));
  assert.ok(topicsOf('Any lockout permits open?').includes('permits'));
  assert.ok(topicsOf('hello').length >= 5, 'a general question gets the overview');
});

const summary = {
  rates: { trir: 0.64, dart: 0.32, recordables12: 2, dartCases12: 1, hours: 625000 },
  daysSinceLastRecordable: 47, lastRecordable: { incidentNumber: 'INC-2026-0006' },
  incidents: { open: 4, last90: 12, nearMisses90: 4 },
  capas: { open: 12, overdue: 1, pendingVerification: 2 },
  inspections: { open: 6, overdue: 2, dueThisWeek: 3, passRate90: 86, completed90: 30 },
  permits: { live: 3, active: 2, expiringSoon: [] },
  observations: { last12Weeks: 60, atRisk: 25, atRiskByCategory: { PPE: 8, LINE_OF_FIRE: 5 } },
  training: { open: 13, overdue: 3, completed: 19 },
  stopWork: { active: 1, list: [{ id: 's1', eventNumber: 'SWA-2026-0004', severity: 'HIGH', scopeDescription: 'Slitter 2, Charlotte', status: 'ACTIVE' }] },
};

test('without an AI service the answer is built from the records and names them', () => {
  const facts = { topics: ['rates', 'capas', 'stopWork'], summary, records: { capas: [
    { id: 'c1', capaNumber: 'CAPA-2026-0003', title: 'Guard on saw 3', overdue: true, dueDate: '2026-11-20', assignedToName: 'Ray Ortiz', priority: 'HIGH' },
    { id: 'c2', capaNumber: 'CAPA-2026-0009', title: 'Label racks', overdue: false, dueDate: '2026-12-20', priority: 'LOW' },
  ] } };
  const { answer, sources } = recordsAnswer(facts);
  assert.match(answer, /TRIR 0\.64, DART 0\.32/);
  assert.match(answer, /47 days since the last recordable case \(INC-2026-0006\)/);
  assert.match(answer, /CAPA-2026-0003 overdue since 2026-11-20: Guard on saw 3 \(owner Ray Ortiz, high\)/);
  assert.doesNotMatch(answer, /CAPA-2026-0009/, 'only overdue actions are listed');
  assert.match(answer, /1 stop-work in force/);
  assert.deepEqual(sources.map((s) => s.number), ['CAPA-2026-0003', 'SWA-2026-0004']);
});

test('without hours on file the assistant says the rates cannot be worked out', () => {
  const { answer } = recordsAnswer({ topics: ['rates'], summary: { ...summary, rates: { trir: null, dart: null, recordables12: 2, dartCases12: 1, hours: 0 }, daysSinceLastRecordable: null }, records: {} });
  assert.match(answer, /cannot be worked out: no hours worked are on file/);
  assert.match(answer, /No recordable case is on file/);
});

// ── Whose records (demo sweep, 2026-12-01) ──
// An installation can hold an older organization from its first setup besides the company's own. Safety
// records belong to the company that owns the branches, so a login in the older organization still sees them.
test('safety records are read for the organization that owns the branches, not the login\'s own', async () => {
  const fake = { location: { groupBy: async () => [{ ownerId: 'company-org', _count: { _all: 9 } }] } };
  assert.equal(await companyTenant(fake), 'company-org');
  const src = fs.readFileSync(new URL('../src/routes/safety.js', import.meta.url), 'utf8');
  assert.match(src, /router\.use\(async \(req, _res, next\) => \{ try \{ req\.safetyTenant = /);
  assert.match(src, /const tenantOf = \(req\) => req\.safetyTenant \|\|/);
  const pack = fs.readFileSync(new URL('../prisma/data-pack/safety.sql', import.meta.url), 'utf8');
  assert.match(pack, /FROM "Location" l WHERE l\."isActive" GROUP BY 1 ORDER BY count\(\*\) DESC/);
});
