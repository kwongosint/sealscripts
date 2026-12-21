#!/usr/bin/env bash
# Download the pinned PocketBase release.
#   scripts/get-pocketbase.sh                 → ./pocketbase/pocketbase for this machine (dev)
#   scripts/get-pocketbase.sh linux amd64 DIR → DIR/pocketbase for a server (used by deploy.sh)
set -euo pipefail

PB_VERSION="${PB_VERSION:-0.40.6}" # keep in sync with README.md and deploy.sh

os="${1:-$(uname -s | tr '[:upper:]' '[:lower:]')}"
arch="${2:-$(uname -m)}"
dest="${3:-$(cd "$(dirname "$0")/.." && pwd)/pocketbase}"
case "$arch" in
  x86_64 | amd64) arch=amd64 ;;
  aarch64 | arm64) arch=arm64 ;;
esac

mkdir -p "$dest"
if [ -x "$dest/pocketbase" ] && "$dest/pocketbase" --version 2>/dev/null | grep -q "version ${PB_VERSION}$"; then
  echo "PocketBase ${PB_VERSION} already in $dest"
  exit 0
fi

zip="pocketbase_${PB_VERSION}_${os}_${arch}.zip"
url="https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/${zip}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
echo "Downloading $url"
curl -fsSL -o "$tmp/$zip" "$url"
unzip -q -o "$tmp/$zip" pocketbase -d "$tmp"
mv "$tmp/pocketbase" "$dest/pocketbase"
chmod +x "$dest/pocketbase"
echo "PocketBase ${PB_VERSION} (${os}/${arch}) → $dest/pocketbase"
