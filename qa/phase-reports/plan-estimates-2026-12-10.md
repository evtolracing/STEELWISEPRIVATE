# Run-time estimates as one connected system, 2026-12-10

On 2026-12-05 the owner asked where the estimated run times come from when he plans jobs. The answer was that the Plan Job box showed no time. The order-entry times came from demo figures, and nothing tied them to the shop floor. A change on 2026-12-07 (PR 103, `502f7d9`) made the time factors and each process's minutes editable. On 2026-12-10 at 10:56 AM Pacific he wrote "fix it all and make it work together like a world class system", then "lets really make this awesome and amazing". This change does that for the way jobs are timed, from the plan through to the floor and back.

## Status: CONDITIONAL. One pull request, not merged. No database update.

## Scope and discovery

The estimate pieces on `main` (fa342c6) and how they connected:

| Piece | Where | State before this change |
|---|---|---|
| Order-line estimate (CSR intake, web shop) | `frontend/services/processingTimeMath.js` | Recipe or process minutes, editable factors (PR 103) |
| Step estimate for the master schedule | `lib/stepEstimate.js`, `lib/masterScheduleRun.js` | Written once per step and never refreshed. Recipe matched by exact work center id only |
| Plan Job box | `JobPlanningDialog.jsx`, `POST /api/jobs/:id/plan` | No time shown and no time saved. The planner could not give his own time |
| Standard-process plans (PR 113/114) | `lib/templatePlan.js` | Steps saved with no pieces and no estimate |
| Recipe screen, Work Center field | `RecipeEditorPage.jsx` | A fixed list of 14 names, not the shop's own kinds of machine |
| Actual times | `DispatchTimeLog`, `DispatchOperation.actualStart/End` | Recorded, and never compared with the estimates |
| Work order optimizer | `routes/optimizationV1.js` | Used an old BOM routing or the job's dates, not the plan |

## Findings and fixes

| ID | Sev | Finding | Fix |
|---|---|---|---|
| D-083 | P1 | Plan Job showed no time, and a planner's own time could not be given | `POST /api/jobs/:id/plan/estimate` (same arithmetic as the master schedule). The box shows each step's standard (set-up, run, recipe or typical), the job's total and a "Your minutes" field. The plan is saved with each step's estimate and its source (RECIPE, TYPICAL, PLANNER). Standard-process plans are timed too, with the line's pieces. The board's job window shows each step's time and the work still to do |
| D-084 | P1 | Once a step had an estimate it never changed, so corrected recipes never reached planned work | `refreshedEstimate`: a waiting step follows its recipe, the factors and its details on every plan run. Kept as they are: the planner's minutes, and the estimate of a step being worked or finished (actual time is measured against it). Change plan clears the estimate of a step that becomes another kind of work |
| D-085 | P1 | Recipes could not reach the shop's own kinds of machine | The Work Center field lists the shop's kinds of machine. `recipeFit` also matches by words and common names (a BRAKE recipe covers PRESS_BRAKE, a SAW recipe covers a kind named "Band Saw"), with the exact id first |
| D-086 | P2 | Nothing compared floor time with estimates | New Measured times tab under Admin, Processing Recipes (`GET /api/processing-recipes/measured`, `lib/measuredTimes.js`). Once five steps planned from a recipe are finished, each kind of machine shows its median actual-to-estimate ratio, with a verdict and a suggested run time. "Open the recipe at N min" fills the recipe in for a person to save. Nothing is changed automatically |
| D-087 | P3 | The optimizer ignored the plan | `estimateOf` prefers the plan's remaining step minutes (PLAN_STEPS) |
| D-088 | P3 | Found by this gate: Master Schedule status colours under 4.5 contrast (At risk 3.08, Not started 2.68) | #b45309 and #6d6d6d |

## Root cause

The estimate was built as a scheduling detail that the master schedule filled in later. It was never treated as a planning fact that a planner sees, owns and can correct. Recipes were keyed to a fixed list of names, not to the shop's kinds of machine. No feedback path read actual time.

## Design decisions (engineering, reversible, no owner decision needed)

- **One arithmetic.** Plan Job, the plan save, standard-process plans and the master schedule all call `estimateStep`. The order-line preview keeps its own module (`processingTimeMath.js`, for order-entry processes, not machine kinds), with the same factors document.
- **A planner's minutes win and stay.** A plan run never overwrites them: the SQL guard is `estimateSource IS DISTINCT FROM 'PLANNER'`. Clearing the field puts the step back on its recipe.
- **Nothing changes a recipe by itself.** Measured times only suggest. A step planned with a planner's own minutes is not counted against the recipe.
- **Permissions.** The estimate route is a `POST` under `/api/jobs`, so it needs the same right as planning (`jobs:create`). The measured route is a read under `/api/processing-recipes`, so it is open to staff, and the branch scope limits the steps to the person's own locations.

## Database change

None. `DispatchOperation.estimatedMinutes` and `estimateSource` already exist (migration `20261209100000_master_schedule`). PLANNER is a new value of the existing text column.

## Files

