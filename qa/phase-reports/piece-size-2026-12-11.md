# Run times count the piece's size, every size in inches (2026-12-11)

Owner, 2026-12-11: "I increase size of the pieces the run time doesn't change"; "it should be square inches on
smaller pieces"; "shouldn't we make it all the same unit of measurement such as sq inches".

## What changed (PR 116, merged by the owner 2026-12-11; this follow-up)
- Every estimate reads the step's length and width, else the job's (D-089): plasma and laser on the inches of cut around
  the piece, grinding on its square inches, other work by a size factor of its square inches (editable size bands).
- One unit (D-090): recipes are timed and priced per IN or SQIN. Update `20261211090000_processing_units_inches` converts
  saved recipes once.
- Follow-up: the Plan Job screen check expected the old sentence; it now also checks that the time follows the size typed.

## Evidence (run in this session)
| Check | Result |
|---|---|
| Unit tests (`npm test`, src/backend) | 950 tests, 0 failed. `test/pieceSize.test.js`: 12 tests, they fail on the code before the change |
| API on the QA database | 10 saw pieces: 28 / 38 / 43 min at 12x6 / 96x48 / 240x96 in |
| SQL Editor file run twice on a copy | First run converted the recipes, second run changed nothing |
| Full gate (`qa/tools/run-gates.sh`, results/piece-size-gate-run-1.txt) | CONDITIONAL, see below |
| Plan Job screen after the follow-up (`qa/sim/ui-plan-estimates.cjs`) | 14 of 14 checks pass |

## Gate misses
- Plan estimates on screen, 12 of 13: the check expected the old wording. It is fixed in this follow-up, and the rerun passes 14 of 14.
- Lint: 1 error in `test/pieceSize.test.js` (a regex with literal spaces). Fixed in this follow-up.
- D-079 (Master Schedule heading and small phone targets) and D-080 (secrets search placeholder): also on main, not this change.
- Phase 11 response times: shipment dispatch p95 7,439 ms (limit 6,500) under the three-copy load. This change does not
  touch shipping. It is NOT VERIFIED whether it repeats on main.

## Not verified
- The Time factors tab (size bands, inches of cut) in a browser.
- The live database update: loaded in Supabase with a matching checksum, waiting for the owner's go-ahead to run.

## Readiness
CONDITIONAL. The code works, but the live update has not been run yet.
