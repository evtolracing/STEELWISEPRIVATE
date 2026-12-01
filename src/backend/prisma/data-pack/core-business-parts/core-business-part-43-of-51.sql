-- STEELWISE core business data pack, part 43 of 51. Run the parts in order.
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
  IF EXISTS (SELECT 1 FROM "AppSetting" WHERE key IN ('datapack.core-business.part-43', 'datapack.core-business')) THEN
    RAISE NOTICE 'The core business data pack is already loaded (%). Nothing was changed.', 'datapack.core-business.part-43';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "AppSetting" WHERE key = 'datapack.core-business.part-42') THEN RAISE EXCEPTION 'Run the parts in order: % has not been run yet. Nothing was changed.', 'datapack.core-business.part-42'; END IF;
  EXECUTE $cb_body$
UPDATE "MaterialMovement" AS x SET "workOrderId" = v.ref FROM (VALUES
('17b5211f-88df-46a2-82ee-0c78db8c23d7', 'dadc3655-bc88-4fd0-809f-c0a0cb2077a9'),
('cbbdd49d-1ba3-407a-806f-8f4bc3729de6', 'dadc3655-bc88-4fd0-809f-c0a0cb2077a9'),
('5f8a564b-db9b-4624-880e-50b20bbcf556', 'dadc3655-bc88-4fd0-809f-c0a0cb2077a9'),
('14b820d1-65ef-4626-99e7-f1542b0bf50b', 'dadc3655-bc88-4fd0-809f-c0a0cb2077a9'),
('f2e10dd5-ad7f-40db-b8e8-c9a75573c497', 'dadc3655-bc88-4fd0-809f-c0a0cb2077a9'),
('0ca1f6c3-8c26-415b-9fbc-f0a69459c482', 'dadc3655-bc88-4fd0-809f-c0a0cb2077a9'),
('d487487d-22a1-48e4-977e-a4bb20bf8e05', 'dadc3655-bc88-4fd0-809f-c0a0cb2077a9'),
('908f0be0-e2ae-4c0e-b7ca-d8272deb5d33', '764c5906-d277-4bcd-827c-3e44a0e1d4b1'),
('c7641b52-6bd5-4c7d-a578-cfde1ba140f1', '764c5906-d277-4bcd-827c-3e44a0e1d4b1'),
('f7731592-220a-4889-a53f-503f9107c7b5', '764c5906-d277-4bcd-827c-3e44a0e1d4b1'),
('cb5b02d5-3104-4500-b5e2-61e96193564c', '764c5906-d277-4bcd-827c-3e44a0e1d4b1'),
('9e711e78-bb71-44b4-8ef8-afe8520cb039', '764c5906-d277-4bcd-827c-3e44a0e1d4b1'),
('a295be3d-0a1c-473f-a882-18da23676783', '764c5906-d277-4bcd-827c-3e44a0e1d4b1'),
('b35f5030-162b-438b-b716-a95d0eb55a00', '18dec9a3-eb62-4514-a9d0-c40995627dde'),
('2d04502d-7ea4-46e3-bdef-37f55f15f798', '18dec9a3-eb62-4514-a9d0-c40995627dde'),
('97f1588f-3c45-4cc1-949b-6eac803c0667', '18dec9a3-eb62-4514-a9d0-c40995627dde'),
('27ec2fe2-1a57-46a6-bc4b-6d39126245a4', '18dec9a3-eb62-4514-a9d0-c40995627dde'),
('630231a8-ba9b-4b96-a88b-6990627af52a', '18dec9a3-eb62-4514-a9d0-c40995627dde'),
('23477873-297f-438c-8823-266fe99a682b', '18dec9a3-eb62-4514-a9d0-c40995627dde'),
('db4bb2dd-25e1-4859-993b-4cb300d56d92', '18dec9a3-eb62-4514-a9d0-c40995627dde'),
('00481221-76c7-4126-9565-f762c93b37b1', 'eecc1410-e963-458b-817f-b515657e85a5'),
('68c30b45-4f5b-4a42-bd6b-24849fb2a492', 'eecc1410-e963-458b-817f-b515657e85a5'),
('6965e0c4-b801-4f61-834b-60c83a722105', 'eecc1410-e963-458b-817f-b515657e85a5'),
('915b2ee5-3bae-4d4f-8586-8b91449c6132', 'eecc1410-e963-458b-817f-b515657e85a5'),
('98c558ce-96c5-40ba-92e1-06bb8361f627', 'eecc1410-e963-458b-817f-b515657e85a5'),
('80daf83e-72c2-4e21-b0f9-1a0d8535c2e2', 'eecc1410-e963-458b-817f-b515657e85a5')) AS v(id, ref) WHERE x.id = v.id;

