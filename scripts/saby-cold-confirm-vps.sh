# Source via git show in a transient systemd service as regionalresearch.
# Only this temporary archive is instrumented. Do not edit the installed tree.
set -Eeuo pipefail
umask 077
cd /opt/regionalresearch
trap 'rc=$?; echo "DIAG_LAUNCH_ERROR line=$LINENO status=$rc"; exit "$rc"' ERR
rev=$1
base=b9be031f89d467006cf441e98d1f67f04a864ea2
[[ "$(id -un)" == regionalresearch && "$rev" =~ ^[a-f0-9]{40}$ ]]
[[ "$(git rev-parse "$rev^")" == 46e23f5e3082d2d14e9fbd4e10b412da9418dec8 ]]
[[ "$(git rev-parse "$rev^^")" == "$base" ]]
exec 9>data/.saby-cold-confirm-20261217.lock
flock -n 9 || { echo DIAG_ALREADY_RUNNING; exit 1; }
exec 8<data/.saby-ryazan-cold-20261217.lock
d=$(mktemp -d /tmp/rr-saby-confirm.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
git archive "$rev" | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
# Compare the real parsers using the same DOM. No edits to their bodies and
# no new production exports. Both revisions use the same underlying readers.
git diff --exit-code --quiet "$base" "$rev" -- src/sabyPublicIdentityFallback.js src/sabyIndividualLookup.js src/sabyExportWorkbook.js
git show "$base:src/sabyReportNameCheck.js" > "$d/src/sabyColdBaseReader.js"
cp "$d/src/sabyReportNameCheck.js" "$d/src/sabyColdCandidateReader.js"
for f in "$d/src/sabyColdBaseReader.js" "$d/src/sabyColdCandidateReader.js"; do
  printf '\nexport {readBlock,header,boundary,scopedCheck};\n' >> "$f"
done
printf '\nexport {stats,readConfig,idle,catalogInfo};\n' >> "$d/scripts/saby-ryazan-cold.mjs"
worker="$d/scripts/saby-cold-confirm.mjs"
node --check "$worker"
if ! flock -n 8; then
  node --max-old-space-size=256 "$worker" --status 2>"$d/offline.err" | grep --line-buffered '^DIAG_'
  echo DIAG_WAITING_FOR_COLD_LOCK
  flock -w 86400 8 || { echo DIAG_WAIT_TIMEOUT; exit 1; }
fi
echo DIAG_COLD_LOCK_ACQUIRED
(
  cd "$d"
  RR_COLD_COMPARE_READERS=1 SABY_CATALOG_BROWSER_FIXTURES=1 node --test --test-concurrency=1 --test-reporter=tap \
    test/saby-{cold-confirm,cold-baseline,report-name-check,ryazan-cold,export-workbook}.test.js
) > "$d/tests.tap" 2>&1 || { echo DIAG_TESTS_FAILED; grep '^not ok' "$d/tests.tap" || :; exit 1; }
awk '/^# (tests|pass|fail|skipped|cancelled|todo) /{a[$2]=$3} END{
  if(a["tests"]<20||a["tests"]!=a["pass"]||a["fail"]+a["skipped"]+a["cancelled"]+a["todo"])exit 1
  print "DIAG_TESTS_OK",a["pass"]
}' "$d/tests.tap"
pid=$(systemctl show regionalresearch -p MainPID --value)
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
launch=()
if command -v xvfb-run >/dev/null && command -v xauth >/dev/null; then
  launch=(xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp")
fi
if ! timeout -k 30s 600s "${launch[@]}" node --max-old-space-size=512 "$worker" --probe "$pid" \
      </dev/null 2>"$d/runtime.err" | grep --line-buffered '^DIAG_'; then
  echo DIAG_RUN_STOPPED
  if grep -qi 'Xvfb failed' "$d/runtime.err"; then echo DIAG_DISPLAY_FAILED; fi
  if grep -q 'ERR_MODULE_NOT_FOUND' "$d/runtime.err"; then echo DIAG_DEPENDENCY_MISSING; fi
  exit 1
fi
