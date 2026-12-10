/**
 * Standard process templates on order lines (owner, 2026-12-10: "if the order has standard process from a template sales
 * needs to be able to select that process template and the jobs skip planning and go straight to the machines through
 * the scheduler. if there is no standard template process chosen by sales it then goes to planning").
 *
 * A template (ProcessingTemplate) is a list of processes (ProcessingOperation). For the scheduler each step needs a
 * kind of work (a work center type) and a location. The kind is found, in this order: the template step's own
 * workCenterType; the process's workCenterTypeId; the type of a machine named in the process's machine list; a work
 * center type whose name matches the process's code or name. The location is the step's own, else the order's.
 *
 * When the work orders of an order are made, a line with a template gets its job planned from it at once (status
 * Planned, plan marked with the template) and its first steps are put on machines at their location, so the job is in
 * the machines' lists without anyone planning it. When a template step cannot be resolved (no kind of work, no
 * location, no machine of that kind at the location), the job goes to planning as before and the reason is kept on it.
 * The parts without database access are exported for unit tests (test/templatePlan.test.js).
 */
import { acrossBranches } from './branchScope.js';
import { planDefaults } from './planDetails.js';
import { dispatchPriorityFor } from './jobPriority.js';
import { changeJobStatusTx } from './jobGates.js';
import { placeWaitingSteps } from './dispatchRun.js';