UPDATE "Package" AS x SET "jobId" = v.ref FROM (VALUES
('20b6636f-2af8-4445-be59-af7930209de3', '1603243d-119b-4e59-b2c5-bb3a041172ab'),
('b3b6a4f7-0183-4867-98f4-8a422ae6bd88', '23dbe178-5f3c-4722-a5d2-bb4580357f18'),
('d8c7c7f1-b8ce-4490-bd24-f734de0b573e', '4a5d2f50-f808-4c69-86f1-52907cb3800a'),
('706efd55-05ef-4bff-8393-b78b2132023b', 'd6c42c3b-ae10-4dd4-a0eb-d6718ba48202'),
('7fca27bd-ae49-4a06-8a13-87e7b4956a9c', '151d1da9-6ac6-431d-bcf2-d413d448d68c'),
('788005b9-7283-48ce-9816-48ec2dcef56b', 'cb2f5873-91b5-4f64-bf40-d8c7c43cf02b'),
('c85c9617-f14a-4fab-a310-8864809eb08e', 'c314f3a5-2815-44c7-a0c6-5d919d0250f5'),
('22a0459b-d144-4ff8-8c6e-21e1671736d0', '0c722fd8-873a-43ab-aae3-891fc711e049'),
('c397266d-39e3-4100-89ed-6b195045768f', '79876b51-9627-47dd-978f-efa8be8fe11f'),
('012e90b6-15b3-4058-a547-e97757a6ac51', 'f0e89559-e697-44a7-9ab3-5ec45e2431ef'),
('f97d262e-d9c0-416a-9640-09241e0c67fb', 'f5491b49-d98d-4bed-bf9d-af15124dceff'),
('93022bf0-1996-4ff9-a3f7-3ca6219e7de7', 'a5fd773c-a704-4937-8b6e-e4108558ecf1'),
('3671cd87-583f-4bcc-a1d1-8276ee7f623b', 'a8319c24-2f13-4388-943d-e9555ebf7f2a'),
('92a427de-da6d-4da3-ad5b-8e374d6c88d6', '2ed17efc-1885-4d04-a6ae-5cdfb6b46152'),
('422589c4-89d9-43d8-9ef1-20fa36ed7b6c', 'bea644c4-8176-4f8e-ab30-35891ab2e4b2'),
('7707a8b6-666d-49c8-ac46-b5309476e145', '051ad38a-190c-4fa7-9f23-b731aa9e6f61'),
('91114cad-472f-4f4d-a90f-a53ec72dc855', '7ea46199-39ce-4226-ab62-c4917239268d'),
('45c3c2dd-617a-4a69-b5e0-ee2150dd5723', '229450be-677e-4b9b-a3b5-ce02f230f4cb'),
('e976d0e3-03fb-4fa5-9e33-c917ef1528a9', '68d8a485-fedf-4557-9bab-d47b530f94cf'),
('d24caa82-e712-4668-aeea-28c5523ce159', 'd0642fde-15c4-400a-b5a6-e75e4a723a06'),
('cfb08f08-59ef-43c1-b62b-1c50c5f00708', '526f1897-f1b5-4604-86c4-3894210d31f2'),
('d477677b-c170-4117-bda8-e34b2d061fc0', '77d89221-3717-4ca4-a40e-fbd54a0f94e8'),
('e653d09a-750e-4a82-b0bf-8601eac6a18e', 'e90452af-3c39-4ae1-ab78-8db0288cd6a4'),
('5fba386c-33e6-411f-b204-cc9efc7cd048', 'f6d978f3-2bcf-4910-b532-3350241a81da'),
('4ecdbfd7-cfc2-4846-9c98-4240c552affe', 'fd4d5bc0-cf57-40b1-8fbf-67ba3a62efb5'),
('e9f0605d-8256-4c65-9fef-dcbf33057d2c', '8f2f9ad7-f9a2-445c-b9b7-32c1af08b959'),
('af339d92-234d-4a64-b989-a0598e5f19a1', '42d516cb-f5b7-4dd5-beb3-e4ef800fc676'),
('73ea5385-8599-4a62-9cb0-79f71b30c921', '3b1a43e0-f97d-4220-85a0-2676064bf79c'),
('a3a000d9-2c4d-42fc-9e7d-f443d0a3375a', 'd8e20b3c-f48f-46d6-8a9a-a934431cabd5'),
('6598e262-c3e8-48d2-b72b-8262a16548d6', 'f8c2291b-192c-4e5a-a564-7eab1ddd80d8'),
('483422ae-cb3a-40e7-a402-13be490ff0bb', '729e8062-e21d-447a-b246-f00b507a18c7'),
('00c722af-ffea-4a5c-905d-c08f253d3a54', 'c773100d-4041-42ed-b72a-31451c4b5d7a'),
('c74a89d0-c3c0-4a9c-a003-c35b3ebf40f7', 'd8c359eb-2a48-46d4-8ed8-eadb91c5a942'),
('eb362c65-a23d-4b82-9807-a986bb2714d6', '6f5efdf2-af85-4859-ae96-3bd68e989d62'),
('baabd9bb-6f00-4a52-bddd-85bdc6207966', '0fc274bc-ef39-4515-82fa-7769608f0755'),
('9d49ce2b-aa35-4402-bb24-eb5967e7be81', '535c530b-9042-48f2-918f-3aab94f83a24'),
('e9e2d62c-a035-4998-aedc-2baf82670c31', '4860ee0e-f976-420f-a94d-bdb4c617fe40'),
('3df7540e-fa0f-448c-992c-c80a858c3a2d', 'c09e8d97-d557-4376-961a-2338f6bd325b'),
('3447aa5e-ac5d-49f1-b549-7d64be35e3b7', 'c01be6e2-669b-4918-8bd7-9ad04fe6ed29'),
('4454c431-5a4d-4010-88fc-05cbcd815a38', '3d32e51c-acf8-4261-b789-8c0efdc26adb'),
('d2152db2-3ff4-48d7-a475-3a95da5589c2', 'c581cd45-15b4-4f0f-ba4c-bedc34f6fa29'),
('f3a3e3d8-6174-4737-8af5-a165ddb72528', '67b72f8c-8506-4b98-9a34-36b49141eeec'),
('95489448-58a4-4b4f-9430-c190935f3b44', 'e09c7728-878f-48e4-8847-96086260d9f0'),
('1767e4f0-4409-47f0-ad05-1994c2715e93', 'cc4ef498-9ec3-4c6f-9243-cd28b4ccee7e'),
('484d2fa8-3e0b-4cf9-b9ef-f864219dbef6', 'bc974a05-8c08-4062-994e-c8fee14fe0d5'),
('694433d1-6692-4c60-99f5-31d18ccaaeb4', '3c5144e3-d3f8-4d9e-903b-e634c0a59764'),
('c01c6c8d-bbf9-42b0-b5ad-dd37639763ef', 'd7fa94da-4aec-49e9-a74a-69b98803789b'),
('232c8519-f68a-493c-8858-c0938ff74fa3', '85aa6fb6-17fa-4648-9539-759a1e84491b'),
('7084dc5a-437e-497d-88d9-9d76a80e105f', 'ca65d7ee-e613-4f43-8466-bb7bfcf5d7f0'),
('c75f9c6c-742c-405f-84b9-738d3ea55cee', '0fdca7da-8e26-44f1-b25c-b87717e81a2e'),
('fcd3ea2f-e9c9-45ae-8566-9bc181f19472', 'bdb1af74-6aac-46dc-b05c-87edf4a16f2b'),
('cc9a91dd-c2b5-4317-a6a0-4351667f9f0c', '7d2b94b1-bccb-4c8a-895e-e3120cc2e985'),
('88358670-35c7-4f59-99c4-5a3a0ca627a7', 'f4c14bad-bb89-45a1-8cc0-26139080bfe9'),
('d172a8b0-4e82-4614-b369-8eae37ad47cb', 'ee77e4dd-e9e1-4046-b852-6eeddf0ea981'),
('0104327b-994a-4b76-b19a-5719ec1bff76', 'd0c39ba2-68bd-4a6b-90dc-0b08735b5c8c'),
('f3c39836-d38b-4521-af78-88c51f4a76b7', '5ad815c1-69a2-4c65-bbfc-6279536e44e8'),
('62022265-4d85-4cd0-a20f-6df857f37c3e', '267281dc-e09c-4834-81c6-2d3bc472ad50'),
('3e1f517e-46f0-4001-a76d-9f81ee0d88fb', '8d6ae0c5-5872-4eae-86fa-4f04fdf6b379'),
('56ceba1b-cb17-41d8-891b-2d4dd0927b04', 'd8fe9b05-e26a-4be6-b1e8-de76c57b71d4'),
('84536e96-03f7-4992-ae58-def8a42ad1dc', 'dbf53b8f-2ae2-45a6-aa9d-65e713fdc4ef'),
('569be459-63eb-430e-81f3-919be7ba84a4', 'fb28c03b-be82-4ec5-b2fd-f3aaf5f4ee5b'),
('ebdcfcc6-bc67-48b6-aa80-930918ac459d', '7efdab7d-2b85-4a75-9e80-52e06252186d'),
('e1364bea-0880-4d33-afb9-6bc4498b7860', '533a2abe-2207-4f38-a168-15e1309d1e48'),
('4e6e55f2-1e11-46fa-8e99-241b66d0c76c', 'e4163580-990d-4621-8b5c-a3bea82834ef'),
('e7c7241a-e5f9-4416-bf02-d562bc020bca', '7d64056d-0a2f-4dee-8b5a-4acd530ea7a8'),
('d7d98358-402e-4e4f-a07f-83d386412688', 'b2d1dbb0-8739-4a89-b5ee-4ded6d71b964'),
('149086de-97f7-4104-b866-835ecb06419a', '8db08e56-40c0-48db-ad9e-87a6d86c19b7'),
('86aa8bcb-6f62-44ee-8669-5c5edf0d3fba', 'c837b3c6-9c4e-4ec7-b0bc-da39a61a0d1f'),
('ac854609-0948-4f4b-bc97-95fbd3fd0abf', 'ee3056f2-d8bb-41d5-9260-e00624ab6fb1'),
('02a80360-9e38-4fc6-9c7e-db16a4457229', '9c4ef68b-765c-4053-9738-25ec3d02d8f0'),
('5ac69c00-edba-4c49-b56f-2af6dec07d58', '6fb9e265-fbbf-4043-9aca-f7b2e6b5b338'),
('ca2538a6-f629-4d80-8e51-b04395a28f6b', '02e25bc2-cf35-47e7-80cc-552fab261337'),
('f812bdaf-ad90-4658-bb9a-0ae72d899a06', '3c36e3cf-9ab6-443a-813e-203e66a3963f'),
('fbb51333-e150-47db-b327-64262436ca15', 'f9749115-91ce-4cfa-a36d-fcf36ed24f99'),
('a1bb70eb-73a5-41b2-882c-5eee698ccac3', 'a36dbe9b-a80b-48d9-8ed3-b78137331045'),
('b23c5d18-fe2f-4557-96fb-f8c1d4379ca6', '818ebb71-3b64-45bd-b873-690ee19ceb09'),
('28a8f17c-c4c9-4658-be4a-83ef2b5b6608', 'be589c39-43df-4ac2-8470-2b0b85c1769a'),
('5c933c22-3559-4adc-8d36-bcd731ee1f8a', '2ad9b0d2-b07d-45d0-bed2-9af18ee66014'),
('177eb463-14b2-4cb1-b0ff-e3d4ac7d9f6f', '6fbc8a15-e7f1-46e7-bd10-3d7401973f8f'),
('668763e6-fadb-4b50-8edb-378d1d5ac9a4', '93535cc8-7ac8-492f-ad61-b11c3e868cf5'),
('ce568fd4-7cf7-44a2-8bd7-5778ac70ed80', 'f23519a1-598b-4ebb-a33c-ca3fa15d67da'),
('eeeaf0e2-b18e-4efb-8e69-b43fbf1dfc1c', '7305aaf0-e66a-4725-aa24-0af6bf6c2210'),
('f4fd950f-11aa-4eb8-9048-10af14cd7b98', '8cd36f03-846e-4418-9fd7-9f350f616190'),
('c15b282e-6f82-4b94-8257-25f386117ec7', '7eeda5e0-8f4d-4245-93f6-508ae5bcab17'),
('f0a5b697-170f-4f35-8f67-2f11f7eb8c70', '8942394e-deea-4729-9fe9-20dc9f2d73be'),
('13681e6e-6c09-4b9f-8829-bd743aedb104', '3aff5993-9c94-4c35-9098-d1b53cc3a031'),
('26afe73c-5ed5-4e93-abf9-b75080d58ed3', 'feb68913-95c8-4fa1-9105-04a0e58f9e42'),
('88463324-1ff8-4983-9519-c3f213ee4b65', '762159ed-a67a-46a5-a7ce-21d163bf850e'),
('767ce546-5265-4be7-a684-306964ae8b2a', '6afc3282-4a0d-4fe9-9827-04db4bc1ecf9'),
('71619113-8994-4264-9e35-08fe93332446', '5e687d4d-35b6-4b1c-9d46-73eabdac10c8'),
('27931b87-d91a-49a7-a04b-b1bd62bc9f3f', 'e31df085-8c03-4be1-9d89-fb06ec35c6cb'),
('16c79ae5-23a8-471d-87cb-0f349bdfa56f', '487ace6e-d23a-4c23-bb7c-68a973c4a5e0'),
('d91ca50f-d381-4c8d-9234-7bb9047500db', '7e463034-eb05-47eb-acdf-1f372dc2f2cd'),
('d85661c9-bd1e-4759-ac83-c49640cda3e6', 'c36f4bd4-7224-4f6a-bac9-882e9401ba34'),
('727807de-31ae-4232-b03a-cd21c38e3c2a', '8e2d06ae-337f-49ec-b79f-9724939230e1'),
('30325307-f0de-4091-a3e8-860510f74f50', '4cd27e64-3251-4426-af7c-ce1935b7a429'),
('9e99820d-895c-4eb9-93bc-c42e290df087', '2b34c534-b94e-4162-a7eb-2fa9730b429e'),
('cae1b0c3-b8af-47c2-96f8-8faedefe746f', '62ac2846-a57a-49b9-9dbf-acb76801b8af'),
('14002757-7aad-47b6-b71b-38b266a744ec', 'f565ddd7-605c-45ef-a085-f9442d872ef1'),
('67ce7fb4-d51b-4550-8afa-4bf14aaa6066', '5b110017-7387-4bcd-b2be-8a9001057e9f'),
('275db87b-d722-4317-8356-5f5bdf28caf8', '7e88d97f-e17e-42d0-81ee-b6fefd35ffd7'),
('93c7021e-e2e7-4776-a037-444e70db4f16', 'fa632282-fddf-4eb9-ad40-c28cb883f6ab'),
('6539b698-f7d7-46b4-84f9-4c26bbd970ed', 'f4464db9-59c8-4365-8b47-ff9791f992f2'),
('01baa471-1895-41b1-bae5-5114dc23f701', '0956dedf-ec9a-4d43-b60c-a10e68e0ebab'),
('048f8467-7846-4d7f-8276-a10ed5ffc879', '8987d456-5d07-48a3-a3b7-efb37c39994f'),
('44dde8b1-c8a1-40b3-b7d1-1caf49dc56e5', '21f6ae37-d462-4b66-8bf4-499cc66d5541'),
('89117727-d78d-423d-a811-760f050e5265', '2478c333-20ed-4706-8db9-1f9950baafe7'),
('06341749-2824-4b30-baa6-f98529316b44', '642c335c-cf7c-48c5-aefd-0da502236fa5'),
('0071d609-b953-4f26-a538-cbed27b0c9ed', 'ae58ffe3-f4b8-4944-a4ef-e3d2a7d3813b'),
('713871a6-1ea3-4449-9413-212cedef56de', '1f9bd996-380b-4833-a987-cda72c653200'),
('0345e5c0-1482-4c3a-92d7-7650dce620b9', 'aad42493-4216-4464-a2d7-045e0654fba7'),
('9c22040e-3178-43dc-a3e3-46bd5c62b209', '79027a78-d4c5-4eca-9ca6-a53082a9c16a'),
('f97299dd-99f2-43e7-8c8c-18bf52ed2d76', '356eb542-82c7-41f9-862a-ed79e17476ac'),
('58e5095c-c4c6-49f6-82ba-0b74dfd40ea6', '87a83a6b-72ed-4769-bbf4-4b07c3ab681b'),
('d30b721c-0111-4609-84e6-0b1ae2de0856', 'bd4a6a94-e561-43d1-91e6-14dca4031d0c'),
('de956b1f-817a-4abf-80da-ad88e938b092', 'd469e85c-a981-4d65-a5d7-5a16cd9e4fd0'),
('0d591aaf-cdc3-46ab-a7e8-575a7c9a618c', '82cbe044-a426-4e74-895d-d717fec8000d')) AS v(id, ref) WHERE x.id = v.id;

