# Production readiness, Phases 0 and 2: re-baseline and engineering blockers

Written 2026-12-06. Follows the plan "Steelwise: phased plan to production" of the same day. The owner said: "lets complete each phase that you can and make it amazing". This report covers the engineering part of Phase 0 (re-baseline the register, the gates and the open tickets) and Phase 2 (the engineering blockers). Phase 1 is on the live system and is the owner's; nothing here touched it.

## Status: CONDITIONAL. Pull request 98, not merged. Two small database updates for the owner to apply.

Everything below was run in this session on local QA databases only. Where something was not run, it says NOT VERIFIED.

## What was found and fixed in the application

| What | Before | Now | Check that fails without it |
|---|---|---|---|
| Shop Floor, starting a step (daily ticket D-009) | A machine's Operator list offered people of every branch and chose the first. The server refused START for someone of another branch, so on data with people at several branches a step could not be started from the screen | The server lists the people of the machine's branch, certified first. The screen no longer falls back to everyone | `qa/sim/ui-floor-to-ship.cjs` "the machine offers only operators who may work at its branch" (5 offered, 4 from other branches, with the fix taken out) |
| Shop Floor under the upgraded build tool | After the upgrade to Vite 8 the Shop Floor drew a blank page: icons imported one file at a time arrived as objects | 92 imports in 7 files changed to imports by name | Lint rule `no-restricted-imports`; Phase 9 scenarios 3, 53, 65, 155, 160, 231 failed on the first gate run and pass now |
| Stock with no cost (K-007) | Such stock could not be listed, and cost could only be typed in the general edit form | Stock list filter "On hand with no cost on file" with the count; "Set cost" on the item, showing what the stock on hand is worth. Roles that may see cost only | `qa/sim/ui-inventory.cjs` 13 checks named "cost:"; `qa/sim/security.mjs` "a sales login may not list stock by cost" (fails with the server check taken out) |
| Contractor pre-registration (D-013) | The form waited for two lists before it showed what was already entered | The form fills at once; the lists add to it when they arrive | `qa/sim/ui-people-assets.cjs`, with the lists delayed 1.5 s |
| Tickets D-004, D-005, D-012, D-019, D-020 | Flow board cards did not open their job; returns showed a closeout warning; inspection answers were lost on Start; old stock history said "Demo stock"; backend lint errors | Fixed | `qa/sim/ui-readiness-tickets.cjs` (8), `qa/sim/ui-safety.cjs`, `src/backend/test/stockHistoryWording.test.js`, lint |
| Readability and phone use (D-022) | Job links on the workflow board 20 px high on a phone; Counter search box 14 px wide; white on white on the speed metrics bars; two skill chip colours under 4.5 to 1; two record screens with no heading when the record is not on file; five Sales Rep Mobile screens with one tab title | Fixed | `qa/sim/ui-audit.cjs` with `qa/tools/ui-audit-gate.cjs` |
| Two links between tables with no index | Contractor invitations to company and worker | Indexes added (database update) | `qa/sim/security.mjs` "every foreign key has an index" |

## Scope removed

- The second stock list (B-009, I-012): every `/api/v1/inventory` route answers 410 and names the real route; no screen reads it. Its tables stay until the owner approves removing them.
- 44 screen files nothing reached, five API clients for routes that never existed, the Order Hub pages, the sample-screen component, a BOM sample file, four unreferenced server files (D-020, D-036, X-008).
- Nine packages nothing imports (Supabase client, two ElevenLabs SDKs, lodash, dayjs, date-fns, date pickers, express-validator).
- Packages upgraded to clear every known advisory: uuid 14, react-router-dom 7, vite 8. `npm audit` reports 0 in the backend and 0 in the frontend, development packages included (E-011).

## Second order pipeline and access rules

- The Order Hub API (contacts, RFQ, quotes and orders kept in server memory under `/api/v1`) is closed. No screen called it. Each of its routes answers 410 RETIRED and names the real route. `qa/sim/phase2-integrity.mjs` checks six of them and that the routes mounted beside them still answer (B-009).
- `/api/contractors` was the one area with changing routes and no department rule (11 routes). Its rights are checked inside each handler: the registry needs the Contractors pages, and any staff member may announce a visit and run the kiosk at their own branches. Security sweep section 21 now proves it (11 checks). With the guard switched off the section fails with 8 problems.

