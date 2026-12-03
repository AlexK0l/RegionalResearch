#!/usr/bin/env bash
# Explicit operator-run two-company smoke from an existing isolated PR190
# worktree. No production checkout updates, package installs or DB writes.
# Original smoke rejects any prior ledger; pilot verifies all prior parsed
# receipts and excludes them. Never replay a reserved/uncertain receipt.
set -Eeuo pipefail
umask 077

APP=/opt/regionalresearch
BASE=fcc849f05bfc4089fcdd4775ff34dd72041269e0
REV="${1:-}"

if [ "$REV" = "--help" ]; then
  echo "Usage (root, idle queue, exclusive Saby account): bash $0 <exact tested git SHA> [--pilot|--resume-pilot=RUN_STAMP|--resume-pilot-clean=RUN_STAMP|--resume-pilot-file=RUN_STAMP SHA256|--pilot-batch=RUN_STAMP|--benchmark-base=RUN_STAMP|--stopped-card-continuation=RUN_STAMP|--operator-large-fleet=RUN_STAMP INN SHA256|--workbook-region=REGION|--gap-repair=RUN_STAMP|--gap-repair-owner=RUN_STAMP|--single-visit-batch=RUN_STAMP|--single-visit-size-batch=RUN_STAMP|--single-visit-overlap-batch=RUN_STAMP|--resume-single-visit=RUN_STAMP]"
  exit 0
fi
PILOT=0
RESUME=""
ISOLATED=0
OPERATOR_SHA=""
BATCH=""
BASELINE=""
REPAIR=""
HANDOFF=0
INLINE=0
SIZED=0
OVERLAP=0
STOPPED_CARD=""
LARGE_FLEET=""
LARGE_INN=""
LARGE_SHA=""
WORKBOOK_REGION=""
case "$#" in
  1) ;;
  2)
    case "$2" in
      --pilot) PILOT=1 ;;
      --pilot-batch=*) PILOT=1; ISOLATED=1; BATCH="${2#--pilot-batch=}"; [[ "$BATCH" =~ ^[0-9]{9,12}$ ]] ;;
      --single-visit-overlap-batch=*) PILOT=1; ISOLATED=1; INLINE=1; SIZED=1; OVERLAP=1; BATCH="${2#--single-visit-overlap-batch=}"; [[ "$BATCH" =~ ^[0-9]{9,12}$ ]] ;;
      --single-visit-size-batch=*) PILOT=1; ISOLATED=1; INLINE=1; SIZED=1; BATCH="${2#--single-visit-size-batch=}"; [[ "$BATCH" =~ ^[0-9]{9,12}$ ]] ;;
      --single-visit-batch=*) PILOT=1; ISOLATED=1; INLINE=1; BATCH="${2#--single-visit-batch=}"; [[ "$BATCH" =~ ^[0-9]{9,12}$ ]] ;;
      --workbook-region=*) PILOT=1; WORKBOOK_REGION="${2#--workbook-region=}"; test -n "$WORKBOOK_REGION" ;;
      --stopped-card-continuation=*) PILOT=1; STOPPED_CARD="${2#--stopped-card-continuation=}"; [[ "$STOPPED_CARD" =~ ^[0-9]{9,12}$ ]] ;;
      --benchmark-base=*) PILOT=1; BASELINE="${2#--benchmark-base=}"; [[ "$BASELINE" =~ ^[0-9]{9,12}$ ]] ;;
      --gap-repair=*) PILOT=1; REPAIR="${2#--gap-repair=}"; [[ "$REPAIR" =~ ^[0-9]{9,12}$ ]] ;;
      --gap-repair-owner=*) PILOT=1; HANDOFF=1; REPAIR="${2#--gap-repair-owner=}"; [[ "$REPAIR" =~ ^[0-9]{9,12}$ ]] ;;
      --resume-single-visit=*) PILOT=1; ISOLATED=1; INLINE=1; RESUME="${2#--resume-single-visit=}"; [[ "$RESUME" =~ ^[0-9]{9,12}$ ]] ;;
      --resume-pilot=*) PILOT=1; RESUME="${2#--resume-pilot=}"; [[ "$RESUME" =~ ^[0-9]{9,12}$ ]] ;;
      --resume-pilot-clean=*) PILOT=1; ISOLATED=1; RESUME="${2#--resume-pilot-clean=}"; [[ "$RESUME" =~ ^[0-9]{9,12}$ ]] ;;
      *) exit 2 ;;
    esac ;;
  3)
    [[ "$2" = --resume-pilot-file=* ]]
    PILOT=1; ISOLATED=1
    RESUME="${2#--resume-pilot-file=}"
    [[ "$RESUME" =~ ^[0-9]{9,12}$ ]]
    OPERATOR_SHA="$3"
    [[ "$OPERATOR_SHA" =~ ^[a-f0-9]{64}$ ]]
    ;;
  4)
    [[ "$2" = --operator-large-fleet=* ]]
    PILOT=1
    LARGE_FLEET="${2#--operator-large-fleet=}"
    LARGE_INN="$3"; LARGE_SHA="$4"
    [[ "$LARGE_FLEET" =~ ^[0-9]{9,12}$ && "$LARGE_INN" =~ ^[0-9]{10}$ && "$LARGE_SHA" =~ ^[a-f0-9]{64}$ ]]
    ;;
  *) exit 2 ;;
