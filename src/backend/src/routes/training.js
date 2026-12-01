/**
 * Training and certifications (/api/training). Courses, who must take them, and who has passed.
 * The safety screens may read the same tables; the writes to courses, assignments and completions
 * are made here.
 *
 *   GET   /summary                         dashboard: people, compliance, expiring, overdue, recent completions
 *   GET   /people                          everyone training can be assigned to (staff logins and operators)
 *   GET   /courses                         ?search&category&active=all
 *   POST  /courses                         new course
 *   PATCH /courses/:id                     change a course (also switch it off or on with isActive)
 *   GET   /assignments                     ?status=OVERDUE|OPEN|COMPLETED&courseId&personId
 *   POST  /assignments                     { courseId, personIds[], roles[], dueDate, notes } assign to people and/or every login of a role
 *   PATCH /assignments/:id                 { dueDate, notes, status: WAIVED|CANCELLED|ASSIGNED|IN_PROGRESS }
 *   POST  /assignments/:id/complete        { completedAt, score, instructorName, certificateNumber, notes }
 *   POST  /completions                     { courseId, personId, completedAt, ... } record training done without an assignment
 *   GET   /expiring                        ?days=60 certificates running out, and those already out
 *   GET   /my                              the signed-in person's certificates and open training
 *   GET   /matrix                          ?locationId&category operators x courses and machine skills
 *   PUT   /matrix/skill                    { operatorId, workCenterTypeId, skillLevel, expiresAt, certificationRef } set a machine skill
 *
 * Changes need the "Operators, skills and shifts" right (staff:create/edit/delete), like the operator records.
 * A "person" is a login's id, or an operator's id for an operator with no login (services/peopleAssets.js).
 */
import { Router } from 'express';
import prisma from '../lib/db.js';
import { readFields } from '../lib/fieldRules.js';
import { assignmentStatus, certificateExpiry, certificateStatus, courseStanding, EXPIRY_WARNING_DAYS, isCompliant, isOpenAssignment, scorePasses } from '../lib/peopleAssetsRules.js';
import { audit, handle, loadPeople, refuse } from '../services/peopleAssets.js';

const router = Router();
const h = (label, fn) => handle('Training', label, fn);

const CATEGORIES = ['ONBOARDING', 'LOTO', 'FORKLIFT', 'CRANE_RIGGING', 'HOT_WORK', 'ELECTRICAL', 'CONFINED_SPACE', 'CHEMICAL_HAZMAT', 'PPE', 'ERGONOMICS', 'FALL_PROTECTION', 'MACHINE_GUARDING', 'EMERGENCY_RESPONSE', 'FIRST_AID', 'SUPERVISOR', 'ANNUAL_REFRESHER', 'OTHER'];
const METHODS = ['IN_PERSON', 'VIRTUAL_LIVE', 'E_LEARNING', 'ON_THE_JOB', 'BLENDED', 'SELF_STUDY', 'EXTERNAL'];
const SKILL_LEVELS = ['NOVICE', 'STANDARD', 'ADVANCED', 'EXPERT'];

const COURSE_FIELDS = {
  code: { type: 'string', required: true, maxLength: 40 },
  title: { type: 'string', required: true, maxLength: 200 },
  description: { type: 'string', maxLength: 4000 },
  category: { type: 'enum', values: CATEGORIES, required: true },
  deliveryMethod: { type: 'enum', values: METHODS, required: true },
  durationMinutes: { type: 'number', min: 5, max: 10000 },
  validityMonths: { type: 'number', min: 1, max: 120 },
  passingScore: { type: 'number', min: 1, max: 100 },
  hasAssessment: { type: 'boolean' },
  contentUrl: { type: 'string', maxLength: 500 },
  isActive: { type: 'boolean' },
};
const intOrNull = (v) => (v == null ? v : Math.round(v));

function readRoles(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((r) => typeof r !== 'string' || !/^[A-Z_]{2,40}$/.test(r))) refuse(400, 'requiredForRoles must be a list of role names');
  return [...new Set(value)];
}

