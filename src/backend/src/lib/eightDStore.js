/**
 * Saving the eight steps of a SCAR or a CAR. The rules are in lib/eightDRules.js; this writes them.
 * `owner` is { scarId } or { carId }. Every function runs in the caller's transaction.
 */
import { EIGHT_D, completeDenial, newSteps, reopenDenial } from './eightDRules.js';
import { refuse, text } from './qualityRoute.js';

/** The eight step rows for a new record. */
export const createSteps = (tx, owner, start = new Date()) => tx.eightDStep.createMany({ data: newSteps(start).map((s) => ({ ...owner, ...s })) });

export const stepsOf = (tx, owner) => tx.eightDStep.findMany({ where: owner, orderBy: { step: 'asc' } });

/** Signs a step off. Refuses out of order, without a sentence, or when the record is not open. Returns the steps after. */
export async function completeStep(tx, owner, step, summary, userId, options) {
  const rows = await stepsOf(tx, owner);
  const no = completeDenial(rows, step, summary, options);
  if (no) refuse(409, no);
  const n = Number(step);
  const claimed = await tx.eightDStep.updateMany({ where: { ...owner, step: n, completedAt: null }, data: { summary: text(summary), completedAt: new Date(), completedById: userId } });
  if (!claimed.count) refuse(409, `${EIGHT_D[n - 1].code} was just signed off by someone else. Reload and look again.`);
  return stepsOf(tx, owner);
}

/** Opens the last signed-off step again. */
export async function reopenStep(tx, owner, step, options) {
  const rows = await stepsOf(tx, owner);
  const no = reopenDenial(rows, step, options);
  if (no) refuse(409, no);
  await tx.eightDStep.updateMany({ where: { ...owner, step: Number(step) }, data: { completedAt: null, completedById: null } });
  return stepsOf(tx, owner);
}

/** Opens the given steps again (a failed effectiveness check sends the work back to the root cause). */
export const reopenSteps = (tx, owner, steps) => tx.eightDStep.updateMany({ where: { ...owner, step: { in: steps } }, data: { completedAt: null, completedById: null } });

/** Changes a step's due date, or the notes of a step not yet signed off. */
export async function editStep(tx, owner, step, { dueDate, summary }) {
  const n = Number(step);
  const row = await tx.eightDStep.findFirst({ where: { ...owner, step: n } });
  if (!row) refuse(404, 'There is no such step');
  const data = {};
  if (dueDate !== undefined) data.dueDate = dueDate;
  if (summary !== undefined) {
    if (row.completedAt) refuse(409, `${EIGHT_D[n - 1].code} is signed off. Reopen it to change what it says.`);
    data.summary = text(summary);
  }
  await tx.eightDStep.update({ where: { id: row.id }, data });
  return stepsOf(tx, owner);
}
