#!/usr/bin/env bash
# Read from git show. Run as the service user only after the two isolated
# units are finished. No checkout, application API, .env, profile or launch.
set -Eeuo pipefail
umask 077
cd /opt/regionalresearch
rev=${1:?expected a full SHA}
[[ $(id -un) == regionalresearch && $rev =~ ^[0-9a-f]{40}$ ]]
[[ $(git rev-parse --verify "$rev^{commit}") == "$rev" ]]
for unit in rr-saby-cold-20261217 rr-saby-confirm-20261217; do
  state=$(systemctl show "$unit.service" --property=ActiveState --value)
  case "$state" in
    inactive|failed) ;;
    *) echo "OFFLINE_BUSY $unit $state"; exit 1 ;;
  esac
done
test -d node_modules/xlsx
test -d node_modules/playwright
d=$(mktemp -d /tmp/rr-saby-offline.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
git archive "$rev" | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
cd "$d"
export SABY_CATALOG_BROWSER_FIXTURES=1
unset NODE_OPTIONS
run_suite(){
  local group="$1" minimum="$2"
  shift 2
  echo "OFFLINE_START $group"
  if ! node --test --test-concurrency=1 --test-reporter=tap "$@" > "$group.tap" 2>&1; then
    echo "OFFLINE_FAILED $group"
    grep -E '^not ok |^  (error|code|location):|Executable doesn.t exist' "$group.tap" | head -40 || :
    exit 1
  fi
  awk -v group="$group" -v minimum="$minimum" '
    /^# (tests|pass|fail|skipped|cancelled|todo) / {n[$2]=$3}
    END {
      if(n["tests"]+0<minimum || n["tests"]!=n["pass"] || n["skipped"]+n["fail"]+n["cancelled"]+n["todo"]) {
        print "OFFLINE_INCOMPLETE",group,n["tests"],n["pass"]; exit 1
      }
      print "OFFLINE_PASS",group,n["pass"]
    }' "$group.tap"
}
run_suite selection 4 --test-name-pattern='^browser: (operator sequence|two independent mark-all rows)' test/saby-bulk-catalog-browser.test.js
run_suite checks 438 \
  test/saby-{performance,catalog-navigation,bulk-catalog-ui,bulk-catalog-acquisition,bulk-catalog-runtime,direct-search-catalog,search,search-transport,financials,export-visible-ui,catalog-link-resolver,search-state}.test.js \
  test/saby-{cold-timing,cold-baseline,cold-confirm,ryazan-cold,profile-audit,card-readiness,export-atomic-snapshot,export-dialog-browser,export-owner-recovery,export-pipeline,export-serial-adapter,export-workbook}.test.js \
  test/saby-{public-identity-fallback,report-name-check,stage12-owner-window,company-registry,review-navigation,name-sources,public-registered-identity,only-continuation,contact-first,inn-recovery-stage,export-pilot,identity-audit}.test.js \
  tests/wip-saby-restored-notifications.test.mjs
echo "OFFLINE_OK $rev NO_DEPLOY NO_JOB_STARTED"