UPDATE "DropTag" AS x SET "jobId" = v.ref FROM (VALUES
('4177b699-dc26-44c1-855f-9a5b7c57e477', '1603243d-119b-4e59-b2c5-bb3a041172ab'),
('9a1b3a71-269a-4ef4-a9ba-8d07306cd349', '23dbe178-5f3c-4722-a5d2-bb4580357f18'),
('1f29177f-55e2-477d-ae9e-172944b2f01b', '4a5d2f50-f808-4c69-86f1-52907cb3800a'),
('44b0ef22-0612-43f7-8438-0ff6f9cc96bb', 'd6c42c3b-ae10-4dd4-a0eb-d6718ba48202'),
('c4c36f1c-31c1-4910-a64a-6b4807f56d33', '151d1da9-6ac6-431d-bcf2-d413d448d68c'),
('1885f77c-4a46-4235-8e80-fcfd6d6d06e2', 'cb2f5873-91b5-4f64-bf40-d8c7c43cf02b'),
('7b206d49-f405-46fc-8662-e8df3315da36', 'c314f3a5-2815-44c7-a0c6-5d919d0250f5'),
('f2dfba44-61c0-4093-a260-28ab610837d7', '0c722fd8-873a-43ab-aae3-891fc711e049'),
('68a4fe4d-41c0-433c-9a1e-02b7bbd92063', '79876b51-9627-47dd-978f-efa8be8fe11f'),
('263cb021-2252-4aff-9673-33e8bb81a210', 'f0e89559-e697-44a7-9ab3-5ec45e2431ef'),
('6c858bd3-7c82-4c2f-ac37-d4fbe8e44048', 'f5491b49-d98d-4bed-bf9d-af15124dceff'),
('53ab8c8f-846f-4935-a779-639010e94bab', 'a5fd773c-a704-4937-8b6e-e4108558ecf1'),
('feba3489-ed70-4028-a90e-1a27b00e9827', 'a8319c24-2f13-4388-943d-e9555ebf7f2a'),
('5d574eec-62a6-4c3d-8bf3-ad03670a0290', '2ed17efc-1885-4d04-a6ae-5cdfb6b46152'),
('d13a16f9-81af-4bac-bf02-2bcf0d8a8903', 'bea644c4-8176-4f8e-ab30-35891ab2e4b2'),
('2ec9ba77-c63c-431c-bef4-29fc1b39a402', '051ad38a-190c-4fa7-9f23-b731aa9e6f61'),
('4a8b53d9-62a6-4a1e-9347-7c4dc118a7db', '7ea46199-39ce-4226-ab62-c4917239268d'),
('de82f4f7-33e1-462f-a997-8b84047a78b2', '229450be-677e-4b9b-a3b5-ce02f230f4cb'),
('df68ddfe-e57f-4baa-b2d6-c1a31d6d0c9b', '68d8a485-fedf-4557-9bab-d47b530f94cf'),
('012a0110-1a7d-40e8-af15-fb76931926eb', 'd0642fde-15c4-400a-b5a6-e75e4a723a06'),
('0309c3a7-6239-4f86-b7bd-5e5a1191bade', '526f1897-f1b5-4604-86c4-3894210d31f2'),
('2108784a-9355-49a4-aa92-ca7efec573a2', '77d89221-3717-4ca4-a40e-fbd54a0f94e8'),
('15c57e01-63d4-4245-9449-c3f7775960df', 'e90452af-3c39-4ae1-ab78-8db0288cd6a4'),
('865dff70-2778-4f0e-9dc8-8bc042f5ec76', 'f6d978f3-2bcf-4910-b532-3350241a81da'),
('3d2341c9-e802-4b0b-b138-8f4a2320da25', 'fd4d5bc0-cf57-40b1-8fbf-67ba3a62efb5'),
('32b21b6d-0934-409f-b1b3-d78b79eafc1f', '8f2f9ad7-f9a2-445c-b9b7-32c1af08b959'),
('677cfbcb-4680-4e1c-a4f6-284e0c798808', '42d516cb-f5b7-4dd5-beb3-e4ef800fc676'),
('7167bd95-a0e6-40eb-93b9-f09f7c6ca58a', '3b1a43e0-f97d-4220-85a0-2676064bf79c'),
('ccba9fae-8e91-4008-b33f-84a19e382462', 'd8e20b3c-f48f-46d6-8a9a-a934431cabd5'),
('f9412928-ffc4-429a-9e4c-affb6f25e345', 'f8c2291b-192c-4e5a-a564-7eab1ddd80d8'),
('e99f95ba-e2e7-4417-93ef-9673d7afa4b9', '729e8062-e21d-447a-b246-f00b507a18c7'),
('e798691c-18ac-45eb-b42d-0bc21d1a5faf', 'c773100d-4041-42ed-b72a-31451c4b5d7a'),
('88e3748c-4d9b-4ca1-969f-a68804238d8f', 'd8c359eb-2a48-46d4-8ed8-eadb91c5a942'),
('c31f6f1b-cfc3-4ecb-86dd-10a2587cfe10', '6f5efdf2-af85-4859-ae96-3bd68e989d62'),
('60494afa-7048-4fc8-a062-4bff5ed6ae90', '0fc274bc-ef39-4515-82fa-7769608f0755'),
('c89d63d4-45f4-44c2-8572-df1ad47a9d0d', '535c530b-9042-48f2-918f-3aab94f83a24'),
('fcee035d-1f3a-489a-a02a-176b57cb2d96', '4860ee0e-f976-420f-a94d-bdb4c617fe40'),
('db136e87-5072-4b8d-ad76-d7c946c5606e', 'c09e8d97-d557-4376-961a-2338f6bd325b'),
('d7db4c04-4931-4639-a6a4-4596a435fa6f', 'c01be6e2-669b-4918-8bd7-9ad04fe6ed29'),
('deec138c-98dd-4b9d-b7da-af9245a1efe7', '3d32e51c-acf8-4261-b789-8c0efdc26adb'),
('78cec949-d215-44f7-97a4-c8ed5497003a', 'c581cd45-15b4-4f0f-ba4c-bedc34f6fa29'),
('6d38fa6a-668e-41f8-a762-3800fa3f014d', '67b72f8c-8506-4b98-9a34-36b49141eeec'),
('e40c80b3-54cd-48e6-a531-db4bc222524e', 'e09c7728-878f-48e4-8847-96086260d9f0'),
('4b38db50-9d4d-4a97-a877-2d9f2e421fe8', 'cc4ef498-9ec3-4c6f-9243-cd28b4ccee7e'),
('66222053-e253-4106-9f88-790c7c846710', 'bc974a05-8c08-4062-994e-c8fee14fe0d5'),
('c1e49899-d759-4b71-ade2-af09f27c6961', '3c5144e3-d3f8-4d9e-903b-e634c0a59764'),
('6ac5a420-6c4f-41c9-a191-c562858e38ce', 'd7fa94da-4aec-49e9-a74a-69b98803789b'),
('33f88638-b60c-4c0d-9c7e-dc64e3d89f80', '85aa6fb6-17fa-4648-9539-759a1e84491b'),
('65de6f06-936a-4b2b-8825-0020fdbf578d', 'ca65d7ee-e613-4f43-8466-bb7bfcf5d7f0'),
('7bdc7189-fa05-4022-b610-1a18de3af64e', '0fdca7da-8e26-44f1-b25c-b87717e81a2e'),
('7c71b1d7-3b9a-4a22-baae-b8e78818d20c', 'bdb1af74-6aac-46dc-b05c-87edf4a16f2b'),
('1d63cb7c-41bd-4834-b05a-14729324fb7d', '7d2b94b1-bccb-4c8a-895e-e3120cc2e985'),
('2903bcd6-a844-4629-86d1-496293e1b086', 'f4c14bad-bb89-45a1-8cc0-26139080bfe9'),
('b208fe42-6df0-426c-bef3-70f74317a28b', 'ee77e4dd-e9e1-4046-b852-6eeddf0ea981'),
('2c1dd5b3-e51e-4324-98b2-1163e81fb1fa', 'd0c39ba2-68bd-4a6b-90dc-0b08735b5c8c'),
('cbf1202b-2aaf-46cc-b51c-ddccde858e50', '5ad815c1-69a2-4c65-bbfc-6279536e44e8'),
('02d54d36-3fef-4d4b-9040-405a9f55bae8', '267281dc-e09c-4834-81c6-2d3bc472ad50'),
('e90690b6-c29d-414a-839b-dbe5fc1c2775', '8d6ae0c5-5872-4eae-86fa-4f04fdf6b379'),
('bbb90d08-8c75-4aa9-a45f-9ac10205ee91', 'd8fe9b05-e26a-4be6-b1e8-de76c57b71d4'),
('c89e8c19-edc8-4e78-9d3a-db9550c631ae', 'dbf53b8f-2ae2-45a6-aa9d-65e713fdc4ef'),
('635bc2eb-21b5-4733-b9ca-1d9a288ee048', 'fb28c03b-be82-4ec5-b2fd-f3aaf5f4ee5b'),
('1bf30a13-4c68-4959-af9c-fa44ccddc011', '7efdab7d-2b85-4a75-9e80-52e06252186d'),
('c9bd7e30-eacb-4b11-9e92-1c6b3a91a1a0', '533a2abe-2207-4f38-a168-15e1309d1e48'),
('6667b61d-830b-42af-a80f-cd95cf9b33a9', 'e4163580-990d-4621-8b5c-a3bea82834ef'),
('82b1579e-d324-4add-8ff9-9642d0b1e8fb', '7d64056d-0a2f-4dee-8b5a-4acd530ea7a8'),
('d855482e-16d3-4b2f-a15a-26e8766e608d', 'b2d1dbb0-8739-4a89-b5ee-4ded6d71b964'),
('f564c6d4-a854-4f0d-9c13-c15e9183b946', '8db08e56-40c0-48db-ad9e-87a6d86c19b7'),
('dcbc0231-9626-4470-8bff-cb5a3050791f', 'c837b3c6-9c4e-4ec7-b0bc-da39a61a0d1f'),
('7268b35a-81f9-4e77-8b4e-f02f60fc997a', 'ee3056f2-d8bb-41d5-9260-e00624ab6fb1'),
('75af9160-036a-4c58-9c0e-c599d0ba34e1', '9c4ef68b-765c-4053-9738-25ec3d02d8f0'),
('8a0f3e23-0c44-4216-af90-58de3e87390c', '6fb9e265-fbbf-4043-9aca-f7b2e6b5b338'),
('be4f1a81-7494-4348-a5db-a742cbe86f05', '02e25bc2-cf35-47e7-80cc-552fab261337'),
('ca268392-c102-4ed2-b2de-b8b2d86d6698', '3c36e3cf-9ab6-443a-813e-203e66a3963f'),
('6835cf2a-9461-4c07-87f7-7689cad7e092', 'f9749115-91ce-4cfa-a36d-fcf36ed24f99'),
('ace4ec9f-7f37-4343-876d-02d377946d1b', 'a36dbe9b-a80b-48d9-8ed3-b78137331045'),
('fc313334-8ec5-4c34-aaa9-d0eb1a381989', '818ebb71-3b64-45bd-b873-690ee19ceb09'),
('81f29ab7-6641-4b4f-84d8-95cbe2c9a9c0', 'be589c39-43df-4ac2-8470-2b0b85c1769a'),
('5c0030c8-429c-44a0-b1fb-d711ae9d0435', '2ad9b0d2-b07d-45d0-bed2-9af18ee66014'),
('bc75c748-e900-4007-9a75-095c381b8f2e', '6fbc8a15-e7f1-46e7-bd10-3d7401973f8f'),
('bb040150-6f7b-4c39-9da9-27ac08c664fb', '93535cc8-7ac8-492f-ad61-b11c3e868cf5'),
('ae893a08-488d-4ca4-82bc-0adbb5fb9aaa', '7305aaf0-e66a-4725-aa24-0af6bf6c2210'),
('fca406ed-e717-4719-931a-66c738d66647', 'f23519a1-598b-4ebb-a33c-ca3fa15d67da'),
('9ed6ee85-272f-4bd7-a087-b9b500a7dd6a', '7eeda5e0-8f4d-4245-93f6-508ae5bcab17'),
('d7b7cc24-50cf-4d60-887c-759ffadfe048', '8cd36f03-846e-4418-9fd7-9f350f616190'),
('12149f4b-3474-4241-a986-a23b5d7712e4', '8942394e-deea-4729-9fe9-20dc9f2d73be'),
('b402572b-9e4a-4b7d-adb2-022b1f568148', '3aff5993-9c94-4c35-9098-d1b53cc3a031'),
('009605be-0dab-4f5a-b78d-7bf2efbdc4ce', '762159ed-a67a-46a5-a7ce-21d163bf850e'),
('83fc327c-68eb-4367-9e53-9be5339ef2f2', 'feb68913-95c8-4fa1-9105-04a0e58f9e42'),
('cdf63561-f9e5-4333-b587-0a76fcf3e36c', '5e687d4d-35b6-4b1c-9d46-73eabdac10c8'),
('aaaa7c0e-aed6-44e1-9b73-9eecf4ae736e', '6afc3282-4a0d-4fe9-9827-04db4bc1ecf9'),
('dfcf5751-0fb7-4f5e-b5bb-b38ddb73acd9', 'e31df085-8c03-4be1-9d89-fb06ec35c6cb'),
('f75fa138-dd77-4035-b146-3bf36cf3e3b6', '487ace6e-d23a-4c23-bb7c-68a973c4a5e0'),
('69f02ea8-ce3e-4aa7-a429-f524f1daeff0', '7e463034-eb05-47eb-acdf-1f372dc2f2cd'),
('1929f7da-c624-4397-a874-5c0c29eccfb3', 'c36f4bd4-7224-4f6a-bac9-882e9401ba34'),
('5f915914-5b2d-4003-97e2-75d9064bc077', '8e2d06ae-337f-49ec-b79f-9724939230e1'),
('1a868f29-4b0a-4e24-b918-e57c9ec59425', '4cd27e64-3251-4426-af7c-ce1935b7a429'),
('98cbedff-3b80-48dd-8b7f-b9bd0c2ef0f4', '2b34c534-b94e-4162-a7eb-2fa9730b429e'),
('7f2d3306-8602-45c4-ad80-a8998b24c280', '62ac2846-a57a-49b9-9dbf-acb76801b8af'),
('7bae0231-9a99-40ef-867d-fa6f54814fe4', 'f565ddd7-605c-45ef-a085-f9442d872ef1'),
('ced195da-c960-48f5-a78c-90e44f2550dd', '5b110017-7387-4bcd-b2be-8a9001057e9f'),
('5be4f51a-ae2c-41a2-9a1c-fce7f721ef17', '7e88d97f-e17e-42d0-81ee-b6fefd35ffd7'),
('8ccf9e1b-2a79-422f-a6e4-bb97927af6a4', 'fa632282-fddf-4eb9-ad40-c28cb883f6ab'),
('3db116c3-47aa-4ae0-9fe8-14b4b44b97f2', 'f4464db9-59c8-4365-8b47-ff9791f992f2'),
('d67d868e-3537-4689-8122-899b9e62748d', '0956dedf-ec9a-4d43-b60c-a10e68e0ebab'),
('7820f59f-c08a-408e-b731-e6480eb34c14', '8987d456-5d07-48a3-a3b7-efb37c39994f'),
('021ca36c-41f5-49e1-ab50-5f9ca64d860e', '21f6ae37-d462-4b66-8bf4-499cc66d5541'),
('575caabb-c163-4987-b652-550dc4f35365', 'ae58ffe3-f4b8-4944-a4ef-e3d2a7d3813b'),
('4b2c74ca-616b-4c2a-aac7-531ce8281e88', 'aad42493-4216-4464-a2d7-045e0654fba7'),
('6b6d1ee9-ed13-4506-a860-8f6b0ebf83a2', '2478c333-20ed-4706-8db9-1f9950baafe7'),
('657b0fef-7cae-4710-8733-0478a276ea50', '79027a78-d4c5-4eca-9ca6-a53082a9c16a'),
('5f8081c3-d887-401d-be83-3851699d2a39', '356eb542-82c7-41f9-862a-ed79e17476ac'),
('73a888be-161d-4f22-88e2-e42bd10f8a17', 'bd4a6a94-e561-43d1-91e6-14dca4031d0c'),
('96ebcb80-4c51-4f13-ae41-e8d3179832e7', 'd469e85c-a981-4d65-a5d7-5a16cd9e4fd0'),
('ee33e764-1351-40e2-be9b-80771f338ae0', '82cbe044-a426-4e74-895d-d717fec8000d')) AS v(id, ref) WHERE x.id = v.id;

