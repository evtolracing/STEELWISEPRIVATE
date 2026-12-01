-- STEELWISE core business data pack, part 48 of 51. Run the parts in order.
-- Paste all of this into the Supabase SQL Editor (New query) and click Run.
-- It runs as one transaction: if anything fails, nothing changes. Run it twice: the second run changes nothing.
-- Needs the five branches and the working inventory (database updates 20261122100000 and 20261126090000 to 20261126090900).
-- 7283 rows: customers, staff, quotes, orders, jobs, packages, shipments, invoices, payments, purchase orders, receipts,
-- transfers and the journal, covering the 90 days up to the last working day before it is run.
-- Made by src/backend/scripts/build-core-data-pack.js. Do not edit by hand.

BEGIN;

CREATE TEMP TABLE IF NOT EXISTS cb_cfg (one boolean PRIMARY KEY DEFAULT true, n int NOT NULL);
CREATE OR REPLACE FUNCTION pg_temp.loc(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Location" WHERE "code" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs branch % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.product(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Product" WHERE "sku" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs product % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.coil(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Coil" WHERE "coilNumber" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs stock item % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.heat(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Heat" WHERE "heatNumber" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs heat % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.grade(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Grade" WHERE "code" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs grade % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.org(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Organization" WHERE "code" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs company % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.wc_or_null(k text) RETURNS text LANGUAGE sql STABLE AS $f$
  SELECT x.id FROM (SELECT w.id, row_number() OVER (ORDER BY w.code) AS n FROM "WorkCenter" w JOIN "Location" l ON l.id = w."locationId"
                     WHERE w."isActive" AND l.code = split_part(k, '/', 1) AND w.type = split_part(k, '/', 2)) x WHERE x.n = split_part(k, '/', 3)::int $f$;
CREATE OR REPLACE FUNCTION pg_temp.wc(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text := pg_temp.wc_or_null(k);
BEGIN
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs machine % (branch/kind/number) and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.role(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "Role" WHERE "name" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs role % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.acct(k text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT id INTO r FROM "LedgerAccount" WHERE "code" = k;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack needs ledger account % and it is not on file. Nothing was changed.', k; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.inv(k text) RETURNS text LANGUAGE sql STABLE AS $f$ SELECT i.id FROM "Inventory" i JOIN "Coil" c ON c.id = i."coilId" WHERE c."coilNumber" = k $f$;
-- The company the branches belong to, and the company the staff sign in under (the same one on most sites).
CREATE OR REPLACE FUNCTION pg_temp.house_org() RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT "ownerId" INTO r FROM "Location" WHERE code = 'JX';
  IF r IS NULL THEN SELECT "organizationId" INTO r FROM "User" WHERE "isActive" AND "customerId" IS NULL GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1; END IF;
  IF r IS NULL THEN RAISE EXCEPTION 'The core business data pack cannot tell which company owns the branches. Nothing was changed.'; END IF;
  RETURN r;
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.staff_org() RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE r text;
BEGIN
  SELECT u."organizationId" INTO r FROM "User" u WHERE u."isActive" AND u."customerId" IS NULL AND u."organizationId" IS NOT NULL AND u.email NOT LIKE '%@steelwise-staff.com' GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1;
  RETURN COALESCE(r, pg_temp.house_org());
END $f$;
CREATE OR REPLACE FUNCTION pg_temp.ledger_on() RETURNS boolean LANGUAGE sql STABLE AS $f$
  SELECT COALESCE((SELECT (value->>'ledger')::boolean FROM "AppSetting" WHERE key LIKE 'datapack.core-business%' ORDER BY key DESC LIMIT 1),
                  EXISTS (SELECT 1 FROM "AppSetting" WHERE key = 'ledger.activation' AND value->>'active' = 'true')) $f$;
-- Working days: a date moves forward by n working days and keeps its day of the week pattern (a weekend date goes with its Friday).
CREATE OR REPLACE FUNCTION pg_temp.bd(d date, n int) RETURNS date LANGUAGE sql IMMUTABLE AS $f$
  SELECT (b.fri - (b.dow - 1) + ((b.dow - 1 + n) - (((b.dow - 1 + n) % 5) + 5) % 5) / 5 * 7 + (((b.dow - 1 + n) % 5) + 5) % 5 + b.extra)::date
    FROM (SELECT CASE WHEN extract(isodow FROM d)::int > 5 THEN d - (extract(isodow FROM d)::int - 5) ELSE d END AS fri,
                 LEAST(extract(isodow FROM d)::int, 5) AS dow,
                 GREATEST(extract(isodow FROM d)::int - 5, 0) AS extra) b $f$;
CREATE OR REPLACE FUNCTION pg_temp.t(x text) RETURNS timestamp LANGUAGE sql STABLE AS $f$ SELECT pg_temp.bd(x::timestamp::date, (SELECT n FROM cb_cfg)) + x::timestamp::time $f$;
CREATE OR REPLACE FUNCTION pg_temp.d(x text) RETURNS date LANGUAGE sql STABLE AS $f$ SELECT pg_temp.bd(x::date, (SELECT n FROM cb_cfg)) $f$;
CREATE OR REPLACE FUNCTION pg_temp.iso(x text) RETURNS text LANGUAGE sql STABLE AS $f$ SELECT to_char(pg_temp.t(x), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $f$;
CREATE OR REPLACE FUNCTION pg_temp.je() RETURNS text LANGUAGE sql VOLATILE AS $f$ SELECT 'JE-' || lpad(nextval('"JournalEntry_number_seq"')::text, 8, '0') $f$;
CREATE OR REPLACE FUNCTION pg_temp.period(d date) RETURNS text LANGUAGE plpgsql VOLATILE AS $f$
DECLARE r text; y int := extract(year FROM d)::int; m int := extract(month FROM d)::int;
BEGIN
  SELECT id INTO r FROM "LedgerPeriod" WHERE year = y AND month = m;
  IF r IS NULL THEN
    r := gen_random_uuid()::text;
    INSERT INTO "LedgerPeriod" (id, year, month, "startsOn", "endsOn", status, "createdAt", "updatedAt")
    VALUES (r, y, m, make_date(y, m, 1), (make_date(y, m, 1) + interval '1 month' - interval '1 day')::date, 'OPEN', now(), now());
  END IF;
  RETURN r;
END $f$;
-- How many working days to move everything: the pack was made for 2026-11-30 (its last entry is at 16:38 Michigan time).
-- It lands on today when today is a working day and that time has passed, otherwise on the working day before.
CREATE OR REPLACE FUNCTION pg_temp.cb_begin() RETURNS void LANGUAGE plpgsql AS $f$
DECLARE here timestamp := now() AT TIME ZONE 'America/Detroit'; last date; n int; stored int;
BEGIN
  SELECT (value->>'shiftDays')::int INTO stored FROM "AppSetting" WHERE key LIKE 'datapack.core-business%' ORDER BY key LIMIT 1;
  IF stored IS NOT NULL THEN n := stored;
  ELSE
    last := here::date;
    IF extract(isodow FROM last)::int > 5 OR here::time < time '16:38' + interval '10 minutes' THEN
      last := last - 1;
      WHILE extract(isodow FROM last)::int > 5 LOOP last := last - 1; END LOOP;
    END IF;
    SELECT count(*) INTO n FROM generate_series(date '2026-11-30' + 1, last, interval '1 day') g WHERE extract(isodow FROM g)::int <= 5;
    n := GREATEST(COALESCE(n, 0), 0);
  END IF;
  DELETE FROM cb_cfg;
  INSERT INTO cb_cfg (one, n) VALUES (true, n);
END $f$;
SELECT pg_temp.cb_begin();

DO $cb_pack$
BEGIN
  IF EXISTS (SELECT 1 FROM "AppSetting" WHERE key IN ('datapack.core-business.part-48', 'datapack.core-business')) THEN
    RAISE NOTICE 'The core business data pack is already loaded (%). Nothing was changed.', 'datapack.core-business.part-48';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "AppSetting" WHERE key = 'datapack.core-business.part-47') THEN RAISE EXCEPTION 'Run the parts in order: % has not been run yet. Nothing was changed.', 'datapack.core-business.part-47'; END IF;
  EXECUTE $cb_body$
DO $cb_ledger$ BEGIN IF pg_temp.ledger_on() THEN
INSERT INTO "JournalLine" ("id", "entryId", "lineNumber", "accountId", "debit", "credit", "locationId", "division", "customerId", "supplierId", "productId", "coilId", "jurisdiction", "memo") VALUES
('8868f5fc-ad97-46fe-b341-a250bb7e1e21', '5c1e9fbc-d953-4db7-8a66-89ccb6d4d1c6', 1, pg_temp.acct('5000'), 555.1, 0, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('SH-GALV-14GA-4896'), pg_temp.coil('JX-26-100116'), NULL, NULL),
('3092095c-8291-4d79-987b-0bcc7299268c', '5c1e9fbc-d953-4db7-8a66-89ccb6d4d1c6', 2, pg_temp.acct('1200'), 0, 555.1, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('SH-GALV-14GA-4896'), pg_temp.coil('JX-26-100116'), NULL, NULL),
('45e2efad-3a5d-42ab-937d-c60b6c954137', 'b9a6dbcd-5e0e-4a11-9ee8-fee90cee6a97', 1, pg_temp.acct('1100'), 781.1, 0, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('52d96df3-4b89-42f1-9c1b-09fb42f44e79', 'b9a6dbcd-5e0e-4a11-9ee8-fee90cee6a97', 2, pg_temp.acct('4000'), 0, 781.1, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('SH-GALV-14GA-4896'), NULL, NULL, NULL),
('cce5aeaf-6e1e-45d3-a1b3-9174e9b50bd2', '5419af54-6791-491b-9a42-de2a691f04df', 1, pg_temp.acct('5000'), 2987.82, 0, pg_temp.loc('BC'), 'METALS', '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, pg_temp.product('SS304-SH-N4-16GA-48120'), pg_temp.coil('BC-26-100246'), NULL, NULL),
('8cd779d4-56b6-44bb-9672-43bcf8d2b419', '5419af54-6791-491b-9a42-de2a691f04df', 2, pg_temp.acct('1200'), 0, 2987.82, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('SS304-SH-N4-16GA-48120'), pg_temp.coil('BC-26-100246'), NULL, NULL),
('dc8747f4-80aa-4dd7-9f4e-ad8d31266f41', '239f6bb6-19c5-45b7-baee-5fd9b08861be', 1, pg_temp.acct('1100'), 4003.86, 0, pg_temp.loc('BC'), NULL, '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, NULL, NULL, NULL, NULL),
('f01fdfbb-9e95-44f1-9ced-f0ae89805660', '239f6bb6-19c5-45b7-baee-5fd9b08861be', 2, pg_temp.acct('4000'), 0, 4003.86, pg_temp.loc('BC'), 'METALS', '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, pg_temp.product('SS304-SH-N4-16GA-48120'), NULL, NULL, NULL),
('c6af3fd6-97da-4987-90bc-338b8735d42b', 'ac4d8e66-617a-4d30-bd0e-2335ad63626d', 1, pg_temp.acct('5000'), 263.31, 0, pg_temp.loc('CT'), 'METALS', '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, pg_temp.product('PL-A36-1500-96240'), pg_temp.coil('CT-26-100049'), NULL, NULL),
('8d98fb0b-df7d-4bb0-8e75-e8f8a25a18fa', 'ac4d8e66-617a-4d30-bd0e-2335ad63626d', 2, pg_temp.acct('1200'), 0, 263.31, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-1500-96240'), pg_temp.coil('CT-26-100049'), NULL, NULL),
('1e707f2a-c2f8-4588-9a31-08937bdeeffa', 'e0d577ec-f7dc-4bc7-a07c-bc90fff7aa88', 1, pg_temp.acct('5000'), 66.08, 0, pg_temp.loc('CT'), 'METALS', '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, pg_temp.product('WF-A992-W6X15'), pg_temp.coil('CT-26-100265'), NULL, NULL),
('9b528ff2-f1e5-4ffe-84a1-c2db6bddd0d3', 'e0d577ec-f7dc-4bc7-a07c-bc90fff7aa88', 2, pg_temp.acct('1200'), 0, 66.08, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('WF-A992-W6X15'), pg_temp.coil('CT-26-100265'), NULL, NULL),
('1b102c3f-06a2-434d-b1ea-a422c904f85e', '026b1c15-7d08-418c-ac45-78ee214df55d', 1, pg_temp.acct('5000'), 658.27, 0, pg_temp.loc('CT'), 'METALS', '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, pg_temp.product('PL-A572-50-1500-96240'), pg_temp.coil('CT-26-100088'), NULL, NULL),
('68d0727a-cc1c-4bff-b8df-c581bef49dd6', '026b1c15-7d08-418c-ac45-78ee214df55d', 2, pg_temp.acct('1200'), 0, 658.27, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A572-50-1500-96240'), pg_temp.coil('CT-26-100088'), NULL, NULL),
('979bb161-89eb-4306-b645-59374905006d', '5d87fc30-3391-4975-a187-21df71a2f36f', 1, pg_temp.acct('1100'), 1345.48, 0, pg_temp.loc('CT'), NULL, '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, NULL, NULL, NULL, NULL),
('fabf9969-afa7-471f-a185-eea8d063554d', '5d87fc30-3391-4975-a187-21df71a2f36f', 2, pg_temp.acct('4000'), 0, 357.7, pg_temp.loc('CT'), 'METALS', '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, pg_temp.product('PL-A36-1500-96240'), NULL, NULL, NULL),
('1dcf4c60-8ca2-47b4-824c-6e74e474e15c', '5d87fc30-3391-4975-a187-21df71a2f36f', 3, pg_temp.acct('4000'), 0, 95.99, pg_temp.loc('CT'), 'METALS', '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, pg_temp.product('WF-A992-W6X15'), NULL, NULL, NULL),
('05ca5b75-f82b-401c-9120-1a07fc930ddc', '5d87fc30-3391-4975-a187-21df71a2f36f', 4, pg_temp.acct('4000'), 0, 891.79, pg_temp.loc('CT'), 'METALS', '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, pg_temp.product('PL-A572-50-1500-96240'), NULL, NULL, NULL),
('804e8eb4-4166-4144-9500-5abfa2f207ee', '4d66e16c-dce1-4f74-9dd1-d0b83e2ab2c6', 1, pg_temp.acct('5000'), 270.57, 0, pg_temp.loc('L2'), 'METALS', 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, pg_temp.product('RD-4140-6000'), pg_temp.coil('L2-26-100190'), NULL, NULL),
('988e5f46-4f37-48ec-8e50-4be6081017c9', '4d66e16c-dce1-4f74-9dd1-d0b83e2ab2c6', 2, pg_temp.acct('1200'), 0, 270.57, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('RD-4140-6000'), pg_temp.coil('L2-26-100190'), NULL, NULL),
('23432eae-57b2-4e08-9a8b-e5caf96f848a', 'c1d23067-ec5e-4bf7-950f-8e12fbda9240', 1, pg_temp.acct('1100'), 410.11, 0, pg_temp.loc('L2'), NULL, 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, NULL, NULL, NULL, NULL),
('ac0c7edc-2b8b-4ab7-a437-b850ff8b97af', 'c1d23067-ec5e-4bf7-950f-8e12fbda9240', 2, pg_temp.acct('4000'), 0, 386.9, pg_temp.loc('L2'), 'METALS', 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, pg_temp.product('RD-4140-6000'), NULL, NULL, NULL),
('d104ebc5-3157-4fac-b58c-7ddc5d9d62d7', 'c1d23067-ec5e-4bf7-950f-8e12fbda9240', 3, pg_temp.acct('2100'), 0, 23.21, pg_temp.loc('L2'), NULL, 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, NULL, NULL, 'MI', NULL),
('e9e4938b-3f64-4182-96f7-7b0fbe52c1c7', 'c7109c4f-e2a5-424a-915b-24a3848b01ca', 1, pg_temp.acct('5000'), 103.86, 0, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('TS-A500-B-5000X5000X0188'), pg_temp.coil('PV-26-100201'), NULL, NULL),
('0951e2ed-dfe3-4f9b-b819-a15e009b4449', 'c7109c4f-e2a5-424a-915b-24a3848b01ca', 2, pg_temp.acct('1200'), 0, 103.86, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-B-5000X5000X0188'), pg_temp.coil('PV-26-100201'), NULL, NULL),
('509111a5-9824-47b0-bf21-d14b61cbaeb5', '85d0f06c-6594-48e0-a276-0eb3ba05fc60', 1, pg_temp.acct('5000'), 174.4, 0, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('AL6061-SQ-3000'), pg_temp.coil('PV-26-100431'), NULL, NULL),
('50dca6a3-ad11-4d25-860c-fb6f134c8ab3', '85d0f06c-6594-48e0-a276-0eb3ba05fc60', 2, pg_temp.acct('1200'), 0, 174.4, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('AL6061-SQ-3000'), pg_temp.coil('PV-26-100431'), NULL, NULL),
('3df0cbae-1d2e-4b4e-85d7-9331ce583b84', 'c2c9a7cd-1da6-4afa-afad-783632b31ac7', 1, pg_temp.acct('1100'), 414.62, 0, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, NULL, NULL),
('2a3f9ab3-143e-44f7-ad7c-4ec5723dda97', 'c2c9a7cd-1da6-4afa-afad-783632b31ac7', 2, pg_temp.acct('4000'), 0, 141.53, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('TS-A500-B-5000X5000X0188'), NULL, NULL, NULL),
('45afdc39-f870-408f-8db7-4bd3c8b693e3', 'c2c9a7cd-1da6-4afa-afad-783632b31ac7', 3, pg_temp.acct('4000'), 0, 249.62, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('AL6061-SQ-3000'), NULL, NULL, NULL),
('4ae18174-17ef-46ea-aadb-b2c18f8fe23a', 'c2c9a7cd-1da6-4afa-afad-783632b31ac7', 4, pg_temp.acct('2100'), 0, 23.47, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, 'MI', NULL),
('8eb69e90-4b91-4eea-87f0-4fac8a689551', 'e6f16bd3-bb19-47b5-b9e4-e10a38f07d8c', 1, pg_temp.acct('5000'), 1008.74, 0, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('SH-GALV-14GA-4896'), pg_temp.coil('BC-26-100079'), NULL, NULL),
('a74ef0e5-5add-442f-a39b-c6e8ab64be1d', 'e6f16bd3-bb19-47b5-b9e4-e10a38f07d8c', 2, pg_temp.acct('1200'), 0, 1008.74, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('SH-GALV-14GA-4896'), pg_temp.coil('BC-26-100079'), NULL, NULL),
('d5bc2c8e-673d-4e48-82bc-bd1e6f460a6e', '68bc56cb-465d-4874-8449-9bb68c600e07', 1, pg_temp.acct('5000'), 720.93, 0, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('AL7075-RD-4000'), pg_temp.coil('BC-26-100446'), NULL, NULL),
('03a92689-1b92-4f92-a6dc-3338d95377ec', '68bc56cb-465d-4874-8449-9bb68c600e07', 2, pg_temp.acct('1200'), 0, 720.93, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL7075-RD-4000'), pg_temp.coil('BC-26-100446'), NULL, NULL),
('cc8383ab-daaf-4bd3-b9c6-a7196f85bca0', 'dfa138d0-1427-432b-9788-65f1d632676b', 1, pg_temp.acct('1100'), 2361.35, 0, pg_temp.loc('BC'), NULL, 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, NULL, NULL, NULL, NULL),
('2dfd9922-ab75-45a6-b1b3-e2c4dab40f59', 'dfa138d0-1427-432b-9788-65f1d632676b', 2, pg_temp.acct('4000'), 0, 1407.71, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('SH-GALV-14GA-4896'), NULL, NULL, NULL),
('c1e3abf0-4eab-4ed9-a641-03ce72b3f4c5', 'dfa138d0-1427-432b-9788-65f1d632676b', 3, pg_temp.acct('4000'), 0, 953.64, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('AL7075-RD-4000'), NULL, NULL, NULL),
('0d35aaa8-7e61-455d-88d6-6e4ee2120db8', '547594ce-9d92-41f8-800c-4197a944d7dc', 1, pg_temp.acct('5000'), 381.31, 0, pg_temp.loc('CT'), 'METALS', '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, pg_temp.product('AL6061-RD-5000'), pg_temp.coil('CT-26-100595'), NULL, NULL),
('4b6bced7-6fc5-42a3-ab3b-ba308ae4d4a1', '547594ce-9d92-41f8-800c-4197a944d7dc', 2, pg_temp.acct('1200'), 0, 381.31, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('AL6061-RD-5000'), pg_temp.coil('CT-26-100595'), NULL, NULL),
('66f37ee6-c565-4a19-98f6-9d12aafb9762', 'fd3e1b44-b061-49cc-8cba-57330048c880', 1, pg_temp.acct('5000'), 1284.11, 0, pg_temp.loc('CT'), 'METALS', '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, pg_temp.product('PL-A572-50-1250-96240'), pg_temp.coil('CT-26-100084'), NULL, NULL),
('21b5ba80-ac60-4c38-9aaa-ad5fd57641b6', 'fd3e1b44-b061-49cc-8cba-57330048c880', 2, pg_temp.acct('1200'), 0, 1284.11, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A572-50-1250-96240'), pg_temp.coil('CT-26-100084'), NULL, NULL),
('81bd4792-0f44-4154-9190-dd097611bd53', '9cd04676-de15-47c2-9dd2-51de67c4c098', 1, pg_temp.acct('1100'), 2453.56, 0, pg_temp.loc('CT'), NULL, '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, NULL, NULL, NULL, NULL),
('f443b25a-f331-4d11-a394-92cb72b45954', '9cd04676-de15-47c2-9dd2-51de67c4c098', 2, pg_temp.acct('4000'), 0, 551.26, pg_temp.loc('CT'), 'METALS', '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, pg_temp.product('AL6061-RD-5000'), NULL, NULL, NULL),
('279413f7-a2fe-4cf8-bd24-10c463b407d6', '9cd04676-de15-47c2-9dd2-51de67c4c098', 3, pg_temp.acct('4000'), 0, 1902.3, pg_temp.loc('CT'), 'METALS', '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, pg_temp.product('PL-A572-50-1250-96240'), NULL, NULL, NULL),
('16faa956-c634-4118-862b-30269248fa48', 'eb99772d-4054-4828-bd63-63fcf60e931e', 1, pg_temp.acct('5000'), 61.02, 0, pg_temp.loc('JX'), 'METALS', '98c065af-aff1-43d6-810c-e9aae3d457bb', NULL, pg_temp.product('RD-1144-2500'), pg_temp.coil('JX-26-100181'), NULL, NULL),
('9eefea97-50d6-489a-b7b1-457ab4205ba8', 'eb99772d-4054-4828-bd63-63fcf60e931e', 2, pg_temp.acct('1200'), 0, 61.02, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('RD-1144-2500'), pg_temp.coil('JX-26-100181'), NULL, NULL),
('e945afae-2be2-44c8-9fb3-4f2bdfaff830', '97266fdb-75e3-43ce-b801-82a69bdeefc0', 1, pg_temp.acct('1100'), 77.82, 0, pg_temp.loc('JX'), NULL, '98c065af-aff1-43d6-810c-e9aae3d457bb', NULL, NULL, NULL, NULL, NULL),
('88ab6860-fe44-425f-9153-57de5f16f0ea', '97266fdb-75e3-43ce-b801-82a69bdeefc0', 2, pg_temp.acct('4000'), 0, 77.82, pg_temp.loc('JX'), 'METALS', '98c065af-aff1-43d6-810c-e9aae3d457bb', NULL, pg_temp.product('RD-1144-2500'), NULL, NULL, NULL),
('685a9c20-cafb-45e4-a608-20bd9b0f0843', '2cd2cb59-d009-44c4-9e14-9879d53cc429', 1, pg_temp.acct('5000'), 408.05, 0, pg_temp.loc('JX'), 'METALS', '71c7a643-3e39-49e7-b244-5c2027ac6907', NULL, pg_temp.product('WF-A992-W12X35'), pg_temp.coil('JX-26-100261'), NULL, NULL),
('9fee0097-e8e7-4941-baa4-5ae50bdef537', '2cd2cb59-d009-44c4-9e14-9879d53cc429', 2, pg_temp.acct('1200'), 0, 408.05, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('WF-A992-W12X35'), pg_temp.coil('JX-26-100261'), NULL, NULL),
('ef3c33ee-5a92-4422-8d1d-9eded7cedd55', '188f76be-556b-4f1b-8a83-db8a9cc4da0d', 1, pg_temp.acct('5000'), 2035.84, 0, pg_temp.loc('JX'), 'METALS', '71c7a643-3e39-49e7-b244-5c2027ac6907', NULL, pg_temp.product('PL-AR400-0750-96240'), pg_temp.coil('JX-26-100067'), NULL, NULL),
('4e9166ed-d86e-4c29-a948-9a261be5d63b', '188f76be-556b-4f1b-8a83-db8a9cc4da0d', 2, pg_temp.acct('1200'), 0, 2035.84, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-AR400-0750-96240'), pg_temp.coil('JX-26-100067'), NULL, NULL),
('1017c225-01d3-4cab-b40f-35aaa2b7aacf', '71e50bf8-b736-4cca-9a68-ef4e970c229e', 1, pg_temp.acct('1100'), 3804.21, 0, pg_temp.loc('JX'), NULL, '71c7a643-3e39-49e7-b244-5c2027ac6907', NULL, NULL, NULL, NULL, NULL),
('61248a2a-edde-4008-848a-7342f9a71332', '71e50bf8-b736-4cca-9a68-ef4e970c229e', 2, pg_temp.acct('4000'), 0, 593.93, pg_temp.loc('JX'), 'METALS', '71c7a643-3e39-49e7-b244-5c2027ac6907', NULL, pg_temp.product('WF-A992-W12X35'), NULL, NULL, NULL),
('ad10316b-c2fc-4fa8-bb07-c2b100493266', '71e50bf8-b736-4cca-9a68-ef4e970c229e', 3, pg_temp.acct('4000'), 0, 2994.95, pg_temp.loc('JX'), 'METALS', '71c7a643-3e39-49e7-b244-5c2027ac6907', NULL, pg_temp.product('PL-AR400-0750-96240'), NULL, NULL, NULL),
('be4c572c-8307-43d8-b828-5f2a460432bc', '71e50bf8-b736-4cca-9a68-ef4e970c229e', 4, pg_temp.acct('2100'), 0, 215.33, pg_temp.loc('JX'), NULL, '71c7a643-3e39-49e7-b244-5c2027ac6907', NULL, NULL, NULL, 'OH', NULL),
('80b19a88-b9e1-4348-bda3-e590a5583b2a', '6ec625c3-360f-482a-9e83-32e2fb490cfb', 1, pg_temp.acct('5000'), 25.32, 0, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('FL-1018CF-1000X2000'), pg_temp.coil('L2-26-100127'), NULL, NULL),
('d1f3ba26-4b9a-42cd-8aac-3c749c1afffe', '6ec625c3-360f-482a-9e83-32e2fb490cfb', 2, pg_temp.acct('1200'), 0, 25.32, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('FL-1018CF-1000X2000'), pg_temp.coil('L2-26-100127'), NULL, NULL),
('4605622c-4128-4dfb-bdb2-e85e80459b3b', 'd991fa78-441b-4760-843b-8419b3314130', 1, pg_temp.acct('5000'), 39.81, 0, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('CH-A36-C6X8.2'), pg_temp.coil('L2-26-100244'), NULL, NULL),
('d895f9a8-74b5-4dc3-bfe5-a736b8bc3893', 'd991fa78-441b-4760-843b-8419b3314130', 2, pg_temp.acct('1200'), 0, 39.81, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('CH-A36-C6X8.2'), pg_temp.coil('L2-26-100244'), NULL, NULL),
('4a789dbe-a71f-475c-87b3-3144f40bd627', 'e2b72d4f-41bd-4b70-808f-88a38ce9ee15', 1, pg_temp.acct('1100'), 86.58, 0, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('e2505a52-19ea-4116-a5a7-88d7e81b5c77', 'e2b72d4f-41bd-4b70-808f-88a38ce9ee15', 2, pg_temp.acct('4000'), 0, 35.47, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('FL-1018CF-1000X2000'), NULL, NULL, NULL),
('f6da87ef-eb66-4c67-8b25-94021d333c79', 'e2b72d4f-41bd-4b70-808f-88a38ce9ee15', 3, pg_temp.acct('4000'), 0, 51.11, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('CH-A36-C6X8.2'), NULL, NULL, NULL),
('8c19d230-6e5d-472c-9e5d-3ba2918b704f', '676c5bc2-7f30-4bd4-a07e-4c671b789f31', 1, pg_temp.acct('5000'), 6013.99, 0, pg_temp.loc('PV'), 'PLASTICS', 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, pg_temp.product('UHMW-SH-BLK-1000-48120'), pg_temp.coil('PV-26-100485'), NULL, NULL),
('29d48e13-d6f3-4b48-9138-77286914ced6', '676c5bc2-7f30-4bd4-a07e-4c671b789f31', 2, pg_temp.acct('1200'), 0, 6013.99, pg_temp.loc('PV'), 'PLASTICS', NULL, NULL, pg_temp.product('UHMW-SH-BLK-1000-48120'), pg_temp.coil('PV-26-100485'), NULL, NULL),
('70f86983-4993-4d36-8742-24e821a705bd', '67d4f463-c098-43d8-93fe-3f0007fb7eb1', 1, pg_temp.acct('5000'), 1128.59, 0, pg_temp.loc('PV'), 'METALS', 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, pg_temp.product('SS304-RD-6000'), pg_temp.coil('PV-26-100318'), NULL, NULL),
('e66886e3-f95b-4343-b759-3f01f2cedcad', '67d4f463-c098-43d8-93fe-3f0007fb7eb1', 2, pg_temp.acct('1200'), 0, 1128.59, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS304-RD-6000'), pg_temp.coil('PV-26-100318'), NULL, NULL),
('93c51020-12a0-4a6e-ae5b-36b0222e90ba', 'fef9de08-1142-4df8-bddc-d719bde2f1e6', 1, pg_temp.acct('1100'), 10208.37, 0, pg_temp.loc('PV'), NULL, 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, NULL, NULL, NULL, NULL),
('a521baa4-b33d-4c3a-a34b-234e11b38951', 'fef9de08-1142-4df8-bddc-d719bde2f1e6', 2, pg_temp.acct('4000'), 0, 8626.29, pg_temp.loc('PV'), 'PLASTICS', 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, pg_temp.product('UHMW-SH-BLK-1000-48120'), NULL, NULL, NULL),
('cec1e2db-7791-452f-9f07-3b67016105d3', 'fef9de08-1142-4df8-bddc-d719bde2f1e6', 3, pg_temp.acct('4000'), 0, 1582.08, pg_temp.loc('PV'), 'METALS', 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, pg_temp.product('SS304-RD-6000'), NULL, NULL, NULL),
('41bebf06-397f-4791-bcb3-9cac9950798a', '91bafd3c-5bee-4e7a-b365-44912ca70257', 1, pg_temp.acct('5000'), 34.66, 0, pg_temp.loc('BC'), 'METALS', 'd8b815c6-8348-4043-9788-87046345f757', NULL, pg_temp.product('AN-A36-4000X4000X0500'), pg_temp.coil('BC-26-100149'), NULL, NULL),
('2de32334-92fa-4e93-b9d0-0bf80a2a9823', '91bafd3c-5bee-4e7a-b365-44912ca70257', 2, pg_temp.acct('1200'), 0, 34.66, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AN-A36-4000X4000X0500'), pg_temp.coil('BC-26-100149'), NULL, NULL),
('079268af-82f0-4630-9e3d-9b160c4eb1f6', '7311e9dc-6c60-4fa9-bbd5-c806aeb01858', 1, pg_temp.acct('1100'), 49.35, 0, pg_temp.loc('BC'), NULL, 'd8b815c6-8348-4043-9788-87046345f757', NULL, NULL, NULL, NULL, NULL),
('2ec3d413-03c0-4c95-aa1c-391a52f9fac8', '7311e9dc-6c60-4fa9-bbd5-c806aeb01858', 2, pg_temp.acct('4000'), 0, 49.35, pg_temp.loc('BC'), 'METALS', 'd8b815c6-8348-4043-9788-87046345f757', NULL, pg_temp.product('AN-A36-4000X4000X0500'), NULL, NULL, NULL),
('3ad4b775-dbfb-45ae-8873-25a23e0e7fde', 'ddeba5a5-7f5a-4895-a50c-b0e3498ed2a8', 1, pg_temp.acct('1200'), 180.25, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL7075-RD-4000'), pg_temp.coil('BC-26-100446'), NULL, NULL),
('a9554470-e1d4-452a-bfd1-0b5171a3d77b', 'ddeba5a5-7f5a-4895-a50c-b0e3498ed2a8', 2, pg_temp.acct('5000'), 0, 180.25, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('AL7075-RD-4000'), pg_temp.coil('BC-26-100446'), NULL, NULL),
('2cd4a618-d3f3-471d-9e38-3f3d89ab76dc', '1aff4933-e0f7-4260-8a90-be4055e1aeae', 1, pg_temp.acct('5300'), 180.25, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL7075-RD-4000'), pg_temp.coil('BC-26-100446'), NULL, NULL),
('1226662c-f5c4-43f7-be4f-7999c8e10c95', '1aff4933-e0f7-4260-8a90-be4055e1aeae', 2, pg_temp.acct('1200'), 0, 180.25, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL7075-RD-4000'), pg_temp.coil('BC-26-100446'), NULL, NULL),
('6511922b-746c-4754-8e51-712dcad58c4c', 'ef3dc63c-94e4-4aff-8589-831e1c019381', 1, pg_temp.acct('4300'), 238.43, 0, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('AL7075-RD-4000'), NULL, NULL, NULL),
('b701bede-389b-457e-a207-6e571b8f0ab2', 'ef3dc63c-94e4-4aff-8589-831e1c019381', 2, pg_temp.acct('1100'), 0, 238.43, pg_temp.loc('BC'), NULL, 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, NULL, NULL, NULL, NULL),
('feab82d1-1706-4e16-b7f8-2382bcba1fa5', 'da2c2395-7a07-484b-865c-cac952d385e8', 1, pg_temp.acct('5000'), 51.88, 0, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('CH-A36-C4X7.25'), pg_temp.coil('CT-26-100254'), NULL, NULL),
('9e046942-08f0-4b82-a886-c14a3c77c63e', 'da2c2395-7a07-484b-865c-cac952d385e8', 2, pg_temp.acct('1200'), 0, 51.88, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('CH-A36-C4X7.25'), pg_temp.coil('CT-26-100254'), NULL, NULL),
('f510e716-e2bb-4f5b-b4dc-9c60ba5528ea', '7b524dca-cd77-4c37-9057-483cc2d0a5b0', 1, pg_temp.acct('5000'), 134.11, 0, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('PL-A36-0750-4896'), pg_temp.coil('CT-26-100029'), NULL, NULL),
('331e83d8-aab2-4725-a863-8b615c95ceba', '7b524dca-cd77-4c37-9057-483cc2d0a5b0', 2, pg_temp.acct('1200'), 0, 134.11, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0750-4896'), pg_temp.coil('CT-26-100029'), NULL, NULL),
('1488330a-0f5b-4ec8-b8ce-2e7c9fe208ce', '95c5aeb4-c8e9-40cc-913b-b48482377b03', 1, pg_temp.acct('1100'), 266.19, 0, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, NULL, NULL),
('4c94fe09-36e5-444e-b0b7-3b113e12289f', '95c5aeb4-c8e9-40cc-913b-b48482377b03', 2, pg_temp.acct('4000'), 0, 70.92, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('CH-A36-C4X7.25'), NULL, NULL, NULL),
('550ca00c-a4d8-47e3-a399-644937b3ba99', '95c5aeb4-c8e9-40cc-913b-b48482377b03', 3, pg_temp.acct('4000'), 0, 180.2, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('PL-A36-0750-4896'), NULL, NULL, NULL),
('9804c95a-fdc5-4632-ac12-a6ef59747878', '95c5aeb4-c8e9-40cc-913b-b48482377b03', 4, pg_temp.acct('2100'), 0, 15.07, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, 'MI', NULL),
('d2559825-bcd9-44d4-9b8d-9590bf1cae61', '602530df-876a-480d-bf5d-1fed76c85121', 1, pg_temp.acct('5000'), 2958.93, 0, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('AL6061-PL-3000-4896'), pg_temp.coil('PV-26-100394'), NULL, NULL),
('6caeb654-91e5-4537-b0ac-69bb7c891226', '602530df-876a-480d-bf5d-1fed76c85121', 2, pg_temp.acct('1200'), 0, 2958.93, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('AL6061-PL-3000-4896'), pg_temp.coil('PV-26-100394'), NULL, NULL),
('7d6930f2-f6ca-4c99-bede-632542e4d344', 'f2d5598d-11ab-440d-93ef-8361b1e994cb', 1, pg_temp.acct('1100'), 4627.02, 0, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, NULL, NULL),
('6a9c7b99-3ec4-42fe-9878-454e64fc0087', 'f2d5598d-11ab-440d-93ef-8361b1e994cb', 2, pg_temp.acct('4000'), 0, 4365.11, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('AL6061-PL-3000-4896'), NULL, NULL, NULL),
('a09cf11a-5032-4fda-9b82-a3b364c97a42', 'f2d5598d-11ab-440d-93ef-8361b1e994cb', 3, pg_temp.acct('2100'), 0, 261.91, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, 'MI', NULL),
('fe9bed78-9546-4858-a5e4-a57b678d4f8c', '9f63bcc9-6d05-48f9-b58f-4c4912e1a2bf', 1, pg_temp.acct('5000'), 238.18, 0, pg_temp.loc('L2'), 'METALS', '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, pg_temp.product('WF-A992-W12X16'), pg_temp.coil('L2-26-100290'), NULL, NULL),
('f0a50b4b-e108-4789-9ba1-49b6c20dbae8', '9f63bcc9-6d05-48f9-b58f-4c4912e1a2bf', 2, pg_temp.acct('1200'), 0, 238.18, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('WF-A992-W12X16'), pg_temp.coil('L2-26-100290'), NULL, NULL),
('68d75bf2-3dc1-4223-b7c8-5053fb12fcdb', '790c9ea4-449b-42a1-8d91-f4e011403cdf', 1, pg_temp.acct('5000'), 109.98, 0, pg_temp.loc('L2'), 'METALS', '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, pg_temp.product('TR-A500-B-5000X3000X0188'), pg_temp.coil('L2-26-100359'), NULL, NULL),
('82bed1fb-13dd-428e-98bd-a82602da51b9', '790c9ea4-449b-42a1-8d91-f4e011403cdf', 2, pg_temp.acct('1200'), 0, 109.98, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-B-5000X3000X0188'), pg_temp.coil('L2-26-100359'), NULL, NULL),
('25b5cd77-d7c4-4bfd-bf71-925d58d9a9b1', '70e0885a-1a2a-4f44-bee7-63012f42755c', 1, pg_temp.acct('1100'), 460.18, 0, pg_temp.loc('L2'), NULL, '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, NULL, NULL, NULL, NULL),
('0f01cfee-8eb1-404b-b8d7-9c4341633f5a', '70e0885a-1a2a-4f44-bee7-63012f42755c', 2, pg_temp.acct('4000'), 0, 320.45, pg_temp.loc('L2'), 'METALS', '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, pg_temp.product('WF-A992-W12X16'), NULL, NULL, NULL),
('9be555f1-ff85-4fbf-9a0a-e4d7bce29916', '70e0885a-1a2a-4f44-bee7-63012f42755c', 3, pg_temp.acct('4000'), 0, 139.73, pg_temp.loc('L2'), 'METALS', '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, pg_temp.product('TR-A500-B-5000X3000X0188'), NULL, NULL, NULL),
('15fb9188-0bac-4b9c-bbaf-48db8f594a28', '861ad46a-dcbd-4e48-aece-d8cb9ed87706', 1, pg_temp.acct('5000'), 2710.88, 0, pg_temp.loc('JX'), 'METALS', '98c065af-aff1-43d6-810c-e9aae3d457bb', NULL, pg_temp.product('SS304-SH-N4-18GA-4896'), pg_temp.coil('JX-26-100344'), NULL, NULL),
('bc8918c0-53b0-45e4-8b44-3461d5429d6b', '861ad46a-dcbd-4e48-aece-d8cb9ed87706', 2, pg_temp.acct('1200'), 0, 2710.88, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('SS304-SH-N4-18GA-4896'), pg_temp.coil('JX-26-100344'), NULL, NULL),
('a1c83b8b-e816-4c63-9761-7a95eff7bf2d', '46c8b94c-59bf-444c-911d-789ed1d6da4a', 1, pg_temp.acct('5000'), 191.76, 0, pg_temp.loc('JX'), 'METALS', '98c065af-aff1-43d6-810c-e9aae3d457bb', NULL, pg_temp.product('RD-4340-3000'), pg_temp.coil('JX-26-100201'), NULL, NULL),
('59358820-553b-4c52-9366-63c34729dbcb', '46c8b94c-59bf-444c-911d-789ed1d6da4a', 2, pg_temp.acct('1200'), 0, 191.76, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('RD-4340-3000'), pg_temp.coil('JX-26-100201'), NULL, NULL),
('be613bc4-e316-4c03-9b46-e2e5d9fa9cd1', 'a5b5c5f3-cb42-43c8-9a87-51dfc9655225', 1, pg_temp.acct('1100'), 3820.67, 0, pg_temp.loc('JX'), NULL, '98c065af-aff1-43d6-810c-e9aae3d457bb', NULL, NULL, NULL, NULL, NULL),
('af1c9189-79bc-4621-9b35-3bb468df2442', 'a5b5c5f3-cb42-43c8-9a87-51dfc9655225', 2, pg_temp.acct('4000'), 0, 3553, pg_temp.loc('JX'), 'METALS', '98c065af-aff1-43d6-810c-e9aae3d457bb', NULL, pg_temp.product('SS304-SH-N4-18GA-4896'), NULL, NULL, NULL),
('c2ad2b12-02c2-4c8e-85fb-54252d9e692b', 'a5b5c5f3-cb42-43c8-9a87-51dfc9655225', 3, pg_temp.acct('4000'), 0, 267.67, pg_temp.loc('JX'), 'METALS', '98c065af-aff1-43d6-810c-e9aae3d457bb', NULL, pg_temp.product('RD-4340-3000'), NULL, NULL, NULL),
('af345636-d703-46b2-b346-fbd99af5cda2', '98df20c2-e1bf-4dbf-a3db-25b9dbb9f570', 1, pg_temp.acct('5000'), 2211.24, 0, pg_temp.loc('BC'), 'METALS', '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, pg_temp.product('SH-GALVN-14GA-48120'), pg_temp.coil('BC-26-100088'), NULL, NULL),
('24af7cfb-1500-4889-81aa-687ccc4e88c8', '98df20c2-e1bf-4dbf-a3db-25b9dbb9f570', 2, pg_temp.acct('1200'), 0, 2211.24, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('SH-GALVN-14GA-48120'), pg_temp.coil('BC-26-100088'), NULL, NULL),
('65666290-160d-401d-80c5-1d80f567cd76', '254ca3d6-03c0-4fa2-86ab-1e0070cf14ff', 1, pg_temp.acct('5000'), 2498.57, 0, pg_temp.loc('BC'), 'METALS', '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, pg_temp.product('PL-AR400-1000-96240'), pg_temp.coil('BC-26-100040'), NULL, NULL),
('da8464a0-0f0c-49ea-b7f9-e4a8cc63d0c5', '254ca3d6-03c0-4fa2-86ab-1e0070cf14ff', 2, pg_temp.acct('1200'), 0, 2498.57, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('PL-AR400-1000-96240'), pg_temp.coil('BC-26-100040'), NULL, NULL),
('500a5b8a-cb53-494b-806d-02bb5812ed4b', 'eff718e8-75f9-4a49-8d81-ca71fa0581a0', 1, pg_temp.acct('1100'), 6418.95, 0, pg_temp.loc('BC'), NULL, '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, NULL, NULL, NULL, NULL),
('eb1cbe30-6e05-42a0-bb8d-ac3937995c84', 'eff718e8-75f9-4a49-8d81-ca71fa0581a0', 2, pg_temp.acct('4000'), 0, 3026.8, pg_temp.loc('BC'), 'METALS', '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, pg_temp.product('SH-GALVN-14GA-48120'), NULL, NULL, NULL),
('4aa45be3-f9d4-4b44-a871-bca0c2b9b73a', 'eff718e8-75f9-4a49-8d81-ca71fa0581a0', 3, pg_temp.acct('4000'), 0, 3392.15, pg_temp.loc('BC'), 'METALS', '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, pg_temp.product('PL-AR400-1000-96240'), NULL, NULL, NULL),
('8f5648a4-5933-48a4-8c41-304d299be940', 'f38e7bd3-dd6f-401e-8dce-f800fc55263c', 1, pg_temp.acct('1200'), 1463.14, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-1500-60120'), 'f4ad403a-8b36-48d5-b6ad-0bfcc193c8d3', NULL, NULL),
('1716d618-0a15-4afb-bd7f-6f506c4877b9', 'f38e7bd3-dd6f-401e-8dce-f800fc55263c', 2, pg_temp.acct('2000'), 0, 1463.14, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('CLIFFS-BURNS-HARBOR'), pg_temp.product('PL-A36-1500-60120'), 'f4ad403a-8b36-48d5-b6ad-0bfcc193c8d3', NULL, NULL),
('74322928-5130-4b61-bc34-b087861dde07', '87ab7739-8f61-45cd-92ea-80eb2eb8430b', 1, pg_temp.acct('1200'), 1463.14, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-1500-60120'), 'deac3574-edfd-41e3-9295-cc1417551eb0', NULL, NULL),
('5d2ce062-467d-4522-9dcd-3c069979817c', '87ab7739-8f61-45cd-92ea-80eb2eb8430b', 2, pg_temp.acct('2000'), 0, 1463.14, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('CLIFFS-BURNS-HARBOR'), pg_temp.product('PL-A36-1500-60120'), 'deac3574-edfd-41e3-9295-cc1417551eb0', NULL, NULL),
('f82236f0-51e2-48a3-8dc9-e533c0bf45ef', '024211cb-2166-410b-9c1a-944e38a37738', 1, pg_temp.acct('1200'), 1463.14, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-1500-60120'), 'd18009ed-63dc-43b6-8823-9fe40533ce6f', NULL, NULL),
('52c1276b-1366-44a6-83d1-254614cec895', '024211cb-2166-410b-9c1a-944e38a37738', 2, pg_temp.acct('2000'), 0, 1463.14, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('CLIFFS-BURNS-HARBOR'), pg_temp.product('PL-A36-1500-60120'), 'd18009ed-63dc-43b6-8823-9fe40533ce6f', NULL, NULL),
('4f43a2c0-ec82-45ca-ad8a-8ef6774fedb6', '34fdbb02-b15f-48a7-bb25-7985bffdce45', 1, pg_temp.acct('1200'), 3144.72, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A516-70-0750-96240'), '2756c690-0b67-4100-97bd-e88b2c9a6148', NULL, NULL),
('d379ec5e-e209-4c5f-bf45-1f0c408aa149', '34fdbb02-b15f-48a7-bb25-7985bffdce45', 2, pg_temp.acct('2000'), 0, 3144.72, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('CLIFFS-BURNS-HARBOR'), pg_temp.product('PL-A516-70-0750-96240'), '2756c690-0b67-4100-97bd-e88b2c9a6148', NULL, NULL),
('848c0dec-17f2-417d-8a63-8489f47052e8', '5caf200e-7566-4de8-a55f-f91441f0562c', 1, pg_temp.acct('1200'), 3144.72, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A516-70-0750-96240'), '5dea8321-7297-4736-8768-b402b117bb64', NULL, NULL),
('ca33b1db-a507-44e4-8f3d-80b75c251bbe', '5caf200e-7566-4de8-a55f-f91441f0562c', 2, pg_temp.acct('2000'), 0, 3144.72, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('CLIFFS-BURNS-HARBOR'), pg_temp.product('PL-A516-70-0750-96240'), '5dea8321-7297-4736-8768-b402b117bb64', NULL, NULL),
('fec37a97-8712-4236-8331-927b4a450e9f', '36bac912-7bcb-4ef9-a221-d572145f5f4b', 1, pg_temp.acct('1200'), 3144.72, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A516-70-0750-96240'), 'bec594e2-4440-4cf9-9adb-06d04baf3eea', NULL, NULL),
('85204fed-e00e-440d-8958-1ece3ecbcbe8', '36bac912-7bcb-4ef9-a221-d572145f5f4b', 2, pg_temp.acct('2000'), 0, 3144.72, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('CLIFFS-BURNS-HARBOR'), pg_temp.product('PL-A516-70-0750-96240'), 'bec594e2-4440-4cf9-9adb-06d04baf3eea', NULL, NULL),
('3f399bf5-ad42-4986-be14-5946d8a24d2f', 'f9bb38cf-ecf8-4698-80e9-9eeba2fe8df7', 1, pg_temp.acct('1200'), 3144.72, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A516-70-0750-96240'), 'b0321804-8b8a-44b7-94b6-9fc2e84657d1', NULL, NULL),
('e4b207e2-1841-4c2f-af66-226954793998', 'f9bb38cf-ecf8-4698-80e9-9eeba2fe8df7', 2, pg_temp.acct('2000'), 0, 3144.72, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('CLIFFS-BURNS-HARBOR'), pg_temp.product('PL-A516-70-0750-96240'), 'b0321804-8b8a-44b7-94b6-9fc2e84657d1', NULL, NULL),
('d2383053-dd2c-4401-afe4-274610331c75', '592d4eec-7ea7-464d-855a-1df81de14a0b', 1, pg_temp.acct('1200'), 2801.51, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A516-70-1000-96240'), '017792ec-6345-4cbc-9dbc-84ac5e37b478', NULL, NULL),
('7aecfc6a-8e91-4aa0-ac80-e9343c24f4a9', '592d4eec-7ea7-464d-855a-1df81de14a0b', 2, pg_temp.acct('2000'), 0, 2801.51, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('CLIFFS-BURNS-HARBOR'), pg_temp.product('PL-A516-70-1000-96240'), '017792ec-6345-4cbc-9dbc-84ac5e37b478', NULL, NULL),
('70de00a7-00e9-4e5c-af36-ab2d30bbeddf', '6687447e-ae09-46dd-8e70-e44b855d991f', 1, pg_temp.acct('1200'), 2801.51, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A516-70-1000-96240'), 'a595b15c-380f-4398-a1c5-404dd58cf974', NULL, NULL),
('c6fb466b-6e9f-435c-8499-f544c560d9bb', '6687447e-ae09-46dd-8e70-e44b855d991f', 2, pg_temp.acct('2000'), 0, 2801.51, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('CLIFFS-BURNS-HARBOR'), pg_temp.product('PL-A516-70-1000-96240'), 'a595b15c-380f-4398-a1c5-404dd58cf974', NULL, NULL),
('ab18a6c3-8df8-4244-a813-cc88e2286215', '16af5749-786c-4753-b832-82c351f77022', 1, pg_temp.acct('1200'), 2801.51, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A516-70-1000-96240'), '5e81942d-e3bc-41b3-8a62-3e857f0b014d', NULL, NULL),
('30818dd4-4998-464e-9840-b9f480e57c5a', '16af5749-786c-4753-b832-82c351f77022', 2, pg_temp.acct('2000'), 0, 2801.51, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('CLIFFS-BURNS-HARBOR'), pg_temp.product('PL-A516-70-1000-96240'), '5e81942d-e3bc-41b3-8a62-3e857f0b014d', NULL, NULL),
('712f008a-bee1-42ba-8c36-420934f4fe35', 'c65c53d5-0baf-4817-b240-b308d54e9c19', 1, pg_temp.acct('5000'), 333.37, 0, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('AL6061-PL-0500-4896'), pg_temp.coil('PV-26-100386'), NULL, NULL),
('277c9c3d-7236-401b-8fa6-94f01545f3bb', 'c65c53d5-0baf-4817-b240-b308d54e9c19', 2, pg_temp.acct('1200'), 0, 333.37, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('AL6061-PL-0500-4896'), pg_temp.coil('PV-26-100386'), NULL, NULL),
('4e3a7d55-88fa-4f3a-82ce-3fe958e4c943', '77507345-52e8-47e6-9a5b-5098e82f4b79', 1, pg_temp.acct('5000'), 46.74, 0, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('TS-A500-B-2000X2000X0188'), pg_temp.coil('PV-26-100196'), NULL, NULL),
('134be594-1705-4371-b1d4-1337d778b666', '77507345-52e8-47e6-9a5b-5098e82f4b79', 2, pg_temp.acct('1200'), 0, 46.74, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-B-2000X2000X0188'), pg_temp.coil('PV-26-100196'), NULL, NULL),
('0593ef2e-2112-4a64-a66c-e3293e2dc273', '5a111eac-5759-41f2-b3fd-12f14e18f768', 1, pg_temp.acct('1100'), 568.13, 0, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, NULL, NULL),
('d07f5af4-f9cf-4b5a-825c-3e8ed0c0c409', '5a111eac-5759-41f2-b3fd-12f14e18f768', 2, pg_temp.acct('4000'), 0, 469.31, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('AL6061-PL-0500-4896'), NULL, NULL, NULL),
('4fb4827a-0129-400c-8935-b1c0b72a9b8f', '5a111eac-5759-41f2-b3fd-12f14e18f768', 3, pg_temp.acct('4000'), 0, 66.66, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('TS-A500-B-2000X2000X0188'), NULL, NULL, NULL),
('06546d8e-5e8c-4116-be9c-cfc9c34f0591', '5a111eac-5759-41f2-b3fd-12f14e18f768', 4, pg_temp.acct('2100'), 0, 32.16, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, 'MI', NULL),
('16bbda53-4730-4f34-ae5b-6020f03fe7f2', 'e2822b1f-e6e1-41ce-8a62-80843b4b46fb', 1, pg_temp.acct('5000'), 34.12, 0, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('AN-A36-6000X4000X0375'), pg_temp.coil('CT-26-100251'), NULL, NULL),
('59708c75-ade5-40b0-9689-31fda73159fb', 'e2822b1f-e6e1-41ce-8a62-80843b4b46fb', 2, pg_temp.acct('1200'), 0, 34.12, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('AN-A36-6000X4000X0375'), pg_temp.coil('CT-26-100251'), NULL, NULL),
('6d394664-0cba-4d5d-be5e-9fbf9379fe87', '797419ea-5ebd-4356-9fe8-5bc12bdc599e', 1, pg_temp.acct('5000'), 145.49, 0, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('TS-A500-B-4000X4000X0375'), pg_temp.coil('CT-26-100292'), NULL, NULL),
('48d3c032-e82f-4fd9-b297-6f11149bb001', '797419ea-5ebd-4356-9fe8-5bc12bdc599e', 2, pg_temp.acct('1200'), 0, 145.49, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-B-4000X4000X0375'), pg_temp.coil('CT-26-100292'), NULL, NULL),
('02d9173f-711a-4f28-9c9c-8fc191c94ba5', '43261cdf-7cef-4497-8927-4ba84c8f092e', 1, pg_temp.acct('1100'), 272.11, 0, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, NULL, NULL),
('b27a7b23-fd4b-48d4-9a84-3b5950c7cf81', '43261cdf-7cef-4497-8927-4ba84c8f092e', 2, pg_temp.acct('4000'), 0, 47.62, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('AN-A36-6000X4000X0375'), NULL, NULL, NULL),
('60ede9b2-94f7-44f6-b669-5b034830927e', '43261cdf-7cef-4497-8927-4ba84c8f092e', 3, pg_temp.acct('4000'), 0, 209.09, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('TS-A500-B-4000X4000X0375'), NULL, NULL, NULL),
('b5468482-b026-4e9b-afeb-25e498359604', '43261cdf-7cef-4497-8927-4ba84c8f092e', 4, pg_temp.acct('2100'), 0, 15.4, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, 'MI', NULL),
('628364a9-10ec-49e0-878c-c7eb7957ff15', 'de0c3e54-abc1-474b-80e5-927f0303a5c7', 1, pg_temp.acct('5000'), 254.55, 0, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('WF-A992-W12X22'), pg_temp.coil('L2-26-100294'), NULL, NULL),
('6f174033-dbc3-48bc-bf16-8e1833835c4f', 'de0c3e54-abc1-474b-80e5-927f0303a5c7', 2, pg_temp.acct('1200'), 0, 254.55, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('WF-A992-W12X22'), pg_temp.coil('L2-26-100294'), NULL, NULL),
('7f865820-88d6-4c95-9756-ac97dddcc5a1', 'be0c0e6c-c9b4-4610-b313-0aead7a396f0', 1, pg_temp.acct('5000'), 195.96, 0, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('PL-A36-0875-4896'), pg_temp.coil('L2-25-100014'), NULL, NULL),
('92608216-fe54-492b-8edc-e5caca9e94c9', 'be0c0e6c-c9b4-4610-b313-0aead7a396f0', 2, pg_temp.acct('1200'), 0, 195.96, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0875-4896'), pg_temp.coil('L2-25-100014'), NULL, NULL),
('39706c38-7d41-4e71-aa36-d99245c3ece8', '43a9a1fc-9512-4894-8e35-9814cbcfaf0c', 1, pg_temp.acct('1100'), 642.82, 0, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('3b10879d-1786-4c6a-9c74-bf752eb2cb97', '43a9a1fc-9512-4894-8e35-9814cbcfaf0c', 2, pg_temp.acct('4000'), 0, 366.54, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('WF-A992-W12X22'), NULL, NULL, NULL),
('b1f23d2d-a2fe-47e8-82b1-d7e1d2551e23', '43a9a1fc-9512-4894-8e35-9814cbcfaf0c', 3, pg_temp.acct('4000'), 0, 276.28, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('PL-A36-0875-4896'), NULL, NULL, NULL),
('e28ae2c4-78f7-4d62-8508-23496472ae01', '1318ae16-2237-4c62-b87d-163509d38c7d', 1, pg_temp.acct('5000'), 476.75, 0, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('AL6061-PL-0750-48144'), pg_temp.coil('JX-26-100493'), NULL, NULL),
('c2bdccc2-a850-44e4-a561-ac0035d1c873', '1318ae16-2237-4c62-b87d-163509d38c7d', 2, pg_temp.acct('1200'), 0, 476.75, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('AL6061-PL-0750-48144'), pg_temp.coil('JX-26-100493'), NULL, NULL),
('45f20709-f4af-4550-a90e-9854741a846d', '5fbe619b-d060-4f76-be09-d91b1a166a5d', 1, pg_temp.acct('1100'), 648.72, 0, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('f925b227-0e32-4252-8cf5-1c240cd5eb33', '5fbe619b-d060-4f76-be09-d91b1a166a5d', 2, pg_temp.acct('4000'), 0, 648.72, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('AL6061-PL-0750-48144'), NULL, NULL, NULL),
('30b2c37c-0900-4902-8acf-c77ab7deeaf9', 'd9a360df-2488-4dda-b025-03f853634828', 1, pg_temp.acct('5000'), 786.59, 0, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('SH-GALV-18GA-48120'), pg_temp.coil('BC-26-100081'), NULL, NULL),
('83d0dfcd-8b14-4786-9973-398c88c23652', 'd9a360df-2488-4dda-b025-03f853634828', 2, pg_temp.acct('1200'), 0, 786.59, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('SH-GALV-18GA-48120'), pg_temp.coil('BC-26-100081'), NULL, NULL),
('13fd7b57-ba05-4eed-a97a-2abcc6b17394', '4404791d-7dc4-40e4-8521-63ac095f0168', 1, pg_temp.acct('1100'), 1078.46, 0, pg_temp.loc('BC'), NULL, 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, NULL, NULL, NULL, NULL),
('34a690e4-14ad-4c47-b1b3-a1c4511d464d', '4404791d-7dc4-40e4-8521-63ac095f0168', 2, pg_temp.acct('4000'), 0, 1078.46, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('SH-GALV-18GA-48120'), NULL, NULL, NULL),
('5df45150-ad39-4d3d-8d2b-fc91597c88a5', '44afbc7b-67eb-4e3b-8124-19ca8e8c0495', 1, pg_temp.acct('5000'), 682.31, 0, pg_temp.loc('CT'), 'METALS', '9cd306b9-149e-41d9-bdc3-30a89600eab7', NULL, pg_temp.product('PL-A36-1000-96288'), pg_temp.coil('CT-26-100042'), NULL, NULL),
('4c11cdac-ed73-450e-922c-da7f392f3c9a', '44afbc7b-67eb-4e3b-8124-19ca8e8c0495', 2, pg_temp.acct('1200'), 0, 682.31, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-1000-96288'), pg_temp.coil('CT-26-100042'), NULL, NULL),
('29db895f-7549-402f-a68c-cce7567b8c95', '05ef62bc-b999-4647-a241-745b785c7a40', 1, pg_temp.acct('5000'), 21.19, 0, pg_temp.loc('CT'), 'METALS', '9cd306b9-149e-41d9-bdc3-30a89600eab7', NULL, pg_temp.product('FL-A36HR-0500X3000'), pg_temp.coil('CT-26-100209'), NULL, NULL),
('7143858d-f092-4d8c-98d3-89e8a5bac822', '05ef62bc-b999-4647-a241-745b785c7a40', 2, pg_temp.acct('1200'), 0, 21.19, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('FL-A36HR-0500X3000'), pg_temp.coil('CT-26-100209'), NULL, NULL),
('5e25599e-c24a-475c-8ac6-5e15720bd68f', '5a2b8e17-1a7b-4f48-86c5-75f82ddcabb4', 1, pg_temp.acct('1100'), 1109.53, 0, pg_temp.loc('CT'), NULL, '9cd306b9-149e-41d9-bdc3-30a89600eab7', NULL, NULL, NULL, NULL, NULL),
('16588e9c-a60a-4a74-89bc-916332168e46', '5a2b8e17-1a7b-4f48-86c5-75f82ddcabb4', 2, pg_temp.acct('4000'), 0, 1014.28, pg_temp.loc('CT'), 'METALS', '9cd306b9-149e-41d9-bdc3-30a89600eab7', NULL, pg_temp.product('PL-A36-1000-96288'), NULL, NULL, NULL),
('9dacc00f-ee5e-4323-8e94-0c3be41c89e5', '5a2b8e17-1a7b-4f48-86c5-75f82ddcabb4', 3, pg_temp.acct('4000'), 0, 32.45, pg_temp.loc('CT'), 'METALS', '9cd306b9-149e-41d9-bdc3-30a89600eab7', NULL, pg_temp.product('FL-A36HR-0500X3000'), NULL, NULL, NULL),
('ec9db567-4ac4-4b3a-a5e2-adfb9774ab5d', '5a2b8e17-1a7b-4f48-86c5-75f82ddcabb4', 4, pg_temp.acct('2100'), 0, 62.8, pg_temp.loc('CT'), NULL, '9cd306b9-149e-41d9-bdc3-30a89600eab7', NULL, NULL, NULL, 'MI', NULL),
('1ee97364-1deb-4aa7-a011-d5c42b26405f', '83193c83-cb4e-4e33-aa3c-d87a0cf473b2', 1, pg_temp.acct('1200'), 72.75, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-B-4000X4000X0375'), pg_temp.coil('CT-26-100292'), NULL, NULL),
('6f38268c-e9ed-4422-83c5-d1ad2cb7e439', '83193c83-cb4e-4e33-aa3c-d87a0cf473b2', 2, pg_temp.acct('5000'), 0, 72.75, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('TS-A500-B-4000X4000X0375'), pg_temp.coil('CT-26-100292'), NULL, NULL),
('9bac910d-5c6b-4463-8b43-13c2195b5de2', 'e970cfcb-2a45-463c-a450-67660e140464', 1, pg_temp.acct('4300'), 104.55, 0, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('TS-A500-B-4000X4000X0375'), NULL, NULL, NULL),
('3f9e610f-283c-49a8-b2c8-907d2d80165c', 'e970cfcb-2a45-463c-a450-67660e140464', 2, pg_temp.acct('2100'), 6.27, 0, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, 'MI', NULL),
('3f63974f-3466-447f-b971-cb5878871fa8', 'e970cfcb-2a45-463c-a450-67660e140464', 3, pg_temp.acct('1100'), 0, 110.82, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, NULL, NULL),
('0e1f2522-47db-4acd-b7c5-81d18baecaf8', '5bcf4be4-58ad-4e32-95ff-ce2c4c0ead34', 1, pg_temp.acct('1200'), 407.12, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-C-6000X4000X0375'), 'bd9ed9dd-95b1-47b8-bc76-4ca578bdf956', NULL, NULL),
('25d48283-79af-4894-8104-a123985f34e6', '5bcf4be4-58ad-4e32-95ff-ce2c4c0ead34', 2, pg_temp.acct('2000'), 0, 407.12, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('ATLAS-TUBE'), pg_temp.product('TR-A500-C-6000X4000X0375'), 'bd9ed9dd-95b1-47b8-bc76-4ca578bdf956', NULL, NULL),
('845ace09-6cc9-4692-aedf-ff006daa5e19', 'fa2cbf14-a252-41bc-8cf6-0aafd1085fcc', 1, pg_temp.acct('1200'), 407.12, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-C-6000X4000X0375'), 'bf16d552-bbcc-454a-ab8d-728d755c325e', NULL, NULL),
('9a76540b-2786-4413-b815-8a754aa025ef', 'fa2cbf14-a252-41bc-8cf6-0aafd1085fcc', 2, pg_temp.acct('2000'), 0, 407.12, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('ATLAS-TUBE'), pg_temp.product('TR-A500-C-6000X4000X0375'), 'bf16d552-bbcc-454a-ab8d-728d755c325e', NULL, NULL),
('f3f373f4-b2cd-4cbb-8351-616b9580d8bf', '43c0789a-3311-4bd1-aa60-3564e768006d', 1, pg_temp.acct('1200'), 407.12, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-C-6000X4000X0375'), '1031aa31-a2e9-4590-a2be-c2fb9f24db5b', NULL, NULL),
('8d2c59b1-d7f4-4b8a-a9de-4cf4b675734f', '43c0789a-3311-4bd1-aa60-3564e768006d', 2, pg_temp.acct('2000'), 0, 407.12, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('ATLAS-TUBE'), pg_temp.product('TR-A500-C-6000X4000X0375'), '1031aa31-a2e9-4590-a2be-c2fb9f24db5b', NULL, NULL),
('801a4306-dcfe-4cd0-9a73-1d27a39a5873', '44dd0f97-2bf9-4c6a-a424-38ecebca3b03', 1, pg_temp.acct('1200'), 249.56, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-C-6000X6000X0188'), '9c1b8c75-8c5f-4a96-9498-666aeb4b31fb', NULL, NULL),
('291a614a-3667-471c-82e7-068208bc5dee', '44dd0f97-2bf9-4c6a-a424-38ecebca3b03', 2, pg_temp.acct('2000'), 0, 249.56, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('ATLAS-TUBE'), pg_temp.product('TS-A500-C-6000X6000X0188'), '9c1b8c75-8c5f-4a96-9498-666aeb4b31fb', NULL, NULL),
('bfdbe97f-8b88-4f7f-b120-03fe5080311a', '47eb6efc-3557-4ca9-9f0a-5414eeeb94f8', 1, pg_temp.acct('1200'), 249.56, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-C-6000X6000X0188'), '21e16a43-148f-47f9-9a89-ea3fff045e6a', NULL, NULL),
('6898dbbf-2f26-466d-87eb-79c342a85b22', '47eb6efc-3557-4ca9-9f0a-5414eeeb94f8', 2, pg_temp.acct('2000'), 0, 249.56, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('ATLAS-TUBE'), pg_temp.product('TS-A500-C-6000X6000X0188'), '21e16a43-148f-47f9-9a89-ea3fff045e6a', NULL, NULL),
('b60fed86-33d5-45b3-9bd7-b43f1dc9a48f', '3defbea0-33d0-4687-9acd-3a48e5161ae7', 1, pg_temp.acct('1200'), 249.56, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-C-6000X6000X0188'), '310726d9-423a-4da6-830d-e06e38fa9fc7', NULL, NULL),
('81b83c2c-b855-4ee4-8604-390f2e59e740', '3defbea0-33d0-4687-9acd-3a48e5161ae7', 2, pg_temp.acct('2000'), 0, 249.56, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('ATLAS-TUBE'), pg_temp.product('TS-A500-C-6000X6000X0188'), '310726d9-423a-4da6-830d-e06e38fa9fc7', NULL, NULL),
('2347d737-f86b-446f-9aa3-9b6e63223487', 'bccd013f-1ba1-4b75-b7d2-43a452c4ff1b', 1, pg_temp.acct('1200'), 301.6, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-B-4000X4000X0375'), '87fda111-00b6-4660-ba64-9b18199f5ba5', NULL, NULL),
('9a7bf2c8-9482-4c88-9dfb-faf1a153c7f5', 'bccd013f-1ba1-4b75-b7d2-43a452c4ff1b', 2, pg_temp.acct('2000'), 0, 301.6, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('ATLAS-TUBE'), pg_temp.product('TS-A500-B-4000X4000X0375'), '87fda111-00b6-4660-ba64-9b18199f5ba5', NULL, NULL),
('8533260e-4788-4913-9906-1d6d17d49257', 'b91514ed-f593-4696-96c7-67fd690c3b15', 1, pg_temp.acct('1200'), 301.6, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-B-4000X4000X0375'), '4ff441d6-fcea-48b3-bbf7-92ec2f7c0860', NULL, NULL),
('6301aa15-b113-42cf-926b-d76466a80f97', 'b91514ed-f593-4696-96c7-67fd690c3b15', 2, pg_temp.acct('2000'), 0, 301.6, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('ATLAS-TUBE'), pg_temp.product('TS-A500-B-4000X4000X0375'), '4ff441d6-fcea-48b3-bbf7-92ec2f7c0860', NULL, NULL),
('50eeaf7d-4f1a-4935-bcfc-b91a6d7015bb', '54394f24-925e-47bb-b770-c01064ee3251', 1, pg_temp.acct('1200'), 301.6, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-B-4000X4000X0375'), '265b3acd-154a-41e0-ac9e-c8896f86ad5f', NULL, NULL),
('8d1d96b5-21ab-4024-ac36-78b713797019', '54394f24-925e-47bb-b770-c01064ee3251', 2, pg_temp.acct('2000'), 0, 301.6, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('ATLAS-TUBE'), pg_temp.product('TS-A500-B-4000X4000X0375'), '265b3acd-154a-41e0-ac9e-c8896f86ad5f', NULL, NULL),
('2d9a1ec1-ada2-4138-b57f-ad069808d9a1', '62286caa-6f9d-413b-b65f-a6b89e90a344', 1, pg_temp.acct('1200'), 301.6, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-B-4000X4000X0375'), '09bb3593-4906-4fd2-9e50-1ed352614aab', NULL, NULL),
('5920fc64-3bb7-4f4a-8c36-61f84338ce9b', '62286caa-6f9d-413b-b65f-a6b89e90a344', 2, pg_temp.acct('2000'), 0, 301.6, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('ATLAS-TUBE'), pg_temp.product('TS-A500-B-4000X4000X0375'), '09bb3593-4906-4fd2-9e50-1ed352614aab', NULL, NULL),
('1852e5da-cc19-44a8-9c02-dede2c304017', '58658289-dcf3-4eaf-9636-adc650637236', 1, pg_temp.acct('5000'), 330.43, 0, pg_temp.loc('L2'), 'METALS', 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, pg_temp.product('RD-4140-HT-4000'), pg_temp.coil('L2-26-100194'), NULL, NULL),
('6708c7a4-f0d8-4c8b-b3c1-82a6bc7e6153', '58658289-dcf3-4eaf-9636-adc650637236', 2, pg_temp.acct('1200'), 0, 330.43, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('RD-4140-HT-4000'), pg_temp.coil('L2-26-100194'), NULL, NULL),
('518a1f20-75de-4552-b872-f510c3c6b368', '845bd096-c5ea-442a-a5a9-38a3694fd4c9', 1, pg_temp.acct('5000'), 774.49, 0, pg_temp.loc('L2'), 'METALS', 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, pg_temp.product('PL-A514-T1-1000-96240'), pg_temp.coil('L2-26-100042'), NULL, NULL),
('911f5567-e9f3-44c3-b7e0-7590027c4db0', '845bd096-c5ea-442a-a5a9-38a3694fd4c9', 2, pg_temp.acct('1200'), 0, 774.49, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('PL-A514-T1-1000-96240'), pg_temp.coil('L2-26-100042'), NULL, NULL),
('e9fcae0c-44c2-4a7b-a251-b1789afba7d5', 'c0686be8-2bec-4322-b495-9afac0fbe73f', 1, pg_temp.acct('1100'), 1659.98, 0, pg_temp.loc('L2'), NULL, 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, NULL, NULL, NULL, NULL),
('45bce46c-ffab-4030-beb8-e9bb6bf256d4', 'c0686be8-2bec-4322-b495-9afac0fbe73f', 2, pg_temp.acct('4000'), 0, 468.29, pg_temp.loc('L2'), 'METALS', 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, pg_temp.product('RD-4140-HT-4000'), NULL, NULL, NULL),
('f6984091-3c92-4671-b407-33935bc272b3', 'c0686be8-2bec-4322-b495-9afac0fbe73f', 3, pg_temp.acct('4000'), 0, 1097.73, pg_temp.loc('L2'), 'METALS', 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, pg_temp.product('PL-A514-T1-1000-96240'), NULL, NULL, NULL),
('0a81655f-9c07-4f66-a633-d504f94db31e', 'c0686be8-2bec-4322-b495-9afac0fbe73f', 4, pg_temp.acct('2100'), 0, 93.96, pg_temp.loc('L2'), NULL, 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, NULL, NULL, 'MI', NULL),
('c89efe97-b5ac-4607-a0cf-f079adfc22ff', '1ee74b8f-7443-4ceb-8628-c532a9146aa9', 1, pg_temp.acct('5000'), 441.05, 0, pg_temp.loc('PV'), 'METALS', '6215f657-97cc-43e8-9ecc-a5a62924556a', NULL, pg_temp.product('PL-A36-0750-60120'), pg_temp.coil('PV-26-100012'), NULL, NULL),
('cdb14b29-7a79-4ab7-b654-f7e3b4898303', '1ee74b8f-7443-4ceb-8628-c532a9146aa9', 2, pg_temp.acct('1200'), 0, 441.05, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0750-60120'), pg_temp.coil('PV-26-100012'), NULL, NULL),
('72944775-e677-453e-b555-48008aa43b49', '83eeb9df-8f6a-4b2c-a582-f885dcb2aeed', 1, pg_temp.acct('1100'), 645.07, 0, pg_temp.loc('PV'), NULL, '6215f657-97cc-43e8-9ecc-a5a62924556a', NULL, NULL, NULL, NULL, NULL),
('33ff864d-2a7c-46c2-b897-7bcf5217e121', '83eeb9df-8f6a-4b2c-a582-f885dcb2aeed', 2, pg_temp.acct('4000'), 0, 608.56, pg_temp.loc('PV'), 'METALS', '6215f657-97cc-43e8-9ecc-a5a62924556a', NULL, pg_temp.product('PL-A36-0750-60120'), NULL, NULL, NULL),
('25590e2c-36b9-4852-9b8e-9139a086d799', '83eeb9df-8f6a-4b2c-a582-f885dcb2aeed', 3, pg_temp.acct('2100'), 0, 36.51, pg_temp.loc('PV'), NULL, '6215f657-97cc-43e8-9ecc-a5a62924556a', NULL, NULL, NULL, 'MI', NULL),
('802fd55d-ee29-4ba0-b488-5e38dd90768c', '29fdf523-3b35-46ce-bb36-73ff6203b7bd', 1, pg_temp.acct('5000'), 471.71, 0, pg_temp.loc('JX'), 'METALS', '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, pg_temp.product('PL-A516-70-0750-96240'), '5dea8321-7297-4736-8768-b402b117bb64', NULL, NULL),
('77d00247-0689-4d13-9808-eb325411ff5e', '29fdf523-3b35-46ce-bb36-73ff6203b7bd', 2, pg_temp.acct('1200'), 0, 471.71, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A516-70-0750-96240'), '5dea8321-7297-4736-8768-b402b117bb64', NULL, NULL),
('14568a32-a31a-4545-8d2b-75393751c841', 'e99cb54b-4521-492b-8881-d209660f95d7', 1, pg_temp.acct('5000'), 102.42, 0, pg_temp.loc('JX'), 'METALS', '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, pg_temp.product('TS-A500-C-6000X6000X0188'), pg_temp.coil('JX-26-100285'), NULL, NULL),
('1fcf7267-383a-479d-9fdf-62322b795891', 'e99cb54b-4521-492b-8881-d209660f95d7', 2, pg_temp.acct('1200'), 0, 102.42, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-C-6000X6000X0188'), pg_temp.coil('JX-26-100285'), NULL, NULL),
('8eab9966-3448-47e5-9457-4938f48d7c7e', '878e837b-e592-4ce3-8ce8-a693999eb8da', 1, pg_temp.acct('1100'), 806.49, 0, pg_temp.loc('JX'), NULL, '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, NULL, NULL, NULL, NULL),
('da560956-8ece-429a-96a2-dcd37e01bc75', '878e837b-e592-4ce3-8ce8-a693999eb8da', 2, pg_temp.acct('4000'), 0, 649.6, pg_temp.loc('JX'), 'METALS', '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, pg_temp.product('PL-A516-70-0750-96240'), NULL, NULL, NULL),
('1b879202-fc47-4118-b2d1-51c954382afd', '878e837b-e592-4ce3-8ce8-a693999eb8da', 3, pg_temp.acct('4000'), 0, 156.89, pg_temp.loc('JX'), 'METALS', '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, pg_temp.product('TS-A500-C-6000X6000X0188'), NULL, NULL, NULL),
('4732b925-16c6-4a24-9e0a-b3c66fb1a09f', '1c36a167-2de4-480e-a5f6-5d49be0f1763', 1, pg_temp.acct('5000'), 1337.28, 0, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('PL-A36-1500-96240'), pg_temp.coil('L2-26-100021'), NULL, NULL),
('f01cdd2b-f1af-4bdc-a40b-96140972f6fb', '1c36a167-2de4-480e-a5f6-5d49be0f1763', 2, pg_temp.acct('1200'), 0, 1337.28, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-1500-96240'), pg_temp.coil('L2-26-100021'), NULL, NULL),
('da73d99a-401e-42df-88e6-7f93b6104418', '8ebcb220-281f-4bed-98cb-8b8d17e749c3', 1, pg_temp.acct('5000'), 35.1, 0, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('RD-1018-1500'), pg_temp.coil('L2-26-100115'), NULL, NULL),
('dabb37c6-acbc-4518-ac90-643746e57b29', '8ebcb220-281f-4bed-98cb-8b8d17e749c3', 2, pg_temp.acct('1200'), 0, 35.1, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('RD-1018-1500'), pg_temp.coil('L2-26-100115'), NULL, NULL),
('8fda2733-1a30-4415-8529-d06c3bbfa874', 'dbeb1492-ac7e-4471-9238-e0a56767802f', 1, pg_temp.acct('1100'), 1868.55, 0, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('0b0ed803-76f4-45e2-832e-fd8894230807', 'dbeb1492-ac7e-4471-9238-e0a56767802f', 2, pg_temp.acct('4000'), 0, 1822.14, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('PL-A36-1500-96240'), NULL, NULL, NULL),
('686bd9a3-cee2-473b-b28f-63737904beac', 'dbeb1492-ac7e-4471-9238-e0a56767802f', 3, pg_temp.acct('4000'), 0, 46.41, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('RD-1018-1500'), NULL, NULL, NULL),
('0425bf31-fa25-4fcf-98d6-71e7dd7bfe3b', '3db94cef-a0bd-4f6c-9ee2-01447ba7d45c', 1, pg_temp.acct('1000'), 86.58, 0, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('dbfba00f-dbea-4375-a7c4-a2f1e4a1d5d9', '3db94cef-a0bd-4f6c-9ee2-01447ba7d45c', 2, pg_temp.acct('1100'), 0, 86.58, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('28b15c4b-ce43-4599-8d36-bc248ee6eaa7', '56f21c91-2738-419e-86b1-06a4e1d6e717', 1, pg_temp.acct('5000'), 410.62, 0, pg_temp.loc('BC'), 'METALS', '0adb2f59-cfa9-41f4-b7a0-5aa40a77823e', NULL, pg_temp.product('PL-A36-1750-60120'), pg_temp.coil('BC-26-100025'), NULL, NULL),
('2e106741-ea60-4479-8286-c9793ee02860', '56f21c91-2738-419e-86b1-06a4e1d6e717', 2, pg_temp.acct('1200'), 0, 410.62, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-1750-60120'), pg_temp.coil('BC-26-100025'), NULL, NULL),
('d46aa3bb-0c14-4060-bbad-96409b48904f', 'f8a21e12-1645-46b0-898d-d17696defcb0', 1, pg_temp.acct('5000'), 276.36, 0, pg_temp.loc('BC'), 'METALS', '0adb2f59-cfa9-41f4-b7a0-5aa40a77823e', NULL, pg_temp.product('CH-A36-C12X25'), pg_temp.coil('BC-26-100161'), NULL, NULL),
('a23f0811-cba3-47d7-98af-33a57ea7c7a1', 'f8a21e12-1645-46b0-898d-d17696defcb0', 2, pg_temp.acct('1200'), 0, 276.36, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('CH-A36-C12X25'), pg_temp.coil('BC-26-100161'), NULL, NULL),
('33f4551c-33e8-410f-b536-7e42cf0ac0f7', '3822fe31-74e4-43c9-b644-0f1e68b30cac', 1, pg_temp.acct('1100'), 1049.97, 0, pg_temp.loc('BC'), NULL, '0adb2f59-cfa9-41f4-b7a0-5aa40a77823e', NULL, NULL, NULL, NULL, NULL),
('124736b1-d4e0-4ab1-9866-af3cc978fb45', '3822fe31-74e4-43c9-b644-0f1e68b30cac', 2, pg_temp.acct('4000'), 0, 574.08, pg_temp.loc('BC'), 'METALS', '0adb2f59-cfa9-41f4-b7a0-5aa40a77823e', NULL, pg_temp.product('PL-A36-1750-60120'), NULL, NULL, NULL),
('8c775a19-b83f-4f9e-97b7-c62954048542', '3822fe31-74e4-43c9-b644-0f1e68b30cac', 3, pg_temp.acct('4000'), 0, 416.46, pg_temp.loc('BC'), 'METALS', '0adb2f59-cfa9-41f4-b7a0-5aa40a77823e', NULL, pg_temp.product('CH-A36-C12X25'), NULL, NULL, NULL),
('4ace8b7e-1c8e-48bc-bb6c-e09bed167565', '3822fe31-74e4-43c9-b644-0f1e68b30cac', 4, pg_temp.acct('2100'), 0, 59.43, pg_temp.loc('BC'), NULL, '0adb2f59-cfa9-41f4-b7a0-5aa40a77823e', NULL, NULL, NULL, 'MI', NULL),
('30a93420-4c1d-41d4-816c-bf6fb1fa0a65', '77cfe9a3-063b-43a6-8726-b57a02723615', 1, pg_temp.acct('5000'), 597.51, 0, pg_temp.loc('CT'), 'METALS', '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, pg_temp.product('PL-A36-1500-4896'), pg_temp.coil('CT-26-100048'), NULL, NULL),
('6828e897-b7bc-4a76-b372-1236b254e91c', '77cfe9a3-063b-43a6-8726-b57a02723615', 2, pg_temp.acct('1200'), 0, 597.51, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-1500-4896'), pg_temp.coil('CT-26-100048'), NULL, NULL),
('a38d27c2-53eb-49e1-8ac7-e4ce06ede95a', '878def86-06e8-4629-98fa-af2a67579e19', 1, pg_temp.acct('1100'), 838, 0, pg_temp.loc('CT'), NULL, '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, NULL, NULL, NULL, NULL),
('cc2b3908-99ed-460c-a971-93a3f963cd46', '878def86-06e8-4629-98fa-af2a67579e19', 2, pg_temp.acct('4000'), 0, 838, pg_temp.loc('CT'), 'METALS', '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, pg_temp.product('PL-A36-1500-4896'), NULL, NULL, NULL),
('0dec7347-c1a1-43eb-8500-fb31067f2423', 'f767aa6c-f0b5-454b-ad95-4aa5bc9a0153', 1, pg_temp.acct('1000'), 4003.86, 0, pg_temp.loc('BC'), NULL, '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, NULL, NULL, NULL, NULL),
('9a8e4630-75da-42c5-8b2c-99e7f28c6abe', 'f767aa6c-f0b5-454b-ad95-4aa5bc9a0153', 2, pg_temp.acct('1100'), 0, 4003.86, pg_temp.loc('BC'), NULL, '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, NULL, NULL, NULL, NULL),
('091d63bf-58f0-483b-a610-4db5f2850730', '06a15ba8-299e-435a-abdb-317dc1bc4ca1', 1, pg_temp.acct('5000'), 2926.98, 0, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('AL6061-SH-0032-4896'), pg_temp.coil('PV-26-100376'), NULL, NULL);
END IF; END $cb_ledger$;
$cb_body$;
  
  INSERT INTO "AppSetting" (key, value, "updatedAt") VALUES ('datapack.core-business.part-48', jsonb_build_object('loadedAt', now(), 'shiftDays', (SELECT n FROM cb_cfg), 'ledger', pg_temp.ledger_on(), 'generatedFor', '2026-11-30', 'rows', 7283), now());
END $cb_pack$;

COMMIT;
