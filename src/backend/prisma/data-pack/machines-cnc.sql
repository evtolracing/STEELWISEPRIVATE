-- STEELWISE: CNC machines at Charlotte (CT) and Lansing (L2), before the core business data pack (2026-12-01).
-- Paste all of this into the Supabase SQL Editor (New query) and click Run. Safe to run twice.
-- Why: working inventory part 10 (machines) adds a CNC machine at CT and L2. Where the company already had a kind of work
-- whose label says "CNC" (the plastics "CNC Router"), it filed L2's Beam Drill Line as a router and skipped CT's
-- precision mill because CT already had a router. The core business pack books metals jobs on a CNC machine at each of
-- those branches and refuses to load without one. This adds the CNC Machining kind of work, files the Beam Drill Line
-- under it and adds the CT precision mill. Nothing else is changed.
-- To undo: remove-machines-cnc.sql.

BEGIN;

INSERT INTO "WorkCenterType" ("id", "label", "divisions", "isActive", "createdAt", "updatedAt")
VALUES ('CNC', 'CNC Machining', '["METALS"]'::jsonb, true, now(), now())
ON CONFLICT ("id") DO NOTHING;

-- The Beam Drill Line at Lansing, filed as a router, becomes a CNC machine (only if Lansing has no CNC machine yet).
UPDATE "WorkCenter" w SET "type" = 'CNC', "capacity" = COALESCE(w."capacity", '{}'::jsonb) || '{"division": "METALS"}'::jsonb, "updatedAt" = now()
FROM "Location" l
WHERE l.id = w."locationId" AND l."code" = 'L2' AND w."code" = 'L2-CNC-01' AND w."type" IS DISTINCT FROM 'CNC'
  AND NOT EXISTS (SELECT 1 FROM "WorkCenter" c WHERE c."locationId" = l.id AND c."isActive" AND c."type" = 'CNC');

-- Charlotte's precision mill, as working inventory part 10 meant to add it (only if Charlotte has no CNC machine yet).
INSERT INTO "WorkCenter" ("id", "code", "name", "locationId", "type", "capabilities", "capacity", "isActive", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'CT-CNC-01', 'Precision Mill (squaring)', l.id, 'CNC', '[]'::jsonb,
       '{"division": "METALS", "shiftCapacityMinutesPerDay": 480}'::jsonb, true, now(), now()
FROM "Location" l
WHERE l."code" = 'CT' AND l."isActive"
  AND NOT EXISTS (SELECT 1 FROM "WorkCenter" c WHERE c."locationId" = l.id AND c."isActive" AND c."type" = 'CNC')
ON CONFLICT ("code") DO NOTHING;

COMMIT;

SELECT l."code" AS branch, w."code" AS machine, w."name", w."type", w."isActive" AS switched_on
FROM "WorkCenter" w JOIN "Location" l ON l.id = w."locationId"
WHERE w."type" = 'CNC' ORDER BY 1, 2;