UPDATE "Job" AS x SET "workOrderId" = v.ref FROM (VALUES
('8dad81cd-c883-4eed-849b-6e344ebfa056', 'dadc3655-bc88-4fd0-809f-c0a0cb2077a9'),
('8afa0506-7cee-4611-bfef-95bc4c7d5d26', '764c5906-d277-4bcd-827c-3e44a0e1d4b1'),
('ee78fd42-6300-4427-8359-419ab09a8054', '18dec9a3-eb62-4514-a9d0-c40995627dde'),
('de0b7fe1-e134-4212-a27d-d1bc4e6fbce3', 'eecc1410-e963-458b-817f-b515657e85a5'),
('15115156-2a3b-45b7-96cd-561033aa7b28', 'b9e1f55d-4bb4-4ff6-bdab-a44c833f6530'),
('94461a3a-97fa-4c28-8850-9b0c41a5ac94', '942a2477-e382-4373-b1b7-b001765db207'),
('86166bc6-6084-4ddb-9887-c350c898a2ff', 'f99b9dc7-2613-4930-918f-b12e45d5021a'),
('1af46e45-0ca4-4b7c-b5ec-0184a7bd28a1', '6de5f764-79d9-4bf1-a97a-c1856e67cb8c'),
('a51e766a-31d4-4c14-878f-a0c2eb096423', '279f9ffe-1b6b-401c-a23b-b6ef873668a3')) AS v(id, ref) WHERE x.id = v.id;

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-07 16:17:00.576'), "qtyAvailable" = "qtyAvailable" + (-1009.83), "qtyOnHand" = "qtyOnHand" + (-1009.83), "lastMovement" = pg_temp.t('2026-09-07 16:17:00.575') WHERE "coilId" = pg_temp.coil('JX-26-100116');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-07 16:17:00.618') WHERE id = pg_temp.coil('JX-26-100116');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-07 20:23:44.683'), "qtyAvailable" = "qtyAvailable" + (-1508.16), "qtyOnHand" = "qtyOnHand" + (-1508.16), "lastMovement" = pg_temp.t('2026-09-07 20:23:44.682') WHERE "coilId" = pg_temp.coil('BC-26-100246');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-07 20:23:44.723') WHERE id = pg_temp.coil('BC-26-100246');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-10 11:10:42.968'), "qtyAvailable" = "qtyAvailable" + (-551.32), "qtyOnHand" = "qtyOnHand" + (-551.32), "lastMovement" = pg_temp.t('2026-09-10 11:10:42.967') WHERE "coilId" = pg_temp.coil('CT-26-100049');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-10 11:10:43.005') WHERE id = pg_temp.coil('CT-26-100049');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-10 11:10:43.014'), "qtyAvailable" = "qtyAvailable" + (-135), "qtyOnHand" = "qtyOnHand" + (-135), "lastMovement" = pg_temp.t('2026-09-10 11:10:43.013') WHERE "coilId" = pg_temp.coil('CT-26-100265');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-10 11:10:43.046') WHERE id = pg_temp.coil('CT-26-100265');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-10 11:10:43.054'), "qtyAvailable" = "qtyAvailable" + (-1225.15), "qtyOnHand" = "qtyOnHand" + (-1225.15), "lastMovement" = pg_temp.t('2026-09-10 11:10:43.054') WHERE "coilId" = pg_temp.coil('CT-26-100088');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-10 11:10:43.087') WHERE id = pg_temp.coil('CT-26-100088');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-11 16:08:24.891'), "qtyAvailable" = "qtyAvailable" + (-288.67), "qtyOnHand" = "qtyOnHand" + (-288.67), "lastMovement" = pg_temp.t('2026-09-11 16:08:24.890') WHERE "coilId" = pg_temp.coil('L2-26-100190');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-11 16:08:24.925') WHERE id = pg_temp.coil('L2-26-100190');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-15 15:58:06.820'), "qtyAvailable" = "qtyAvailable" + (-147.78), "qtyOnHand" = "qtyOnHand" + (-147.78), "lastMovement" = pg_temp.t('2026-09-15 15:58:06.819') WHERE "coilId" = pg_temp.coil('PV-26-100201');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-15 15:58:06.872') WHERE id = pg_temp.coil('PV-26-100201');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-15 15:58:06.885'), "qtyAvailable" = "qtyAvailable" + (-63.18), "qtyOnHand" = "qtyOnHand" + (-63.18), "lastMovement" = pg_temp.t('2026-09-15 15:58:06.884') WHERE "coilId" = pg_temp.coil('PV-26-100431');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-15 15:58:06.924') WHERE id = pg_temp.coil('PV-26-100431');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-16 17:10:52.837'), "qtyAvailable" = "qtyAvailable" + (-66.82), "qtyOnHand" = "qtyOnHand" + (-66.82), "lastMovement" = pg_temp.t('2026-09-16 17:10:52.836') WHERE "coilId" = pg_temp.coil('JX-26-100181');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-16 17:10:52.882') WHERE id = pg_temp.coil('JX-26-100181');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-16 14:55:18.002'), "qtyAvailable" = "qtyAvailable" + (-137.84), "qtyOnHand" = "qtyOnHand" + (-137.84), "lastMovement" = pg_temp.t('2026-09-16 14:55:18.002') WHERE "coilId" = pg_temp.coil('CT-26-100595');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-16 14:55:18.035') WHERE id = pg_temp.coil('CT-26-100595');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-16 14:55:18.043'), "qtyAvailable" = "qtyAvailable" + (-2552.4), "qtyOnHand" = "qtyOnHand" + (-2552.4), "lastMovement" = pg_temp.t('2026-09-16 14:55:18.042') WHERE "coilId" = pg_temp.coil('CT-26-100084');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-16 14:55:18.071') WHERE id = pg_temp.coil('CT-26-100084');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 21:16:19.845'), "qtyAvailable" = "qtyAvailable" + (-2152.71), "qtyOnHand" = "qtyOnHand" + (-2152.71), "lastMovement" = pg_temp.t('2026-11-30 21:16:19.844') WHERE "coilId" = pg_temp.coil('BC-26-100079');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-30 21:16:19.880') WHERE id = pg_temp.coil('BC-26-100079');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-16 14:24:58.418'), "qtyAvailable" = "qtyAvailable" + (-137.07), "qtyOnHand" = "qtyOnHand" + (-137.07), "lastMovement" = pg_temp.t('2026-09-16 14:24:58.418') WHERE "coilId" = pg_temp.coil('BC-26-100446');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-16 14:24:58.448') WHERE id = pg_temp.coil('BC-26-100446');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-17 15:33:58.533'), "qtyAvailable" = "qtyAvailable" + (-2235.6), "qtyOnHand" = "qtyOnHand" + (-2235.6), "lastMovement" = pg_temp.t('2026-09-17 15:33:58.533') WHERE "coilId" = pg_temp.coil('PV-26-100485');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-17 15:33:58.571') WHERE id = pg_temp.coil('PV-26-100485');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-17 15:33:58.581'), "qtyAvailable" = "qtyAvailable" + (-588.33), "qtyOnHand" = "qtyOnHand" + (-588.33), "lastMovement" = pg_temp.t('2026-09-17 15:33:58.580') WHERE "coilId" = pg_temp.coil('PV-26-100318');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-17 15:33:58.626') WHERE id = pg_temp.coil('PV-26-100318');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-17 14:51:00.579'), "qtyAvailable" = "qtyAvailable" + (-40.84), "qtyOnHand" = "qtyOnHand" + (-40.84), "lastMovement" = pg_temp.t('2026-09-17 14:51:00.578') WHERE "coilId" = pg_temp.coil('L2-26-100127');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-17 14:51:00.619') WHERE id = pg_temp.coil('L2-26-100127');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-17 14:51:00.628'), "qtyAvailable" = "qtyAvailable" + (-82), "qtyOnHand" = "qtyOnHand" + (-82), "lastMovement" = pg_temp.t('2026-09-17 14:51:00.627') WHERE "coilId" = pg_temp.coil('L2-26-100244');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-17 14:51:00.668') WHERE id = pg_temp.coil('L2-26-100244');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-17 10:42:07.455'), "qtyAvailable" = "qtyAvailable" + (-805), "qtyOnHand" = "qtyOnHand" + (-805), "lastMovement" = pg_temp.t('2026-09-17 10:42:07.455') WHERE "coilId" = pg_temp.coil('JX-26-100261');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-17 10:42:07.495') WHERE id = pg_temp.coil('JX-26-100261');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-17 10:42:07.504'), "qtyAvailable" = "qtyAvailable" + (-1837.73), "qtyOnHand" = "qtyOnHand" + (-1837.73), "lastMovement" = pg_temp.t('2026-09-17 10:42:07.503') WHERE "coilId" = pg_temp.coil('JX-26-100067');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-17 10:42:07.533') WHERE id = pg_temp.coil('JX-26-100067');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-18 19:48:26.534'), "qtyAvailable" = "qtyAvailable" + (-76.57), "qtyOnHand" = "qtyOnHand" + (-76.57), "lastMovement" = pg_temp.t('2026-09-18 19:48:26.533') WHERE "coilId" = pg_temp.coil('BC-26-100149');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-18 19:48:26.572') WHERE id = pg_temp.coil('BC-26-100149');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-22 20:06:02.857'), "qtyAvailable" = "qtyAvailable" + (-108.75), "qtyOnHand" = "qtyOnHand" + (-108.75), "lastMovement" = pg_temp.t('2026-09-22 20:06:02.856') WHERE "coilId" = pg_temp.coil('CT-26-100254');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-22 20:06:02.898') WHERE id = pg_temp.coil('CT-26-100254');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-22 20:06:02.906'), "qtyAvailable" = "qtyAvailable" + (-275.66), "qtyOnHand" = "qtyOnHand" + (-275.66), "lastMovement" = pg_temp.t('2026-09-22 20:06:02.906') WHERE "coilId" = pg_temp.coil('CT-26-100029');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-22 20:06:02.937') WHERE id = pg_temp.coil('CT-26-100029');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-22 20:14:16.093'), "qtyAvailable" = "qtyAvailable" + (-1053), "qtyOnHand" = "qtyOnHand" + (-1053), "lastMovement" = pg_temp.t('2026-09-22 20:14:16.092') WHERE "coilId" = pg_temp.coil('PV-26-100394');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-22 20:14:16.127') WHERE id = pg_temp.coil('PV-26-100394');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-23 14:47:22.738'), "qtyAvailable" = "qtyAvailable" + (-480), "qtyOnHand" = "qtyOnHand" + (-480), "lastMovement" = pg_temp.t('2026-09-23 14:47:22.737') WHERE "coilId" = pg_temp.coil('L2-26-100290');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-23 14:47:22.788') WHERE id = pg_temp.coil('L2-26-100290');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-23 14:47:22.799'), "qtyAvailable" = "qtyAvailable" + (-156.09), "qtyOnHand" = "qtyOnHand" + (-156.09), "lastMovement" = pg_temp.t('2026-09-23 14:47:22.798') WHERE "coilId" = pg_temp.coil('L2-26-100359');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-23 14:47:22.830') WHERE id = pg_temp.coil('L2-26-100359');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-24 20:46:32.569'), "qtyAvailable" = "qtyAvailable" + (-1326.39), "qtyOnHand" = "qtyOnHand" + (-1326.39), "lastMovement" = pg_temp.t('2026-09-24 20:46:32.568') WHERE "coilId" = pg_temp.coil('JX-26-100344');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-24 20:46:32.604') WHERE id = pg_temp.coil('JX-26-100344');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-24 20:46:32.613'), "qtyAvailable" = "qtyAvailable" + (-144.33), "qtyOnHand" = "qtyOnHand" + (-144.33), "lastMovement" = pg_temp.t('2026-09-24 20:46:32.612') WHERE "coilId" = pg_temp.coil('JX-26-100201');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-24 20:46:32.644') WHERE id = pg_temp.coil('JX-26-100201');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-25 15:40:49.816'), "qtyAvailable" = "qtyAvailable" + (-3846.98), "qtyOnHand" = "qtyOnHand" + (-3846.98), "lastMovement" = pg_temp.t('2026-09-25 15:40:49.816') WHERE "coilId" = pg_temp.coil('BC-26-100088');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-25 15:40:49.861') WHERE id = pg_temp.coil('BC-26-100088');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-25 15:40:49.870'), "qtyAvailable" = "qtyAvailable" + (-2205.27), "qtyOnHand" = "qtyOnHand" + (-2205.27), "lastMovement" = pg_temp.t('2026-09-25 15:40:49.869') WHERE "coilId" = pg_temp.coil('BC-26-100040');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-25 15:40:49.902') WHERE id = pg_temp.coil('BC-26-100040');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-29 15:32:21.845'), "qtyAvailable" = "qtyAvailable" + (-73.7), "qtyOnHand" = "qtyOnHand" + (-73.7), "lastMovement" = pg_temp.t('2026-09-29 15:32:21.844') WHERE "coilId" = pg_temp.coil('CT-26-100251');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-29 15:32:21.887') WHERE id = pg_temp.coil('CT-26-100251');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-05 20:15:34.481'), "qtyAvailable" = "qtyAvailable" + (-111.03), "qtyOnHand" = "qtyOnHand" + (-111.03), "lastMovement" = pg_temp.t('2026-10-05 20:15:34.480') WHERE "coilId" = pg_temp.coil('CT-26-100292');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-29 15:32:21.926') WHERE id = pg_temp.coil('CT-26-100292');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-29 11:11:34.686'), "qtyAvailable" = "qtyAvailable" + (-112.32), "qtyOnHand" = "qtyOnHand" + (-112.32), "lastMovement" = pg_temp.t('2026-09-29 11:11:34.685') WHERE "coilId" = pg_temp.coil('PV-26-100386');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-29 11:11:34.714') WHERE id = pg_temp.coil('PV-26-100386');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-29 11:11:34.723'), "qtyAvailable" = "qtyAvailable" + (-69.56), "qtyOnHand" = "qtyOnHand" + (-69.56), "lastMovement" = pg_temp.t('2026-09-29 11:11:34.723') WHERE "coilId" = pg_temp.coil('PV-26-100196');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-29 11:11:34.749') WHERE id = pg_temp.coil('PV-26-100196');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-29 20:26:57.812'), "qtyAvailable" = "qtyAvailable" + (-528), "qtyOnHand" = "qtyOnHand" + (-528), "lastMovement" = pg_temp.t('2026-09-29 20:26:57.811') WHERE "coilId" = pg_temp.coil('L2-26-100294');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-29 20:26:57.851') WHERE id = pg_temp.coil('L2-26-100294');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-29 20:26:57.862'), "qtyAvailable" = "qtyAvailable" + (-428.8), "qtyOnHand" = "qtyOnHand" + (-428.8), "lastMovement" = pg_temp.t('2026-09-29 20:26:57.861') WHERE "coilId" = pg_temp.coil('L2-25-100014');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-29 20:26:57.896') WHERE id = pg_temp.coil('L2-25-100014');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-09-30 12:18:39.060'), "qtyAvailable" = "qtyAvailable" + (-168.48), "qtyOnHand" = "qtyOnHand" + (-168.48), "lastMovement" = pg_temp.t('2026-09-30 12:18:39.059') WHERE "coilId" = pg_temp.coil('JX-26-100493');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-09-30 12:18:39.101') WHERE id = pg_temp.coil('JX-26-100493');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-01 12:26:05.556'), "qtyAvailable" = "qtyAvailable" + (-1422.4), "qtyOnHand" = "qtyOnHand" + (-1422.4), "lastMovement" = pg_temp.t('2026-10-01 12:26:05.555') WHERE "coilId" = pg_temp.coil('BC-26-100081');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-01 12:26:05.597') WHERE id = pg_temp.coil('BC-26-100081');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-18 16:29:39.344'), "qtyAvailable" = "qtyAvailable" + (-2082.76), "qtyOnHand" = "qtyOnHand" + (-2082.76), "lastMovement" = pg_temp.t('2026-11-18 16:29:39.343') WHERE "coilId" = pg_temp.coil('CT-26-100042');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-18 16:29:39.386') WHERE id = pg_temp.coil('CT-26-100042');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-05 15:30:30.990'), "qtyAvailable" = "qtyAvailable" + (-45.94), "qtyOnHand" = "qtyOnHand" + (-45.94), "lastMovement" = pg_temp.t('2026-10-05 15:30:30.989') WHERE "coilId" = pg_temp.coil('CT-26-100209');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-05 15:30:31.022') WHERE id = pg_temp.coil('CT-26-100209');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-06 15:47:32.446'), "qtyAvailable" = "qtyAvailable" + (-299.36), "qtyOnHand" = "qtyOnHand" + (-299.36), "lastMovement" = pg_temp.t('2026-10-06 15:47:32.445') WHERE "coilId" = pg_temp.coil('L2-26-100194');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-06 15:47:32.482') WHERE id = pg_temp.coil('L2-26-100194');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-06 15:47:32.493'), "qtyAvailable" = "qtyAvailable" + (-653.41), "qtyOnHand" = "qtyOnHand" + (-653.41), "lastMovement" = pg_temp.t('2026-10-06 15:47:32.492') WHERE "coilId" = pg_temp.coil('L2-26-100042');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-06 15:47:32.526') WHERE id = pg_temp.coil('L2-26-100042');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-06 17:31:34.164'), "qtyAvailable" = "qtyAvailable" + (-918.86), "qtyOnHand" = "qtyOnHand" + (-918.86), "lastMovement" = pg_temp.t('2026-10-06 17:31:34.163') WHERE "coilId" = pg_temp.coil('PV-26-100012');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-06 17:31:34.198') WHERE id = pg_temp.coil('PV-26-100012');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-07 16:54:03.053'), "qtyAvailable" = "qtyAvailable" + (-148.74), "qtyOnHand" = "qtyOnHand" + (-148.74), "lastMovement" = pg_temp.t('2026-10-07 16:54:03.052') WHERE "coilId" = pg_temp.coil('JX-26-100285');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-07 16:54:03.088') WHERE id = pg_temp.coil('JX-26-100285');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-08 21:20:37.504'), "qtyAvailable" = "qtyAvailable" + (-857.61), "qtyOnHand" = "qtyOnHand" + (-857.61), "lastMovement" = pg_temp.t('2026-10-08 21:20:37.504') WHERE "coilId" = pg_temp.coil('BC-26-100025');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-08 21:20:37.541') WHERE id = pg_temp.coil('BC-26-100025');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-08 21:20:37.549'), "qtyAvailable" = "qtyAvailable" + (-600), "qtyOnHand" = "qtyOnHand" + (-600), "lastMovement" = pg_temp.t('2026-10-08 21:20:37.548') WHERE "coilId" = pg_temp.coil('BC-26-100161');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-08 21:20:37.582') WHERE id = pg_temp.coil('BC-26-100161');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-08 14:37:24.813'), "qtyAvailable" = "qtyAvailable" + (-2940.36), "qtyOnHand" = "qtyOnHand" + (-2940.36), "lastMovement" = pg_temp.t('2026-10-08 14:37:24.812') WHERE "coilId" = pg_temp.coil('L2-26-100021');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-08 14:37:24.851') WHERE id = pg_temp.coil('L2-26-100021');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-08 14:37:24.862'), "qtyAvailable" = "qtyAvailable" + (-54.13), "qtyOnHand" = "qtyOnHand" + (-54.13), "lastMovement" = pg_temp.t('2026-10-08 14:37:24.861') WHERE "coilId" = pg_temp.coil('L2-26-100115');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-08 14:37:24.893') WHERE id = pg_temp.coil('L2-26-100115');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-09 12:36:10.560'), "qtyAvailable" = "qtyAvailable" + (-1225.15), "qtyOnHand" = "qtyOnHand" + (-1225.15), "lastMovement" = pg_temp.t('2026-10-09 12:36:10.559') WHERE "coilId" = pg_temp.coil('CT-26-100048');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-09 12:36:10.603') WHERE id = pg_temp.coil('CT-26-100048');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-12 12:17:42.292'), "qtyAvailable" = "qtyAvailable" + (-1006.39), "qtyOnHand" = "qtyOnHand" + (-1006.39), "lastMovement" = pg_temp.t('2026-10-12 12:17:42.292') WHERE "coilId" = pg_temp.coil('PV-26-100376');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-12 12:17:42.324') WHERE id = pg_temp.coil('PV-26-100376');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-12 12:17:42.334'), "qtyAvailable" = "qtyAvailable" + (-153), "qtyOnHand" = "qtyOnHand" + (-153), "lastMovement" = pg_temp.t('2026-10-12 12:17:42.333') WHERE "coilId" = pg_temp.coil('PV-26-100172');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-12 12:17:42.368') WHERE id = pg_temp.coil('PV-26-100172');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-12 12:24:24.779'), "qtyAvailable" = "qtyAvailable" + (-42.12), "qtyOnHand" = "qtyOnHand" + (-42.12), "lastMovement" = pg_temp.t('2026-10-12 12:24:24.778') WHERE "coilId" = pg_temp.coil('JX-26-100507');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-12 12:24:24.823') WHERE id = pg_temp.coil('JX-26-100507');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-15 16:44:25.721'), "qtyAvailable" = "qtyAvailable" + (-46.39), "qtyOnHand" = "qtyOnHand" + (-46.39), "lastMovement" = pg_temp.t('2026-10-15 16:44:25.720') WHERE "coilId" = pg_temp.coil('CT-26-100315');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-15 16:44:25.754') WHERE id = pg_temp.coil('CT-26-100315');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-15 14:09:15.743'), "qtyAvailable" = "qtyAvailable" + (-37.64), "qtyOnHand" = "qtyOnHand" + (-37.64), "lastMovement" = pg_temp.t('2026-10-15 14:09:15.742') WHERE "coilId" = pg_temp.coil('BC-26-100198');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-15 14:09:15.778') WHERE id = pg_temp.coil('BC-26-100198');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-15 14:09:15.787'), "qtyAvailable" = "qtyAvailable" + (-1293.25), "qtyOnHand" = "qtyOnHand" + (-1293.25), "lastMovement" = pg_temp.t('2026-10-15 14:09:15.786') WHERE "coilId" = pg_temp.coil('BC-26-100063');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-15 14:09:15.816') WHERE id = pg_temp.coil('BC-26-100063');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-16 14:33:49.732'), "qtyAvailable" = "qtyAvailable" + (-40.84), "qtyOnHand" = "qtyOnHand" + (-40.84), "lastMovement" = pg_temp.t('2026-10-16 14:33:49.732') WHERE "coilId" = pg_temp.coil('L2-26-100144');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-16 14:33:49.776') WHERE id = pg_temp.coil('L2-26-100144');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-16 14:33:49.790'), "qtyAvailable" = "qtyAvailable" + (-918.86), "qtyOnHand" = "qtyOnHand" + (-918.86), "lastMovement" = pg_temp.t('2026-10-16 14:33:49.789') WHERE "coilId" = pg_temp.coil('L2-26-100043');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-16 14:33:49.825') WHERE id = pg_temp.coil('L2-26-100043');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-19 18:33:12.758'), "qtyAvailable" = "qtyAvailable" + (-306.29), "qtyOnHand" = "qtyOnHand" + (-306.29), "lastMovement" = pg_temp.t('2026-10-19 18:33:12.757') WHERE "coilId" = pg_temp.coil('PV-26-100047');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-19 18:33:12.796') WHERE id = pg_temp.coil('PV-26-100047');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-20 16:11:16.071'), "qtyAvailable" = "qtyAvailable" + (-789.75), "qtyOnHand" = "qtyOnHand" + (-789.75), "lastMovement" = pg_temp.t('2026-10-20 16:11:16.070') WHERE "coilId" = pg_temp.coil('JX-26-100450');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-20 16:11:16.103') WHERE id = pg_temp.coil('JX-26-100450');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-21 16:48:05.868'), "qtyAvailable" = "qtyAvailable" + (-64.15), "qtyOnHand" = "qtyOnHand" + (-64.15), "lastMovement" = pg_temp.t('2026-10-21 16:48:05.868') WHERE "coilId" = pg_temp.coil('BC-26-100134');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-21 16:48:05.906') WHERE id = pg_temp.coil('BC-26-100134');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-21 16:37:59.780'), "qtyAvailable" = "qtyAvailable" + (-622.7), "qtyOnHand" = "qtyOnHand" + (-622.7), "lastMovement" = pg_temp.t('2026-10-21 16:37:59.779') WHERE "coilId" = pg_temp.coil('CT-26-100505');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-21 16:37:59.809') WHERE id = pg_temp.coil('CT-26-100505');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-21 16:08:19.092'), "lastMovement" = pg_temp.t('2026-10-21 16:08:19.091'), "locationId" = pg_temp.loc('JX') WHERE "coilId" = pg_temp.coil('CT-26-100012');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-21 16:08:19.136'), "lastMovement" = pg_temp.t('2026-10-21 16:08:19.135'), "locationId" = pg_temp.loc('JX') WHERE "coilId" = pg_temp.coil('CT-26-100032');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-21 16:08:19.095'), "locationId" = pg_temp.loc('JX') WHERE id = pg_temp.coil('CT-26-100012');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-21 16:08:19.138'), "locationId" = pg_temp.loc('JX') WHERE id = pg_temp.coil('CT-26-100032');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-28 12:30:06.502'), "qtyAvailable" = "qtyAvailable" + (-816.77), "qtyOnHand" = "qtyOnHand" + (-816.77), "lastMovement" = pg_temp.t('2026-10-28 12:30:06.501') WHERE "coilId" = pg_temp.coil('L2-26-100033');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-28 12:30:06.540') WHERE id = pg_temp.coil('L2-26-100033');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-28 12:30:06.548'), "qtyAvailable" = "qtyAvailable" + (-122.52), "qtyOnHand" = "qtyOnHand" + (-122.52), "lastMovement" = pg_temp.t('2026-10-28 12:30:06.547') WHERE "coilId" = pg_temp.coil('L2-26-100350');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-28 12:30:06.576') WHERE id = pg_temp.coil('L2-26-100350');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-28 12:30:06.586'), "qtyAvailable" = "qtyAvailable" + (-25.52), "qtyOnHand" = "qtyOnHand" + (-25.52), "lastMovement" = pg_temp.t('2026-10-28 12:30:06.585') WHERE "coilId" = pg_temp.coil('L2-26-100126');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-28 12:30:06.613') WHERE id = pg_temp.coil('L2-26-100126');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-10-30 14:06:45.530'), "qtyAvailable" = "qtyAvailable" + (-372.6), "qtyOnHand" = "qtyOnHand" + (-372.6), "lastMovement" = pg_temp.t('2026-10-30 14:06:45.529') WHERE "coilId" = pg_temp.coil('PV-26-100463');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-30 14:06:45.565') WHERE id = pg_temp.coil('PV-26-100463');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-05 15:19:51.692'), "qtyAvailable" = "qtyAvailable" + (-1436.46), "qtyOnHand" = "qtyOnHand" + (-1436.46), "lastMovement" = pg_temp.t('2026-11-05 15:19:51.691') WHERE "coilId" = pg_temp.coil('PV-26-100378');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-10-30 14:06:45.603') WHERE id = pg_temp.coil('PV-26-100378');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-19140), "updatedAt" = pg_temp.t('2026-10-28 14:28:53.278'), "lastMovement" = pg_temp.t('2026-10-28 14:28:53.277'), "qtyAvailable" = "qtyAvailable" + (-19140) WHERE "coilId" = pg_temp.coil('CT-26-100133');

