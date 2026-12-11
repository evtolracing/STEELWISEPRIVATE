-- Every processing size in inches (2026-12-11, Eli: "I increase size of the pieces the run time doesn't change";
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
