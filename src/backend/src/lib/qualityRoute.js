/**
 * What the supplier quality and customer quality routes share: refusing with a reason, the branch
 * boundary for their own tables, people's names, paging and the audit record.
 */
import prisma from './db.js';
import { currentScope } from './branchScope.js';

export class Refuse extends Error {
  constructor(status, message, extra = null) { super(message); this.status = status; this.extra = extra; }
}
export const refuse = (status, message, extra) => { throw new Refuse(status, message, extra); };

/** Wraps a handler: a refusal answers with its reason, a bad reference with 400, anything else with 500 and no detail. */
export const handle = (area, label, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error instanceof Refuse || error?.refuse) return res.status(error.status || 400).json({ error: error.message, ...(error.extra || {}) });
    if (error?.code === 'P2003' || error?.code === 'P2025' || error?.name === 'PrismaClientValidationError') return res.status(400).json({ error: 'One of the fields is not valid' });
    console.error(`${area}: ${label} failed:`, error);
    res.status(500).json({ error: `Failed to ${label}` });
  }
};

/** The branches this request is held to, or null for every branch. */
export const branchIds = () => currentScope()?.branches ?? null;
/** A filter for a table of ours that carries locationId: the person's branches, and records that belong to none. */
export function inBranch() {
  const ids = branchIds();
  return ids ? { OR: [{ locationId: { in: ids } }, { locationId: null }] } : {};
}
/** True when a record of ours (with locationId) may be seen by this request. */
export function visible(record) {
  const ids = branchIds();
  return !ids || !record?.locationId || ids.includes(record.locationId);
}

export const text = (v, max = 4000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
export const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export const day = (v) => {
  if (!v) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
};
/** A date field of a form: null clears it, a bad date is refused. */
export function dayField(v, label) {
  const d = day(v);
  if (d === undefined) refuse(400, `${label} is not a date`);
  return d;
}
export const paging = (query, max = 200, fallback = 50) => ({
  take: Math.min(Math.max(parseInt(query.limit, 10) || fallback, 1), max),
  skip: Math.max(parseInt(query.offset, 10) || 0, 0),
});

/** { id: "First Last" } for the user ids given. */
export async function namesOf(ids) {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return {};
  const rows = await prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, firstName: true, lastName: true, email: true } });
  return Object.fromEntries(rows.map((u) => [u.id, `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email]));
}

/** A staff user id from a form, checked to exist. null when none was given. */
export async function staffId(db, id, label = 'That person') {
  if (!id) return null;
  const u = await db.user.findFirst({ where: { id: String(id), isActive: true }, select: { id: true } });
  if (!u) refuse(400, `${label} is not on file`);
  return u.id;
}

/** Writes the audit record of a change, in the caller's transaction. */
export const audit = (db, req, eventType, resourceType, resourceId, details, action = 'UPDATE') => db.auditLog.create({
  data: { category: 'WORKFLOW', eventType, action, userId: req.user?.id || null, resourceType, resourceId, details },
});

export const dec = (v) => (v == null ? null : Number(v));
