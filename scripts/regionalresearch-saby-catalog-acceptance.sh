#!/usr/bin/env bash
# Stage the integrated real regional acceptance without deploying a new version.
# Run on an idle VPS as root, outside the production browser profile.
set -Eeuo pipefail
umask 077
APP=/opt/regionalresearch
OLD=1a69c3b3a1e4941f7e0ff32584475e1f408e4b6c
REV="${1:?exact probe commit required}"
[[ "$REV" =~ ^[0-9a-f]{40}$ ]]
test "$(id -u)" = 0
cd "$APP"
exec 9>/run/lock/regionalresearch-upgrade.lock
flock -n 9
test "$(sudo -u regionalresearch git rev-parse HEAD)" = "$OLD"
systemctl is-active --quiet regionalresearch
systemctl is-active --quiet regionalresearch-saby-xvfb
PID=$(systemctl show regionalresearch -p MainPID --value)
test "$PID" -gt 1
NODE=$(readlink -f "/proc/$PID/exe")
test -x "$NODE"

check_queue() {
  sudo -u regionalresearch "$NODE" --env-file="$APP/.env" --input-type=module <<'JS'
const r=await fetch("http://127.0.0.1:10000/api/jobs",{
  headers:{Authorization:"Bearer "+process.env.API_ACCESS_TOKEN},
  signal:AbortSignal.timeout(10000)
});
if(!r.ok)throw Error("QUEUE_HTTP_"+r.status);
const d=await r.json();
if(!Array.isArray(d.jobs)||!Number.isInteger(d.queue?.active)||!Number.isInteger(d.queue?.pending))
  throw Error("QUEUE_FORMAT");
const busy=d.jobs.filter(j=>!["completed","failed","cancelled","interrupted"].includes(j.state));
console.log("QUEUE_ACTIVE",d.queue.active,"QUEUE_PENDING",d.queue.pending,"BUSY",busy.length);
if(busy.length||d.queue.active!==0||d.queue.pending!==0)process.exit(1);
JS
}
check_queue

echo "=== RESOURCE CHECK ==="
MEM=$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)
DISK=$(df -Pm /var/tmp | awk 'END {print $4}')
echo "MEM_AVAILABLE_MIB=$((MEM / 1024)) REQUIRED=1152"
echo "DISK_AVAILABLE_MIB=$DISK REQUIRED=1024"
if [ "$MEM" -lt 1179648 ]; then
  echo "INSUFFICIENT_MEMORY_NO_ACCEPTANCE"
  exit 1
fi
if [ "$DISK" -lt 1024 ]; then
  echo "=== CLEAN REGENERABLE APT PACKAGE CACHE ==="
  apt-get clean
  DISK=$(df -Pm /var/tmp | awk 'END {print $4}')
  echo "DISK_AVAILABLE_MIB_AFTER_CACHE_CLEAN=$DISK REQUIRED=1024"
fi
if [ "$DISK" -lt 1024 ]; then
  echo "INSUFFICIENT_DISK_NO_ACCEPTANCE"
  exit 1
fi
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
echo "=== FETCH EXACT CATALOG ACCEPTANCE ==="
sudo -u regionalresearch git fetch --no-tags origin feat/saby-bulk-catalog-automation
test "$(sudo -u regionalresearch git rev-parse FETCH_HEAD)" = "$REV"
sudo -u regionalresearch git merge-base --is-ancestor "$OLD" "$REV"
STAGE=$(mktemp -d /var/tmp/rr-saby-catalog-acceptance.XXXXXXXX)
cleanup(){
  case "$STAGE" in /var/tmp/rr-saby-catalog-acceptance.*) rm -rf -- "$STAGE";; esac
}
trap cleanup EXIT
sudo -u regionalresearch git archive "$REV" src scripts/saby-bulk-catalog-acceptance.mjs package.json test/saby-bulk-catalog-acquisition.test.js test/saby-bulk-catalog-ui.test.js test/saby-bulk-catalog-runtime.test.js test/saby-bulk-workbook-stream.test.js | tar -xf - -C "$STAGE"
ln -s "$APP/node_modules" "$STAGE/node_modules"
mkdir -m 700 "$STAGE/runtime"
chown regionalresearch:regionalresearch "$STAGE" "$STAGE/runtime"
find "$STAGE/src" "$STAGE/scripts" "$STAGE/test" -type d -exec chmod 755 {} +
find "$STAGE/src" "$STAGE/scripts" "$STAGE/test" -type f -exec chmod 644 {} +
chmod 644 "$STAGE/package.json"
"$NODE" --check "$STAGE/scripts/saby-bulk-catalog-acceptance.mjs"
"$NODE" --check "$STAGE/src/sabyBulkCatalogUi.js"
sudo -u regionalresearch "$NODE" --test "$STAGE/test/saby-bulk-catalog-acquisition.test.js" "$STAGE/test/saby-bulk-catalog-ui.test.js" "$STAGE/test/saby-bulk-catalog-runtime.test.js" "$STAGE/test/saby-bulk-workbook-stream.test.js"
check_queue

echo "=== VERIFY EXISTING STREAMING EXCEL RUNTIME ==="
PYTHON="$APP/.venv/bin/python"
test -x "$PYTHON"
sudo -u regionalresearch "$PYTHON" -c 'import openpyxl; print("OPENPYXL",openpyxl.__version__)'
echo "=== RUN DIRECT REGIONAL CATALOG ACCEPTANCE ==="
unit="regionalresearch-saby-catalog-acceptance-$(date +%s)-$$"
set +e
systemd-run --unit="$unit" --wait --pipe --collect \
  --uid=regionalresearch --gid=regionalresearch \
  --working-directory="$APP" --property=RuntimeMaxSec=900 \
  --property=KillMode=control-group \
  "${BENV[@]}" --setenv=TMPDIR="$STAGE/runtime" --setenv=SABY_CATALOG_PYTHON="$PYTHON" \
  "$NODE" --expose-gc --max-old-space-size=384 --env-file="$APP/.env" \
  "$STAGE/scripts/saby-bulk-catalog-acceptance.mjs" --accept-native-export
rc=$?
set -e
echo "=== VERIFY PRODUCTION UNCHANGED ==="
test "$(sudo -u regionalresearch git rev-parse HEAD)" = "$OLD"
systemctl is-active --quiet regionalresearch
check_queue
df -h "$APP" /var/tmp
echo "CATALOG_ACCEPTANCE_EXIT $rc"
exit "$rc"
