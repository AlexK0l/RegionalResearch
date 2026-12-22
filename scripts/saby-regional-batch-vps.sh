# Search-only check with the existing pending reservation. No receipt UI.
set -Eeuo pipefail
umask 077
cd /opt/regionalresearch
trap 'rc=$?; echo "BATCH_LAUNCH_ERROR line=$LINENO status=$rc"; exit "$rc"' ERR
rev=$1
[[ "$(id -un)" == regionalresearch && "$rev" =~ ^[0-9a-f]{40}$ && "$#" == 2 && "$2" == --list-only ]]
[[ "$(git rev-parse "$rev^")" == 1beafbce2869783241676332510c47c8a5947dce ]]
for f in resume-started.json diagnostics.json progress.json events.jsonl result.json result.xlsx pipeline.json; do
  test -s "data/saby-cold/ryazan-20261217-continued/$f"
done
test -r .env
test -x "$PWD/.venv/bin/python"
export SABY_CATALOG_PYTHON="$PWD/.venv/bin/python"
test -d node_modules/xlsx
test -d node_modules/playwright
# Open the existing locks read-only, in exactly the worker's order.
exec 8<data/.saby-ryazan-cold-20261217.lock
flock -n 8 || { echo BATCH_COLD_BUSY; exit 1; }
exec 9<data/.saby-cold-confirm-20261217.lock
flock -n 9 || { echo BATCH_CONFIRM_BUSY; exit 1; }
echo "BATCH_LOCKED $rev"
d=$(mktemp -d /tmp/rr-saby-batch.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
git archive "$rev" | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
unset NODE_OPTIONS NODE_PATH
head -c 2097152 > "$d/previous.jsonl"
test -s "$d/previous.jsonl" || { echo BATCH_MISSING_JOURNAL; exit 1; }
node --check "$d/scripts/saby-regional-receipt.mjs"
node --check "$d/src/sabyRegionalReceipt.js"
node --check "$d/scripts/saby-regional-batch.mjs"
node --check "$d/scripts/saby-warm-companies.mjs"
node --check "$d/src/sabySearch.js"
node --check "$d/src/sabyIndividualLookup.js"
node --check "$d/src/sabyDirectSearchCatalog.js"
(
  cd "$d"
export SABY_CATALOG_BROWSER_FIXTURES=1
run_suite(){
  local group="$1" minimum="$2"
  shift 2
  echo "BATCH_TESTS_START $group"
  if ! node --test --test-concurrency=1 --test-reporter=tap "$@" > "$group.tap" 2>&1; then
    echo "BATCH_TESTS_FAILED $group"
    grep -E '^not ok |^  (error|code|location):|Executable doesn.t exist' "$group.tap" | head -40 || :
    exit 1
  fi
  awk -v group="$group" -v minimum="$minimum" '
    /^# (tests|pass|fail|skipped|cancelled|todo) / {n[$2]=$3}
    END {
      if(n["tests"]+0<minimum || n["tests"]!=n["pass"] || n["skipped"]+n["fail"]+n["cancelled"]+n["todo"]) {
        print "BATCH_TESTS_INCOMPLETE",group,n["tests"],n["pass"]; exit 1
      }
      print "BATCH_TESTS_PASS",group,n["pass"]
    }' "$group.tap"
}
run_suite selection 4 --test-name-pattern='^browser: (operator sequence|two independent mark-all rows)' test/saby-bulk-catalog-browser.test.js
run_suite checks 559 test/saby-{regional-receipt,cold-workbooks,profile-display,acknowledged-owner,stage-acknowledged,performance,catalog-navigation,bulk-catalog-ui,bulk-catalog-acquisition,bulk-catalog-runtime,direct-search-catalog,search,search-transport,financials,export-visible-ui,catalog-link-resolver,search-state,cold-timing,cold-baseline,cold-confirm,ryazan-cold,profile-audit,card-readiness,export-atomic-snapshot,export-dialog-browser,export-owner-recovery,export-pipeline,export-serial-adapter,export-workbook,public-identity-fallback,report-name-check,stage12-owner-window,company-registry,review-navigation,name-sources,public-registered-identity,only-continuation,contact-first,inn-recovery-stage,export-pilot,identity-audit}.test.js tests/wip-saby-restored-notifications.test.mjs
)
echo BATCH_TESTS_OK
pid=$(systemctl show regionalresearch -p MainPID --value)
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
launch=()
if command -v xvfb-run >/dev/null && command -v xauth >/dev/null; then
  launch=(xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp")
fi
if ! timeout -k 30s 2400s "${launch[@]}" node --max-old-space-size=600 "$d/scripts/saby-regional-batch.mjs" "$pid" "$2" \
      </dev/null 2>"$d/runtime.err" | grep --line-buffered '^BATCH_'; then
  echo BATCH_RUN_STOPPED
  if grep -q 'ERR_MODULE_NOT_FOUND' "$d/runtime.err"; then echo BATCH_DEPENDENCY_MISSING; fi
  if grep -qi 'heap out of memory' "$d/runtime.err"; then echo BATCH_NODE_HEAP_EXHAUSTED; fi
  if grep -qi 'Xvfb failed' "$d/runtime.err"; then echo BATCH_DISPLAY_FAILED; fi
  exit 1
fi
