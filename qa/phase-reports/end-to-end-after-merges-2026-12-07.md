# End-to-end run on main after pull requests 96 to 105, 2026-12-07

The owner, with pull requests 96 to 105 merged: "lets run through this end to end to make sure we didn't miss anything or that we need to fix or debug", then "lets do a plan first then execute". This follows `spc-alerts-and-limits-2026-12-07.md`.

## Status: CONDITIONAL. One pull request with three fixes, not merged. No database change.

## What was run

One run of `qa/tools/run-gates.sh` on `main` at commit 2069eef (merge of pull request 105), on a QA database built fresh with all 70 migrations in order. Local QA databases only.

Passed:

- Simulation, three seeds: 177 orders quoted, ordered, cut, inspected, shipped and invoiced; reconciliation 0 problems. Sweep: all 22 sections.
- Unit tests 854 of 854. Phases 2 to 8: 624 scenarios and the integrity checks, all pass.
- Browser suites: experience, shipping, shop, sales, integration, phases 5 to 8, roles, order flow 31 of 31, floor to ship 28 of 28, time tracking, production screens, locations, Phase 9 UI 232 of 232. Every screen opens; 154 screens measured, nothing over a ceiling.
- The merged features: processing time factors 10 of 10; demand-shaping discounts 25 of 25 and screens 9 of 9; AI actions 57 of 57; start to floor 19 of 19; SPC walk-through 51 of 51; record dropdowns with no search 0; no screen or server code calls the retired pipeline; the demo invoice migration applies in order. Expedite 12 of 12 (run by hand: it was not in the gate, see D-061).
- Ledger 158 of 158 and its screens; Phase 10 security 277 of 277; load, 80 branches, 16 of 16.
- Phase 11 enterprise day on three server copies: 545 of 545 customer jobs traced end to end, 5189 transactions, 0 failed, books agree.
- Phase 12 certification 68 of 68 (ten cross-module flows), screens 4 of 4, process 23 checks, manual 166 checks.
- Module walk-throughs 11 of 11, including supplier quality 127 of 127 (D-058 did not show in this run).
- Baseline probe, department rule coverage, screen calls with no route (0 of 287), screen audit, lint 0 errors, frontend builds.

Did not pass:

| What | Result | Cause | Disposition |
|---|---|---|---|
| Phase 11 "The network drops after eight payments were sent" | One of eight invoices had two payments | D-059: the saved answer of a request key was not retried | Fixed here |
| Assistant lookups | 34 of 35 | D-060: field list taken from the first record only | Fixed here |
| `ui-inventory` | Stopped with no result | D-061: the suite's own search, in gate order | Fixed here |
| Phase 11 enterprise cycle, "web order accepted into an order" | p95 960 ms against 800 ms on 55 requests; median 146 ms (162 ms in the last committed run) | Three slow requests of 55 on a loaded machine; the median did not move | Not a code change. NOT VERIFIED as noise: it was not re-run alone |
| Phase 11 "the five dashboards answer within the proposed limit" | Executive cockpit p95 1101 ms against 800 ms | Known since 2026-12-06, misses on this machine on every run | Open, as before |

## What was fixed

| Finding | Before | Now | Check that fails without it |
|---|---|---|---|
| D-059 (P1) | A payment sent again after a dropped connection could be taken twice | The answer is saved with up to five tries | `test/requestKeys.test.js` "D-059" |
| D-060 (P3) | The assistant could be offered a field list with no customer fields | Fields come from the first 50 records | `test/aiAssistantTools.test.js` "D-060" |
| D-061 (P3) | `ui-inventory` gave no result in gate order; the expedite check was not in the gate | Both run in the gate | `ui-inventory` 36 of 36 on the database a full gate leaves; `expedite` 12 of 12 |

Both unit tests were run with the fix taken out and failed, then with it and passed. Unit tests after the fixes: 856 of 856. Assistant lookups 35 of 35 on a fresh QA database.

NOT VERIFIED: the full gate was not run again after the three fixes. The Phase 11 payment scenario depends on timing and was not reproduced on purpose; the unit test stands for it.

## Second pass, the same day: the three open items

The owner read the report and answered "fix it" for the two speed misses and the "Unknown" customer.

