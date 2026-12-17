# Run inside the service user's shell using git archive, never checkout.
set -Eeuo pipefail
umask 077
cd /opt/regionalresearch
trap 'rc=$?; echo "BOOKS_LAUNCH_ERROR line=$LINENO status=$rc"; exit "$rc"' ERR
rev=$1
[[ "$(id -un)" == regionalresearch && "$rev" =~ ^[a-f0-9]{40}$ ]]
[[ "$(git rev-parse "$rev^")" == 6b2cdb790e226c014c79bb7193790217a9d0e5c1 ]]
[[ "$(git rev-parse HEAD)" == 2b911bc85f60f1636169f36d5ec83c0039463fff ]]
[[ "$2" == --offline || "$2" == --saby-profiles ]]
exec 8<data/.saby-ryazan-cold-20261217.lock
flock -n 8 || { echo BOOKS_COLD_BUSY; exit 1; }
exec 9<data/.saby-cold-confirm-20261217.lock
flock -n 9 || { echo BOOKS_CONFIRM_BUSY; exit 1; }
test -r data/saby-staged-ryazan-20261217-row110/receipt.json
test -r data/saby-staged-ryazan-20261217-row110/original.xlsx
test -d node_modules/xlsx
test -d node_modules/playwright
d=$(mktemp -d /tmp/rr-saby-workbooks.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
git archive "$rev" | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
unset NODE_OPTIONS
echo BOOKS_TESTING
(
  cd "$d"
  node --check scripts/saby-cold-workbooks.mjs
  SABY_CATALOG_BROWSER_FIXTURES=1 node --test --test-concurrency=1 --test-reporter=tap \
    test/saby-{cold-workbooks,profile-display,acknowledged-owner,stage-acknowledged,export-serial-adapter,export-owner-recovery,export-pipeline,stage12-owner-window,cold-confirm,export-dialog-browser,ryazan-cold,export-workbook,report-name-check,cold-timing}.test.js
) > "$d/test.tap" 2>&1 || { echo BOOKS_TESTS_FAILED; grep '^not ok' "$d/test.tap" || :; exit 1; }
awk '/^# (tests|pass|fail|skipped|cancelled|todo) /{a[$2]=$3} END{
  if (a["tests"]<161||a["tests"]!=a["pass"]||a["skipped"]+a["fail"]+a["cancelled"]+a["todo"])exit 1
  print "BOOKS_TESTS_OK",a["pass"]
}' "$d/test.tap"
# No .env file or access token. The optional profile reader accepts no downloads.
env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 TMPDIR="$d" \
  timeout -k 15s 240s node --max-old-space-size=512 "$d/scripts/saby-cold-workbooks.mjs" "$2" \
  </dev/null 2>"$d/runtime.err" | grep --line-buffered '^BOOKS_'
