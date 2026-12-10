#!/usr/bin/env bash
# Build Slipstream locally and ship it to the VPS as a new release.
# Usage (from the repository root):
#   SSH_TARGET=ubuntu@<vps-ip> SSH_KEY=~/.ssh/<key> deploy/vps/deploy.sh
# SSH_TARGET defaults to the "vpskita" host alias; SSH_KEY is optional.
# SKIP_BUILD=1 ships the existing apps/slipstream/.output as is.
# The VPS needs the one-time setup in README ("VPS deploy") first.
set -euo pipefail

SSH_TARGET="${SSH_TARGET:-vpskita}"
SSH_OPTS=()
[ -n "${SSH_KEY:-}" ] && SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes)
APP=/opt/slipstream
RELEASE="$(date -u +%Y%m%d%H%M%S)"
BUNDLE="$(mktemp -d)/slipstream-$RELEASE.tar.gz"

if [ -z "${SKIP_BUILD:-}" ]; then
  echo "Building..."
  npm run build
fi
tar -czf "$BUNDLE" -C apps/slipstream .output drizzle

echo "Uploading release $RELEASE..."
scp -q "${SSH_OPTS[@]}" "$BUNDLE" "$SSH_TARGET:/tmp/slipstream-$RELEASE.tar.gz"

ssh "${SSH_OPTS[@]}" "$SSH_TARGET" "sudo bash -s" <<REMOTE
set -euo pipefail
dir=$APP/releases/$RELEASE
mkdir -p "\$dir"
tar -xzf /tmp/slipstream-$RELEASE.tar.gz -C "\$dir"
rm -f /tmp/slipstream-$RELEASE.tar.gz
chown -R slipstream:slipstream "\$dir"
ln -sfn "\$dir" $APP/current
systemctl restart slipstream
for i in \$(seq 1 30); do
  curl -sf http://127.0.0.1:8795/api/v1/health/ready >/dev/null && break
  sleep 1
done
curl -sf http://127.0.0.1:8795/api/v1/health/ready >/dev/null || { echo "Health check failed"; journalctl -u slipstream -n 30 --no-pager; exit 1; }
ls -1dt $APP/releases/* | tail -n +4 | xargs -r rm -rf
echo "Release $RELEASE is live."
REMOTE
