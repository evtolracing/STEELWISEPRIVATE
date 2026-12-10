-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261210080000_order_intake_queue

BEGIN;

CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id"                  VARCHAR(36) PRIMARY KEY NOT NULL,
    "checksum"            VARCHAR(64) NOT NULL,
    "finished_at"         TIMESTAMPTZ,
    "migration_name"      VARCHAR(255) NOT NULL,
    "logs"                TEXT,
    "rolled_back_at"      TIMESTAMPTZ,
    "started_at"          TIMESTAMPTZ NOT NULL DEFAULT now(),
    "applied_steps_count" INTEGER NOT NULL DEFAULT 0
);

-- 20261210080000_order_intake_queue
DO $m_c699e935$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261210080000_order_intake_queue' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261210080000_order_intake_queue (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_c699e935$-- Order intake queue (owner, 2026-12-09: "fix it all", after the 10,000-orders-at-once test).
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
$body_c699e935$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, '056ba252423068f2335e40526fc649de348a6c4422feefda16e985eb93c193c9', now(), '20261210080000_order_intake_queue', 1);
END $m_c699e935$;

-- Row Level Security on every table (blocks Supabase's public API keys).
DO $rls$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND NOT rowsecurity LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $rls$;

-- Let the app in on every table; keep Supabase's anon/authenticated out.
DO $app$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('DROP POLICY IF EXISTS steelwise_app ON public.%I', t.tablename);
    EXECUTE format(
      'CREATE POLICY steelwise_app ON public.%I FOR ALL TO PUBLIC '
      'USING (current_user NOT IN (''anon'', ''authenticated'')) '
      'WITH CHECK (current_user NOT IN (''anon'', ''authenticated''))',
      t.tablename);
  END LOOP;
END $app$;

COMMIT;
