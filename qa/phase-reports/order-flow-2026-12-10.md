# Order flow across locations and standard processes, 2026-12-10

The owner asked on 2026-12-10: "make sure the life cycle of an order is correct. If planning includes going to another location then the job needs to move accordingly in transfers and throughout the system and shipped. Do a full audit on this process of all types then run 100 test orders transferring, moving, doing full life cycles. ... If the order has standard process from a template sales needs to be able to select that process template and the jobs skip planning and go straight to the machines through the scheduler. If there is no standard template process chosen by sales it then goes to planning."

## Status: CONDITIONAL. One pull request, not merged. One database update for the owner to apply. Three known misses in the full gate, none caused by this change once fixed (section 4).

## 1. Audit: every way an order comes in, followed to the truck

How a job moves through the system (before and after this change):

`Order line` → `work order + job (ORDERED)` → `plan (SCHEDULED)` → `started (IN_PROCESS): steps on machines` → `steps run` → `WAITING_QC` → `PACKAGING` → `READY_TO_SHIP` → `shipment dispatched (invoice raised)` → `delivered`, order COMPLETE.

### Order types

| How the order comes in | Where | Makes jobs? | Standard process | Finding |
|---|---|---|---|---|
| Desk order (phone, email, counter at the desk) | `routes/intakeOrders.js` POST `/api/orders/intake`, `/submit` → `workOrdersFor` | Yes, one job per processed line | Picked per line in order entry (Processing menu > Standard processes). Now saved as `OrderLine.processTemplateId` and used | Before: only the step list was saved in the line's notes and every job waited in planning. Fixed (D-075). |
| Quote accepted into an order | `routes/quotes.js` POST `/:id/accept`, then create work orders | Yes | Quote lines carry no standard process, so these jobs go to planning | Open (D-078). Tested: 5 orders in the 100. |
| Web store order accepted (one or bulk) | `routes/onlineOrders.js` → `workOrdersFor` | Yes | No picker in the web store; goes to planning | Open (D-078). Same job path as the desk order. Not in the 100. |
| Order queue (bulk upload through the API) | `services/orderIntake.js` → `createOrderFromBody` → `workOrdersFor` | Yes | The API takes `processTemplateId` per line (same validation as the desk) | Same job path as the desk order. Not in the 100. |
| Work order made by hand / "make missing jobs" | `routes/workOrders.js` | Yes | None; goes to planning | Unchanged. |
| Counter sale (POS, quick sale) | `routes/pos.js`, `routes/quickSale.js` | No: sells stock on hand | n/a | Not part of the job flow. |
| Returns | `routes/returns.js` | No: receives stock back, credit | n/a | Not part of the job flow. |

### Stage by stage, across locations

| Stage | Before this change | Now |
|---|---|---|
| Plan | One location per plan (`DispatchJob.locationId`). Plan Job listed only that location's machines (`routes/jobs.js` POST `/:id/plan`) | Each step has "Done at" (`DispatchOperation.locationId`), the plan has "Ships from" (`DispatchJob.shipFromLocationId`). Machines are checked at the step's own location |
| Template | Never used by production | Job made with a usable standard process is planned from it at once and its first steps go on machines (`lib/templatePlan.js`). Otherwise planning, with the reason in the audit log and on the order screen |
| Machines and scheduler | Every step of a started job placed at the plan's location | Only the steps at the job's current location are placed; a step elsewhere waits ("done at another location first") |
| Shop floor | A step could be started wherever the plan was | A step cannot start while the job is not at its location or is on a transfer (`operationsRoutes.js`) |
| Moving between locations | Transfers carried stock items only; nothing recorded a job moving | Finishing the last step at one location makes a job transfer to the next step's location (Transfers page, "Waiting to ship"). The sender ships it with the job's reserved stock, the receiver receives it, and the job's steps there go on machines and the schedule re-plans both locations |
| Visible everywhere | Job lists and Production showed the plan's location | Jobs show at every location on their route (`lib/branchScope.js`), with "on its way to X" or "waiting to ship to X" |
| Ready to ship | Ready-to-ship list only at the selling location; job found by `Job.workCenter.locationId`, which planning never set | Listed at the dock that holds the job, whichever location sold it. A plan that ships from another location makes a job transfer there when the job is ready |
| Dispatch and invoice | Could dispatch from a dock the job never reached | Refused while a job of the shipped lines is elsewhere or on a transfer ("Job X is at ...") |
| Cancel | Cancelling a job did not touch transfers | A waiting job transfer is cancelled with the job. A shipped one must be received |

