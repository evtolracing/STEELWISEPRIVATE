# SPC alerts, actions, locked limits and data-pack marking, 2026-12-07

The owner asked what the SPC charts are, was told they only watch (no alert, nothing can be raised from a chart, limits never locked, made-up data-pack readings look real), and answered: "do a full fix on all of it so it works great". This follows `go-live-gap-pass-2026-12-07.md` (pull request 99, merged).

## Status: CONDITIONAL. One pull request, not merged. One database update for the owner to apply.

## What was fixed

| Finding | Before | Now | Check that fails without it |
|---|---|---|---|
| D-049 (P1) | A chart that went out of control told nobody | An inspection's readings go on their machine's chart when it is saved. A rule broken is stored (`SpcViolation`), the inspector is told on the screen, an `SPC_OUT_OF_CONTROL` alert is raised (log, Integrations page, `ALERT_WEBHOOK_URL` when set) and one entry per chart goes on the shop-floor exception feed. The daily scheduled run checks every machine's chart for readings that came in another way. Alerts waiting are listed on the SPC page and counted on the quality dashboard | `test/spc-watch.test.js` (alerts); `qa/sim/ui-spc.cjs` (record, feed, Integrations page, screen message) |
| D-050 (P1) | Nothing could be done from a chart; `MaintenanceOrder.spcViolationId` was never filled in | Acknowledge with a note; Raise NCR (the NCR form opens filled in, the NCR answers every open flag on that chart); Work order (quality-related, on the machine's asset, waits for maintenance approval). Links are stored both ways and the feed entry is cleared | `qa/sim/ui-spc.cjs` (acknowledge, NCR, work order) |
| D-051 (P2) | Limits were worked out again on every view from the first inspections of the period shown, so a shift that began before the period was taken as normal | Limits can be locked per chart (`SpcControlLimit`), shown before saving, refused for a baseline that broke rules unless a reason is given, recalculated or unlocked; each step in the audit log | `test/spc-watch.test.js` ("a period that starts after a shift hides it unless the limits are locked"); `qa/sim/ui-spc.cjs` (lock, recalculate, unlock, reload) |
| D-052 (P2) | Data-pack readings looked exactly like real inspections | Counted and marked: a notice with the count on the SPC page, "Data pack" on charts, alerts and inspections, a separate count on the dashboard. They never raise an alert | `test/spc-watch.test.js`; `qa/sim/ui-spc.cjs` (notice count equals the server's) |

## Database change

`20261207060000_spc_alerts_and_limits`: two new tables, `SpcControlLimit` and `SpcViolation`, nothing existing changed. Both follow their characteristic and inspection when those are removed, so `remove-production-quality.sql` still removes the data pack cleanly (run in this session: 168 data-pack violations removed with it). SQL Editor file `src/backend/prisma/upgrades/sql-editor/20261207060000_spc_alerts_and_limits.sql`, run twice on a copy of the QA database: first run applied, second run skipped, no drift against the schema, row level security on both tables. The owner applies it.

## Evidence (all run in this session, local QA databases only)

One run of `qa/tools/run-gates.sh` on commit 721661f (exit 0):

- Unit tests 808 of 808. Simulation, three seeds: reconciliation 0 problems. Sweep: all sections pass.
- Phases 3 to 8: 624 scenarios, all pass. Phase 9 UI 232 of 232. Phase 9.5 UI 13 of 13. Phase 10 security 277 of 277.
- Phase 11 enterprise cycle: every condition yes. Phase 11 scenarios 319 of 320 (see below).
- Phase 12 certification 68 of 68; screens 4 of 4; process 23 checks; manual 48 chapters, 166 checks.
- Module walk-throughs: 10 of 11 pass, including `ui-production-quality` 73 of 73 and the new `ui-spc` 51 of 51 (see below for the eleventh).
- Baseline probe: all sections pass (438 write routes with an empty body, 0 server errors). Department rule coverage: 0 changing routes with no rule. Screen calls with no server route: 0 of 287. Screen audit: 0 screens with made-up data and no notice. Lint 0 errors. Frontend builds.

Two misses, both outside this change and both reproduced on `main` without it:

- Phase 11, "the five dashboards answer within the proposed limit": the executive cockpit's p95 was 865 ms against 800 ms. Re-run alone on the same database: this branch 1000, 803, 850 and 947 ms; `main` 1012 and 814 ms. This change does not touch the cockpit or its routes. The margin is thin on this machine after the full run, as the last report already noted (834 ms before its fix).
- `ui-supplier-quality`: "Clicking the checkbox did not change its state" on a CAR action row (`CARManagementPage.jsx`). It failed in the gate and passed once of two re-runs on this branch; on `main` it failed 3 of 3. Not touched here. Recorded as a new finding for a later fix.

## Not done

- Alerts are not emailed or texted to a named person: there is no mail sender in the application. They reach the alert channel (`ALERT_WEBHOOK_URL`, which is not set on the live host), the Integrations page and the shop-floor feed.
- A work order needs the machine to be registered as an asset under Maintenance. The page says so when it is not.
- The chart of every machine together is not alerted on; alerts are per machine.
- Live host: NOT VERIFIED. Nothing here was run against the live database.

## Directive gates

| Gate | Decision | Evidence |
|---|---|---|
| A. Build and static checks | PASS | Frontend builds; lint 0 errors; no TypeScript by rule |
| B. Unit and integration tests | PASS | 808 unit tests (10 new); Phases 3 to 8 |
| C. End-to-end and screen tests | PASS on this change | `ui-spc` 51 of 51; `ui-production-quality` 73 of 73; Phase 9 and 12 screens. One unrelated walk-through fails on `main` too |
| D. Data integrity | PASS | Reconciliation 0 problems; violations unique per inspection, chart and rule; scan run twice stores nothing the second time |
| E. Security and access | PASS | New routes under the quality rights; a work order also needs the maintenance right; violations scoped to their inspection's branch; Phase 10 277 of 277; baseline probe |
| F. Reliability and recovery | PASS | An alert that cannot be written never fails the inspection (unit test); data-pack removal still cascades |
| G. Performance | CONDITIONAL | The executive cockpit speed check misses on this machine on `main` as well |
| H. Usability and accessibility | PASS | Screen ratchets within their ceilings; manual updated |
| I. Documentation | PASS | Manual SPC chapter, defect register D-049 to D-052, this report |
| J. Release readiness | CONDITIONAL | Not merged; the database update is the owner's |

Readiness decision: **CONDITIONAL**. It becomes PASS when the owner applies the database update and merges.

## Next

1. The owner reviews the pull request, applies the SQL Editor file, and says when to merge.
2. To have alerts reach a phone or chat, the owner sets `ALERT_WEBHOOK_URL` on the host.
3. Register each machine as an asset so work orders can be raised from its charts.