Server: `lib/stepEstimate.js` (recipeFit, recipeFor by words, readPlannerMinutes, refreshedEstimate, estimateInputs), new `lib/planEstimate.js`, new `lib/measuredTimes.js`, `lib/masterScheduleRun.js`, `lib/templatePlan.js`, `lib/capacityPlan.js`, `lib/productionView.js`, `routes/jobs.js`, `routes/processingRecipes.js`, `routes/optimizationV1.js`.
Screens: `JobPlanningDialog.jsx`, new `jobs/planTime.js`, `BoardJobPanel.jsx`, `RecipeEditorPage.jsx`, new `processing/MeasuredTimesPanel.jsx` and `processing/measuredText.js`, `MasterSchedulePage.jsx`, `jobsApi.js`, `processingRecipesApi.js`, the manual (two paragraphs).
Tests: new `test/planEstimate.test.js` (10 tests), `test/masterSchedule.test.js` (estimate shape), new `qa/sim/plan-estimates.mjs` (23 checks), new `qa/sim/ui-plan-estimates.cjs` (13 checks), both added to `run-gates.sh`. `master-schedule.mjs` and `ui-master-schedule.cjs` now mark their fixed test minutes as PLANNER, so the plan run keeps them.

## Evidence (all run in this session, on the local QA database only)

Full `qa/tools/run-gates.sh` on commit aa08bd0. The log is in `qa/results/plan-estimates-gate-run-1.txt`.

- Unit tests: 931 of 931. Simulation, three seeds: reconciliation clean. Phases 3, 4, 5, 6, 7 and 8: 75, 66, 77, 106, 146 and 155 of the same.
- New: plan estimates 23 of 23, plan job times on screen 13 of 13. Master schedule 43 of 43, master schedule screen 17 of 17. Processing time factors 10 of 10. AI actions 58 of 58. Expedite 12 of 12. Start to floor 19 of 19. Board arrange 26 of 26.
- Phase 9 UI 232 of 232. Phase 9.5 ledger 158 of 158, UI 13 of 13. Phase 10 security 277 of 277. Phase 11 enterprise run: every condition yes, 0 deadlocks. Phase 11 scenarios 320 of 320. Phase 12 UI 4 of 4, process 23, manual 48 chapters and 166 checks. Module walk-throughs 12 of 12.
- Baseline probe: all sections pass. Changing routes with no rule: 0. Screen calls with no server route: 0 of 287. Record dropdowns with no search: 0. "Branch" texts: 0. Frontend lint: OK, whole-repository lint 0 errors. The frontend builds.
- The screenshot of the Plan Job box with a step timed and a planner's minutes is in `qa/results/ui-plan-estimates.png`.

Misses in the gate, none caused by this change's estimate code:

- Phase 12 "Security 10: secrets" (67 of 68): D-080, also on `main` since PR 110.
- Screen ratchets `screensWithNoMainHeading` 1 and `smallTargetsOnAPhone` 85: D-079, the Master Schedule screen, also on `main`.
- Screen ratchet `hardToReadTexts` 1: D-088, Master Schedule colours that show only when a job is in that state. Fixed in this change. Measured again on that screen after the fix: 0 low-contrast pairs. The full gate was not run again after this one colour change: NOT VERIFIED beyond that screen.

## Remaining

- Order-entry processes still time themselves with their own module (`processingTimeMath.js`), matched by process, not by kind of machine. The two use the same factors document but different recipe matches. Merging them is a design choice for its own change.
- Each step's actual time is compared with its estimate after the step finishes. Feeding actual time into the estimate automatically (master schedule plan, step 2) is not built. This change stops at suggestions, which a person accepts.
- The live host: NOT VERIFIED. Nothing here ran against the live database. Before the Measured times tab says anything useful there, at least five steps per recipe must be finished on the floor with time recorded.

## Directive gates

| Gate | Decision | Evidence |
|---|---|---|
| A. Build and static checks | PASS | Builds; lint 0 errors; no TypeScript by rule |
| B. Unit and integration | PASS | 931 unit; phases 3 to 8; plan estimates 23 |
| C. End-to-end and screens | PASS | ui-plan-estimates 13; Phase 9 UI 232; walk-throughs 12 |
| D. Data integrity | PASS | Plan runs write only the estimate columns, never updatedAt, never a planner's minutes; reconciliation clean |
| E. Security and access | PASS | Estimate needs the planning right; anonymous 401; Phase 10 277 of 277 |
| F. Reliability | PASS | Estimate refresh is inside the existing plan run, which gives way under load; Phase 11 0 deadlocks |
| G. Performance | PASS | Phase 11 limits met; real-data routes within limits |
| H. Usability and accessibility | CONDITIONAL | New screens labelled; D-088 fixed and re-measured on its screen; D-079 still open on `main` |
| I. Documentation | PASS | This report; defect register D-083 to D-088; manual |
| J. Release readiness | CONDITIONAL | Not merged; live NOT VERIFIED |

Readiness decision: **CONDITIONAL**. It becomes PASS on the owner's merge. No database update is needed.
