# Go-live gap pass, 2026-12-07

The owner's request: "fix what's not done and fill any gaps in the process so this works end to end and is ready for go live". This follows `production-readiness-phase0-2.md` (pull request 98, merged 2026-12-06).

## Status: CONDITIONAL. One pull request, not merged. No database update.

What stands between this and a one-branch pilot is on the owner's side and is listed, in order, in the go-live checklist: https://claude.ai/artifact/SKKsErYXyerVeGyR6mQBHJ

## What was fixed

| Finding | Before | Now | Check that fails without it |
|---|---|---|---|
| X-007 (P1), U-041, U-008, V-031 | The ship-date promise was worked out in the browser, on the clock of the person's computer, behind a switch named "mock". A clerk's choice of another branch was kept only in the browser tab | One server route, `POST /api/ecom/promise/evaluate` (`lib/promise.js`), reads the branch's saved cut-off rule and the server clock in the branch's time zone. A branch with no saved rule promises nothing. The choice of another branch is written to the audit log. Reason codes are shown in plain words | `test/promise.test.js` (10); sweep section 22 (17 checks) |
| B-019 | No schedule on the host | `vercel.json` calls the periodic work once a day, the tightest schedule every hosting plan accepts; the late-run check allows 26 hours. `CRON_SECRET` on the host is the owner's | `test/hostSchedule.test.js` (3) |
| B-016 | 132 routes that change data had never been seen to succeed | 107. `qa/sim/route-reach.mjs` (66 checks) is a step of the gate | The sim itself |
| Executive cockpit speed | The gate's speed check missed: p95 834 ms against 800 ms (753 ms the run before). The cockpit read the stock table twice and the invoices three times | Stock and invoices are read once each and shared. 300 ms to 165 ms alone; p95 682 and 720 ms on three server copies. The figures are byte for byte the same as before on the gate database | Phase 11 "The five dashboards answer within the proposed limit" |

Stale findings closed with evidence: D-024 (two stock lists, five sample services), V-011 (hard-to-read text on sample screens), H-014 (partner routes answering 500). Notes brought up to date: S-010 (still an accepted risk: stock and machine load are not read when a date is promised), AA-007 (a branch now has its time zone; the books still keep one day).

## Found on the way

- Vercel did not deploy the merge of pull request 98. The owner chose "Deploy main to production now" on 2026-12-06 at 6:25 PM Pacific; the deployment was started from this session and Vercel reports it ready. The site could not be opened from this session (network policy): NOT VERIFIED by a request.
- The live host has no `CRON_SECRET` and no `ALERT_WEBHOOK_URL`, and still has a `VITE_DEMO_MODE` setting that nothing in the code reads.

## Evidence (all run in this session, local QA databases only)

One unbroken run of `qa/tools/run-gates.sh` on commit e32c83e:

- Unit tests 798 of 798. Simulation, three seeds: reconciliation 0 problems.
- Sweep: 22 sections, all pass. Route reach 66 of 66. Role matrix and rights pass.
- Phase 9: 232 of 232 scenarios (1,096 checks). Phase 9.5 UI 13 of 13. Phase 10 security 277 of 277.
- Phase 11: 319 of 320. The one miss was the executive cockpit speed check above; after the fix the group was run twice on three server copies on the same database, 18 of 18 both times. The other 302 scenarios were not run again after the fix: the change is confined to `cockpitService.js` and its output was compared byte for byte.
- Phase 12 certification 68 of 68; Phase 12 screens 4 of 4; manual 48 chapters, 166 checks.
- Ten module walk-throughs, 448 checks, 0 failed. Lint 0 errors. Frontend builds.
- Test reach from the server logs: 373 of 480 routes that change data answered with success at least once (719 of 873 of all routes).

Register: 375 of 464 VERIFIED FIXED, 69 REQUIRES BUSINESS DECISION, 4 IN PROGRESS, 4 BLOCKED, 8 FIXED — NOT VERIFIED, 2 ACCEPTED RISK WITH APPROVAL, 2 NOT APPLICABLE.

## Not done

- The permission `orders:plan` still guards two closed routes. Retiring it needs the next permission catalog version and a database update, and should go with pull request 96.
- C-013: accepting an operations cockpit recommendation still acts on the text sent (within the same kind of machine and branch). It needs recommendations kept on the server and accepted by id.
- 107 routes that change data still have no success-path test, mostly safety, maintenance, drop tags and AI routes.
- Everything marked NOT VERIFIED on the live host: backup restore (E-015), the limited database login (Y-008, W-014, G-011, Y-009), hosted file uploads (D-011b), the schedule (B-019).

## Directive gates

| Gate | Decision | Evidence |
|---|---|---|
| A. Build and static checks | PASS | Frontend builds; lint 0 errors; no TypeScript in this repository by rule |
| B. Unit and integration tests | PASS | 798 unit tests; Phase 2 to 8 scenarios; route reach 66 |
| C. End-to-end and screen tests | PASS | Phase 9 (232), Phase 12 screens, ten module walk-throughs (448 checks) |
| D. Data integrity | PASS | Simulation reconciliation 0 problems; database checks after the simulation |
| E. Security and access | PASS | Sweep 22 sections; Phase 10 277 of 277 |
| F. Reliability and recovery | PASS on QA | Phase 10 backup group and Phase 11 failure injection. The live backup restore is the owner's: NOT VERIFIED |
| G. Performance | CONDITIONAL | One speed check missed in the gate and passes after the fix, run twice. The full gate was not repeated after that fix |
| H. Usability and accessibility | PASS | Screen measurement within the ceilings |
| I. Documentation | PASS | Manual check; register and inventories regenerated; go-live checklist written |
| J. Release readiness | CONDITIONAL | Not merged. Nine owner steps on the live system and its data remain |

Readiness decision: **CONDITIONAL**. It becomes PASS for a one-branch pilot, ledger off, when the nine owner steps in the go-live checklist are done.

## Next

1. The owner reviews the pull request and says when to merge.
2. The owner works through the go-live checklist, steps 2 to 9.
3. End-to-end testing on the live site with the pilot branch (Phase 3 of the production plan).