const words = (text) => String(text || '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
const ALIASES = { BRAKE: ['BRAKE', 'BEND', 'PRESS'], BEND: ['BRAKE', 'BEND'], PACK: ['PACK', 'PACKOUT', 'PACKAGING'], CUT: ['SAW'], ROUTE: ['ROUTER', 'CNC'], GRIND: ['GRIND', 'GRINDER'], DEBURR: ['DEBURR', 'DEBURRING'] };

/**
 * The kind of work for one template step. kinds: [{ id, label, isActive }]; machines: [{ code, type }].
 * Returns { kind, how } or { error }.
 */
export function kindForStep(step, process, kinds = [], machines = []) {
  const active = kinds.filter((k) => k && k.isActive !== false);
  const known = (id) => active.find((k) => String(k.id) === String(id));
  if (step?.workCenterType) {
    return known(step.workCenterType) ? { kind: known(step.workCenterType).id, how: 'template step' } : { error: `the kind of work ${step.workCenterType} on the template is not in use` };
  }
  if (!process) return { error: 'its process is not on file' };
  if (process.workCenterTypeId) {
    return known(process.workCenterTypeId) ? { kind: known(process.workCenterTypeId).id, how: 'process' } : { error: `${process.name}: the kind of work ${process.workCenterTypeId} is not in use` };
  }
  const codes = (Array.isArray(process.machines) ? process.machines : []).map((c) => String(c).toUpperCase());
  const byMachine = machines.find((m) => codes.includes(String(m.code || '').toUpperCase()) && known(m.type));
  if (byMachine) return { kind: byMachine.type, how: `machine ${byMachine.code}` };
  const wanted = new Set(words(`${process.code} ${process.name}`).flatMap((w) => [w, ...(ALIASES[w] || [])]));
  const matches = active.filter((k) => [...words(k.id), ...words(k.label)].some((w) => wanted.has(w)));
  if (matches.length === 1) return { kind: matches[0].id, how: 'name' };
  if (matches.length > 1) {
    // More than one kind fits the name: the one a machine of the process's list is, else the closest by id.
    const exact = matches.find((k) => words(k.id).includes(words(process.code)[0]));
    if (exact) return { kind: exact.id, how: 'name' };
  }
  return { error: `${process.name}: no kind of work is set for this process. Set it on the process, or plan the job by hand.` };
}

/**
 * A template's steps as plan steps. template: { name, steps: [{ processId, seq, workCenterType?, locationId? }] };
 * processes: [{ id, name, code, machines, workCenterTypeId }]; homeLocationId: the order's location; kinds; machines:
 * [{ code, type, locationId, isActive }]; locations: [{ id, isActive }].
 * Returns { steps: [{ sequence, name, workCenterType, locationId, processId }] } or { error }.
 */
export function templateSteps({ template, processes = [], homeLocationId, kinds = [], machines = [], locations = [] }) {
  const list = (Array.isArray(template?.steps) ? template.steps : []).slice().sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
  if (!list.length) return { error: `The template ${template?.name || ''} has no steps`.replace('  ', ' ') };
  const byId = new Map(processes.map((p) => [p.id, p]));
  const inUse = new Set(locations.filter((l) => l.isActive !== false).map((l) => l.id));
  const steps = [];
  for (const [i, s] of list.entries()) {
    const process = byId.get(s.processId) || null;
    const at = s.locationId || homeLocationId || null;
    if (!at) return { error: `Step ${i + 1}: the order has no location, so the template step has nowhere to be done` };
    if (!inUse.has(at)) return { error: `Step ${i + 1}: its location is not on file or not in use` };
    const found = kindForStep(s, process, kinds, machines);
    if (found.error) return { error: `Step ${i + 1}: ${found.error}` };
    if (!machines.some((m) => m.type === found.kind && m.locationId === at && m.isActive !== false)) {
      return { error: `Step ${i + 1} (${process?.name || found.kind}): there is no ${found.kind} machine at its location` };
    }
    steps.push({ sequence: i + 1, name: process?.name || s.name || `Step ${i + 1}`, workCenterType: found.kind, locationId: at, processId: s.processId || null });
  }
  return { steps };
}

/** Reads the facts templateSteps needs. */
async function factsFor(tx, template, homeLocationId) {
  const ids = (Array.isArray(template.steps) ? template.steps : []).map((s) => s.processId).filter(Boolean);
  const [processes, kinds, locations] = await Promise.all([
    tx.processingOperation.findMany({ where: { id: { in: ids } } }),
    tx.workCenterType.findMany({ select: { id: true, label: true, isActive: true } }),
    tx.location.findMany({ select: { id: true, isActive: true } }),
  ]);
  const at = [...new Set([homeLocationId, ...(template.steps || []).map((s) => s.locationId)].filter(Boolean))];
  const machines = await tx.workCenter.findMany({ where: { OR: [{ locationId: { in: at } }, { code: { in: processes.flatMap((p) => (Array.isArray(p.machines) ? p.machines.map(String) : [])) } }] }, select: { code: true, type: true, locationId: true, isActive: true } });
  return { processes, kinds, locations, machines };
}

/**
 * Plans a new job from its line's template and puts its first steps on machines. Inside the caller's transaction.
 * Returns { planned: true, steps, placed } or { planned: false, why } (the job then goes to planning).
 */
export async function planFromTemplate(tx, { job, order, line, template, userId }) {
  return acrossBranches(async () => {
    if (!template || template.isActive === false) return { planned: false, why: 'The template picked on the line is no longer in use' };
    const facts = await factsFor(tx, template, order.locationId);
    const made = templateSteps({ template, homeLocationId: order.locationId, ...facts });
    if (made.error) return { planned: false, why: made.error };
    const known = planDefaults({ job, line, item: null });
    await changeJobStatusTx(tx, job.id, 'SCHEDULED', { from: ['ORDERED'], note: `Planned from the standard process ${template.name}`, via: 'plan', userId, skipGates: true });
    const first = made.steps[0].locationId;
    await tx.dispatchJob.deleteMany({ where: { jobId: job.id } });
    await tx.dispatchJob.create({ data: {
      jobId: job.id, jobNumber: job.jobNumber, orderId: order.id, templateId: template.id,
      materialCode: known.material || 'N/A', form: known.form || 'PLATE', grade: known.grade || null, thickness: Number(known.thicknessIn) > 0 ? Number(known.thicknessIn) : 0,
      division: template.division || 'METALS', locationId: first,
      dueDate: order.promisedDate || order.requiredDate || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      priority: dispatchPriorityFor(job.priority), customerName: order.buyer?.name || 'Customer',
      operations: { create: made.steps.map((s) => ({
        sequence: s.sequence, name: s.name, requiredWorkCenterType: s.workCenterType, requiredDivision: template.division || 'METALS',
        thickness: Number(known.thicknessIn) > 0 ? Number(known.thicknessIn) : 0, materialCode: known.material || 'N/A', locationId: s.locationId, status: 'PENDING',
      })) },
    } });
    // Straight to the machines: the steps at the job's first location are placed now (the owner's rule for templated
    // lines; a hand-planned job still waits until it is started, D-046).
    const placed = await placeWaitingSteps(tx, first, { jobId: job.id });
    return { planned: true, steps: made.steps, placed: placed.assigned.length, unplaced: placed.plan.unassigned.map((u) => u.reason) };
  });
}