### Still open (recorded, not fixed here)

- D-076: material reserved at a location other than the job's first step is not moved there by itself.
- D-077: a location's master schedule does not show jobs coming to it until they arrive, and start-by times ignore time on the truck.
- D-078: plan change lists only the plan location's machines; a job transfer cannot be called back; quotes and the web store have no standard process picker.

## 2. What was built

| Part | Files |
|---|---|
| Database: 6 nullable columns, 2 indexes, transfer status READY allowed for job transfers only | `prisma/migrations/20261210090000_order_flow_routing`, SQL Editor file `prisma/upgrades/sql-editor/20261210090000_order_flow_routing.sql` |
| Job routing and job transfers | `lib/jobRouting.js` (new), `lib/transfers.js`, `lib/jobGates.js`, `lib/dispatchRun.js`, `lib/dispatchPlan.js`, `routes/operationsRoutes.js`, `routes/inventory.js` |
| Planning across locations | `routes/jobs.js`, `components/jobs/JobPlanningDialog.jsx` |
| Shipping by where the job is | `routes/shipments.js` |
| Seeing the job at every location on its route | `lib/branchScope.js`, `lib/productionView.js`, `components/jobs/JobFacility.jsx`, `pages/Transfers/TransfersPage.jsx` |
| Standard process rule | `lib/templatePlan.js` (new), `routes/intakeOrders.js`, `routes/processingRecipes.js` (`/process-templates`, `/operations/:id/kind`), `components/orders/ProcessingMenuBuilder.jsx`, `pages/Orders/CSRIntakePage.jsx`, `components/orders/LineItemsEditor.jsx`, `components/processing/StandardProcessesPanel.jsx` (Processing Recipes > Standard processes) |

## 3. The 100 test orders

`qa/sim/order-lifecycle.mjs`, seed 1210, local QA database, result `qa/results/order-lifecycle.json`. Three locations, real API calls as the sales, planning, operator, location manager and shipping users.

| Mix | Orders |
|---|---|
| Standard process, all at the selling location | 25 |
| Standard process on one line, planner on the other | 10 |
| Standard process done at another location | 15 |
| Standard process out to another location and back | 10 |
| Standard process that cannot be used (goes to planning) | 5 |
| Planner, one location | 15 |
| Planner, steps at two other locations, shipped from one of them | 10 |
| Planner, shipped from another location | 5 |
| Quote turned into an order | 5 |

Result: 100 of 100 orders complete, 110 jobs shipped (60 from a standard process, 50 through planning), 60 job transfers shipped and received, 245 steps run, 100 invoices for $101,490.70. 4,181 checks passed, 0 failed, 0 errors, in 66 seconds. A job cancelled while on a transfer was also checked.

The same run against `main` stops at its first new check ("a standard process template can be made": 404).

## 4. Evidence (run in this session, local QA databases only)

Full gate `qa/tools/run-gates.sh` on this branch (commit 4db771a plus the database index edit made while it ran), 2026-12-10, about 85 minutes:

- Unit tests: 920 of 920 before the gate (with the QA database). After the last edits: 919 pass, 1 skipped because that shell had no database set; nothing in that test's area changed.
- Simulation and reconciliation: 0 problems. Phase 2 integrity: 86 checks, 0 problems.
- Phases 3, 4, 5, 6 and 8: all pass (75, 66, 77, 106, 155 scenarios). Phase 9 UI: 232 of 232. Phase 9.5 load: 16 of 16. Locations: 40 of 40.
- Order burst (PR 110): 18 of 18; bulk accept screens 10 of 10. Module walk-throughs: all pass after the fix below.
- Record dropdowns with no search: 0. "Branch" and unreviewed "coil" texts: 0. Lint: 0 errors. The frontend builds.