## Manual

The chapters for safety, supplier quality, contractors, training, production quality, customer quality, maintenance, freight comparison and the Shop Floor are rewritten from the live screens. The Shop Floor chapter still described Clock In, Report Issue, Edit Time and a Complete Job button, none of which exist. No chapter is flagged as a sample. The stock chapter says how to find and enter a missing cost. `qa/tools/phase12-manual.mjs`: 48 chapters, 166 checks, 0 failed.

## Checks that were not checking

The first full gate run of this session showed two checks that could not fail:

1. **Screen measurement.** `qa/sim/ui-audit.cjs` read the folder of the retired Order Hub and stopped at start-up. The gate then judged the ceilings on `qa/results/ui-audit.json` of 2026-11-20. Repaired: the measurement skips a retired app and opens the Sales Rep Mobile screens at their real addresses; the gate moves the old result away first, so no new result is a failure. The fresh measurement is what found the readability items above.
2. **Search of the repository for secrets** (Phase 12, Security 10). It gave git two pattern flags that cannot be combined; git ended with an error and `|| true` read that as no hits. Repaired: one pattern, a search that does not run fails, and a second check proves the pattern form finds text. Result: no secret in the repository.

Also added: `qa/tools/api-contract.mjs --strict` (it now reads the routes from the running server: 0 of 287 screen calls without a route) in the gate and the nightly run, and the ten module walk-throughs as a step of the gate on their own database.

Out-of-date checks brought up to date, each because the application had changed on purpose since the check was written: Phase 2 integrity (step placement), Phase 3 (inspection before shipping), Phase 9 (old addresses that redirect, template codes kept in capitals, the customer list), Phase 12 dashboard 7 (the executive cockpit is live, so it is checked against the database, not for a sample label), order to dispatch, production screens, ledger start speed, machine move.

## Register

`qa/tools/readiness-findings.mjs` brings `findings.json` up to date. A status changed only where a check run in this session shows it. No finding was removed.

| Status | Before | Now |
|---|---|---|
| VERIFIED FIXED | 348 | 368 |
| REQUIRES BUSINESS DECISION | 91 | 73 |
| IN PROGRESS | 6 | 4 |
| BLOCKED | 5 | 5 |
| FIXED, NOT VERIFIED | 7 | 7 |
| ACCEPTED RISK WITH APPROVAL | 5 | 5 |
| NOT APPLICABLE | 2 | 2 |
| All findings | 464 | 464 |

22 findings were brought up to date (`qa/enterprise-excellence/readiness-2026-12-06-dispositions.json` lists each with its evidence). K-007 (cost on file) and B-016 (test reach) stay IN PROGRESS with today's figures.

Test reach, from the server logs of the final gate and the module walk-throughs: 353 of 514 routes that change data answered with success at least once, and 706 of 928 routes of any kind. On 2026-11-23 it was 217 of 372.

Daily tickets (`qa/daily-tickets.md`): D-004, D-005, D-009, D-012, D-013, D-016, D-018, D-019, D-020, D-022 are fixed on the branch. D-001 (demo web orders), D-003 and D-011 (provider accounts) are the owner's. D-021 (speed on the test container) stays on watch, see Gate G.

## Evidence (all run in this session, local QA databases only)

The final full gate (`qa/tools/run-gates.sh`) ran once from a rebuilt database on commit 09e0626. Everything passed except the two items below, which were repaired and run again on the repaired code. A second full run after those repairs was not made: NOT VERIFIED as one unbroken run.

