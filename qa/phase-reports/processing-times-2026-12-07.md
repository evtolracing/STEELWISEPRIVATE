# Processing run-time estimates, 2026-12-07

The owner's observation: "the manufacturing times are very high, how are they calculated". He then said yes to realistic defaults and editable factors. Pull request 100, branch `claude/project-thread-8xhzxv`, not merged.

## Status: CONDITIONAL. Not merged. One database update for the owner to apply.

## What made the times high, and what was fixed

| Finding | Before | Now | Check that fails without it |
|---|---|---|---|
| AB-001 (P1) | The line quantity was always treated as a piece count. Material lines default to LB, so 2,000 LB with one saw cut was timed as 2,000 cuts (about 166 hours). With no recipe it was 15 to 60 min times the pounds | Pieces come from the quantity only for EA, PC, PCS, PCE, EACH, SET or KIT (or a line with no unit). Otherwise one piece is timed and the estimate says the count is not known | `test/processingTimes.test.js` "a line sold by the pound is not timed as that many pieces" |
| AB-002 (P2) | The demo time standards were several times typical (6 min a bend, 4 min a hole, 20 min a sq ft ground; 15 to 60 min "each" per process) | Typical service center figures in the seeds, and in migration `20261207160000_realistic_processing_times`, which changes a row only while it still holds the old demo figures | "the shipped recipe times are within typical service center ranges"; "the database update changes only rows still on the old demo figures"; the SQL Editor file run twice on a copy |
| AB-003 (P2) | Material, thickness and tolerance factors stacked up to ×5.4 and also scaled setup. They were fixed in the code | Softer factors, setup not scaled, combined cap ×2.0. Saved as the setting `processing.timeFactors`, checked on save, audit logged, and edited under Admin > Processing Recipes > Time factors together with each process's minutes each | "material, thickness and tolerance together are capped"; "saved factors are checked"; `qa/sim/ui-processing-times.cjs` |
| AB-004 (P3) | A step took any recipe of the same type (plasma timed as saw, grind as deburr). Typed CNC machine minutes were multiplied by 10. Bends and holes per piece were not multiplied by pieces | Recipe matched to the process by code or work center; typed minutes are the run time; per-piece counts scale | "each process uses its own recipe"; "machine minutes entered on a step are the run time"; "bends and holes entered per piece are multiplied" |

Five of the 14 new unit tests fail when the fixes are taken back out (checked by mutation in this session).

The shipped figures are typical, not this shop's own time studies. The owner replaces them on the recipe screen and the Time factors tab.

## Database update

`src/backend/prisma/upgrades/sql-editor/20261207160000_realistic_processing_times.sql`. It runs only UPDATE statements, each guarded by the old demo values. No table or column is added. Run on a copy of the QA database with three recipes and two processes set back to the demo figures and one recipe and one process edited by hand: the first run changed the demo rows and left the edited rows alone; the second run skipped the migration. The live database was not touched.

## Evidence (all run in this session, local QA databases only)

`qa/tools/run-gates.sh` on commit 5ed9f36. The cloud machine restarted during the run, after the ui-phase6 step. The remaining steps were then run from ui-phase7 on with the same script lines, on the same database (`/tmp/gate-rest.sh`, servers started the same way). The steps before ui-phase7 were not repeated.

- Simulation, three seeds: reconciliation 0 problems. Sweep: every section passes. Branch boundary 48, Phase 2 86, Phase 3 74 of 74, Phase 4 66 of 66, Phase 5 77 of 77, Phase 6 106 of 106, Phase 7 146 of 146, Phase 8 155 of 155.
- Unit tests: 812 of 812.
- Screen suites: experience 26, shipping 27, shop 30, sales 24, integration 33, phase 5 14, phase 6 14, phase 7 39, phase 8 56, all 0 failed. Route reach 66 of 66; role matrix and rights pass; order flow, floor to ship, time tracking, production screens pass; **processing time factors 10 of 10**; database update copies all pass; real-data screens, response times 13 of 13.
- ui-inventory printed nothing in the gate: it stopped at its first data lookup (no QA item with a heat left after the simulation and sweep). Run alone on a freshly rebuilt QA database: 36 of 36. This change does not touch stock.
- Phase 9 UI 232 of 232; every screen opens; screen measurement 154 screens, 0 counts over the ceilings.
- Phase 9.5: ledger 158 of 158, sandbox and UI pass, load 16 of 16. Phase 10 security 277 of 277.
- Phase 11: enterprise run passes every condition. Scenarios 319 of 320. The miss is the executive cockpit speed check (p95 851 ms against 800 ms). It is not this change's: run against `origin/main` on the same database it misses too (p95 1003 and 839 ms); on this branch, 970 and 953 ms. The cockpit is not touched here. The check sits close to its limit on a database that grows during the gate (the go-live pass recorded 834 ms before its own fix).
- Phase 12: certification 68 of 68, UI 4 of 4, process 23 checks, manual 48 chapters 166 checks.
- Module walk-throughs: 9 of 10 pass. ui-supplier-quality 117 of 118: one corrective action checkbox does not change state when clicked. It fails the same way on `origin/main` against the same database; this change does not touch supplier quality.
- Baseline probe all sections pass; department rule coverage 0 routes with no rule; screen calls with no server route 0 of 287; screen audit 0; frontend lint passes; whole repository lint 0 errors; frontend builds.

Register: 468 findings; 379 VERIFIED FIXED (AB-001 to AB-004 added), 69 REQUIRES BUSINESS DECISION, 8 FIXED — NOT VERIFIED, 4 IN PROGRESS, 4 BLOCKED, 2 ACCEPTED RISK WITH APPROVAL, 2 NOT APPLICABLE.

## Not done

- The order-to-job planner (`pipeline/handlers/operations.js`) still uses a flat 30 min plus 10 min setup for a job with no routing. It is not scaled by quantity, so it is not a source of high times, but it is not tied to these factors either.
- The executive cockpit speed check and the supplier-quality checkbox above, both already on main.
- The estimates on a line in pounds or feet time one piece. A true piece count needs the piece weight or length on the line, which order entry does not record yet.

## Directive gates

| Gate | Decision | Evidence |
|---|---|---|
| A. Build and static checks | PASS | Frontend builds; lint 0 errors; no TypeScript by rule |
| B. Unit and integration tests | PASS | 812 unit tests including 14 new; Phase 2 to 8 scenarios |
| C. End-to-end and screen tests | CONDITIONAL | New browser check 10 of 10; Phase 9 232 of 232; one module walk-through check fails, also on main |
| D. Data integrity | PASS | Reconciliation 0 problems; the database update is guarded and was run twice on a copy |
| E. Security and access | PASS | Sweep; Phase 10 277 of 277; only recipe editors may change the factors (403 for an order clerk) |
| F. Reliability and recovery | PASS on QA | Phase 10 backup group and Phase 11 failure injection |
| G. Performance | CONDITIONAL | One cockpit speed check misses, also on main |
| H. Usability and accessibility | PASS | 154 screens measured, 0 over the ceilings |
| I. Documentation | PASS | This report; findings AB-001 to AB-004; register regenerated |
| J. Release readiness | CONDITIONAL | Not merged; the owner applies the database update |
