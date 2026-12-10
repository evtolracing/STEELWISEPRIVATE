# Master schedule and autopilot, step 1, 2026-12-09

The owner asked, at 1:23 AM Phoenix time on 2026-12-09, for the system to "schedule the jobs for the master schedule, run the shop floor, keep every job at the top of the machines job list by due date with the ability to manager override job priority ... and keep the entire job cycle on schedule and shipped out the door". The plan (https://claude.ai/artifact/49puZ5z73DaggiiehfN9ht) has six steps. At 1:30 AM he answered "go with reccoomended", which accepted three decisions:

- Each machine's list goes by **start by**: the latest time a step can start and still ship on time. It does not go by the plain ship date.
- A manager can set a priority from 1 to 5, mark a job hot, or pin it to the top, each with a reason. A pin ends on a date he sets, at most 90 days out.
- Placing work on machines and re-planning start on **Auto**. Material and shipping come later, and start on Suggest.

This change is step 1: the scheduling engine and its controls.

## Status: CONDITIONAL. One pull request, not merged. One database update for the owner to apply.

## What was built

| Part | What it does | Check that fails without it |
|---|---|---|
| Plan (`lib/masterSchedule.js`, pure) | Works out each open step's start by, from the ship date back through every step still to do. Then it orders each machine's list: the step being worked, then pinned jobs, then priority 5 down to 1, then start by. The step that is next up keeps its place unless a pin or a higher priority comes. Planned start and end follow the machine's working minutes a day and the job's step order. Each job is ON_TIME, AT_RISK (under 4 hours to spare), LATE, NO_DATE, NOT_STARTED or NOT_ON_MACHINES | `test/masterSchedule.test.js` (20 tests), including the owner's example: a job with 30 hours of work left goes ahead of one due sooner with 30 minutes left |
| Estimates (`lib/stepEstimate.js`) | A step with no estimate gets one: from its processing recipe for the kind of machine and the pieces and material, or else from the shop's typical minutes. The source (RECIPE or TYPICAL) is saved on the step, and nothing is presented as measured | unit tests; `qa/sim/master-schedule.mjs` |
| Run (`lib/masterScheduleRun.js`) | Plans one location and saves only what changed, in a few statements. It runs after a job or step changes, after Run Dispatch, after a machine's record changes, when a list is read and the plan is old or out of date, from the daily scheduled run, and on Re-plan now | `qa/sim/master-schedule.mjs` 43 checks |
| Controls | `POST /api/v1/dispatch/jobs/:jobId/priority`, `POST` and `DELETE .../pin`: each needs a reason of 3 to 300 characters and is written to the audit log. The Autopilot switch (`GET`/`PUT /api/v1/dispatch/autopilot`, Auto or Manual for placing work and for re-planning) may be changed only by a production manager, an administrator or leadership. The activity list shows what the autopilot did | sim: a scheduler sets a priority, an operator and a customer-service rep are refused, another location is refused, a scheduler cannot switch the autopilot |
| Screens | Production > Master Schedule: timeline (1, 3 or 7 days), machine lists, late and at-risk jobs, activity, Re-plan now and the Autopilot switch. A job's override dialog. On the Shop Floor list: a pin mark with the reason, a "Start by" time (red once passed), and "Will miss ship date" or "At risk" | `qa/sim/ui-master-schedule.cjs` 17 checks |

## Problems the first full run found, and what was changed

The first full run (`run-gates.sh` on this branch, before these fixes) failed on three problems caused by this change:

1. **The autopilot put a planned job's steps on machines before the job was started.** This broke the owner's rule of 2026-12-05 (D-046): a job's steps wait until it is moved to In Process. It failed `start-to-floor` 2 checks and `board-arrange` 4 checks. Now the autopilot places steps of started jobs only (`placeWaitingSteps(..., { startedOnly: true })`). Run Dispatch, pressed by a person, works as before. A planned job's steps show on the Master Schedule as "Not started yet". Proof: `start-to-floor` 19 of 19, `board-arrange` 26 of 26, and a new sim check "a planned job that is not started stays off the machines until it starts".
2. **Step starts and finishes missed their speed limit under load.** Phase 11 step started p95 was 1,252 ms, against 445 ms on `main` and a limit of 800 ms. The answer waited for the re-plan. Now the answer goes out first and the re-plan runs just after it. A later read of a machine list waits for that run, or redoes the plan if a change is newer than it. Proof: Phase 11 enterprise run, every limit met. Unit test: the answer is sent before any re-plan.
3. **A re-plan and a save could deadlock under load.** Phase 11 recorded "noServerError NO, noDeadlock NO": 5 step starts and 2 job plans failed with "deadlock detected". The run held a lock while it waited for rows that a step start had locked, and that step start was waiting for the same lock. Now a run takes its lock only if the lock is free (`pg_try_advisory_xact_lock`). It waits at most 50 ms for any row (`lock_timeout`), then gives way and tries again shortly. Proof: Phase 11 enterprise run, "0 deadlocks", no server error. Unit test on the lock rules.

The re-runs also found a fourth problem. A plan that contained a step not on any machine made PostgreSQL refuse the save ("improper binary format in array element 1"), so the plan was never stored. The rows now go as one JSON list. Proof: `master-schedule.mjs` Re-plan now, which answered 500 before.

The old expectation that only the front step of a queue gets a start time no longer holds. Every placed step now has a planned start and end from its estimate. Three Phase 7 scenarios asserted the old rule: "states a start time only for the step at the front", "work is shared ...", and "two planners scheduling ...". They now check that each step is timed from an estimate with its source on file, and that steps on one machine do not overlap. Phase 7: 146 of 146, run three times on this code.

## Database change

`20261209100000_master_schedule` adds six nullable columns to `DispatchJob` (pin: when, why, by whom and until when, planned finish, plan status). It adds four nullable columns to `DispatchOperation` (estimated minutes, estimate source, start by, place in list). Nothing existing changes. SQL Editor file: `src/backend/prisma/upgrades/sql-editor/20261209100000_master_schedule.sql`. It was run twice on a copy of the QA database with the columns removed: the first run applied it, the second skipped it, and the migration was recorded once. The owner applies it.

## Evidence (all run in this session, local QA databases only)

Second full run of `qa/tools/run-gates.sh`, on commit baea2ca plus the two test changes below:

- Unit tests: 890 of 890. Simulation, three seeds: reconciliation 0 problems. Phase 2 integrity: 86 checks, 0 problems.
- Phases 3, 4, 5, 6 and 8: all pass (75, 66, 77, 106 and 155 scenarios).
- Phase 7: 143 of 146 in the gate. The three misses were the old start-time expectation above. After the test change, 146 of 146, three runs.
- AI actions 58 of 58. Expedite 12 of 12. Master schedule 43 of 43. Start to floor 19 of 19. Board arrange 26 of 26.
- Phase 9 UI: 231 of 232. The miss is scenario 124, receiving an item, and it is also on `main`. PR 108 (D-065) made the receiver pick a form, and the test never picked one. The test now picks a form and checks that the save stays off until one is picked. Run alone: it passes with the change and fails without it.
- Phase 9.5 ledger 158 of 158. Phase 9.5 UI 13 of 13. Phase 9.5 load 16 of 16. Phase 10 security 277 of 277.
- Phase 11 enterprise run: every condition is yes, with 0 deadlocks. Phase 11 scenarios: 320 of 320.
- Phase 12 certification: 68 of 68. Phase 12 screens: 4 of 4. Process checks: 23. Manual: 48 chapters, 166 checks.
- Module walk-throughs: 11 of 11. Screen tests: every group passes. The master schedule screen: 17 of 17.
- Baseline probe: all sections pass. Department rule coverage: 0 routes with no rule. Screen calls with no server route: 0 of 287. Record dropdowns with no search: 0. "Branch" and unreviewed "coil" texts: 0. Lint: 0 errors. The frontend builds.
- Server errors the tests caused: the same list as `main` on 2026-12-07, which are deliberate failure injections and unconfigured outside services.

## Recorded, not fixed here

- D-066 (P3): `PATCH /api/v1/dispatch/work-centers/:id` drops a changed division or maximum thickness. The Shop Floor's machine dialog uses this route. It is a one-line fix and is kept for its own change.

## Not done (later steps of the plan)

- Steps 2 to 6: shop floor autopilot (actual times fed back), the cycle watcher to the truck, AI in the pickers, one-tap assistant actions, and the spending cap.
- Material reservations and shipments on Suggest: not built yet, so there is no switch for them.
- Estimates are typical service-center figures until real run times are fed back (step 2).
- The live host: NOT VERIFIED. Nothing here was run against the live database.

## Directive gates

| Gate | Decision | Evidence |
|---|---|---|
| A. Build and static checks | PASS | Frontend builds; lint 0 errors; no TypeScript by rule |
| B. Unit and integration tests | PASS | 890 unit tests (20 for this change); Phases 3 to 8 |
| C. End-to-end and screen tests | PASS | `ui-master-schedule` 17 of 17; Phase 9 UI with the receiving test fixed; module walk-throughs 11 of 11 |
| D. Data integrity | PASS | Reconciliation 0 problems; a plan run writes only its own columns and no updatedAt; overrides audited with a reason |
| E. Security and access | PASS | Overrides need production, scheduling or leadership rights and the job's location; the switch needs a production manager or above; Phase 10 277 of 277 |
| F. Reliability and recovery | PASS | A re-plan never fails a save. It gives way under load, and 0 deadlocks were recorded in Phase 11 |
| G. Performance | PASS | Phase 11, every response-time limit met; re-plan runs after the answer |
| H. Usability and accessibility | PASS | Screen ratchets within their ceilings; dropdowns searchable; "location" wording |
| I. Documentation | PASS | This report; defect register D-066; module map updated |
| J. Release readiness | CONDITIONAL | Not merged; the database update is the owner's |

Readiness decision: **CONDITIONAL**. It becomes PASS when the owner applies the database update and merges.

## Next

1. The owner reviews the pull request, applies the SQL Editor file, and says when to merge.
2. Step 2 of the plan: shop floor autopilot, with actual run times feeding the estimates.
