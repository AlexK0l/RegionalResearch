#!/usr/bin/env bash
# Run only from a pinned, isolated archive. No checkout or deployment.
set -Eeuo pipefail
umask 077
cd /opt/regionalresearch
trap 'rc=$?; echo "COLLISION_LAUNCH_ERROR line=$LINENO status=$rc"; exit "$rc"' ERR
[[ "$(id -un)" == regionalresearch && "$#" == 2 && ( "$2" == --inspect-skips || "$2" == --inspect-heads ) ]]
rev=$1
base=828a227177dc20a0821c3d51ca8202cefeace660
[[ "$rev" =~ ^[0-9a-f]{40}$ && "$(git rev-parse "$rev^{commit}")" == "$rev" ]]
[[ "$(git rev-parse "$rev^")" == "$base" ]]
expected=(scripts/saby-collision-auth.mjs scripts/saby-collision-heads.mjs scripts/saby-mark-collisions-vps.sh scripts/saby-mark-collisions.mjs src/sabyAuth.js src/sabyAuthNavigation.js test/saby-collision-auth.test.js test/saby-collision-heads.test.js test/saby-head-office.test.js)
[[ "$(git diff --name-only "$base" "$rev" | LC_ALL=C sort)" == "$(printf '%s\n' "${expected[@]}" | LC_ALL=C sort)" ]]
test -d node_modules/playwright
test -d node_modules/xlsx
test -r .env
exec 8<data/.saby-ryazan-cold-20261217.lock
flock -n 8 || { echo COLLISION_BUSY; exit 1; }
exec 9<data/.saby-cold-confirm-20261217.lock
flock -n 9 || { echo COLLISION_CONFIRM_BUSY; exit 1; }
d=$(mktemp -d /tmp/rr-saby-marks.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
unset NODE_OPTIONS NODE_PATH NODE_COMPILE_CACHE NODE_V8_COVERAGE
# Read the previous unit's journal once. No account data in the repository.
head -c 4194305 > "$d/previous.log"
[[ -s "$d/previous.log" && "$(stat -c %s "$d/previous.log")" -le 4194304 ]]
tests=(test/saby-{mark-collisions,mark-413,search-transport,head-office,collision-search,auth,collision-auth,collision-heads}.test.js)
git archive "$rev" package.json .gitignore .env.example src scripts "${tests[@]}" | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
export TMPDIR="$d"
echo "COLLISION_TESTS_START $rev"
(
  cd "$d"
  for p in scripts/saby-mark-{413,collisions}.mjs scripts/saby-collision-{search,auth,heads}.mjs src/saby{Auth,AuthNavigation,MarkCollisions,HeadOffice}.js; do node --check "$p"; done
  if ! SABY_CATALOG_BROWSER_FIXTURES=1 node --test --test-concurrency=1 --test-reporter=tap "${tests[@]}" </dev/null >checks.tap 2>&1; then
    grep -E '^not ok |^  (error|code|location):|Executable doesn.t exist' checks.tap | head -15 || :
    exit 1
  fi
  awk '/^# (tests|pass|fail|skipped|cancelled|todo) / {n[$2]=$3}
    END {
      if(n["tests"]+0!=254 || n["pass"]!=n["tests"] || n["skipped"]+n["fail"]+n["cancelled"]+n["todo"])exit 1
      print "COLLISION_TESTS_PASS",n["pass"]
    }' checks.tap
)
pid=$(systemctl show regionalresearch -p MainPID --value)
[[ "$pid" =~ ^[1-9][0-9]+$ ]]
launch=()
if command -v xvfb-run >/dev/null && command -v xauth >/dev/null; then
  launch=(xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp")
fi
if ! "${launch[@]}" node --max-old-space-size=480 "$d/scripts/saby-mark-collisions.mjs" "$pid" "$2" \
  <"$d/previous.log" 2>"$d/runtime.err" | grep --line-buffered '^COLLISION_'; then
  echo COLLISION_RUN_STOPPED
  exit 1
fi
