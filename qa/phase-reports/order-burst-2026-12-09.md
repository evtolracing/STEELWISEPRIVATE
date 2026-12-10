# 10,000 orders arriving at once, 2026-12-09

Owner, 2026-12-09: "if this system needed to process 10000 orders coming in at one time can we handle it". The answer
was no: measured on one server copy, 3,554 to 8,038 of 10,000 were saved and the rest refused. Owner, the same night:
"fix it all".

## Status: CONDITIONAL. One pull request, not merged. One database update and one Vercel setting for the owner.

## Before (measured in this session, local QA database, one server copy, 4 CPUs)

| Test | Result |
|---|---|
| 10,000 orders, 100 at a time | 10,000 saved in 85 s, p95 under 1 s |
| 10,000 at once, 500 customers | 8,038 saved; 1,962 turned away before reaching the server; 6,338 got work orders |
| 10,000 at once, one customer | 3,554 saved; 5,854 answered 503 "database busy" (about 9 connections, 10 s wait) |
| New order for a customer with 11,600 open orders | about 1 s each (18 a second against 325 for a new customer) |
| Web orders | each needs its own press of Accept; the inbox lists 500 |

In every run nothing was corrupted: no duplicate order or job numbers, no order saved while its sender was told it
failed, no server error.

## What changed

- **OB-001 credit check** (`src/backend/src/lib/creditControl.js`, `openExposure`): the database sums the account's
  open orders; only orders already partly invoiced are read. Same total, same branch scope.
- **OB-002 database connections** (`src/backend/src/lib/dbUrl.js`, `lib/db.js`, `lib/opsChecks.js`): on Vercel each
  copy keeps 3 connections and waits up to 20 s for one; the transaction pooler gets `pgbouncer=true`; anything in the
  connection string wins. New system check and alert DATABASE_CONNECTION_SETUP.
- **OB-003 order intake queue** (`src/backend/src/services/orderIntake.js`, `routes/orderQueue.js`, `routes/orders.js`):
  `POST /api/orders/queue` takes up to 1,000 orders per request in one statement and answers 202; a drain makes 4 at a
  time with their work orders. The order is saved in the transaction that marks its row, so a copy that stops halfway
  never makes an order twice; rows are claimed with `FOR UPDATE SKIP LOCKED`; each row runs inside the sender's
  locations; a busy database is retried with back-off, a refusal fails at once with its reason. On Vercel the drain is
  kept alive with `waitUntil` for up to 45 s; the batch status page, the queue count and the scheduled run also drain.
  New system check and alert ORDER_QUEUE_LATE. `POST /api/orders` uses the same code (`createOrderFromBody`).
- **OB-004 bulk accept** (`routes/onlineOrders.js` `accept-many`, `OnlineInboxPage.jsx`): tick web orders or press
  "Accept all waiting"; a progress bar follows them. A web order with no customer cannot be ticked. Help manual updated.
- **OB-005 one sales order per web order**: accepting moves the web order only while it is still open; the loser of two
  accepts at once is undone and answered 409.
- Found while testing: the first drain stopped after one pass of 1,000 rows and left 8,000 of 10,000 waiting. It now
  keeps going while there is work (unit test fails with the old loop).

## Database change

`20261210080000_order_intake_queue` (SQL Editor file
`src/backend/prisma/upgrades/sql-editor/20261210080000_order_intake_queue.sql`): one new table `OrderIntake`, with
grants for `steelwise_runtime` and the `steelwise_app` row-level policy. Nothing existing is changed. Run twice on a copy
of the QA database: both runs COMMIT, the migration is recorded once, row-level security is on.

## After (all run in this session, local QA databases only)

| Check | Result |
|---|---|
| `qa/sim/order-burst.mjs --orders 10000 --web 1500` | 16 of 16 (before the who-may check was added): 10,000 handed in in 1.0 s, all made with one work order each in 120 s, none twice; 1,500 web orders accepted in bulk while a person accepted 10 of them, one sales order each |
| `qa/sim/order-burst.mjs --orders 2000 --web 500` (gate size, clean database) | 18 of 18 |
| Same check with the old credit check | 17 of 18: 355 ms against 29 ms at 20,000 open orders (49 ms with the fix) |
| 10,000 separate requests of one order each, all at once | all 10,000 accepted (2,164 resent by the client after the one local copy turned the connection away), all made, none twice, 197 s |
| 3,000 web orders, "Accept all waiting" | all accepted with work orders in 39 s; 20 pressed by hand at the same moment got one sales order each |
| `qa/sim/ui-bulk-accept.cjs` (browser) | 10 of 10 |
| Unit tests (`npm test` in src/backend) | 887 pass, 0 fail (18 new in `test/orderBurst.test.js`; 2 assertions in `onlineToBoard.test.js` moved to the shared accept function) |
| Mutation checks | drain loop and OB-005 each reverted: their unit tests fail; old credit check: the burst check fails |
| Phase 5 sales scenarios | 77 of 77 |
| Phase 8 fulfilment scenarios | 155 of 155 |
| ui-order-flow 31 of 31; ui-order-board-views 15 of 15; route-reach 66 of 66; roles API 43 of 43 | pass on a clean database |
| Wording check, screen calls with no route, department rule coverage | 0, 0 of 287, 0 with no rule |
| Lint on changed files | 0 errors (8 warnings, all in lines not changed); frontend build passes |

ui-order-board-views missed 2 of 15 on the database left by the 10,000-order runs (about 40,000 jobs; its jobs were not
among those shown) and passed 15 of 15 on a clean one. Not a product fault; the gate runs the burst on a database of its
own for that reason.

## Not done / not verified

- Live (Vercel and Supabase) was not tested: no simulation runs against production. Whether live connects through the
  pooler is not known here; the new system check says so once deployed. NOT VERIFIED.
- The full gate (`qa/tools/run-gates.sh`) was not run; Phase 10 and Phase 12 certification were not run. NOT VERIFIED.
- OB-006: with 4 orders made at once, up to 3 orders of one customer can pass its credit limit together, as with people
  saving at the same moment. Needs the owner's approval or a change.
- OB-007: no screen to upload a spreadsheet of orders; the API takes them.

## For the owner

1. Run the SQL Editor file above in Supabase.
2. In Vercel, set `DATABASE_URL` to the Supabase "Transaction pooler" string (port 6543); keep `DIRECT_URL` direct.
3. Merge when ready.

## Directive gates

| Gate | Decision | Evidence |
|---|---|---|
| A. Architecture | PASS | One queue table, one service; the order and accept routes share their code with it |
| B. Functional completeness | PASS | Hand-in, follow, bulk accept, help text, system checks |
| C. Cross-layer integrity | PASS | Screen, API, database, scheduled run and alerts each checked |
| D. Data integrity | PASS | Exactly once at 10,000 and with crashes simulated in unit tests; one sales order per web order |
| E. Security and access | PASS | Department rule covers the routes; operator and customer refused; a hand-in is readable only by its sender or an admin; rows run inside the sender's locations |
| F. Reliability and recovery | PASS | Busy database retried with back-off; stopped copy's rows taken again after 2 minutes; late queue raises an alert |
| G. Performance | PASS locally, NOT VERIFIED on live | Figures above |
| H. Usability and accessibility | PASS | Labelled checkboxes, confirmation, progress bar |
| I. Documentation | PASS | `docs/ORDER_INTAKE_QUEUE.md`, help manual, registers, this report |
| J. Release readiness | CONDITIONAL | Not merged; database update and Vercel setting are the owner's |

Readiness decision: **CONDITIONAL**.
