#!/usr/bin/env bash
# Offline import of two exact user-supplied workbooks transported as
# authenticated JSON. No production checkout or service changes.
set -Eeuo pipefail
umask 077
export LC_ALL=C.UTF-8 GIT_TERMINAL_PROMPT=0
APP=/opt/regionalresearch
REPO=https://github.com/AlexK0l/RegionalResearch.git
BASE=53745b427579bad3e84f926982dbc751909a5009
CODE=01d906377d558359e1772322c6c55a180e917946
TRANSFER=507c17213b7f9d66f6b265b0677a219ae340037e
REF=refs/heads/transfer/saby-registry-20261207
ENVELOPE=7fd2b6f4bc1ebe210ad229c2cab5525e5e942e727a2ef7c40461ec75b0f6d1e8
PLAIN=be9642829abe059dcfe3a2579e6af0c07ed4e9e3f163490f9d8d1d69ee9917c7
FIRST=1a561994-dcd0-40d8-b3fa-4e64f688b3ff
DB="$APP/data/saby_companies.sqlite"
test "$(id -u)" = 0
IFS= read -r KEY
[[ "$KEY" =~ ^[0-9a-f]{64}$ ]] || { echo TRANSFER_KEY_INVALID; exit 1; }
exec 9>/run/lock/regionalresearch-upgrade.lock
flock -n 9 || { echo MAINTENANCE_LOCK_BUSY; exit 1; }
cd "$APP"
test "$(sudo -n -u regionalresearch git rev-parse HEAD)" = "$BASE" || { echo UNEXPECTED_LIVE_REVISION; exit 1; }
systemctl is-active --quiet regionalresearch
PID=$(systemctl show regionalresearch -p MainPID --value)
test "$PID" -gt 1
NODE=$(readlink -f "/proc/$PID/exe")
test -x "$NODE"
idle(){
  sudo -n -u regionalresearch "$NODE" --env-file="$APP/.env" --input-type=module -e '
const r=await fetch("http://127.0.0.1:10000/api/jobs",{headers:{Authorization:"Bearer "+process.env.API_ACCESS_TOKEN},signal:AbortSignal.timeout(10000)});
if(!r.ok)throw Error("JOBS_API_"+r.status);
const j=await r.json();
if(!Array.isArray(j.jobs)||j.jobs.some(x=>["active","waiting","queued","memory_paused"].includes(x.state)||x.memoryPauseRequested))throw Error("RESEARCH_NOT_IDLE");
console.log("LIVE_QUEUE_IDLE");'
}
idle
LATEST=$(sudo -n -u regionalresearch python3 - "$APP/data/checkpoints.sqlite" "$FIRST" <<'PY'
import sqlite3,sys
from pathlib import Path
p=Path(sys.argv[1])
assert p.is_file() and p.resolve()==p,'CHECKPOINT_PATH'
c=sqlite3.connect(p.as_uri()+'?mode=ro',uri=True,timeout=30)
try:
    c.execute('PRAGMA query_only=ON')
    for t in ('queued_research_jobs','memory_paused_jobs'):
        if c.execute('SELECT count(*) FROM '+t).fetchone()[0]:
            raise RuntimeError('RESEARCH_QUEUE_NOT_IDLE')
    r=c.execute("SELECT region,phase FROM research_checkpoints WHERE id=?",(sys.argv[2],)).fetchone()
    if not r or r[0]!='\u0420\u044f\u0437\u0430\u043d\u0441\u043a\u0430\u044f \u043e\u0431\u043b\u0430\u0441\u0442\u044c':
        raise RuntimeError('ORIGINAL_ACCEPTANCE_CHECKPOINT_MISSING')
    q=c.execute("SELECT id FROM research_checkpoints WHERE region=? AND status IN ('resumable','completed') AND phase IN ('saby','priority','completed') ORDER BY updated_at DESC,id DESC LIMIT 1",(r[0],)).fetchone()
    if not q: raise RuntimeError('LATEST_CHECKPOINT_MISSING')
    print(q[0])
finally:c.close()
PY
)
echo "FIRST_PASS=$FIRST LATEST=$LATEST"
# Fetch the encrypted source in a disposable bare repository, never
# adding its objects to the production checkout.
TMP=$(mktemp -d /root/rr-saby-json.XXXXXX)
STAGE=$(mktemp -d /opt/rr-saby-registry-audit.XXXXXX)
cleanup(){
  unset KEY || true
  python3 - "$TMP" "$STAGE" <<'PY'
import shutil,sys
from pathlib import Path
for raw,parent,prefix in [(sys.argv[1],'/root','rr-saby-json.'),(sys.argv[2],'/opt','rr-saby-registry-audit.')]:
    p=Path(raw)
    if p.parent==Path(parent) and p.name.startswith(prefix) and p.is_dir() and not p.is_symlink():shutil.rmtree(p)
PY
}
trap cleanup EXIT
git init -q --bare "$TMP/git"
git --git-dir="$TMP/git" fetch --no-tags --depth=1 "$REPO" "$REF"
test "$(git --git-dir="$TMP/git" rev-parse FETCH_HEAD)" = "$TRANSFER" || { echo TRANSFER_REVISION_MISMATCH; exit 1; }
git --git-dir="$TMP/git" show "$TRANSFER:regionalresearch-saby-transfer.json" >"$TMP/transfer.json"
printf '%s  %s\n' "$ENVELOPE" "$TMP/transfer.json" | sha256sum -c -
echo TRANSFER_VERIFIED
sudo -n -u regionalresearch git fetch --no-tags origin feat/saby-company-registry
sudo -n -u regionalresearch git cat-file -e "$CODE^{commit}"
sudo -n -u regionalresearch git merge-base --is-ancestor "$BASE" "$CODE"
chmod 755 "$STAGE"
sudo -n -u regionalresearch git archive "$CODE" src scripts package.json | tar -xf - -C "$STAGE"
ln -s "$APP/node_modules" "$STAGE/node_modules"
install -o regionalresearch -g "$(id -gn regionalresearch)" -m 600 "$TMP/transfer.json" "$STAGE/transfer.json"
run_registry(){
  sudo -n -u regionalresearch env \
    SABY_COMPANY_REGISTRY_PATH="$DB" \
    CHECKPOINT_DB_PATH="$APP/data/checkpoints.sqlite" \
    SABY_STAGE12_EXPORT_STATE_DIR="$APP/data/saby-native-exports" \
    "$NODE" --max-old-space-size=384 --env-file="$APP/.env" \
    "$STAGE/scripts/saby-company-registry.mjs" "$@"
}
MANIFEST=$(python3 - <<'PY'
import json
region='\u0420\u044f\u0437\u0430\u043d\u0441\u043a\u0430\u044f \u043e\u0431\u043b\u0430\u0441\u0442\u044c'
print(json.dumps([
 {'scope':'all','region':region,'row_count':3,'source_sha256':'ffb70c67a61466274ba86a9cb33e89a10d0d3c98e787572b77c17ba5312c6ec9'},
 {'scope':'fleet_any','region':region,'row_count':4107,'source_sha256':'7dcb2ce603d62e526c18466910f3fd5456d604ca2b8992b8324b46669ca2743d'}
],separators=(',',':')))
PY
)
echo '=== REGISTRY BASELINE ==='
if test -f "$DB"; then run_registry status; else echo REGISTRY_NOT_INITIALIZED; fi
echo '=== VALIDATE AND IMPORT BOTH JSON SOURCES ==='
# The key is passed on stdin only. There is no plaintext temporary file.
printf '%s\n' "$KEY" | run_registry import-json --file "$STAGE/transfer.json" \
  --expected-sha256 "$ENVELOPE" --expected-plaintext-sha256 "$PLAIN" --expected-manifest "$MANIFEST"
