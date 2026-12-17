# Run as regionalresearch inside one transient systemd service. Never
# checkout the test branch in /opt, restart production or edit .env.
set -Eeuo pipefail
umask 077
cd /opt/regionalresearch
trap 'rc=$?; echo "COLD_LAUNCH_ERROR line=$LINENO status=$rc"; exit "$rc"' ERR
rev=$1
pid=$2
[[ "$(id -un)" == regionalresearch && "$rev" =~ ^[0-9a-f]{40}$ && "$pid" =~ ^[1-9][0-9]*$ ]]
[[ "$3" == --resume-test && "$#" == 3 ]]
[[ "$(git rev-parse "$rev^")" == 0a076be8ae7b30a9ed620193663aa75fad2cd3da ]]
[[ "$(git rev-parse HEAD)" == 2b911bc85f60f1636169f36d5ec83c0039463fff ]]
test -r .env
test -r data/saby-cold/ryazan-20261217/progress.json
if [[ -e data/saby-cold/ryazan-20261217-continued/resume-started.json ]]; then
  echo COLD_ALREADY_LAUNCHED
  exit 1
fi
exec 8<data/.saby-ryazan-cold-20261217.lock
flock -n 8 || { echo COLD_TEST_BUSY; exit 1; }
exec 9<data/.saby-cold-confirm-20261217.lock
flock -n 9 || { echo COLD_CONFIRM_BUSY; exit 1; }
test -r data/saby-staged-ryazan-20261217-row110/receipt.json
test -r data/saby-staged-ryazan-20261217-row110/original.xlsx
test -d node_modules/xlsx
test -d node_modules/playwright
d=$(mktemp -d /tmp/rr-saby-continue.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
git archive "$rev" | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
unset NODE_OPTIONS
echo "COLD_VERIFY $rev"
.venv/bin/python -c 'import openpyxl'
test "$(df --output=avail -k data | tail -1)" -ge 1572864
(
  cd "$d"
  node --check scripts/saby-cold-continue.mjs
export SABY_CATALOG_BROWSER_FIXTURES=1
run_suite(){
  local group="$1" minimum="$2"
  shift 2
  echo "COLD_TESTS_START $group"
  if ! node --test --test-concurrency=1 --test-reporter=tap "$@" > "$group.tap" 2>&1; then
    echo "COLD_TESTS_FAILED $group"
    grep -E '^not ok |^  (error|code|location):|Executable doesn.t exist' "$group.tap" | head -40 || :
    exit 1
  fi
  awk -v group="$group" -v minimum="$minimum" '
    /^# (tests|pass|fail|skipped|cancelled|todo) / {n[$2]=$3}
    END {
      if(n["tests"]+0<minimum || n["tests"]!=n["pass"] || n["skipped"]+n["fail"]+n["cancelled"]+n["todo"]) {
        print "COLD_TESTS_INCOMPLETE",group,n["tests"],n["pass"]; exit 1
      }
      print "COLD_TESTS_PASS",group,n["pass"]
    }' "$group.tap"
}
run_suite selection 4 --test-name-pattern='^browser: (operator sequence|two independent mark-all rows)' test/saby-bulk-catalog-browser.test.js
run_suite checks 478 test/saby-{cold-workbooks,profile-display,acknowledged-owner,stage-acknowledged,performance,catalog-navigation,bulk-catalog-ui,bulk-catalog-acquisition,bulk-catalog-runtime,direct-search-catalog,search,search-transport,financials,export-visible-ui,catalog-link-resolver,search-state,cold-timing,cold-baseline,cold-confirm,ryazan-cold,profile-audit,card-readiness,export-atomic-snapshot,export-dialog-browser,export-owner-recovery,export-pipeline,export-serial-adapter,export-workbook,public-identity-fallback,report-name-check,stage12-owner-window,company-registry,review-navigation,name-sources,public-registered-identity,only-continuation,contact-first,inn-recovery-stage,export-pilot,identity-audit}.test.js tests/wip-saby-restored-notifications.test.mjs
)
echo COLD_TESTS_OK
launch=()
if command -v xvfb-run >/dev/null && command -v xauth >/dev/null; then
  launch=(xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp")
fi
# All provider messages pass through the allowlisted diagnostic subscriber.
# Stderr is private in case a dependency fails before the subscriber starts.
if ! "${launch[@]}" node --expose-gc --max-old-space-size=896 "$d/scripts/saby-cold-continue.mjs" "$pid" "$rev" --resume-test \
      </dev/null 2>"$d/runtime.err" | grep --line-buffered '^COLD_'; then
  echo COLD_RUN_STOPPED
  if grep -q 'ERR_MODULE_NOT_FOUND' "$d/runtime.err"; then echo COLD_DEPENDENCY_MISSING; fi
  if grep -qi 'heap out of memory' "$d/runtime.err"; then echo COLD_NODE_HEAP_EXHAUSTED; fi
  if grep -qi 'Xvfb failed' "$d/runtime.err"; then echo COLD_DISPLAY_FAILED; fi
  exit 1
fi
