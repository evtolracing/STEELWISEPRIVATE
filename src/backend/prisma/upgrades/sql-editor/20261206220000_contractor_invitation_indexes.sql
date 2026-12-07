-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261206220000_contractor_invitation_indexes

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

-- 20261206220000_contractor_invitation_indexes
DO $m_aa6de98f$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261206220000_contractor_invitation_indexes' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261206220000_contractor_invitation_indexes (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_aa6de98f$-- Visitor pre-registration lookups (2026-12-06, finding E-003): the two links from a pre-registration to its
-- contractor company and worker had no index, so removing or looking up a company or worker read the whole table.
-- Adds the two indexes. No data changes. Safe to run again.

CREATE INDEX IF NOT EXISTS "ContractorInvitation_companyId_idx" ON "ContractorInvitation"("companyId");
CREATE INDEX IF NOT EXISTS "ContractorInvitation_workerId_idx" ON "ContractorInvitation"("workerId");
$body_aa6de98f$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, 'ed84d8efe11e241975c59c45b0568ab85d8cb35e29fc1767cbaf1f26cf738ffe', now(), '20261206220000_contractor_invitation_indexes', 1);
END $m_aa6de98f$;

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