unset KEY
echo '=== COVERAGE AFTER BULK IMPORT ==='
run_registry audit-checkpoint --id "$FIRST"
idle
echo '=== VERIFIED NATIVE RECEIPTS ==='
run_registry bootstrap-receipts
echo '=== HISTORICAL CHECKPOINTS ==='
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
# Delete only the exact temporary transfer ref. If the branch was replaced,
# leave it untouched. Successful registry import remains durable even if the
# VPS has no GitHub write credentials.
echo '=== REMOVE TEMPORARY GIT TRANSFER ==='
if ! REMOTE=$(git ls-remote --heads "$REPO" "$REF"); then
  echo TRANSFER_DELETE_UNVERIFIED
  exit 3
fi
if test -z "$REMOTE"; then echo TRANSFER_REF_DELETED; exit 0; fi
if test "$REMOTE" != "$(printf '%s\t%s' "$TRANSFER" "$REF")"; then
  echo TRANSFER_REF_CHANGED_NOT_DELETED
  exit 3
fi
if ! timeout 45s git --git-dir="$TMP/git" push --force-with-lease="$REF:$TRANSFER" "$REPO" ":$REF"; then
  timeout 45s sudo -n -u regionalresearch env GIT_TERMINAL_PROMPT=0 git -C "$APP" push --force-with-lease="$REF:$TRANSFER" "$REPO" ":$REF" || true
fi
if REMOTE=$(git ls-remote --heads "$REPO" "$REF") && test -z "$REMOTE"; then
  echo TRANSFER_REF_DELETED
else
  echo 'IMPORT_COMPLETE_TRANSFER_DELETE_NOT_CONFIRMED'
  exit 3
fi
