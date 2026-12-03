#!/usr/bin/env bash
# One fixed 30-company single-visit experiment + exact pinned 187 baseline.
# No production update, no new cohort on retry, no automatic receipt replay.
set -Eeuo pipefail
umask 077
if [ "$#" = 1 ] && [ "$1" = "--help" ]; then
  echo "Usage (root, idle queue, exclusive Saby account): bash $0 <exact tested git SHA> [--optimized|--overlap]"
  echo "Fixed 30-company single-visit export then matched 187 baseline; no deployment."
  echo "--optimized: new fixed size-balanced cohort; first validate historical replay without new exports."
  echo "--overlap: new fixed size-balanced cohort, two-page read-only lookahead; one receipt at a time."
  exit 0
fi
test "$#" = 1 || { test "$#" = 2 && { test "$2" = "--optimized" || test "$2" = "--overlap"; }; }
OPTIMIZED=0
OVERLAP=0
if [ "$#" = 2 ]; then OPTIMIZED=1; if [ "$2" = "--overlap" ]; then OVERLAP=1; fi; fi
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
BATCH_MODE=--single-visit-batch
if [ "$OPTIMIZED" = 1 ]; then
  # The completed first cohort remains immutable. Never delete or
  # recycle its marker to permit an additional Save on those owners.
  OLD="$MARKER"
  test -f "$OLD"
  test ! -L "$OLD"
  test "$(stat -c %U "$OLD")" = regionalresearch
  OLD_STAMP=$(cat "$OLD")
  [[ "$OLD_STAMP" =~ ^[0-9]{9,12}$ ]]
  echo "=== HISTORICAL REPLAY (NO NEW EXPORTS) ==="
  sudo -u regionalresearch "$NODE" "$CODE/scripts/saby-export-replay-audit.js" --runroot="$RUNROOT" --stamp="$OLD_STAMP"
  MARKER="$RUNROOT/suite-single-visit-size-v1.stamp"
  BATCH_MODE=--single-visit-size-batch
  if [ "$OVERLAP" = 1 ]; then
    MARKER="$RUNROOT/suite-single-visit-overlap-v1.stamp"
    BATCH_MODE=--single-visit-overlap-batch
  fi
fi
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
if [ "$OPTIMIZED" = 1 ]; then
  test "$STAMP" != "$OLD_STAMP"
  echo "SINGLE_VISIT_SIZE_BALANCED=1"
fi
if [ ! -e "$CANDIDATE" ]; then
  test ! -e "$PLAN"
  RC=0
  bash "$CODE/scripts/saby-export-vps-test.sh" "$REV" "$BATCH_MODE=$STAMP" || RC=$?
  verify_production
  if [ "$RC" != 0 ]; then
    echo "SINGLE_VISIT_CANDIDATE_STOPPED=$RC"
    exit "$RC"
  fi
fi
if [ "$OPTIMIZED" = 1 ]; then
  sudo -u regionalresearch "$NODE" --input-type=module - "$CODE" "$PLAN" <<'JS'
import {pathToFileURL} from "node:url";
const [code,file]=process.argv.slice(2);
const {readSabyResumeFile}=await import(pathToFileURL(code+"/src/sabyExportResume.js"));
const {describeSabySizePilot}=await import(pathToFileURL(code+"/src/sabyExportSizePilot.js"));
const description=describeSabySizePilot(readSabyResumeFile(file).value);
if(!description.suitable)throw Error("SABY_EXPORT_SIZE_NO_SUITABLE_PLAN");
console.log("SIZE_COHORT_VERIFIED",JSON.stringify(description));
JS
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
