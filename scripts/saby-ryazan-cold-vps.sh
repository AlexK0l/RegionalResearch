# Run as regionalresearch inside one transient systemd service. Never
# checkout the test branch in /opt, restart production or edit .env.
set -Eeuo pipefail
umask 077
cd /opt/regionalresearch
trap 'rc=$?; echo "COLD_LAUNCH_ERROR line=$LINENO status=$rc"; exit "$rc"' ERR
rev=$1
pid=$2
[[ "$(id -un)" == regionalresearch && "$rev" =~ ^[0-9a-f]{40}$ && "$pid" =~ ^[1-9][0-9]*$ ]]
[[ "$(git rev-parse "$rev^")" == a253de6b76e9ef6ce46d627c51e7cb9019250e8a ]]
case "$(git rev-parse HEAD)" in
  2b911bc85f60f1636169f36d5ec83c0039463fff|a253de6b76e9ef6ce46d627c51e7cb9019250e8a) ;;
  *) echo COLD_LIVE_VERSION_CHANGED; exit 1 ;;
esac
test -d node_modules/xlsx
test -d node_modules/playwright
test -r .env
exec 8>data/.saby-ryazan-cold-20261217.lock
flock -n 8 || { echo COLD_ALREADY_RUNNING; exit 1; }
d=$(mktemp -d /tmp/rr-saby-cold.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
echo "COLD_VERIFY $rev"
.venv/bin/python -c 'import openpyxl'
test "$(df --output=avail -k data | tail -1)" -ge 1572864
git archive "$rev" | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
node --check "$d/scripts/saby-ryazan-cold.mjs"
node --check "$d/scripts/saby-cold-diagnostics.mjs"
(
  cd "$d"
  SABY_CATALOG_BROWSER_FIXTURES=1 node --test --test-concurrency=1 --test-reporter=tap \
    test/saby-{ryazan-cold,profile-audit,card-readiness,export-atomic-snapshot,export-dialog-browser,export-owner-recovery,export-pipeline,export-serial-adapter,export-workbook,public-identity-fallback,report-name-check,stage12-owner-window,company-registry,review-navigation,name-sources,public-registered-identity,only-continuation,contact-first,inn-recovery-stage,export-pilot,identity-audit}.test.js tests/wip-saby-restored-notifications.test.mjs
) > "$d/test.tap" 2>&1 || { echo COLD_TESTS_FAILED; grep '^not ok' "$d/test.tap" || :; exit 1; }
awk '/^# (tests|pass|fail|skipped|cancelled|todo) /{a[$2]=$3} END{
  if (a["tests"]<287||a["tests"]!=a["pass"]||a["skipped"]+a["fail"]+a["cancelled"]+a["todo"])exit 1
  print "COLD_TESTS_OK",a["pass"]
}' "$d/test.tap"
launch=()
if command -v xvfb-run >/dev/null && command -v xauth >/dev/null; then
  launch=(xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp")
fi
# All provider messages pass through the allowlisted diagnostic subscriber.
# Stderr is private in case a dependency fails before the subscriber starts.
if ! "${launch[@]}" node --expose-gc --max-old-space-size=896 "$d/scripts/saby-ryazan-cold.mjs" "$pid" "$rev" \
      </dev/null 2>"$d/runtime.err" | grep --line-buffered '^COLD_'; then
  echo COLD_RUN_STOPPED
  if grep -q 'ERR_MODULE_NOT_FOUND' "$d/runtime.err"; then echo COLD_DEPENDENCY_MISSING; fi
  if grep -qi 'heap out of memory' "$d/runtime.err"; then echo COLD_NODE_HEAP_EXHAUSTED; fi
  if grep -qi 'Xvfb failed' "$d/runtime.err"; then echo COLD_DISPLAY_FAILED; fi
  exit 1
fi
