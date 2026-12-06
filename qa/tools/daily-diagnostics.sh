#!/usr/bin/env bash
# Daily diagnostics: everything a person would notice as broken, run on a local copy of the live site.
# Builds the copy (qa/tools/build-live-copy.sh), starts the backend and the screens on it, and runs, in order:
#   handoffs      records stuck between modules (qa/tools/handoff-checks.mjs)
#   db-checks     the read-only consistency checks (qa/tools/db-facts.mjs)
#   unit          the backend unit tests
#   lint, build   the frontend lint and production build
#   screens       every screen opens with live data, no error and no made-up words (qa/sim/ui-demo-sweep.cjs)
#   controls      every tab, switch, filter, dropdown and search box does something (qa/sim/ui-controls-sweep.cjs)
#   flows         (on the fixture QA database) the module walk-throughs in a real browser (order to dispatch, floor to ship, safety, quality,
#                 people and assets, freight, executive, core data)
# Each step's full output goes to <out>/<step>.log; <out>/summary.json says which passed. Nothing reaches the live site:
# the database must be local and named with qa, and the servers point only at it.
#   qa/tools/daily-diagnostics.sh <out dir> [--quick]      (--quick: skip the flows)
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$root"
OUT="${1:?out dir}"; mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
QUICK=; [ "${2:-}" = --quick ] && QUICK=1
DB=steelwise_qa_daily
export PGPASSWORD=${PGPASSWORD:-password}
export QA_DATABASE_URL="postgresql://postgres:$PGPASSWORD@localhost:5432/$DB" DATABASE_URL="postgresql://postgres:$PGPASSWORD@localhost:5432/$DB"
export DIRECT_URL="$DATABASE_URL"
APP=http://localhost:5199 API=http://localhost:3001
started=$(date -u +%FT%TZ)
steps=()

wait_for() { for _ in $(seq 1 90); do curl -s -m2 -o /dev/null "$1" && return 0; sleep 1; done; return 1; }
# step <name> <command...>: runs the command, keeps its output, records pass or fail and the seconds it took.
step() {
  local name=$1; shift; local t0=$SECONDS
  echo "== $name"
  ( "$@" ) > "$OUT/$name.log" 2>&1; local rc=$?
  local secs=$((SECONDS - t0)) status=PASS; [ $rc = 0 ] || status=FAIL
  echo "   $status in ${secs}s  ($(tail -1 "$OUT/$name.log" | cut -c1-160))"
  steps+=("{\"step\":\"$name\",\"status\":\"$status\",\"seconds\":$secs,\"log\":\"$name.log\"}")
}

# The container is fresh each day: start PostgreSQL and install the packages when they are missing.
if ! pg_isready -q -h localhost; then
  (sudo -n true 2>/dev/null && SUDO=sudo || SUDO=; $SUDO service postgresql start >/dev/null 2>&1 || true)
  for _ in $(seq 1 20); do pg_isready -q -h localhost && break; sleep 1; done
  su postgres -c "psql -qc \"ALTER USER postgres PASSWORD '$PGPASSWORD'\"" >/dev/null 2>&1 || true
fi
pg_isready -q -h localhost || { echo "PostgreSQL is not running"; exit 1; }
[ -d src/backend/node_modules ] && [ -d src/frontend/node_modules ] || npm run -s install:all > "$OUT/install.log" 2>&1

step build-copy qa/tools/build-live-copy.sh "$DB"
fuser -k 3001/tcp 5199/tcp >/dev/null 2>&1 || true
(PORT=3001 nohup qa/tools/start-qa-server.sh > "$OUT/server-3001.log" 2>&1 &)
(cd src/frontend && nohup npx vite --port 5199 --strictPort > "$OUT/vite.log" 2>&1 &)
wait_for $API/api/health && wait_for $APP || { echo "servers did not start"; tail -20 "$OUT/server-3001.log"; exit 1; }

step handoffs node qa/tools/handoff-checks.mjs --strict --out "$OUT/handoff-checks.json"
step db-checks bash -c "node qa/tools/db-facts.mjs | sed -n '/\"checks\"/,\$p'"
step unit bash -c "cd src/backend && npm test 2>&1 | grep -E '^not ok|^# (tests|pass|fail)'; exit \${PIPESTATUS[0]}"
step lint bash -c "cd src/frontend && npx eslint src && echo LINT-OK"
step api-contract bash -c "node qa/tools/api-contract.mjs --strict | tail -1"
step build bash -c "cd src/frontend && npx vite build --outDir /tmp/steelwise-daily-build 2>&1 | tail -3"
step controls-selftest node qa/sim/ui-controls-sweep.cjs --self-test
step screens node qa/sim/ui-demo-sweep.cjs --app $APP --api $API --out "$OUT/ui-demo-sweep.json"
step controls node qa/sim/ui-controls-sweep.cjs --app $APP --api $API --out "$OUT/ui-controls-sweep.json"
# The core data walk-through looks for the demo records, so it runs here, on the live copy.
[ -z "$QUICK" ] && step flow-ui-core-data node qa/sim/ui-core-data.cjs --app $APP --api $API
if [ -z "$QUICK" ]; then
  # The walk-throughs sign in as the QA fixture people and lean on the fixture records, so they run on the fixture
  # QA database (qa/tools/rebuild-qa-db.sh), as they were written to; the screens and controls above ran on the live copy.
  fuser -k 3001/tcp >/dev/null 2>&1 || true
  export QA_DATABASE_URL="postgresql://postgres:$PGPASSWORD@localhost:5432/steelwise_qa" DATABASE_URL="postgresql://postgres:$PGPASSWORD@localhost:5432/steelwise_qa"
  export DIRECT_URL="$DATABASE_URL"
  # The module walk-throughs (safety, people and assets, quality, executive) read their module's records: the data packs.
  step build-fixtures bash -c 'qa/tools/rebuild-qa-db.sh && for f in safety people-assets exec-cq supplier-quality production-quality; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f src/backend/prisma/data-pack/$f.sql >/dev/null || exit 1; done && echo "fixtures and module packs loaded"'
  (PORT=3001 nohup qa/tools/start-qa-server.sh > "$OUT/server-3001-fixtures.log" 2>&1 &)
  wait_for $API/api/health || { echo "fixture server did not start"; tail -20 "$OUT/server-3001-fixtures.log"; }
  for t in ui-order-flow ui-view-controls ui-readiness-tickets ui-floor-to-ship ui-safety ui-people-assets ui-supplier-quality ui-production-quality ui-freight-sim ui-exec-cq; do
    step "flow-$t" node qa/sim/$t.cjs --app $APP --api $API
  done
fi
fuser -k 3001/tcp 5199/tcp >/dev/null 2>&1 || true
# Some suites also write their result into qa/results/; the nightly copies are in $OUT, so the repository is put back.
cp -r qa/results "$OUT/qa-results" 2>/dev/null; git checkout -q -- qa/results 2>/dev/null; git clean -fq qa/results 2>/dev/null

pass=0; fail=0; for s in "${steps[@]}"; do case "$s" in *'"PASS"'*) pass=$((pass + 1));; *) fail=$((fail + 1));; esac; done
printf '{"started":"%s","finished":"%s","commit":"%s","database":"%s","passed":%d,"failed":%d,"steps":[%s]}\n' \
  "$started" "$(date -u +%FT%TZ)" "$(git rev-parse --short HEAD)" "$DB" $pass $fail "$(IFS=,; echo "${steps[*]}")" > "$OUT/summary.json"
echo "daily diagnostics: $pass steps passed, $fail failed. Logs: $OUT"
