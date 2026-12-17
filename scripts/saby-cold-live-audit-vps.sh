# Run from /opt/regionalresearch as the service user. No checkout,
# session, profile, lock, network service call or service restart.
set -Eeuo pipefail
umask 077
cd /opt/regionalresearch
[[ "$(id -un)" == regionalresearch && $# = 1 && "$1" =~ ^[0-9a-f]{40}$ ]]
[[ "$(git rev-parse "$1^")" = c704c1c01a23f52fd7e87a4fc3fe56a6a1d404f1 ]]
test -d node_modules/xlsx
test -r data/saby-cold/ryazan-20261217-continued/resume-started.json
d=$(mktemp -d /tmp/rr-saby-probe.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
git archive "$1" package.json src scripts | tar -xf - -C "$d"
ln -s "$PWD/node_modules" "$d/node_modules"
unset NODE_OPTIONS NODE_PATH
nice -n 15 node --permission --allow-fs-read="$d" --allow-fs-read="$PWD/node_modules" \
  --allow-fs-read="$PWD/data/saby-cold" --allow-fs-read="$PWD/data/saby-native-exports" \
  --max-old-space-size=256 "$d/scripts/saby-cold-live-audit.mjs"
