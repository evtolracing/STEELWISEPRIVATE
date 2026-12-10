#!/usr/bin/env bash
# Builds a local QA database set up like the live site as of 2026-12-01: the base made by qa/sim/db-core-data-base.sh
# (tables, seed and demonstration seed, the five real branches, the working inventory), then the demo-ready files in the order the owner
# pasted them on the live site (qa/tools/build-demo-ready.sh): starter records renamed, the core business records and
# the module records. The daily diagnostics run against this copy, so nothing they click or create reaches the live site.
#   PGPASSWORD=password qa/tools/build-live-copy.sh [database]      (default: steelwise_qa_daily)
set -euo pipefail
DB=${1:-steelwise_qa_daily}
case "$DB" in *qa*) ;; *) echo "Refusing: not a QA database"; exit 2 ;; esac
HOST=${PGHOST:-localhost}; USER_=${PGUSER:-postgres}; export PGPASSWORD=${PGPASSWORD:-password}
case "$HOST" in localhost|127.0.0.1) ;; *) echo "Refusing: not a local database"; exit 2 ;; esac
root="$(cd "$(dirname "$0")/../.." && pwd)"
PACK="$root/src/backend/prisma/data-pack"
# With the demonstration seed, as the live site has it: without it the copy missed the 51 seed orders shipped with no
# invoice that the live site's own check raised on 2026-12-07 (D-023).
"$root/qa/sim/db-core-data-base.sh" "$DB" >/dev/null
P="psql -h $HOST -U $USER_ -v ON_ERROR_STOP=1 -q -At -d $DB"
for f in rename-seed-names cleanup machines-cnc core-business safety people-assets exec-cq supplier-quality production-quality freight-sim ledger-credit-memos; do
  $P -f "$PACK/$f.sql" >/dev/null 2>&1 || { echo "FAILED loading $f.sql"; $P -f "$PACK/$f.sql" 2>&1 | grep -m3 ERROR; exit 1; }
done
# Steps done on the live site through its screens since (qa/tools/live-site-steps.mjs).
(export DATABASE_URL="postgresql://$USER_:$PGPASSWORD@$HOST:5432/$DB" DIRECT_URL="postgresql://$USER_:$PGPASSWORD@$HOST:5432/$DB"; cd "$root/src/backend" && node "$root/qa/tools/live-site-steps.mjs") || { echo "FAILED: live-site steps"; exit 1; }
bad=$($P -f "$PACK/check-core-business.sql" 2>&1 | grep -vc '|yes$' || true)
echo "live copy $DB built; check lines not saying yes: $bad"
$P -c "SELECT 'orders: ' || count(*) FROM \"Order\"" -c "SELECT 'jobs: ' || count(*) FROM \"Job\"" -c "SELECT 'online orders: ' || count(*) FROM \"OnlineOrder\""
