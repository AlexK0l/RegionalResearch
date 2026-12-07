#!/usr/bin/env bash
# Import a single encrypted, pinned transfer. Delete ONLY its unchanged
# remote temporary branch, and only after the verified import succeeds.
set -Eeuo pipefail
umask 077
export GIT_TERMINAL_PROMPT=0
REPO=https://github.com/AlexK0l/RegionalResearch.git
REF=refs/heads/transfer/saby-registry-20261207
CIPHER=f3c69e1963929d2498b6a00ec3348250cb6d16cbe9ea58ae2f4076588c22d210
ZIP=346662760178a3468aa399dc8af4ceba204bf3253bb46710160f63b09d7f2582
LOG=/root/regionalresearch-saby-registry-bootstrap.log
test "$(id -u)" = 0
test -d /opt/regionalresearch
TMP=$(mktemp -d /root/rr-saby-transfer.XXXXXX)
trap 'rm -rf -- "$TMP"' EXIT
git init -q --bare "$TMP/git"
git --git-dir="$TMP/git" fetch --no-tags --depth=1 "$REPO" "$REF"
COMMIT=$(git --git-dir="$TMP/git" rev-parse FETCH_HEAD)
git --git-dir="$TMP/git" show "$COMMIT:regionalresearch-saby-registry.zip.enc" >"$TMP/archive.enc"
printf '%s  %s\n' "$CIPHER" "$TMP/archive.enc" | sha256sum -c -
IFS= read -rsp 'Transfer key: ' KEY </dev/tty
printf '\n'
[[ "$KEY" =~ ^[0-9a-f]{64}$ ]]
printf '%s\n' "$KEY" | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -pass stdin -in "$TMP/archive.enc" -out "$TMP/archive.zip"
unset KEY
printf '%s  %s\n' "$ZIP" "$TMP/archive.zip" | sha256sum -c -
python3 - "$TMP" <<'PY'
import sys,zipfile
from pathlib import Path
p=Path(sys.argv[1])
with zipfile.ZipFile(p/'archive.zip') as z:
    assert sorted(z.namelist())==['run.sh','ryazan-fleet.xlsx','ryazan-general-sample.xlsx']
    z.extractall(p/'input')
PY
bash "$TMP/input/run.sh" 2>&1 | tee "$LOG"
grep -Fxq 'REGISTRY_BOOTSTRAP_COMPLETE; LIVE_VERSION_UNCHANGED; NO_BROWSER; NO_OPENAI; CRM_UNCHANGED' "$LOG"
echo "=== IMPORT VERIFIED; DELETE TRANSFER REF ONLY ===" | tee -a "$LOG"
# The lease prevents deleting a replacement or unrelated upload.
# This requires the VPS's existing GitHub write credentials; no token
# is collected, stored, printed or added to the application environment.
if git --git-dir="$TMP/git" push --force-with-lease="$REF:$COMMIT" "$REPO" ":$REF" 2>&1 | tee -a "$LOG"; then
    if REMOTE=$(git ls-remote --heads "$REPO" "$REF"); then
        if test -z "$REMOTE"; then
            echo "TRANSFER_REF_DELETED $REF" | tee -a "$LOG"
            exit 0
        fi
    fi
fi
echo "IMPORT_COMPLETE_TRANSFER_DELETE_NOT_CONFIRMED $REF $COMMIT" | tee -a "$LOG"
printf 'Delete the exact transfer branch from an authenticated Git client:\n'
printf 'git push --force-with-lease=%s:%s %s :%s\n' "$REF" "$COMMIT" "$REPO" "$REF"
exit 3
