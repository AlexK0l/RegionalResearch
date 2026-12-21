# One-shot job, run as regionalresearch. Do not start a second cold worker.
set -Eeuo pipefail
umask 077
cd /opt/regionalresearch
trap 'rc=$?; echo "POST_LAUNCH_ERROR line=$LINENO status=$rc"; exit "$rc"' ERR
rev=$1
[[ "$(id -un)" == regionalresearch && "$rev" =~ ^[0-9a-f]{40}$ && "$#" == 2 && "$2" == --stopped-copy ]]
[[ "$(git rev-parse "$rev^")" == d5b4c27ab8d1d62ef3de9d7086657c5ed01031b8 ]]
for f in resume-started.json diagnostics.json progress.json events.jsonl result.json result.xlsx pipeline.json; do
  test -s "data/saby-cold/ryazan-20261217-continued/$f"
done
test -r .env
test -d node_modules/xlsx
test -d node_modules/playwright
# Open the existing locks read-only, in exactly the worker's order.
exec 8<data/.saby-ryazan-cold-20261217.lock
flock -n 8 || { echo POST_COLD_BUSY; exit 1; }
exec 9<data/.saby-cold-confirm-20261217.lock
flock -n 9 || { echo POST_CONFIRM_BUSY; exit 1; }
echo "POST_LOCKED $rev"
d=$(mktemp -d /tmp/rr-saby-post.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
git archive "$rev" | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
unset NODE_OPTIONS NODE_PATH
node --check "$d/scripts/saby-cold-postflight.mjs"
node --check "$d/scripts/saby-cold-stopped.mjs"
node --check "$d/scripts/saby-cold-reviewed-result.mjs"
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
# d5b4c27 was tested on this host. Only the review code and workbook
# output changed. The new suite simulates the stopped 411-attempt run.
run_suite review 17 test/saby-cold-workbooks.test.js
run_suite evidence 20 test/saby-{cold-baseline,ryazan-cold,report-name-check,performance}.test.js
)
echo POST_TESTS_OK
pid=$(systemctl show regionalresearch -p MainPID --value)
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
launch=()
if command -v xvfb-run >/dev/null && command -v xauth >/dev/null; then
  launch=(xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp")
fi
if ! timeout -k 30s 2400s "${launch[@]}" node --max-old-space-size=600 "$d/scripts/saby-cold-postflight.mjs" "$pid" --stopped-copy \
      </dev/null 2>"$d/runtime.err" | grep --line-buffered '^POST_'; then
  echo POST_RUN_STOPPED
  if grep -q 'ERR_MODULE_NOT_FOUND' "$d/runtime.err"; then echo POST_DEPENDENCY_MISSING; fi
  if grep -qi 'heap out of memory' "$d/runtime.err"; then echo POST_NODE_HEAP_EXHAUSTED; fi
  if grep -qi 'Xvfb failed' "$d/runtime.err"; then echo POST_DISPLAY_FAILED; fi
  exit 1
fi
