-- STEELWISE core business data pack, part 51 of 51. Run the parts in order.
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
  IF EXISTS (SELECT 1 FROM "AppSetting" WHERE key IN ('datapack.core-business', 'datapack.core-business')) THEN
    RAISE NOTICE 'The core business data pack is already loaded (%). Nothing was changed.', 'datapack.core-business';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "AppSetting" WHERE key = 'datapack.core-business.part-50') THEN RAISE EXCEPTION 'Run the parts in order: % has not been run yet. Nothing was changed.', 'datapack.core-business.part-50'; END IF;
  EXECUTE $cb_body$
DO $cb_ledger$ BEGIN IF pg_temp.ledger_on() THEN
INSERT INTO "JournalLine" ("id", "entryId", "lineNumber", "accountId", "debit", "credit", "locationId", "division", "customerId", "supplierId", "productId", "coilId", "jurisdiction", "memo") VALUES
('142802a5-16c8-4736-8ff5-526974a5240c', '88815aa6-5165-4231-81b0-a5fb77194d1f', 1, pg_temp.acct('1000'), 79.44, 0, pg_temp.loc('CT'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('c20dbef0-2d84-435a-98de-c781b1103ae5', '88815aa6-5165-4231-81b0-a5fb77194d1f', 2, pg_temp.acct('1100'), 0, 79.44, pg_temp.loc('CT'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('b70a46a1-7a6f-4933-93f4-0fe6d2f53b9d', '36df9de3-f22e-432a-acc8-3ccd51e0dc26', 1, pg_temp.acct('5000'), 3.05, 0, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0006'), pg_temp.coil('CT-26-100895'), NULL, NULL),
('c5c664fa-c9b3-43ab-a7fe-61d96f2846b4', '36df9de3-f22e-432a-acc8-3ccd51e0dc26', 2, pg_temp.acct('1200'), 0, 3.05, pg_temp.loc('CT'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0006'), pg_temp.coil('CT-26-100895'), NULL, NULL),
('4518b21d-2ca4-416c-8cbf-478b481efcdf', '7506e7c3-7efb-441a-a5e4-26c528cfd0d4', 1, pg_temp.acct('5000'), 27.82, 0, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0076'), pg_temp.coil('CT-26-100935'), NULL, NULL),
('956de32e-4473-439e-b64f-db979b050646', '7506e7c3-7efb-441a-a5e4-26c528cfd0d4', 2, pg_temp.acct('1200'), 0, 27.82, pg_temp.loc('CT'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0076'), pg_temp.coil('CT-26-100935'), NULL, NULL),
('860186e5-b09e-482d-80f3-6d4f4c551f2a', '3472a76c-e5b0-4a42-be97-f3820ae43160', 1, pg_temp.acct('5000'), 15.45, 0, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0070'), pg_temp.coil('CT-26-100933'), NULL, NULL),
('7786cb8e-a48f-4c9b-9887-cfc3ea8ce315', '3472a76c-e5b0-4a42-be97-f3820ae43160', 2, pg_temp.acct('1200'), 0, 15.45, pg_temp.loc('CT'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0070'), pg_temp.coil('CT-26-100933'), NULL, NULL),
('fd6f3c27-d737-4e4d-873b-32d1c9442e48', '79b16b75-7417-4c2f-94bb-03576ab63c13', 1, pg_temp.acct('1100'), 182.31, 0, pg_temp.loc('CT'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('d278384c-2f80-465c-91ac-3605af45124f', '79b16b75-7417-4c2f-94bb-03576ab63c13', 2, pg_temp.acct('4000'), 0, 19.99, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0091'), NULL, NULL, NULL),
('36c34c19-78ae-4c42-ac34-e9162a5ee921', '79b16b75-7417-4c2f-94bb-03576ab63c13', 3, pg_temp.acct('4000'), 0, 152, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0061'), NULL, NULL, NULL),
('1cbdfa86-5ac7-4dd7-ac5a-dcf1f5b7e814', '79b16b75-7417-4c2f-94bb-03576ab63c13', 4, pg_temp.acct('2100'), 0, 10.32, pg_temp.loc('CT'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, 'MI', NULL),
('508699ba-ab47-4300-8ddb-07889b08a14b', 'db0313c8-adb1-4fb9-bd1d-38b61b88f186', 1, pg_temp.acct('1000'), 182.31, 0, pg_temp.loc('CT'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('7fbf8b43-3b4a-4278-9168-7aa3962aefa0', 'db0313c8-adb1-4fb9-bd1d-38b61b88f186', 2, pg_temp.acct('1100'), 0, 182.31, pg_temp.loc('CT'), NULL, pg_temp.org('WALK-IN'), NULL, NULL, NULL, NULL, NULL),
('c65b847f-eb8a-46d3-ab1f-c252d4719b6a', '41ef48e7-05e2-4183-97db-12de141c3556', 1, pg_temp.acct('5000'), 13.1, 0, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0091'), pg_temp.coil('CT-26-100944'), NULL, NULL),
('70db6edc-64f5-408a-8d11-9e285e870902', '41ef48e7-05e2-4183-97db-12de141c3556', 2, pg_temp.acct('1200'), 0, 13.1, pg_temp.loc('CT'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0091'), pg_temp.coil('CT-26-100944'), NULL, NULL),
('c8367dce-60fd-43ef-b473-4c659e0f31ba', '2d6960c9-c558-4a7e-b9d1-43f24b0ddc8d', 1, pg_temp.acct('5000'), 99.57, 0, pg_temp.loc('CT'), 'SUPPLIES', pg_temp.org('WALK-IN'), NULL, pg_temp.product('SUP-0061'), pg_temp.coil('CT-26-100931'), NULL, NULL),
('76ff0981-43fa-4b99-9710-01e6380ff247', '2d6960c9-c558-4a7e-b9d1-43f24b0ddc8d', 2, pg_temp.acct('1200'), 0, 99.57, pg_temp.loc('CT'), 'SUPPLIES', NULL, NULL, pg_temp.product('SUP-0061'), pg_temp.coil('CT-26-100931'), NULL, NULL),
('838339d8-b81d-4ee1-8581-bb5ab713919c', '67fe5b9f-3d92-40f0-bd83-d03a14012f7d', 1, pg_temp.acct('1200'), 5377.06, 0, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS316L-SH-2B-11GA-4896'), 'a4298c6e-15ca-47d5-8faa-63bdabc39464', NULL, NULL),
('b20f5bfd-01b4-4a10-8a24-807bbfb1198e', '67fe5b9f-3d92-40f0-bd83-d03a14012f7d', 2, pg_temp.acct('2000'), 0, 5377.06, pg_temp.loc('PV'), 'METALS', NULL, pg_temp.org('OUTOKUMPU-CALVERT'), pg_temp.product('SS316L-SH-2B-11GA-4896'), 'a4298c6e-15ca-47d5-8faa-63bdabc39464', NULL, NULL),
('8c477d70-cb8d-4ca5-81af-d8e071362e49', '73844f6c-d193-4802-95ac-ddf67109c15b', 1, pg_temp.acct('1000'), 772.67, 0, pg_temp.loc('L2'), NULL, '9a3dc8fc-5344-48c6-b069-414120381a2a', NULL, NULL, NULL, NULL, NULL),
('303e26d9-507c-41e1-b9f7-1e429cc5b6b1', '73844f6c-d193-4802-95ac-ddf67109c15b', 2, pg_temp.acct('1100'), 0, 772.67, pg_temp.loc('L2'), NULL, '9a3dc8fc-5344-48c6-b069-414120381a2a', NULL, NULL, NULL, NULL, NULL),
('46cb1975-95cb-4c01-b3e8-d0ce21afc951', '7adfc844-d655-427f-86dd-475ca08c3054', 1, pg_temp.acct('1300'), 155.32, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-B-4000X2000X0250'), pg_temp.coil('BC-26-100199'), NULL, NULL),
('0dbc6d5c-eac0-4993-adaf-a7b6e3f22e6f', '7adfc844-d655-427f-86dd-475ca08c3054', 2, pg_temp.acct('1200'), 0, 155.32, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-B-4000X2000X0250'), pg_temp.coil('BC-26-100199'), NULL, NULL),
('8107ce54-6e1c-41c5-b6f3-e8cea391536c', 'c2cd2db6-9eb1-426b-8362-8dcb368d31ea', 1, pg_temp.acct('1300'), 495.22, 0, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-C-8000X4000X0375'), pg_temp.coil('BC-26-100205'), NULL, NULL),
('c0a94c5b-b5e7-49c2-b4ae-727d604c2b9f', 'c2cd2db6-9eb1-426b-8362-8dcb368d31ea', 2, pg_temp.acct('1200'), 0, 495.22, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('TR-A500-C-8000X4000X0375'), pg_temp.coil('BC-26-100205'), NULL, NULL),
('30704ba7-be6e-4b24-9da6-6f23ebd62084', 'a84df6a9-a90a-46de-bdcc-c7687b36d599', 1, pg_temp.acct('5000'), 1188.32, 0, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('CL-CR-20GA-48'), pg_temp.coil('JX-26-100110'), NULL, NULL),
('805bab6f-cba0-4474-838a-893829170859', 'a84df6a9-a90a-46de-bdcc-c7687b36d599', 2, pg_temp.acct('1200'), 0, 1188.32, pg_temp.loc('JX'), 'METALS', NULL, NULL, pg_temp.product('CL-CR-20GA-48'), pg_temp.coil('JX-26-100110'), NULL, NULL),
('6b46ceba-2d78-4362-91c3-7782fb122bea', '256f9bd5-8bf6-417b-b6f0-18918ccaccb2', 1, pg_temp.acct('1100'), 1603.78, 0, pg_temp.loc('JX'), NULL, '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, NULL, NULL, NULL, NULL),
('58ea84fe-015e-4fa9-8c41-b401d7854b81', '256f9bd5-8bf6-417b-b6f0-18918ccaccb2', 2, pg_temp.acct('4000'), 0, 1603.78, pg_temp.loc('JX'), 'METALS', '04ea8ae8-0e2b-4f5b-8d67-56521454699b', NULL, pg_temp.product('CL-CR-20GA-48'), NULL, NULL, NULL),
('ca2574a1-8dae-446e-aa53-3533f154756e', 'e2a26b6e-4b5b-42e3-b54d-dde3946a2dcb', 1, pg_temp.acct('5000'), 124.45, 0, pg_temp.loc('L2'), 'METALS', '3f056288-d052-438b-8161-8216fae3e73b', NULL, pg_temp.product('TS-A500-B-5000X5000X0375'), pg_temp.coil('L2-26-100341'), NULL, NULL),
('d2c348d1-8d6a-49e8-82f4-90bf347e97eb', 'e2a26b6e-4b5b-42e3-b54d-dde3946a2dcb', 2, pg_temp.acct('1200'), 0, 124.45, pg_temp.loc('L2'), 'METALS', NULL, NULL, pg_temp.product('TS-A500-B-5000X5000X0375'), pg_temp.coil('L2-26-100341'), NULL, NULL),
('30853999-aba6-448e-8879-03d4df3dac43', '10d5a532-7298-4006-bf99-b623404060c9', 1, pg_temp.acct('1100'), 174.19, 0, pg_temp.loc('L2'), NULL, '3f056288-d052-438b-8161-8216fae3e73b', NULL, NULL, NULL, NULL, NULL),
('9052e1d7-c9b7-43fb-994d-e9f1a0b20c17', '10d5a532-7298-4006-bf99-b623404060c9', 2, pg_temp.acct('4000'), 0, 174.19, pg_temp.loc('L2'), 'METALS', '3f056288-d052-438b-8161-8216fae3e73b', NULL, pg_temp.product('TS-A500-B-5000X5000X0375'), NULL, NULL, NULL),
('559933d7-3484-4d49-9792-31a80f6a8231', 'ceb4fb9d-ec5d-4ea3-b5e5-d46143481d0e', 1, pg_temp.acct('5000'), 1922.14, 0, pg_temp.loc('PV'), 'METALS', 'db513e52-8379-4db7-87e2-672d38abbad2', NULL, pg_temp.product('SS304L-PL-0625-60120'), pg_temp.coil('PV-26-100265'), NULL, NULL),
('aa764ce1-9f18-4830-8847-2a4559285ac6', 'ceb4fb9d-ec5d-4ea3-b5e5-d46143481d0e', 2, pg_temp.acct('1200'), 0, 1922.14, pg_temp.loc('PV'), 'METALS', NULL, NULL, pg_temp.product('SS304L-PL-0625-60120'), pg_temp.coil('PV-26-100265'), NULL, NULL),
('d2614d38-057d-4346-8fad-cbac5c2c4042', 'd8309eb3-e4c2-4d74-8bff-5cdb54e11e7b', 1, pg_temp.acct('1100'), 2744.47, 0, pg_temp.loc('PV'), NULL, 'db513e52-8379-4db7-87e2-672d38abbad2', NULL, NULL, NULL, NULL, NULL),
('9bd9b4d3-5c7e-495c-af70-49683abcc33c', 'd8309eb3-e4c2-4d74-8bff-5cdb54e11e7b', 2, pg_temp.acct('4000'), 0, 2744.47, pg_temp.loc('PV'), 'METALS', 'db513e52-8379-4db7-87e2-672d38abbad2', NULL, pg_temp.product('SS304L-PL-0625-60120'), NULL, NULL, NULL),
('3da85325-7a5f-4b3e-a110-6e22beb0c4ff', 'ed457c6c-7326-4117-8e69-ca583a25a0f1', 1, pg_temp.acct('1000'), 166.23, 0, pg_temp.loc('JX'), NULL, '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, NULL, NULL, NULL, NULL),
('c184f0b2-75eb-4c2d-bc37-a58ff739a16a', 'ed457c6c-7326-4117-8e69-ca583a25a0f1', 2, pg_temp.acct('1100'), 0, 166.23, pg_temp.loc('JX'), NULL, '8d2bfc34-de72-4066-87c5-0cd5943db069', NULL, NULL, NULL, NULL, NULL),
('51361a5c-d076-469a-a32b-803c9d05bb12', '7c05af98-6ffb-4819-9f9a-388c568c2efb', 1, pg_temp.acct('1000'), 477.96, 0, pg_temp.loc('L2'), NULL, '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, NULL, NULL, NULL, NULL),
('c177d767-f8bb-4540-879b-dce1c89fe38c', '7c05af98-6ffb-4819-9f9a-388c568c2efb', 2, pg_temp.acct('1100'), 0, 477.96, pg_temp.loc('L2'), NULL, '2776da6a-4402-4b40-88d0-792d5a7d8b61', NULL, NULL, NULL, NULL, NULL),
('479a4880-af8a-4110-be19-3030628b011a', '9c2af6be-efe1-4e20-a61f-90d976a3c25a', 1, pg_temp.acct('5000'), 151.14, 0, pg_temp.loc('BC'), 'METALS', '9f646503-efd9-430b-ab0b-a20d882162e9', NULL, pg_temp.product('SH-GALV-14GA-4896'), pg_temp.coil('BC-26-100079'), NULL, NULL),
('fa2aead7-bc53-4dc3-a48b-0e5a8b7e9905', '9c2af6be-efe1-4e20-a61f-90d976a3c25a', 2, pg_temp.acct('1200'), 0, 151.14, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('SH-GALV-14GA-4896'), pg_temp.coil('BC-26-100079'), NULL, NULL),
('92b0b193-8ba8-4547-a223-599112da9f8a', '0af17296-4967-4efc-a72d-8f23cf72fd72', 1, pg_temp.acct('5000'), 82.62, 0, pg_temp.loc('BC'), 'METALS', '9f646503-efd9-430b-ab0b-a20d882162e9', NULL, pg_temp.product('RD-1045-3000'), pg_temp.coil('BC-26-100124'), NULL, NULL),
('c96cc417-370a-473a-91b5-46448f894f8f', '0af17296-4967-4efc-a72d-8f23cf72fd72', 2, pg_temp.acct('1200'), 0, 82.62, pg_temp.loc('BC'), 'METALS', NULL, NULL, pg_temp.product('RD-1045-3000'), pg_temp.coil('BC-26-100124'), NULL, NULL),
('b4433eb1-c928-4151-bf1c-f0fa4561f3b2', 'bbf756c1-b2db-474f-978f-5bd9fab101cf', 1, pg_temp.acct('1100'), 358.03, 0, pg_temp.loc('BC'), NULL, '9f646503-efd9-430b-ab0b-a20d882162e9', NULL, NULL, NULL, NULL, NULL),
('249dd63b-5a39-4be1-867b-30c830d014ba', 'bbf756c1-b2db-474f-978f-5bd9fab101cf', 2, pg_temp.acct('4000'), 0, 230.75, pg_temp.loc('BC'), 'METALS', '9f646503-efd9-430b-ab0b-a20d882162e9', NULL, pg_temp.product('SH-GALV-14GA-4896'), NULL, NULL, NULL),
('34e4475a-651a-448a-b8c6-54ab7044f0b3', 'bbf756c1-b2db-474f-978f-5bd9fab101cf', 3, pg_temp.acct('4000'), 0, 127.28, pg_temp.loc('BC'), 'METALS', '9f646503-efd9-430b-ab0b-a20d882162e9', NULL, pg_temp.product('RD-1045-3000'), NULL, NULL, NULL);
UPDATE "JournalEntry" AS x SET status = 'POSTED', "postedAt" = v.at, "postedById" = v.by FROM (VALUES
('5c1e9fbc-d953-4db7-8a66-89ccb6d4d1c6', pg_temp.t('2026-09-07 16:17:00.611'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('b9a6dbcd-5e0e-4a11-9ee8-fee90cee6a97', pg_temp.t('2026-09-07 16:17:00.683'), NULL::text),
('5419af54-6791-491b-9a42-de2a691f04df', pg_temp.t('2026-09-07 20:23:44.716'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('239f6bb6-19c5-45b7-baee-5fd9b08861be', pg_temp.t('2026-09-07 20:23:44.771'), NULL::text),
('ac4d8e66-617a-4d30-bd0e-2335ad63626d', pg_temp.t('2026-09-10 11:10:42.998'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('e0d577ec-f7dc-4bc7-a07c-bc90fff7aa88', pg_temp.t('2026-09-10 11:10:43.041'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('026b1c15-7d08-418c-ac45-78ee214df55d', pg_temp.t('2026-09-10 11:10:43.081'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('5d87fc30-3391-4975-a187-21df71a2f36f', pg_temp.t('2026-09-10 11:10:43.154'), NULL::text),
('4d66e16c-dce1-4f74-9dd1-d0b83e2ab2c6', pg_temp.t('2026-09-11 16:08:24.915'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('c1d23067-ec5e-4bf7-950f-8e12fbda9240', pg_temp.t('2026-09-11 16:08:25.001'), NULL::text),
('c7109c4f-e2a5-424a-915b-24a3848b01ca', pg_temp.t('2026-09-15 15:58:06.863'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('85d0f06c-6594-48e0-a276-0eb3ba05fc60', pg_temp.t('2026-09-15 15:58:06.917'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('c2c9a7cd-1da6-4afa-afad-783632b31ac7', pg_temp.t('2026-09-15 15:58:06.988'), NULL::text),
('e6f16bd3-bb19-47b5-b9e4-e10a38f07d8c', pg_temp.t('2026-09-16 14:24:58.401'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('68bc56cb-465d-4874-8449-9bb68c600e07', pg_temp.t('2026-09-16 14:24:58.441'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('dfa138d0-1427-432b-9788-65f1d632676b', pg_temp.t('2026-09-16 14:24:58.506'), NULL::text),
('547594ce-9d92-41f8-800c-4197a944d7dc', pg_temp.t('2026-09-16 14:55:18.029'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('fd3e1b44-b061-49cc-8cba-57330048c880', pg_temp.t('2026-09-16 14:55:18.065'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('9cd04676-de15-47c2-9dd2-51de67c4c098', pg_temp.t('2026-09-16 14:55:18.121'), NULL::text),
('eb99772d-4054-4828-bd63-63fcf60e931e', pg_temp.t('2026-09-16 17:10:52.875'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('97266fdb-75e3-43ce-b801-82a69bdeefc0', pg_temp.t('2026-09-16 17:10:52.934'), NULL::text),
('2cd2cb59-d009-44c4-9e14-9879d53cc429', pg_temp.t('2026-09-17 10:42:07.485'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('188f76be-556b-4f1b-8a83-db8a9cc4da0d', pg_temp.t('2026-09-17 10:42:07.527'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('71e50bf8-b736-4cca-9a68-ef4e970c229e', pg_temp.t('2026-09-17 10:42:07.589'), NULL::text),
('6ec625c3-360f-482a-9e83-32e2fb490cfb', pg_temp.t('2026-09-17 14:51:00.612'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('d991fa78-441b-4760-843b-8419b3314130', pg_temp.t('2026-09-17 14:51:00.657'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('e2b72d4f-41bd-4b70-808f-88a38ce9ee15', pg_temp.t('2026-09-17 14:51:00.728'), NULL::text),
('676c5bc2-7f30-4bd4-a07e-4c671b789f31', pg_temp.t('2026-09-17 15:33:58.561'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('67d4f463-c098-43d8-93fe-3f0007fb7eb1', pg_temp.t('2026-09-17 15:33:58.619'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('fef9de08-1142-4df8-bddc-d719bde2f1e6', pg_temp.t('2026-09-17 15:33:58.689'), NULL::text),
('91bafd3c-5bee-4e7a-b365-44912ca70257', pg_temp.t('2026-09-18 19:48:26.564'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('7311e9dc-6c60-4fa9-bbd5-c806aeb01858', pg_temp.t('2026-09-18 19:48:26.631'), NULL::text),
('ddeba5a5-7f5a-4895-a50c-b0e3498ed2a8', pg_temp.t('2026-09-21 19:45:47.563'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('1aff4933-e0f7-4260-8a90-be4055e1aeae', pg_temp.t('2026-09-21 19:45:47.589'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('ef3dc63c-94e4-4aff-8589-831e1c019381', pg_temp.t('2026-09-21 19:45:47.670'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('da2c2395-7a07-484b-865c-cac952d385e8', pg_temp.t('2026-09-22 20:06:02.887'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('7b524dca-cd77-4c37-9057-483cc2d0a5b0', pg_temp.t('2026-09-22 20:06:02.931'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('95c5aeb4-c8e9-40cc-913b-b48482377b03', pg_temp.t('2026-09-22 20:06:02.994'), NULL::text),
('602530df-876a-480d-bf5d-1fed76c85121', pg_temp.t('2026-09-22 20:14:16.120'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('f2d5598d-11ab-440d-93ef-8361b1e994cb', pg_temp.t('2026-09-22 20:14:16.191'), NULL::text),
('9f63bcc9-6d05-48f9-b58f-4c4912e1a2bf', pg_temp.t('2026-09-23 14:47:22.774'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('790c9ea4-449b-42a1-8d91-f4e011403cdf', pg_temp.t('2026-09-23 14:47:22.824'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('70e0885a-1a2a-4f44-bee7-63012f42755c', pg_temp.t('2026-09-23 14:47:22.885'), NULL::text),
('861ad46a-dcbd-4e48-aece-d8cb9ed87706', pg_temp.t('2026-09-24 20:46:32.597'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('46c8b94c-59bf-444c-911d-789ed1d6da4a', pg_temp.t('2026-09-24 20:46:32.637'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('a5b5c5f3-cb42-43c8-9a87-51dfc9655225', pg_temp.t('2026-09-24 20:46:32.704'), NULL::text),
('98df20c2-e1bf-4dbf-a3db-25b9dbb9f570', pg_temp.t('2026-09-25 15:40:49.852'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('254ca3d6-03c0-4fa2-86ab-1e0070cf14ff', pg_temp.t('2026-09-25 15:40:49.896'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('eff718e8-75f9-4a49-8d81-ca71fa0581a0', pg_temp.t('2026-09-25 15:40:49.968'), NULL::text),
('f38e7bd3-dd6f-401e-8dce-f800fc55263c', pg_temp.t('2026-09-28 20:47:32.002'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('87ab7739-8f61-45cd-92ea-80eb2eb8430b', pg_temp.t('2026-09-28 20:47:32.077'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('024211cb-2166-410b-9c1a-944e38a37738', pg_temp.t('2026-09-28 20:47:32.136'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('34fdbb02-b15f-48a7-bb25-7985bffdce45', pg_temp.t('2026-09-28 20:56:31.984'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('5caf200e-7566-4de8-a55f-f91441f0562c', pg_temp.t('2026-09-28 20:56:32.042'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('36bac912-7bcb-4ef9-a221-d572145f5f4b', pg_temp.t('2026-09-28 20:56:32.106'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('f9bb38cf-ecf8-4698-80e9-9eeba2fe8df7', pg_temp.t('2026-09-28 20:56:32.166'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('592d4eec-7ea7-464d-855a-1df81de14a0b', pg_temp.t('2026-09-28 21:05:31.981'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('6687447e-ae09-46dd-8e70-e44b855d991f', pg_temp.t('2026-09-28 21:05:32.056'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('16af5749-786c-4753-b832-82c351f77022', pg_temp.t('2026-09-28 21:05:32.107'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('c65c53d5-0baf-4817-b240-b308d54e9c19', pg_temp.t('2026-09-29 11:11:34.709'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('77507345-52e8-47e6-9a5b-5098e82f4b79', pg_temp.t('2026-09-29 11:11:34.744'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('5a111eac-5759-41f2-b3fd-12f14e18f768', pg_temp.t('2026-09-29 11:11:34.803'), NULL::text),
('e2822b1f-e6e1-41ce-8a62-80843b4b46fb', pg_temp.t('2026-09-29 15:32:21.881'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('797419ea-5ebd-4356-9fe8-5bc12bdc599e', pg_temp.t('2026-09-29 15:32:21.921'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('43261cdf-7cef-4497-8927-4ba84c8f092e', pg_temp.t('2026-09-29 15:32:21.986'), NULL::text),
('de0c3e54-abc1-474b-80e5-927f0303a5c7', pg_temp.t('2026-09-29 20:26:57.845'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('be0c0e6c-c9b4-4610-b313-0aead7a396f0', pg_temp.t('2026-09-29 20:26:57.889'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('43a9a1fc-9512-4894-8e35-9814cbcfaf0c', pg_temp.t('2026-09-29 20:26:57.954'), NULL::text),
('1318ae16-2237-4c62-b87d-163509d38c7d', pg_temp.t('2026-09-30 12:18:39.094'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('5fbe619b-d060-4f76-be09-d91b1a166a5d', pg_temp.t('2026-09-30 12:18:39.155'), NULL::text),
('d9a360df-2488-4dda-b025-03f853634828', pg_temp.t('2026-10-01 12:26:05.591'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('4404791d-7dc4-40e4-8521-63ac095f0168', pg_temp.t('2026-10-01 12:26:05.653'), NULL::text),
('44afbc7b-67eb-4e3b-8124-19ca8e8c0495', pg_temp.t('2026-10-05 15:30:30.972'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('05ef62bc-b999-4647-a241-745b785c7a40', pg_temp.t('2026-10-05 15:30:31.016'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('5a2b8e17-1a7b-4f48-86c5-75f82ddcabb4', pg_temp.t('2026-10-05 15:30:31.090'), NULL::text),
('83193c83-cb4e-4e33-aa3c-d87a0cf473b2', pg_temp.t('2026-10-05 20:15:34.506'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('e970cfcb-2a45-463c-a450-67660e140464', pg_temp.t('2026-10-05 20:15:34.567'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('5bcf4be4-58ad-4e32-95ff-ce2c4c0ead34', pg_temp.t('2026-10-06 13:23:36.868'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('fa2cbf14-a252-41bc-8cf6-0aafd1085fcc', pg_temp.t('2026-10-06 13:23:36.921'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('43c0789a-3311-4bd1-aa60-3564e768006d', pg_temp.t('2026-10-06 13:23:36.965'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('44dd0f97-2bf9-4c6a-a424-38ecebca3b03', pg_temp.t('2026-10-06 13:32:36.862'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('47eb6efc-3557-4ca9-9f0a-5414eeeb94f8', pg_temp.t('2026-10-06 13:32:36.920'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('3defbea0-33d0-4687-9acd-3a48e5161ae7', pg_temp.t('2026-10-06 13:32:36.979'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('bccd013f-1ba1-4b75-b7d2-43a452c4ff1b', pg_temp.t('2026-10-06 13:41:36.855'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('b91514ed-f593-4696-96c7-67fd690c3b15', pg_temp.t('2026-10-06 13:41:36.905'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('54394f24-925e-47bb-b770-c01064ee3251', pg_temp.t('2026-10-06 13:41:36.957'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('62286caa-6f9d-413b-b65f-a6b89e90a344', pg_temp.t('2026-10-06 13:41:37.011'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('58658289-dcf3-4eaf-9636-adc650637236', pg_temp.t('2026-10-06 15:47:32.473'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('845bd096-c5ea-442a-a5a9-38a3694fd4c9', pg_temp.t('2026-10-06 15:47:32.520'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('c0686be8-2bec-4322-b495-9afac0fbe73f', pg_temp.t('2026-10-06 15:47:32.586'), NULL::text),
('1ee74b8f-7443-4ceb-8628-c532a9146aa9', pg_temp.t('2026-10-06 17:31:34.191'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('83eeb9df-8f6a-4b2c-a582-f885dcb2aeed', pg_temp.t('2026-10-06 17:31:34.248'), NULL::text),
('29fdf523-3b35-46ce-bb36-73ff6203b7bd', pg_temp.t('2026-10-07 16:54:03.034'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('e99cb54b-4521-492b-8881-d209660f95d7', pg_temp.t('2026-10-07 16:54:03.081'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('878e837b-e592-4ce3-8ce8-a693999eb8da', pg_temp.t('2026-10-07 16:54:03.150'), NULL::text),
('1c36a167-2de4-480e-a5f6-5d49be0f1763', pg_temp.t('2026-10-08 14:37:24.844'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('8ebcb220-281f-4bed-98cb-8b8d17e749c3', pg_temp.t('2026-10-08 14:37:24.887'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('dbeb1492-ac7e-4471-9238-e0a56767802f', pg_temp.t('2026-10-08 14:37:24.953'), NULL::text),
('3db94cef-a0bd-4f6c-9ee2-01447ba7d45c', pg_temp.t('2026-10-08 16:52:00.034'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('56f21c91-2738-419e-86b1-06a4e1d6e717', pg_temp.t('2026-10-08 21:20:37.533'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('f8a21e12-1645-46b0-898d-d17696defcb0', pg_temp.t('2026-10-08 21:20:37.575'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('3822fe31-74e4-43c9-b644-0f1e68b30cac', pg_temp.t('2026-10-08 21:20:37.640'), NULL::text),
('77cfe9a3-063b-43a6-8726-b57a02723615', pg_temp.t('2026-10-09 12:36:10.596'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('878def86-06e8-4629-98fa-af2a67579e19', pg_temp.t('2026-10-09 12:36:10.666'), NULL::text),
('f767aa6c-f0b5-454b-ad95-4aa5bc9a0153', pg_temp.t('2026-10-09 19:41:00.059'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('06a15ba8-299e-435a-abdb-317dc1bc4ca1', pg_temp.t('2026-10-12 12:17:42.318'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('9bf41bdf-e308-46f6-bfca-55eaa4458c55', pg_temp.t('2026-10-12 12:17:42.360'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('8bd8f41b-bc4b-4f65-bfe4-6abf40b0fa4e', pg_temp.t('2026-10-12 12:17:42.453'), NULL::text),
('a0334506-a814-4334-a7a3-6c88fd31858e', pg_temp.t('2026-10-12 12:24:24.811'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('0a6bf8a7-5c8e-49af-8597-16c6a972e40a', pg_temp.t('2026-10-12 12:24:24.882'), NULL::text),
('ea68fb54-043e-43c2-aae2-c200af6d2034', pg_temp.t('2026-10-12 15:22:00.044'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('1c0d9286-7b6a-44c9-b157-2b0216fab8db', pg_temp.t('2026-10-12 16:29:55.701'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('e5a21a4b-447c-43ba-93d0-92eb4b80c093', pg_temp.t('2026-10-12 16:29:55.764'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('3ebf24d0-fbe5-41b1-bda9-976ba8884769', pg_temp.t('2026-10-12 16:38:55.685'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('493541f3-5c17-41e1-b57f-a87c93eda053', pg_temp.t('2026-10-12 16:38:55.747'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('1caf4b4e-18d4-433b-9798-c58f268abc0f', pg_temp.t('2026-10-12 16:38:55.810'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('00ce0c0f-f3b1-444c-b670-38b20785e48c', pg_temp.t('2026-10-12 16:47:55.689'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('04358a1d-2f40-45af-93f5-14236fa46959', pg_temp.t('2026-10-12 16:47:55.748'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('ad12df5f-e610-4264-87cf-ddd78ed756e1', pg_temp.t('2026-10-12 16:56:55.689'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('0b23022f-a57f-454f-9775-25d42b67028f', pg_temp.t('2026-10-12 16:56:55.749'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('b41bc125-6b9d-4608-aeb9-65d3debe91d8', pg_temp.t('2026-10-12 16:56:55.805'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('9e16a7d4-98bc-4d43-be0e-c6f0514f2158', pg_temp.t('2026-10-12 18:35:00.043'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('2017a476-6f25-4016-8046-8dac5861032d', pg_temp.t('2026-10-13 20:56:27.700'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('7fbc497f-9382-4799-b0a4-03d2de78ee3c', pg_temp.t('2026-10-13 20:56:27.735'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('14c7e53d-8089-4431-84d0-16f77c0ce4f7', pg_temp.t('2026-10-13 20:56:27.815'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('335bb090-1e1b-4abc-bec9-44f504880d25', pg_temp.t('2026-10-14 15:40:00.039'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('bac6902b-0293-4896-8151-19175e5bb39d', pg_temp.t('2026-10-14 18:11:00.065'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('f731eade-7b67-447a-9065-16abdd22c50a', pg_temp.t('2026-10-15 14:09:15.772'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('559cbc78-ae76-42aa-aebc-08b5ed5be228', pg_temp.t('2026-10-15 14:09:15.810'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('cd11c868-07f4-4ec0-b702-ba9c63981923', pg_temp.t('2026-10-15 14:09:15.884'), NULL::text),
('6b8e2aa3-1289-4117-948c-09e0f2df1006', pg_temp.t('2026-10-15 16:44:25.747'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('6ae68adf-506c-46df-80f8-ba61617b5539', pg_temp.t('2026-10-15 16:44:25.814'), NULL::text),
('b607a1ac-d0d6-4443-8429-5d966ecafed5', pg_temp.t('2026-10-16 14:33:49.764'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('3acb90fb-f691-4524-9e7a-c616e395846a', pg_temp.t('2026-10-16 14:33:49.821'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('2f6d66e5-3d89-4fc1-afdf-8ea73e1c017f', pg_temp.t('2026-10-16 14:33:49.902'), NULL::text),
('f66cfe8a-59d1-4d88-b1d3-e36aaf6755a6', pg_temp.t('2026-10-19 15:58:00.041'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('a123ef01-c3cc-4757-8886-e75c6838ad2e', pg_temp.t('2026-10-19 16:55:00.034'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('7096833e-a74b-4989-8652-e7b0df06e5e4', pg_temp.t('2026-10-19 18:33:12.789'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('15d0d928-792c-4f23-a0db-ab06419a2871', pg_temp.t('2026-10-19 18:33:12.846'), NULL::text),
('fcc8b3e9-d516-4123-ae9f-3eefd618f445', pg_temp.t('2026-10-19 19:54:00.044'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('142b13d5-19f4-430d-92c0-f59dc5d77d06', pg_temp.t('2026-10-20 14:20:00.058'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('22904c42-8b93-4d8e-bd3b-5a476fa2f2f7', pg_temp.t('2026-10-20 14:20:00.086'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('4b25284d-d577-40e3-bcbd-c47672afcc2c', pg_temp.t('2026-10-20 16:11:16.097'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('0e8e8ad8-8ada-4ff7-9754-29009caa85d6', pg_temp.t('2026-10-20 16:11:16.160'), NULL::text),
('a8851aaa-04bd-41af-ba8f-6a75075061cd', pg_temp.t('2026-10-21 16:08:19.127'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('0cafb18e-b1c3-47be-b823-7a771d05918d', pg_temp.t('2026-10-21 16:08:19.161'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('50f4512e-16cc-4726-8911-8c1e94f21f96', pg_temp.t('2026-10-21 16:37:59.803'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('63eca8c9-51c3-4016-b883-6e4537c6bb2a', pg_temp.t('2026-10-21 16:37:59.869'), NULL::text),
('711120d2-76c7-4f19-a184-3ba65321df39', pg_temp.t('2026-10-21 16:48:05.898'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('507b9efa-58f7-4ebb-8b50-c8ca79570433', pg_temp.t('2026-10-21 16:48:05.967'), NULL::text),
('b4cfb361-9142-4e29-9dad-8e8429f9bfd7', pg_temp.t('2026-10-23 17:04:00.039'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('1f4042ad-b0c7-493c-9e03-d9aa0f0ea26b', pg_temp.t('2026-10-26 14:06:00.049'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('2b4bc250-217a-49cd-9053-237d90614443', pg_temp.t('2026-10-26 14:46:00.044'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('23c0add0-ea14-41db-85d5-a19842affd9a', pg_temp.t('2026-10-26 15:26:00.038'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('4a42c4db-2dca-4ec3-8c03-cb92e5f4c5f4', pg_temp.t('2026-10-26 17:24:00.037'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('3f2245b8-bcf4-418e-8a1d-d94986755152', pg_temp.t('2026-10-27 14:29:05.450'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('4e3cd19f-8fe7-451e-a73d-0de19a74487a', pg_temp.t('2026-10-27 14:29:05.517'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('49159767-7d7a-4d99-8a09-376177640fb2', pg_temp.t('2026-10-27 14:29:05.574'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('a25a1f01-a5e6-4860-b217-242f9816c8a9', pg_temp.t('2026-10-27 14:29:05.632'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('325bbcf0-b46b-40df-a4f6-1fa4bf0ffa49', pg_temp.t('2026-10-27 14:38:05.434'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('7d8534ff-2c16-40e6-b6e8-2136dcf1c48d', pg_temp.t('2026-10-27 14:38:05.490'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('f6d061fd-4af1-493b-a6be-862d116c30a2', pg_temp.t('2026-10-27 14:38:05.547'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('27f4ea5a-0cc0-4bb6-a222-6cb63c91e2d0', pg_temp.t('2026-10-27 14:47:05.437'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('a565da6f-69a2-44f2-81cf-eebf9bf2ac06', pg_temp.t('2026-10-27 14:47:05.494'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('a782521e-3572-4114-8e28-7d09ebf36e9a', pg_temp.t('2026-10-27 14:47:05.551'), '2f5d41ff-46dd-4c3b-a67f-14bd9722f270'),
('fdfbc8cb-475a-43a6-b147-05efae864cb0', pg_temp.t('2026-10-28 12:30:06.534'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('81366e5d-05ae-4967-89a1-f7e0e8b56be1', pg_temp.t('2026-10-28 12:30:06.570'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('4838a1bf-b1e8-45a0-a283-1a264f74309e', pg_temp.t('2026-10-28 12:30:06.607'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('e4f6044b-04be-47fa-a439-1f52a06bcb2d', pg_temp.t('2026-10-28 12:30:06.665'), NULL::text),
('44f9cff7-fcd5-4a19-9520-af6939cb32c7', pg_temp.t('2026-10-28 14:28:53.384'), '3f43f845-35d6-4423-939a-6342d4318895'),
('d6e4cf1c-b52a-4731-8a90-305f3b7c60b0', pg_temp.t('2026-10-28 18:30:00.045'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('868a91d0-72ca-4b8e-8752-a7cee7a83b0e', pg_temp.t('2026-10-29 18:37:00.038'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('d8ce3898-f27b-4933-bb28-2c40ec004f1c', pg_temp.t('2026-10-30 14:06:45.557'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('5ecb8d15-993b-4e50-b403-177730df3057', pg_temp.t('2026-10-30 14:06:45.597'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('bee886c6-6941-4b60-aa96-ac3e57c9e43a', pg_temp.t('2026-10-30 14:06:45.659'), NULL::text),
('04e4f53a-6c49-44c6-bcc9-4698addca7e0', pg_temp.t('2026-11-02 14:53:35.691'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('d21f8d4a-7f36-48fc-a8f7-8e704330d94e', pg_temp.t('2026-11-02 14:53:35.733'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('d9051733-a0ef-410e-afb8-88a4eda8281b', pg_temp.t('2026-11-02 14:53:35.811'), NULL::text),
('e0cf5ce7-e470-4610-9b6b-b290c8d34b4b', pg_temp.t('2026-11-02 19:26:52.150'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('95888f66-d10b-409a-90a7-a3b00bbe3d7e', pg_temp.t('2026-11-02 19:26:52.231'), NULL::text),
('b98b7aa6-4ff2-4b63-81e5-8359b390f430', pg_temp.t('2026-11-02 19:27:00.038'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('48babb08-fbca-4686-834f-25d4ef3c9f3a', pg_temp.t('2026-11-02 19:39:00.050'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('89fc7fce-b36a-468f-b03f-d0b15fc8a3f9', pg_temp.t('2026-11-03 17:04:00.050'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('fc7ab7b6-cad4-4a27-82ac-d8ba56a51738', pg_temp.t('2026-11-03 18:59:00.042'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('85fd39ef-5a27-4806-ac01-1760aa6b1bc1', pg_temp.t('2026-11-04 13:46:50.599'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('3e195d2e-31dc-4ba9-9d4e-1b20ea7f07ce', pg_temp.t('2026-11-04 13:46:50.656'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('7a1cf2fe-8f89-41ad-908c-f5b38150d6c2', pg_temp.t('2026-11-04 13:46:50.714'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('c07feeb8-6665-4e18-877d-683cdabf5eb0', pg_temp.t('2026-11-04 13:46:50.762'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('bfc7af33-0770-4f1e-86a5-33f7769011a8', pg_temp.t('2026-11-04 13:55:50.587'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('59ba713e-001e-4a29-a6b4-63d7ef200320', pg_temp.t('2026-11-04 13:55:50.635'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('7ac758b7-d0a0-48da-96a4-4f3bac840d34', pg_temp.t('2026-11-04 14:04:50.590'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('6fcbd16a-192f-487c-a2d5-a875fc1510b9', pg_temp.t('2026-11-04 14:04:50.641'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('eaa4bdf5-0cae-439d-9f79-fd6379cf2f50', pg_temp.t('2026-11-04 14:13:50.589'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('fb1f0535-ac27-4f15-8764-eff000ff16af', pg_temp.t('2026-11-04 14:13:50.654'), '86ba69fd-5e05-41bf-bfca-2344f9a53769'),
('15bbee1b-2ba2-44b5-908a-af60e98a072e', pg_temp.t('2026-11-04 17:18:09.265'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('1c10cd06-11f4-470a-89f6-c0ced948e69f', pg_temp.t('2026-11-04 17:18:09.321'), NULL::text),
('550872b2-3f3e-40e1-baf5-62066a055f9b', pg_temp.t('2026-11-04 18:48:34.743'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('cab6802e-eff0-4d32-97cf-3f915e28f94a', pg_temp.t('2026-11-04 18:48:34.794'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('f0dddbfe-c8ae-43a0-baa4-3ef69963bb87', pg_temp.t('2026-11-04 18:48:34.850'), NULL::text),
('c86b36e0-499c-426f-b62b-54c49cbcbf01', pg_temp.t('2026-11-04 20:25:00.045'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('1a638363-dcc4-4ca9-af6b-c38ad6c2262c', pg_temp.t('2026-11-05 15:19:51.716'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('4fd8d173-e327-464b-82d3-6f1c19c3b21f', pg_temp.t('2026-11-05 15:19:51.774'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('cd6f87ec-1271-4282-ad77-7271c76ae3cb', pg_temp.t('2026-11-05 16:55:00.037'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('7c6b2b62-cbf0-4341-a7b5-17ba18fa2a06', pg_temp.t('2026-11-06 14:07:16.748'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('55d3d0fa-e0f3-46d1-a11f-99d20ba9356e', pg_temp.t('2026-11-06 14:07:16.790'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('75038a79-16e8-43f8-a56c-103d0c98bcaf', pg_temp.t('2026-11-06 14:07:16.852'), NULL::text),
('878ceb42-f06f-4ca4-bc4d-36fd8f65e83d', pg_temp.t('2026-11-06 16:41:00.041'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('8805cf5a-d6e0-494e-a609-32f2f6e973c3', pg_temp.t('2026-11-06 19:06:16.398'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('54db29d4-6cef-42c3-81fc-92ac83f73baa', pg_temp.t('2026-11-06 19:06:16.454'), NULL::text),
('a3ecb87a-e779-4576-a134-c5d9360f12a6', pg_temp.t('2026-11-06 20:32:36.846'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('387a6c5d-d713-4dfe-a13c-fb89597f5e8e', pg_temp.t('2026-11-06 20:32:36.886'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('df699bde-565c-4589-b095-f881788e5673', pg_temp.t('2026-11-06 20:32:36.919'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('741b91b4-0ba4-4097-944e-a08f0d48b758', pg_temp.t('2026-11-06 20:32:36.978'), NULL::text),
('ce4b304f-21af-40fc-a7cb-2bede55bd2d1', pg_temp.t('2026-11-09 13:08:01.970'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('a571dce2-7765-44f9-8374-ac02b80f04bb', pg_temp.t('2026-11-09 13:08:02.037'), NULL::text),
('e51699e0-14d1-4e31-a3d4-6388a71fa3d9', pg_temp.t('2026-11-09 15:57:00.037'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('57954a19-a8ec-4a14-91cf-5ed62a422d9c', pg_temp.t('2026-11-09 16:55:00.037'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('55889c65-2b7d-4613-85ad-5b413c5d1f95', pg_temp.t('2026-11-09 17:41:51.385'), 'ed92dd32-7683-46f4-8b28-4122904d3e2e'),
('d7a0242e-a461-4432-b040-ac3d0db0f876', pg_temp.t('2026-11-09 18:44:00.045'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('0690e588-166d-45d5-b9d0-26a86c42c79f', pg_temp.t('2026-11-09 20:31:39.371'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('61554af1-7d9d-4714-bb4c-c5c384a878c4', pg_temp.t('2026-11-09 20:31:39.418'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('e139c8a1-aac5-4a34-b634-9cabd3698302', pg_temp.t('2026-11-09 20:31:39.478'), NULL::text),
('2d1d5452-2f8d-4e90-b131-31761533880d', pg_temp.t('2026-11-10 13:06:40.679'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('a1a86e3c-0561-4c35-b054-002482026c5a', pg_temp.t('2026-11-10 13:06:40.737'), NULL::text),
('2abd016f-694c-4655-b1c9-fc5485d68a89', pg_temp.t('2026-11-10 13:14:00.087'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('e69455d0-c3c2-4346-a41e-30577034251a', pg_temp.t('2026-11-10 13:14:00.106'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('089071c9-4e92-4e05-9959-4abe9068d164', pg_temp.t('2026-11-10 13:14:00.141'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('fd9c42e3-c6f8-4d8f-9b28-d1ac1c8aa677', pg_temp.t('2026-11-10 15:41:00.057'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('a0e60dc7-35d2-4348-9283-69dda8714b33', pg_temp.t('2026-11-10 15:41:00.078'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('1c25ae57-fa0d-4aa5-9089-7f82711278c7', pg_temp.t('2026-11-10 15:41:00.109'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('7c020eb7-cc7c-46d2-b75f-789bdfb11e99', pg_temp.t('2026-11-10 15:41:00.140'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('309c8e2a-76d5-4a95-b26c-e6d7ce111e86', pg_temp.t('2026-11-10 15:41:00.172'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('238c43bc-b801-499f-878c-b17711f54fcd', pg_temp.t('2026-11-10 17:53:00.038'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('6ccefe83-e898-4a4d-b3bf-147bec3d3702', pg_temp.t('2026-11-10 18:26:00.066'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('b679b208-46b1-4cdd-badb-894b9dc6b093', pg_temp.t('2026-11-10 18:26:00.088'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('586c7487-e31c-4c05-85d1-c5b2f6492233', pg_temp.t('2026-11-10 18:26:00.124'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('a6db0c91-d140-47ce-ac75-992111787ee0', pg_temp.t('2026-11-10 18:26:00.157'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('1af54daf-5c2c-4b1f-9427-51db3395c8c5', pg_temp.t('2026-11-10 18:26:00.187'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('ac9cedf4-77f1-44b2-ba50-da5981dae600', pg_temp.t('2026-11-10 19:14:00.041'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('1073bfc3-aed1-4c7e-b616-150e6e52f101', pg_temp.t('2026-11-10 20:03:00.068'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('dad06296-4db0-440d-8259-84df74c81389', pg_temp.t('2026-11-10 20:03:00.089'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('2fd12fbd-cbf3-44e5-bdac-509afd904163', pg_temp.t('2026-11-10 20:03:00.123'), 'e2a8c3e2-1b42-4bfc-a8e7-c540abbb3fd0'),
('2960e6f5-23ce-46fa-91ba-e16f73b6715b', pg_temp.t('2026-11-11 12:12:35.258'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('73d08c19-7731-4258-a4ff-8f64235147e4', pg_temp.t('2026-11-11 12:12:35.328'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('6ceb0a8b-571e-4049-8323-abdec806a97f', pg_temp.t('2026-11-11 12:21:35.219'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('c0d7d301-3a8e-48be-9b0f-cbad20b308c9', pg_temp.t('2026-11-11 12:21:35.269'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('6e1db492-bb33-4fd1-9fd7-c98ab15a0614', pg_temp.t('2026-11-11 12:30:35.219'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('7c9575c5-5c90-4337-b827-45470eed4189', pg_temp.t('2026-11-11 12:30:35.268'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('122f2eda-ed45-4809-a550-659d5e30d672', pg_temp.t('2026-11-11 12:30:35.315'), '7604c3d9-f55d-4f3a-8353-eba6eae23100'),
('157c11b7-ecab-4779-bc25-5804a39d0dab', pg_temp.t('2026-11-12 11:47:24.051'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('671d71f6-435a-4634-9bc9-d24e5a472ef4', pg_temp.t('2026-11-12 11:47:24.106'), NULL::text),
('546b2f61-3780-467f-a263-70e3a848014e', pg_temp.t('2026-11-12 18:42:02.510'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('08428749-3440-4ab3-bd5c-5e2899064546', pg_temp.t('2026-11-12 18:42:02.547'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('9818cc85-7166-43e2-bd5c-69ee31093275', pg_temp.t('2026-11-12 18:42:02.603'), NULL::text),
('6934ad93-14b4-40d9-8cb6-9935e406f82a', pg_temp.t('2026-11-13 17:10:00.056'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('6fc43884-86a0-4323-918c-1cf3fc77425b', pg_temp.t('2026-11-13 18:05:00.068'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('c842706d-df00-447e-8799-a832655d800d', pg_temp.t('2026-11-13 18:05:00.091'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('f4e2c404-4455-4588-a7ab-13adf10c3e5a', pg_temp.t('2026-11-13 18:05:00.117'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('d8665e06-79c3-46ab-bdb2-974dae7712d3', pg_temp.t('2026-11-16 12:41:15.721'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('66b9c306-bba3-476d-898e-42b169e427e3', pg_temp.t('2026-11-16 12:41:15.750'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('1e956b97-ffbd-435d-9172-4f6ce3cd6757', pg_temp.t('2026-11-16 12:41:15.783'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('45b3363c-0065-42ae-b7c8-5842898d6835', pg_temp.t('2026-11-16 15:09:00.048'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('abd94696-5215-4b94-b6b8-907a4dc27451', pg_temp.t('2026-11-16 19:48:19.186'), '10bf5fb3-2327-4a53-81ac-36a296d9eb86'),
('593241b2-da8f-4e1a-9c1e-51f9ff744d16', pg_temp.t('2026-11-18 16:29:39.378'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('8d10af19-a79d-4f60-8da1-892542dec037', pg_temp.t('2026-11-18 16:29:39.426'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('6f932ce9-1113-40d3-a70d-023b0e84727a', pg_temp.t('2026-11-18 16:29:39.498'), NULL::text),
('c690a5df-6838-4847-ab2f-f4baec0663c6', pg_temp.t('2026-11-18 17:21:03.668'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('62eae854-9f1f-4de7-8c12-c2f05ceeeaaf', pg_temp.t('2026-11-18 17:21:03.705'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('bd8be29e-a8a2-459d-b6fd-d98081de1efb', pg_temp.t('2026-11-18 17:21:03.769'), NULL::text),
('843edd0f-6fcb-47cb-ba3f-3e5849fa34d5', pg_temp.t('2026-11-18 18:46:38.990'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('c8dac396-8cc4-4d20-bec1-d030a685bbab', pg_temp.t('2026-11-18 18:46:39.058'), NULL::text),
('78f170e5-80f0-47ff-b4ce-8de8a80bfb9a', pg_temp.t('2026-11-19 12:52:00.074'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('9a7e631c-0494-4f7f-8b1b-7cc50043d1fb', pg_temp.t('2026-11-19 12:52:00.096'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('1417b53a-892c-493d-b607-54b161beeaf6', pg_temp.t('2026-11-19 12:52:00.143'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('ae2d3080-a321-4ed4-b557-0bad3f25370a', pg_temp.t('2026-11-19 12:52:00.171'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('65b83854-1499-4108-a668-098e9b0538c8', pg_temp.t('2026-11-19 12:52:00.196'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('288afa34-bfb6-447c-b9dd-fc341682daf2', pg_temp.t('2026-11-19 14:10:15.451'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('451ee7f1-f3f5-4b62-bfe8-148e0db1b917', pg_temp.t('2026-11-19 14:10:15.500'), NULL::text),
('3a01313e-04b1-4e3b-a752-0596812b63e9', pg_temp.t('2026-11-19 16:17:00.082'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('7135640d-ab96-406a-bfe5-57371c2db435', pg_temp.t('2026-11-19 16:17:00.102'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('3f545786-ee9c-490d-bad3-c29f85ca83a4', pg_temp.t('2026-11-19 16:17:00.135'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('ff76cb31-82d1-4693-b1a8-de8ff4c98c61', pg_temp.t('2026-11-19 16:17:00.170'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('5949f6e5-249b-49f3-8f3c-ccd96e422508', pg_temp.t('2026-11-19 16:17:00.206'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('0dd022d9-41b4-4fd0-be77-4bdee12aa2f0', pg_temp.t('2026-11-19 16:17:00.237'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('0fc15707-d68c-49c9-b46f-eb7446897057', pg_temp.t('2026-11-19 18:08:00.038'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('a6a2d7e6-31df-490c-b23e-b01084a4ee13', pg_temp.t('2026-11-19 19:44:00.057'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('181f0170-794d-4f1d-bec3-57702392490c', pg_temp.t('2026-11-19 19:44:00.079'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('c2413f41-6dbc-4f07-8b69-a16445b01251', pg_temp.t('2026-11-19 19:44:00.111'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('3fbc7e93-26ee-479a-b6f2-640ee19a1e74', pg_temp.t('2026-11-19 19:44:00.140'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('b3285e42-b8e2-47f6-b7dd-a22f9fc96020', pg_temp.t('2026-11-19 19:44:00.171'), '1eab6d00-30e8-4aed-98e5-b6aba6592eff'),
('94221bb5-976e-4d9c-a9c7-07da14d6a696', pg_temp.t('2026-11-20 13:07:38.581'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('fa758f9c-0195-46f7-baa6-2011903a8874', pg_temp.t('2026-11-20 13:07:38.621'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('738a1ae2-0773-476b-9160-56c7218088f0', pg_temp.t('2026-11-20 13:07:38.656'), 'c6df6db4-da31-4e07-9847-6a10c1afeee7'),
('131b81ba-157d-4ded-b59e-fa8d97f9d37e', pg_temp.t('2026-11-20 13:07:38.722'), NULL::text),
('703da0fa-bd30-4bbc-abc4-88fddcd88301', pg_temp.t('2026-11-20 13:50:14.722'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('67b3639e-f8ea-4e6d-818e-37cdb0a3afe0', pg_temp.t('2026-11-20 13:50:14.767'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('0637cb2f-70a3-4db8-aa94-699468c504f1', pg_temp.t('2026-11-20 13:50:14.850'), NULL::text),
('0b856482-4cde-4620-b5ec-355196733198', pg_temp.t('2026-11-20 15:25:00.043'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('e9051a24-3da5-4fc8-9005-73b42b4a71c4', pg_temp.t('2026-11-20 19:05:00.037'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('ca0d2e58-db22-419e-8399-99afb200d34e', pg_temp.t('2026-11-20 19:20:43.276'), '1ef6c338-a534-49f2-9594-56d23577dd67')) AS v(id, at, by) WHERE x.id = v.id;
UPDATE "JournalEntry" AS x SET status = 'POSTED', "postedAt" = v.at, "postedById" = v.by FROM (VALUES
('1b4ae159-d0f0-472c-99ac-0114ead79d12', pg_temp.t('2026-11-20 19:20:43.332'), NULL::text),
('46e0704a-3bbe-4622-99f7-a4554b1f4ab5', pg_temp.t('2026-11-23 15:15:00.043'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('74189db5-cf9a-41a5-be6c-8a416d5a4a8c', pg_temp.t('2026-11-23 16:34:35.282'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('551b4650-7bf8-40d2-824d-308c8b186fb1', pg_temp.t('2026-11-23 16:34:35.341'), NULL::text),
('9b89cf65-15f5-4956-8ae3-12f144ea38fb', pg_temp.t('2026-11-23 16:58:58.216'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('bc4588e0-02dc-4815-b269-7ca98f9a1f5e', pg_temp.t('2026-11-23 16:58:58.274'), NULL::text),
('ea667f6a-e684-4bc4-a79c-c439ec7fcd35', pg_temp.t('2026-11-23 17:12:11.593'), '8cf30328-b37a-4599-8596-54b2dce1e71c'),
('62fc3f4b-1458-4e19-8e6a-73b16e6ac36e', pg_temp.t('2026-11-23 20:56:00.036'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('447747e2-e7fb-4a03-b9a3-4abe14ddac47', pg_temp.t('2026-11-24 15:23:07.812'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('a70fc8b7-d40b-4c62-9e5d-95c8436de6dd', pg_temp.t('2026-11-24 15:23:07.854'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('a058b14f-78e4-4cc3-81d1-fcaf98af4c17', pg_temp.t('2026-11-24 15:23:07.911'), NULL::text),
('d23898cf-d458-4a37-a471-6d00dc50bdd1', pg_temp.t('2026-11-25 18:07:00.038'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('90de2991-b691-4790-a469-38837d0af43e', pg_temp.t('2026-11-26 14:05:00.054'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('6321a6a6-8414-425c-a5b3-6ceb6ffc916e', pg_temp.t('2026-11-26 14:05:00.073'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('26579191-5d8d-47c6-86f6-a92a96212a67', pg_temp.t('2026-11-26 14:05:00.106'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('714893d3-98b0-4896-8cf4-d7cf83abf048', pg_temp.t('2026-11-26 14:05:00.149'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('1e297ab8-e70a-4c2e-8ba6-ad68dc82403d', pg_temp.t('2026-11-26 14:05:00.174'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('3836b1fe-d008-40e9-83a5-98e15fc5a57a', pg_temp.t('2026-11-26 17:13:46.405'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('b4a8b569-3589-4067-a600-cca47a5260c1', pg_temp.t('2026-11-26 17:13:46.468'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('84254165-23b7-45e1-b59e-c9170d708612', pg_temp.t('2026-11-26 17:22:46.392'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('65e6b181-0f11-4c62-8589-eba218efb2b3', pg_temp.t('2026-11-26 17:22:46.439'), '566fc9d0-ba80-468e-b2e8-bcbe3ee13fd4'),
('7eb20af8-8b7e-4eac-a560-0994d6107ea1', pg_temp.t('2026-11-26 17:31:00.066'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('88815aa6-5165-4231-81b0-a5fb77194d1f', pg_temp.t('2026-11-26 17:31:00.085'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('36df9de3-f22e-432a-acc8-3ccd51e0dc26', pg_temp.t('2026-11-26 17:31:00.119'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('7506e7c3-7efb-441a-a5e4-26c528cfd0d4', pg_temp.t('2026-11-26 17:31:00.150'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('3472a76c-e5b0-4a42-be97-f3820ae43160', pg_temp.t('2026-11-26 17:31:00.178'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('79b16b75-7417-4c2f-94bb-03576ab63c13', pg_temp.t('2026-11-26 20:48:00.085'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('db0313c8-adb1-4fb9-bd1d-38b61b88f186', pg_temp.t('2026-11-26 20:48:00.120'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('41ef48e7-05e2-4183-97db-12de141c3556', pg_temp.t('2026-11-26 20:48:00.164'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('2d6960c9-c558-4a7e-b9d1-43f24b0ddc8d', pg_temp.t('2026-11-26 20:48:00.196'), '79611973-ea65-400a-98f7-d47a4a0973bd'),
('67fe5b9f-3d92-40f0-bd83-d03a14012f7d', pg_temp.t('2026-11-27 12:34:11.118'), 'ffe01ceb-09a0-43ba-8fee-baa6bb775524'),
('73844f6c-d193-4802-95ac-ddf67109c15b', pg_temp.t('2026-11-27 16:06:00.053'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('7adfc844-d655-427f-86dd-475ca08c3054', pg_temp.t('2026-11-30 17:20:00.064'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('c2cd2db6-9eb1-426b-8362-8dcb368d31ea', pg_temp.t('2026-11-30 17:20:00.091'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('a84df6a9-a90a-46de-bdcc-c7687b36d599', pg_temp.t('2026-11-30 18:37:18.936'), '87eec47a-8e03-4031-9baf-d9e5cf633117'),
('256f9bd5-8bf6-417b-b6f0-18918ccaccb2', pg_temp.t('2026-11-30 18:37:19.015'), NULL::text),
('e2a26b6e-4b5b-42e3-b54d-dde3946a2dcb', pg_temp.t('2026-11-30 18:37:27.519'), '1ef6c338-a534-49f2-9594-56d23577dd67'),
('10d5a532-7298-4006-bf99-b623404060c9', pg_temp.t('2026-11-30 18:37:27.633'), NULL::text),
('ceb4fb9d-ec5d-4ea3-b5e5-d46143481d0e', pg_temp.t('2026-11-30 20:19:30.329'), 'fe83f263-563a-41e5-96fa-9ea24afe679d'),
('d8309eb3-e4c2-4d74-8bff-5cdb54e11e7b', pg_temp.t('2026-11-30 20:19:30.403'), NULL::text),
('ed457c6c-7326-4117-8e69-ca583a25a0f1', pg_temp.t('2026-11-30 20:47:00.043'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('7c05af98-6ffb-4819-9f9a-388c568c2efb', pg_temp.t('2026-11-30 20:57:00.038'), '11a4487c-17b7-4a22-bb3a-7ce10c65a1fc'),
('9c2af6be-efe1-4e20-a61f-90d976a3c25a', pg_temp.t('2026-11-30 21:16:19.872'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('0af17296-4967-4efc-a72d-8f23cf72fd72', pg_temp.t('2026-11-30 21:16:19.913'), '1cd551a7-3f69-4612-a04c-dc3ab6769e31'),
('bbf756c1-b2db-474f-978f-5bd9fab101cf', pg_temp.t('2026-11-30 21:16:19.979'), NULL::text)) AS v(id, at, by) WHERE x.id = v.id;
END IF; END $cb_ledger$;
$cb_body$;
  DELETE FROM "AppSetting" WHERE key LIKE 'datapack.core-business.part-%';
  INSERT INTO "AppSetting" (key, value, "updatedAt") VALUES ('datapack.core-business', jsonb_build_object('loadedAt', now(), 'shiftDays', (SELECT n FROM cb_cfg), 'ledger', pg_temp.ledger_on(), 'generatedFor', '2026-11-30', 'rows', 7283), now());
END $cb_pack$;

COMMIT;
