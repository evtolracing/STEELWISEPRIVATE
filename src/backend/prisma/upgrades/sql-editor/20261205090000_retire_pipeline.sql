-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261205090000_retire_pipeline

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

-- 20261205090000_retire_pipeline
DO $m_c1b030c5$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261205090000_retire_pipeline' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261205090000_retire_pipeline (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_c1b030c5$-- D-049: the demo-era pipeline orchestrator (src/pipeline, /api/v1/pipeline) is removed.
-- Its saved runs held packages, carriers, freight rates, tracking numbers and invoices it made up
-- itself, beside the real shipments and invoices. No screen read them.
DROP TABLE IF EXISTS "PipelineRun";

-- sales:ask let a role run a what-if on that pipeline. Nothing stands behind it any more
-- (permission catalog version 5). Take it out of every saved role and every personal grant.
UPDATE "Role" SET "grants" = "grants" - 'sales:ask'
WHERE jsonb_typeof("grants") = 'array' AND "grants" ? 'sales:ask';

DELETE FROM "UserPermissionOverride" WHERE "permission" = 'sales:ask';
$body_c1b030c5$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, '2601dcc47498e04f49d9b5332de9a876691758e602a07961c0755640954c61fc', now(), '20261205090000_retire_pipeline', 1);
END $m_c1b030c5$;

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
