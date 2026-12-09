# Order intake queue: many orders at once

Added 2026-12-09 (D-066 to D-070). For an import, a partner system or a busy hour: thousands of orders are taken in
seconds and made a few at a time, each exactly once, with their work orders.

## Hand orders in

`POST /api/orders/queue` (signed in as sales staff), at most 1,000 orders per request:

```json
{ "orders": [ { "orderType": "SO", "status": "CONFIRMED", "buyerId": "...", "poReference": "PO-123",
                "lines": [ { "productId": "...", "qtyOrdered": 500, "unit": "LB", "unitPrice": 50, "priceUnit": "CWT" } ] } ],
  "makeWorkOrders": true }
```

Each order is exactly what `POST /api/orders` takes. The answer is `202`:

```json
{ "batchId": "...", "accepted": 999, "refused": [ { "position": 0, "error": "Line 1: qtyOrdered must be more than zero" } ],
  "statusUrl": "/api/orders/queue/<batchId>" }
```

Send an `Idempotency-Key` header (one per request): a resend after a lost connection is answered from the first and
queues nothing twice.

## Follow it

- `GET /api/orders/queue/<batchId>`: counts (`WAITING`, `ORDER_MADE`, `DONE`, `FAILED`), `finished`, and each row with its
  order number or reason (`?status=FAILED`, `limit`, `offset`). Only the sender, or an administrator, can read it.
- `GET /api/orders/queue`: how many wait now.

A sales order is made with its work orders (on the Order Board) unless `makeWorkOrders` is false. An order over the
customer's credit limit waits on credit hold. A refused order is `FAILED` with the same reason the order screen gives.

## Web orders in bulk

`POST /api/orders/online/accept-many` with `{ "ids": [...] }` (up to 1,000) or `{ "all": true }` (every web order waiting
for review). The Online Inbox's "Accept selected" and "Accept all waiting" use it.

## How fast

Measured on one server copy with 4 CPUs (local QA database): 10,000 orders handed in in 1 second and all made, with
their work orders, in about 2 minutes. On Vercel each copy that takes a hand-in also works the queue for up to 45 seconds;
what is left is taken by the next hand-in, by anyone looking at the queue, and by the scheduled run.

## Database connections on Vercel (owner's setting)

Set `DATABASE_URL` in Vercel to the Supabase **Transaction pooler** connection string (Supabase > Connect > Transaction
pooler, port 6543), and keep `DIRECT_URL` as the direct string for database updates. The server adds
`pgbouncer=true`, `connection_limit=3` and `pool_timeout=20` itself unless the string already says otherwise
(`DB_POOL_SIZE` and `DB_POOL_TIMEOUT_S` change the two numbers). The system check "database connections suit the
host" fails until this is done.
