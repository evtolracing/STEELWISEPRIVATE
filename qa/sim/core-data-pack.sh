#!/usr/bin/env bash
# Core business data pack: loads src/backend/prisma/data-pack/core-business.sql on fresh copies of a QA base and
# proves what the owner relies on when he pastes it into the SQL Editor:
#   1. it loads; a second run changes nothing; the check file says yes on every line;
#   2. the same from the parts, run in order, and each part run twice;
#   3. the remove file takes every row out again and puts the stock balances back;
#   4. the move to "today" keeps working days: a Friday never lands on a weekend.
# Needs a base made by qa/sim/db-core-data-base.sh (default: steelwise_qa_core_data_base).
#   PGPASSWORD=password qa/sim/core-data-pack.sh [base database]
set -uo pipefail
BASE=${1:-steelwise_qa_core_data_base}
case "$BASE" in *qa*) ;; *) echo "Refusing: not a QA database"; exit 2 ;; esac
HOST=${PGHOST:-localhost}; USER_=${PGUSER:-postgres}; export PGPASSWORD=${PGPASSWORD:-password}
root="$(cd "$(dirname "$0")/../.." && pwd)"
PACK="$root/src/backend/prisma/data-pack"
DB="${BASE}_packsim"
fail=0; pass=0
ok() { if [ "$2" = "$3" ]; then pass=$((pass + 1)); echo "✓ $1"; else fail=$((fail + 1)); echo "✗ $1  (expected: $3, found: $2)"; fi; }
fresh() { psql -h "$HOST" -U "$USER_" -d postgres -q -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\" TEMPLATE \"$BASE\"" 2>/dev/null; }
P() { psql -h "$HOST" -U "$USER_" -v ON_ERROR_STOP=1 -q -At -d "$DB" "$@"; }
# Everything a load may touch, as one figure: the number of rows of every table and the stock and counter totals.
state() {
  P -c "SELECT md5(string_agg(t || '=' || n, ',' ORDER BY t)) FROM (SELECT c.relname AS t, (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I', c.relname), false, true, '')))[1]::text AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = 'public' AND c.relkind = 'r') x" \
    -c "SELECT COALESCE(sum(\"qtyOnHand\"), 0)::numeric(16,2) || '/' || COALESCE(sum(\"qtyAvailable\"), 0)::numeric(16,2) || '/' || COALESCE(sum(\"qtyAllocated\"), 0)::numeric(16,2) FROM \"Inventory\"" \
    -c "SELECT COALESCE(md5(string_agg(series || \"lastNumber\", ',' ORDER BY series)), '-') FROM \"DocumentCounter\"" | tr '\n' ' '
}
stock() { P -c "SELECT md5(string_agg(c.\"coilNumber\" || ':' || c.status || ':' || i.\"qtyOnHand\"::numeric(16,4) || ':' || i.\"qtyAvailable\"::numeric(16,4) || ':' || i.\"qtyAllocated\"::numeric(16,4) || ':' || i.\"locationId\", ',' ORDER BY c.\"coilNumber\")) FROM \"Coil\" c JOIN \"Inventory\" i ON i.\"coilId\" = c.id WHERE c.\"coilNumber\" ~ '^(JX|BC|CT|L2|PV)-2[56]-1'"; }
checks() { P -f "$PACK/check-core-business.sql" 2>&1; }