UPDATE "Coil" SET "status" = 'CONSUMED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-10-28 14:28:53.390') WHERE id = pg_temp.coil('CT-26-100133');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-02 14:53:35.654'), "qtyAvailable" = "qtyAvailable" + (-40.84), "qtyOnHand" = "qtyOnHand" + (-40.84), "lastMovement" = pg_temp.t('2026-11-02 14:53:35.653') WHERE "coilId" = pg_temp.coil('JX-26-100151');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-02 14:53:35.698') WHERE id = pg_temp.coil('JX-26-100151');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-02 14:53:35.710'), "qtyAvailable" = "qtyAvailable" + (-129.54), "qtyOnHand" = "qtyOnHand" + (-129.54), "lastMovement" = pg_temp.t('2026-11-02 14:53:35.709') WHERE "coilId" = pg_temp.coil('JX-26-100293');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-02 14:53:35.740') WHERE id = pg_temp.coil('JX-26-100293');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-02 19:26:52.118'), "qtyAvailable" = "qtyAvailable" + (-142.5), "qtyOnHand" = "qtyOnHand" + (-142.5), "lastMovement" = pg_temp.t('2026-11-02 19:26:52.117') WHERE "coilId" = pg_temp.coil('BC-26-100163');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-02 19:26:52.161') WHERE id = pg_temp.coil('BC-26-100163');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-04 18:48:34.717'), "qtyAvailable" = "qtyAvailable" + (-504), "qtyOnHand" = "qtyOnHand" + (-504), "lastMovement" = pg_temp.t('2026-11-04 18:48:34.716') WHERE "coilId" = pg_temp.coil('L2-26-100278');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-04 18:48:34.749') WHERE id = pg_temp.coil('L2-26-100278');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-04 18:48:34.761'), "qtyAvailable" = "qtyAvailable" + (-148.74), "qtyOnHand" = "qtyOnHand" + (-148.74), "lastMovement" = pg_temp.t('2026-11-04 18:48:34.760') WHERE "coilId" = pg_temp.coil('L2-26-100342');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-04 18:48:34.800') WHERE id = pg_temp.coil('L2-26-100342');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-04 17:18:09.241'), "qtyAvailable" = "qtyAvailable" + (-3920.49), "qtyOnHand" = "qtyOnHand" + (-3920.49), "lastMovement" = pg_temp.t('2026-11-04 17:18:09.240') WHERE "coilId" = pg_temp.coil('CT-26-100066');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-04 17:18:09.272') WHERE id = pg_temp.coil('CT-26-100066');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-06 14:07:16.719'), "qtyAvailable" = "qtyAvailable" + (-2488.32), "qtyOnHand" = "qtyOnHand" + (-2488.32), "lastMovement" = pg_temp.t('2026-11-06 14:07:16.718') WHERE "coilId" = pg_temp.coil('PV-26-100502');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-06 14:07:16.755') WHERE id = pg_temp.coil('PV-26-100502');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-06 14:07:16.764'), "qtyAvailable" = "qtyAvailable" + (-669.43), "qtyOnHand" = "qtyOnHand" + (-669.43), "lastMovement" = pg_temp.t('2026-11-06 14:07:16.763') WHERE "coilId" = pg_temp.coil('PV-26-100360');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-06 14:07:16.796') WHERE id = pg_temp.coil('PV-26-100360');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-06 20:32:36.824'), "qtyAvailable" = "qtyAvailable" + (-62.13), "qtyOnHand" = "qtyOnHand" + (-62.13), "lastMovement" = pg_temp.t('2026-11-06 20:32:36.823') WHERE "coilId" = pg_temp.coil('JX-26-100276');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-06 20:32:36.852') WHERE id = pg_temp.coil('JX-26-100276');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-06 20:32:36.860'), "qtyAvailable" = "qtyAvailable" + (-189.54), "qtyOnHand" = "qtyOnHand" + (-189.54), "lastMovement" = pg_temp.t('2026-11-06 20:32:36.859') WHERE "coilId" = pg_temp.coil('JX-26-100515');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-06 20:32:36.891') WHERE id = pg_temp.coil('JX-26-100515');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-06 20:32:36.899'), "qtyAvailable" = "qtyAvailable" + (-2718.37), "qtyOnHand" = "qtyOnHand" + (-2718.37), "lastMovement" = pg_temp.t('2026-11-06 20:32:36.898') WHERE "coilId" = pg_temp.coil('JX-26-100127');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-06 20:32:36.925') WHERE id = pg_temp.coil('JX-26-100127');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-06 19:06:16.376'), "qtyAvailable" = "qtyAvailable" + (-69.59), "qtyOnHand" = "qtyOnHand" + (-69.59), "lastMovement" = pg_temp.t('2026-11-06 19:06:16.375') WHERE "coilId" = pg_temp.coil('BC-26-100224');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-06 19:06:16.404') WHERE id = pg_temp.coil('BC-26-100224');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-09 13:08:01.943'), "qtyAvailable" = "qtyAvailable" + (-459.43), "qtyOnHand" = "qtyOnHand" + (-459.43), "lastMovement" = pg_temp.t('2026-11-09 13:08:01.942') WHERE "coilId" = pg_temp.coil('CT-26-100098');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-09 13:08:01.977') WHERE id = pg_temp.coil('CT-26-100098');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-09 20:31:39.338'), "qtyAvailable" = "qtyAvailable" + (-302.8), "qtyOnHand" = "qtyOnHand" + (-302.8), "lastMovement" = pg_temp.t('2026-11-09 20:31:39.337') WHERE "coilId" = pg_temp.coil('PV-26-100493');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-09 20:31:39.381') WHERE id = pg_temp.coil('PV-26-100493');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-09 20:31:39.392'), "qtyAvailable" = "qtyAvailable" + (-368.55), "qtyOnHand" = "qtyOnHand" + (-368.55), "lastMovement" = pg_temp.t('2026-11-09 20:31:39.391') WHERE "coilId" = pg_temp.coil('PV-26-100389');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-09 20:31:39.424') WHERE id = pg_temp.coil('PV-26-100389');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-10 13:06:40.658'), "qtyAvailable" = "qtyAvailable" + (-66.15), "qtyOnHand" = "qtyOnHand" + (-66.15), "lastMovement" = pg_temp.t('2026-11-10 13:06:40.655') WHERE "coilId" = pg_temp.coil('L2-26-100401');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-10 13:06:40.685') WHERE id = pg_temp.coil('L2-26-100401');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-10210), "updatedAt" = pg_temp.t('2026-11-09 17:41:51.308'), "lastMovement" = pg_temp.t('2026-11-09 17:41:51.307'), "qtyAvailable" = "qtyAvailable" + (-10210) WHERE "coilId" = pg_temp.coil('L2-26-100473');