| Finding | Before | Now | Check that fails without it |
|---|---|---|---|
| D-062 (P3) | Jobs with no order showed the customer "Unknown" on Ops Cockpit and two job lists | The name kept on the job, else "No order (stock job)" | `test/jobCustomer.test.js`; `qa/sim/ai-actions.mjs` (58 of 58) |
| D-063 (P2) | Executive cockpit p95 1101 ms against 800 ms in the gate | 622 ms in the gate (median 712 to 401 ms). Alone on the full-volume database, three runs each: median 330 to 225 ms, worst 445 to 270 ms. The whole answer is identical before and after | `test/cockpitSpeed.test.js`; Phase 11 "The five dashboards answer within the proposed limit" |
| D-064 (P2) | Web order accepted into an order p95 960 ms in the gate and 858 ms re-run alone, against 800 ms. Not noise: it had risen in every committed run since 2026-11-23 (355, 432, 578, 605) | Within the limit in the gate: "responseTimesWithinProposedLimits yes" | Phase 11 enterprise cycle |

The first report's "NOT VERIFIED as noise" for the web order is withdrawn: re-run alone it missed again, and the cause was found.

### Evidence, second pass

One more full run of `qa/tools/run-gates.sh` on the fixed code (commit a20a81d plus the two test corrections below), fresh QA database:

- Everything listed as passed above passed again. `ui-inventory` 36 of 36 in gate order. Expedite 12 of 12, now run by the gate. Assistant lookups 35 of 35.
- Phase 11 enterprise cycle: every condition yes, including the response times. Phase 11 scenarios 320 of 320, including the payment retry scenario of D-059 and the dashboards. Phase 12 certification 68 of 68.
- Unit tests in that run: 857 of 859. The two that failed (`test/onlineToBoard.test.js`) read the source text of the accept route and looked for the lines D-064 rewrote; the behaviour they guard is unchanged (work orders are made unless the order is on credit hold; the order belongs to the named branch, else the accepting person's). They were updated to the new lines.

- Module walk-throughs 10 of 11 in that run: `ui-supplier-quality` failed at the checkbox of D-058. That was the walk-through looking too soon, not the screen; it is corrected (and a second on-and-off check in the same suite), and passed 128 of 128 nine runs in a row afterwards. The full gate was NOT run a third time after this last correction.
- Unit tests after all corrections: 859 of 859. Lint 0 errors. Frontend builds.

Gate G (performance) is now PASS on this machine; gates D and F are PASS with the payment scenario run again and passing. Readiness stays **CONDITIONAL** on the owner's review and merge.

## Live system

- Read on 2026-12-07 through the owner's Supabase session, read-only: 65 updates applied; the five of that day (`20261207150000` to `20261207190000`) were missing while the live site already ran their code (version a61912f, pull request 104). Order lines (`OrderLine.priceBeforeDiscount`) and the SPC tables were not there.
- The owner then said "run those": the five SQL Editor files were run in order, each compared by SHA-256 with the repository file before it ran, each answered Success. 70 updates applied.
- `GET /api/health` on the live site: ok, database connected, before and after.
- The merge of pull request 105 had no production deployment on Vercel when checked (about 40 minutes after the merge).
- Nothing else was done on the live system. The screens of the live site were NOT VERIFIED: no live login was used.

## Seen, not changed

- Ops Cockpit names the customer "Unknown" on jobs that have no order (the demonstration jobs).
- `qa/sim/ui-floor-to-ship.cjs` needs the data the earlier gate steps leave; alone on a fresh database it stops with "No QA branch with a machine of a known type and an operator certified for it".

## Directive gates

| Gate | Decision | Evidence |
|---|---|---|
| A. Build and static checks | PASS | Frontend builds; lint 0 errors; no TypeScript by rule |
| B. Unit and integration tests | PASS | 856 unit tests (2 new); Phases 2 to 8 |
| C. End-to-end and screen tests | PASS | Simulation, order flow, floor to ship, Phase 9 and 12 screens, 11 walk-throughs |
| D. Data integrity | PASS after the fix | Reconciliation 0 problems; D-059 fixed with a unit test; the scenario itself NOT VERIFIED again |
| E. Security and access | PASS | Sweep, Phase 10, baseline probe, department rule coverage |
| F. Reliability and recovery | CONDITIONAL | 35 of 36 failure scenarios in the run; the 36th is D-059 |
| G. Performance | CONDITIONAL | Two speed misses, above |
| H. Usability and accessibility | PASS | 154 screens measured within ceilings; dropdown rule 0 |
| I. Documentation | PASS | Defect register D-059 to D-061, this report |
| J. Release readiness | CONDITIONAL | Fixes not merged; pull request 105 not deployed when checked |

Readiness decision: **CONDITIONAL**.

## Next

1. The owner reviews the pull request and says when to merge.
2. Check that Vercel deploys pull request 105 to production.
3. The owner's own walk on the live site now that its database is current.
