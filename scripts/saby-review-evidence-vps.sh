#!/bin/bash
# Non-root only. Invoked with "bash -c" and system journal lines on stdin.
set -Eeuo pipefail
umask 077
trap 'echo "EVIDENCE_RUN_FAILED line=$LINENO"' ERR
cd /opt/regionalresearch
rev=$1
job=$2
base=ae4e0d9a2988c100679b619276d82bcc336d58f2
[[ $(id -un) == regionalresearch && $rev =~ ^[0-9a-f]{40}$ && $(git rev-parse HEAD) == "$base" ]] || { echo EVIDENCE_VERSION; exit 1; }
[[ $(git rev-parse "$rev^") == "$base" ]] || { echo EVIDENCE_PARENT; exit 1; }
git diff --quiet "$base" -- src scripts/saby-review-coverage.mjs package.json package-lock.json
git diff --quiet "$base" "$rev" -- src scripts/saby-review-coverage.mjs package.json package-lock.json
d=$(mktemp -d /tmp/rr-saby-evidence.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
git archive "$rev" src package.json scripts/saby-review-coverage.mjs scripts/saby-review-evidence.mjs test/saby-review-evidence.test.js | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
node --check "$d/scripts/saby-review-evidence.mjs" </dev/null
node --test "$d/test/saby-review-evidence.test.js" </dev/null >"$d/test.log"
echo EVIDENCE_TESTS_OK
node --env-file=.env "$d/scripts/saby-review-evidence.mjs" "$job"
