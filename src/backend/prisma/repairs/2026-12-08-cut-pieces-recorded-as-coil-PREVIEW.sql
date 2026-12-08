-- PREVIEW ONLY. Changes nothing. Run this first in the Supabase SQL Editor.
--
-- Lists the stock items recorded with the form COIL although they have a cut length, so they are not coils.
-- Until 2026-12-08 a piece cut to length from a coil on a work order, a drop received against a coil, and a row
-- uploaded on the "Coils / Master Stock" template (the default on the Inventory screen) all took the form COIL.
-- A coil has no cut length. Each row below says what it becomes:
--   SHEET when it is under 3/16" (0.1875") thick, PLATE when it is 3/16" or more (the industry dividing line).
-- Then run 2026-12-08-cut-pieces-recorded-as-coil-REPAIR.sql to fix exactly these rows.
SELECT c."coilNumber" AS item_number, c."thicknessIn" AS thickness_in, c."widthIn" AS width_in, c."lengthIn" AS length_in,
       p."coilNumber" AS cut_from, l."code" AS location, c."status" AS status,
       CASE WHEN COALESCE(c."thicknessIn", 0) >= 0.1875 THEN 'PLATE' ELSE 'SHEET' END AS becomes
FROM "Coil" c
LEFT JOIN "Coil" p ON p."id" = c."parentCoilId"
LEFT JOIN "Location" l ON l."id" = c."locationId"
WHERE c."form" = 'COIL' AND c."lengthIn" IS NOT NULL AND c."lengthIn" > 0
ORDER BY l."code", c."coilNumber";
