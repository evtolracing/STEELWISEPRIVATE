#!/usr/bin/env bash
# Builds the demo-ready SQL Editor files (2026-12-01) from the migrations' SQL Editor files and the data packs, in the
# order the owner pastes them. Files 3 to 5 join the core business parts in thirds so each stays near 1.2 MB.
#   qa/tools/build-demo-ready.sh <out dir>
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"; O=${1:?out dir}; D="$root/src/backend/prisma/data-pack"; M="$root/src/backend/prisma/upgrades/sql-editor"
mkdir -p "$O"
hdr(){ printf -- "-- %s\n-- Paste all of this into the Supabase SQL Editor (New query) and click Run. Safe to run twice.\n\n" "$1"; }
cp "$root/qa/tools/demo-ready-check-before.sql" "$O/0-check-before.sql"
{ hdr "STEELWISE demo-ready, file 1 of 7: tables for Safety, Training, Contractors, Maintenance, Supplier and Customer Quality, Production Quality and Freight."; for f in 20261201020000_safety_live 20261201030000_people_assets 20261201050000_supplier_and_customer_quality 20261201060000_production_quality 20261201070000_freight_carriers; do cat "$M/$f.sql"; echo; done; } > "$O/1-new-module-tables.sql"
{ hdr "STEELWISE demo-ready, file 2 of 7: starter records renamed so nothing reads as demo, starter heats given mills and test results."; cat "$D/rename-seed-names.sql"; echo; cat "$D/cleanup.sql"; echo; cat "$D/machines-cnc.sql"; } > "$O/2-rename-starter-records.sql"
n=3; for r in "1 17" "18 34" "35 51"; do set -- $r
  { hdr "STEELWISE demo-ready, file $n of 7: customers, staff, quotes, orders, jobs, shipments, invoices and payments (parts $1 to $2 of 51). Needs the working inventory; run the files in order."
    for i in $(seq "$1" "$2"); do cat "$D/core-business-parts/core-business-part-$(printf %02d "$i")-of-51.sql"; echo; done; } > "$O/$n-business-records-part-$((n-2))-of-3.sql"; n=$((n+1)); done
{ hdr "STEELWISE demo-ready, file 6 of 7: records for Safety, Training, Contractors, Maintenance, Executive, Returns and Credits, Supplier and Customer Quality, Production Quality and Freight."; for f in safety people-assets exec-cq supplier-quality production-quality freight-sim ledger-credit-memos; do cat "$D/$f.sql"; echo; done; } > "$O/6-module-records.sql"
{ printf -- "-- STEELWISE demo-ready, file 7 of 7: reads only. Every line should end in yes.\n-- Two lines can say NO after file 6, both \"Invoice by kind, status\" (INVOICE / PARTIAL and INVOICE / SENT): file 6 approves\n-- three credit memos against business invoices, which moves those invoices from sent to part paid. That is expected.\n\n"; cat "$D/check-core-business.sql"; } > "$O/7-check-after.sql"
ls -la "$O"
