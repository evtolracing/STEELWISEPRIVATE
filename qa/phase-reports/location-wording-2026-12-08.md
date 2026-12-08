# "Location", not "branch", everywhere a person reads it, 2026-12-08

Owner, 2026-12-08: "Need to change the terminology in all areas of the system that refer to branches to locations. Alro uses the term location not branch."

## Status: CONDITIONAL. One pull request, not merged. One small database update for the owner to apply.

## What changed

- Every screen, menu, column header, dropdown label and option, notice, error message, help manual chapter, report title and column, CSV export header and AI assistant instruction that said "branch" or "branches" now says "location" or "locations": 441 texts in 143 files of `src/frontend/src` and `src/backend/src`. Examples: the top-bar picker ("Location", "All locations"), Transfers ("Sent by my location"), Admin Locations ("Storage area inside a location"), Roles ("Every location", "Home location only"), the Finance report "Stock value by location", the Ledger export column `location`, and the server message "That record belongs to another location."
- The built-in role BRANCH_MANAGER reads "Location Manager". Its code, grants and every permission check stay as they are.
- Finance reports group "by location". The old `by=branch` still works, so saved links and the QA scenarios keep running.
- Demonstration data packs (core business, safety, supplier quality) now say "Location Manager", "Location truck" and "at every location".
- Code names are unchanged on purpose: `branchScope`, `isBranch`, `BRANCH_MANAGER`, `/api/ecom/branches`, `X-Branch-Id`, data-testid values and database columns. Renaming them changes no wording a person sees and would need a large database migration.
- Left as is: "Branch County Grain Systems" (a customer named after a Michigan county), the audit history notes written in the past, and the SQL comments and error texts of the data-pack files that only the owner sees in the SQL Editor.

## Database change

`20261208020000_location_wording` (SQL Editor file `src/backend/prisma/upgrades/sql-editor/20261208020000_location_wording.sql`). Wording only: the role's display name, the demo managers' job title, the demo transfers' carrier, and five demo corrective-action texts. Each statement touches only rows that still hold the exact old words, so a name the owner already changed is left alone. No table, column or permission changes.

## Evidence (all run in this session, local QA databases only)

- SQL Editor file run twice on a copy of a main-state QA database with the safety and supplier quality packs loaded: both runs COMMIT; afterwards the role reads "Location Manager", the demo texts say "location", and the migration is recorded once.
- New check `qa/tools/wording-check.mjs` (in `qa/tools/run-gates.sh` and the frontend CI job; the server has no JavaScript parser installed): 0 texts say "branch". On `main` it finds 438, so it fails without this change.
- Unit tests: 860 of 860 pass (`npm test` in src/backend). 13 assertions moved to the new wording; 2 new tests in `test/locationWording.test.js`.
- Lint: 0 errors. Frontend build passes. Dropdown check: 127 record dropdowns with search, 0 without.
- Browser walk-throughs: ui-view-controls 11/11, ui-locations 40/40, ui-store-branches 11/11, ui-safety 57/57, ui-people-assets 11/11, ui-exec-cq 7/7, ui-user-access 17/17, ui-phase5 14/14, ui-phase6 14/14, ui-inventory 36/36, ui-dropdowns 7/7, ui-production-overview 28/28, ui-order-flow 31/31, ui-plan-then-start 20/20, phase95-ui 69 checks.
- Scenarios: Phase 7 manufacturing 146/146, Phase 8 fulfilment 155/155, Phase 9.5 ledger 158/158, ledger sandbox 7/7, AI actions 58/58, start to floor 19/19, manual check 166/166.
- Six browser tests picked the wrong box once the top bar also said "Location"; they now look inside the page (`main`) or the dialog.

## Not done / not verified

- `ui-freight` 34 of 36 here: the two misses need the 200 shipments and second-location login that the full gate makes before it runs; the wording is not involved. NOT VERIFIED on this database.
- The full gate (`qa/tools/run-gates.sh`) was not run. Phase 10 and Phase 12 certification were not run. NOT VERIFIED.

## Directive gates

| Gate | Decision | Evidence |
|---|---|---|
| A. Build and static checks | PASS | Frontend builds; lint 0 errors; no TypeScript by rule |
| B. Unit and integration tests | PASS | 860 of 860; Phases 7, 8 and 9.5 |
| C. End-to-end and screen tests | PASS on this change | 15 walk-throughs above; ui-freight 2 data-dependent misses NOT VERIFIED |
| D. Data integrity | PASS | Database update touches only exact old demo wording; run twice |
| E. Security and access | PASS | No permission, scope or route changed; role code and grants kept |
| F. Reliability and recovery | PASS | Old `by=branch` report links still work |
| G. Performance | NOT ASSESSED | Wording only |
| H. Usability and accessibility | PASS | One word for one idea, as Alro uses it |
| I. Documentation | PASS | Help manual updated; this report |
| J. Release readiness | CONDITIONAL | Not merged; the database update is the owner's |

Readiness decision: **CONDITIONAL**. It becomes PASS when the owner applies the database update and merges.
