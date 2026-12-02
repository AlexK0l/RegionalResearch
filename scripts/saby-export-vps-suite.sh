#!/usr/bin/env bash
# One explicitly authorized suite, no production deployment. Each live
# phase uses the existing checked launcher and restores production before
# the next phase. An unresolved external action is a hard stop, not a
# reason to repeat an export. Rerunning preserves the same batch stamp.
set -Eeuo pipefail
umask 077
if [ "$#" = 1 ] && [ "$1" = "--help" ]; then
  echo "Usage (root, idle queue, exclusive Saby account): bash $0 <exact tested git SHA> --resume=ORIGINAL_RUN_STAMP"
  echo "Resume original pilot; fixed 30-company isolated batch; targeted read-only 187 gap repair; no deployment."
  exit 0
fi
test "$#" = 2
REV="$1"
[[ "$REV" =~ ^[a-f0-9]{40}$ ]]
[[ "$2" =~ ^--resume=([0-9]{9,12})$ ]]
ORIGINAL="${BASH_REMATCH[1]}"
test "$(id -u)" = 0
APP=/opt/regionalresearch
BASE=fcc849f05bfc4089fcdd4775ff34dd72041269e0
CODE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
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

# A small read-only check, no browser action, no content output.
run_state(){
  sudo -u regionalresearch "$NODE" --input-type=module - "$CODE" "$1" <<'JS'
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
const [code,dir]=process.argv.slice(2);
const {readSabyResumeFile}=await import(pathToFileURL(code+"/src/sabyExportResume.js"));
if(!fs.existsSync(dir)){console.log("new");process.exit(0);}
if(!fs.lstatSync(dir).isDirectory()||!fs.existsSync(path.join(dir,"report.json")))throw Error("SUITE_PARTIAL_RUN");
const r=readSabyResumeFile(path.join(dir,"report.json")).value;
if(r.version!==1)throw Error("SUITE_REPORT_VERSION");
console.log(r.stopped===null?"terminal":"stopped");
JS
}
audit_prior(){
  sudo -u regionalresearch "$NODE" --input-type=module - "$CODE" "$RUNROOT" <<'JS'
import {pathToFileURL} from "node:url";
const [code,root]=process.argv.slice(2);
const {auditCompletedSabyExports}=await import(pathToFileURL(code+"/src/sabyExportCompleted.js"));
const x=auditCompletedSabyExports(root);
console.log("PRIOR_EXPORTS_RECONCILED",JSON.stringify(x.runs));
JS
}
launch(){
  local rc=0
  bash "$CODE/scripts/saby-export-vps-test.sh" "$REV" "$1" || rc=$?
  verify_production
  # Exit 2 includes ordinary incomplete/quality-negative diagnostics.
  # The separate durable audit, not the exit code, authorizes next phase.
  if [ "$rc" != 0 ] && [ "$rc" != 2 ]; then
    echo "SUITE_PHASE_FAILED $rc"
    exit "$rc"
  fi
}
MARKER="$RUNROOT/suite-$ORIGINAL.stamp"
ORIGINAL_DIR="$RUNROOT/result-$ORIGINAL"
test -d "$ORIGINAL_DIR"
STATE=$(run_state "$ORIGINAL_DIR")
if [ "$STATE" != terminal ]; then
  test ! -e "$MARKER"
  echo "=== PHASE 1: COMPLETE ORIGINAL PILOT WITHOUT REPLAY ==="
  launch "--resume-pilot-clean=$ORIGINAL"
  if [ "$(run_state "$ORIGINAL_DIR")" != terminal ]; then
    echo "SUITE_BLOCKED_ORIGINAL_NOT_TERMINAL"
    exit 2
  fi
fi
if [ ! -e "$MARKER" ]; then
  audit_prior
  BATCH=$(date +%s)
  test ! -e "$RUNROOT/pilot-$BATCH.json"
  test ! -e "$RUNROOT/result-$BATCH"
  # Exclusive creation; no new stamp on a resumed suite.
  sudo -u regionalresearch "$NODE" --input-type=module - "$MARKER" "$BATCH" <<'JS'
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
BATCH=$(cat "$MARKER")
[[ "$BATCH" =~ ^[0-9]{9,12}$ ]]
test "$BATCH" != "$ORIGINAL"
CANDIDATE="$RUNROOT/result-$BATCH"
STATE=$(run_state "$CANDIDATE")
REPAIR="$RUNROOT/repair-$BATCH"
echo "=== PHASE 2: FIXED 30-COMPANY SPREADSHEET-FIRST EXPORT ==="
if [ -e "$REPAIR" ]; then
  # A repair report is bound to the exact export report hash. Do not
  # mutate the export phase or repeat card visits on rerun.
  test -f "$REPAIR/report.json"
elif [ "$STATE" = new ]; then
  audit_prior
  test ! -e "$RUNROOT/pilot-$BATCH.json"
  launch "--pilot-batch=$BATCH"
elif [ "$STATE" = stopped ]; then
  launch "--resume-pilot-clean=$BATCH"
fi
echo "=== PHASE 3: READ-ONLY TARGETED CARD REPAIR (187) ==="
# The launcher checks terminal receipts OR a proven pre-reservation
# stop. Unknown/pending/uncertain receipts still prevent all new work.
# No full baseline replay of a mixed-strategy cohort.
if [ ! -e "$REPAIR" ]; then
  launch "--gap-repair=$BATCH"
fi
test -f "$REPAIR/report.json"
verify_production
echo "=== SPREADSHEET-FIRST DIAGNOSTIC RESULT ==="
sudo -u regionalresearch "$NODE" --input-type=module - "$CODE" "$RUNROOT/pilot-$BATCH.json" "$CANDIDATE/report.json" "$CANDIDATE/ledger.json" "$REPAIR/report.json" <<'JS'
import {pathToFileURL} from "node:url";
const [code,plan,exportReport,exportLedger,repairReport]=process.argv.slice(2);
const {readSabyResumeFile}=await import(pathToFileURL(code+"/src/sabyExportResume.js"));
const p=readSabyResumeFile(plan),e=readSabyResumeFile(exportReport),r=readSabyResumeFile(repairReport).value;
if(r.version!==1||r.companies!==30||r.pilot_sha256!==p.sha||e.value.pilot_sha256!==p.sha||
  r.candidate_commit!==e.value.commit||r.export_report_sha256!==e.sha||
  r.export_ledger_sha256!==readSabyResumeFile(exportLedger).sha||!/^[a-f0-9]{40}$/.test(r.repair_commit||"")||
  r.status!==(r.complete?"diagnostic_complete":"diagnostic_incomplete")||typeof r.complete!=="boolean"||
  r.base_commit!=="fcc849f05bfc4089fcdd4775ff34dd72041269e0"||r.new_exports!==0||
  r.production_sqlite_writes!==0||r.openai_requests!==0||r.acceptance_pass!==false)throw Error("SUITE_REPAIR_REPORT_MISMATCH");
console.log("[SABY_EXPORT_SUITE_DIAGNOSTIC] "+JSON.stringify(r));
// Complete diagnostic and passed acceptance are different states.
if(!r.complete)process.exitCode=2;
JS