UPDATE "Coil" SET "status" = 'CONSUMED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-09 17:41:51.390') WHERE id = pg_temp.coil('L2-26-100473');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-12 18:42:02.494'), "qtyAvailable" = "qtyAvailable" + (-430.72), "qtyOnHand" = "qtyOnHand" + (-430.72), "lastMovement" = pg_temp.t('2026-11-12 18:42:02.493') WHERE "coilId" = pg_temp.coil('JX-26-100301');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-12 18:42:02.515') WHERE id = pg_temp.coil('JX-26-100301');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-12 18:42:02.523'), "qtyAvailable" = "qtyAvailable" + (-210.6), "qtyOnHand" = "qtyOnHand" + (-210.6), "lastMovement" = pg_temp.t('2026-11-12 18:42:02.522') WHERE "coilId" = pg_temp.coil('JX-26-100509');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-12 18:42:02.553') WHERE id = pg_temp.coil('JX-26-100509');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-12 11:47:24.028'), "qtyAvailable" = "qtyAvailable" + (-2460.76), "qtyOnHand" = "qtyOnHand" + (-2460.76), "lastMovement" = pg_temp.t('2026-11-12 11:47:24.027') WHERE "coilId" = pg_temp.coil('BC-26-100042');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-12 11:47:24.055') WHERE id = pg_temp.coil('BC-26-100042');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-8), "updatedAt" = pg_temp.t('2026-11-10 18:26:00.165'), "lastMovement" = pg_temp.t('2026-11-10 18:26:00.164'), "qtyAvailable" = "qtyAvailable" + (-8) WHERE "coilId" = pg_temp.coil('L2-26-100936');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-1), "updatedAt" = pg_temp.t('2026-11-10 15:41:00.088'), "lastMovement" = pg_temp.t('2026-11-10 15:41:00.087'), "qtyAvailable" = "qtyAvailable" + (-1) WHERE "coilId" = pg_temp.coil('L2-26-100965');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-3), "updatedAt" = pg_temp.t('2026-11-10 15:41:00.118'), "lastMovement" = pg_temp.t('2026-11-10 15:41:00.117'), "qtyAvailable" = "qtyAvailable" + (-3) WHERE "coilId" = pg_temp.coil('L2-26-100922');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-3), "updatedAt" = pg_temp.t('2026-11-10 15:41:00.148'), "lastMovement" = pg_temp.t('2026-11-10 15:41:00.147'), "qtyAvailable" = "qtyAvailable" + (-3) WHERE "coilId" = pg_temp.coil('L2-26-100932');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-5), "updatedAt" = pg_temp.t('2026-11-10 18:26:00.099'), "lastMovement" = pg_temp.t('2026-11-10 18:26:00.099'), "qtyAvailable" = "qtyAvailable" + (-5) WHERE "coilId" = pg_temp.coil('L2-26-100963');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-1), "updatedAt" = pg_temp.t('2026-11-10 18:26:00.134'), "lastMovement" = pg_temp.t('2026-11-10 18:26:00.133'), "qtyAvailable" = "qtyAvailable" + (-1) WHERE "coilId" = pg_temp.coil('L2-26-100962');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-2), "updatedAt" = pg_temp.t('2026-11-10 20:03:00.099'), "lastMovement" = pg_temp.t('2026-11-10 20:03:00.098'), "qtyAvailable" = "qtyAvailable" + (-2) WHERE "coilId" = pg_temp.coil('L2-26-100968');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-18 16:29:39.401'), "qtyAvailable" = "qtyAvailable" + (-142.5), "qtyOnHand" = "qtyOnHand" + (-142.5), "lastMovement" = pg_temp.t('2026-11-18 16:29:39.400') WHERE "coilId" = pg_temp.coil('CT-26-100263');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-18 16:29:39.433') WHERE id = pg_temp.coil('CT-26-100263');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-16 12:41:15.691'), "lastMovement" = pg_temp.t('2026-11-16 12:41:15.690'), "locationId" = pg_temp.loc('PV') WHERE "coilId" = pg_temp.coil('L2-26-100571');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-16 12:41:15.728'), "lastMovement" = pg_temp.t('2026-11-16 12:41:15.728'), "locationId" = pg_temp.loc('PV') WHERE "coilId" = pg_temp.coil('L2-26-100599');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-16 12:41:15.757'), "lastMovement" = pg_temp.t('2026-11-16 12:41:15.756'), "locationId" = pg_temp.loc('PV') WHERE "coilId" = pg_temp.coil('L2-26-100593');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-18 18:46:38.962'), "qtyAvailable" = "qtyAvailable" + (-122.52), "qtyOnHand" = "qtyOnHand" + (-122.52), "lastMovement" = pg_temp.t('2026-11-18 18:46:38.961') WHERE "coilId" = pg_temp.coil('L2-26-100003');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-18 18:46:38.998') WHERE id = pg_temp.coil('L2-26-100003');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-16 12:41:15.694'), "locationId" = pg_temp.loc('PV') WHERE id = pg_temp.coil('L2-26-100571');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-16 12:41:15.730'), "locationId" = pg_temp.loc('PV') WHERE id = pg_temp.coil('L2-26-100599');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-16 12:41:15.759'), "locationId" = pg_temp.loc('PV') WHERE id = pg_temp.coil('L2-26-100593');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-18 17:21:03.641'), "qtyAvailable" = "qtyAvailable" + (-1306.54), "qtyOnHand" = "qtyOnHand" + (-1306.54), "lastMovement" = pg_temp.t('2026-11-18 17:21:03.640') WHERE "coilId" = pg_temp.coil('JX-26-100093');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-18 17:21:03.674') WHERE id = pg_temp.coil('JX-26-100093');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-18 17:21:03.682'), "qtyAvailable" = "qtyAvailable" + (-183.78), "qtyOnHand" = "qtyOnHand" + (-183.78), "lastMovement" = pg_temp.t('2026-11-18 17:21:03.681') WHERE "coilId" = pg_temp.coil('JX-26-100530');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-18 17:21:03.711') WHERE id = pg_temp.coil('JX-26-100530');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-19 14:10:15.427'), "qtyAvailable" = "qtyAvailable" + (-1244.16), "qtyOnHand" = "qtyOnHand" + (-1244.16), "lastMovement" = pg_temp.t('2026-11-19 14:10:15.426') WHERE "coilId" = pg_temp.coil('PV-26-100490');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-19 14:10:15.456') WHERE id = pg_temp.coil('PV-26-100490');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-10420), "updatedAt" = pg_temp.t('2026-11-16 19:48:19.098'), "lastMovement" = pg_temp.t('2026-11-16 19:48:19.097'), "qtyAvailable" = "qtyAvailable" + (-10420) WHERE "coilId" = pg_temp.coil('JX-26-100126');