| Step | Result |
|---|---|
| Simulation, three seeds | 0 reconciliation problems, concurrency checks pass |
| Security sweep | 21 sections pass (section 21 is new; run after the gate on a rebuilt second database) |
| Backend unit tests | 785 pass, 0 fail |
| Phase 2 integrity | 86 checks, 0 problems (run after the gate, with the Order Hub checks) |
| Phase 3 to 8 scenarios | 74, 66, 77, 106, 146 and 155 scenarios, all pass |
| Phase 9 screen scenarios | 232 of 232 pass, 1,096 checks |
| Every screen measured at three sizes | 154 screens, every count at or under its ceiling; ceilings lowered to today's counts (hard-to-read text 17 to 0, small targets on a phone 2 to 0, screens sharing a title 20 to 15) |
| Phase 9.5 ledger | 158 of 158 scenarios, 915 checks; load 16 of 16 |
| Phase 10 security | In the gate 275 of 277. After the repair, run again in full: 277 of 277, 887 checks |
| Phase 11 enterprise run and scenarios | Cycle gate passes, response times within the approved limits; 320 of 320 scenarios, 1,383 checks |
| Phase 12 certification | 68 of 68 scenarios, 607 checks; screen scenarios 4 of 4; process 23 checks; manual 48 chapters, 166 checks |
| Module walk-throughs | In the gate 5 of 10 suites could not connect. After the repair, run again: 10 of 10 suites, 448 checks, 0 failed |
| Role rights | 137 pass |
| Baseline probe | All sections pass; 474 write routes sent an empty body, 0 server errors |
| Department rule coverage | 514 changing routes, 0 with no rule |
| Screen calls with no server route | 0 of 287 |
| Lint, build | 0 errors (859 warnings); frontend builds |

The two items the final gate found:

1. **Phase 10, two rebuild scenarios.** A database built from the updates did not match the schema file: update 20261201030000 (people and assets) had created links from the visitor tables to their branch, company and worker, and two indexes, that the schema file never declared. This was on the main branch already; it was hidden until this session because the backup scenarios need a second database server that was not running in earlier runs. Repaired in the schema file only. No database change: `prisma migrate diff` between a migrated database and the schema is empty.
2. **Module walk-throughs.** The new gate step started five suites without saying which app and server to use, and they tried their own default ports. The step now passes both.

Server errors in the request record of the gate are the injected faults of the failure tests (502, 503, 504 from the stand-in providers and four 500s marked "QA fault") and the 501 answers of features that say they are not connected.

## Database

| Update | What it does | SQL Editor file | Run twice on a copy |
|---|---|---|---|
| `20261206210000_stock_history_wording` | Rewords old stock history notes that read "Demo stock taken off the shelf" | `src/backend/prisma/upgrades/sql-editor/20261206210000_stock_history_wording.sql` | Yes |
| `20261206220000_contractor_invitation_indexes` | Two indexes | `src/backend/prisma/upgrades/sql-editor/20261206220000_contractor_invitation_indexes.sql` | Yes |

The owner applies them. Copies with a short README are in the project files under `database-updates/readiness-2026-12-06/`.

## Not done

- **Phase 1, the live system.** Backup restore test (E-015), applying the database updates and the limited database role (Y-008, W-014, G-011), alerts and the scheduled run (B-019). The owner's, by rule. NOT VERIFIED from here.
- **Cost of the live stock that has none.** The filter now lists it; someone has to enter the figures. How many items that is on the live system is NOT VERIFIED. On the QA data the executive cockpit shows the effect: margin is given only for sales whose stock has a cost, and it says how much that covers.
- **Production cost (L-026).** Material and scrap are costed. Labor is costed at the rate on file, or at a standard shop rate where none is on file, and is then marked as an estimate (see the addendum). The owner's own rates and overhead are still open.
- **Test reach (B-016).** Measured, not finished: see the figures above. The routes still without a success-path test are listed by `node qa/tools/exercised.mjs` and `qa/enterprise-excellence/.discovery.json`.
- **The permission "Plan an order and mark it for packaging" (orders:plan).** It guarded only two Order Hub routes, which now answer 410. Taking it out of the catalog is a new catalog version with a database update for the built-in roles. Pull request 96 already carries the next catalog version, so it is left for that one. Until then the permission shows in the Roles grid and guards nothing live.
- **Tables nothing uses** (B-017, G-003). Removing them is a destructive database change and needs the owner's approval.
- **Real providers, real printers, the hosted site's file store.** No test called a real provider (H-005, D-011b, K-013).

## Addendum, 2026-12-06 evening: the owner's three answers

The owner answered the report the same day: yes to retiring the counter engine, "use industry standard for now" for the rates, and run the SQL files.

