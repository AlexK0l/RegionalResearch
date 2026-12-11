#!/usr/bin/env bash
# Stage only the exact diagnostic module; do not install a new version.
# Run on an idle VPS as root, outside production profile, no export.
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
test "$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)" -ge 1179648
test "$(df -Pm /var/tmp | awk 'END {print $4}')" -ge 1024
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
echo "=== FETCH EXACT PROBE ==="
sudo -u regionalresearch git fetch --no-tags origin feat/saby-bulk-catalog-automation
test "$(sudo -u regionalresearch git rev-parse FETCH_HEAD)" = "$REV"
sudo -u regionalresearch git merge-base --is-ancestor "$OLD" "$REV"
STAGE=$(mktemp -d /var/tmp/rr-saby-catalog-probe.XXXXXXXX)
cleanup(){
  case "$STAGE" in /var/tmp/rr-saby-catalog-probe.*) rm -rf -- "$STAGE";; esac
}
trap cleanup EXIT
mkdir "$STAGE/scripts"
sudo -u regionalresearch git show "$REV:scripts/saby-bulk-catalog-probe.mjs" > "$STAGE/scripts/saby-bulk-catalog-probe.mjs"
ln -s "$APP/src" "$STAGE/src"
ln -s "$APP/node_modules" "$STAGE/node_modules"
chown regionalresearch:regionalresearch "$STAGE" "$STAGE/scripts" "$STAGE/scripts/saby-bulk-catalog-probe.mjs"
"$NODE" --check "$STAGE/scripts/saby-bulk-catalog-probe.mjs"
check_queue

echo "=== OBSERVE AUTHENTICATED CATALOG ==="
unit="regionalresearch-saby-catalog-probe-$(date +%s)-$$"
set +e
systemd-run --unit="$unit" --wait --pipe --collect \
  --uid=regionalresearch --gid=regionalresearch \
  --working-directory="$APP" --property=RuntimeMaxSec=240 \
  --property=KillMode=control-group \
  "${BENV[@]}" \
  "$NODE" --max-old-space-size=256 --env-file="$APP/.env" \
  "$STAGE/scripts/saby-bulk-catalog-probe.mjs" \
  "--region=Рязанская область" "--region-label=Рязанская обл"
rc=$?
set -e
echo "=== VERIFY PRODUCTION UNCHANGED ==="
test "$(sudo -u regionalresearch git rev-parse HEAD)" = "$OLD"
systemctl is-active --quiet regionalresearch
check_queue
echo "CATALOG_PROBE_EXIT $rc"
exit "$rc"