echo "== 1. the whole file, on a fresh copy of $BASE"
fresh
books=$(P -c "SELECT EXISTS (SELECT 1 FROM \"AppSetting\" WHERE key = 'ledger.activation' AND value->>'active' = 'true')")
if [ "$books" = t ]; then echo "   the books are running: the journal entries of the pack are loaded too"; else echo "   the books are not started: no journal entries are loaded"; fi
before=$(state); stock_before=$(stock)
out=$(P -f "$PACK/core-business.sql" 2>&1); ok "the file loads with no error" "$(echo "$out" | grep -c ERROR)" 0
[ -n "$(echo "$out" | grep ERROR)" ] && echo "$out" | grep -A2 ERROR | cut -c1-600
once=$(state)
ok "it added something" "$([ "$before" != "$once" ] && echo yes || echo no)" yes
out=$(P -f "$PACK/core-business.sql" 2>&1); ok "the second run says it is already loaded" "$(echo "$out" | grep -c 'already loaded')" 1
ok "the second run changes nothing" "$(state)" "$once"
lines=$(checks); ok "the check file has lines" "$([ "$(echo "$lines" | wc -l)" -gt 40 ] && echo yes || echo no)" yes
ok "every check line says yes" "$(echo "$lines" | grep -vc '|yes$')" 0
echo "$lines" | grep -v '|yes$' | head -10
ok "no order of the pack is dated in the future" "$(P -c "SELECT count(*) FROM \"Order\" WHERE \"orderNumber\" ~ '^SO-04' AND \"createdAt\" > now()")" 0
ok "no order of the pack was taken on a weekend" "$(P -c "SELECT count(*) FROM \"Order\" WHERE \"orderNumber\" ~ '^SO-04' AND extract(isodow FROM \"createdAt\" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Detroit') > 5")" 0
ok "the pack's staff cannot sign in until the owner sets a password" "$(P -c "SELECT count(*) FROM \"User\" WHERE email LIKE '%@steelwise-staff.com' AND \"passwordHash\" NOT LIKE '!locked-%'")" 0
ok "only the five real branches are used" "$(P -c "SELECT count(*) FROM \"Order\" o JOIN \"Location\" l ON l.id = o.\"locationId\" WHERE o.\"orderNumber\" ~ '^(SO-04|PO-012)' AND l.code NOT IN ('JX','BC','CT','L2','PV')")" 0

echo "== 2. the remove file"
out=$(P -f "$PACK/remove-core-business.sql" 2>&1); ok "the remove file runs with no error" "$(echo "$out" | grep -c ERROR)" 0
[ -n "$(echo "$out" | grep ERROR)" ] && echo "$out" | grep -A2 ERROR | cut -c1-600
ok "no order, invoice, shipment, job or customer of the pack is left" "$(P -c "SELECT (SELECT count(*) FROM \"Order\" WHERE \"orderNumber\" ~ '^(SO-04|PO-012|RMA-0001[89])') + (SELECT count(*) FROM \"Invoice\" WHERE \"invoiceNumber\" ~ '^INV-0052') + (SELECT count(*) FROM \"Shipment\" WHERE \"shipmentNumber\" ~ '^SHP-039[2-9]') + (SELECT count(*) FROM \"Job\" WHERE \"jobNumber\" ~ '^JOB-04') + (SELECT count(*) FROM \"User\" WHERE email LIKE '%@steelwise-staff.com')")" 0
ok "the working inventory is as it was: every item, balance and place" "$(stock)" "$stock_before"
[ "$books" = t ] && ok "every journal entry of the pack is reversed: receivables in the books equal the open invoices again" "$(P -c "SELECT COALESCE(sum(l.debit) - sum(l.credit), 0)::numeric(18,2) FROM \"JournalLine\" l JOIN \"JournalEntry\" j ON j.id = l.\"entryId\" JOIN \"LedgerAccount\" a ON a.id = l.\"accountId\" JOIN \"LedgerMapping\" m ON m.\"accountCode\" = a.code WHERE j.status = 'POSTED' AND m.key = 'RECEIVABLES'")" "$(P -c "SELECT COALESCE(sum(\"totalAmount\" - \"paidAmount\"), 0)::numeric(18,2) FROM \"Invoice\" WHERE status NOT IN ('CANCELLED', 'DRAFT')")"
ok "debits still equal credits" "$(P -c "SELECT COALESCE(sum(l.debit) - sum(l.credit), 0)::numeric(18,2) FROM \"JournalLine\" l JOIN \"JournalEntry\" j ON j.id = l.\"entryId\" WHERE j.status = 'POSTED'")" 0.00
removed=$(state)
out=$(P -f "$PACK/remove-core-business.sql" 2>&1); ok "removing twice says it is not loaded" "$(echo "$out" | grep -c 'not loaded')" 1
out=$(P -f "$PACK/core-business.sql" 2>&1)
if [ "$books" = t ]; then
  # A journal is never deleted from: the pack's entries stay, reversed, so a second load on the same site is refused.
  ok "with the books running, a second load after a removal is refused, with the reason" "$(echo "$out" | grep -c 'ERROR:.*cannot be loaded a second time')" 1
  ok "and the refusal changed nothing" "$(state)" "$removed"
