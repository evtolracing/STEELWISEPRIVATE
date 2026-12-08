-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261208020000_location_wording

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

-- 20261208020000_location_wording
DO $m_194c2332$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261208020000_location_wording' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261208020000_location_wording (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_194c2332$-- "Location", not "branch" (Eli, 2026-12-08: Alro uses the term location). Wording only.
-- The screens, messages, reports and assistant now say location. This update changes the few words that are kept as
-- data rather than in the code: the built-in role's display name and the demonstration records' text.
-- No table, column, code value or permission changes: the role keeps its code BRANCH_MANAGER and its grants.
-- Only rows that still hold the exact old wording are touched, so a name the owner has already changed is left alone,
-- and running it again changes nothing.

-- 1. The built-in role shown on the Roles and Users screens.
UPDATE "Role" SET "displayName" = 'Location Manager', "updatedAt" = CURRENT_TIMESTAMP
 WHERE "name" = 'BRANCH_MANAGER' AND "displayName" = 'Branch Manager';

-- 2. Job title of the demonstration managers (core business data pack).
UPDATE "User" SET "title" = 'Location Manager' WHERE "title" = 'Branch Manager';

-- 3. Carrier of the demonstration transfers between locations (core business data pack).
UPDATE "StockTransfer" SET "carrier" = 'Location truck' WHERE "carrier" = 'Branch truck';

-- 4. Demonstration safety corrective actions (safety data pack).
UPDATE "SafetyCorrectiveAction" SET "title" = 'Roll out annual forklift recertification calendar for all five locations'
 WHERE "title" = 'Roll out annual forklift recertification calendar for all five branches';
UPDATE "SafetyCorrectiveAction" SET "description" = 'Quarterly safety review: two locations had operators past their 3-year evaluation. Build one calendar and assign evaluators.'
 WHERE "description" = 'Quarterly safety review: two branches had operators past their 3-year evaluation. Build one calendar and assign evaluators.';
UPDATE "SafetyCorrectiveAction" SET "description" = 'After the CR-02 pendant near miss: make pendant switch checks a scored item at every location.'
 WHERE "description" = 'After the CR-02 pendant near miss: make pendant switch checks a scored item at every branch.';

-- 5. Demonstration supplier corrective action (supplier quality data pack).
UPDATE "CarAction" SET "description" = 'Train receivers at every location on the revised check and record the sign-off.'
 WHERE "description" = 'Train receivers at every branch on the revised check and record the sign-off.';
UPDATE "EightDStep" SET "summary" = 'Receiving instruction updated and in use at every location. Supplier corrective action issued to the mill.'
 WHERE "summary" = 'Receiving instruction updated and in use at every branch. Supplier corrective action issued to the mill.';
$body_194c2332$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, '90898a8fb65b6d062cb35e15df7c723c6f0933e73d225b2e33fcfcf91cb9f2ba', now(), '20261208020000_location_wording', 1);
END $m_194c2332$;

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