UPDATE "Coil" SET "status" = 'CONSUMED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-16 19:48:19.192') WHERE id = pg_temp.coil('JX-26-100126');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-20 13:07:38.547'), "qtyAvailable" = "qtyAvailable" + (-306.29), "qtyOnHand" = "qtyOnHand" + (-306.29), "lastMovement" = pg_temp.t('2026-11-20 13:07:38.547') WHERE "coilId" = pg_temp.coil('CT-26-100024');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-20 13:07:38.589') WHERE id = pg_temp.coil('CT-26-100024');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-20 13:07:38.634'), "qtyAvailable" = "qtyAvailable" + (-178.67), "qtyOnHand" = "qtyOnHand" + (-178.67), "lastMovement" = pg_temp.t('2026-11-20 13:07:38.633') WHERE "coilId" = pg_temp.coil('CT-26-100247');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-20 13:07:38.663') WHERE id = pg_temp.coil('CT-26-100247');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-20 13:50:14.693'), "qtyAvailable" = "qtyAvailable" + (-1158.59), "qtyOnHand" = "qtyOnHand" + (-1158.59), "lastMovement" = pg_temp.t('2026-11-20 13:50:14.692') WHERE "coilId" = pg_temp.coil('BC-26-100249');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-20 13:50:14.728') WHERE id = pg_temp.coil('BC-26-100249');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-20 13:50:14.739'), "qtyAvailable" = "qtyAvailable" + (-2450.3), "qtyOnHand" = "qtyOnHand" + (-2450.3), "lastMovement" = pg_temp.t('2026-11-20 13:50:14.738') WHERE "coilId" = pg_temp.coil('BC-26-100038');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-20 13:50:14.774') WHERE id = pg_temp.coil('BC-26-100038');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-23 16:58:58.191'), "qtyAvailable" = "qtyAvailable" + (-1758.34), "qtyOnHand" = "qtyOnHand" + (-1758.34), "lastMovement" = pg_temp.t('2026-11-23 16:58:58.190') WHERE "coilId" = pg_temp.coil('L2-26-100056');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-23 16:58:58.222') WHERE id = pg_temp.coil('L2-26-100056');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-20 19:20:43.247'), "qtyAvailable" = "qtyAvailable" + (-120.97), "qtyOnHand" = "qtyOnHand" + (-120.97), "lastMovement" = pg_temp.t('2026-11-20 19:20:43.246') WHERE "coilId" = pg_temp.coil('L2-26-100230');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-20 19:20:43.282') WHERE id = pg_temp.coil('L2-26-100230');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-5), "updatedAt" = pg_temp.t('2026-11-19 12:52:00.105'), "lastMovement" = pg_temp.t('2026-11-19 12:52:00.104'), "qtyAvailable" = "qtyAvailable" + (-5) WHERE "coilId" = pg_temp.coil('JX-26-100899');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-2), "updatedAt" = pg_temp.t('2026-11-19 12:52:00.152'), "lastMovement" = pg_temp.t('2026-11-19 12:52:00.151'), "qtyAvailable" = "qtyAvailable" + (-2) WHERE "coilId" = pg_temp.coil('JX-26-100890');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-5), "updatedAt" = pg_temp.t('2026-11-19 12:52:00.180'), "lastMovement" = pg_temp.t('2026-11-19 12:52:00.179'), "qtyAvailable" = "qtyAvailable" + (-5) WHERE "coilId" = pg_temp.coil('JX-26-100870');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-5), "updatedAt" = pg_temp.t('2026-11-19 19:44:00.149'), "lastMovement" = pg_temp.t('2026-11-19 19:44:00.148'), "qtyAvailable" = "qtyAvailable" + (-5) WHERE "coilId" = pg_temp.coil('JX-26-100859');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-5), "updatedAt" = pg_temp.t('2026-11-19 16:17:00.145'), "lastMovement" = pg_temp.t('2026-11-19 16:17:00.145'), "qtyAvailable" = "qtyAvailable" + (-5) WHERE "coilId" = pg_temp.coil('JX-26-100872');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-1), "updatedAt" = pg_temp.t('2026-11-19 16:17:00.181'), "lastMovement" = pg_temp.t('2026-11-19 16:17:00.180'), "qtyAvailable" = "qtyAvailable" + (-1) WHERE "coilId" = pg_temp.coil('JX-26-100880');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-5), "updatedAt" = pg_temp.t('2026-11-19 16:17:00.215'), "lastMovement" = pg_temp.t('2026-11-19 16:17:00.214'), "qtyAvailable" = "qtyAvailable" + (-5) WHERE "coilId" = pg_temp.coil('JX-26-100895');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-23 16:34:35.257'), "qtyAvailable" = "qtyAvailable" + (-234.09), "qtyOnHand" = "qtyOnHand" + (-234.09), "lastMovement" = pg_temp.t('2026-11-23 16:34:35.256') WHERE "coilId" = pg_temp.coil('PV-26-100258');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-23 16:34:35.289') WHERE id = pg_temp.coil('PV-26-100258');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-5), "updatedAt" = pg_temp.t('2026-11-19 19:44:00.089'), "lastMovement" = pg_temp.t('2026-11-19 19:44:00.089'), "qtyAvailable" = "qtyAvailable" + (-5) WHERE "coilId" = pg_temp.coil('JX-26-100887');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-1), "updatedAt" = pg_temp.t('2026-11-19 19:44:00.119'), "lastMovement" = pg_temp.t('2026-11-19 19:44:00.118'), "qtyAvailable" = "qtyAvailable" + (-1) WHERE "coilId" = pg_temp.coil('JX-26-100878');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-24 15:23:07.785'), "qtyAvailable" = "qtyAvailable" + (-1042.41), "qtyOnHand" = "qtyOnHand" + (-1042.41), "lastMovement" = pg_temp.t('2026-11-24 15:23:07.785') WHERE "coilId" = pg_temp.coil('JX-26-100102');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-24 15:23:07.818') WHERE id = pg_temp.coil('JX-26-100102');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-24 15:23:07.829'), "qtyAvailable" = "qtyAvailable" + (-126.82), "qtyOnHand" = "qtyOnHand" + (-126.82), "lastMovement" = pg_temp.t('2026-11-24 15:23:07.828') WHERE "coilId" = pg_temp.coil('JX-26-100294');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-24 15:23:07.859') WHERE id = pg_temp.coil('JX-26-100294');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-28460), "updatedAt" = pg_temp.t('2026-11-23 17:12:11.526'), "lastMovement" = pg_temp.t('2026-11-23 17:12:11.525'), "qtyAvailable" = "qtyAvailable" + (-28460) WHERE "coilId" = pg_temp.coil('PV-26-100062');

