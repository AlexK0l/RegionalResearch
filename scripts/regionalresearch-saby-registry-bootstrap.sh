#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
export LC_ALL=C.UTF-8
APP=/opt/regionalresearch
REV=15caa18accb8a1d12849fef877114e8be3f41b43
BASE=53745b427579bad3e84f926982dbc751909a5009
HERE=$(cd -- "$(dirname -- "$0")" && pwd)
FIRST=1a561994-dcd0-40d8-b3fa-4e64f688b3ff
DB="$APP/data/saby_companies.sqlite"
exec 9>/run/lock/regionalresearch-upgrade.lock
flock -n 9 || { echo MAINTENANCE_LOCK_BUSY; exit 1; }
cd "$APP"
test "$(id -u)" = 0
test "$(sudo -n -u regionalresearch git rev-parse HEAD)" = "$BASE" || { echo UNEXPECTED_LIVE_REVISION; exit 1; }
systemctl is-active --quiet regionalresearch
printf '%s\n' 'ffb70c67a61466274ba86a9cb33e89a10d0d3c98e787572b77c17ba5312c6ec9  ryazan-general-sample.xlsx' '7dcb2ce603d62e526c18466910f3fd5456d604ca2b8992b8324b46669ca2743d  ryazan-fleet.xlsx' | (cd "$HERE"; sha256sum -c -)
LATEST=$(sudo -n -u regionalresearch python3 - "$APP/data/checkpoints.sqlite" "$FIRST" <<'PY'
import sqlite3, sys
from pathlib import Path
p=Path(sys.argv[1])
assert p.is_file() and p.resolve()==p, 'CHECKPOINT_PATH'
c=sqlite3.connect(p.as_uri()+'?mode=ro', uri=True, timeout=30)
try:
    c.execute('PRAGMA query_only=ON')
    for t in ('queued_research_jobs','memory_paused_jobs'):
        if c.execute('SELECT count(*) FROM '+t).fetchone()[0]:
            raise RuntimeError('RESEARCH_QUEUE_NOT_IDLE')
    if c.execute("SELECT count(*) FROM research_job_lifecycle WHERE state IN ('active','waiting')").fetchone()[0]:
        raise RuntimeError('RESEARCH_NOT_IDLE')
    r=c.execute("SELECT region,phase FROM research_checkpoints WHERE id=?",(sys.argv[2],)).fetchone()
    if not r or r[0]!='\u0420\u044f\u0437\u0430\u043d\u0441\u043a\u0430\u044f \u043e\u0431\u043b\u0430\u0441\u0442\u044c':
        raise RuntimeError('ORIGINAL_ACCEPTANCE_CHECKPOINT_MISSING')
    q=c.execute("SELECT id FROM research_checkpoints WHERE region=? AND status IN ('resumable','completed') AND phase IN ('saby','priority','completed') ORDER BY updated_at DESC,id DESC LIMIT 1",(r[0],)).fetchone()
    if not q: raise RuntimeError('LATEST_CHECKPOINT_MISSING')
    print(q[0])
finally:
    c.close()
PY
)
PID=$(systemctl show regionalresearch -p MainPID --value)
test "$PID" -gt 1
NODE=$(readlink -f "/proc/$PID/exe")
test -x "$NODE"
echo "=== SOURCE AND REPOSITORY VERIFIED ==="
echo "FIRST_PASS=$FIRST LATEST=$LATEST"
sudo -n -u regionalresearch git fetch origin feat/saby-company-registry
sudo -n -u regionalresearch git cat-file -e "$REV^{commit}"
sudo -n -u regionalresearch git merge-base --is-ancestor "$BASE" "$REV"
STAGE=$(mktemp -d /opt/rr-saby-registry-audit.XXXXXX)
cleanup(){ python3 - "$STAGE" <<'PY'
import shutil,sys
from pathlib import Path
p=Path(sys.argv[1])
if p.parent==Path('/opt') and p.name.startswith('rr-saby-registry-audit.') and p.is_dir() and not p.is_symlink():
    shutil.rmtree(p)
PY
}
trap cleanup EXIT
chmod 755 "$STAGE"
sudo -n -u regionalresearch git archive "$REV" src scripts package.json | tar -xf - -C "$STAGE"
ln -s "$APP/node_modules" "$STAGE/node_modules"
install -o regionalresearch -g "$(id -gn regionalresearch)" -m 600 "$HERE/ryazan-general-sample.xlsx" "$STAGE/ryazan-general-sample.xlsx"
install -o regionalresearch -g "$(id -gn regionalresearch)" -m 600 "$HERE/ryazan-fleet.xlsx" "$STAGE/ryazan-fleet.xlsx"
run_registry(){
  sudo -n -u regionalresearch env \
    SABY_COMPANY_REGISTRY_PATH="$DB" \
    CHECKPOINT_DB_PATH="$APP/data/checkpoints.sqlite" \
    SABY_STAGE12_EXPORT_STATE_DIR="$APP/data/saby-native-exports" \
    "$NODE" --max-old-space-size=384 --env-file="$APP/.env" \
    "$STAGE/scripts/saby-company-registry.mjs" "$@"
}
REGION=$(python3 -c 'print("\u0420\u044f\u0437\u0430\u043d\u0441\u043a\u0430\u044f \u043e\u0431\u043b\u0430\u0441\u0442\u044c")')
echo '=== BASELINE ==='
if test -f "$DB"; then run_registry status; else echo REGISTRY_NOT_INITIALIZED; fi
echo '=== IMPORT ACTUAL WORKBOOKS ==='
run_registry import-bulk --file "$STAGE/ryazan-general-sample.xlsx" --region "$REGION" --scope all --expected-count 3 --expected-sha256 ffb70c67a61466274ba86a9cb33e89a10d0d3c98e787572b77c17ba5312c6ec9
run_registry import-bulk --file "$STAGE/ryazan-fleet.xlsx" --region "$REGION" --scope fleet_any --expected-count 4107 --expected-sha256 7dcb2ce603d62e526c18466910f3fd5456d604ca2b8992b8324b46669ca2743d
echo '=== COVERAGE AFTER BULK IMPORT ==='
run_registry audit-checkpoint --id "$FIRST"
echo '=== BOOTSTRAP EXISTING VERIFIED RECEIPTS ==='
run_registry bootstrap-receipts
echo '=== BOOTSTRAP HISTORICAL CHECKPOINTS ==='
run_registry bootstrap-checkpoints
echo '=== COVERAGE AFTER ALL IMPORTS ==='
run_registry audit-checkpoint --id "$FIRST"
if test "$LATEST" != "$FIRST"; then run_registry audit-checkpoint --id "$LATEST"; fi
run_registry status
sudo -n -u regionalresearch python3 - "$DB" <<'PY'
import sqlite3,sys
from pathlib import Path
p=Path(sys.argv[1]);c=sqlite3.connect(p.as_uri()+'?mode=ro',uri=True)
try:
    assert c.execute('PRAGMA quick_check').fetchall()==[('ok',)],'REGISTRY_INTEGRITY'
    assert not c.execute('PRAGMA foreign_key_check').fetchmany(1),'REGISTRY_FOREIGN_KEYS'
finally:c.close()
print('REGISTRY_INTEGRITY_OK',p.stat().st_size)
PY
test "$(sudo -n -u regionalresearch git rev-parse HEAD)" = "$BASE"
systemctl is-active --quiet regionalresearch
echo 'REGISTRY_BOOTSTRAP_COMPLETE; LIVE_VERSION_UNCHANGED; NO_BROWSER; NO_OPENAI; CRM_UNCHANGED'