esac
[[ "$REV" =~ ^[a-f0-9]{40}$ ]]
test "$(id -u)" = 0

CODE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
RUNROOT=$(dirname -- "$CODE")
test "$(dirname -- "$RUNROOT")" = /var/tmp
[[ "$(basename -- "$RUNROOT")" =~ ^saby-export-190\.[A-Za-z0-9]+$ ]]
test "$CODE" = "$RUNROOT/code"
test "$(stat -c %U "$RUNROOT")" = regionalresearch

exec 9>/run/lock/regionalresearch-saby-export-190.lock
flock -n 9

cd "$APP"
echo "=== PRECHECK ==="
systemctl is-active --quiet regionalresearch
systemctl is-active --quiet regionalresearch-saby-xvfb
test "$(sudo -u regionalresearch git rev-parse HEAD)" = "$BASE"
test "$(sudo -u regionalresearch git -C "$CODE" rev-parse HEAD)" = "$REV"
test -z "$(sudo -u regionalresearch git -C "$CODE" status --porcelain)"
sudo -u regionalresearch git diff --quiet "$BASE" "$REV" -- package.json package-lock.json
if [ "$PILOT" = 0 ] && [ -n "$(find "$RUNROOT" -maxdepth 2 -name ledger.json -print -quit)" ]; then
  echo "PRIOR_LEDGER_EXISTS_RECONCILE_FIRST"
  exit 2
fi
sudo -u regionalresearch test -w "$RUNROOT"
test -d "$CODE/node_modules"

STAMP=${BATCH:-$(date +%s)}
OUT="$RUNROOT/result-$STAMP"
UNIT="regionalresearch-saby-export-$STAMP"
if [ -n "$WORKBOOK_REGION" ]; then
  OUT="$RUNROOT/result-workbook-region-$STAMP"
  test ! -e "$OUT"
elif [ -n "$STOPPED_CARD" ]; then
  OUT="$RUNROOT/card-continuation-$STOPPED_CARD"
  test ! -e "$OUT"
elif [ -n "$LARGE_FLEET" ]; then
  OUT="$RUNROOT/operator-fleet-$LARGE_FLEET-$LARGE_INN"
  test ! -e "$OUT"
elif [ -n "$REPAIR" ]; then
  if [ "$HANDOFF" = 1 ]; then OUT="$RUNROOT/repair-owner-$REPAIR"; else OUT="$RUNROOT/repair-$REPAIR"; fi
  test ! -e "$OUT"
elif [ -n "$BASELINE" ]; then
  OUT="$RUNROOT/baseline-$BASELINE"
  test ! -e "$OUT"
elif [ -n "$RESUME" ]; then
  OUT="$RUNROOT/result-$RESUME"
  test -d "$OUT"
else
  test ! -e "$OUT"
fi
test ! -e "$RUNROOT/smoke-$STAMP.log"

PID=$(systemctl show regionalresearch -p MainPID --value)
test "$PID" -gt 1
NODE=$(readlink -f "/proc/$PID/exe")
test -x "$NODE"

