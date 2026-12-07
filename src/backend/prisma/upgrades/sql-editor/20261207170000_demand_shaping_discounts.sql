-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261207170000_demand_shaping_discounts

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

-- 20261207170000_demand_shaping_discounts
DO $m_d770e007$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261207170000_demand_shaping_discounts' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261207170000_demand_shaping_discounts (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_d770e007$-- Demand-shaping discounts on real orders (2026-12-07). An accepted tip now takes its percentage off the order's
-- line prices. Adds the line's price before that discount, and what each tip offered and asked, so an order can
-- claim a tip that was shown. Adds columns and one index. No existing data changes. Safe to run again.

ALTER TABLE "OrderLine" ADD COLUMN IF NOT EXISTS "priceBeforeDiscount" DECIMAL(65,30);
ALTER TABLE "DemandSuggestionEvent" ADD COLUMN IF NOT EXISTS "savingsPct" DECIMAL(65,30);
ALTER TABLE "DemandSuggestionEvent" ADD COLUMN IF NOT EXISTS "actionField" TEXT;
ALTER TABLE "DemandSuggestionEvent" ADD COLUMN IF NOT EXISTS "actionValue" TEXT;
CREATE INDEX IF NOT EXISTS "DemandSuggestionEvent_orderId_idx" ON "DemandSuggestionEvent"("orderId");
$body_d770e007$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, '837a1382a39111d7ad15fbb56b69d1e656625ce1eb9935f812f288b02458124e', now(), '20261207170000_demand_shaping_discounts', 1);
END $m_d770e007$;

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
