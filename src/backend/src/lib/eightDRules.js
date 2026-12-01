/**
 * The eight disciplines (8D) a corrective action is worked through, for a supplier SCAR and for an
 * internal CAR alike. Pure rules: no database.
 *
 *   D1 team, D2 problem, D3 containment, D4 root cause, D5 corrective action chosen,
 *   D6 corrective action in place and checked, D7 recurrence prevented, D8 closed and recognised.
 *
 * The steps are done in order: a root cause is not signed off before the problem is described.
 * Each step needs a sentence saying what was done.
 */
export const EIGHT_D = [
  { step: 1, code: 'D1', title: 'Team', hint: 'Who is working on it, here and at the supplier.', dueDays: 2 },
  { step: 2, code: 'D2', title: 'Problem description', hint: 'What is wrong, how much, where it was found.', dueDays: 3 },
  { step: 3, code: 'D3', title: 'Interim containment', hint: 'What stops more of it reaching anyone today.', dueDays: 5 },
  { step: 4, code: 'D4', title: 'Root cause', hint: 'Why it happened and why it was not caught.', dueDays: 14 },
  { step: 5, code: 'D5', title: 'Permanent corrective action', hint: 'What will be changed for good.', dueDays: 21 },
  { step: 6, code: 'D6', title: 'Implement and validate', hint: 'The change is in place and proved to work.', dueDays: 35 },
  { step: 7, code: 'D7', title: 'Prevent recurrence', hint: 'Procedures, training and controls updated.', dueDays: 45 },
  { step: 8, code: 'D8', title: 'Closure', hint: 'Results confirmed and the team thanked.', dueDays: 50 },
];
export const STEP_COUNT = EIGHT_D.length;
export const MIN_SUMMARY = 10;

const DAY = 86400000;
/** A date at midnight UTC, `days` after `from`. Due dates are days, not moments. */
export function addDays(from, days) {
  const d = new Date(from);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + days * DAY);
}

/** The eight step rows of a new SCAR or CAR, each with its due date counted from `start`. */
export function newSteps(start = new Date()) {
  return EIGHT_D.map((d) => ({ step: d.step, dueDate: addDays(start, d.dueDays) }));
}

/** Steps as the screens show them: every step, done or not, with its name. Missing rows read as not started. */
export function describeSteps(rows = [], today = new Date()) {
  const by = new Map(rows.map((r) => [r.step, r]));
  const cut = addDays(today, 0);
  return EIGHT_D.map((d) => {
    const r = by.get(d.step) || {};
    const done = Boolean(r.completedAt);
    return {
      step: d.step, code: d.code, title: d.title, hint: d.hint, summary: r.summary || null,
      dueDate: r.dueDate || null, completedAt: r.completedAt || null, completedById: r.completedById || null,
      done, overdue: !done && Boolean(r.dueDate) && new Date(r.dueDate) < cut,
    };
  });
}

/** How many steps are done, counted from D1 with no gap. */
export function stepsDone(rows = []) {
  const done = new Set(rows.filter((r) => r.completedAt).map((r) => r.step));
  let n = 0;
  while (n < STEP_COUNT && done.has(n + 1)) n += 1;
  return n;
}

/** The step being worked on now (1 to 8), or null when all eight are done. */
export const currentStep = (rows) => (stepsDone(rows) >= STEP_COUNT ? null : stepsDone(rows) + 1);

/**
 * May this step be signed off? Returns null when it may, otherwise the reason.
 * `open` is false for a record that is closed or cancelled (and for a SCAR not yet issued).
 */
export function completeDenial(rows, step, summary, { open = true, notOpenReason = 'This record is not open' } = {}) {
  const n = Number(step);
  if (!Number.isInteger(n) || n < 1 || n > STEP_COUNT) return 'There is no such step';
  if (!open) return notOpenReason;
  const done = stepsDone(rows);
  if (n <= done) return `${EIGHT_D[n - 1].code} is already signed off`;
  if (n > done + 1) return `${EIGHT_D[done].code} (${EIGHT_D[done].title}) comes first`;
  if (String(summary || '').trim().length < MIN_SUMMARY) return `Say what was done for ${EIGHT_D[n - 1].code} (at least ${MIN_SUMMARY} characters)`;
  return null;
}

/**
 * May a step be reopened? Only the last one signed off, so the order is kept.
 * Returns null when it may, otherwise the reason.
 */
export function reopenDenial(rows, step, { open = true } = {}) {
  const n = Number(step);
  if (!open) return 'This record is closed';
  const done = stepsDone(rows);
  if (!done) return 'No step is signed off yet';
  if (n !== done) return `Only the last step signed off (${EIGHT_D[done - 1].code}) can be reopened`;
  return null;
}

/** The effectiveness check comes after the corrective action is in place (D6). */
export const EFFECTIVENESS_AFTER_STEP = 6;
export const RESULTS = ['EFFECTIVE', 'NOT_EFFECTIVE'];

/** May the effectiveness check be recorded? null when it may. */
export function effectivenessDenial(rows, result, notes) {
  if (!RESULTS.includes(result)) return 'Say whether the corrective action was effective or not';
  if (stepsDone(rows) < EFFECTIVENESS_AFTER_STEP) return 'The corrective action has to be in place first (D6 signed off)';
  if (String(notes || '').trim().length < MIN_SUMMARY) return 'Say what was checked and what was found';
  return null;
}

/**
 * A check that found the action not effective sends the work back to the root cause:
 * D4 and everything after it are open again. Returns the step numbers to reopen.
 */
export const stepsReopenedByFailedCheck = () => EIGHT_D.filter((d) => d.step >= 4).map((d) => d.step);

/** May it be closed? All eight steps signed off and the action proved effective. null when it may. */
export function closeDenial(rows, effectivenessResult) {
  const done = stepsDone(rows);
  if (done < STEP_COUNT) return `${EIGHT_D[done].code} (${EIGHT_D[done].title}) is not signed off yet`;
  if (effectivenessResult !== 'EFFECTIVE') return 'The effectiveness check has to be recorded as effective before closing';
  return null;
}