async function courseStats(courseIds, now = new Date()) {
  const [assignments, completions] = await Promise.all([
    prisma.safetyTrainingAssignment.findMany({ where: { courseId: { in: courseIds } }, select: { courseId: true, status: true, dueDate: true, completion: { select: { id: true } } } }),
    prisma.safetyTrainingCompletion.findMany({ where: { courseId: { in: courseIds }, passed: true }, select: { courseId: true, userId: true, expiresAt: true, completedAt: true }, orderBy: { completedAt: 'desc' } }),
  ]);
  const stats = Object.fromEntries(courseIds.map((id) => [id, { open: 0, overdue: 0, certified: 0, expiring: 0, expired: 0 }]));
  for (const a of assignments) {
    if (!isOpenAssignment(a)) continue;
    stats[a.courseId].open += 1;
    if (assignmentStatus(a, now) === 'OVERDUE') stats[a.courseId].overdue += 1;
  }
  const seen = new Set();
  for (const c of completions) {
    const key = `${c.courseId}:${c.userId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const s = certificateStatus(c.expiresAt, now);
    if (s === 'EXPIRED') stats[c.courseId].expired += 1;
    else { stats[c.courseId].certified += 1; if (s === 'EXPIRING') stats[c.courseId].expiring += 1; }
  }
  return stats;
}

// ── Courses ────────────────────────────────────────────────────────────────────────────────────
router.get('/courses', h('list courses', async (req, res) => {
  const { search, category, active } = req.query;
  const where = {};
  if (active !== 'all') where.isActive = active === 'false' ? false : true;
  if (category && CATEGORIES.includes(category)) where.category = category;
  if (search) where.OR = [{ title: { contains: String(search), mode: 'insensitive' } }, { code: { contains: String(search), mode: 'insensitive' } }];
  const courses = await prisma.safetyTrainingCourse.findMany({ where, orderBy: [{ category: 'asc' }, { title: 'asc' }] });
  const stats = await courseStats(courses.map((c) => c.id));
  res.json(courses.map((c) => ({ ...c, stats: stats[c.id] })));
}));

router.post('/courses', h('create a course', async (req, res) => {
  const { data, error } = readFields(req.body, COURSE_FIELDS, { creating: true });
  if (error) refuse(400, error);
  const requiredForRoles = readRoles(req.body?.requiredForRoles) || [];
  data.code = data.code.toUpperCase();
  for (const k of ['durationMinutes', 'validityMonths', 'passingScore']) if (data[k] !== undefined) data[k] = intOrNull(data[k]);
  const clash = await prisma.safetyTrainingCourse.findFirst({ where: { code: data.code }, select: { id: true } });
  if (clash) refuse(409, `Course code ${data.code} is already in use.`);
  const course = await prisma.safetyTrainingCourse.create({ data: { ...data, tenantId: req.user.organizationId, requiredForRoles, hasAssessment: data.hasAssessment ?? data.passingScore != null } });
  await audit(prisma, req, { resourceType: 'SafetyTrainingCourse', resourceId: course.id, action: 'training.course.create', details: { code: course.code, title: course.title } });
  res.status(201).json(course);
}));

router.patch('/courses/:id', h('update a course', async (req, res) => {
  const spec = Object.fromEntries(Object.entries(COURSE_FIELDS).map(([k, v]) => [k, { ...v, required: false }]));
  const { data, error } = readFields(req.body, spec);
  if (error) refuse(400, error);
  const roles = readRoles(req.body?.requiredForRoles);
  if (roles) data.requiredForRoles = roles;
  if (data.code) data.code = data.code.toUpperCase();
  for (const k of ['durationMinutes', 'validityMonths', 'passingScore']) if (data[k] !== undefined) data[k] = intOrNull(data[k]);
  if (!Object.keys(data).length) refuse(400, 'Nothing to change');
  const found = await prisma.safetyTrainingCourse.findUnique({ where: { id: req.params.id } });
  if (!found) refuse(404, 'Course not found');
  if (data.code && data.code !== found.code) {
    const clash = await prisma.safetyTrainingCourse.findFirst({ where: { code: data.code, id: { not: found.id } }, select: { id: true } });
    if (clash) refuse(409, `Course code ${data.code} is already in use.`);
  }
  const course = await prisma.safetyTrainingCourse.update({ where: { id: found.id }, data });
  await audit(prisma, req, { resourceType: 'SafetyTrainingCourse', resourceId: course.id, action: 'training.course.update', details: { changed: Object.keys(data) } });
  res.json(course);
}));

// ── People ─────────────────────────────────────────────────────────────────────────────────────
router.get('/people', h('list people', async (req, res) => {
  const people = [...(await loadPeople()).values()].sort((a, b) => a.name.localeCompare(b.name));
  const locations = await prisma.location.findMany({ where: { id: { in: [...new Set(people.map((p) => p.locationId).filter(Boolean))] } }, select: { id: true, code: true, name: true } });
  const loc = Object.fromEntries(locations.map((l) => [l.id, l]));
  res.json(people.map((p) => ({ ...p, location: p.locationId ? loc[p.locationId] || null : null })));
}));

// ── Assignments ────────────────────────────────────────────────────────────────────────────────
function shapeAssignment(a, people, now) {
  const p = people.get(a.userId);
  return {
    id: a.id, courseId: a.courseId, course: a.course ? { id: a.course.id, code: a.course.code, title: a.course.title, category: a.course.category, validityMonths: a.course.validityMonths, passingScore: a.course.passingScore } : undefined,
    personId: a.userId, personName: p?.name || 'Former employee', personRole: p?.role || null, locationId: p?.locationId || null,
    status: assignmentStatus(a, now), storedStatus: a.status, assignedAt: a.assignedAt, dueDate: a.dueDate, notes: a.notes,
    daysOverdue: assignmentStatus(a, now) === 'OVERDUE' ? Math.floor((now - new Date(a.dueDate)) / 86400000) : 0,
    completion: a.completion ? { id: a.completion.id, completedAt: a.completion.completedAt, expiresAt: a.completion.expiresAt, score: a.completion.score, passed: a.completion.passed, certificateNumber: a.completion.certificateNumber, instructorName: a.completion.instructorName } : null,
  };
}

router.get('/assignments', h('list assignments', async (req, res) => {
  const { status, courseId, personId, search } = req.query;
  const now = new Date();
  const where = {};
  if (courseId) where.courseId = String(courseId);
  if (personId) where.userId = String(personId);
  if (status === 'COMPLETED') where.OR = [{ status: 'COMPLETED' }, { completion: { isNot: null } }];
  else if (status === 'OPEN' || status === 'OVERDUE') { where.status = { notIn: ['COMPLETED', 'WAIVED', 'CANCELLED'] }; where.completion = { is: null }; if (status === 'OVERDUE') where.dueDate = { lt: now }; }
  else if (status && ['WAIVED', 'CANCELLED'].includes(status)) where.status = status;
  const [rows, people] = await Promise.all([
    prisma.safetyTrainingAssignment.findMany({ where, include: { course: true, completion: true }, orderBy: { dueDate: 'asc' }, take: 1000 }),
    loadPeople(),
  ]);
  let out = rows.map((a) => shapeAssignment(a, people, now));
  if (search) { const q = String(search).toLowerCase(); out = out.filter((a) => a.personName.toLowerCase().includes(q) || a.course?.title.toLowerCase().includes(q)); }
  res.json(out);
}));

router.post('/assignments', h('assign training', async (req, res) => {
  const { courseId, personIds = [], roles = [], dueDate, notes } = req.body || {};
  if (!courseId) refuse(400, 'Pick a course');
  const due = new Date(dueDate);
  if (!dueDate || Number.isNaN(due.getTime())) refuse(400, 'Give a due date');
  if (!Array.isArray(personIds) || !Array.isArray(roles)) refuse(400, 'personIds and roles must be lists');
  if (!personIds.length && !roles.length) refuse(400, 'Pick at least one person or role');
  const course = await prisma.safetyTrainingCourse.findUnique({ where: { id: String(courseId) } });
  if (!course) refuse(404, 'Course not found');
  if (!course.isActive) refuse(409, 'This course is switched off. Switch it on before assigning it.');
  const people = await loadPeople();
  const wanted = new Set(personIds.map(String));
  for (const id of wanted) if (!people.has(id)) refuse(400, 'One of the people picked is not an active employee');
  const roleSet = new Set(roles.map(String));
  for (const p of people.values()) if (roleSet.has(p.role)) wanted.add(p.id);
  if (!wanted.size) refuse(400, 'Nobody holds the roles picked');
  // A person who already has this course open keeps that assignment.
  const open = await prisma.safetyTrainingAssignment.findMany({ where: { courseId: course.id, userId: { in: [...wanted] }, status: { notIn: ['COMPLETED', 'WAIVED', 'CANCELLED'] }, completion: { is: null } }, select: { userId: true } });
  const already = new Set(open.map((o) => o.userId));
  const toMake = [...wanted].filter((id) => !already.has(id));
  const made = await prisma.$transaction(async (tx) => {
    const rows = [];
    for (const userId of toMake) {
      rows.push(await tx.safetyTrainingAssignment.create({ data: { tenantId: course.tenantId, courseId: course.id, userId, assignedById: req.user.id, dueDate: due, notes: notes ? String(notes).slice(0, 2000) : null } }));
    }
    if (roleSet.size) {
      const kept = Array.isArray(course.requiredForRoles) ? course.requiredForRoles : [];
      const merged = [...new Set([...kept, ...roleSet])];
      if (merged.length !== kept.length) await tx.safetyTrainingCourse.update({ where: { id: course.id }, data: { requiredForRoles: merged } });
    }
    return rows;
  });
  await audit(prisma, req, { resourceType: 'SafetyTrainingCourse', resourceId: course.id, action: 'training.assign', details: { assigned: made.length, skippedAlreadyOpen: already.size, roles: [...roleSet] } });
  res.status(201).json({ assigned: made.length, alreadyAssigned: already.size, ids: made.map((m) => m.id) });
}));

router.patch('/assignments/:id', h('update an assignment', async (req, res) => {
  const { data, error } = readFields(req.body, { dueDate: { type: 'date' }, notes: { type: 'string', maxLength: 2000 }, status: { type: 'enum', values: ['ASSIGNED', 'IN_PROGRESS', 'WAIVED', 'CANCELLED'] } });
  if (error) refuse(400, error);
  if (!Object.keys(data).length) refuse(400, 'Nothing to change');
  const found = await prisma.safetyTrainingAssignment.findUnique({ where: { id: req.params.id }, include: { completion: true } });
  if (!found) refuse(404, 'Assignment not found');
  if (found.completion || found.status === 'COMPLETED') refuse(409, 'This training is already completed and cannot be changed.');
  try {
    const a = await prisma.safetyTrainingAssignment.update({ where: { id: found.id }, data });
    await audit(prisma, req, { resourceType: 'SafetyTrainingAssignment', resourceId: a.id, action: 'training.assignment.update', details: { ...data } });
    res.json(a);
  } catch (e) {
    if (e?.code === 'P2002') refuse(409, 'This person already has this course due on that date.');
    throw e;
  }
}));

async function recordCompletion(tx, req, { assignment, course, body }) {
  const completedAt = body.completedAt ? new Date(body.completedAt) : new Date();
  if (Number.isNaN(completedAt.getTime())) refuse(400, 'completedAt must be a date');
  if (completedAt > new Date(Date.now() + 60000)) refuse(400, 'Training cannot be completed in the future');
  const score = body.score == null || body.score === '' ? null : Number(body.score);
  if (score != null && !(Number.isFinite(score) && score >= 0 && score <= 100)) refuse(400, 'score must be between 0 and 100');
  if (!scorePasses(score, course.passingScore)) refuse(422, `A score of ${score ?? 'none'} is below the passing score of ${course.passingScore}. The training stays open.`);
  const text = (v, n) => (v == null || v === '' ? null : String(v).slice(0, n));
  const completion = await tx.safetyTrainingCompletion.create({ data: {
    assignmentId: assignment.id, courseId: course.id, userId: assignment.userId, completedAt,
    expiresAt: certificateExpiry(completedAt, course.validityMonths), score: score == null ? null : Math.round(score), passed: true,
    instructorId: req.user.id, instructorName: text(body.instructorName, 120), certificateNumber: text(body.certificateNumber, 80), notes: text(body.notes, 2000),
  } });
  await tx.safetyTrainingAssignment.update({ where: { id: assignment.id }, data: { status: 'COMPLETED' } });
  return completion;
}

router.post('/assignments/:id/complete', h('record a completion', async (req, res) => {
  const completion = await prisma.$transaction(async (tx) => {
    const assignment = await tx.safetyTrainingAssignment.findUnique({ where: { id: req.params.id }, include: { course: true, completion: { select: { id: true } } } });
    if (!assignment) refuse(404, 'Assignment not found');
    if (assignment.completion || assignment.status === 'COMPLETED') refuse(409, 'This training is already recorded as completed.');
    if (['WAIVED', 'CANCELLED'].includes(assignment.status)) refuse(409, `This assignment was ${assignment.status.toLowerCase()} and cannot be completed.`);
    return recordCompletion(tx, req, { assignment, course: assignment.course, body: req.body || {} });
  });
  await audit(prisma, req, { resourceType: 'SafetyTrainingCompletion', resourceId: completion.id, action: 'training.complete', details: { assignmentId: req.params.id, expiresAt: completion.expiresAt } });
  res.status(201).json(completion);
}));

router.post('/completions', h('record a completion', async (req, res) => {
  const { courseId, personId } = req.body || {};
  if (!courseId || !personId) refuse(400, 'Pick a course and a person');
  const people = await loadPeople();
  if (!people.has(String(personId))) refuse(400, 'That person is not an active employee');
  const completion = await prisma.$transaction(async (tx) => {
    const course = await tx.safetyTrainingCourse.findUnique({ where: { id: String(courseId) } });
    if (!course) refuse(404, 'Course not found');
    // Done without an assignment (a walk-in class, an outside certificate): an assignment is made for it
    // so the record has one place, and an open one for the same course is closed by it.
    const open = await tx.safetyTrainingAssignment.findFirst({ where: { courseId: course.id, userId: String(personId), status: { notIn: ['COMPLETED', 'WAIVED', 'CANCELLED'] }, completion: { is: null } } });
    const completedAt = req.body.completedAt ? new Date(req.body.completedAt) : new Date();
    const assignment = open || await tx.safetyTrainingAssignment.create({ data: { tenantId: course.tenantId, courseId: course.id, userId: String(personId), assignedById: req.user.id, assignedAt: completedAt, dueDate: completedAt, notes: 'Recorded as completed' } });
    return recordCompletion(tx, req, { assignment, course, body: req.body });
  });
  await audit(prisma, req, { resourceType: 'SafetyTrainingCompletion', resourceId: completion.id, action: 'training.complete', details: { courseId, personId } });
  res.status(201).json(completion);
}));

// ── Certificates: newest passed completion per person and course ────────────────────────────────
async function latestCertificates(where = {}) {
  const rows = await prisma.safetyTrainingCompletion.findMany({ where: { passed: true, ...where }, include: { course: { select: { id: true, code: true, title: true, category: true, validityMonths: true, isActive: true } } }, orderBy: { completedAt: 'desc' } });
  const latest = new Map();
  for (const r of rows) { const k = `${r.userId}:${r.courseId}`; if (!latest.has(k)) latest.set(k, r); }
  return [...latest.values()];
}

router.get('/expiring', h('list expiring certificates', async (req, res) => {
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 60));
  const now = new Date();
  const until = new Date(now.getTime() + days * 86400000);
  const [certs, people] = await Promise.all([latestCertificates({ expiresAt: { not: null, lte: until } }), loadPeople()]);
  // A certificate that has run out but was renewed since is not listed: only each person's newest counts.
  const renewed = await latestCertificates({ userId: { in: certs.map((c) => c.userId) }, courseId: { in: certs.map((c) => c.courseId) } });
  const newest = new Map(renewed.map((r) => [`${r.userId}:${r.courseId}`, r.id]));
  res.json(certs.filter((c) => newest.get(`${c.userId}:${c.courseId}`) === c.id && people.has(c.userId)).map((c) => ({
    completionId: c.id, personId: c.userId, personName: people.get(c.userId).name, personRole: people.get(c.userId).role, course: c.course,
    completedAt: c.completedAt, expiresAt: c.expiresAt, status: certificateStatus(c.expiresAt, now), daysLeft: Math.floor((new Date(c.expiresAt) - now) / 86400000),
  })).sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt)));
}));

// ── Dashboard ──────────────────────────────────────────────────────────────────────────────────
router.get('/summary', h('read the training summary', async (req, res) => {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [people, courses, certs, openAssignments, recent, completedThisMonth] = await Promise.all([
    loadPeople(),
    prisma.safetyTrainingCourse.findMany({ where: { isActive: true }, select: { id: true, code: true, title: true, category: true, requiredForRoles: true } }),
    latestCertificates(),
    prisma.safetyTrainingAssignment.findMany({ where: { status: { notIn: ['COMPLETED', 'WAIVED', 'CANCELLED'] }, completion: { is: null } }, include: { course: true } }),
    prisma.safetyTrainingCompletion.findMany({ where: { passed: true }, include: { course: { select: { id: true, code: true, title: true, category: true } } }, orderBy: { completedAt: 'desc' }, take: 10 }),
    prisma.safetyTrainingCompletion.count({ where: { passed: true, completedAt: { gte: monthStart } } }),
  ]);
  const certBy = new Map(certs.map((c) => [`${c.userId}:${c.courseId}`, c]));
  const openBy = new Map(openAssignments.map((a) => [`${a.userId}:${a.courseId}`, a]));
  const trained = new Set([...certs.map((c) => c.userId), ...openAssignments.map((a) => a.userId)]);
  // Who must hold what: every open assignment, every certificate held, and every course required for the person's role.
  let compliant = 0;
  let tracked = 0;
  for (const p of people.values()) {
    const required = new Set(courses.filter((c) => Array.isArray(c.requiredForRoles) && c.requiredForRoles.includes(p.role)).map((c) => c.id));
    for (const k of [...certBy.keys(), ...openBy.keys()]) if (k.startsWith(`${p.id}:`)) required.add(k.split(':')[1]);
    if (!required.size && !trained.has(p.id)) continue;
    tracked += 1;
    const standings = [...required].map((cid) => {
      const s = courseStanding({ completion: certBy.get(`${p.id}:${cid}`), assignment: openBy.get(`${p.id}:${cid}`) }, now);
      return s === 'ASSIGNED' ? 'NA' : s;
    });
    if (isCompliant(standings)) compliant += 1;
  }
  const expiring = certs.filter((c) => people.has(c.userId) && certificateStatus(c.expiresAt, now) === 'EXPIRING');
  const expired = certs.filter((c) => people.has(c.userId) && certificateStatus(c.expiresAt, now) === 'EXPIRED');
  const overdue = openAssignments.filter((a) => people.has(a.userId) && assignmentStatus(a, now) === 'OVERDUE');
  const name = (id) => people.get(id)?.name || 'Former employee';
  const byCategory = {};
  for (const c of certs) if (people.has(c.userId) && certificateStatus(c.expiresAt, now) !== 'EXPIRED') byCategory[c.course.category] = (byCategory[c.course.category] || 0) + 1;
  res.json({
    stats: {
      peopleTracked: tracked, people: people.size, fullyCompliant: compliant, complianceRate: tracked ? Math.round((compliant / tracked) * 100) : null,
      expiringCerts: expiring.length, expiredCerts: expired.length, overdueTraining: overdue.length, openAssignments: openAssignments.length,
      completedThisMonth, activeCourses: courses.length, warningDays: EXPIRY_WARNING_DAYS,
    },
    expiring: expiring.sort((a, b) => a.expiresAt - b.expiresAt).slice(0, 25).map((c) => ({ completionId: c.id, personId: c.userId, personName: name(c.userId), course: c.course, expiresAt: c.expiresAt, daysLeft: Math.floor((c.expiresAt - now) / 86400000) })),
    expired: expired.sort((a, b) => b.expiresAt - a.expiresAt).slice(0, 25).map((c) => ({ completionId: c.id, personId: c.userId, personName: name(c.userId), course: c.course, expiresAt: c.expiresAt })),
    overdue: overdue.sort((a, b) => a.dueDate - b.dueDate).slice(0, 25).map((a) => shapeAssignment(a, people, now)),
    recent: recent.map((c) => ({ id: c.id, personId: c.userId, personName: name(c.userId), course: c.course, completedAt: c.completedAt, score: c.score, expiresAt: c.expiresAt })),
    byCategory,
  });
}));

// ── My training ────────────────────────────────────────────────────────────────────────────────
router.get('/my', h('read your training', async (req, res) => {
  const now = new Date();
  const operator = await prisma.operator.findFirst({ where: { userId: req.user.id }, select: { id: true } });
  const ids = [req.user.id, ...(operator ? [operator.id] : [])];
  const [completions, assignments] = await Promise.all([
    prisma.safetyTrainingCompletion.findMany({ where: { userId: { in: ids } }, include: { course: true }, orderBy: { completedAt: 'desc' } }),
    prisma.safetyTrainingAssignment.findMany({ where: { userId: { in: ids }, status: { notIn: ['COMPLETED', 'WAIVED', 'CANCELLED'] }, completion: { is: null } }, include: { course: true }, orderBy: { dueDate: 'asc' } }),
  ]);
  const newest = new Map();
  for (const c of completions) if (c.passed && !newest.has(c.courseId)) newest.set(c.courseId, c);
  res.json({
    person: { id: req.user.id, name: `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim(), role: req.user.role },
    certificates: [...newest.values()].map((c) => ({
      id: c.id, course: { id: c.course.id, code: c.course.code, title: c.course.title, category: c.course.category, deliveryMethod: c.course.deliveryMethod, validityMonths: c.course.validityMonths },
      completedAt: c.completedAt, expiresAt: c.expiresAt, score: c.score, certificateNumber: c.certificateNumber, instructorName: c.instructorName,
      status: certificateStatus(c.expiresAt, now), daysLeft: c.expiresAt ? Math.floor((c.expiresAt - now) / 86400000) : null,
    })),
    history: completions.map((c) => ({ id: c.id, courseTitle: c.course.title, completedAt: c.completedAt, score: c.score, passed: c.passed })),
    pending: assignments.map((a) => ({ id: a.id, course: { id: a.course.id, code: a.course.code, title: a.course.title, category: a.course.category, durationMinutes: a.course.durationMinutes, deliveryMethod: a.course.deliveryMethod }, dueDate: a.dueDate, status: assignmentStatus(a, now), notes: a.notes })),
  });
}));

