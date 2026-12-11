-- STEELWISE database update for the Supabase SQL Editor.
-- Paste all of this into SQL Editor > New query and click Run.
-- It runs as one transaction: if anything fails, nothing changes.
-- Migrations already applied are skipped, so running it twice is safe.
-- Contains: 20261211090000_processing_units_inches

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

-- 20261211090000_processing_units_inches
DO $m_ba84eb7d$
BEGIN
  IF EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '20261211090000_processing_units_inches' AND "finished_at" IS NOT NULL) THEN
    RAISE NOTICE 'Skipping 20261211090000_processing_units_inches (already applied)';
    RETURN;
  END IF;
  EXECUTE $body_ba84eb7d$-- Every processing size in inches (2026-12-11, Eli: "I increase size of the pieces the run time doesn't change";
-- "it should be square inches on smaller pieces"; "shouldn't we make it all the same unit of measurement such as
-- sq inches"). Run times now count the piece's size: plasma and laser on the inches of cut around the piece, grinding
-- on its square inches. So the recipes say their minutes and price per inch and per square inch:
--   SQFT recipe -> SQIN: run minutes and price per unit / 144.
--   FT recipe   -> IN:   run minutes and price per unit / 12.
--   IN recipe:  run minutes / 12. The estimate used to read a recipe "per IN" as per FOOT of cut (0.25 min a foot for
--               plasma); it now reads inches, so the minutes become per inch. The price was already per inch.
-- Set-up and minimum run minutes are whole-step figures and do not change.
-- Runs once: the AppSetting row 'processing.unitsInInches' marks it done, so running this twice changes nothing
-- the second time.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "AppSetting" WHERE "key" = 'processing.unitsInInches') THEN
    -- IN first, so a recipe the FT step below turns into IN is not divided twice.
    UPDATE "ProcessingRecipe"
       SET "priceUnit" = 'IN', "runMinutesPerUnit" = "runMinutesPerUnit" / 12.0,
           "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
     WHERE upper("priceUnit") = 'IN';

    UPDATE "ProcessingRecipe"
       SET "priceUnit" = 'IN', "runMinutesPerUnit" = "runMinutesPerUnit" / 12.0, "pricePerUnit" = "pricePerUnit" / 12,
           "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
     WHERE upper("priceUnit") = 'FT';

    UPDATE "ProcessingRecipe"
       SET "priceUnit" = 'SQIN', "runMinutesPerUnit" = "runMinutesPerUnit" / 144.0, "pricePerUnit" = "pricePerUnit" / 144,
           "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
     WHERE upper("priceUnit") = 'SQFT';

    INSERT INTO "AppSetting" ("key", "value", "updatedAt")
    VALUES ('processing.unitsInInches', '{"done": true, "date": "2026-12-11"}'::jsonb, CURRENT_TIMESTAMP);
  END IF;
END $$;
$body_ba84eb7d$;
  INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
  VALUES (gen_random_uuid()::text, '346fc4fab9f11c5abc49e1047820287def8197df43a872ab440c15e7c3a3ac8a', now(), '20261211090000_processing_units_inches', 1);
END $m_ba84eb7d$;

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
