/**
 * Shared pieces of the training, contractor and preventive maintenance routes: the error answer,
 * the audit line, who a "person" is, and the preventive maintenance steps that other routes call
 * (a PM work order is made from a schedule; a schedule moves on when its work order is completed).
 */
import prisma from '../lib/db.js';
import { createNumbered } from '../lib/numbering.js';
import { advanceSchedule, needsWorkOrder, pmDueState } from '../lib/peopleAssetsRules.js';
import { EXTERNAL_ROLES } from '../lib/roleAccess.js';

export class Refuse extends Error {
  constructor(status, message) { super(message); this.status = status; this.refuse = true; }
}
export const refuse = (status, message) => { throw new Refuse(status, message); };

/** Wraps a handler: a refusal answers with its status and sentence, anything else with 500 and a plain sentence. */
export const handle = (area, label, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error?.refuse || error instanceof Refuse) return res.status(error.status || 400).json({ error: error.message, ...(error.busy && { code: 'BUSY' }) });
    if (error?.status === 403) return res.status(403).json({ error: error.message });
    if (error?.code === 'P2025') return res.status(404).json({ error: 'That record was not found.' });
    if (error?.code === 'P2002') return res.status(409).json({ error: 'A record with that number or name is already on file.' });
    if (error?.code === 'P2003' || error?.name === 'PrismaClientValidationError') return res.status(400).json({ error: 'A field is not valid.' });
    console.error(`${area}: ${label} failed:`, error);
    res.status(500).json({ error: `Failed to ${label}` });
  }
};

/** One line in the audit log for a change. Never fails the change it records. */
export async function audit(db, req, { resourceType, resourceId, action, details = {} }) {
  try {
    await db.auditLog.create({ data: {
      tenantId: req.user?.organizationId || null, category: 'DATA', eventType: action.toUpperCase().replace(/[^A-Z_]/g, '_'), severity: 'INFO',
      action, userId: req.user?.id || null, resourceType, resourceId: resourceId || null,
      requestPath: String(req.originalUrl || '').slice(0, 300), requestMethod: req.method, details,
    } });
  } catch (error) {
    console.error('Audit line not written:', error?.message);
  }
}

export const fullName = (p) => [p?.firstName, p?.lastName].filter(Boolean).join(' ').trim();
export const STAFF_ROLE_EXCLUDE = [...EXTERNAL_ROLES];

/**
 * Everyone training can be assigned to: staff logins, and shop-floor operators. An operator with a
 * login is the same person as that login, so their id is the login's id; an operator without one is
 * known by the operator's id. Returns a Map id -> { id, name, kind, role, locationId, operatorId, userId, employeeCode }.
 */
export async function loadPeople(db = prisma) {
  const [users, operators] = await Promise.all([
    db.user.findMany({ where: { isActive: true, role: { notIn: STAFF_ROLE_EXCLUDE }, customerId: null }, select: { id: true, firstName: true, lastName: true, role: true, homeLocationId: true, email: true, title: true } }),
    db.operator.findMany({ where: { isActive: true, status: { not: 'TERMINATED' } }, select: { id: true, userId: true, firstName: true, lastName: true, employeeCode: true, homeLocationId: true, homeWorkCenterId: true, status: true } }),
  ]);
  const people = new Map();
  for (const u of users) people.set(u.id, { id: u.id, name: fullName(u), kind: 'USER', role: u.role, title: u.title, email: u.email, locationId: u.homeLocationId, userId: u.id, operatorId: null, employeeCode: null });
  for (const o of operators) {
    const id = o.userId || o.id;
    const had = people.get(id);
    people.set(id, { ...(had || {}), id, name: had?.name || fullName(o), kind: had ? 'USER' : 'OPERATOR', role: had?.role || 'OPERATOR', locationId: o.homeLocationId || had?.locationId || null, userId: o.userId || null, operatorId: o.id, employeeCode: o.employeeCode, homeWorkCenterId: o.homeWorkCenterId });
  }
  return people;
}

// ── Preventive maintenance ─────────────────────────────────────────────────────────────────────

const OPEN_WO = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'WAITING_PARTS', 'IN_PROGRESS'];
const DONE_WO = ['COMPLETED', 'VERIFIED', 'CLOSED'];
export const woNumberFormat = (n) => `MO-${new Date().getFullYear()}-${String(n).padStart(4, '0')}`;

