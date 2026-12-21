#!/usr/bin/env bash
# Build and deploy Sealscripts Signals to the VPS.
#
#   DEPLOY_HOST=signals@203.0.113.10 scripts/deploy.sh
#
# Optional: DEPLOY_DIR (default /home/signals/app), PB_ARCH (amd64 | arm64, default amd64).
# The server needs: rsync, the `signals` systemd unit (scripts/signals.service) and a
# sudoers rule letting the deploy user run `systemctl restart signals` (see README).
set -euo pipefail
cd "$(dirname "$0")/.."

PB_VERSION="0.40.6" # pinned; keep in sync with README.md and scripts/get-pocketbase.sh
DEPLOY_HOST="${DEPLOY_HOST:?Set DEPLOY_HOST, e.g. signals@203.0.113.10}"
DEPLOY_DIR="${DEPLOY_DIR:-/home/signals/app}"
PB_ARCH="${PB_ARCH:-amd64}"

echo "==> Scoring tests"
npm ci --silent
npm test --silent

echo "==> Building web app"
(cd web && npm ci --silent && npm run build)
rm -rf pb_public
cp -r web/build pb_public

echo "==> PocketBase ${PB_VERSION} linux/${PB_ARCH}"
PB_VERSION="$PB_VERSION" scripts/get-pocketbase.sh linux "$PB_ARCH" "pocketbase/dist-linux-${PB_ARCH}"

echo "==> Uploading to ${DEPLOY_HOST}:${DEPLOY_DIR}"
ssh "$DEPLOY_HOST" "mkdir -p '$DEPLOY_DIR'"
rsync -az "pocketbase/dist-linux-${PB_ARCH}/pocketbase" "$DEPLOY_HOST:$DEPLOY_DIR/pocketbase"
# seed.pb.js is for local development only and never goes to the server.
rsync -az --delete --exclude 'seed.pb.js' pb_hooks/ "$DEPLOY_HOST:$DEPLOY_DIR/pb_hooks/"
rsync -az --delete pb_migrations/ "$DEPLOY_HOST:$DEPLOY_DIR/pb_migrations/"
rsync -az --delete pb_public/ "$DEPLOY_HOST:$DEPLOY_DIR/pb_public/"

echo "==> Restarting"
ssh "$DEPLOY_HOST" "sudo systemctl restart signals && sleep 2 && systemctl is-active signals"
echo "Done: https://signals.sealscripts.com"
