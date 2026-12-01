-- STEELWISE core business data pack, part 50 of 51. Run the parts in order.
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
  IF EXISTS (SELECT 1 FROM "AppSetting" WHERE key IN ('datapack.core-business.part-50', 'datapack.core-business')) THEN
    RAISE NOTICE 'The core business data pack is already loaded (%). Nothing was changed.', 'datapack.core-business.part-50';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "AppSetting" WHERE key = 'datapack.core-business.part-49') THEN RAISE EXCEPTION 'Run the parts in order: % has not been run yet. Nothing was changed.', 'datapack.core-business.part-49'; END IF;
  EXECUTE $cb_body$
DO $cb_ledger$ BEGIN IF pg_temp.ledger_on() THEN
INSERT INTO "JournalLine" ("id", "entryId", "lineNumber", "accountId", "debit", "credit", "locationId", "division", "customerId", "supplierId", "productId", "coilId", "jurisdiction", "memo") VALUES
('112670a3-46c4-4496-bc8c-bed9289eb1e1', '55889c65-2b7d-4613-85ad-5b413c5d1f95', 4, pg_temp.acct('1210'), 4589.1, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('SS304-CL-2B-26GA-48'), '5d6d36d8-c539-4bc9-95b6-681859f41953', NULL, NULL),
('e9eb95dc-3243-458d-9a1f-86e638153b44', '55889c65-2b7d-4613-85ad-5b413c5d1f95', 5, pg_temp.acct('5300'), 232.11, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('SS304-CL-2B-26GA-48'), pg_temp.coil('L2-26-100473'), NULL, NULL),
('8d7588c8-ed5a-413e-a1a4-8d978e5f91b5', '55889c65-2b7d-4613-85ad-5b413c5d1f95', 6, pg_temp.acct('1200'), 0, 18588.33, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('SS304-CL-2B-26GA-48'), pg_temp.coil('L2-26-100473'), NULL, NULL),
('878a3961-067d-40aa-81c0-6d15b3a2e088', 'd7a0242e-a461-4432-b040-ac3d0db0f876', 1, pg_temp.acct('1000'), 1659.98, 0, pg_temp.loc('L2'), NULL, 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, NULL, NULL, NULL, NULL),
('68f8ebe2-9d8b-48fb-8556-665a9dd78113', 'd7a0242e-a461-4432-b040-ac3d0db0f876', 2, pg_temp.acct('1100'), 0, 1659.98, pg_temp.loc('L2'), NULL, 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, NULL, NULL, NULL, NULL),
('ebf8a162-ddd1-43ba-9caf-323b42e26635', '0690e588-166d-45d5-b9d0-26a86c42c79f', 1, pg_temp.acct('5000'), 992.55, 0, pg_temp.loc('PV'), 'PLASTICS', 'e84f5ba4-e0c8-450c-be85-b17147c059b7', NULL, pg_temp.product('ACRYLIC-SH-BLK-0118-4896'), pg_temp.coil('PV-26-100493'), NULL, NULL),
('70cf1f1c-da9d-4fa6-ae84-32f0deec0cad', '0690e588-166d-45d5-b9d0-26a86c42c79f', 2, pg_temp.acct('1200'), 0, 992.55, pg_temp.loc('PV'), 'PLASTICS', NULL, NULL, pg_temp.product('ACRYLIC-SH-BLK-0118-4896'), pg_temp.coil('PV-26-100493'), NULL, NULL),
('61ce6a82-8179-4052-8cab-08c6120cfcf5', '61554af1-7d9d-4714-bb4c-c5c384a878c4', 1, pg_temp.acct('5000'), 1106.98, 0, pg_temp.loc('PV'), 'METALS', 'e84f5ba4-e0c8-450c-be85-b17147c059b7', NULL, pg_temp.product('AL6061-PL-0750-48144'), pg_temp.coil('PV-26-100389'), NULL, NULL),
('3a91ac1b-535d-4a82-a569-628ec88275cb', '61554af1-7d9d-4714-bb4c-c5c384a878c4', 2, pg_temp.acct('1200'), 0, 1106.98, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('AL6061-PL-0750-48144'), pg_temp.coil('PV-26-100389'), NULL, NULL),
('3cc54043-d981-45be-9ec2-0e15c4c2c7e3', 'e139c8a1-aac5-4a34-b634-9cabd3698302', 1, pg_temp.acct('1100'), 3418.93, 0, pg_temp.loc('PV'), NULL, 'e84f5ba4-e0c8-450c-be85-b17147c059b7', NULL, NULL, NULL, NULL, NULL),
('c2ff3043-853c-4795-9f49-9912c72fcf80', 'e139c8a1-aac5-4a34-b634-9cabd3698302', 2, pg_temp.acct('4000'), 0, 1529.75, pg_temp.loc('PV'), 'PLASTICS', 'e84f5ba4-e0c8-450c-be85-b17147c059b7', NULL, pg_temp.product('ACRYLIC-SH-BLK-0118-4896'), NULL, NULL, NULL),
('04d4736f-54b1-4152-9787-02af22cc68cb', 'e139c8a1-aac5-4a34-b634-9cabd3698302', 3, pg_temp.acct('4000'), 0, 1695.66, pg_temp.loc('PV'), 'METALS', 'e84f5ba4-e0c8-450c-be85-b17147c059b7', NULL, pg_temp.product('AL6061-PL-0750-48144'), NULL, NULL, NULL),
('aee2917c-16d0-4dba-af43-2f05c2498384', 'e139c8a1-aac5-4a34-b634-9cabd3698302', 4, pg_temp.acct('2100'), 0, 193.52, pg_temp.loc('PV'), NULL, 'e84f5ba4-e0c8-450c-be85-b17147c059b7', NULL, NULL, NULL, 'MI', NULL),
('5fdbff49-ba81-4e84-8a75-e49f1a497176', '2d1d5452-2f8d-4e90-b131-31761533880d', 1, pg_temp.acct('5000'), 70.93, 0, pg_temp.loc('L2'), 'METALS', '3f056288-d052-438b-8161-8216fae3e73b', NULL, pg_temp.product('DOM-3000X0250'), pg_temp.coil('L2-26-100401'), NULL, NULL),
('87b50c7e-a4af-47be-8639-881424bb46c4', '2d1d5452-2f8d-4e90-b131-31761533880d', 2, pg_temp.acct('1200'), 0, 70.93, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('DOM-3000X0250'), pg_temp.coil('L2-26-100401'), NULL, NULL),
('cf79ecc4-0b3b-4074-960c-6a4ff0f8308e', 'a1a86e3c-0561-4c35-b054-002482026c5a', 1, pg_temp.acct('1100'), 99.04, 0, pg_temp.loc('L2'), NULL, '3f056288-d052-438b-8161-8216fae3e73b', NULL, NULL, NULL, NULL, NULL),
('35eb3628-934a-4c4a-b457-6906677350af', 'a1a86e3c-0561-4c35-b054-002482026c5a', 2, pg_temp.acct('4000'), 0, 99.04, pg_temp.loc('L2'), 'METALS', '3f056288-d052-438b-8161-8216fae3e73b', NULL, pg_temp.product('DOM-3000X0250'), NULL, NULL, NULL),
('60586bca-c00d-4cef-967f-fae75f7a20e9', '2abd016f-694c-4655-b1c9-fc5485d68a89', 1, pg_temp.acct('1100'), 95.35, 0, pg_temp.loc('L2'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('bfd94faa-55f7-42a8-8f0d-d676b1fea1f5', '2abd016f-694c-4655-b1c9-fc5485d68a89', 2, pg_temp.acct('4000'), 0, 89.95, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0038'), NULL, NULL, NULL),
('139e4166-b34c-4468-afec-5a7bc0e6e5ba', '2abd016f-694c-4655-b1c9-fc5485d68a89', 3, pg_temp.acct('2100'), 0, 5.4, pg_temp.loc('L2'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, 'MI', NULL),
('f022bfa3-fb7b-4166-962a-ede65f2745a0', 'e69455d0-c3c2-4346-a41e-30577034251a', 1, pg_temp.acct('1000'), 95.35, 0, pg_temp.loc('L2'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('de30c3de-03a1-475e-a602-79fc7fa6c342', 'e69455d0-c3c2-4346-a41e-30577034251a', 2, pg_temp.acct('1100'), 0, 95.35, pg_temp.loc('L2'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('cc982a10-b4ef-4644-8698-525dbd385534', '089071c9-4e92-4e05-9959-4abe9068d164', 1, pg_temp.acct('5000'), 57.44, 0, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0038'), pg_temp.coil('L2-26-100936'), NULL, NULL),
('0622727e-937c-442d-817b-d6ca236bee82', '089071c9-4e92-4e05-9959-4abe9068d164', 2, pg_temp.acct('1200'), 0, 57.44, pg_temp.loc('L2'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0038'), pg_temp.coil('L2-26-100936'), NULL, NULL),
('578aae8e-303e-4eb0-89bc-1ccbab7866e5', 'fd9c42e3-c6f8-4d8f-9b28-d1ac1c8aa677', 1, pg_temp.acct('1100'), 324.32, 0, pg_temp.loc('L2'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('2bd9a263-d559-4537-bc71-c1c2c244caeb', 'fd9c42e3-c6f8-4d8f-9b28-d1ac1c8aa677', 2, pg_temp.acct('4000'), 0, 32.99, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0082'), NULL, NULL, NULL),
('fa8811d2-f0a4-4e29-bafe-a201ea948c97', 'fd9c42e3-c6f8-4d8f-9b28-d1ac1c8aa677', 3, pg_temp.acct('4000'), 0, 237, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0017'), NULL, NULL, NULL),
('c072cd79-02b3-430e-8089-4072eb21907c', 'fd9c42e3-c6f8-4d8f-9b28-d1ac1c8aa677', 4, pg_temp.acct('4000'), 0, 35.97, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0031'), NULL, NULL, NULL),
('a9b38b1c-bc9d-45ab-b80f-2976df8c3c21', 'fd9c42e3-c6f8-4d8f-9b28-d1ac1c8aa677', 5, pg_temp.acct('2100'), 0, 18.36, pg_temp.loc('L2'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, 'MI', NULL),
('fa9c983c-071a-49f4-819c-928e2930f586', 'a0e60dc7-35d2-4348-9283-69dda8714b33', 1, pg_temp.acct('1000'), 324.32, 0, pg_temp.loc('L2'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('8609af28-2485-4980-ad77-ffded0ae0fdb', 'a0e60dc7-35d2-4348-9283-69dda8714b33', 2, pg_temp.acct('1100'), 0, 324.32, pg_temp.loc('L2'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('87239f1c-7287-436a-aa25-03c5715b6a29', '1c25ae57-fa0d-4aa5-9089-7f82711278c7', 1, pg_temp.acct('5000'), 20.39, 0, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0082'), pg_temp.coil('L2-26-100965'), NULL, NULL),
('96973e14-1e0b-420f-8c50-e011b9d0e0dc', '1c25ae57-fa0d-4aa5-9089-7f82711278c7', 2, pg_temp.acct('1200'), 0, 20.39, pg_temp.loc('L2'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0082'), pg_temp.coil('L2-26-100965'), NULL, NULL),
('fdb35ad0-f0db-4988-b6f2-3dfb792648aa', '7c020eb7-cc7c-46d2-b75f-789bdfb11e99', 1, pg_temp.acct('5000'), 151.55, 0, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0017'), pg_temp.coil('L2-26-100922'), NULL, NULL),
('1ad836a6-5097-461a-b1a6-7371ca6234c6', '7c020eb7-cc7c-46d2-b75f-789bdfb11e99', 2, pg_temp.acct('1200'), 0, 151.55, pg_temp.loc('L2'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0017'), pg_temp.coil('L2-26-100922'), NULL, NULL),
('44388930-6158-40ee-b972-b22df28a5dfe', '309c8e2a-76d5-4a95-b26c-e6d7ce111e86', 1, pg_temp.acct('5000'), 23.37, 0, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0031'), pg_temp.coil('L2-26-100932'), NULL, NULL),
('a4afdbad-6771-4d5f-9d3a-b562548fffc3', '309c8e2a-76d5-4a95-b26c-e6d7ce111e86', 2, pg_temp.acct('1200'), 0, 23.37, pg_temp.loc('L2'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0031'), pg_temp.coil('L2-26-100932'), NULL, NULL),
('a157015c-7b53-490d-961e-f00f4faf3df5', '238c43bc-b801-499f-878c-b17711f54fcd', 1, pg_temp.acct('1000'), 1049.97, 0, pg_temp.loc('BC'), NULL, '0adb2f59-cfa9-41f4-b7a0-5aa40a77823e', NULL, NULL, NULL, NULL, NULL),
('6957fc5c-4d29-4cfc-a3b4-f45f4b0b2884', '238c43bc-b801-499f-878c-b17711f54fcd', 2, pg_temp.acct('1100'), 0, 1049.97, pg_temp.loc('BC'), NULL, '0adb2f59-cfa9-41f4-b7a0-5aa40a77823e', NULL, NULL, NULL, NULL, NULL),
('fd5b3395-37a4-4e75-9e7c-ee9256a2286b', '6ccefe83-e898-4a4d-b3bf-147bec3d3702', 1, pg_temp.acct('1100'), 122.86, 0, pg_temp.loc('L2'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('96ca5283-3fe3-4267-9ae7-508e3edb93c5', '6ccefe83-e898-4a4d-b3bf-147bec3d3702', 2, pg_temp.acct('4000'), 0, 49.95, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0080'), NULL, NULL, NULL),
('f7d14087-ee8f-46f0-a609-78abfbe72613', '6ccefe83-e898-4a4d-b3bf-147bec3d3702', 3, pg_temp.acct('4000'), 0, 11.99, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0077'), NULL, NULL, NULL),
('c2f9c0bd-6624-4a2f-bbc2-6ccf8859ed06', '6ccefe83-e898-4a4d-b3bf-147bec3d3702', 4, pg_temp.acct('4000'), 0, 53.97, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0038'), NULL, NULL, NULL),
('dcfd9ffa-89bb-4168-b3f6-9b89173e2426', '6ccefe83-e898-4a4d-b3bf-147bec3d3702', 5, pg_temp.acct('2100'), 0, 6.95, pg_temp.loc('L2'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, 'MI', NULL),
('523d1b24-7678-4aef-924d-bb1be98cb54e', 'b679b208-46b1-4cdd-badb-894b9dc6b093', 1, pg_temp.acct('1000'), 122.86, 0, pg_temp.loc('L2'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('aaf7ea24-d351-45cf-96d9-699bdb28fa37', 'b679b208-46b1-4cdd-badb-894b9dc6b093', 2, pg_temp.acct('1100'), 0, 122.86, pg_temp.loc('L2'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('52cb56bc-e256-4dee-9725-8426d42db5cd', '586c7487-e31c-4c05-85d1-c5b2f6492233', 1, pg_temp.acct('5000'), 31.83, 0, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0080'), pg_temp.coil('L2-26-100963'), NULL, NULL),
('3807ba7a-f35d-49be-b685-a3352565c6a1', '586c7487-e31c-4c05-85d1-c5b2f6492233', 2, pg_temp.acct('1200'), 0, 31.83, pg_temp.loc('L2'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0080'), pg_temp.coil('L2-26-100963'), NULL, NULL),
('168c5082-4088-4954-8b52-3b03b495d966', 'a6db0c91-d140-47ce-ac75-992111787ee0', 1, pg_temp.acct('5000'), 7.86, 0, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0077'), pg_temp.coil('L2-26-100962'), NULL, NULL),
('39a63ce5-dbaa-4672-b472-2855a3c39168', 'a6db0c91-d140-47ce-ac75-992111787ee0', 2, pg_temp.acct('1200'), 0, 7.86, pg_temp.loc('L2'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0077'), pg_temp.coil('L2-26-100962'), NULL, NULL),
('4b888afa-9305-490a-9e10-faff3048a670', '1af54daf-5c2c-4b1f-9427-51db3395c8c5', 1, pg_temp.acct('5000'), 34.46, 0, pg_temp.loc('L2'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0038'), pg_temp.coil('L2-26-100936'), NULL, NULL),
('052aed11-a334-40e6-a883-8c0c8fb6736e', '1af54daf-5c2c-4b1f-9427-51db3395c8c5', 2, pg_temp.acct('1200'), 0, 34.46, pg_temp.loc('L2'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0038'), pg_temp.coil('L2-26-100936'), NULL, NULL),
('6d758921-6dec-4e21-a7a8-698e3f071591', 'ac9cedf4-77f1-44b2-ba50-da5981dae600', 1, pg_temp.acct('1000'), 568.13, 0, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, NULL, NULL),
('fe984a9a-0edb-443b-8492-cece3cf2098a', 'ac9cedf4-77f1-44b2-ba50-da5981dae600', 2, pg_temp.acct('1100'), 0, 568.13, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, NULL, NULL),
('a457c022-79bb-4042-be09-4b8c56586bda', '1073bfc3-aed1-4c7e-b616-150e6e52f101', 1, pg_temp.acct('1100'), 69.03, 0, pg_temp.loc('L2'), NULL, 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, NULL, NULL, NULL, NULL),
('89903c87-df1f-441f-8825-488898897722', '1073bfc3-aed1-4c7e-b616-150e6e52f101', 2, pg_temp.acct('4000'), 0, 65.12, pg_temp.loc('L2'), 'SUPPLIES', 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, pg_temp.product('SUP-0086'), NULL, NULL, NULL),
('adc8341c-a78c-4740-8b09-1a4b7806ca32', '1073bfc3-aed1-4c7e-b616-150e6e52f101', 3, pg_temp.acct('2100'), 0, 3.91, pg_temp.loc('L2'), NULL, 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, NULL, NULL, 'MI', NULL),
('6ab0c621-2357-4759-a7d0-a9e2d400b476', 'dad06296-4db0-440d-8259-84df74c81389', 1, pg_temp.acct('1000'), 69.03, 0, pg_temp.loc('L2'), NULL, 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, NULL, NULL, NULL, NULL),
('fbc78894-0324-4552-9c62-f3eb5cf50292', 'dad06296-4db0-440d-8259-84df74c81389', 2, pg_temp.acct('1100'), 0, 69.03, pg_temp.loc('L2'), NULL, 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, NULL, NULL, NULL, NULL),
('627af725-0bbd-449e-9c03-5234a984cfb0', '2fd12fbd-cbf3-44e5-bdac-509afd904163', 1, pg_temp.acct('5000'), 48.84, 0, pg_temp.loc('L2'), 'SUPPLIES', 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, pg_temp.product('SUP-0086'), pg_temp.coil('L2-26-100968'), NULL, NULL),
('5acb92bd-69a8-4c77-a09c-edbcc28d0304', '2fd12fbd-cbf3-44e5-bdac-509afd904163', 2, pg_temp.acct('1200'), 0, 48.84, pg_temp.loc('L2'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0086'), pg_temp.coil('L2-26-100968'), NULL, NULL),
('b59e838c-ce8c-484d-a9b5-b1465c3ef82e', '2960e6f5-23ce-46fa-91ba-e16f73b6715b', 1, pg_temp.acct('1200'), 1843.41, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-3000-4896'), 'a21472f7-cda5-4294-92a7-52ddde5aa075', NULL, NULL),
('c1edd33c-ca9e-4d74-bb16-f128835d157f', '2960e6f5-23ce-46fa-91ba-e16f73b6715b', 2, pg_temp.acct('2000'), 0, 1843.41, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('PL-A36-3000-4896'), 'a21472f7-cda5-4294-92a7-52ddde5aa075', NULL, NULL),
('328a138b-4575-445e-a8db-1a4403d1764f', '73d08c19-7731-4258-a4ff-8f64235147e4', 1, pg_temp.acct('1200'), 1843.41, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-3000-4896'), 'df3aa68c-dcd6-465a-a663-30c68d8ba709', NULL, NULL),
('2d971434-e003-4329-bd5d-8c3cbfeae3e1', '73d08c19-7731-4258-a4ff-8f64235147e4', 2, pg_temp.acct('2000'), 0, 1843.41, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('PL-A36-3000-4896'), 'df3aa68c-dcd6-465a-a663-30c68d8ba709', NULL, NULL),
('934e79f6-fcce-4b95-adae-633a87f10fce', '6ceb0a8b-571e-4049-8323-abdec806a97f', 1, pg_temp.acct('1200'), 424.77, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0188-96288'), '76af6ed1-5588-4629-b5cd-89ebc03390e2', NULL, NULL),
('f813bc7f-9eea-4626-a39c-8420237e3bef', '6ceb0a8b-571e-4049-8323-abdec806a97f', 2, pg_temp.acct('2000'), 0, 424.77, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('PL-A36-0188-96288'), '76af6ed1-5588-4629-b5cd-89ebc03390e2', NULL, NULL),
('87a38770-6505-4040-8071-0cdc0bc51300', 'c0d7d301-3a8e-48be-9b0f-cbad20b308c9', 1, pg_temp.acct('1200'), 424.77, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0188-96288'), '2ac8e5a9-ea38-47ff-a36d-356985f8b3fc', NULL, NULL),
('7b47e03c-07f1-4084-957c-901b2c2ad587', 'c0d7d301-3a8e-48be-9b0f-cbad20b308c9', 2, pg_temp.acct('2000'), 0, 424.77, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('PL-A36-0188-96288'), '2ac8e5a9-ea38-47ff-a36d-356985f8b3fc', NULL, NULL),
('3171d1ea-49d0-4bea-bc90-ab652074f284', '6e1db492-bb33-4fd1-9fd7-c98ab15a0614', 1, pg_temp.acct('1200'), 1212.74, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-1000-96240'), '75aa5ede-8634-4f5a-b881-b59bbfe97f35', NULL, NULL),
('50b978b0-ba6a-4918-a573-70e20f653b2e', '6e1db492-bb33-4fd1-9fd7-c98ab15a0614', 2, pg_temp.acct('2000'), 0, 1212.74, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('PL-A36-1000-96240'), '75aa5ede-8634-4f5a-b881-b59bbfe97f35', NULL, NULL),
('4a47e286-c494-4ab2-91b3-79fd718a4a6f', '7c9575c5-5c90-4337-b827-45470eed4189', 1, pg_temp.acct('1200'), 1212.74, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-1000-96240'), '030e0444-5a38-4009-a82d-cd99feffd879', NULL, NULL),
('266366b8-789a-419d-b283-ae1be53f61dc', '7c9575c5-5c90-4337-b827-45470eed4189', 2, pg_temp.acct('2000'), 0, 1212.74, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('PL-A36-1000-96240'), '030e0444-5a38-4009-a82d-cd99feffd879', NULL, NULL),
('222c264a-08df-489b-b57c-2819fd44cd6e', '122f2eda-ed45-4809-a550-659d5e30d672', 1, pg_temp.acct('1200'), 1212.74, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-1000-96240'), 'abd9c925-9b8b-4e78-99ab-359c50b039bd', NULL, NULL),
('940ef86c-068e-443d-a552-fb7ecc451f18', '122f2eda-ed45-4809-a550-659d5e30d672', 2, pg_temp.acct('2000'), 0, 1212.74, pg_temp.loc('JX'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('PL-A36-1000-96240'), 'abd9c925-9b8b-4e78-99ab-359c50b039bd', NULL, NULL),
('c8f209c3-d66f-44d4-8c37-691d62a2e2e2', '157c11b7-ecab-4779-bc25-5804a39d0dab', 1, pg_temp.acct('5000'), 1042.38, 0, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('SH-HRPO-10GA-60120'), pg_temp.coil('BC-26-100042'), NULL, NULL),
('8e8df099-ca58-4d32-ba36-ce9258e9f95c', '157c11b7-ecab-4779-bc25-5804a39d0dab', 2, pg_temp.acct('1200'), 0, 1042.38, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('SH-HRPO-10GA-60120'), pg_temp.coil('BC-26-100042'), NULL, NULL),
('59f6604e-b629-4924-9e5f-aecc3cd80ae8', '671d71f6-435a-4634-9bc9-d24e5a472ef4', 1, pg_temp.acct('1100'), 1375.81, 0, pg_temp.loc('BC'), NULL, 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, NULL, NULL, NULL, NULL),
('67bbfb8d-d20f-4f7a-8ca9-b0da0d3fcaf7', '671d71f6-435a-4634-9bc9-d24e5a472ef4', 2, pg_temp.acct('4000'), 0, 1375.81, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('SH-HRPO-10GA-60120'), NULL, NULL, NULL),
('bd20859d-d7a1-4436-b3dd-4c369f3a84b8', '546b2f61-3780-467f-a263-70e3a848014e', 1, pg_temp.acct('5000'), 310.38, 0, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('TR-A500-C-8000X4000X0375'), pg_temp.coil('JX-26-100301'), NULL, NULL),
('848d87bb-bcff-44f9-9401-395d9e2e9bfa', '546b2f61-3780-467f-a263-70e3a848014e', 2, pg_temp.acct('1200'), 0, 310.38, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-C-8000X4000X0375'), pg_temp.coil('JX-26-100301'), NULL, NULL),
('d1fe14e6-e867-42ee-a03e-c8b781bbf3fb', '08428749-3440-4ab3-bd5c-5e2899064546', 1, pg_temp.acct('5000'), 1041.52, 0, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('AL7075-PL-0750-4896'), pg_temp.coil('JX-26-100509'), NULL, NULL),
('05a45a59-6184-48dc-b701-deb81ab1e10e', '08428749-3440-4ab3-bd5c-5e2899064546', 2, pg_temp.acct('1200'), 0, 1041.52, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('AL7075-PL-0750-4896'), pg_temp.coil('JX-26-100509'), NULL, NULL),
('a706da75-ff73-4a0d-ae28-4d5e9db97d4f', '9818cc85-7166-43e2-bd5c-69ee31093275', 1, pg_temp.acct('1100'), 1868.63, 0, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('757b07d0-04df-4b94-8a5b-144a31e3b1b8', '9818cc85-7166-43e2-bd5c-69ee31093275', 2, pg_temp.acct('4000'), 0, 410.69, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('TR-A500-C-8000X4000X0375'), NULL, NULL, NULL),
('506f5e10-a7d9-428a-99ec-e0455af03ce3', '9818cc85-7166-43e2-bd5c-69ee31093275', 3, pg_temp.acct('4000'), 0, 1457.94, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('AL7075-PL-0750-4896'), NULL, NULL, NULL),
('a471dcf4-3eb1-4320-a783-433150b8505b', '6934ad93-14b4-40d9-8cb6-9935e406f82a', 1, pg_temp.acct('1000'), 1109.53, 0, pg_temp.loc('CT'), NULL, '9cd306b9-149e-41d9-bdc3-30a89600eab7', NULL, NULL, NULL, NULL, NULL),
('fecd538b-5c8b-4bfb-84cc-1df61bf70390', '6934ad93-14b4-40d9-8cb6-9935e406f82a', 2, pg_temp.acct('1100'), 0, 1109.53, pg_temp.loc('CT'), NULL, '9cd306b9-149e-41d9-bdc3-30a89600eab7', NULL, NULL, NULL, NULL, NULL),
('eab351bf-cfd9-4da1-88cc-9229fd18b703', '6fc43884-86a0-4323-918c-1cf3fc77425b', 1, pg_temp.acct('1300'), 3565.13, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('AL5052-SH-0090-4896'), pg_temp.coil('L2-26-100571'), NULL, NULL),
('25a6a32b-ec39-4b02-ab35-d41414197487', '6fc43884-86a0-4323-918c-1cf3fc77425b', 2, pg_temp.acct('1200'), 0, 3565.13, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('AL5052-SH-0090-4896'), pg_temp.coil('L2-26-100571'), NULL, NULL),
('108b50b9-a205-4c81-8ce6-001708ee39d8', 'c842706d-df00-447e-8799-a832655d800d', 1, pg_temp.acct('1300'), 2925.4, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('AL3003-TP-0125-48144'), pg_temp.coil('L2-26-100599'), NULL, NULL),
('ba366900-a4dd-42a9-a5bd-e52eb99b49df', 'c842706d-df00-447e-8799-a832655d800d', 2, pg_temp.acct('1200'), 0, 2925.4, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('AL3003-TP-0125-48144'), pg_temp.coil('L2-26-100599'), NULL, NULL),
('0cc2b0be-39a8-4f4b-b08c-3a1037124e74', 'f4e2c404-4455-4588-a7ab-13adf10c3e5a', 1, pg_temp.acct('1300'), 3484.9, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('AL7075-PL-1500-4896'), pg_temp.coil('L2-26-100593'), NULL, NULL),
('4407966b-bf3d-44c8-8b36-d41e69d45261', 'f4e2c404-4455-4588-a7ab-13adf10c3e5a', 2, pg_temp.acct('1200'), 0, 3484.9, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('AL7075-PL-1500-4896'), pg_temp.coil('L2-26-100593'), NULL, NULL),
('f01feb7c-1f79-483f-8453-5b59f1e22c53', 'd8665e06-79c3-46ab-bdb2-974dae7712d3', 1, pg_temp.acct('1200'), 3565.13, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('AL5052-SH-0090-4896'), pg_temp.coil('L2-26-100571'), NULL, NULL),
('849526be-84c3-464a-b699-e7cf83c917ba', 'd8665e06-79c3-46ab-bdb2-974dae7712d3', 2, pg_temp.acct('1300'), 0, 3565.13, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('AL5052-SH-0090-4896'), pg_temp.coil('L2-26-100571'), NULL, NULL),
('fc984177-f908-4292-b10c-9f60a7c05183', '66b9c306-bba3-476d-898e-42b169e427e3', 1, pg_temp.acct('1200'), 2925.4, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('AL3003-TP-0125-48144'), pg_temp.coil('L2-26-100599'), NULL, NULL),
('d59dd900-1cfc-471f-a69b-2c7c4718c79a', '66b9c306-bba3-476d-898e-42b169e427e3', 2, pg_temp.acct('1300'), 0, 2925.4, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('AL3003-TP-0125-48144'), pg_temp.coil('L2-26-100599'), NULL, NULL),
('57400876-9605-47ee-b8ab-635ddf218a58', '1e956b97-ffbd-435d-9172-4f6ce3cd6757', 1, pg_temp.acct('1200'), 3484.9, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('AL7075-PL-1500-4896'), pg_temp.coil('L2-26-100593'), NULL, NULL),
('30fd84dd-2dd9-42ed-b598-3dfca40fb4bb', '1e956b97-ffbd-435d-9172-4f6ce3cd6757', 2, pg_temp.acct('1300'), 0, 3484.9, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('AL7075-PL-1500-4896'), pg_temp.coil('L2-26-100593'), NULL, NULL),
('471a389b-5cdf-4d14-9c37-2a921f06ce5c', '45b3363c-0065-42ae-b7c8-5842898d6835', 1, pg_temp.acct('1000'), 104.03, 0, pg_temp.loc('BC'), NULL, '9f646503-efd9-430b-ab0b-a20d882162e9', NULL, NULL, NULL, NULL, NULL),
('f7b99bdb-e1af-4c45-8305-3e9a9cb1ec84', '45b3363c-0065-42ae-b7c8-5842898d6835', 2, pg_temp.acct('1100'), 0, 104.03, pg_temp.loc('BC'), NULL, '9f646503-efd9-430b-ab0b-a20d882162e9', NULL, NULL, NULL, NULL, NULL),
('3028de6c-98c3-4494-8d71-4c22e07a9e45', 'abd94696-5215-4b94-b6b8-907a4dc27451', 1, pg_temp.acct('1210'), 1115.58, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('CL-GALV-18GA-48'), 'b1b95ba7-ae7a-42cb-a144-43b7b646861b', NULL, NULL),
('5cf5b68f-f103-4c1e-b0a3-4e02cc8c5377', 'abd94696-5215-4b94-b6b8-907a4dc27451', 2, pg_temp.acct('1210'), 1115.58, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('CL-GALV-18GA-48'), 'd04dbe0e-a37f-4056-8c63-4da6148599d4', NULL, NULL),
('a4b5ed98-d7ca-46c0-94ba-1db906b38f06', 'abd94696-5215-4b94-b6b8-907a4dc27451', 3, pg_temp.acct('1210'), 1115.58, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('CL-GALV-18GA-48'), '723e0328-3b12-4e36-a8d1-ba0115692e08', NULL, NULL),
('0e43d3e1-2f53-49da-8f05-941f475a9776', 'abd94696-5215-4b94-b6b8-907a4dc27451', 4, pg_temp.acct('1210'), 1115.58, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('CL-GALV-18GA-48'), 'bec14516-48e6-47b9-97e0-ae642cb50afb', NULL, NULL),
('505ad8bd-efcd-4397-8bc4-1fe7099b3af3', 'abd94696-5215-4b94-b6b8-907a4dc27451', 5, pg_temp.acct('1210'), 1115.59, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('CL-GALV-18GA-48'), '57782cc6-662c-4384-93bf-1f442a2fd8a9', NULL, NULL),
('14c64e85-a367-494a-b8dc-2893dd143b9e', 'abd94696-5215-4b94-b6b8-907a4dc27451', 6, pg_temp.acct('5300'), 94.74, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('CL-GALV-18GA-48'), pg_temp.coil('JX-26-100126'), NULL, NULL),
('f7de0760-9d35-4eb7-8311-cc34b29de618', 'abd94696-5215-4b94-b6b8-907a4dc27451', 7, pg_temp.acct('1200'), 0, 5672.65, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('CL-GALV-18GA-48'), pg_temp.coil('JX-26-100126'), NULL, NULL),
('442e892b-9081-4fd9-87ca-c7dcf2aa2adc', '593241b2-da8f-4e1a-9c1e-51f9ff744d16', 1, pg_temp.acct('5000'), 284.3, 0, pg_temp.loc('CT'), 'METALS', '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, pg_temp.product('PL-A36-1000-96288'), pg_temp.coil('CT-26-100042'), NULL, NULL),
('6c677287-2792-404d-89d5-7fd77c3a2bfa', '593241b2-da8f-4e1a-9c1e-51f9ff744d16', 2, pg_temp.acct('1200'), 0, 284.3, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-1000-96288'), pg_temp.coil('CT-26-100042'), NULL, NULL),
('83583a9a-53ff-4440-92dd-78c633227c83', '8d10af19-a79d-4f60-8da1-892542dec037', 1, pg_temp.acct('5000'), 73.86, 0, pg_temp.loc('CT'), 'METALS', '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, pg_temp.product('WF-A992-W5X19'), pg_temp.coil('CT-26-100263'), NULL, NULL),
('95b30cef-97e3-4306-bb15-6b16f57bf95d', '8d10af19-a79d-4f60-8da1-892542dec037', 2, pg_temp.acct('1200'), 0, 73.86, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('WF-A992-W5X19'), pg_temp.coil('CT-26-100263'), NULL, NULL),
('f09f6fc8-1692-4448-a3bc-f8e2d57e060a', '6f932ce9-1113-40d3-a70d-023b0e84727a', 1, pg_temp.acct('1100'), 507.01, 0, pg_temp.loc('CT'), NULL, '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, NULL, NULL, NULL, NULL),
('3b1bf6b9-647f-4f4d-b9f3-ded49f74dee4', '6f932ce9-1113-40d3-a70d-023b0e84727a', 2, pg_temp.acct('4000'), 0, 406.75, pg_temp.loc('CT'), 'METALS', '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, pg_temp.product('PL-A36-1000-96288'), NULL, NULL, NULL),
('726d4d42-25f8-43bf-9766-b0d67e166797', '6f932ce9-1113-40d3-a70d-023b0e84727a', 3, pg_temp.acct('4000'), 0, 100.26, pg_temp.loc('CT'), 'METALS', '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, pg_temp.product('WF-A992-W5X19'), NULL, NULL, NULL),
('b95ec0c8-fec8-43ae-8b2e-843688ad7bd4', 'c690a5df-6838-4847-ab2f-f4baec0663c6', 1, pg_temp.acct('5000'), 630.93, 0, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('SH-CR-16GA-4896'), pg_temp.coil('JX-26-100093'), NULL, NULL),
('4a786b0a-af66-4390-a863-07fb8c6114bb', 'c690a5df-6838-4847-ab2f-f4baec0663c6', 2, pg_temp.acct('1200'), 0, 630.93, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('SH-CR-16GA-4896'), pg_temp.coil('JX-26-100093'), NULL, NULL),
('eba2028f-3b88-4444-b885-3c6edcadf072', '62eae854-9f1f-4de7-8c12-c2f05ceeeaaf', 1, pg_temp.acct('5000'), 523.52, 0, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('AL6061-RD-5000'), pg_temp.coil('JX-26-100530'), NULL, NULL),
('e2633214-8c1f-417c-8f64-1a8ae1fe9a51', '62eae854-9f1f-4de7-8c12-c2f05ceeeaaf', 2, pg_temp.acct('1200'), 0, 523.52, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('AL6061-RD-5000'), pg_temp.coil('JX-26-100530'), NULL, NULL),
('043c2eb8-e34b-4076-ac26-bf91dd39759a', 'bd8be29e-a8a2-459d-b6fd-d98081de1efb', 1, pg_temp.acct('1100'), 1610.5, 0, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('df15f4c6-1cc1-4d02-a48e-a99eda507161', 'bd8be29e-a8a2-459d-b6fd-d98081de1efb', 2, pg_temp.acct('4000'), 0, 897.07, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('SH-CR-16GA-4896'), NULL, NULL, NULL),
('fa7f50cb-00ad-4dc2-a5c3-bd2b6e7bb7cc', 'bd8be29e-a8a2-459d-b6fd-d98081de1efb', 3, pg_temp.acct('4000'), 0, 713.43, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('AL6061-RD-5000'), NULL, NULL, NULL),
('4667f4e8-144f-406f-838f-283ca52ba8c2', '843edd0f-6fcb-47cb-ba3f-3e5849fa34d5', 1, pg_temp.acct('5000'), 56.97, 0, pg_temp.loc('L2'), 'METALS', '127c7311-6a1f-42c9-9d02-ff45fdbb1931', NULL, pg_temp.product('PL-A36-0250-60120'), pg_temp.coil('L2-26-100003'), NULL, NULL),
('069a3481-2f0e-41c9-951b-09fa1d835394', '843edd0f-6fcb-47cb-ba3f-3e5849fa34d5', 2, pg_temp.acct('1200'), 0, 56.97, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0250-60120'), pg_temp.coil('L2-26-100003'), NULL, NULL),
('98de3ec4-beae-4aa8-9b58-8387db3a0987', 'c8dac396-8cc4-4d20-bec1-d030a685bbab', 1, pg_temp.acct('1100'), 83.01, 0, pg_temp.loc('L2'), NULL, '127c7311-6a1f-42c9-9d02-ff45fdbb1931', NULL, NULL, NULL, NULL, NULL),
('b41909ae-a5b6-47d2-a9b5-0f2581fd196b', 'c8dac396-8cc4-4d20-bec1-d030a685bbab', 2, pg_temp.acct('4000'), 0, 83.01, pg_temp.loc('L2'), 'METALS', '127c7311-6a1f-42c9-9d02-ff45fdbb1931', NULL, pg_temp.product('PL-A36-0250-60120'), NULL, NULL, NULL),
('5d5ec7cb-58a9-4ed5-982d-c2a22f5b575c', '78f170e5-80f0-47ff-b4ce-8de8a80bfb9a', 1, pg_temp.acct('1100'), 164.17, 0, pg_temp.loc('JX'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('1a206f28-2d63-46f9-9c4a-2c3e1b582d80', '78f170e5-80f0-47ff-b4ce-8de8a80bfb9a', 2, pg_temp.acct('4000'), 0, 97.45, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0096'), NULL, NULL, NULL),
('521c607f-e62e-4c46-8b02-c96578693ad6', '78f170e5-80f0-47ff-b4ce-8de8a80bfb9a', 3, pg_temp.acct('4000'), 0, 29.98, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0076'), NULL, NULL, NULL),
('5752b450-a529-4ae3-bc29-65b04f270974', '78f170e5-80f0-47ff-b4ce-8de8a80bfb9a', 4, pg_temp.acct('4000'), 0, 27.45, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0043'), NULL, NULL, NULL),
('7d48e20e-b100-4e01-be38-fcc6c411bb7e', '78f170e5-80f0-47ff-b4ce-8de8a80bfb9a', 5, pg_temp.acct('2100'), 0, 9.29, pg_temp.loc('JX'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, 'MI', NULL),
('7756e907-162e-48f7-8367-b92737d53c50', '9a7e631c-0494-4f7f-8b1b-7cc50043d1fb', 1, pg_temp.acct('1000'), 164.17, 0, pg_temp.loc('JX'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('d5596f24-79ae-4311-a684-9b88f43d5557', '9a7e631c-0494-4f7f-8b1b-7cc50043d1fb', 2, pg_temp.acct('1100'), 0, 164.17, pg_temp.loc('JX'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('ed6b8a06-d18a-462d-9e5d-cd7fca43261e', '1417b53a-892c-493d-b607-54b161beeaf6', 1, pg_temp.acct('5000'), 63.47, 0, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0096'), pg_temp.coil('JX-26-100899'), NULL, NULL),
('fdd264e9-4452-49c2-a2c7-e2990ad495ea', '1417b53a-892c-493d-b607-54b161beeaf6', 2, pg_temp.acct('1200'), 0, 63.47, pg_temp.loc('JX'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0096'), pg_temp.coil('JX-26-100899'), NULL, NULL),
('3cea8672-2bf4-4c44-b8ed-737d43a441f0', 'ae2d3080-a321-4ed4-b557-0bad3f25370a', 1, pg_temp.acct('5000'), 18.58, 0, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0076'), pg_temp.coil('JX-26-100890'), NULL, NULL),
('2febaf1b-53db-4a10-895d-34c620b909d3', 'ae2d3080-a321-4ed4-b557-0bad3f25370a', 2, pg_temp.acct('1200'), 0, 18.58, pg_temp.loc('JX'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0076'), pg_temp.coil('JX-26-100890'), NULL, NULL),
('4290cb4a-639b-4066-a8d3-2ff80a112fcd', '65b83854-1499-4108-a668-098e9b0538c8', 1, pg_temp.acct('5000'), 16.92, 0, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0043'), pg_temp.coil('JX-26-100870'), NULL, NULL),
('b03db163-ae1b-4edc-b1d4-6704e1630355', '65b83854-1499-4108-a668-098e9b0538c8', 2, pg_temp.acct('1200'), 0, 16.92, pg_temp.loc('JX'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0043'), pg_temp.coil('JX-26-100870'), NULL, NULL),
('4ce9a3f1-9cde-44bc-bacc-bd980991c890', '288afa34-bfb6-447c-b9dd-fc341682daf2', 1, pg_temp.acct('5000'), 4015.53, 0, pg_temp.loc('PV'), 'PLASTICS', 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, pg_temp.product('ACRYLIC-SH-CLR-0500-4896'), pg_temp.coil('PV-26-100490'), NULL, NULL),
('63b8fa2e-14b3-4baf-8e2b-0edfa2d6d630', '288afa34-bfb6-447c-b9dd-fc341682daf2', 2, pg_temp.acct('1200'), 0, 4015.53, pg_temp.loc('PV'), 'PLASTICS', NULL, NULL, pg_temp.product('ACRYLIC-SH-CLR-0500-4896'), pg_temp.coil('PV-26-100490'), NULL, NULL),
('cc07364b-3d12-4977-b9a0-869897438b46', '451ee7f1-f3f5-4b62-bfe8-148e0db1b917', 1, pg_temp.acct('1100'), 5974.58, 0, pg_temp.loc('PV'), NULL, 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, NULL, NULL, NULL, NULL),
('1f90fefe-8aee-4e1b-b619-9b4b86d1973e', '451ee7f1-f3f5-4b62-bfe8-148e0db1b917', 2, pg_temp.acct('4000'), 0, 5974.58, pg_temp.loc('PV'), 'PLASTICS', 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, pg_temp.product('ACRYLIC-SH-CLR-0500-4896'), NULL, NULL, NULL),
('7b69b6d6-b7e8-4abb-b5db-ab0fa8bc87a8', '3a01313e-04b1-4e3b-a752-0596812b63e9', 1, pg_temp.acct('1100'), 470.59, 0, pg_temp.loc('JX'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('102fd0da-9876-4611-beaa-3a433809ffeb', '3a01313e-04b1-4e3b-a752-0596812b63e9', 2, pg_temp.acct('4000'), 0, 108, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0026'), NULL, NULL, NULL),
('e2746174-50c4-44e9-b515-12fa6326bf75', '3a01313e-04b1-4e3b-a752-0596812b63e9', 3, pg_temp.acct('4000'), 0, 160, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0046'), NULL, NULL, NULL),
('d57ce15f-32f7-4d24-a05b-a9cb47a5ec1b', '3a01313e-04b1-4e3b-a752-0596812b63e9', 4, pg_temp.acct('4000'), 0, 76, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0061'), NULL, NULL, NULL),
('bd4b6bb0-3660-4c71-9d35-38dc0bd49c63', '3a01313e-04b1-4e3b-a752-0596812b63e9', 5, pg_temp.acct('4000'), 0, 99.95, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0091'), NULL, NULL, NULL),
('62acf31e-932e-400c-aea0-0c0f13687bae', '3a01313e-04b1-4e3b-a752-0596812b63e9', 6, pg_temp.acct('2100'), 0, 26.64, pg_temp.loc('JX'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, 'MI', NULL),
('b3e17516-e7b9-469c-9c1d-72548522e74c', '7135640d-ab96-406a-bfe5-57371c2db435', 1, pg_temp.acct('1000'), 470.59, 0, pg_temp.loc('JX'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('4239270f-17d0-4289-ac04-3d850672e606', '7135640d-ab96-406a-bfe5-57371c2db435', 2, pg_temp.acct('1100'), 0, 470.59, pg_temp.loc('JX'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('2e9e9fdb-79d5-47dc-8908-b82350be469c', '3f545786-ee9c-490d-bad3-c29f85ca83a4', 1, pg_temp.acct('5000'), 70, 0, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0026'), pg_temp.coil('JX-26-100859'), NULL, NULL),
('255f7dcc-47e6-4a82-881c-ab3dc44d6281', '3f545786-ee9c-490d-bad3-c29f85ca83a4', 2, pg_temp.acct('1200'), 0, 70, pg_temp.loc('JX'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0026'), pg_temp.coil('JX-26-100859'), NULL, NULL),
('fa491d08-a0f3-42a5-8cbc-301e1eebc3af', 'ff76cb31-82d1-4693-b1a8-de8ff4c98c61', 1, pg_temp.acct('5000'), 103.32, 0, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0046'), pg_temp.coil('JX-26-100872'), NULL, NULL),
('0875bea7-51c0-4dbd-afdb-407fc687db51', 'ff76cb31-82d1-4693-b1a8-de8ff4c98c61', 2, pg_temp.acct('1200'), 0, 103.32, pg_temp.loc('JX'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0046'), pg_temp.coil('JX-26-100872'), NULL, NULL),
('26177fc9-aecf-490d-b546-bc4038e90ca7', '5949f6e5-249b-49f3-8f3c-ccd96e422508', 1, pg_temp.acct('5000'), 49.67, 0, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0061'), pg_temp.coil('JX-26-100880'), NULL, NULL),
('64688d85-e0f7-44f6-b103-155b40e48341', '5949f6e5-249b-49f3-8f3c-ccd96e422508', 2, pg_temp.acct('1200'), 0, 49.67, pg_temp.loc('JX'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0061'), pg_temp.coil('JX-26-100880'), NULL, NULL),
('dc1d78b5-d8b2-4971-95da-c006c5feee5c', '0dd022d9-41b4-4fd0-be77-4bdee12aa2f0', 1, pg_temp.acct('5000'), 63.24, 0, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0091'), pg_temp.coil('JX-26-100895'), NULL, NULL),
('f8bd461a-cbd5-42b9-bbfa-0397c361733e', '0dd022d9-41b4-4fd0-be77-4bdee12aa2f0', 2, pg_temp.acct('1200'), 0, 63.24, pg_temp.loc('JX'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0091'), pg_temp.coil('JX-26-100895'), NULL, NULL),
('f3fc9799-0a03-4623-89d6-7add30f06552', '0fc15707-d68c-49c9-b46f-eb7446897057', 1, pg_temp.acct('1000'), 2468.82, 0, pg_temp.loc('CT'), NULL, '2d4d1408-f883-4a8c-934b-d012e44628f3', NULL, NULL, NULL, NULL, NULL),
('34d5f411-c24e-45d6-9369-a2a43f01d136', '0fc15707-d68c-49c9-b46f-eb7446897057', 2, pg_temp.acct('1100'), 0, 2468.82, pg_temp.loc('CT'), NULL, '2d4d1408-f883-4a8c-934b-d012e44628f3', NULL, NULL, NULL, NULL, NULL),
('6f0eb6a3-770a-4ce3-a3f5-8d3a52465dde', 'a6a2d7e6-31df-490c-b23e-b01084a4ee13', 1, pg_temp.acct('1100'), 229.44, 0, pg_temp.loc('JX'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('89eb8a22-6ee0-4c07-8250-76439d5d8d32', 'a6a2d7e6-31df-490c-b23e-b01084a4ee13', 2, pg_temp.acct('4000'), 0, 17.45, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0072'), NULL, NULL, NULL),
('c6e0573f-a422-4d1a-ab56-612fac1d6514', 'a6a2d7e6-31df-490c-b23e-b01084a4ee13', 3, pg_temp.acct('4000'), 0, 37, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0056'), NULL, NULL, NULL),
('9cc0be44-49b9-49b8-91dd-aacfc0784080', 'a6a2d7e6-31df-490c-b23e-b01084a4ee13', 4, pg_temp.acct('4000'), 0, 162, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0026'), NULL, NULL, NULL),
('541ed183-335e-46b0-a261-a4350f919f4f', 'a6a2d7e6-31df-490c-b23e-b01084a4ee13', 5, pg_temp.acct('2100'), 0, 12.99, pg_temp.loc('JX'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, 'MI', NULL),
('b5580625-6e3c-43e2-b6e9-4897ff62e964', '181f0170-794d-4f1d-bec3-57702392490c', 1, pg_temp.acct('1000'), 229.44, 0, pg_temp.loc('JX'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('4e711608-1364-43b9-b086-b40ca5677f63', '181f0170-794d-4f1d-bec3-57702392490c', 2, pg_temp.acct('1100'), 0, 229.44, pg_temp.loc('JX'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('baaa1387-ec87-43e9-94f0-f90fe41bdcc8', 'c2413f41-6dbc-4f07-8b69-a16445b01251', 1, pg_temp.acct('5000'), 10.67, 0, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0072'), pg_temp.coil('JX-26-100887'), NULL, NULL),
('cc2e36ac-8239-4134-a812-da81a22929c5', 'c2413f41-6dbc-4f07-8b69-a16445b01251', 2, pg_temp.acct('1200'), 0, 10.67, pg_temp.loc('JX'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0072'), pg_temp.coil('JX-26-100887'), NULL, NULL),
('88a36d28-d127-4722-89e5-8d81a52a8244', '3fbc7e93-26ee-479a-b6f2-640ee19a1e74', 1, pg_temp.acct('5000'), 23.73, 0, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0056'), pg_temp.coil('JX-26-100878'), NULL, NULL),
('dae8b6a8-d93f-4a01-b94b-e459ff89bbe5', '3fbc7e93-26ee-479a-b6f2-640ee19a1e74', 2, pg_temp.acct('1200'), 0, 23.73, pg_temp.loc('JX'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0056'), pg_temp.coil('JX-26-100878'), NULL, NULL),
('a997054b-fd38-4039-93ab-ba89168654f9', 'b3285e42-b8e2-47f6-b7dd-a22f9fc96020', 1, pg_temp.acct('5000'), 105, 0, pg_temp.loc('JX'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0026'), pg_temp.coil('JX-26-100859'), NULL, NULL),
('e157936f-3e57-4878-a8c5-047627266c3b', 'b3285e42-b8e2-47f6-b7dd-a22f9fc96020', 2, pg_temp.acct('1200'), 0, 105, pg_temp.loc('JX'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0026'), pg_temp.coil('JX-26-100859'), NULL, NULL),
('a9b0717e-f9de-4cc2-a56a-06c1430ca6d4', '94221bb5-976e-4d9c-a9c7-07da14d6a696', 1, pg_temp.acct('5000'), 138.69, 0, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('PL-A36-0625-4896'), pg_temp.coil('CT-26-100024'), NULL, NULL),
('bb77158c-68b6-4ac6-ba2d-8f0e7770025d', '94221bb5-976e-4d9c-a9c7-07da14d6a696', 2, pg_temp.acct('1200'), 0, 138.69, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0625-4896'), pg_temp.coil('CT-26-100024'), NULL, NULL),
('feaa1178-72ee-493e-ac67-afcbccfe41bb', 'fa758f9c-0195-46f7-baa6-2011903a8874', 1, pg_temp.acct('5000'), 169.64, 0, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('TR-A500-C-6000X4000X0375'), '1031aa31-a2e9-4590-a2be-c2fb9f24db5b', NULL, NULL),
('425797a6-7f6d-4d0e-bb3d-2aff7504b52b', 'fa758f9c-0195-46f7-baa6-2011903a8874', 2, pg_temp.acct('1200'), 0, 169.64, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-C-6000X4000X0375'), '1031aa31-a2e9-4590-a2be-c2fb9f24db5b', NULL, NULL),
('662a6fd4-ffa6-4fea-9a80-37aaac0541e8', '738a1ae2-0773-476b-9160-56c7218088f0', 1, pg_temp.acct('5000'), 84.69, 0, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('AN-A36-4000X4000X0500'), pg_temp.coil('CT-26-100247'), NULL, NULL),
('3ae5fdf5-9306-418b-aa2a-70a667f72322', '738a1ae2-0773-476b-9160-56c7218088f0', 2, pg_temp.acct('1200'), 0, 84.69, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('AN-A36-4000X4000X0500'), pg_temp.coil('CT-26-100247'), NULL, NULL),
('5b111f85-c357-437e-9855-12049f7ac4d7', '131b81ba-157d-4ded-b59e-fa8d97f9d37e', 1, pg_temp.acct('1100'), 590.46, 0, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, NULL, NULL),
('27b612ea-63f1-4c91-a314-fe2bb7ef3a2b', '131b81ba-157d-4ded-b59e-fa8d97f9d37e', 2, pg_temp.acct('4000'), 0, 203.81, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('PL-A36-0625-4896'), NULL, NULL, NULL),
('6404998c-052e-47f3-bce8-aca2b4942338', '131b81ba-157d-4ded-b59e-fa8d97f9d37e', 3, pg_temp.acct('4000'), 0, 233.86, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('TR-A500-C-6000X4000X0375'), NULL, NULL, NULL),
('0a40051a-0ebf-4583-9367-20c4f08dcde8', '131b81ba-157d-4ded-b59e-fa8d97f9d37e', 4, pg_temp.acct('4000'), 0, 119.37, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('AN-A36-4000X4000X0500'), NULL, NULL, NULL),
('77d87e8f-7625-4efc-90c4-2a444a3eb535', '131b81ba-157d-4ded-b59e-fa8d97f9d37e', 5, pg_temp.acct('2100'), 0, 33.42, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, 'MI', NULL),
('8e4630dc-6e4e-4688-95f7-f6fbcb2a73ff', '703da0fa-bd30-4bbc-abc4-88fddcd88301', 1, pg_temp.acct('5000'), 2964.02, 0, pg_temp.loc('BC'), 'METALS', '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, pg_temp.product('SS304-SH-N8-18GA-4896'), pg_temp.coil('BC-26-100249'), NULL, NULL),
('221893ba-3f59-4cf2-884d-bb88a1095cc0', '703da0fa-bd30-4bbc-abc4-88fddcd88301', 2, pg_temp.acct('1200'), 0, 2964.02, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('SS304-SH-N8-18GA-4896'), pg_temp.coil('BC-26-100249'), NULL, NULL),
('b0bc9e00-ff26-4794-bb5d-fea3f8782163', '67b3639e-f8ea-4e6d-818e-37cdb0a3afe0', 1, pg_temp.acct('5000'), 2920.76, 0, pg_temp.loc('BC'), 'METALS', '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, pg_temp.product('PL-A514-T1-1000-96240'), pg_temp.coil('BC-26-100038'), NULL, NULL),
('16e85124-60f0-4bf8-b077-b2faaf8259ac', '67b3639e-f8ea-4e6d-818e-37cdb0a3afe0', 2, pg_temp.acct('1200'), 0, 2920.76, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('PL-A514-T1-1000-96240'), pg_temp.coil('BC-26-100038'), NULL, NULL),
('79c87d67-5083-49bd-9447-ac9b27267bf8', '0637cb2f-70a3-4db8-aa94-699468c504f1', 1, pg_temp.acct('1100'), 7850.73, 0, pg_temp.loc('BC'), NULL, '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, NULL, NULL, NULL, NULL),
('46635f07-1b23-47fe-b7c1-50dd33050b44', '0637cb2f-70a3-4db8-aa94-699468c504f1', 2, pg_temp.acct('4000'), 0, 3873.4, pg_temp.loc('BC'), 'METALS', '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, pg_temp.product('SS304-SH-N8-18GA-4896'), NULL, NULL, NULL),
('972b72b7-4084-43b8-aa2d-9baf14c1e368', '0637cb2f-70a3-4db8-aa94-699468c504f1', 3, pg_temp.acct('4000'), 0, 3977.33, pg_temp.loc('BC'), 'METALS', '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, pg_temp.product('PL-A514-T1-1000-96240'), NULL, NULL, NULL),
('7f1d5667-ee12-4b9e-9f44-d854a1cfc061', '0b856482-4cde-4620-b5ec-355196733198', 1, pg_temp.acct('1000'), 50.32, 0, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, NULL, NULL),
('1d9c3115-bb23-42e7-a2cf-1b01aff29259', '0b856482-4cde-4620-b5ec-355196733198', 2, pg_temp.acct('1100'), 0, 50.32, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, NULL, NULL),
('512610ef-8baa-4af4-83cf-263245e8671c', 'e9051a24-3da5-4fc8-9005-73b42b4a71c4', 1, pg_temp.acct('1000'), 899.6, 0, pg_temp.loc('BC'), NULL, 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, NULL, NULL, NULL, NULL),
('545cab45-0894-4825-8c74-a393608e9564', 'e9051a24-3da5-4fc8-9005-73b42b4a71c4', 2, pg_temp.acct('1100'), 0, 899.6, pg_temp.loc('BC'), NULL, 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, NULL, NULL, NULL, NULL),
('f69cb2eb-a812-4291-994b-5a032a472e02', 'ca0d2e58-db22-419e-8399-99afb200d34e', 1, pg_temp.acct('5000'), 58.62, 0, pg_temp.loc('L2'), 'METALS', '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, pg_temp.product('AN-A36-6000X6000X0625'), pg_temp.coil('L2-26-100230'), NULL, NULL),
('bd9f2456-67d2-4fb2-9f4e-74b438e742cc', 'ca0d2e58-db22-419e-8399-99afb200d34e', 2, pg_temp.acct('1200'), 0, 58.62, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('AN-A36-6000X6000X0625'), pg_temp.coil('L2-26-100230'), NULL, NULL),
('b96c885c-71a2-45dd-b3e7-58742965fb57', '1b4ae159-d0f0-472c-99ac-0114ead79d12', 1, pg_temp.acct('1100'), 74.9, 0, pg_temp.loc('L2'), NULL, '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, NULL, NULL, NULL, NULL),
('dd1ab65c-ecde-4567-a045-8da52115bef8', '1b4ae159-d0f0-472c-99ac-0114ead79d12', 2, pg_temp.acct('4000'), 0, 74.9, pg_temp.loc('L2'), 'METALS', '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, pg_temp.product('AN-A36-6000X6000X0625'), NULL, NULL, NULL),
('3969de8f-b9ad-468a-a7ca-3d06d27dc16b', '46e0704a-3bbe-4622-99f7-a4554b1f4ab5', 1, pg_temp.acct('1000'), 4403.83, 0, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, NULL, NULL),
('67c5135b-9a88-4a3f-bf7e-367c418386a8', '46e0704a-3bbe-4622-99f7-a4554b1f4ab5', 2, pg_temp.acct('1100'), 0, 4403.83, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, NULL, NULL),
('f5745476-7d9c-4510-8f50-429e1c13280b', '74189db5-cf9a-41a5-be6c-8a416d5a4a8c', 1, pg_temp.acct('5000'), 459.12, 0, pg_temp.loc('PV'), 'METALS', 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, pg_temp.product('SS304L-PL-0188-60120'), pg_temp.coil('PV-26-100258'), NULL, NULL),
('7b85ce77-6223-4bc3-98cc-ed6dfdc91032', '74189db5-cf9a-41a5-be6c-8a416d5a4a8c', 2, pg_temp.acct('1200'), 0, 459.12, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS304L-PL-0188-60120'), pg_temp.coil('PV-26-100258'), NULL, NULL),
('21191001-b92d-4361-a5bc-a6d9c1ef8d7b', '551b4650-7bf8-40d2-824d-308c8b186fb1', 1, pg_temp.acct('1100'), 636.58, 0, pg_temp.loc('PV'), NULL, 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, NULL, NULL, NULL, NULL),
('c564bbba-de03-420d-b348-8b972cf371d9', '551b4650-7bf8-40d2-824d-308c8b186fb1', 2, pg_temp.acct('4000'), 0, 636.58, pg_temp.loc('PV'), 'METALS', 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, pg_temp.product('SS304L-PL-0188-60120'), NULL, NULL, NULL),
('957f474e-286a-4e65-b917-e30acbf0e7fa', '9b89cf65-15f5-4956-8ae3-12f144ea38fb', 1, pg_temp.acct('5000'), 766.28, 0, pg_temp.loc('L2'), 'METALS', '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, pg_temp.product('SH-HRPO-11GA-60120'), pg_temp.coil('L2-26-100056'), NULL, NULL),
('0282c3fd-39d8-4ca5-8973-b798c839461f', '9b89cf65-15f5-4956-8ae3-12f144ea38fb', 2, pg_temp.acct('1200'), 0, 766.28, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('SH-HRPO-11GA-60120'), pg_temp.coil('L2-26-100056'), NULL, NULL),
('e1d862d6-36e4-4d7c-bf40-3caaf01856a2', 'bc4588e0-02dc-4815-b269-7ca98f9a1f5e', 1, pg_temp.acct('1100'), 1009.81, 0, pg_temp.loc('L2'), NULL, '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, NULL, NULL, NULL, NULL),
('3b256486-763b-41a1-82bd-a7d312221342', 'bc4588e0-02dc-4815-b269-7ca98f9a1f5e', 2, pg_temp.acct('4000'), 0, 1009.81, pg_temp.loc('L2'), 'METALS', '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, pg_temp.product('SH-HRPO-11GA-60120'), NULL, NULL, NULL),
('9d074360-be19-4c5c-986e-c1f84bc2e021', 'ea667f6a-e684-4bc4-a79c-c439ec7fcd35', 1, pg_temp.acct('1210'), 2892.63, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-12GA-60'), '0a65f6bf-b01c-40ad-9566-4f1dec9ff717', NULL, NULL),
('ff33491c-cae5-4370-a20b-ad8fd8a52364', 'ea667f6a-e684-4bc4-a79c-c439ec7fcd35', 2, pg_temp.acct('1210'), 2892.63, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-12GA-60'), '68f42b1c-205c-48cd-8d4b-bf645cb0b24e', NULL, NULL),
('433249d4-acee-4504-9883-71b59b09babc', 'ea667f6a-e684-4bc4-a79c-c439ec7fcd35', 3, pg_temp.acct('1210'), 2892.63, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-12GA-60'), '0e2e34f7-f859-46fe-881b-f2647b14a780', NULL, NULL),
('5c08a440-e4c3-4c02-ae55-eefca7b9f667', 'ea667f6a-e684-4bc4-a79c-c439ec7fcd35', 4, pg_temp.acct('1210'), 2892.64, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-12GA-60'), '81bbe800-ec94-414d-92f5-b475b75b30fc', NULL, NULL),
('374f7120-4cee-4f4a-b107-127376bdf47c', 'ea667f6a-e684-4bc4-a79c-c439ec7fcd35', 5, pg_temp.acct('5300'), 260.3, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-12GA-60'), pg_temp.coil('PV-26-100062'), NULL, NULL),
('c8d57ab5-6581-4457-9fa2-73e1fbd641c7', 'ea667f6a-e684-4bc4-a79c-c439ec7fcd35', 6, pg_temp.acct('1200'), 0, 11830.83, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-12GA-60'), pg_temp.coil('PV-26-100062'), NULL, NULL),
('d98b035d-0231-4aa7-ae2b-e34619099b70', 'ea667f6a-e684-4bc4-a79c-c439ec7fcd35', 7, pg_temp.acct('1200'), 0.01, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-12GA-60'), pg_temp.coil('PV-26-100062'), NULL, NULL),
('9f31409a-ac95-478d-9108-97638357b7cf', 'ea667f6a-e684-4bc4-a79c-c439ec7fcd35', 8, pg_temp.acct('5390'), 0, 0.01, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-12GA-60'), pg_temp.coil('PV-26-100062'), NULL, NULL),
('9ac2913a-7ed3-4d74-ada5-1ecf95d14363', '62fc3f4b-1458-4e19-8e6a-73b16e6ac36e', 1, pg_temp.acct('1000'), 2794.14, 0, pg_temp.loc('JX'), NULL, '40bc02c3-d096-41d6-bf41-31e9c92863b5', NULL, NULL, NULL, NULL, NULL),
('41bd602c-db58-49fa-a5dc-49a90b0380d4', '62fc3f4b-1458-4e19-8e6a-73b16e6ac36e', 2, pg_temp.acct('1100'), 0, 2794.14, pg_temp.loc('JX'), NULL, '40bc02c3-d096-41d6-bf41-31e9c92863b5', NULL, NULL, NULL, NULL, NULL),
('9a0196fb-8d91-4047-9fb9-d4c4ae51fad3', '447747e2-e7fb-4a03-b9a3-4abe14ddac47', 1, pg_temp.acct('5000'), 540.7, 0, pg_temp.loc('JX'), 'METALS', 'f20f8b11-a559-4ab1-8f94-b58c44978783', NULL, pg_temp.product('SH-CR-24GA-4896'), pg_temp.coil('JX-26-100102'), NULL, NULL),
('a881965a-1b61-4481-9e66-10b9079fd688', '447747e2-e7fb-4a03-b9a3-4abe14ddac47', 2, pg_temp.acct('1200'), 0, 540.7, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('SH-CR-24GA-4896'), pg_temp.coil('JX-26-100102'), NULL, NULL),
('247ad7ba-3df7-48bc-94ae-1faa77b240cc', 'a70fc8b7-d40b-4c62-9e5d-95c8436de6dd', 1, pg_temp.acct('5000'), 84.09, 0, pg_temp.loc('JX'), 'METALS', 'f20f8b11-a559-4ab1-8f94-b58c44978783', NULL, pg_temp.product('TR-A500-B-5000X3000X0188'), pg_temp.coil('JX-26-100294'), NULL, NULL),
('1d6eae0e-be21-49da-876d-af1568183f50', 'a70fc8b7-d40b-4c62-9e5d-95c8436de6dd', 2, pg_temp.acct('1200'), 0, 84.09, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-B-5000X3000X0188'), pg_temp.coil('JX-26-100294'), NULL, NULL),
('962513fe-80d2-4959-969c-70607cdcb8a6', 'a058b14f-78e4-4cc3-81d1-fcaf98af4c17', 1, pg_temp.acct('1100'), 887.23, 0, pg_temp.loc('JX'), NULL, 'f20f8b11-a559-4ab1-8f94-b58c44978783', NULL, NULL, NULL, NULL, NULL),
('50acadfc-b7b9-4a77-948a-6738fa834668', 'a058b14f-78e4-4cc3-81d1-fcaf98af4c17', 2, pg_temp.acct('4000'), 0, 713.32, pg_temp.loc('JX'), 'METALS', 'f20f8b11-a559-4ab1-8f94-b58c44978783', NULL, pg_temp.product('SH-CR-24GA-4896'), NULL, NULL, NULL),
('3fff56af-cc29-487b-a499-38c51c654430', 'a058b14f-78e4-4cc3-81d1-fcaf98af4c17', 3, pg_temp.acct('4000'), 0, 123.69, pg_temp.loc('JX'), 'METALS', 'f20f8b11-a559-4ab1-8f94-b58c44978783', NULL, pg_temp.product('TR-A500-B-5000X3000X0188'), NULL, NULL, NULL),
('9dce4a5e-8fad-44af-966e-8b4b4c0db3d9', 'a058b14f-78e4-4cc3-81d1-fcaf98af4c17', 4, pg_temp.acct('2100'), 0, 50.22, pg_temp.loc('JX'), NULL, 'f20f8b11-a559-4ab1-8f94-b58c44978783', NULL, NULL, NULL, 'MI', NULL),
('c7ce8673-3bbf-4968-bc1b-d4c45a1898c0', 'd23898cf-d458-4a37-a471-6d00dc50bdd1', 1, pg_temp.acct('1000'), 49.35, 0, pg_temp.loc('BC'), NULL, 'd8b815c6-8348-4043-9788-87046345f757', NULL, NULL, NULL, NULL, NULL),
('3fbf9a4c-a5ec-4b32-aea7-38c08c84996a', 'd23898cf-d458-4a37-a471-6d00dc50bdd1', 2, pg_temp.acct('1100'), 0, 49.35, pg_temp.loc('BC'), NULL, 'd8b815c6-8348-4043-9788-87046345f757', NULL, NULL, NULL, NULL, NULL),
('da1fe2f4-4168-4efa-9c45-584cf7b2f7a3', '90de2991-b691-4790-a469-38837d0af43e', 1, pg_temp.acct('1100'), 49.67, 0, pg_temp.loc('CT'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('af9e9f1d-d806-4032-99ae-348f25d8117e', '90de2991-b691-4790-a469-38837d0af43e', 2, pg_temp.acct('4000'), 0, 8.58, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0042'), NULL, NULL, NULL),
('0fa3b231-951b-4e24-b350-4a399ed2d3de', '90de2991-b691-4790-a469-38837d0af43e', 3, pg_temp.acct('4000'), 0, 32.99, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0036'), NULL, NULL, NULL),
('26dd0b5b-8674-4c4e-acc3-c1b8896c6b25', '90de2991-b691-4790-a469-38837d0af43e', 4, pg_temp.acct('4000'), 0, 5.29, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0012'), NULL, NULL, NULL),
('e5483f62-8c9b-4a32-9de7-cd69af4bac7a', '90de2991-b691-4790-a469-38837d0af43e', 5, pg_temp.acct('2100'), 0, 2.81, pg_temp.loc('CT'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, 'MI', NULL),
('6bfbd135-60df-4927-b44f-4d1f77466ab3', '6321a6a6-8414-425c-a5b3-6ceb6ffc916e', 1, pg_temp.acct('1000'), 49.67, 0, pg_temp.loc('CT'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('da9ca557-017b-4792-b9d7-357d77de331e', '6321a6a6-8414-425c-a5b3-6ceb6ffc916e', 2, pg_temp.acct('1100'), 0, 49.67, pg_temp.loc('CT'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('68603819-e723-471b-97a4-a6fb6c316034', '26579191-5d8d-47c6-86f6-a92a96212a67', 1, pg_temp.acct('5000'), 5.18, 0, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0042'), pg_temp.coil('CT-26-100918'), NULL, NULL),
('b7b09f30-a8b3-4ea6-a7df-9454da4cda85', '26579191-5d8d-47c6-86f6-a92a96212a67', 2, pg_temp.acct('1200'), 0, 5.18, pg_temp.loc('CT'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0042'), pg_temp.coil('CT-26-100918'), NULL, NULL),
('bc28c574-d7f2-43dc-9b0a-7e62019f9a7b', '714893d3-98b0-4896-8cf4-d7cf83abf048', 1, pg_temp.acct('5000'), 20.23, 0, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0036'), pg_temp.coil('CT-26-100914'), NULL, NULL),
('837081e1-bdfe-45b9-a221-cea592ebcc5e', '714893d3-98b0-4896-8cf4-d7cf83abf048', 2, pg_temp.acct('1200'), 0, 20.23, pg_temp.loc('CT'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0036'), pg_temp.coil('CT-26-100914'), NULL, NULL),
('1f723f04-b879-41fb-9b8c-8f3a60e7f14d', '1e297ab8-e70a-4c2e-8ba6-ad68dc82403d', 1, pg_temp.acct('5000'), 3.3, 0, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0012'), pg_temp.coil('CT-26-100899'), NULL, NULL),
('11212614-353e-41c6-9754-747d82af622d', '1e297ab8-e70a-4c2e-8ba6-ad68dc82403d', 2, pg_temp.acct('1200'), 0, 3.3, pg_temp.loc('CT'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0012'), pg_temp.coil('CT-26-100899'), NULL, NULL),
('6d79d6d2-d933-435e-b584-3b02c7964c1c', '3836b1fe-d008-40e9-83a5-98e15fc5a57a', 1, pg_temp.acct('1200'), 217.13, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-B-4000X4000X0250'), '74dfe1ce-2ffe-41ec-910f-77f56fc1ef7c', NULL, NULL),
('735fcfaf-0bec-4a11-be40-5cfff856ce71', '3836b1fe-d008-40e9-83a5-98e15fc5a57a', 2, pg_temp.acct('2000'), 0, 217.13, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('NUCOR-TUBULAR'), pg_temp.product('TS-A500-B-4000X4000X0250'), '74dfe1ce-2ffe-41ec-910f-77f56fc1ef7c', NULL, NULL),
('e8ce7dca-71cd-4295-8436-1d4c238037e2', 'b4a8b569-3589-4067-a600-cca47a5260c1', 1, pg_temp.acct('1200'), 217.13, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-B-4000X4000X0250'), 'afac116a-bbbf-46dd-af0b-119cedaad528', NULL, NULL),
('1db754f7-413c-4137-913a-1cfde1daebdc', 'b4a8b569-3589-4067-a600-cca47a5260c1', 2, pg_temp.acct('2000'), 0, 217.13, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('NUCOR-TUBULAR'), pg_temp.product('TS-A500-B-4000X4000X0250'), 'afac116a-bbbf-46dd-af0b-119cedaad528', NULL, NULL),
('71684827-0e0d-4cb3-bf66-cd45c3ee2244', '84254165-23b7-45e1-b59e-c9170d708612', 1, pg_temp.acct('1200'), 231.93, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PI-A53-4-S80'), '171c1982-1f54-4357-84b4-b8535eb99802', NULL, NULL),
('e35a3d37-fc1b-4990-8f6b-3a571eb7bcc2', '84254165-23b7-45e1-b59e-c9170d708612', 2, pg_temp.acct('2000'), 0, 231.93, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('NUCOR-TUBULAR'), pg_temp.product('PI-A53-4-S80'), '171c1982-1f54-4357-84b4-b8535eb99802', NULL, NULL),
('7049adb7-cbf4-4c06-a80f-47fb77ef92c7', '65e6b181-0f11-4c62-8589-eba218efb2b3', 1, pg_temp.acct('1200'), 231.93, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PI-A53-4-S80'), '2428f741-9ee5-488c-bc31-68eaf11cf43d', NULL, NULL),
('f116977e-bfa5-42b7-9ec2-bdb9cebed99a', '65e6b181-0f11-4c62-8589-eba218efb2b3', 2, pg_temp.acct('2000'), 0, 231.93, pg_temp.loc('CT'), 'METALS', NULL, pg_temp.org('NUCOR-TUBULAR'), pg_temp.product('PI-A53-4-S80'), '2428f741-9ee5-488c-bc31-68eaf11cf43d', NULL, NULL),
('ea2c1cfe-dfdc-41a2-90b2-c1556b024139', '7eb20af8-8b7e-4eac-a560-0994d6107ea1', 1, pg_temp.acct('1100'), 79.44, 0, pg_temp.loc('CT'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('e490c36f-bf58-46de-a058-13795433d7f6', '7eb20af8-8b7e-4eac-a560-0994d6107ea1', 2, pg_temp.acct('4000'), 0, 4.99, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0006'), NULL, NULL, NULL),
('def568f9-9fdc-4032-9f8a-b59e116e0ef6', '7eb20af8-8b7e-4eac-a560-0994d6107ea1', 3, pg_temp.acct('4000'), 0, 44.97, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0076'), NULL, NULL, NULL),
('900cc152-9998-4974-b3d6-d4b80145957b', '7eb20af8-8b7e-4eac-a560-0994d6107ea1', 4, pg_temp.acct('4000'), 0, 24.98, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0070'), NULL, NULL, NULL),
('875453b2-7bc8-48ef-8bb4-8b82bf65a003', '7eb20af8-8b7e-4eac-a560-0994d6107ea1', 5, pg_temp.acct('2100'), 0, 4.5, pg_temp.loc('CT'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, 'MI', NULL);
END IF; END $cb_ledger$;
$cb_body$;
  
  INSERT INTO "AppSetting" (key, value, "updatedAt") VALUES ('datapack.core-business.part-50', jsonb_build_object('loadedAt', now(), 'shiftDays', (SELECT n FROM cb_cfg), 'ledger', pg_temp.ledger_on(), 'generatedFor', '2026-11-30', 'rows', 7283), now());
END $cb_pack$;

COMMIT;
