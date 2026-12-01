-- STEELWISE core business data pack, part 49 of 51. Run the parts in order.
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
  IF EXISTS (SELECT 1 FROM "AppSetting" WHERE key IN ('datapack.core-business.part-49', 'datapack.core-business')) THEN
    RAISE NOTICE 'The core business data pack is already loaded (%). Nothing was changed.', 'datapack.core-business.part-49';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "AppSetting" WHERE key = 'datapack.core-business.part-48') THEN RAISE EXCEPTION 'Run the parts in order: % has not been run yet. Nothing was changed.', 'datapack.core-business.part-48'; END IF;
  EXECUTE $cb_body$
DO $cb_ledger$ BEGIN IF pg_temp.ledger_on() THEN
INSERT INTO "JournalLine" ("id", "entryId", "lineNumber", "accountId", "debit", "credit", "locationId", "division", "customerId", "supplierId", "productId", "coilId", "jurisdiction", "memo") VALUES
('c445e4dd-77ae-47a7-9062-db31a7ab73e7', '06a15ba8-299e-435a-abdb-317dc1bc4ca1', 2, pg_temp.acct('1200'), 0, 2926.98, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('AL6061-SH-0032-4896'), pg_temp.coil('PV-26-100376'), NULL, NULL),
('fa95805a-3017-434e-b932-8089f22b2752', '9bf41bdf-e308-46f6-bfca-55eaa4458c55', 1, pg_temp.acct('5000'), 70.38, 0, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('CH-A36-C10X15.3'), pg_temp.coil('PV-26-100172'), NULL, NULL),
('68fe34aa-9944-4371-b8f6-7eb90e267450', '9bf41bdf-e308-46f6-bfca-55eaa4458c55', 2, pg_temp.acct('1200'), 0, 70.38, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('CH-A36-C10X15.3'), pg_temp.coil('PV-26-100172'), NULL, NULL),
('4232a484-5826-4667-893e-1afaca5294d0', '8bd8f41b-bc4b-4f65-bfe4-6abf40b0fa4e', 1, pg_temp.acct('1100'), 4403.83, 0, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, NULL, NULL),
('dbc11495-8149-4e4f-b040-0be72b2c9391', '8bd8f41b-bc4b-4f65-bfe4-6abf40b0fa4e', 2, pg_temp.acct('4000'), 0, 4054.64, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('AL6061-SH-0032-4896'), NULL, NULL, NULL),
('e9055a47-a6a2-411c-81bb-1fe7fa8157b6', '8bd8f41b-bc4b-4f65-bfe4-6abf40b0fa4e', 3, pg_temp.acct('4000'), 0, 99.92, pg_temp.loc('PV'), 'METALS', '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, pg_temp.product('CH-A36-C10X15.3'), NULL, NULL, NULL),
('61d8e31b-4b8e-40b2-a364-c6a3c5726e40', '8bd8f41b-bc4b-4f65-bfe4-6abf40b0fa4e', 4, pg_temp.acct('2100'), 0, 249.27, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, 'MI', NULL),
('15876a10-2f59-4cf4-871c-d1f53e503cfb', 'a0334506-a814-4334-a7a3-6c88fd31858e', 1, pg_temp.acct('5000'), 212.15, 0, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('AL7075-PL-0250-4896'), pg_temp.coil('JX-26-100507'), NULL, NULL),
('cdbe502e-34c9-4070-bb0e-efe6466664da', 'a0334506-a814-4334-a7a3-6c88fd31858e', 2, pg_temp.acct('1200'), 0, 212.15, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('AL7075-PL-0250-4896'), pg_temp.coil('JX-26-100507'), NULL, NULL),
('1f6a02d4-f7c0-48ba-b07f-5412b4776d48', '0a6bf8a7-5c8e-49af-8597-16c6a972e40a', 1, pg_temp.acct('1100'), 290.77, 0, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('5f50561c-91d0-4674-98ab-676d28772314', '0a6bf8a7-5c8e-49af-8597-16c6a972e40a', 2, pg_temp.acct('4000'), 0, 290.77, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('AL7075-PL-0250-4896'), NULL, NULL, NULL),
('7263a668-00ac-491b-b893-fa3fc4ca1dda', 'ea68fb54-043e-43c2-aae2-c200af6d2034', 1, pg_temp.acct('1000'), 10208.37, 0, pg_temp.loc('PV'), NULL, 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, NULL, NULL, NULL, NULL),
('9068a7d1-69a3-4162-aea0-9845cf3d75df', 'ea68fb54-043e-43c2-aae2-c200af6d2034', 2, pg_temp.acct('1100'), 0, 10208.37, pg_temp.loc('PV'), NULL, 'a14b0f34-b13d-4e9b-8eb6-46b87965b003', NULL, NULL, NULL, NULL, NULL),
('d227948f-4af3-4746-903a-dfc1feb52791', '1c0d9286-7b6a-44c9-b157-2b0216fab8db', 1, pg_temp.acct('1200'), 7988.91, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS304-SH-N4-16GA-48120'), 'f9012851-3f5f-42fd-9985-b67510e7049c', NULL, NULL),
('c3762f3a-1214-42b0-bf55-4e8668acfd82', '1c0d9286-7b6a-44c9-b157-2b0216fab8db', 2, pg_temp.acct('2000'), 0, 7988.91, pg_temp.loc('PV'), 'METALS', NULL, pg_temp.org('NAS-GHENT'), pg_temp.product('SS304-SH-N4-16GA-48120'), 'f9012851-3f5f-42fd-9985-b67510e7049c', NULL, NULL),
('0932e640-258f-423c-b413-a1547e17658d', 'e5a21a4b-447c-43ba-93d0-92eb4b80c093', 1, pg_temp.acct('1200'), 7988.91, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS304-SH-N4-16GA-48120'), 'f6b78150-3c2f-46bf-bb31-60484ab1d148', NULL, NULL),
('029cfe17-ec7a-447a-9f61-fcaa1198ee19', 'e5a21a4b-447c-43ba-93d0-92eb4b80c093', 2, pg_temp.acct('2000'), 0, 7988.91, pg_temp.loc('PV'), 'METALS', NULL, pg_temp.org('NAS-GHENT'), pg_temp.product('SS304-SH-N4-16GA-48120'), 'f6b78150-3c2f-46bf-bb31-60484ab1d148', NULL, NULL),
('ea18d3d2-5d1d-472f-adee-199130eae00a', '3ebf24d0-fbe5-41b1-bda9-976ba8884769', 1, pg_temp.acct('1200'), 1883.44, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS304L-PL-0500-60120'), 'd0e373a5-0cae-42bb-8c91-f8d8237c9d33', NULL, NULL),
('c60349f9-5e18-462f-b27d-09585914257a', '3ebf24d0-fbe5-41b1-bda9-976ba8884769', 2, pg_temp.acct('2000'), 0, 1883.44, pg_temp.loc('PV'), 'METALS', NULL, pg_temp.org('NAS-GHENT'), pg_temp.product('SS304L-PL-0500-60120'), 'd0e373a5-0cae-42bb-8c91-f8d8237c9d33', NULL, NULL),
('d0ee9a2e-4907-4dd8-9d9a-9a66f71cccfc', '493541f3-5c17-41e1-b57f-a87c93eda053', 1, pg_temp.acct('1200'), 1883.44, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS304L-PL-0500-60120'), '75eaac29-f122-4d20-b646-8b7a427ff4c4', NULL, NULL),
('ba22a368-ec2e-4819-922b-19ea33dc7c71', '493541f3-5c17-41e1-b57f-a87c93eda053', 2, pg_temp.acct('2000'), 0, 1883.44, pg_temp.loc('PV'), 'METALS', NULL, pg_temp.org('NAS-GHENT'), pg_temp.product('SS304L-PL-0500-60120'), '75eaac29-f122-4d20-b646-8b7a427ff4c4', NULL, NULL),
('4689f7fd-0a92-4f08-b160-10e628371c30', '1caf4b4e-18d4-433b-9798-c58f268abc0f', 1, pg_temp.acct('1200'), 1883.44, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS304L-PL-0500-60120'), '4db995fc-2ee8-4d46-9d02-bdf5e1270c7d', NULL, NULL),
('328db9f9-faa8-4671-9dba-4b55c04ea6a5', '1caf4b4e-18d4-433b-9798-c58f268abc0f', 2, pg_temp.acct('2000'), 0, 1883.44, pg_temp.loc('PV'), 'METALS', NULL, pg_temp.org('NAS-GHENT'), pg_temp.product('SS304L-PL-0500-60120'), '4db995fc-2ee8-4d46-9d02-bdf5e1270c7d', NULL, NULL),
('06b5ff37-1c28-414d-8f29-6cbfb9ead3c9', '00ce0c0f-f3b1-444c-b670-38b20785e48c', 1, pg_temp.acct('1200'), 1332.17, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS316L-PL-0375-4896'), '0f6849a9-8a56-4d4d-81dc-e53138de205f', NULL, NULL),
('e68aece7-2029-44b2-86a4-fab8e111d4a5', '00ce0c0f-f3b1-444c-b670-38b20785e48c', 2, pg_temp.acct('2000'), 0, 1332.17, pg_temp.loc('PV'), 'METALS', NULL, pg_temp.org('NAS-GHENT'), pg_temp.product('SS316L-PL-0375-4896'), '0f6849a9-8a56-4d4d-81dc-e53138de205f', NULL, NULL),
('5bda6bf0-a76a-4c1d-b39a-05a8d5fcd4ac', '04358a1d-2f40-45af-93f5-14236fa46959', 1, pg_temp.acct('1200'), 1332.17, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS316L-PL-0375-4896'), '52c52b87-3a3a-4f9f-af69-38259c81b282', NULL, NULL),
('5b174554-8888-49cc-855f-5c3a8236c142', '04358a1d-2f40-45af-93f5-14236fa46959', 2, pg_temp.acct('2000'), 0, 1332.17, pg_temp.loc('PV'), 'METALS', NULL, pg_temp.org('NAS-GHENT'), pg_temp.product('SS316L-PL-0375-4896'), '52c52b87-3a3a-4f9f-af69-38259c81b282', NULL, NULL),
('914c87fd-26a7-4706-b333-bfe8113174a8', 'ad12df5f-e610-4264-87cf-ddd78ed756e1', 1, pg_temp.acct('1200'), 9350.73, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS316-SH-N4-16GA-4896'), '0d0cf997-63bf-4f02-ae17-7437937e180d', NULL, NULL),
('21231cc6-a8cc-4b55-98ef-b9896e994d35', 'ad12df5f-e610-4264-87cf-ddd78ed756e1', 2, pg_temp.acct('2000'), 0, 9350.73, pg_temp.loc('PV'), 'METALS', NULL, pg_temp.org('NAS-GHENT'), pg_temp.product('SS316-SH-N4-16GA-4896'), '0d0cf997-63bf-4f02-ae17-7437937e180d', NULL, NULL),
('e81941d6-1e28-4c9f-b58f-4d3fa1eeb711', '0b23022f-a57f-454f-9775-25d42b67028f', 1, pg_temp.acct('1200'), 9350.73, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS316-SH-N4-16GA-4896'), 'e56ada04-ae94-4739-ab36-34e5fbf36200', NULL, NULL),
('e05bfdfb-388d-4880-8ed6-5c0e9a4ce614', '0b23022f-a57f-454f-9775-25d42b67028f', 2, pg_temp.acct('2000'), 0, 9350.73, pg_temp.loc('PV'), 'METALS', NULL, pg_temp.org('NAS-GHENT'), pg_temp.product('SS316-SH-N4-16GA-4896'), 'e56ada04-ae94-4739-ab36-34e5fbf36200', NULL, NULL),
('48c48284-3c75-4145-a64c-95a339c65f8a', 'b41bc125-6b9d-4608-aeb9-65d3debe91d8', 1, pg_temp.acct('1200'), 9350.73, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS316-SH-N4-16GA-4896'), '0b326c1c-d45d-4b37-b411-2751b936f94d', NULL, NULL),
('cbc438dd-2a2c-45a2-879f-2a9e5ec8770d', 'b41bc125-6b9d-4608-aeb9-65d3debe91d8', 2, pg_temp.acct('2000'), 0, 9350.73, pg_temp.loc('PV'), 'METALS', NULL, pg_temp.org('NAS-GHENT'), pg_temp.product('SS316-SH-N4-16GA-4896'), '0b326c1c-d45d-4b37-b411-2751b936f94d', NULL, NULL),
('c2dfbeee-5245-4e63-9446-ce4e6a9eaef2', '9e16a7d4-98bc-4d43-be0e-c6f0514f2158', 1, pg_temp.acct('1000'), 781.1, 0, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('1566441b-561a-45b2-b1ae-0c03450d15c9', '9e16a7d4-98bc-4d43-be0e-c6f0514f2158', 2, pg_temp.acct('1100'), 0, 781.1, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('a33129af-a9bf-4c15-a948-a72bd58c3d89', '2017a476-6f25-4016-8046-8dac5861032d', 1, pg_temp.acct('1200'), 7.02, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('RD-1018-1500'), pg_temp.coil('L2-26-100115'), NULL, NULL),
('072955c3-542d-40a3-acd6-200936280dcf', '2017a476-6f25-4016-8046-8dac5861032d', 2, pg_temp.acct('5000'), 0, 7.02, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('RD-1018-1500'), pg_temp.coil('L2-26-100115'), NULL, NULL),
('726cef16-12e0-4012-8293-ec31b4255107', '7fbc497f-9382-4799-b0a4-03d2de78ee3c', 1, pg_temp.acct('5300'), 7.02, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('RD-1018-1500'), pg_temp.coil('L2-26-100115'), NULL, NULL),
('ad1788f0-7a8f-4f50-90b3-33e0d03a49c7', '7fbc497f-9382-4799-b0a4-03d2de78ee3c', 2, pg_temp.acct('1200'), 0, 7.02, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('RD-1018-1500'), pg_temp.coil('L2-26-100115'), NULL, NULL),
('759099f7-d65d-46db-babc-1b34b9a69e7b', '14c7e53d-8089-4431-84d0-16f77c0ce4f7', 1, pg_temp.acct('4300'), 9.29, 0, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('RD-1018-1500'), NULL, NULL, NULL),
('5c4d93cc-a225-49c5-9f32-1b8fd5316335', '14c7e53d-8089-4431-84d0-16f77c0ce4f7', 2, pg_temp.acct('1100'), 0, 9.29, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('54f34761-9f75-4a5f-b4fc-3e418a8c2ef8', '335bb090-1e1b-4abc-bec9-44f504880d25', 1, pg_temp.acct('1000'), 410.11, 0, pg_temp.loc('L2'), NULL, 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, NULL, NULL, NULL, NULL),
('7484238c-e8a6-4834-8e84-89a462f07e92', '335bb090-1e1b-4abc-bec9-44f504880d25', 2, pg_temp.acct('1100'), 0, 410.11, pg_temp.loc('L2'), NULL, 'c39b0e68-9f47-4767-9723-096e06a93cb0', NULL, NULL, NULL, NULL, NULL),
('c6f6a1b3-2384-4bd6-9637-65af847cfaa9', 'bac6902b-0293-4896-8151-19175e5bb39d', 1, pg_temp.acct('1000'), 1345.48, 0, pg_temp.loc('CT'), NULL, '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, NULL, NULL, NULL, NULL),
('3d1ce862-0723-414c-96f7-a2cd6ed77c18', 'bac6902b-0293-4896-8151-19175e5bb39d', 2, pg_temp.acct('1100'), 0, 1345.48, pg_temp.loc('CT'), NULL, '5bc4ab3b-8c71-4bdf-a29f-3a99c1093afd', NULL, NULL, NULL, NULL, NULL),
('ac6dc4c1-a4da-4772-b862-079b78090022', 'f731eade-7b67-447a-9065-16abdd22c50a', 1, pg_temp.acct('5000'), 25.52, 0, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('TR-A500-B-4000X2000X0120'), pg_temp.coil('BC-26-100198'), NULL, NULL),
('3e4c1aae-4136-46ac-9848-9c0aedb0a9f5', 'f731eade-7b67-447a-9065-16abdd22c50a', 2, pg_temp.acct('1200'), 0, 25.52, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-B-4000X2000X0120'), pg_temp.coil('BC-26-100198'), NULL, NULL),
('9fa1e90c-8b67-4a34-9b69-9e21a9ede18b', '559cbc78-ae76-42aa-aebc-08b5ed5be228', 1, pg_temp.acct('5000'), 637.18, 0, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('SH-CR-18GA-3696'), pg_temp.coil('BC-26-100063'), NULL, NULL),
('f9a1af04-2af4-4763-ac92-21a5afdfd10f', '559cbc78-ae76-42aa-aebc-08b5ed5be228', 2, pg_temp.acct('1200'), 0, 637.18, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('SH-CR-18GA-3696'), pg_temp.coil('BC-26-100063'), NULL, NULL),
('dbbf6a3d-c362-45c3-8551-bceeed0acb55', 'cd11c868-07f4-4ec0-b702-ba9c63981923', 1, pg_temp.acct('1100'), 899.6, 0, pg_temp.loc('BC'), NULL, 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, NULL, NULL, NULL, NULL),
('ecbce1d3-27d9-4e47-8f19-dfc89d6b4ccc', 'cd11c868-07f4-4ec0-b702-ba9c63981923', 2, pg_temp.acct('4000'), 0, 34.55, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('TR-A500-B-4000X2000X0120'), NULL, NULL, NULL),
('dcb32b1e-7f19-4c8e-a027-7b360cb9853c', 'cd11c868-07f4-4ec0-b702-ba9c63981923', 3, pg_temp.acct('4000'), 0, 865.05, pg_temp.loc('BC'), 'METALS', 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, pg_temp.product('SH-CR-18GA-3696'), NULL, NULL, NULL),
('d6293e6e-ef2f-41b3-a526-4bb682f684cc', '6b8e2aa3-1289-4117-948c-09e0f2df1006', 1, pg_temp.acct('5000'), 35.21, 0, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('PI-A53-212-S40'), pg_temp.coil('CT-26-100315'), NULL, NULL),
('43f857ef-676b-4e54-9ae2-af1a52898aea', '6b8e2aa3-1289-4117-948c-09e0f2df1006', 2, pg_temp.acct('1200'), 0, 35.21, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PI-A53-212-S40'), pg_temp.coil('CT-26-100315'), NULL, NULL),
('f493609d-9260-41bd-850f-8e25ac5a1866', '6ae68adf-506c-46df-80f8-ba61617b5539', 1, pg_temp.acct('1100'), 50.32, 0, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, NULL, NULL),
('b56ff9c5-b93b-401c-86d5-8574e446e182', '6ae68adf-506c-46df-80f8-ba61617b5539', 2, pg_temp.acct('4000'), 0, 47.47, pg_temp.loc('CT'), 'METALS', '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, pg_temp.product('PI-A53-212-S40'), NULL, NULL, NULL),
('95af9ba2-ca27-43f7-b30b-780fab85c914', '6ae68adf-506c-46df-80f8-ba61617b5539', 3, pg_temp.acct('2100'), 0, 2.85, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, 'MI', NULL),
('bca9cb9c-d31b-4806-bac8-8e481d25d5fb', 'b607a1ac-d0d6-4443-8429-5d966ecafed5', 1, pg_temp.acct('5000'), 18.88, 0, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('FL-A36HR-0500X2000'), pg_temp.coil('L2-26-100144'), NULL, NULL),
('0cd9dd80-db12-412c-8421-663e3877beb1', 'b607a1ac-d0d6-4443-8429-5d966ecafed5', 2, pg_temp.acct('1200'), 0, 18.88, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('FL-A36HR-0500X2000'), pg_temp.coil('L2-26-100144'), NULL, NULL),
('99d01149-c981-403f-b955-7b271641f920', '3acb90fb-f691-4524-9e7a-c616e395846a', 1, pg_temp.acct('5000'), 1032.8, 0, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('PL-AR400-0188-96240'), pg_temp.coil('L2-26-100043'), NULL, NULL),
('787a142d-8591-434e-81b4-0daf6672de25', '3acb90fb-f691-4524-9e7a-c616e395846a', 2, pg_temp.acct('1200'), 0, 1032.8, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('PL-AR400-0188-96240'), pg_temp.coil('L2-26-100043'), NULL, NULL),
('e14fc69a-8e01-4df5-8d5b-b551914b24c8', '2f6d66e5-3d89-4fc1-afdf-8ea73e1c017f', 1, pg_temp.acct('1100'), 1426.82, 0, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('ef3d9b89-257a-47c0-b9b1-50bc0b136bd3', '2f6d66e5-3d89-4fc1-afdf-8ea73e1c017f', 2, pg_temp.acct('4000'), 0, 26.57, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('FL-A36HR-0500X2000'), NULL, NULL, NULL),
('98016859-358a-4b87-8eb6-d0b08929c509', '2f6d66e5-3d89-4fc1-afdf-8ea73e1c017f', 3, pg_temp.acct('4000'), 0, 1400.25, pg_temp.loc('L2'), 'METALS', '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, pg_temp.product('PL-AR400-0188-96240'), NULL, NULL, NULL),
('8a2c310c-3662-4cae-9a3c-49b281d8e7be', 'f66cfe8a-59d1-4d88-b1d3-e36aaf6755a6', 1, pg_temp.acct('1000'), 2453.56, 0, pg_temp.loc('CT'), NULL, '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, NULL, NULL, NULL, NULL),
('7bdfabb9-4ec5-47c2-8383-b39e6814a71f', 'f66cfe8a-59d1-4d88-b1d3-e36aaf6755a6', 2, pg_temp.acct('1100'), 0, 2453.56, pg_temp.loc('CT'), NULL, '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, NULL, NULL, NULL, NULL),
('ae56f83d-2cd6-4728-a764-7174c92a73df', 'a123ef01-c3cc-4757-8886-e75c6838ad2e', 1, pg_temp.acct('1000'), 460.18, 0, pg_temp.loc('L2'), NULL, '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, NULL, NULL, NULL, NULL),
('9fd1afc1-f1de-4c1d-8e40-943195864771', 'a123ef01-c3cc-4757-8886-e75c6838ad2e', 2, pg_temp.acct('1100'), 0, 460.18, pg_temp.loc('L2'), NULL, '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, NULL, NULL, NULL, NULL),
('ee534e92-c670-450c-ad20-e7b696f845f5', '7096833e-a74b-4989-8652-e7b0df06e5e4', 1, pg_temp.acct('5000'), 400.47, 0, pg_temp.loc('PV'), 'METALS', '6215f657-97cc-43e8-9ecc-a5a62924556a', NULL, pg_temp.product('PL-AR500-0250-72144'), pg_temp.coil('PV-26-100047'), NULL, NULL),
('2218845c-eae0-4439-a965-addff7c1e8e1', '7096833e-a74b-4989-8652-e7b0df06e5e4', 2, pg_temp.acct('1200'), 0, 400.47, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('PL-AR500-0250-72144'), pg_temp.coil('PV-26-100047'), NULL, NULL),
('374da310-5f07-447f-8235-a23a2fa7c740', '15d0d928-792c-4f23-a0db-ab06419a2871', 1, pg_temp.acct('1100'), 623.07, 0, pg_temp.loc('PV'), NULL, '6215f657-97cc-43e8-9ecc-a5a62924556a', NULL, NULL, NULL, NULL, NULL),
('734f5103-7804-416f-a81d-e3243b4fc3ac', '15d0d928-792c-4f23-a0db-ab06419a2871', 2, pg_temp.acct('4000'), 0, 587.8, pg_temp.loc('PV'), 'METALS', '6215f657-97cc-43e8-9ecc-a5a62924556a', NULL, pg_temp.product('PL-AR500-0250-72144'), NULL, NULL, NULL),
('de743f0d-4a01-44f7-aeeb-fe525870e166', '15d0d928-792c-4f23-a0db-ab06419a2871', 3, pg_temp.acct('2100'), 0, 35.27, pg_temp.loc('PV'), NULL, '6215f657-97cc-43e8-9ecc-a5a62924556a', NULL, NULL, NULL, 'MI', NULL),
('b955b01d-dbf5-4c43-b9c4-295ab6b33f0c', 'fcc8b3e9-d516-4123-ae9f-3eefd618f445', 1, pg_temp.acct('1000'), 77.82, 0, pg_temp.loc('JX'), NULL, '98c065af-aff1-43d6-810c-e9aae3d457bb', NULL, NULL, NULL, NULL, NULL),
('755c645e-4187-4c3f-a961-589b299dc0f5', 'fcc8b3e9-d516-4123-ae9f-3eefd618f445', 2, pg_temp.acct('1100'), 0, 77.82, pg_temp.loc('JX'), NULL, '98c065af-aff1-43d6-810c-e9aae3d457bb', NULL, NULL, NULL, NULL, NULL),
('183a88c5-2f89-412a-8d1a-30d977317c62', '142b13d5-19f4-430d-92c0-f59dc5d77d06', 1, pg_temp.acct('1300'), 938.06, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0313-96240'), pg_temp.coil('CT-26-100012'), NULL, NULL),
('27e2fb40-2861-4926-82bc-27600aa80d48', '142b13d5-19f4-430d-92c0-f59dc5d77d06', 2, pg_temp.acct('1200'), 0, 938.06, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0313-96240'), pg_temp.coil('CT-26-100012'), NULL, NULL),
('b656ea2d-38f4-4a30-8047-33be1d07e7a9', '22904c42-8b93-4d8e-bd3b-5a476fa2f2f7', 1, pg_temp.acct('1300'), 697.72, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0750-60120'), pg_temp.coil('CT-26-100032'), NULL, NULL),
('c7592560-9665-408a-a189-9a7b5ae4d06d', '22904c42-8b93-4d8e-bd3b-5a476fa2f2f7', 2, pg_temp.acct('1200'), 0, 697.72, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0750-60120'), pg_temp.coil('CT-26-100032'), NULL, NULL),
('852e794e-f15e-4cb8-b433-0b1aa64a8fe9', '4b25284d-d577-40e3-bcbd-c47672afcc2c', 1, pg_temp.acct('5000'), 1947.21, 0, pg_temp.loc('JX'), 'METALS', '40bc02c3-d096-41d6-bf41-31e9c92863b5', NULL, pg_temp.product('AL3003-SH-0025-4896'), pg_temp.coil('JX-26-100450'), NULL, NULL),
('1b5882e3-ef28-45b9-b9f9-54d3d701741c', '4b25284d-d577-40e3-bcbd-c47672afcc2c', 2, pg_temp.acct('1200'), 0, 1947.21, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('AL3003-SH-0025-4896'), pg_temp.coil('JX-26-100450'), NULL, NULL),
('63d0287a-a760-4bf7-957d-31dfb4de2c99', '0e8e8ad8-8ada-4ff7-9754-29009caa85d6', 1, pg_temp.acct('1100'), 2794.14, 0, pg_temp.loc('JX'), NULL, '40bc02c3-d096-41d6-bf41-31e9c92863b5', NULL, NULL, NULL, NULL, NULL),
('47e693bc-ba02-4135-a18b-cf3e4ca7b890', '0e8e8ad8-8ada-4ff7-9754-29009caa85d6', 2, pg_temp.acct('4000'), 0, 2794.14, pg_temp.loc('JX'), 'METALS', '40bc02c3-d096-41d6-bf41-31e9c92863b5', NULL, pg_temp.product('AL3003-SH-0025-4896'), NULL, NULL, NULL),
('7ec76fab-13e0-40bc-949a-0cab035c1016', 'a8851aaa-04bd-41af-ba8f-6a75075061cd', 1, pg_temp.acct('1200'), 938.06, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0313-96240'), pg_temp.coil('CT-26-100012'), NULL, NULL),
('68695599-c8d2-4eac-ac56-04d989b12513', 'a8851aaa-04bd-41af-ba8f-6a75075061cd', 2, pg_temp.acct('1300'), 0, 938.06, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0313-96240'), pg_temp.coil('CT-26-100012'), NULL, NULL),
('53a5429d-26fe-4cff-8883-4b818f900592', '0cafb18e-b1c3-47be-b823-7a771d05918d', 1, pg_temp.acct('1200'), 697.72, 0, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0750-60120'), pg_temp.coil('CT-26-100032'), NULL, NULL),
('b440c14f-1004-4289-b5b0-a6dca7aed190', '0cafb18e-b1c3-47be-b823-7a771d05918d', 2, pg_temp.acct('1300'), 0, 697.72, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-0750-60120'), pg_temp.coil('CT-26-100032'), NULL, NULL),
('2d093515-2bc1-4306-8d50-8eabbe04920b', '50f4512e-16cc-4726-8911-8c1e94f21f96', 1, pg_temp.acct('5000'), 1687.58, 0, pg_temp.loc('CT'), 'METALS', '2d4d1408-f883-4a8c-934b-d012e44628f3', NULL, pg_temp.product('AL5052-SH-0063-4896'), pg_temp.coil('CT-26-100505'), NULL, NULL),
('a598fe8b-7005-4c33-8f50-6215df9c12d0', '50f4512e-16cc-4726-8911-8c1e94f21f96', 2, pg_temp.acct('1200'), 0, 1687.58, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('AL5052-SH-0063-4896'), pg_temp.coil('CT-26-100505'), NULL, NULL),
('030a89c9-d6e1-45c0-a84a-d0ab2c9c2d04', '63eca8c9-51c3-4016-b883-6e4537c6bb2a', 1, pg_temp.acct('1100'), 2468.82, 0, pg_temp.loc('CT'), NULL, '2d4d1408-f883-4a8c-934b-d012e44628f3', NULL, NULL, NULL, NULL, NULL),
('c4620116-9330-4b75-8805-87c11dadcd2c', '63eca8c9-51c3-4016-b883-6e4537c6bb2a', 2, pg_temp.acct('4000'), 0, 2329.08, pg_temp.loc('CT'), 'METALS', '2d4d1408-f883-4a8c-934b-d012e44628f3', NULL, pg_temp.product('AL5052-SH-0063-4896'), NULL, NULL, NULL),
('fb3bff74-352a-4acc-a183-16231e191010', '63eca8c9-51c3-4016-b883-6e4537c6bb2a', 3, pg_temp.acct('2100'), 0, 139.74, pg_temp.loc('CT'), NULL, '2d4d1408-f883-4a8c-934b-d012e44628f3', NULL, NULL, NULL, 'MI', NULL),
('e5fb0b6d-b6ab-48fa-a231-904acc81d69f', '711120d2-76c7-4f19-a184-3ba65321df39', 1, pg_temp.acct('5000'), 74.26, 0, pg_temp.loc('BC'), 'METALS', '9f646503-efd9-430b-ab0b-a20d882162e9', NULL, pg_temp.product('RD-4140-HT-2000'), pg_temp.coil('BC-26-100134'), NULL, NULL),
('40233b82-17c5-4077-b7e5-baa6b470078a', '711120d2-76c7-4f19-a184-3ba65321df39', 2, pg_temp.acct('1200'), 0, 74.26, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('RD-4140-HT-2000'), pg_temp.coil('BC-26-100134'), NULL, NULL),
('1a0fa626-4ce8-4f63-8d61-a3e41c02f40d', '507b9efa-58f7-4ebb-8b50-c8ca79570433', 1, pg_temp.acct('1100'), 104.03, 0, pg_temp.loc('BC'), NULL, '9f646503-efd9-430b-ab0b-a20d882162e9', NULL, NULL, NULL, NULL, NULL),
('e672b33c-bd12-45f1-a01f-2189132f1d28', '507b9efa-58f7-4ebb-8b50-c8ca79570433', 2, pg_temp.acct('4000'), 0, 104.03, pg_temp.loc('BC'), 'METALS', '9f646503-efd9-430b-ab0b-a20d882162e9', NULL, pg_temp.product('RD-4140-HT-2000'), NULL, NULL, NULL),
('e307e109-8211-4065-9925-894a1270c33f', 'b4cfb361-9142-4e29-9dad-8e8429f9bfd7', 1, pg_temp.acct('1000'), 2122.92, 0, pg_temp.loc('BC'), NULL, 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, NULL, NULL, NULL, NULL),
('64b8a3f6-0064-493a-a637-8a7b9ac78bba', 'b4cfb361-9142-4e29-9dad-8e8429f9bfd7', 2, pg_temp.acct('1100'), 0, 2122.92, pg_temp.loc('BC'), NULL, 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, NULL, NULL, NULL, NULL),
('c997ea5c-fd39-44f5-871c-8d5a879c88c6', '1f4042ad-b0c7-493c-9e03-d9aa0f0ea26b', 1, pg_temp.acct('1000'), 3820.67, 0, pg_temp.loc('JX'), NULL, '98c065af-aff1-43d6-810c-e9aae3d457bb', NULL, NULL, NULL, NULL, NULL),
('0d03aee9-134b-4bf0-be92-6ec33b9a7b89', '1f4042ad-b0c7-493c-9e03-d9aa0f0ea26b', 2, pg_temp.acct('1100'), 0, 3820.67, pg_temp.loc('JX'), NULL, '98c065af-aff1-43d6-810c-e9aae3d457bb', NULL, NULL, NULL, NULL, NULL),
('0dc2bd63-b55a-4fb1-bfca-1c5a31cbe6f6', '2b4bc250-217a-49cd-9053-237d90614443', 1, pg_temp.acct('1000'), 642.82, 0, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('74c24999-8317-442e-aa39-351951d7f33a', '2b4bc250-217a-49cd-9053-237d90614443', 2, pg_temp.acct('1100'), 0, 642.82, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('48bb337c-6852-47f8-a829-59a56589fbfb', '23c0add0-ea14-41db-85d5-a19842affd9a', 1, pg_temp.acct('1000'), 6418.95, 0, pg_temp.loc('BC'), NULL, '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, NULL, NULL, NULL, NULL),
('e025b5a9-0136-44c6-9e88-ac229bf4c2e1', '23c0add0-ea14-41db-85d5-a19842affd9a', 2, pg_temp.acct('1100'), 0, 6418.95, pg_temp.loc('BC'), NULL, '2abcb1f0-505f-4458-aabe-9d93fbeb3495', NULL, NULL, NULL, NULL, NULL),
('b3176bab-76c6-432d-b9e7-8e7e0dbc4f5d', '4a42c4db-2dca-4ec3-8c03-cb92e5f4c5f4', 1, pg_temp.acct('1000'), 266.19, 0, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, NULL, NULL),
('1732e26c-c4da-4628-a3cf-a221dde84d07', '4a42c4db-2dca-4ec3-8c03-cb92e5f4c5f4', 2, pg_temp.acct('1100'), 0, 266.19, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, NULL, NULL),
('f5bc84c7-726e-46d5-abfc-a4fd6dd09d28', '3f2245b8-bcf4-418e-8a1d-d94986755152', 1, pg_temp.acct('1200'), 1467.8, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL6061-PL-0750-48144'), '5542b205-a7bb-4dfc-a9fc-fac838eb11ab', NULL, NULL),
('90d9f36c-bc25-4517-9ded-30fb949ae07c', '3f2245b8-bcf4-418e-8a1d-d94986755152', 2, pg_temp.acct('2000'), 0, 1467.8, pg_temp.loc('BC'), 'METALS', NULL, pg_temp.org('KAISER-TRENTWOOD'), pg_temp.product('AL6061-PL-0750-48144'), '5542b205-a7bb-4dfc-a9fc-fac838eb11ab', NULL, NULL),
('538924f7-ee51-457a-be44-146e8e9a1504', '4e3cd19f-8fe7-451e-a73d-0de19a74487a', 1, pg_temp.acct('1200'), 1467.8, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL6061-PL-0750-48144'), '1b798cc7-d9e8-46bf-97d2-90d43b854ccd', NULL, NULL),
('7e7c38e5-68d4-4cfa-a9d6-9533403167c8', '4e3cd19f-8fe7-451e-a73d-0de19a74487a', 2, pg_temp.acct('2000'), 0, 1467.8, pg_temp.loc('BC'), 'METALS', NULL, pg_temp.org('KAISER-TRENTWOOD'), pg_temp.product('AL6061-PL-0750-48144'), '1b798cc7-d9e8-46bf-97d2-90d43b854ccd', NULL, NULL),
('9915da88-700a-470a-98b0-d43857eda47f', '49159767-7d7a-4d99-8a09-376177640fb2', 1, pg_temp.acct('1200'), 1467.8, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL6061-PL-0750-48144'), 'fe479c22-c876-4590-9e30-313c950be749', NULL, NULL),
('ac112ded-0d39-4547-90c6-0b11f24911e7', '49159767-7d7a-4d99-8a09-376177640fb2', 2, pg_temp.acct('2000'), 0, 1467.8, pg_temp.loc('BC'), 'METALS', NULL, pg_temp.org('KAISER-TRENTWOOD'), pg_temp.product('AL6061-PL-0750-48144'), 'fe479c22-c876-4590-9e30-313c950be749', NULL, NULL),
('19d6224a-7335-4fb2-a07f-77d496fa045b', 'a25a1f01-a5e6-4860-b217-242f9816c8a9', 1, pg_temp.acct('1200'), 1467.8, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL6061-PL-0750-48144'), 'e58bd56a-38b3-4e76-a5c0-ede06e5c41db', NULL, NULL),
('62c581a2-c391-467e-9afd-a575d670bea1', 'a25a1f01-a5e6-4860-b217-242f9816c8a9', 2, pg_temp.acct('2000'), 0, 1467.8, pg_temp.loc('BC'), 'METALS', NULL, pg_temp.org('KAISER-TRENTWOOD'), pg_temp.product('AL6061-PL-0750-48144'), 'e58bd56a-38b3-4e76-a5c0-ede06e5c41db', NULL, NULL),
('0bd8dd14-6916-4a09-aae2-7ecb9e8ca199', '325bbcf0-b46b-40df-a4f6-1fa4bf0ffa49', 1, pg_temp.acct('1200'), 4844.45, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL5052-SH-0032-4896'), 'f340bdd4-30e9-426b-b259-c5bd4a914bfc', NULL, NULL),
('45073f9a-589e-401d-a22c-9f08851ba8dc', '325bbcf0-b46b-40df-a4f6-1fa4bf0ffa49', 2, pg_temp.acct('2000'), 0, 4844.45, pg_temp.loc('BC'), 'METALS', NULL, pg_temp.org('KAISER-TRENTWOOD'), pg_temp.product('AL5052-SH-0032-4896'), 'f340bdd4-30e9-426b-b259-c5bd4a914bfc', NULL, NULL),
('f7178c90-0de1-4f35-aaa0-9e9d750d8b97', '7d8534ff-2c16-40e6-b6e8-2136dcf1c48d', 1, pg_temp.acct('1200'), 4844.45, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL5052-SH-0032-4896'), '53c45619-46b6-4461-b01e-31d2949bd169', NULL, NULL),
('20429ce8-e01c-4be0-a8ff-96d9fbb31072', '7d8534ff-2c16-40e6-b6e8-2136dcf1c48d', 2, pg_temp.acct('2000'), 0, 4844.45, pg_temp.loc('BC'), 'METALS', NULL, pg_temp.org('KAISER-TRENTWOOD'), pg_temp.product('AL5052-SH-0032-4896'), '53c45619-46b6-4461-b01e-31d2949bd169', NULL, NULL),
('38aa5a17-3062-44c3-9109-8a3903920b86', 'f6d061fd-4af1-493b-a6be-862d116c30a2', 1, pg_temp.acct('1200'), 4844.45, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL5052-SH-0032-4896'), 'fa7d1669-2c35-434e-9f51-f66ef7097644', NULL, NULL),
('1bf4f974-50e5-4ae4-8b33-6a55fdcae5ad', 'f6d061fd-4af1-493b-a6be-862d116c30a2', 2, pg_temp.acct('2000'), 0, 4844.45, pg_temp.loc('BC'), 'METALS', NULL, pg_temp.org('KAISER-TRENTWOOD'), pg_temp.product('AL5052-SH-0032-4896'), 'fa7d1669-2c35-434e-9f51-f66ef7097644', NULL, NULL),
('c1a0bde9-f0e6-442e-aa31-668c37cf776f', '27f4ea5a-0cc0-4bb6-a222-6cb63c91e2d0', 1, pg_temp.acct('1200'), 3142.06, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL3003-SH-0025-4896'), 'eaa162f3-fca3-4528-a1c4-e277130606d1', NULL, NULL),
('e77f0c57-8125-4939-874a-ce344226b0df', '27f4ea5a-0cc0-4bb6-a222-6cb63c91e2d0', 2, pg_temp.acct('2000'), 0, 3142.06, pg_temp.loc('BC'), 'METALS', NULL, pg_temp.org('KAISER-TRENTWOOD'), pg_temp.product('AL3003-SH-0025-4896'), 'eaa162f3-fca3-4528-a1c4-e277130606d1', NULL, NULL),
('a1c9cc95-3eed-4934-95e3-2b186d3f3a6e', 'a565da6f-69a2-44f2-81cf-eebf9bf2ac06', 1, pg_temp.acct('1200'), 3142.06, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL3003-SH-0025-4896'), '5b8e0cb3-5b2b-41d8-b7ad-8bb975c20753', NULL, NULL),
('3474d0b9-0b3f-4dfa-bffd-6b97c938122c', 'a565da6f-69a2-44f2-81cf-eebf9bf2ac06', 2, pg_temp.acct('2000'), 0, 3142.06, pg_temp.loc('BC'), 'METALS', NULL, pg_temp.org('KAISER-TRENTWOOD'), pg_temp.product('AL3003-SH-0025-4896'), '5b8e0cb3-5b2b-41d8-b7ad-8bb975c20753', NULL, NULL),
('32005c9f-1190-4d3b-bec5-f023f2df0929', 'a782521e-3572-4114-8e28-7d09ebf36e9a', 1, pg_temp.acct('1200'), 3142.06, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('AL3003-SH-0025-4896'), '9bdfb30f-8b95-4e2d-a116-d6ce919abad2', NULL, NULL),
('7f3fcd45-8c61-4986-88be-86101a5f2627', 'a782521e-3572-4114-8e28-7d09ebf36e9a', 2, pg_temp.acct('2000'), 0, 3142.06, pg_temp.loc('BC'), 'METALS', NULL, pg_temp.org('KAISER-TRENTWOOD'), pg_temp.product('AL3003-SH-0025-4896'), '9bdfb30f-8b95-4e2d-a116-d6ce919abad2', NULL, NULL),
('e649f407-89ea-4464-859c-86814642d4b7', 'fdfbc8cb-475a-43a6-b147-05efae864cb0', 1, pg_temp.acct('5000'), 420.47, 0, pg_temp.loc('L2'), 'METALS', '9a3dc8fc-5344-48c6-b069-414120381a2a', NULL, pg_temp.product('PL-A572-50-0500-96240'), pg_temp.coil('L2-26-100033'), NULL, NULL),
('59fead1c-e71c-43b2-8414-0202f8ed714d', 'fdfbc8cb-475a-43a6-b147-05efae864cb0', 2, pg_temp.acct('1200'), 0, 420.47, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('PL-A572-50-0500-96240'), pg_temp.coil('L2-26-100033'), NULL, NULL),
('32b96793-0a10-4f2e-b641-a00b3b943e9f', '81366e5d-05ae-4967-89a1-f7e0e8b56be1', 1, pg_temp.acct('5000'), 82.58, 0, pg_temp.loc('L2'), 'METALS', '9a3dc8fc-5344-48c6-b069-414120381a2a', NULL, pg_temp.product('TR-A500-B-3000X2000X0250'), pg_temp.coil('L2-26-100350'), NULL, NULL),
('483fa193-b7b2-4503-9421-f9643f0eeb58', '81366e5d-05ae-4967-89a1-f7e0e8b56be1', 2, pg_temp.acct('1200'), 0, 82.58, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-B-3000X2000X0250'), pg_temp.coil('L2-26-100350'), NULL, NULL),
('77a0f922-4b96-4eda-b635-ad36ea85b341', '4838a1bf-b1e8-45a0-a283-1a264f74309e', 1, pg_temp.acct('5000'), 16.68, 0, pg_temp.loc('L2'), 'METALS', '9a3dc8fc-5344-48c6-b069-414120381a2a', NULL, pg_temp.product('FL-1018CF-0500X3000'), pg_temp.coil('L2-26-100126'), NULL, NULL),
('25054d51-8c79-4fa5-bed4-bc7471951305', '4838a1bf-b1e8-45a0-a283-1a264f74309e', 2, pg_temp.acct('1200'), 0, 16.68, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('FL-1018CF-0500X3000'), pg_temp.coil('L2-26-100126'), NULL, NULL),
('5664cba5-30ab-4ae6-87d5-9d99a93cd513', 'e4f6044b-04be-47fa-a439-1f52a06bcb2d', 1, pg_temp.acct('1100'), 772.67, 0, pg_temp.loc('L2'), NULL, '9a3dc8fc-5344-48c6-b069-414120381a2a', NULL, NULL, NULL, NULL, NULL),
('1bb5ebba-1daf-432e-a5a9-98743fcb90a3', 'e4f6044b-04be-47fa-a439-1f52a06bcb2d', 2, pg_temp.acct('4000'), 0, 629.73, pg_temp.loc('L2'), 'METALS', '9a3dc8fc-5344-48c6-b069-414120381a2a', NULL, pg_temp.product('PL-A572-50-0500-96240'), NULL, NULL, NULL),
('549e686b-fe16-41c6-91b0-c3a5686598a6', 'e4f6044b-04be-47fa-a439-1f52a06bcb2d', 3, pg_temp.acct('4000'), 0, 119.84, pg_temp.loc('L2'), 'METALS', '9a3dc8fc-5344-48c6-b069-414120381a2a', NULL, pg_temp.product('TR-A500-B-3000X2000X0250'), NULL, NULL, NULL),
('b501d4f4-7187-4ba6-9d80-a8b052e56552', 'e4f6044b-04be-47fa-a439-1f52a06bcb2d', 4, pg_temp.acct('4000'), 0, 23.1, pg_temp.loc('L2'), 'METALS', '9a3dc8fc-5344-48c6-b069-414120381a2a', NULL, pg_temp.product('FL-1018CF-0500X3000'), NULL, NULL, NULL),
('5af6fc6c-54f5-48ae-a7c6-6748a4577404', '44f9cff7-fcd5-4a19-9520-af6939cb32c7', 1, pg_temp.acct('1210'), 1631.28, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-16GA-48'), '98182872-5974-4e43-8025-e421e7dba3ec', NULL, NULL),
('18a97567-ec81-4a4c-bb67-07ba5cfff2d8', '44f9cff7-fcd5-4a19-9520-af6939cb32c7', 2, pg_temp.acct('1210'), 1631.28, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-16GA-48'), '6b2f4dad-b665-4705-8a42-0d894b5d7de8', NULL, NULL),
('64369356-24f3-4d3e-8c92-a053a112d232', '44f9cff7-fcd5-4a19-9520-af6939cb32c7', 3, pg_temp.acct('1210'), 1631.28, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-16GA-48'), '358bb023-aca1-46e9-8bde-a8348c2b2f2e', NULL, NULL),
('895b6825-005f-4c30-9c1a-53fa81a6bd4f', '44f9cff7-fcd5-4a19-9520-af6939cb32c7', 4, pg_temp.acct('1210'), 1631.28, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-16GA-48'), '635bb009-a7ff-4d5b-865e-8bcc9e08b66e', NULL, NULL),
('c1d9186a-8af2-43db-ae71-770fd81b5724', '44f9cff7-fcd5-4a19-9520-af6939cb32c7', 5, pg_temp.acct('1210'), 1631.29, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-16GA-48'), '19fd4f82-292b-4465-9d49-898af0898326', NULL, NULL),
('0b94d7d0-cd4d-43bb-b0a3-0190b0bf6c2e', '44f9cff7-fcd5-4a19-9520-af6939cb32c7', 6, pg_temp.acct('5300'), 129.28, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-16GA-48'), pg_temp.coil('CT-26-100133'), NULL, NULL),
('a7001c64-9200-47d0-86d0-883ac0b729cc', '44f9cff7-fcd5-4a19-9520-af6939cb32c7', 7, pg_temp.acct('1200'), 0, 8285.69, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-16GA-48'), pg_temp.coil('CT-26-100133'), NULL, NULL),
('7bbeb1ab-d2f6-4918-9ca6-ee445c2f4637', '44f9cff7-fcd5-4a19-9520-af6939cb32c7', 8, pg_temp.acct('5390'), 0.02, 0, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-16GA-48'), pg_temp.coil('CT-26-100133'), NULL, NULL),
('06338e30-19bc-4f24-9470-aef62ba2b762', '44f9cff7-fcd5-4a19-9520-af6939cb32c7', 9, pg_temp.acct('1200'), 0, 0.02, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('CL-HRPO-16GA-48'), pg_temp.coil('CT-26-100133'), NULL, NULL),
('7ce26bf1-0ef5-429f-a4b1-19dda0c93b90', 'd6e4cf1c-b52a-4731-8a90-305f3b7c60b0', 1, pg_temp.acct('1000'), 648.72, 0, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('8925c684-6982-42ea-85f2-fc8e224f3f08', 'd6e4cf1c-b52a-4731-8a90-305f3b7c60b0', 2, pg_temp.acct('1100'), 0, 648.72, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('21d4b54d-13e8-4f6e-a826-450ea7ca59f5', '868a91d0-72ca-4b8e-8752-a7cee7a83b0e', 1, pg_temp.acct('1000'), 414.62, 0, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, NULL, NULL),
('7e4b2fc4-6a74-460b-adc3-ffe155136bd5', '868a91d0-72ca-4b8e-8752-a7cee7a83b0e', 2, pg_temp.acct('1100'), 0, 414.62, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, NULL, NULL),
('79603eb9-13cf-46f8-82aa-c95490ec58c1', 'd8ce3898-f27b-4933-bb28-2c40ec004f1c', 1, pg_temp.acct('5000'), 795.65, 0, pg_temp.loc('PV'), 'PLASTICS', '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, pg_temp.product('HDPE-SH-NAT-0125-4896'), pg_temp.coil('PV-26-100463'), NULL, NULL),
('89ba6866-7036-4299-a125-4a47c04b2a6f', 'd8ce3898-f27b-4933-bb28-2c40ec004f1c', 2, pg_temp.acct('1200'), 0, 795.65, pg_temp.loc('PV'), 'PLASTICS', NULL, NULL, pg_temp.product('HDPE-SH-NAT-0125-4896'), pg_temp.coil('PV-26-100463'), NULL, NULL),
('2c7297b2-4d2f-49ca-9e0d-95150a81fa81', '5ecb8d15-993b-4e50-b403-177730df3057', 1, pg_temp.acct('5000'), 6065.57, 0, pg_temp.loc('PV'), 'METALS', '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, pg_temp.product('AL6061-SH-0063-4896'), pg_temp.coil('PV-26-100378'), NULL, NULL),
('5fdc115a-a3cf-4c27-a8bb-42eb5eb5ceb7', '5ecb8d15-993b-4e50-b403-177730df3057', 2, pg_temp.acct('1200'), 0, 6065.57, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('AL6061-SH-0063-4896'), pg_temp.coil('PV-26-100378'), NULL, NULL),
('83f1b624-f80a-4954-b071-e4957d25668a', 'bee886c6-6941-4b60-aa96-ac3e57c9e43a', 1, pg_temp.acct('1100'), 9724.36, 0, pg_temp.loc('PV'), NULL, '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, NULL, NULL, NULL, NULL),
('57226f08-36db-4a4e-977b-9800244c5ed6', 'bee886c6-6941-4b60-aa96-ac3e57c9e43a', 2, pg_temp.acct('4000'), 0, 1132.67, pg_temp.loc('PV'), 'PLASTICS', '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, pg_temp.product('HDPE-SH-NAT-0125-4896'), NULL, NULL, NULL),
('33b6ff90-8bab-438b-8cce-1fd169d1def7', 'bee886c6-6941-4b60-aa96-ac3e57c9e43a', 3, pg_temp.acct('4000'), 0, 8591.69, pg_temp.loc('PV'), 'METALS', '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, pg_temp.product('AL6061-SH-0063-4896'), NULL, NULL, NULL),
('6e7fe75c-12c8-4f1d-868d-352e5cfef671', '04e4f53a-6c49-44c6-bcc9-4698addca7e0', 1, pg_temp.acct('5000'), 26.26, 0, pg_temp.loc('JX'), 'METALS', '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, pg_temp.product('FL-1018CF-0500X3000'), pg_temp.coil('JX-26-100151'), NULL, NULL),
('12b73fb1-4f81-4684-b90d-63d71b3c82e0', '04e4f53a-6c49-44c6-bcc9-4698addca7e0', 2, pg_temp.acct('1200'), 0, 26.26, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('FL-1018CF-0500X3000'), pg_temp.coil('JX-26-100151'), NULL, NULL),
('65b0a025-8682-49e3-813a-23ee58efe299', 'd21f8d4a-7f36-48fc-a8f7-8e704330d94e', 1, pg_temp.acct('5000'), 87.88, 0, pg_temp.loc('JX'), 'METALS', '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, pg_temp.product('TR-A500-B-4000X2000X0188'), pg_temp.coil('JX-26-100293'), NULL, NULL),
('9187d47d-f235-44c7-b05d-60c527b0c499', 'd21f8d4a-7f36-48fc-a8f7-8e704330d94e', 2, pg_temp.acct('1200'), 0, 87.88, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-B-4000X2000X0188'), pg_temp.coil('JX-26-100293'), NULL, NULL),
('a1362a3e-c5d0-4bd5-b19a-e77811f8237a', 'd9051733-a0ef-410e-afb8-88a4eda8281b', 1, pg_temp.acct('1100'), 166.23, 0, pg_temp.loc('JX'), NULL, '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, NULL, NULL, NULL, NULL),
('98b9460a-5c66-450d-a7e6-8a43a7c66cdf', 'd9051733-a0ef-410e-afb8-88a4eda8281b', 2, pg_temp.acct('4000'), 0, 37.31, pg_temp.loc('JX'), 'METALS', '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, pg_temp.product('FL-1018CF-0500X3000'), NULL, NULL, NULL),
('ef92687d-b39d-4267-aaf2-64f10bdffce0', 'd9051733-a0ef-410e-afb8-88a4eda8281b', 3, pg_temp.acct('4000'), 0, 128.92, pg_temp.loc('JX'), 'METALS', '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, pg_temp.product('TR-A500-B-4000X2000X0188'), NULL, NULL, NULL),
('cb0d7123-bae5-4c00-a3de-08d887a9af51', 'e0cf5ce7-e470-4610-9b6b-b290c8d34b4b', 1, pg_temp.acct('5000'), 72.16, 0, pg_temp.loc('BC'), 'METALS', 'd8b815c6-8348-4043-9788-87046345f757', NULL, pg_temp.product('WF-A992-W5X19'), pg_temp.coil('BC-26-100163'), NULL, NULL),
('104e876f-3438-462c-8746-83c28c3dffdd', 'e0cf5ce7-e470-4610-9b6b-b290c8d34b4b', 2, pg_temp.acct('1200'), 0, 72.16, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('WF-A992-W5X19'), pg_temp.coil('BC-26-100163'), NULL, NULL),
('24dbc101-8893-4f3d-bd0a-cae7fb05102a', '95888f66-d10b-409a-90a7-a3b00bbe3d7e', 1, pg_temp.acct('1100'), 100.51, 0, pg_temp.loc('BC'), NULL, 'd8b815c6-8348-4043-9788-87046345f757', NULL, NULL, NULL, NULL, NULL),
('d9a13f32-6b93-4fbf-b7ac-e48329e9f06a', '95888f66-d10b-409a-90a7-a3b00bbe3d7e', 2, pg_temp.acct('4000'), 0, 100.51, pg_temp.loc('BC'), 'METALS', 'd8b815c6-8348-4043-9788-87046345f757', NULL, pg_temp.product('WF-A992-W5X19'), NULL, NULL, NULL),
('ac2117a8-30e6-4eed-8209-5d8d4bb74a6a', 'b98b7aa6-4ff2-4b63-81e5-8359b390f430', 1, pg_temp.acct('1000'), 1859.26, 0, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('8d0a034f-198b-4d44-8e4d-eea8a59c3f77', 'b98b7aa6-4ff2-4b63-81e5-8359b390f430', 2, pg_temp.acct('1100'), 0, 1859.26, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('e7468673-9bf2-475e-913f-71163acc2a56', '48babb08-fbca-4686-834f-25d4ef3c9f3a', 1, pg_temp.acct('1000'), 3804.21, 0, pg_temp.loc('JX'), NULL, '71c7a643-3e39-49e7-b244-5c2027ac6907', NULL, NULL, NULL, NULL, NULL),
('ccaf86dc-5134-42b1-905b-f414dad6e28e', '48babb08-fbca-4686-834f-25d4ef3c9f3a', 2, pg_temp.acct('1100'), 0, 3804.21, pg_temp.loc('JX'), NULL, '71c7a643-3e39-49e7-b244-5c2027ac6907', NULL, NULL, NULL, NULL, NULL),
('475bc0bb-788d-4606-8bc3-2e38f1532c34', '89fc7fce-b36a-468f-b03f-d0b15fc8a3f9', 1, pg_temp.acct('1000'), 161.29, 0, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, NULL, NULL),
('1fd49183-29dc-4360-9777-17d104bf3d2f', '89fc7fce-b36a-468f-b03f-d0b15fc8a3f9', 2, pg_temp.acct('1100'), 0, 161.29, pg_temp.loc('CT'), NULL, '4f2bb980-746d-4a08-9e1d-508b3e15d905', NULL, NULL, NULL, NULL, NULL),
('48ba4b79-4bbc-4479-a463-397baad89cf8', 'fc7ab7b6-cad4-4a27-82ac-d8ba56a51738', 1, pg_temp.acct('1000'), 4627.02, 0, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, NULL, NULL),
('d2f09b45-294b-4722-9946-5a9590c838a1', 'fc7ab7b6-cad4-4a27-82ac-d8ba56a51738', 2, pg_temp.acct('1100'), 0, 4627.02, pg_temp.loc('PV'), NULL, '85dd38ec-d450-49ed-91c5-60648e5fc645', NULL, NULL, NULL, NULL, NULL),
('3318f83c-7345-444b-95eb-3f44c0305de9', '85fd39ef-5a27-4806-ac01-1760aa6b1bc1', 1, pg_temp.acct('1200'), 377.98, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('CH-A36-C12X20.7'), '88cf5ac5-99df-4585-8342-b0d77f96e03a', NULL, NULL),
('d775dc47-edfd-485c-9fcf-b548d6282cc8', '85fd39ef-5a27-4806-ac01-1760aa6b1bc1', 2, pg_temp.acct('2000'), 0, 377.98, pg_temp.loc('L2'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('CH-A36-C12X20.7'), '88cf5ac5-99df-4585-8342-b0d77f96e03a', NULL, NULL),
('0b543a9f-8fa1-4192-a8f1-2427cec745b3', '3e195d2e-31dc-4ba9-9d4e-1b20ea7f07ce', 1, pg_temp.acct('1200'), 377.98, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('CH-A36-C12X20.7'), 'f8a771e5-bc96-46e8-968c-8ce965a6f4b3', NULL, NULL),
('bd2a4990-b127-4c8d-b408-1a6ae07d79cc', '3e195d2e-31dc-4ba9-9d4e-1b20ea7f07ce', 2, pg_temp.acct('2000'), 0, 377.98, pg_temp.loc('L2'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('CH-A36-C12X20.7'), 'f8a771e5-bc96-46e8-968c-8ce965a6f4b3', NULL, NULL),
('a8e3bbc6-2483-431f-8be0-d196bdc1fc35', '7a1cf2fe-8f89-41ad-908c-f5b38150d6c2', 1, pg_temp.acct('1200'), 377.98, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('CH-A36-C12X20.7'), '7fc3e315-d268-43be-9d21-4ebe28c1b2d5', NULL, NULL),
('c75851b3-bf16-4dd0-afbc-bdacb20e23f2', '7a1cf2fe-8f89-41ad-908c-f5b38150d6c2', 2, pg_temp.acct('2000'), 0, 377.98, pg_temp.loc('L2'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('CH-A36-C12X20.7'), '7fc3e315-d268-43be-9d21-4ebe28c1b2d5', NULL, NULL),
('24fd1d49-4e8e-4b25-b01e-6c5670f39d40', 'c07feeb8-6665-4e18-877d-683cdabf5eb0', 1, pg_temp.acct('1200'), 377.98, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('CH-A36-C12X20.7'), '14dd9677-a26a-4436-a350-0cddb6d503b2', NULL, NULL),
('603ccc21-373f-41f4-a757-cfff84b5813a', 'c07feeb8-6665-4e18-877d-683cdabf5eb0', 2, pg_temp.acct('2000'), 0, 377.98, pg_temp.loc('L2'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('CH-A36-C12X20.7'), '14dd9677-a26a-4436-a350-0cddb6d503b2', NULL, NULL),
('345975c6-c7c0-450c-931a-2b18ce1d12d1', 'bfc7af33-0770-4f1e-86a5-33f7769011a8', 1, pg_temp.acct('1200'), 326.98, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('WF-A992-W12X16'), 'b3a551dd-734f-4807-b595-72c0db4408b7', NULL, NULL),
('225410ca-07b1-469a-94d7-0c6c00ddf3e7', 'bfc7af33-0770-4f1e-86a5-33f7769011a8', 2, pg_temp.acct('2000'), 0, 326.98, pg_temp.loc('L2'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('WF-A992-W12X16'), 'b3a551dd-734f-4807-b595-72c0db4408b7', NULL, NULL),
('8f58dc0b-2c46-45a1-b2f0-555c6f63ef6c', '59ba713e-001e-4a29-a6b4-63d7ef200320', 1, pg_temp.acct('1200'), 326.98, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('WF-A992-W12X16'), 'fbbce30c-59aa-4f6a-aca2-e07134664c9f', NULL, NULL),
('3ee0c77f-f1dd-436e-b842-dff37c5ce267', '59ba713e-001e-4a29-a6b4-63d7ef200320', 2, pg_temp.acct('2000'), 0, 326.98, pg_temp.loc('L2'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('WF-A992-W12X16'), 'fbbce30c-59aa-4f6a-aca2-e07134664c9f', NULL, NULL),
('d83e5b7c-48aa-469c-a3fc-15669786dea2', '7ac758b7-d0a0-48da-96a4-4f3bac840d34', 1, pg_temp.acct('1200'), 789.12, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('WF-A992-W8X40'), '756e1fb4-af7e-485a-86d4-66deb54177e2', NULL, NULL),
('82563e75-67d1-47a9-a2a5-dbb326e6db10', '7ac758b7-d0a0-48da-96a4-4f3bac840d34', 2, pg_temp.acct('2000'), 0, 789.12, pg_temp.loc('L2'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('WF-A992-W8X40'), '756e1fb4-af7e-485a-86d4-66deb54177e2', NULL, NULL),
('977f9e51-b78d-4981-8f4e-b1c9e2156a85', '6fcbd16a-192f-487c-a2d5-a875fc1510b9', 1, pg_temp.acct('1200'), 789.12, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('WF-A992-W8X40'), '286f0ba9-9607-4c36-8dea-0824ca8a67a5', NULL, NULL),
('cff43df7-e792-4e60-9163-5b64e2f30f4c', '6fcbd16a-192f-487c-a2d5-a875fc1510b9', 2, pg_temp.acct('2000'), 0, 789.12, pg_temp.loc('L2'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('WF-A992-W8X40'), '286f0ba9-9607-4c36-8dea-0824ca8a67a5', NULL, NULL),
('48896639-ee70-4a1d-aed2-fa2bf62239e0', 'eaa4bdf5-0cae-439d-9f79-fd6379cf2f50', 1, pg_temp.acct('1200'), 1387.26, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-3000-4896'), '7841b272-6f0c-4a27-b53b-3701f09abdf4', NULL, NULL),
('8d311343-4fbf-4c7d-a1e5-d8e8010d77a4', 'eaa4bdf5-0cae-439d-9f79-fd6379cf2f50', 2, pg_temp.acct('2000'), 0, 1387.26, pg_temp.loc('L2'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('PL-A36-3000-4896'), '7841b272-6f0c-4a27-b53b-3701f09abdf4', NULL, NULL),
('ba8ceea1-06fc-4efc-9186-20d29e37236d', 'fb1f0535-ac27-4f15-8764-eff000ff16af', 1, pg_temp.acct('1200'), 1387.26, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-3000-4896'), '727788a6-ca72-4126-8ac6-c63a1c8fb4f5', NULL, NULL),
('c09db5e4-5665-4dbc-b16a-ff0c517b04a3', 'fb1f0535-ac27-4f15-8764-eff000ff16af', 2, pg_temp.acct('2000'), 0, 1387.26, pg_temp.loc('L2'), 'METALS', NULL, pg_temp.org('NUCOR-YAMATO'), pg_temp.product('PL-A36-3000-4896'), '727788a6-ca72-4126-8ac6-c63a1c8fb4f5', NULL, NULL),
('250acbd0-b618-4bae-88a9-97e267dc7f9f', '15bbee1b-2ba2-44b5-908a-af60e98a072e', 1, pg_temp.acct('5000'), 1799.5, 0, pg_temp.loc('CT'), 'METALS', '1073a541-edc7-424a-8056-a69f4f1f1cb8', NULL, pg_temp.product('PL-A36-4000-60120'), pg_temp.coil('CT-26-100066'), NULL, NULL),
('87dd0d09-886f-48ae-a310-90dcc76f36d9', '15bbee1b-2ba2-44b5-908a-af60e98a072e', 2, pg_temp.acct('1200'), 0, 1799.5, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A36-4000-60120'), pg_temp.coil('CT-26-100066'), NULL, NULL),
('411c1cdb-6726-4110-ae5c-b5e0581c8803', '1c10cd06-11f4-470a-89f6-c0ced948e69f', 1, pg_temp.acct('1100'), 2538.52, 0, pg_temp.loc('CT'), NULL, '1073a541-edc7-424a-8056-a69f4f1f1cb8', NULL, NULL, NULL, NULL, NULL),
('0e172b96-648a-4b7f-984a-e8e29735bb28', '1c10cd06-11f4-470a-89f6-c0ced948e69f', 2, pg_temp.acct('4000'), 0, 2538.52, pg_temp.loc('CT'), 'METALS', '1073a541-edc7-424a-8056-a69f4f1f1cb8', NULL, pg_temp.product('PL-A36-4000-60120'), NULL, NULL, NULL),
('8a3e6439-5c40-4762-88a0-e7f2bd28afd0', '550872b2-3f3e-40e1-baf5-62066a055f9b', 1, pg_temp.acct('5000'), 242.52, 0, pg_temp.loc('L2'), 'METALS', '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, pg_temp.product('WF-A992-W8X21'), pg_temp.coil('L2-26-100278'), NULL, NULL),
('d50d1a7c-0761-4d0b-87eb-90ba65fc0714', '550872b2-3f3e-40e1-baf5-62066a055f9b', 2, pg_temp.acct('1200'), 0, 242.52, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('WF-A992-W8X21'), pg_temp.coil('L2-26-100278'), NULL, NULL),
('45b62029-5f74-4fc6-9f23-04c8335ea995', 'cab6802e-eff0-4d32-97cf-3f915e28f94a', 1, pg_temp.acct('5000'), 109.19, 0, pg_temp.loc('L2'), 'METALS', '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, pg_temp.product('TS-A500-C-6000X6000X0188'), pg_temp.coil('L2-26-100342'), NULL, NULL),
('c90c4493-f51c-4d97-ad85-dcff4ff5f072', 'cab6802e-eff0-4d32-97cf-3f915e28f94a', 2, pg_temp.acct('1200'), 0, 109.19, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-C-6000X6000X0188'), pg_temp.coil('L2-26-100342'), NULL, NULL),
('2619406e-0d53-4617-9519-f166badb8c83', 'f0dddbfe-c8ae-43a0-baa4-3ef69963bb87', 1, pg_temp.acct('1100'), 477.96, 0, pg_temp.loc('L2'), NULL, '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, NULL, NULL, NULL, NULL),
('6fca3bf2-94ae-41b2-8c34-6caf7f9b3089', 'f0dddbfe-c8ae-43a0-baa4-3ef69963bb87', 2, pg_temp.acct('4000'), 0, 332.89, pg_temp.loc('L2'), 'METALS', '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, pg_temp.product('WF-A992-W8X21'), NULL, NULL, NULL),
('5f57cce6-f39b-40ef-87fe-1d62622cb6eb', 'f0dddbfe-c8ae-43a0-baa4-3ef69963bb87', 3, pg_temp.acct('4000'), 0, 145.07, pg_temp.loc('L2'), 'METALS', '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, pg_temp.product('TS-A500-C-6000X6000X0188'), NULL, NULL, NULL),
('aa18037b-7ca4-439e-b80a-73b2f04cf1c9', 'c86b36e0-499c-426f-b62b-54c49cbcbf01', 1, pg_temp.acct('1000'), 1078.46, 0, pg_temp.loc('BC'), NULL, 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, NULL, NULL, NULL, NULL),
('e07b6c44-60f1-4397-a9f5-57a01cb42b6c', 'c86b36e0-499c-426f-b62b-54c49cbcbf01', 2, pg_temp.acct('1100'), 0, 1078.46, pg_temp.loc('BC'), NULL, 'c5020c10-4a14-49a9-b913-d1a2affbadd6', NULL, NULL, NULL, NULL, NULL),
('438614e1-ae94-4e68-af61-def3871175b2', '1a638363-dcc4-4ca9-af6b-c38ad6c2262c', 1, pg_temp.acct('1200'), 1819.68, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('AL6061-SH-0063-4896'), pg_temp.coil('PV-26-100378'), NULL, NULL),
('dd5adb28-3f4d-460a-a294-e8234ad42117', '1a638363-dcc4-4ca9-af6b-c38ad6c2262c', 2, pg_temp.acct('5000'), 0, 1819.68, pg_temp.loc('PV'), 'METALS', '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, pg_temp.product('AL6061-SH-0063-4896'), pg_temp.coil('PV-26-100378'), NULL, NULL),
('83d67c5e-d6ea-4253-a8b0-f5c86ce6546d', '4fd8d173-e327-464b-82d3-6f1c19c3b21f', 1, pg_temp.acct('4300'), 2577.52, 0, pg_temp.loc('PV'), 'METALS', '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, pg_temp.product('AL6061-SH-0063-4896'), NULL, NULL, NULL),
('d7a49473-dd2c-43eb-948a-26428b6deb9b', '4fd8d173-e327-464b-82d3-6f1c19c3b21f', 2, pg_temp.acct('1100'), 0, 2577.52, pg_temp.loc('PV'), NULL, '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, NULL, NULL, NULL, NULL),
('e6be314d-5372-45cd-964e-97b262fda21d', 'cd6f87ec-1271-4282-ad77-7271c76ae3cb', 1, pg_temp.acct('1000'), 806.49, 0, pg_temp.loc('JX'), NULL, '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, NULL, NULL, NULL, NULL),
('cbd42717-11a9-469c-a640-aaa1b5f621c9', 'cd6f87ec-1271-4282-ad77-7271c76ae3cb', 2, pg_temp.acct('1100'), 0, 806.49, pg_temp.loc('JX'), NULL, '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, NULL, NULL, NULL, NULL),
('a36bd423-a98b-43ac-8f6e-dddcfdf7dae8', '7c6b2b62-cbf0-4341-a7b5-17ba18fa2a06', 1, pg_temp.acct('5000'), 5813.71, 0, pg_temp.loc('PV'), 'PLASTICS', '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, pg_temp.product('PVC1-SH-GRY-1000-4896'), pg_temp.coil('PV-26-100502'), NULL, NULL),
('911e6817-8809-442e-86d9-bac73b9385bf', '7c6b2b62-cbf0-4341-a7b5-17ba18fa2a06', 2, pg_temp.acct('1200'), 0, 5813.71, pg_temp.loc('PV'), 'PLASTICS', NULL, NULL, pg_temp.product('PVC1-SH-GRY-1000-4896'), pg_temp.coil('PV-26-100502'), NULL, NULL),
('63d41e7a-d9dd-4c02-8d92-1f49b791a468', '55d3d0fa-e0f3-46d1-a11f-99d20ba9356e', 1, pg_temp.acct('5000'), 1627.05, 0, pg_temp.loc('PV'), 'METALS', '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, pg_temp.product('AL3003-SH-0040-48144'), pg_temp.coil('PV-26-100360'), NULL, NULL),
('2bc40bb4-2ab9-4484-b640-165cbed1a3c8', '55d3d0fa-e0f3-46d1-a11f-99d20ba9356e', 2, pg_temp.acct('1200'), 0, 1627.05, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('AL3003-SH-0040-48144'), pg_temp.coil('PV-26-100360'), NULL, NULL),
('5d954733-5eea-4f05-a638-0156f30cd70b', '75038a79-16e8-43f8-a56c-103d0c98bcaf', 1, pg_temp.acct('1100'), 11129.69, 0, pg_temp.loc('PV'), NULL, '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, NULL, NULL, NULL, NULL),
('6287d294-237d-436f-9989-95d1141ed41b', '75038a79-16e8-43f8-a56c-103d0c98bcaf', 2, pg_temp.acct('4000'), 0, 8842.25, pg_temp.loc('PV'), 'PLASTICS', '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, pg_temp.product('PVC1-SH-GRY-1000-4896'), NULL, NULL, NULL),
('064b24f3-e3d4-4d59-8ca4-7309b1e7bd36', '75038a79-16e8-43f8-a56c-103d0c98bcaf', 3, pg_temp.acct('4000'), 0, 2287.44, pg_temp.loc('PV'), 'METALS', '96dfdefd-6fee-43fd-bdf2-8e68765ad617', NULL, pg_temp.product('AL3003-SH-0040-48144'), NULL, NULL, NULL),
('631651c2-74a0-439f-8512-e81f7771ef1d', '878ceb42-f06f-4ca4-bc4d-36fd8f65e83d', 1, pg_temp.acct('1000'), 1426.82, 0, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('6781493a-4b18-4fc8-8af7-8db7be2321da', '878ceb42-f06f-4ca4-bc4d-36fd8f65e83d', 2, pg_temp.acct('1100'), 0, 1426.82, pg_temp.loc('L2'), NULL, '500e778f-db8f-4451-b522-5e48911cd3a4', NULL, NULL, NULL, NULL, NULL),
('9a3f3785-df42-4f4e-aeb7-107124b3a4ad', '8805cf5a-d6e0-494e-a609-32f2f6e973c3', 1, pg_temp.acct('5000'), 52.59, 0, pg_temp.loc('BC'), 'METALS', 'ebfd2d8f-f851-41c3-b6f1-021fee9aab0a', NULL, pg_temp.product('PI-A53-212-S40'), pg_temp.coil('BC-26-100224'), NULL, NULL),
('a7ba0d3c-68b3-471b-96ba-1c96dbc4028b', '8805cf5a-d6e0-494e-a609-32f2f6e973c3', 2, pg_temp.acct('1200'), 0, 52.59, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('PI-A53-212-S40'), pg_temp.coil('BC-26-100224'), NULL, NULL),
('9f5f1848-8e3c-4f1c-8dfa-670122a495b6', '54db29d4-6cef-42c3-81fc-92ac83f73baa', 1, pg_temp.acct('1100'), 75.37, 0, pg_temp.loc('BC'), NULL, 'ebfd2d8f-f851-41c3-b6f1-021fee9aab0a', NULL, NULL, NULL, NULL, NULL),
('25123fea-2d48-41fc-bd1b-f7a8b7847e96', '54db29d4-6cef-42c3-81fc-92ac83f73baa', 2, pg_temp.acct('4000'), 0, 75.37, pg_temp.loc('BC'), 'METALS', 'ebfd2d8f-f851-41c3-b6f1-021fee9aab0a', NULL, pg_temp.product('PI-A53-212-S40'), NULL, NULL, NULL),
('c2b87df0-7603-4255-a512-6d49d6090998', 'a3ecb87a-e779-4576-a134-c5d9360f12a6', 1, pg_temp.acct('5000'), 42.71, 0, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('TS-A500-B-2500X2500X0188'), pg_temp.coil('JX-26-100276'), NULL, NULL),
('6779d7f7-99c1-4282-a2e8-989fbbd46d50', 'a3ecb87a-e779-4576-a134-c5d9360f12a6', 2, pg_temp.acct('1200'), 0, 42.71, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-B-2500X2500X0188'), pg_temp.coil('JX-26-100276'), NULL, NULL),
('992d3e8f-75c1-4d9e-b18e-a56add23bd20', '387a6c5d-d713-4dfe-a13c-fb89597f5e8e', 1, pg_temp.acct('5000'), 643.05, 0, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('ALCAST-PL-1500-4896'), pg_temp.coil('JX-26-100515'), NULL, NULL),
('1e322e0c-e5bc-4932-add3-636f125383b2', '387a6c5d-d713-4dfe-a13c-fb89597f5e8e', 2, pg_temp.acct('1200'), 0, 643.05, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('ALCAST-PL-1500-4896'), pg_temp.coil('JX-26-100515'), NULL, NULL),
('e615245e-cdce-44a9-9c24-d5ba1321dee6', 'df699bde-565c-4589-b095-f881788e5673', 1, pg_temp.acct('5000'), 1545.39, 0, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('CL-GALV-18GA-60'), pg_temp.coil('JX-26-100127'), NULL, NULL),
('bd81c65a-2240-4a6a-a56c-dbc45258cb19', 'df699bde-565c-4589-b095-f881788e5673', 2, pg_temp.acct('1200'), 0, 1545.39, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('CL-GALV-18GA-60'), pg_temp.coil('JX-26-100127'), NULL, NULL),
('9c4bb0b8-4a83-4823-8bda-3de72a765040', '741b91b4-0ba4-4097-944e-a08f0d48b758', 1, pg_temp.acct('1100'), 3056.43, 0, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('5ec55ef8-bf35-4aef-a240-7539f2ac76d4', '741b91b4-0ba4-4097-944e-a08f0d48b758', 2, pg_temp.acct('4000'), 0, 58.43, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('TS-A500-B-2500X2500X0188'), NULL, NULL, NULL),
('6076f0a8-e153-4bd4-9928-0e3470fc3750', '741b91b4-0ba4-4097-944e-a08f0d48b758', 3, pg_temp.acct('4000'), 0, 886.91, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('ALCAST-PL-1500-4896'), NULL, NULL, NULL),
('a26a92b4-1efa-46f2-948e-9fee0f4fb00a', '741b91b4-0ba4-4097-944e-a08f0d48b758', 4, pg_temp.acct('4000'), 0, 2111.09, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('CL-GALV-18GA-60'), NULL, NULL, NULL),
('c2955473-8692-416a-91af-29fdabbaa092', 'ce4b304f-21af-40fc-a7cb-2bede55bd2d1', 1, pg_temp.acct('5000'), 275.7, 0, pg_temp.loc('CT'), 'METALS', '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, pg_temp.product('PL-A516-70-0375-96240'), pg_temp.coil('CT-26-100098'), NULL, NULL),
('4d6b5bdb-dae4-4347-8edd-2bddf65302e9', 'ce4b304f-21af-40fc-a7cb-2bede55bd2d1', 2, pg_temp.acct('1200'), 0, 275.7, pg_temp.loc('CT'), 'METALS', NULL, NULL, pg_temp.product('PL-A516-70-0375-96240'), pg_temp.coil('CT-26-100098'), NULL, NULL),
('4ccb98dd-05ca-485f-b9bb-0e4ba4bff9f7', 'a571dce2-7765-44f9-8374-ac02b80f04bb', 1, pg_temp.acct('1100'), 412.61, 0, pg_temp.loc('CT'), NULL, '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, NULL, NULL, NULL, NULL),
('7ee9434b-4d2a-4c66-8a4b-72c1f150ee64', 'a571dce2-7765-44f9-8374-ac02b80f04bb', 2, pg_temp.acct('4000'), 0, 412.61, pg_temp.loc('CT'), 'METALS', '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, pg_temp.product('PL-A516-70-0375-96240'), NULL, NULL, NULL),
('c4bf3932-1145-4edb-967f-fa724252a5eb', 'e51699e0-14d1-4e31-a3d4-6388a71fa3d9', 1, pg_temp.acct('1000'), 838, 0, pg_temp.loc('CT'), NULL, '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, NULL, NULL, NULL, NULL),
('6d465de5-3d3e-4f8d-8c51-a1a4054b98de', 'e51699e0-14d1-4e31-a3d4-6388a71fa3d9', 2, pg_temp.acct('1100'), 0, 838, pg_temp.loc('CT'), NULL, '8c72f22b-2948-4cd7-94a9-6b66bdbcf2c4', NULL, NULL, NULL, NULL, NULL),
('9a9b56a8-0614-4802-85b3-0e68629b7590', '57954a19-a8ec-4a14-91cf-5ed62a422d9c', 1, pg_temp.acct('1000'), 290.77, 0, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('c0d99efd-70fb-4a01-bec6-2ce09aa90a4a', '57954a19-a8ec-4a14-91cf-5ed62a422d9c', 2, pg_temp.acct('1100'), 0, 290.77, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('5b5603fb-5241-453b-b91f-ba713c48e52c', '55889c65-2b7d-4613-85ad-5b413c5d1f95', 1, pg_temp.acct('1210'), 4589.04, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('SS304-CL-2B-26GA-48'), '45c0d2b7-6152-4f68-a4d4-007c3cee4e53', NULL, NULL),
('bd6c8e46-fc2e-486a-9a7c-8e04dd410a82', '55889c65-2b7d-4613-85ad-5b413c5d1f95', 2, pg_temp.acct('1210'), 4589.04, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('SS304-CL-2B-26GA-48'), '3d97dd4e-b076-442d-80b9-3fc1d1347643', NULL, NULL),
('85596f7f-f066-4545-b362-7aa2fb36dd1e', '55889c65-2b7d-4613-85ad-5b413c5d1f95', 3, pg_temp.acct('1210'), 4589.04, 0, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('SS304-CL-2B-26GA-48'), 'f69161a3-d38d-49ab-b6cb-39423b85101a', NULL, NULL);
END IF; END $cb_ledger$;
$cb_body$;
  
  INSERT INTO "AppSetting" (key, value, "updatedAt") VALUES ('datapack.core-business.part-49', jsonb_build_object('loadedAt', now(), 'shiftDays', (SELECT n FROM cb_cfg), 'ledger', pg_temp.ledger_on(), 'generatedFor', '2026-11-30', 'rows', 7283), now());
END $cb_pack$;

COMMIT;
