#!/usr/bin/env bash
# Builds a local QA database set up like the live site, for the core business data pack:
# tables, the base and demonstration seed, the five real branches switched on, the placeholder locations switched
# off, old stock and machines moved, and the working inventory loaded (as qa/sim/db-working-inventory.sh does).
# No QA fixtures: the live site has none, and the pack must not lean on them.
#   PGPASSWORD=password qa/sim/db-core-data-base.sh steelwise_qa_core_data
# With "plain" as the second word the demonstration seed is left out: a site that never had the Acme customers and
# their orders. The browser check of the pack runs on that, so every made-up-looking word it finds is the pack's own.
#   PGPASSWORD=password qa/sim/db-core-data-base.sh steelwise_qa_core_data_plain plain
set -euo pipefail
DB=${1:-steelwise_qa_core_data}
KIND=${2:-live}
case "$DB" in *qa*) ;; *) echo "Refusing: not a QA database"; exit 2 ;; esac
HOST=${PGHOST:-localhost}; USER_=${PGUSER:-postgres}; export PGPASSWORD=${PGPASSWORD:-password}
root="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="$root/src/backend/prisma/upgrades/sql-editor"
export DATABASE_URL="postgresql://$USER_:$PGPASSWORD@$HOST:5432/$DB" DIRECT_URL="postgresql://$USER_:$PGPASSWORD@$HOST:5432/$DB"
psql -h "$HOST" -U "$USER_" -d postgres -q -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\""
(cd "$root/src/backend" && npx prisma migrate deploy >/dev/null && node prisma/seed.js >/dev/null)
if [ "$KIND" != plain ]; then (cd "$root/src/backend" && npm run -s db:seed:demo >/dev/null); fi
P="psql -h $HOST -U $USER_ -v ON_ERROR_STOP=1 -q -At -d $DB"
PARTS=$(ls "$DIR" | grep working_inventory | sort)
NAMES=$(for f in $PARTS; do printf "'%s'," "${f%.sql}"; done)
$P -c "DELETE FROM _prisma_migrations WHERE migration_name IN (${NAMES}'20261122100000_first_five_locations','20261124070000_move_old_stock_to_real_branches','20261126053000_move_old_machines_to_real_branches','20261126080000_product_weight_per_foot')" >/dev/null
$P -f "$DIR/20261122100000_first_five_locations.sql" >/dev/null 2>&1
OLD="'DEMO-JAX','JAX-WH','DET-A','DEMO-DET','DEMO-KZO','DET-B','GR-YARD','DEMO-GR','WH-MAIN'"
$P -c "UPDATE \"Location\" SET \"isActive\" = false, \"createdAt\" = TIMESTAMP '2026-01-01' WHERE code IN ($OLD)" >/dev/null
for f in 20261124070000_move_old_stock_to_real_branches 20261126053000_move_old_machines_to_real_branches 20261126080000_product_weight_per_foot; do $P -f "$DIR/$f.sql" >/dev/null 2>&1; done
for f in $PARTS; do $P -f "$DIR/$f" >/dev/null 2>&1 || { echo "FAILED: $f"; exit 1; }; done
# The live site's later rewording of the retired stock note (20261206210000, D-004): the parts above wrote the old
# words again, so the rewording runs after them, as it did on the live site.
$P -c "DELETE FROM _prisma_migrations WHERE migration_name = '20261206210000_stock_history_wording'" >/dev/null
$P -f "$DIR/20261206210000_stock_history_wording.sql" >/dev/null 2>&1 || { echo "FAILED: 20261206210000_stock_history_wording"; exit 1; }
# The clean-ups the live site has had since the demonstration seed: run again now that the seed rows exist.
# On the live site the demonstration seed ran before 2026-11-22, and the order clean-up only takes orders made before
# then; the seed's portal and demo orders made just now are dated back to match, or they stay open here and not there
# (SO-P1004 was cancelled on the live site, checked 2026-12-08).
if [ "$KIND" != plain ]; then
  $P -c "UPDATE \"Order\" SET \"createdAt\" = TIMESTAMP '2026-11-20' WHERE (id LIKE 'portal-so-%' OR \"orderNumber\" LIKE 'SO-DEMO-%') AND \"createdAt\" > TIMESTAMP '2026-11-22'" >/dev/null
fi
for f in 20261121200000_cancel_demo_jobs 20261122213000_retire_test_orders_and_demo_locations 20261122230000_release_stock_of_cancelled_test_orders; do
  $P -c "DELETE FROM _prisma_migrations WHERE migration_name = '$f'" >/dev/null; $P -f "$DIR/$f.sql" >/dev/null 2>&1
done
if [ "$KIND" = plain ]; then
  # The base seed's own example customer, its order and its two stock items: not on a site that never had them.
  $P -c "DELETE FROM \"Order\" WHERE \"buyerId\" IN (SELECT id FROM \"Organization\" WHERE code = 'ACME-STEEL')" \
     -c "DELETE FROM \"Organization\" WHERE code = 'ACME-STEEL'" >/dev/null 2>&1 || echo "note: the base seed's example customer could not be removed"
fi
$P -c "SELECT 'branches on: ' || string_agg(code, ' ' ORDER BY code) FROM \"Location\" WHERE \"isActive\"" \
   -c "SELECT 'stock pieces: ' || count(*) FROM \"Coil\" WHERE \"coilNumber\" ~ '^(JX|BC|PV|L2|CT)-2[56]-1'" \
   -c "SELECT 'products on: ' || count(*) FROM \"Product\" WHERE \"isActive\""
