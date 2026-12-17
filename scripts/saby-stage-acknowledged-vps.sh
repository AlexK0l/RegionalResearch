# Run from a pinned git object as the service user. No checkout or restart.
set -Eeuo pipefail
umask 077
cd /opt/regionalresearch
trap 'rc=$?; echo "ROW110_LAUNCH_ERROR line=$LINENO status=$rc"; exit "$rc"' ERR
rev=$1
[[ "$(id -un)" == regionalresearch && "$rev" =~ ^[a-f0-9]{40}$ ]]
[[ "$(git rev-parse "$rev^")" == 0d23d0c98aa1debde30daa37d45828acb6ce6b8d ]]
[[ "$(git rev-parse HEAD)" == 2b911bc85f60f1636169f36d5ec83c0039463fff ]]
exec 8<data/.saby-ryazan-cold-20261217.lock
flock -n 8 || { echo ROW110_COLD_BUSY; exit 1; }
exec 9<data/.saby-cold-confirm-20261217.lock
flock -n 9 || { echo ROW110_CONFIRM_BUSY; exit 1; }
test -d node_modules/xlsx
test -d node_modules/playwright
test -r .env
d=$(mktemp -d /tmp/rr-row110.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
git archive "$rev" | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
# Expose readers only in the throw-away copy. Never invoke cold.main().
printf '\nexport {readConfig,idle,catalogInfo};\n' >> "$d/scripts/saby-ryazan-cold.mjs"
unset NODE_OPTIONS
echo ROW110_TESTING
(
  cd "$d"
  node --check scripts/saby-stage-acknowledged.mjs
  SABY_CATALOG_BROWSER_FIXTURES=1 node --test --test-concurrency=1 --test-reporter=tap \
    test/saby-{profile-display,acknowledged-owner,stage-acknowledged,export-serial-adapter,export-owner-recovery,export-pipeline,stage12-owner-window,cold-confirm,export-dialog-browser,ryazan-cold,export-workbook,report-name-check,cold-timing}.test.js
) > "$d/test.tap" 2>&1 || { echo ROW110_TESTS_FAILED; grep '^not ok' "$d/test.tap" || :; exit 1; }
awk '/^# (tests|pass|fail|skipped|cancelled|todo) /{a[$2]=$3} END{
  if (a["tests"]<153||a["tests"]!=a["pass"]||a["skipped"]+a["fail"]+a["cancelled"]+a["todo"])exit 1
  print "ROW110_TESTS_OK",a["pass"]
}' "$d/test.tap"
pid=$(systemctl show regionalresearch -p MainPID --value)
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
launch=()
if command -v xvfb-run >/dev/null && command -v xauth >/dev/null; then
  launch=(xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp")
fi
if ! timeout -k 20s 360s "${launch[@]}" node --max-old-space-size=512 "$d/scripts/saby-stage-acknowledged.mjs" "$pid" \
      </dev/null 2>"$d/runtime.err" | grep --line-buffered '^ROW110_'; then
  echo ROW110_RUN_STOPPED
  if grep -qi 'Xvfb failed' "$d/runtime.err"; then echo ROW110_DISPLAY_FAILED; fi
  if grep -q 'ERR_MODULE_NOT_FOUND' "$d/runtime.err"; then echo ROW110_DEPENDENCY_MISSING; fi
  exit 1
fi