echo "=== BROWSER ENVIRONMENT ==="
mapfile -t BENV < <(
  python3 - "$PID" <<'PY'
import sys
with open("/proc/"+sys.argv[1]+"/environ","rb") as f:
    env=dict(x.split(b"=",1) for x in f.read().split(b"\0") if b"=" in x)
for key in ["HOME","DISPLAY","PLAYWRIGHT_BROWSERS_PATH","XDG_CONFIG_HOME","XDG_CACHE_HOME"]:
    value=env.get(key.encode(),b"").decode()
    if not value or "\n" in value or "\r" in value:
        raise SystemExit("MISSING_ENV_"+key)
    print("--setenv="+key+"="+value)
PY
)
test "${#BENV[@]}" = 5

PROFILE=$(sudo -u regionalresearch "$NODE" --env-file="$APP/.env" --input-type=module -e '
import path from "node:path";
console.log(path.resolve(process.env.SABY_PROFILE_DIR || "data/saby-profile"));
')
test -d "$PROFILE"
sudo -u regionalresearch test -w "$PROFILE"
for entry in "${BENV[@]}"; do
  case "$entry" in
    --setenv=PLAYWRIGHT_BROWSERS_PATH=*) test -d "${entry#--setenv=PLAYWRIGHT_BROWSERS_PATH=}" ;;
    --setenv=XDG_CONFIG_HOME=*) sudo -u regionalresearch test -w "${entry#--setenv=XDG_CONFIG_HOME=}" ;;
    --setenv=XDG_CACHE_HOME=*) sudo -u regionalresearch test -w "${entry#--setenv=XDG_CACHE_HOME=}" ;;
    --setenv=DISPLAY=*) sudo -u regionalresearch env "DISPLAY=${entry#--setenv=DISPLAY=}" xdpyinfo >/dev/null ;;
  esac
done
echo "BROWSER_ENVIRONMENT_OK"

check_queue() {
echo "=== QUEUE CHECK ==="
"$NODE" --env-file="$APP/.env" --input-type=module <<'JS'
const r=await fetch("http://127.0.0.1:10000/api/jobs",{
  headers:{Authorization:"Bearer "+process.env.API_ACCESS_TOKEN},
  signal:AbortSignal.timeout(10000)
});
if(!r.ok)throw Error("QUEUE_HTTP_"+r.status);
const d=await r.json();
if(!Array.isArray(d.jobs)||!Number.isInteger(d.queue?.active)||!Number.isInteger(d.queue?.pending))
  throw Error("QUEUE_FORMAT");
const busy=d.jobs.filter(j=>!["completed","failed","cancelled","interrupted"].includes(j.state));
console.log("QUEUE_TOTAL",d.jobs.length);
console.log("QUEUE_BUSY",busy.length);
console.log("QUEUE_ACTIVE",d.queue.active,"QUEUE_PENDING",d.queue.pending);
if(busy.length||d.queue.active!==0||d.queue.pending!==0)process.exit(1);
JS
}
check_queue

