#!/usr/bin/env bash
# One fixed 30-company single-visit experiment + exact pinned 187 baseline.
# No production update, no new cohort on retry, no automatic receipt replay.
set -Eeuo pipefail
umask 077
if [ "$#" = 1 ] && [ "$1" = "--help" ]; then
  echo "Usage (root, idle queue, exclusive Saby account): bash $0 <exact tested git SHA>"
  echo "Fixed 30-company single-visit export then matched 187 baseline; no deployment."
  exit 0
fi
test "$#" = 1
REV="$1"
[[ "$REV" =~ ^[a-f0-9]{40}$ ]]
test "$(id -u)" = 0
APP=/opt/regionalresearch
BASE=fcc849f05bfc4089fcdd4775ff34dd72041269e0
CODE=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
RUNROOT=$(dirname -- "$CODE")
test "$(dirname -- "$RUNROOT")" = /var/tmp
[[ "$(basename -- "$RUNROOT")" =~ ^saby-export-190\.[A-Za-z0-9]+$ ]]
test "$CODE" = "$RUNROOT/code"
test "$(stat -c %U "$RUNROOT")" = regionalresearch
exec 8>/run/lock/regionalresearch-saby-export-suite.lock
flock -n 8
verify_production(){
  systemctl is-active --quiet regionalresearch
  systemctl is-active --quiet regionalresearch-saby-xvfb
  test "$(sudo -u regionalresearch git -C "$APP" rev-parse HEAD)" = "$BASE"
  curl -fsS --max-time 5 http://127.0.0.1:10000/health >/dev/null
}
verify_production
test "$(sudo -u regionalresearch git -C "$CODE" rev-parse HEAD)" = "$REV"
test -z "$(sudo -u regionalresearch git -C "$CODE" status --porcelain)"
sudo -u regionalresearch git -C "$CODE" diff --quiet "$BASE" "$REV" -- package.json package-lock.json
PID=$(systemctl show regionalresearch -p MainPID --value)
test "$PID" -gt 1
NODE=$(readlink -f "/proc/$PID/exe")
cd "$CODE"
echo "=== COMPLETE EXPORT OFFLINE REGRESSION ==="
sudo -u regionalresearch "$NODE" --test --test-concurrency=1 test/saby-export-*.test.js
MARKER="$RUNROOT/suite-single-visit-v2.stamp"
if [ ! -e "$MARKER" ]; then
  sudo -u regionalresearch "$NODE" --input-type=module - "$CODE" "$RUNROOT" <<'JS'
import {pathToFileURL} from "node:url";
const [code,root]=process.argv.slice(2);
const {auditCompletedSabyExports}=await import(pathToFileURL(code+"/src/sabyExportCompleted.js"));
console.log("PRIOR_EXPORTS_RECONCILED",JSON.stringify(auditCompletedSabyExports(root).runs));
JS
  STAMP=$(date +%s)
  test ! -e "$RUNROOT/pilot-$STAMP.json"
  test ! -e "$RUNROOT/result-$STAMP"
  sudo -u regionalresearch "$NODE" --input-type=module - "$MARKER" "$STAMP" <<'JS'
import fs from "node:fs";
import path from "node:path";
const [file,stamp]=process.argv.slice(2);
const h=fs.openSync(file,"wx",0o600);
try{fs.writeFileSync(h,stamp+"\n");fs.fsyncSync(h);}finally{fs.closeSync(h);}
const d=fs.openSync(path.dirname(file),"r");try{fs.fsyncSync(d);}finally{fs.closeSync(d);}
JS
fi
test -f "$MARKER"
test ! -L "$MARKER"
test "$(stat -c %U "$MARKER")" = regionalresearch
STAMP=$(cat "$MARKER")
[[ "$STAMP" =~ ^[0-9]{9,12}$ ]]
PLAN="$RUNROOT/pilot-$STAMP.json"
CANDIDATE="$RUNROOT/result-$STAMP"
BASELINE="$RUNROOT/baseline-$STAMP"
echo "SINGLE_VISIT_RUN_STAMP=$STAMP"
if [ ! -e "$CANDIDATE" ]; then
  test ! -e "$PLAN"
  RC=0
  bash "$CODE/scripts/saby-export-vps-test.sh" "$REV" "--single-visit-batch=$STAMP" || RC=$?
  verify_production
  if [ "$RC" != 0 ]; then
    echo "SINGLE_VISIT_CANDIDATE_STOPPED=$RC"
    exit "$RC"
  fi
fi
# Verify every receipt and sidecar, including the uninterrupted timing
# requirement, before stopping production for the independent baseline.
sudo -u regionalresearch "$NODE" "$CODE/scripts/saby-export-benchmark.js" --verify-only \
  --candidate="$CANDIDATE" --pilot="$PLAN" --out="$BASELINE" --code-root="$APP"
if [ ! -e "$BASELINE" ]; then
  RC=0
  bash "$CODE/scripts/saby-export-vps-test.sh" "$REV" "--benchmark-base=$STAMP" || RC=$?
  verify_production
  if [ "$RC" != 0 ] && [ "$RC" != 2 ]; then exit "$RC"; fi
fi
# Recompute the final comparison from immutable private files. A quality
# or speed failure exits 2 and is not a request to repeat either phase.
verify_production
sudo -u regionalresearch "$NODE" "$CODE/scripts/saby-export-benchmark.js" --verify-existing \
  --candidate="$CANDIDATE" --pilot="$PLAN" --out="$BASELINE" --code-root="$APP"