else
  ok "it loads again after being removed" "$(echo "$out" | grep -c ERROR)" 0
  ok "and every check line says yes again" "$(checks | grep -vc '|yes$')" 0
fi

echo "== 3. the parts, in order"
fresh
n=0; bad=0
for f in "$PACK"/core-business-parts/core-business-part-*.sql; do
  n=$((n + 1))
  out=$(P -f "$f" 2>&1); [ "$(echo "$out" | grep -c ERROR)" = 0 ] || { bad=$((bad + 1)); echo "$out" | grep -A1 ERROR | head -3 | cut -c1-400; }
  if [ $n = 3 ]; then mid=$(state); out=$(P -f "$f" 2>&1); ok "a part run twice changes nothing" "$(state)" "$mid"; fi
done
ok "all $n parts load with no error" "$bad" 0
ok "every part is small enough to paste (under 100 KB)" "$(find "$PACK/core-business-parts" -name '*.sql' -size +100k | wc -l)" 0
ok "the parts leave the same rows as the whole file" "$(state | cut -d' ' -f1)" "$(echo "$once" | cut -d' ' -f1)"
ok "every check line says yes" "$(checks | grep -vc '|yes$')" 0
out=$(P -f "$PACK/core-business-parts/$(ls "$PACK/core-business-parts" | sed -n 2p)" 2>&1); ok "a part run after the pack is complete says it is already loaded" "$(echo "$out" | grep -c 'already loaded')" 1
fresh
out=$(P -f "$PACK/core-business-parts/$(ls "$PACK/core-business-parts" | sed -n 2p)" 2>&1); ok "part 2 before part 1 is refused" "$(echo "$out" | grep -c 'Run the parts in order')" 1

echo "== 4. working days"
# The helper functions of the file, taken as they are.
PRE=$(sed -n '/^CREATE TEMP TABLE IF NOT EXISTS cb_cfg/,/^SELECT pg_temp.cb_begin();/p' "$PACK/core-business.sql" | sed '$d')
bd() { psql -h "$HOST" -U "$USER_" -q -At -d "$DB" -c "$PRE" -c "SELECT pg_temp.bd(date '$1', $2)::text" 2>&1 | tail -1; }
ok "a Monday moved 0 days stays" "$(bd 2026-11-30 0)" 2026-11-30
ok "a Monday moved 1 working day is Tuesday" "$(bd 2026-11-30 1)" 2026-12-01
ok "a Friday moved 1 working day is Monday" "$(bd 2026-11-27 1)" 2026-11-30
ok "a Wednesday moved 5 working days is the next Wednesday" "$(bd 2026-11-25 5)" 2026-12-02
ok "a Thursday moved 7 working days is the Monday after next" "$(bd 2026-11-26 7)" 2026-12-07
ok "a Saturday goes with its Friday" "$(bd 2026-11-28 1)" 2026-12-01
ok "across a year end" "$(bd 2026-12-31 2)" 2027-01-04
ok "no date in a year of moves lands a weekday on a weekend" "$(psql -h "$HOST" -U "$USER_" -q -At -d "$DB" -c "$PRE" -c "SELECT count(*) FROM generate_series(date '2026-09-01', date '2026-11-30', interval '1 day') d, generate_series(0, 260) n WHERE extract(isodow FROM d)::int <= 5 AND extract(isodow FROM pg_temp.bd(d::date, n))::int > 5" | tail -1)" 0
ok "moving by n working days is n weekdays later" "$(psql -h "$HOST" -U "$USER_" -q -At -d "$DB" -c "$PRE" -c "SELECT count(*) FROM generate_series(date '2026-09-01', date '2026-11-30', interval '1 day') d, generate_series(0, 60) n WHERE extract(isodow FROM d)::int <= 5 AND (SELECT count(*) FROM generate_series(d::date + 1, pg_temp.bd(d::date, n), interval '1 day') g WHERE extract(isodow FROM g)::int <= 5) <> n" | tail -1)" 0

psql -h "$HOST" -U "$USER_" -d postgres -q -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" 2>/dev/null
echo
echo "core-data-pack: $pass passed, $fail failed"
[ "$fail" = 0 ]
