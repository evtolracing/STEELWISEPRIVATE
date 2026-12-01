-- STEELWISE demo-ready, file 0: run this FIRST. It changes nothing; it only reads.
-- Paste it into the Supabase SQL Editor (New query) and click Run. Files 1 to 7 can be run when:
--   every "branch" row says switched on,
--   "working inventory loaded (pieces)" is more than 0 (files 3 to 5 need the working inventory),
--   "business records already loaded" is 0 the first time (a second run of files 3 to 5 changes nothing anyway).
-- "books started" only decides whether files 3 to 5 also post journal entries: yes posts them, no leaves the books alone.
SELECT 'books started' AS question,
       CASE WHEN EXISTS (SELECT 1 FROM "AppSetting" WHERE "key" = 'ledger.activation' AND ("value"->>'active')::boolean IS TRUE) THEN 'yes: journal entries are posted too' ELSE 'no: no journal entries are posted' END AS answer
UNION ALL
SELECT 'branch ' || b.code, COALESCE((SELECT CASE WHEN l."isActive" THEN 'switched on: ' || l.name ELSE 'SWITCHED OFF' END FROM "Location" l WHERE l.code = b.code), 'NOT ON FILE')
FROM (VALUES ('JX'), ('BC'), ('PV'), ('L2'), ('CT')) AS b(code)
UNION ALL
SELECT 'working inventory loaded (pieces)', count(*)::text FROM "Coil" WHERE "coilNumber" ~ '^(JX|BC|PV|L2|CT)-2[56]-1[0-9]{5}$'
UNION ALL
SELECT 'business records already loaded (orders)', count(*)::text FROM "Order" WHERE "orderNumber" ~ '^SO-04'
UNION ALL
SELECT 'new module tables already added', CASE WHEN to_regclass('public."FreightCarrier"') IS NOT NULL AND to_regclass('public."Nonconformance"') IS NOT NULL AND to_regclass('public."CustomerClaim"') IS NOT NULL THEN 'yes' ELSE 'no: file 1 adds them' END
UNION ALL
SELECT 'starter records still named demo or Acme', (SELECT count(*) FROM "Organization" WHERE "code" ~ '^(STEELWISE-DEMO|ACME)') + (SELECT count(*) FROM "Location" WHERE "code" LIKE 'DEMO-%') + (SELECT count(*) FROM "WorkCenter" WHERE "code" LIKE 'DEMO-%') || ' (file 2 renames them)'
ORDER BY 1;