// ── Competency matrix ──────────────────────────────────────────────────────────────────────────
router.get('/matrix', h('read the competency matrix', async (req, res) => {
  const now = new Date();
  const { locationId, category } = req.query;
  const where = { isActive: true, status: { not: 'TERMINATED' } };
  if (locationId) where.homeLocationId = String(locationId);
  const [operators, courses, types, certs, open] = await Promise.all([
    prisma.operator.findMany({ where, include: { skills: { where: { isActive: true } }, homeLocation: { select: { id: true, code: true, name: true } }, homeWorkCenter: { select: { id: true, code: true, name: true } } }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] }),
    prisma.safetyTrainingCourse.findMany({ where: { isActive: true, ...(category && { category: String(category) }) }, orderBy: [{ category: 'asc' }, { title: 'asc' }], select: { id: true, code: true, title: true, category: true, validityMonths: true } }),
    prisma.workCenterType.findMany({ where: { isActive: true }, orderBy: { label: 'asc' }, select: { id: true, label: true } }),
    latestCertificates(),
    prisma.safetyTrainingAssignment.findMany({ where: { status: { notIn: ['COMPLETED', 'WAIVED', 'CANCELLED'] }, completion: { is: null } }, select: { id: true, userId: true, courseId: true, dueDate: true, status: true } }),
  ]);
  const certBy = new Map(certs.map((c) => [`${c.userId}:${c.courseId}`, c]));
  const openBy = new Map(open.map((a) => [`${a.userId}:${a.courseId}`, a]));
  const rows = operators.map((o) => {
    const pid = o.userId || o.id;
    const cells = {};
    for (const c of courses) {
      const cert = certBy.get(`${pid}:${c.id}`);
      const a = openBy.get(`${pid}:${c.id}`);
      cells[c.id] = { standing: courseStanding({ completion: cert, assignment: a }, now), expiresAt: cert?.expiresAt || null, completedAt: cert?.completedAt || null, dueDate: a?.dueDate || null, assignmentId: a?.id || null };
    }
    const skills = {};
    for (const s of o.skills) skills[s.workCenterTypeId] = { level: s.skillLevel, expiresAt: s.expiresAt, certifiedDate: s.certifiedDate, expired: Boolean(s.expiresAt && s.expiresAt <= now) };
    const standings = Object.values(cells).map((c) => (c.standing === 'NONE' || c.standing === 'ASSIGNED' ? 'NA' : c.standing));
    return {
      operatorId: o.id, personId: pid, employeeCode: o.employeeCode, name: `${o.firstName} ${o.lastName}`, status: o.status,
      location: o.homeLocation, workCenter: o.homeWorkCenter, cells, skills, compliant: isCompliant(standings),
      gaps: Object.values(cells).filter((c) => ['EXPIRED', 'OVERDUE'].includes(c.standing)).length,
    };
  });
  const locations = await prisma.location.findMany({ where: { id: { in: [...new Set((await prisma.operator.findMany({ where: { isActive: true }, select: { homeLocationId: true } })).map((o) => o.homeLocationId).filter(Boolean))] } }, select: { id: true, code: true, name: true }, orderBy: { name: 'asc' } });
  res.json({ courses, workCenterTypes: types, rows, locations });
}));