UPDATE "Coil" SET "status" = 'CONSUMED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-23 17:12:11.599') WHERE id = pg_temp.coil('PV-26-100062');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 20:19:30.300'), "qtyAvailable" = "qtyAvailable" + (-1040.4), "qtyOnHand" = "qtyOnHand" + (-1040.4), "lastMovement" = pg_temp.t('2026-11-30 20:19:30.299') WHERE "coilId" = pg_temp.coil('PV-26-100265');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-30 20:19:30.336') WHERE id = pg_temp.coil('PV-26-100265');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-2), "updatedAt" = pg_temp.t('2026-11-26 14:05:00.083'), "lastMovement" = pg_temp.t('2026-11-26 14:05:00.082'), "qtyAvailable" = "qtyAvailable" + (-2) WHERE "coilId" = pg_temp.coil('CT-26-100918');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-1), "updatedAt" = pg_temp.t('2026-11-26 14:05:00.130'), "lastMovement" = pg_temp.t('2026-11-26 14:05:00.129'), "qtyAvailable" = "qtyAvailable" + (-1) WHERE "coilId" = pg_temp.coil('CT-26-100914');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-1), "updatedAt" = pg_temp.t('2026-11-26 14:05:00.156'), "lastMovement" = pg_temp.t('2026-11-26 14:05:00.155'), "qtyAvailable" = "qtyAvailable" + (-1) WHERE "coilId" = pg_temp.coil('CT-26-100899');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-26 14:54:27.043'), "qtyAllocated" = "qtyAllocated" + (408.38), "qtyAvailable" = "qtyAvailable" + (-408.38) WHERE "coilId" = pg_temp.coil('CT-26-100104');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-26 14:54:27.045') WHERE id = pg_temp.coil('CT-26-100104');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-26 15:25:59.707'), "qtyAllocated" = "qtyAllocated" + (985.61), "qtyAvailable" = "qtyAvailable" + (-985.61) WHERE "coilId" = pg_temp.coil('PV-26-100369');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-26 15:25:59.709') WHERE id = pg_temp.coil('PV-26-100369');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 21:16:19.889'), "qtyAvailable" = "qtyAvailable" + (-120.28), "qtyOnHand" = "qtyOnHand" + (-120.28), "lastMovement" = pg_temp.t('2026-11-30 21:16:19.888') WHERE "coilId" = pg_temp.coil('BC-26-100124');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-30 21:16:19.920') WHERE id = pg_temp.coil('BC-26-100124');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-26 16:05:56.988'), "qtyAllocated" = "qtyAllocated" + (299.48), "qtyAvailable" = "qtyAvailable" + (-299.48) WHERE "coilId" = pg_temp.coil('JX-26-100287');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-26 16:05:56.990') WHERE id = pg_temp.coil('JX-26-100287');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-26 16:12:56.671'), "qtyAllocated" = "qtyAllocated" + (49), "qtyAvailable" = "qtyAvailable" + (-49) WHERE "coilId" = pg_temp.coil('L2-26-100246');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-26 16:12:56.673') WHERE id = pg_temp.coil('L2-26-100246');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-1), "updatedAt" = pg_temp.t('2026-11-26 17:31:00.096'), "lastMovement" = pg_temp.t('2026-11-26 17:31:00.095'), "qtyAvailable" = "qtyAvailable" + (-1) WHERE "coilId" = pg_temp.coil('CT-26-100895');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-3), "updatedAt" = pg_temp.t('2026-11-26 17:31:00.128'), "lastMovement" = pg_temp.t('2026-11-26 17:31:00.127'), "qtyAvailable" = "qtyAvailable" + (-3) WHERE "coilId" = pg_temp.coil('CT-26-100935');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-2), "updatedAt" = pg_temp.t('2026-11-26 17:31:00.158'), "lastMovement" = pg_temp.t('2026-11-26 17:31:00.157'), "qtyAvailable" = "qtyAvailable" + (-2) WHERE "coilId" = pg_temp.coil('CT-26-100933');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-26 18:17:34.497'), "qtyAllocated" = "qtyAllocated" + (2450.3), "qtyAvailable" = "qtyAvailable" + (-2450.3) WHERE "coilId" = pg_temp.coil('CT-26-100055');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-26 18:17:34.499') WHERE id = pg_temp.coil('CT-26-100055');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 18:37:18.905'), "qtyAvailable" = "qtyAvailable" + (-2322.3), "qtyOnHand" = "qtyOnHand" + (-2322.3), "lastMovement" = pg_temp.t('2026-11-30 18:37:18.904') WHERE "coilId" = pg_temp.coil('JX-26-100110');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-30 18:37:18.945') WHERE id = pg_temp.coil('JX-26-100110');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-26 18:47:42.295'), "qtyAllocated" = "qtyAllocated" + (2306.28), "qtyAvailable" = "qtyAvailable" + (-2306.28) WHERE "coilId" = pg_temp.coil('BC-26-100059');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-26 18:47:42.297') WHERE id = pg_temp.coil('BC-26-100059');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-1), "updatedAt" = pg_temp.t('2026-11-26 20:48:00.134'), "lastMovement" = pg_temp.t('2026-11-26 20:48:00.133'), "qtyAvailable" = "qtyAvailable" + (-1) WHERE "coilId" = pg_temp.coil('CT-26-100944');

UPDATE "Inventory" SET "qtyOnHand" = "qtyOnHand" + (-2), "updatedAt" = pg_temp.t('2026-11-26 20:48:00.174'), "lastMovement" = pg_temp.t('2026-11-26 20:48:00.173'), "qtyAvailable" = "qtyAvailable" + (-2) WHERE "coilId" = pg_temp.coil('CT-26-100931');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 18:37:27.495'), "qtyAvailable" = "qtyAvailable" + (-188.88), "qtyOnHand" = "qtyOnHand" + (-188.88), "lastMovement" = pg_temp.t('2026-11-30 18:37:27.495') WHERE "coilId" = pg_temp.coil('L2-26-100341');

UPDATE "Coil" SET "updatedAt" = pg_temp.t('2026-11-30 18:37:27.524') WHERE id = pg_temp.coil('L2-26-100341');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-26 22:18:11.476'), "qtyAllocated" = "qtyAllocated" + (172.83), "qtyAvailable" = "qtyAvailable" + (-172.83) WHERE "coilId" = pg_temp.coil('L2-26-100419');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-26 22:18:11.478') WHERE id = pg_temp.coil('L2-26-100419');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-27 11:43:07.224'), "qtyAllocated" = "qtyAllocated" + (81.76), "qtyAvailable" = "qtyAvailable" + (-81.76) WHERE "coilId" = pg_temp.coil('PV-26-100164');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-27 11:43:07.226') WHERE id = pg_temp.coil('PV-26-100164');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-27 13:22:48.063'), "qtyAllocated" = "qtyAllocated" + (30.63), "qtyAvailable" = "qtyAvailable" + (-30.63) WHERE "coilId" = pg_temp.coil('JX-26-100153');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-27 13:22:48.065') WHERE id = pg_temp.coil('JX-26-100153');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-27 14:47:35.170'), "qtyAllocated" = "qtyAllocated" + (970.32), "qtyAvailable" = "qtyAvailable" + (-970.32) WHERE "coilId" = pg_temp.coil('CT-26-100167');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-27 14:47:35.172') WHERE id = pg_temp.coil('CT-26-100167');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-27 15:11:06.324'), "qtyAllocated" = "qtyAllocated" + (147.78), "qtyAvailable" = "qtyAvailable" + (-147.78) WHERE "coilId" = pg_temp.coil('BC-26-100195');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-27 15:11:06.326') WHERE id = pg_temp.coil('BC-26-100195');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-27 15:11:55.843'), "qtyAllocated" = "qtyAllocated" + (444.26), "qtyAvailable" = "qtyAvailable" + (-444.26) WHERE "coilId" = pg_temp.coil('BC-26-100058');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-27 15:11:55.845') WHERE id = pg_temp.coil('BC-26-100058');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-27 20:41:01.088'), "qtyAllocated" = "qtyAllocated" + (229.72), "qtyAvailable" = "qtyAvailable" + (-229.72) WHERE "coilId" = pg_temp.coil('BC-26-100009');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-27 20:41:01.090') WHERE id = pg_temp.coil('BC-26-100009');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-27 21:24:41.124'), "qtyAllocated" = "qtyAllocated" + (1182.73), "qtyAvailable" = "qtyAvailable" + (-1182.73) WHERE "coilId" = pg_temp.coil('PV-26-100381');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-27 21:24:41.126') WHERE id = pg_temp.coil('PV-26-100381');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-27 21:24:41.150'), "qtyAllocated" = "qtyAllocated" + (124.85), "qtyAvailable" = "qtyAvailable" + (-124.85) WHERE "coilId" = pg_temp.coil('PV-26-100259');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-27 21:24:41.151') WHERE id = pg_temp.coil('PV-26-100259');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-27 21:56:38.903'), "qtyAllocated" = "qtyAllocated" + (2736.67), "qtyAvailable" = "qtyAvailable" + (-2736.67) WHERE "coilId" = pg_temp.coil('CT-26-100365');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-27 21:56:38.905') WHERE id = pg_temp.coil('CT-26-100365');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-27 22:05:55.482'), "qtyAllocated" = "qtyAllocated" + (816.77), "qtyAvailable" = "qtyAvailable" + (-816.77) WHERE "coilId" = pg_temp.coil('L2-26-100044');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-27 22:05:55.484') WHERE id = pg_temp.coil('L2-26-100044');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 12:14:37.905'), "qtyAllocated" = "qtyAllocated" + (273.98), "qtyAvailable" = "qtyAvailable" + (-273.98) WHERE "coilId" = pg_temp.coil('JX-25-100825');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-30 12:14:37.907') WHERE id = pg_temp.coil('JX-25-100825');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 13:35:56.242'), "qtyAllocated" = "qtyAllocated" + (78.05), "qtyAvailable" = "qtyAvailable" + (-78.05) WHERE "coilId" = pg_temp.coil('L2-26-100360');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-30 13:35:56.244') WHERE id = pg_temp.coil('L2-26-100360');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 13:35:56.281'), "qtyAllocated" = "qtyAllocated" + (826.98), "qtyAvailable" = "qtyAvailable" + (-826.98) WHERE "coilId" = pg_temp.coil('L2-26-100047');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-30 13:35:56.283') WHERE id = pg_temp.coil('L2-26-100047');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 14:21:39.650'), "qtyAllocated" = "qtyAllocated" + (379.08), "qtyAvailable" = "qtyAvailable" + (-379.08) WHERE "coilId" = pg_temp.coil('PV-26-100401');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-30 14:21:39.652') WHERE id = pg_temp.coil('PV-26-100401');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 15:08:35.456'), "qtyAllocated" = "qtyAllocated" + (631.8), "qtyAvailable" = "qtyAvailable" + (-631.8) WHERE "coilId" = pg_temp.coil('JX-26-100505');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-30 15:08:35.458') WHERE id = pg_temp.coil('JX-26-100505');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 16:29:06.668'), "qtyAllocated" = "qtyAllocated" + (3223.62), "qtyAvailable" = "qtyAvailable" + (-3223.62) WHERE "coilId" = pg_temp.coil('BC-26-100043');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-30 16:29:06.669') WHERE id = pg_temp.coil('BC-26-100043');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 16:33:38.078'), "qtyAllocated" = "qtyAllocated" + (2450.3), "qtyAvailable" = "qtyAvailable" + (-2450.3) WHERE "coilId" = pg_temp.coil('L2-26-100041');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-30 16:33:38.080') WHERE id = pg_temp.coil('L2-26-100041');

UPDATE "Inventory" SET "status" = 'IN_TRANSIT', "updatedAt" = pg_temp.t('2026-11-30 17:20:00.017'), "lastMovement" = pg_temp.t('2026-11-30 17:20:00.016'), "qtyAvailable" = "qtyAvailable" + (-224.61), "qtyInTransit" = "qtyInTransit" + (224.61) WHERE "coilId" = pg_temp.coil('BC-26-100199');

UPDATE "Inventory" SET "status" = 'IN_TRANSIT', "updatedAt" = pg_temp.t('2026-11-30 17:20:00.021'), "lastMovement" = pg_temp.t('2026-11-30 17:20:00.020'), "qtyAvailable" = "qtyAvailable" + (-689.15), "qtyInTransit" = "qtyInTransit" + (689.15) WHERE "coilId" = pg_temp.coil('BC-26-100205');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 18:59:27.126'), "qtyAllocated" = "qtyAllocated" + (1297.5), "qtyAvailable" = "qtyAvailable" + (-1297.5) WHERE "coilId" = pg_temp.coil('CT-26-100153');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-30 18:59:27.129') WHERE id = pg_temp.coil('CT-26-100153');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 19:14:32.052'), "qtyAllocated" = "qtyAllocated" + (40), "qtyAvailable" = "qtyAvailable" + (-40) WHERE "coilId" = pg_temp.coil('CT-26-100253');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-30 19:14:32.054') WHERE id = pg_temp.coil('CT-26-100253');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 19:27:05.621'), "qtyAllocated" = "qtyAllocated" + (43.89), "qtyAvailable" = "qtyAvailable" + (-43.89) WHERE "coilId" = pg_temp.coil('JX-26-100426');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-30 19:27:05.623') WHERE id = pg_temp.coil('JX-26-100426');

UPDATE "Inventory" SET "updatedAt" = pg_temp.t('2026-11-30 20:03:49.016'), "qtyAllocated" = "qtyAllocated" + (313.09), "qtyAvailable" = "qtyAvailable" + (-313.09) WHERE "coilId" = pg_temp.coil('PV-26-100214');

UPDATE "Coil" SET "status" = 'ALLOCATED'::"CoilStatus", "updatedAt" = pg_temp.t('2026-11-30 20:03:49.019') WHERE id = pg_temp.coil('PV-26-100214');

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('CM', 144, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('DT', 21414, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('DTL', 960, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('INV', 5276, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('PKG', 18517, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('SEQ:INS-', 3467, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('SEQ:JS-', 229, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('SEQ:OP-', 173, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('SEQ:PO-', 1252, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('SEQ:QT-', 2795, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('SEQ:RFQ-', 2364, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('SEQ:RMA-', 184, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('SEQ:SHP-', 3989, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('SEQ:SO-', 4293, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('SEQ:TRF-', 413, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('SEQ:WEB-2026-', 347, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();

INSERT INTO "DocumentCounter" (series, "lastNumber", "updatedAt") VALUES ('SEQ:WO-', 1639, now()) ON CONFLICT (series) DO UPDATE SET "lastNumber" = GREATEST("DocumentCounter"."lastNumber", EXCLUDED."lastNumber"), "updatedAt" = now();
$cb_body$;
  
  INSERT INTO "AppSetting" (key, value, "updatedAt") VALUES ('datapack.core-business.part-43', jsonb_build_object('loadedAt', now(), 'shiftDays', (SELECT n FROM cb_cfg), 'ledger', pg_temp.ledger_on(), 'generatedFor', '2026-11-30', 'rows', 7283), now());
END $cb_pack$;

COMMIT;