PILOT_ARGS=()
RUNTIME=480
RUNNER="$CODE/scripts/saby-export-live-smoke.js"
if [ -n "$WORKBOOK_REGION" ]; then
  RUNNER="$CODE/scripts/saby-workbook-region.js"
  PILOT_ARGS=(--region="$WORKBOOK_REGION")
  PREPARED=$(sudo -u regionalresearch "$NODE" "$RUNNER" --verify-only --expected-sha="$REV" --out="$OUT" "${PILOT_ARGS[@]}")
  printf '%s\n' "$PREPARED"
  INPUT_HASHES=$(printf '%s\n' "$PREPARED" | "$NODE" --input-type=module -e '
    const s=(await import("node:fs")).readFileSync(0,"utf8").split(/\r?\n/).find(l=>l.startsWith("[SABY_WORKBOOK_REGION_PLAN] "));
    const x=JSON.parse(s.slice(s.indexOf(" ")+1));if(![x.source_sha256,x.input_sha256].every(h=>/^[a-f0-9]{64}$/.test(h)))process.exit(2);console.log(x.source_sha256+" "+x.input_sha256);
  ')
  read -r SOURCE_SHA INPUT_SHA <<< "$INPUT_HASHES"
  [[ "$SOURCE_SHA" =~ ^[a-f0-9]{64}$ && "$INPUT_SHA" =~ ^[a-f0-9]{64}$ ]]
  PILOT_ARGS+=(--source-sha256="$SOURCE_SHA" --input-sha256="$INPUT_SHA")
  RUNTIME=28800
elif [ -n "$STOPPED_CARD" ]; then
  RUNNER="$CODE/scripts/saby-stopped-card-continuation.js"
  PILOT_ARGS=(--candidate="$RUNROOT/result-$STOPPED_CARD" --pilot="$RUNROOT/pilot-$STOPPED_CARD.json" --code-root="$APP")
  sudo -u regionalresearch "$NODE" "$RUNNER" --verify-only --expected-sha="$REV" --out="$OUT" "${PILOT_ARGS[@]}"
  RUNTIME=7200
elif [ -n "$LARGE_FLEET" ]; then
  RUNNER="$CODE/scripts/saby-operator-large-fleet.js"
  PILOT_ARGS=(--runroot="$RUNROOT" --stamp="$LARGE_FLEET" --inn="$LARGE_INN" --sha256="$LARGE_SHA" --code-root="$APP")
  sudo -u regionalresearch "$NODE" "$RUNNER" --verify-only --expected-sha="$REV" --out="$OUT" "${PILOT_ARGS[@]}"
  RUNTIME=1200
elif [ -n "$REPAIR" ]; then
  RUNNER="$CODE/scripts/saby-export-benchmark.js"
  PILOT_ARGS=(--repair-gaps --candidate="$RUNROOT/result-$REPAIR" --pilot="$RUNROOT/pilot-$REPAIR.json" --code-root="$APP")
  if [ "$HANDOFF" = 1 ]; then PILOT_ARGS+=(--repair-owner-handoff); fi
  if [ "$HANDOFF" = 1 ]; then
    # The pure audit takes place while production is running. If every
    # legacy conflict is real/unknown, or no retry is needed, do not stop
    # the service, authenticate or make another Saby visit.
    HANDOFF_PLAN=$(sudo -u regionalresearch "$NODE" "$RUNNER" --verify-only --out="$OUT" "${PILOT_ARGS[@]}")
    printf '%s\n' "$HANDOFF_PLAN"
    RETRIES=$(printf '%s\n' "$HANDOFF_PLAN" | "$NODE" --input-type=module -e '
      const s=(await import("node:fs")).readFileSync(0,"utf8").trim();
      const prefix="[SABY_EXPORT_GAP_PLAN] ";
      if(!s.startsWith(prefix))throw Error("HANDOFF_PLAN_FORMAT");
      const p=JSON.parse(s.slice(prefix.length));
      if(!Number.isInteger(p.targeted_card_visits)||p.targeted_card_visits<0||p.targeted_card_visits>30||
        p.new_exports!==0||!Array.isArray(p.retry_inns)||p.retry_inns.length!==p.targeted_card_visits)
        throw Error("HANDOFF_PLAN_FORMAT");
      console.log(p.targeted_card_visits);
    ')
    if [ "$RETRIES" = 0 ]; then
      echo "HANDOFF_NO_SAFE_RETRIES_PRODUCTION_UNCHANGED"
      exit 0
    fi
  else
    sudo -u regionalresearch "$NODE" "$RUNNER" --verify-only --out="$OUT" "${PILOT_ARGS[@]}"
  fi
  RUNTIME=7200
elif [ -n "$BASELINE" ]; then
  RUNNER="$CODE/scripts/saby-export-benchmark.js"
  PILOT_ARGS=(--candidate="$RUNROOT/result-$BASELINE" --pilot="$RUNROOT/pilot-$BASELINE.json" --code-root="$APP")
  sudo -u regionalresearch "$NODE" "$RUNNER" --verify-only --out="$OUT" "${PILOT_ARGS[@]}"
  RUNTIME=7200
elif [ -n "$RESUME" ]; then
  echo "=== VERIFY EXISTING PILOT AND DURABLE RECEIPTS ==="
  PLAN="$RUNROOT/pilot-$RESUME.json"
  CHECK_ARGS=(--run="$OUT" --pilot="$PLAN")
  if [ "$INLINE" = 1 ]; then CHECK_ARGS+=(--inline); fi
  sudo -u regionalresearch "$NODE" --max-old-space-size=512 "$CODE/scripts/saby-export-resume-check.js" "${CHECK_ARGS[@]}"
  PILOT_ARGS=(--pilot-file="$PLAN" --resume-existing --resume-stamp="$STAMP")
  if [ "$INLINE" = 1 ]; then PILOT_ARGS+=(--single-visit-gaps); fi
  if [ "$ISOLATED" = 1 ]; then
    echo "ISOLATED_PROFILE_OPT_IN_NORMAL_LOGIN"
    PILOT_ARGS+=(--isolated-profile)
  fi
  if [ -n "$OPERATOR_SHA" ]; then
    # Derive the exact pending INN from the validated original plan,
    # never from a filename or arbitrary shell input.
    OPERATOR_INN=$(sudo -u regionalresearch "$NODE" --input-type=module - "$CODE" "$OUT" "$PLAN" <<'JS'
import {pathToFileURL} from "node:url";
const [code,out,plan]=process.argv.slice(2);
const {loadSabyExportResume}=await import(pathToFileURL(code+"/src/sabyExportResume.js"));
const r=loadSabyExportResume(out,plan);
console.log(r.ticket.owner.inn);
JS
)
    [[ "$OPERATOR_INN" =~ ^[0-9]{10}$ ]]
    OPERATOR_FILE="$RUNROOT/operator-$OPERATOR_INN.xlsx"
    test -f "$OPERATOR_FILE"
    sudo -u regionalresearch "$NODE" --input-type=module - "$CODE" "$OUT" "$PLAN" "$RUNROOT" "$OPERATOR_FILE" "$OPERATOR_SHA" <<'JS'
import {pathToFileURL} from "node:url";
const [code,out,plan,root,file,expectedSha256]=process.argv.slice(2);
const {loadSabyExportResume}=await import(pathToFileURL(code+"/src/sabyExportResume.js"));
const {readSabyOperatorFile}=await import(pathToFileURL(code+"/src/sabyExportOperatorFile.js"));
try{
  const {ticket}=loadSabyExportResume(out,plan);
  const x=await readSabyOperatorFile({file,root,expectedSha256,ticket,confirmed:true});
  console.log("OPERATOR_WORKBOOK_VERIFIED",ticket.owner.inn,x.expected_sha256);
}catch(error){
  console.error("OPERATOR_WORKBOOK_REJECTED",/^SABY_EXPORT_[A-Z_]+$/.test(error?.message||"")?error.message:"REDACTED_FAILURE");
  process.exitCode=2;
}
JS
    PILOT_ARGS+=(--operator-confirm-existing --operator-file="$OPERATOR_FILE" --operator-sha256="$OPERATOR_SHA")
  fi
  RUNTIME=5400
elif [ "$PILOT" = 1 ]; then
  echo "=== READ-ONLY PILOT PLAN ==="
  PLAN="$RUNROOT/pilot-$STAMP.json"
  REGION="Республика Карелия"
  SIZE_ARGS=()
  if [ "$SIZED" = 1 ]; then REGION=auto; SIZE_ARGS=(--size-balanced); fi
  if [ "$OVERLAP" = 1 ]; then SIZE_ARGS+=(--reuse-navigation); fi
  sudo -u regionalresearch "$NODE" --max-old-space-size=512 "$CODE/scripts/saby-export-pilot-plan.js" \
    --runroot="$RUNROOT" \
    --db="$APP/data/checkpoints.sqlite" \
    --region="$REGION" \
    --out="$PLAN" --limit="$([ -n "$BATCH" ] && echo 30 || echo 8)" "${SIZE_ARGS[@]}"
  if [ "$SIZED" = 1 ]; then
    sudo -u regionalresearch "$NODE" --input-type=module - "$CODE" "$PLAN" <<'JS'
import {pathToFileURL} from "node:url";
const [code,file]=process.argv.slice(2);
const {readSabyResumeFile}=await import(pathToFileURL(code+"/src/sabyExportResume.js"));
const {describeSabySizePilot}=await import(pathToFileURL(code+"/src/sabyExportSizePilot.js"));
const p=describeSabySizePilot(readSabyResumeFile(file).value);
if(!p.suitable)throw Error("SABY_EXPORT_SIZE_NO_SUITABLE_PLAN");
console.log("SIZE_COHORT_PREFLIGHT_OK",JSON.stringify(p));
JS
  fi
  PILOT_ARGS=(--pilot-file="$PLAN")
  RUNTIME=1800
  if [ -n "$BATCH" ]; then
    PILOT_ARGS+=(--isolated-profile)
    if [ "$INLINE" = 1 ]; then PILOT_ARGS+=(--single-visit-gaps); fi
    if [ "$OVERLAP" = 1 ]; then PILOT_ARGS+=(--overlap-lookup); fi
    RUNTIME=5400
  fi
fi

# Planning reads one bounded checkpoint while the service is idle.
check_queue

RESTORE=0
cleanup() {
  RC=$?
  trap - EXIT INT TERM
  set +e
  if [ "$RESTORE" = 1 ]; then
    echo "=== RESTORE PRODUCTION ==="
    systemctl stop "$UNIT" >/dev/null 2>&1 || true
    STATE=$(systemctl show "$UNIT" -p ActiveState --value 2>/dev/null)
    case "$STATE" in
      active|activating|deactivating|reloading)
        echo "RESTORE_BLOCKED_TEST_STILL_RUNNING"
        exit 1 ;;
    esac
    systemctl start regionalresearch || RC=1
    READY=0
    for i in $(seq 1 20); do
      if curl -fsS --max-time 3 http://127.0.0.1:10000/health >/dev/null 2>&1; then
        READY=1
        break
      fi
      sleep 1
    done
    if [ "$READY" = 1 ] && systemctl is-active --quiet regionalresearch; then
      echo "PRODUCTION_RESTORED"
    else
      echo "PRODUCTION_HEALTH_CHECK_FAILED"
      RC=1
    fi
    systemctl is-active regionalresearch
    systemctl is-active promoeditor || true
    systemctl is-active regionalresearch-saby-xvfb
  fi
  echo "=== PRODUCTION REVISION ==="
  ACTUAL=$(sudo -u regionalresearch git -C "$APP" rev-parse HEAD)
  echo "$ACTUAL"
  if [ "$ACTUAL" != "$BASE" ]; then
    echo "PRODUCTION_REVISION_CHANGED"
    RC=1
  fi
  echo "=== TEST RESULT ==="
  echo "TEST_EXIT_CODE=$RC"
  echo "RESULT_DIRECTORY=$OUT"
  if [ -f "$OUT/report.json" ]; then
    cat "$OUT/report.json"
  fi
  exit "$RC"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo "=== STOP PRODUCTION TEMPORARILY ==="
RESTORE=1
systemctl stop regionalresearch
test "$(systemctl show regionalresearch -p ActiveState --value)" = inactive

if ps -u regionalresearch -o comm= | grep -Eq '^[[:space:]]*(node|nodejs|chrome|chromium|chrome-headless)[[:space:]]*$'; then
  echo "OTHER_BROWSER_OR_NODE_PROCESS_FOUND"
  exit 1
fi

RESOURCE_ARGS=()
if [ "$OVERLAP" = 1 ] || [ -n "$STOPPED_CARD" ] || [ -n "$LARGE_FLEET" ] || [ -n "$WORKBOOK_REGION" ]; then
  echo "=== OVERLAP RESOURCE PREFLIGHT ==="
  free -m
  df -h "$RUNROOT"
  test "$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)" -ge 1048576
  test "$(df -Pk "$RUNROOT" | awk 'NR==2 {print $4}')" -ge 2097152
  # Two persistent worker pages plus the existing short-lived public
  # identity verifier. Bound the entire isolated cgroup, not just Node.
  RESOURCE_ARGS=(-p MemoryAccounting=yes -p MemoryMax=1500M -p MemorySwapMax=512M)
fi
echo "=== LIVE EXPORT DIAGNOSTIC ==="
systemd-run \
  --unit="$UNIT" \
  --wait --pipe --collect \
  -p User=regionalresearch \
  -p Group=regionalresearch \
  -p WorkingDirectory="$APP" \
  -p RuntimeMaxSec="$RUNTIME" \
  -p TimeoutStopSec=15 \
  -p KillMode=control-group \
  -p UMask=0077 \
  "${RESOURCE_ARGS[@]}" \
  "${BENV[@]}" \
  --setenv=SABY_PROFILE_DIR="$PROFILE" \
  --setenv=SABY_HEADLESS=false \
  "$NODE" \
  --env-file="$APP/.env" \
  "$RUNNER" \
  --live-confirmed \
  --idle-confirmed \
  --exclusive-session-confirmed \
  --first-unbaselined-smoke \
  --expected-sha="$REV" \
  --out="$OUT" \
  "${PILOT_ARGS[@]}" \
  2>&1 | sudo -u regionalresearch tee "$RUNROOT/smoke-$STAMP.log"
