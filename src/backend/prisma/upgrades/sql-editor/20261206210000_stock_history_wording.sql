-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261206210000_stock_history_wording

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

-- 20261206210000_stock_history_wording
DO $m_22db6329$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261206210000_stock_history_wording' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261206210000_stock_history_wording (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_22db6329$-- Stock history wording (2026-12-06, ticket D-004): the note on stock taken off the shelf when the working
-- inventory was loaded read "Demo stock taken off the shelf", which a reader takes for demonstration data.
-- Only the words of the note change. The movement, its quantity, cost, date and reason code stay as recorded,
-- and the audit log is not touched.
-- Safe to run again: it changes only notes that still carry the old words.

UPDATE "MaterialMovement"
SET "notes" = 'Earlier stock taken off the shelf: replaced by the working inventory (2026-11-26).'
WHERE "reasonCode" = 'DEMO_RETIRED'
  AND "notes" = 'Demo stock taken off the shelf: replaced by the working inventory (2026-11-26).';
$body_22db6329$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, '4a83f55aeaa7b8b8efe9c0c66f047058b9cf50e8170cf02349ad6461aa6bbb7f', now(), '20261206210000_stock_history_wording', 1);
END $m_22db6329$;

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
