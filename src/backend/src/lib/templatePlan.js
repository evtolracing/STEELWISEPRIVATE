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
 * When the work orders of an order are made, a line with a template gets its job planned from it at once: status
 * Planned (the Planned Jobs column), the plan marked with the template. The owner then reviews it and presses the
 * button that moves it to In Process, which puts its steps on machines (owner, 2026-12-10: "jobs with plan selected
 * by sales should land in planned jobs to review then push the button to go to production. if no plan selected it
 * should go to planning"). Nothing is put on machines before that press (D-046 holds for templated jobs too).
 * A step whose kind of work cannot be found, or that has no machine of its kind at its location, does not send the
 * job back to New Orders: the plan is kept with that step marked for review (the review list says why), and the
 * reviewer corrects it in Change plan. Only a template that cannot make a plan at all (not in use, no steps, a
 * process or location not on file) leaves the job in New Orders, with the reason kept on it.
 * The parts without database access are exported for unit tests (test/templatePlan.test.js).
 */
import { acrossBranches } from './branchScope.js';
import { planDefaults } from './planDetails.js';
import { dispatchPriorityFor } from './jobPriority.js';
import { changeJobStatusTx } from './jobGates.js';
import { estimatePlan, loadEstimateInputs } from './planEstimate.js';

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
 * Returns { steps: [{ sequence, name, workCenterType, locationId, processId }], review: [why...] } or { error }.
 * A step whose kind or machine cannot be found is kept, with its process code as the kind, and its reason in review.
 */
export function templateSteps({ template, processes = [], homeLocationId, kinds = [], machines = [], locations = [] }) {
  const list = (Array.isArray(template?.steps) ? template.steps : []).slice().sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
  if (!list.length) return { error: `The template ${template?.name || ''} has no steps`.replace('  ', ' ') };
  const byId = new Map(processes.map((p) => [p.id, p]));
  const inUse = new Set(locations.filter((l) => l.isActive !== false).map((l) => l.id));
  const steps = [];
  const review = [];
  for (const [i, s] of list.entries()) {
    const process = byId.get(s.processId) || null;
    if (!process) return { error: `Step ${i + 1}: its process is not on file` };
    const at = s.locationId || homeLocationId || null;
    if (!at) return { error: `Step ${i + 1}: the order has no location, so the template step has nowhere to be done` };
    if (!inUse.has(at)) return { error: `Step ${i + 1}: its location is not on file or not in use` };
    const found = kindForStep(s, process, kinds, machines);
    let why = null;
    if (found.error) why = `Step ${i + 1}: ${found.error}`;
    else if (!machines.some((m) => m.type === found.kind && m.locationId === at && m.isActive !== false)) {
      why = `Step ${i + 1} (${process.name}): there is no ${found.kind} machine in use at its location. Pick a machine in Change plan.`;
    }
    if (why) review.push(why);
    steps.push({ sequence: i + 1, name: process.name || s.name || `Step ${i + 1}`, workCenterType: found.kind || String(process.code || process.type || 'UNSET'), locationId: at, processId: s.processId || null, ...(found.error && { needsKind: true }), ...(why && { review: why }) });
  }
  return { steps, review };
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
 * Plans a new job from its line's template. Inside the caller's transaction. The job lands in Planned Jobs for review;
 * nothing is put on machines until it is moved to In Process.
 * Returns { planned: true, steps, review } or { planned: false, why } (the job then stays in New Orders for planning).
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
    // Each step starts with the pieces the line was sold in (only when sold by the piece) and its time estimate, the
    // same one Plan Job shows, so the job reaches Planned Jobs already timed.
    const division = template.division || 'METALS';
    const details = made.steps.map((s) => {
      const d = { ...(known.qty ? { qty: known.qty } : {}), ...(s.review ? { notes: `To review: ${s.review}` } : {}) };
      return Object.keys(d).length ? d : null;
    });
    const timed = estimatePlan(made.steps.map((s, i) => ({ workCenterType: s.workCenterType, details: details[i] || {} })), { grade: known.grade, thickness: known.thicknessIn, division, lengthIn: Number(known.lengthIn) > 0 ? Number(known.lengthIn) : null, widthIn: Number(known.widthIn) > 0 ? Number(known.widthIn) : null }, await loadEstimateInputs(tx));
    await tx.dispatchJob.deleteMany({ where: { jobId: job.id } });
    await tx.dispatchJob.create({ data: {
      jobId: job.id, jobNumber: job.jobNumber, orderId: order.id, templateId: template.id,
      materialCode: known.material || 'N/A', form: known.form || 'PLATE', grade: known.grade || null, thickness: Number(known.thicknessIn) > 0 ? Number(known.thicknessIn) : 0,
      division, locationId: first,
      dueDate: order.promisedDate || order.requiredDate || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      priority: dispatchPriorityFor(job.priority), customerName: order.buyer?.name || 'Customer',
      operations: { create: made.steps.map((s, i) => ({
        sequence: s.sequence, name: s.name, requiredWorkCenterType: s.workCenterType, requiredDivision: division,
        thickness: Number(known.thicknessIn) > 0 ? Number(known.thicknessIn) : 0, materialCode: known.material || 'N/A', locationId: s.locationId, status: 'PENDING',
        // What the reviewer must fix before the job goes to production is shown with the step's notes.
        ...(details[i] && { details: details[i] }),
        estimatedMinutes: timed.steps[i].minutes, estimateSource: timed.steps[i].source,
      })) },
    } });
    return { planned: true, steps: made.steps, review: made.review };
  });
}
