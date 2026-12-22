#!/usr/bin/env bash
# Run only from a pinned, isolated archive. No checkout or deployment.
set -Eeuo pipefail
umask 077
cd /opt/regionalresearch
trap 'rc=$?; echo "MARK413_LAUNCH_ERROR line=$LINENO status=$rc"; exit "$rc"' ERR
[[ "$(id -un)" == regionalresearch && "$#" == 2 && "$2" == --marks-only ]]
rev=$1
base=587f76a8def9c8ea53a20aee53950bc113bd633e
[[ "$rev" =~ ^[0-9a-f]{40}$ && "$(git rev-parse "$rev^{commit}")" == "$rev" ]]
git merge-base --is-ancestor "$base" "$rev"
expected=(scripts/saby-mark-413-vps.sh scripts/saby-mark-413.mjs src/sabyMarkControls.js src/sabyMarkRoster.js src/sabyMarkRosterUI.js test/saby-mark-413.test.js)
[[ "$(git diff --name-only "$base" "$rev" | LC_ALL=C sort)" == "$(printf '%s\n' "${expected[@]}" | LC_ALL=C sort)" ]]
test -d node_modules/playwright
test -d node_modules/xlsx
test -r .env
exec 8<data/.saby-ryazan-cold-20261217.lock
flock -n 8 || { echo MARK413_BUSY; exit 1; }
exec 9<data/.saby-cold-confirm-20261217.lock
flock -n 9 || { echo MARK413_CONFIRM_BUSY; exit 1; }
d=$(mktemp -d /tmp/rr-saby-marks.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
unset NODE_OPTIONS NODE_PATH NODE_COMPILE_CACHE NODE_V8_COVERAGE
git archive "$rev" package.json src scripts test/saby-mark-413.test.js test/saby-search-transport.test.js | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
export TMPDIR="$d"
echo "MARK413_TESTS_START $rev"
(
  cd "$d"
  for p in scripts/saby-mark-413.mjs src/sabyMark{Controls,Roster,RosterUI}.js; do node --check "$p"; done
  if ! SABY_CATALOG_BROWSER_FIXTURES=1 node --test --test-concurrency=1 --test-reporter=tap test/saby-mark-413.test.js test/saby-search-transport.test.js </dev/null >checks.tap 2>&1; then
    grep -E '^not ok |^  (error|code|location):|Executable doesn.t exist' checks.tap | head -15 || :
    exit 1
  fi
  awk '/^# (tests|pass|fail|skipped|cancelled|todo) / {n[$2]=$3}
    END {
      if(n["tests"]+0!=45 || n["pass"]!=n["tests"] || n["skipped"]+n["fail"]+n["cancelled"]+n["todo"])exit 1
      print "MARK413_TESTS_PASS",n["pass"]
    }' checks.tap
)
pid=$(systemctl show regionalresearch -p MainPID --value)
[[ "$pid" =~ ^[1-9][0-9]+$ ]]
launch=()
if command -v xvfb-run >/dev/null && command -v xauth >/dev/null; then
  launch=(xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp")
fi
if ! "${launch[@]}" node --max-old-space-size=480 "$d/scripts/saby-mark-413.mjs" "$pid" --marks-only \
  </dev/null 2>"$d/runtime.err" | grep --line-buffered '^MARK413_'; then
  echo MARK413_RUN_STOPPED
  exit 1
fi