1. **Counter workflow engine retired.** Every address under `/api/pos` except `/api/pos/quick-sale` answers 410 RETIRED and says where counter sales are. `src/backend/src/workflows/pos` is deleted (about 9,000 lines with the routes). Nothing in the database is removed. The simulation, the security sweep (one price in every channel), Phase 2 and Phase 5 check it.
2. **Standard shop rates.** Where a kind of work center has no rate on file, a job's time is costed at a standard rate: saw 65, plastic saw 60, shear 75, router 95, CNC 100, plasma 110, waterjet 130, laser 140, packout 50, any other kind 75 dollars an hour. These are typical job-shop figures chosen by engineering as a starting point. They are not the owner's figures and not from a published rate card. The job page and the order closeout say when labor is an estimate. A rate entered on the Shop Floor under Manage Types replaces the standard one. No database change.
3. **SQL files.** The owner asked for the two files to be run through his signed-in Supabase session. Both were run in the SQL Editor on the live database (project STEELWISE, branch main), in order, exactly as written. A read-only query before showed 63 updates applied and none missing. A read-only query after showed 65 applied, both of today's recorded, the two indexes present, no stock history note with the old wording, and no table without row level security.

**Second full gate, on the code with the two changes above (commit 7a4260d), one unbroken run from a rebuilt database.** Every phase passed: simulation three seeds with 0 reconciliation problems; security sweep 21 sections; 785 unit tests; Phase 2 to 8 scenarios; Phase 9 screens 232 of 232; 154 screens measured with every count at or under its ceiling; Phase 9.5 ledger 158 of 158; Phase 10 277 of 277; Phase 11 enterprise run within the approved speed limits and 320 of 320 scenarios; Phase 12 68 of 68; baseline probe; 478 changing routes with 0 lacking an access rule; 0 of 287 screen calls without a route; lint and build.

One check failed, in the module walk-throughs (9 of 10 suites passed): the executive cockpit logged a browser error, because its weekly chart drew a bar with a negative height for a week whose credits outweighed its invoices. The chart now draws that bar empty and keeps the figure in its title. The suite was run again on the same database, where it had failed: 7 of 7 pass. The fault was in the application before this pull request and showed with this week's dates.

Test reach from this run's server logs: 346 of 478 routes that change data answered with success at least once (72 percent), and 692 of 871 routes of any kind. The totals fell because the retired engine's routes are gone.

## Directive gates

| Gate | Decision | Evidence |
|---|---|---|
| A. Build and static checks | PASS | Frontend builds; lint 0 errors; no TypeScript in this repository by rule |
| B. Unit and integration tests | PASS | 785 unit tests; Phase 2 to 8 scenarios |
| C. End-to-end and screen tests | PASS | Phase 9 (232), Phase 12 screens, ten module walk-throughs (448 checks) |
| D. Data integrity | PASS | Simulation reconciliation 0 problems; database checks after the simulation all 0; schema matches the updates |
| E. Security and access | PASS | Sweep 21 sections; Phase 10 277 of 277; role rights 137; 0 changing routes with no rule; `npm audit` 0 |
| F. Reliability and recovery | PASS on QA | Phase 10 backup group and Phase 11 failure injection pass on local servers. The live backup restore is the owner's: NOT VERIFIED |
| G. Performance | CONDITIONAL | Within the approved limits in the final gate. An earlier run of this session missed them while other heavy work ran on the same machine (D-021 on watch) |
| H. Usability and accessibility | PASS | 154 screens measured, ceilings lowered; keyboard and naming checks at 0 |
| I. Documentation | PASS | Manual 48 chapters, 166 checks; register, tickets and inventories regenerated |
| J. Release readiness | CONDITIONAL | Not merged. Two database updates and Phase 1 on the live system are the owner's |

Readiness decision: **CONDITIONAL**. The engineering part of Phases 0 and 2 is complete on the branch with the evidence above. It becomes PASS for a pilot when the owner has merged, applied the database updates, finished Phase 1 on the live system, and cost is on file for the stock the pilot branch sells.

## Next

1. The owner reviews pull request 98 and says when to merge.
2. The two database updates are applied (2026-12-06, see the addendum).
3. Phase 1 on the live system (the owner), then Phase 3: scope, training and acceptance testing with the pilot branch.
