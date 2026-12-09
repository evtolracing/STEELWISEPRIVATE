-- Order intake queue (owner, 2026-12-09: "fix it all", after the 10,000-orders-at-once test).
-- One new table, nothing existing is changed:
--   OrderIntake  one row for each order handed in through POST /api/orders/queue, and for each web order
--                accepted in bulk from the Online Orders inbox. The request that hands them in only saves
--                these rows and answers at once; the orders and their work orders are then made a few at a
--                time, so a burst of thousands waits its turn instead of being refused "database busy".
-- Safe to run again.

CREATE TABLE IF NOT EXISTS "OrderIntake" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "kind" TEXT NOT NULL DEFAULT 'ORDER',
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "payload" JSONB NOT NULL DEFAULT '{}',
    "onlineOrderId" TEXT,
    "makeWorkOrders" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "scope" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "claimedUntil" TIMESTAMP(3),
    "orderId" TEXT,
    "orderNumber" TEXT,
    "result" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "OrderIntake_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "OrderIntake_status_createdAt_idx" ON "OrderIntake"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "OrderIntake_batchId_position_idx" ON "OrderIntake"("batchId", "position");
-- A web order can be waiting in the queue only once at a time.
CREATE UNIQUE INDEX IF NOT EXISTS "OrderIntake_open_online_key" ON "OrderIntake"("onlineOrderId") WHERE "onlineOrderId" IS NOT NULL AND "status" IN ('WAITING', 'ORDER_MADE');

-- The application's own database role (update 17) reads and writes this table like any other.
DO $intake$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'steelwise_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "OrderIntake" TO steelwise_runtime;
  END IF;
END $intake$;

-- Supabase's public API keys see nothing in it, as for every other table (fix-rls-app-access.sql).
ALTER TABLE "OrderIntake" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS steelwise_app ON "OrderIntake";
CREATE POLICY steelwise_app ON "OrderIntake" FOR ALL TO PUBLIC
  USING (current_user NOT IN ('anon', 'authenticated'))
  WITH CHECK (current_user NOT IN ('anon', 'authenticated'));
