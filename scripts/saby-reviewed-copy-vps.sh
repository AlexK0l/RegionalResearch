#!/bin/bash
# Invoked as regionalresearch. Stdin is the filtered regionalresearch journal.
set -Eeuo pipefail
umask 077
trap 'echo "COPY_SHELL_ERROR line=$LINENO status=$?"' ERR
cd /opt/regionalresearch
rev=$1
pid=$2
app=2b911bc85f60f1636169f36d5ec83c0039463fff
test "$(id -un)" = regionalresearch
test "$(git rev-parse HEAD)" = "$app"
test "$(git rev-parse "$rev^")" = "$app"
test "$(git diff --name-only "$app" "$rev" | LC_ALL=C sort)" = "$(printf '%s\n' scripts/saby-reviewed-copy-vps.sh scripts/saby-reviewed-copy.mjs test/saby-reviewed-copy.test.js)"
test -d node_modules/xlsx
test -x .venv/bin/python
exec 8>data/.saby-reviewed-copy.lock
flock -n 8 || { echo COPY_BUSY; exit 1; }
d=$(mktemp -d /tmp/rr-saby-reviewed.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
git archive "$rev" package.json src scripts test/saby-reviewed-copy.test.js test/saby-profile-audit.test.js test/saby-name-sources.test.js </dev/null | tar -xf - -C "$d"
ln -s /opt/regionalresearch/node_modules "$d/node_modules"
export SAT_PYTHON_BIN=/opt/regionalresearch/.venv/bin/python
"$SAT_PYTHON_BIN" -c 'import openpyxl' </dev/null
node --check "$d/scripts/saby-reviewed-copy.mjs" </dev/null
(cd "$d" && node --test --test-concurrency=1 --test-reporter=tap test/saby-reviewed-copy.test.js test/saby-profile-audit.test.js test/saby-name-sources.test.js) </dev/null 8>&- > "$d/test.tap" 2>&1 || { echo COPY_TESTS_FAILED; grep '^not ok' "$d/test.tap" || :; exit 1; }
grep -q '^# pass 18$' "$d/test.tap"
grep -q '^# tests 18$' "$d/test.tap"
echo COPY_TESTS_OK 18
test "$(git rev-parse HEAD)" = "$app"
node --env-file=.env "$d/scripts/saby-reviewed-copy.mjs" 02c6905f-33c9-4473-a68a-1d35ed426904 "$pid" 8>&- || {
  rc=$?
  echo "COPY_EXIT status=$rc"
  exit "$rc"
}
