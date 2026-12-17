# One-shot job, run as regionalresearch. Do not start a second cold worker.
set -Eeuo pipefail
umask 077
cd /opt/regionalresearch
trap 'rc=$?; echo "POST_LAUNCH_ERROR line=$LINENO status=$rc"; exit "$rc"' ERR
rev=$1
[[ "$(id -un)" == regionalresearch && "$rev" =~ ^[0-9a-f]{40}$ && "$#" == 1 ]]
[[ "$(git rev-parse "$rev^")" == bd188055ae96fa154c920c2a0a235b64b7bc8257 ]]
test -r data/saby-cold/ryazan-20261217-continued/resume-started.json
test -r .env
test -d node_modules/xlsx
test -d node_modules/playwright
# Open the existing locks read-only, in exactly the worker's order.
exec 8<data/.saby-ryazan-cold-20261217.lock
if ! flock -n 8; then
  echo POST_WAITING_FOR_COLD
  flock -w 86400 8 || { echo POST_WAIT_EXPIRED; exit 1; }
fi
exec 9<data/.saby-cold-confirm-20261217.lock
flock -n 9 || { echo POST_CONFIRM_BUSY; exit 1; }
echo "POST_LOCKED $rev"
d=$(mktemp -d /tmp/rr-saby-post.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
git archive "$rev" | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
unset NODE_OPTIONS NODE_PATH
node --check "$d/scripts/saby-cold-postflight.mjs"
node --permission --allow-fs-read="$d" --allow-fs-read="$PWD/node_modules" \
  --allow-fs-read="$PWD/data/saby-cold" --allow-fs-read="$PWD/data/saby-native-exports" \
  --max-old-space-size=320 "$d/scripts/saby-cold-live-audit.mjs" | grep -E '^PROBE_(SNAPSHOT|LEDGER|EXCEL|STOP|NAMES)'
(
  cd "$d"
export SABY_CATALOG_BROWSER_FIXTURES=1
run_suite(){
  local group="$1" minimum="$2"
  shift 2
  echo "POST_TESTS_START $group"
  if ! node --test --test-concurrency=1 --test-reporter=tap "$@" > "$group.tap" 2>&1; then
    echo "POST_TESTS_FAILED $group"
    grep -E '^not ok |^  (error|code|location):|Executable doesn.t exist' "$group.tap" | head -40 || :
    exit 1
  fi
  awk -v group="$group" -v minimum="$minimum" '
    /^# (tests|pass|fail|skipped|cancelled|todo) / {n[$2]=$3}
    END {
      if(n["tests"]+0<minimum || n["tests"]!=n["pass"] || n["skipped"]+n["fail"]+n["cancelled"]+n["todo"]) {
        print "POST_TESTS_INCOMPLETE",group,n["tests"],n["pass"]; exit 1
      }
      print "POST_TESTS_PASS",group,n["pass"]
    }' "$group.tap"
}
run_suite selection 4 --test-name-pattern='^browser: (operator sequence|two independent mark-all rows)' test/saby-bulk-catalog-browser.test.js
run_suite checks 502 test/saby-{cold-workbooks,profile-display,acknowledged-owner,stage-acknowledged,performance,catalog-navigation,bulk-catalog-ui,bulk-catalog-acquisition,bulk-catalog-runtime,direct-search-catalog,search,search-transport,financials,export-visible-ui,catalog-link-resolver,search-state,cold-timing,cold-baseline,cold-confirm,ryazan-cold,profile-audit,card-readiness,export-atomic-snapshot,export-dialog-browser,export-owner-recovery,export-pipeline,export-serial-adapter,export-workbook,public-identity-fallback,report-name-check,stage12-owner-window,company-registry,review-navigation,name-sources,public-registered-identity,only-continuation,contact-first,inn-recovery-stage,export-pilot,identity-audit}.test.js tests/wip-saby-restored-notifications.test.mjs
)
echo POST_TESTS_OK
pid=$(systemctl show regionalresearch -p MainPID --value)
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
launch=()
if command -v xvfb-run >/dev/null && command -v xauth >/dev/null; then
  launch=(xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp")
fi
if ! timeout -k 30s 2400s "${launch[@]}" node --max-old-space-size=600 "$d/scripts/saby-cold-postflight.mjs" "$pid" \
      </dev/null 2>"$d/runtime.err" | grep --line-buffered '^POST_'; then
  echo POST_RUN_STOPPED
  if grep -q 'ERR_MODULE_NOT_FOUND' "$d/runtime.err"; then echo POST_DEPENDENCY_MISSING; fi
  if grep -qi 'heap out of memory' "$d/runtime.err"; then echo POST_NODE_HEAP_EXHAUSTED; fi
  if grep -qi 'Xvfb failed' "$d/runtime.err"; then echo POST_DISPLAY_FAILED; fi
  exit 1
fi