/**
 * Makes the PM work order for one schedule, with the template's tasks. Refused when the schedule
 * already has an open PM work order, so pressing the button twice makes one order.
 */
export async function generatePmWorkOrder(scheduleId, { userId = null, now = new Date(), db = prisma } = {}) {
  const schedule = await db.pMSchedule.findUnique({ where: { id: scheduleId }, include: { asset: true, pmTemplate: true } });
  if (!schedule) refuse(404, 'PM schedule not found');
  if (schedule.status !== 'ACTIVE') refuse(409, `A PM schedule that is ${schedule.status.toLowerCase()} does not make work orders.`);
  const open = await db.maintenanceOrder.findFirst({ where: { pmScheduleId: schedule.id, status: { in: OPEN_WO } }, select: { woNumber: true } });
  if (open) refuse(409, `This schedule already has open work order ${open.woNumber}.`);
  const t = schedule.pmTemplate;
  const due = pmDueState(schedule, schedule.asset, now);
  const tasks = Array.isArray(t?.taskList) ? t.taskList : [];
  const name = t?.name || 'Preventive maintenance';
  return createNumbered({
    count: () => db.maintenanceOrder.count(),
    format: woNumberFormat,
    create: (woNumber) => db.maintenanceOrder.create({
      data: {
        woNumber, assetId: schedule.assetId, type: 'PM', priority: due.state === 'OVERDUE' ? 'HIGH' : 'SCHEDULED',
        title: `${name}: ${schedule.asset.name}`.slice(0, 200),
        description: t?.description || null,
        status: 'SCHEDULED',
        scheduledStart: schedule.nextDueDate && schedule.nextDueDate > now ? schedule.nextDueDate : now,
        estimatedHours: t?.estimatedHours ?? null,
        lotoRequired: Boolean(t?.lotoRequired), permitRequired: Boolean(t?.permitRequired),
        pmScheduleId: schedule.id, pmTemplateId: schedule.pmTemplateId, createdBy: userId,
        tasks: tasks.length ? { create: tasks.map((task, i) => ({ sequence: i + 1, description: String(task.description || task.task || task).slice(0, 500), estimatedMinutes: task.minutes ? Number(task.minutes) : null })) } : undefined,
      },
      include: { asset: { select: { id: true, assetNumber: true, name: true } } },
    }),
  });
}

/** The server's own pass: a work order for every active schedule that is due (or due within a week) and has none open. */
export async function generateDueWorkOrders({ userId = null, now = new Date(), db = prisma } = {}) {
  const schedules = await db.pMSchedule.findMany({ where: { status: 'ACTIVE' }, include: { asset: { select: { currentHours: true, isActive: true } } } });
  const made = [];
  const skipped = [];
  for (const s of schedules) {
    if (!s.asset?.isActive || !needsWorkOrder(pmDueState(s, s.asset, now))) continue;
    try {
      made.push(await generatePmWorkOrder(s.id, { userId, now, db }));
    } catch (error) {
      if (!error?.refuse) throw error;
      skipped.push({ scheduleId: s.id, reason: error.message });
    }
  }
  return { made, skipped };
}

/**
 * A PM work order was completed or closed: its schedule moves on from that day (or meter reading),
 * and the asset's PM dates follow. Runs once per work order: a schedule already moved past this
 * completion is left alone.
 */
export async function completePmForOrder(orderId, db = prisma) {
  const mo = await db.maintenanceOrder.findUnique({ where: { id: orderId }, include: { pmSchedule: true, asset: { select: { id: true, currentHours: true } } } });
  if (!mo?.pmSchedule || !DONE_WO.includes(mo.status)) return null;
  const doneAt = mo.completedAt || mo.actualEnd || mo.closedAt || new Date();
  const s = mo.pmSchedule;
  if (s.lastCompletedDate && s.lastCompletedDate >= doneAt) return null;
  const next = advanceSchedule(s, doneAt, mo.asset?.currentHours ?? null);
  const updated = await db.pMSchedule.update({ where: { id: s.id }, data: next });
  await db.asset.update({ where: { id: mo.assetId }, data: { lastPMDate: doneAt, nextPMDueDate: updated.nextDueDate, pmComplianceStatus: 'CURRENT' } });
  return updated;
}