router.put('/matrix/skill', h('set a machine skill', async (req, res) => {
  const { data, error } = readFields(req.body, {
    operatorId: { type: 'id', required: true }, workCenterTypeId: { type: 'id', required: true },
    skillLevel: { type: 'enum', values: [...SKILL_LEVELS, 'NONE'], required: true }, expiresAt: { type: 'date' }, certificationRef: { type: 'string', maxLength: 120 },
  }, { creating: true });
  if (error) refuse(400, error);
  const [op, type] = await Promise.all([
    prisma.operator.findUnique({ where: { id: data.operatorId }, select: { id: true } }),
    prisma.workCenterType.findUnique({ where: { id: data.workCenterTypeId }, select: { id: true } }),
  ]);
  if (!op) refuse(404, 'Operator not found');
  if (!type) refuse(404, 'Kind of machine not found');
  const key = { operatorId_workCenterTypeId: { operatorId: data.operatorId, workCenterTypeId: data.workCenterTypeId } };
  let skill;
  if (data.skillLevel === 'NONE') {
    skill = await prisma.operatorSkill.updateMany({ where: { operatorId: data.operatorId, workCenterTypeId: data.workCenterTypeId }, data: { isActive: false } });
  } else {
    const fields = { skillLevel: data.skillLevel, expiresAt: data.expiresAt ?? null, certificationRef: data.certificationRef ?? null, isActive: true };
    skill = await prisma.operatorSkill.upsert({ where: key, create: { operatorId: data.operatorId, workCenterTypeId: data.workCenterTypeId, ...fields }, update: { ...fields, certifiedDate: new Date() } });
  }
  await audit(prisma, req, { resourceType: 'OperatorSkill', resourceId: data.operatorId, action: 'training.skill.set', details: { workCenterTypeId: data.workCenterTypeId, skillLevel: data.skillLevel } });
  res.json(skill);
}));

export default router;