What the gate found, and what was done:

| Miss | Cause | Now |
|---|---|---|
| Sweep E-003: 2 foreign keys without an index | This change: `DispatchJob.shipFromLocationId` and `OrderLine.processTemplateId` had no index | Indexes added to the schema, the migration and the SQL Editor file. The E-003 query on a rebuilt QA database: 0 |
| Phase 10 "Database update 17 can be rolled back ... schema matches" | The schema file was edited (the indexes above) while the gate ran on a database built before it | Rebuilt database, Phase 10 group 8 re-run: 26 of 26 (`qa/results/order-flow-reruns/phase10-group8.json`) |
| ui-order-flow: "submitting says the order is on the Order Board" | This change reworded the message after submit | The old wording is kept when jobs go to planning; the new parts are added only for standard processes. Re-run: 31 of 31 |
| Phase 7: "scheduling again changes nothing" (1 of 146) | Not reproduced | Re-run twice: 146 of 146 both times |
| Phase 11: shipment dispatched p95 6,910 ms against 6,500 ms | Under the full gate's load. `main` measured 5,624 ms on 2026-12-09 | Re-run twice on this branch alone: 6,180 ms and 5,726 ms, both within the limit, every Phase 11 condition yes (`qa/results/order-flow-reruns/`). Close to the limit: watch it |
| Screen ratchets: no main heading 1, small phone targets 85 | Master Schedule screen from PR 111; the same numbers are in `main`'s committed measurements | Recorded as D-079, not changed here |
| Phase 12 "Security 10: secrets" | A made-up connection string in `test/orderBurst.test.js` from PR 110 | Recorded as D-080, not changed here |

Other checks run in this session: the 100 orders (section 3); `test/jobRouting.test.js` 8 of 8 and `test/templatePlan.test.js` 4 of 4 (both fail without the change: the modules do not exist on `main`); the SQL Editor file run twice on a copy of the QA database with the change removed (applied, then skipped; the copy then matches the schema and the QA database).

NOT VERIFIED: anything on the live database or the hosted site; a person clicking through the new screens in a browser (they are covered only by the build, lint, dropdown and wording checks, and by the API checks of the 100 orders).

## 5. Gates A to J

| Gate | Result | Evidence |
|---|---|---|
| A. Requirements understood and traced | PASS | Section 1 maps the owner's words to each change; D-072 to D-075 |
| B. Design fits the system | PASS | Reuses the existing transfer, plan, scheduler and shipping records; one place decides a job's location (`lib/jobRouting.js`) |
| C. Code quality | PASS | Lint 0 errors; JavaScript only; record dropdowns searchable |
| D. Tests | PASS | 12 new unit tests; 100-order simulation, 4,181 checks; both fail on `main` |
| E. Security and access | CONDITIONAL | Job visibility widened only to locations on the job's route (`lib/branchScope.js`, unit tests). Phase 10 group 8 re-run passes; the full Phase 10 had 1 miss caused by the mid-run edit. D-080 is older |
| F. Data integrity | PASS | Reconciliation 0 problems; transfer status rule in the database (READY only for a job transfer); every new link indexed |
| G. Performance | CONDITIONAL | Shipment dispatch p95 missed once under the full gate, passed twice alone (section 4) |
| H. User interface | CONDITIONAL | Builds; dropdown and wording checks pass; order entry walk-through passes. New screens not clicked through in a browser |
| I. Database change safety | PASS | Additive, nullable, idempotent; SQL Editor file run twice on a copy |
| J. Documentation and handover | PASS | This report, the defect register, the owner's steps below |

Readiness: CONDITIONAL.

## 6. For the owner

- Apply `src/backend/prisma/upgrades/sql-editor/20261210090000_order_flow_routing.sql` in the Supabase SQL Editor before or with the merge. It was run twice on a copy of the QA database with the change removed: the first run applied it, the second skipped it, and the result matches the schema.
- Merge only on your word.
- After the merge, open Processing Recipes > Standard processes: it says for each standard process whether its jobs can go straight to the machines at a location, and why not.
