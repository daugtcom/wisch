#!/usr/bin/env bash
# Build, pack, install outside the repository, and exercise the real CLI/MCP.
set -euo pipefail

REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
VERSION=$(node -p "require('$REPO/packaging/npm/wisch/package.json').version")
WORK=$(mktemp -d "${TMPDIR:-/tmp}/wisch-verify.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

size() {
  stat -c%s "$1" 2>/dev/null || stat -f%z "$1"
}

cd "$REPO"
# The toolchain versions of mise.toml. Needs `mise env` (node and rust) and `npm ci`.
eval "$(mise env -s bash)"

echo "=== Build the web app of wisch ui ==="
mise run build:ui

echo "=== Build host binary ==="
# Build for the explicit host triplet: staging prefers target/<triplet>, so a
# plain build could leave an older binary there to be packed instead.
HOST=$(rustc -vV | awk '/^host:/{print $2}')
WISCH_UI_DIST=dist-ui/client cargo build --locked --release -p wisch-cli --target "$HOST"
node packaging/collect-notices.mjs --out target/notices

echo "=== Stage npm packages ==="
node packaging/npm/stage-packages.js --version "$VERSION" --out "$WORK/dist"

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) native="daugt-wisch-darwin-arm64-$VERSION.tgz"; native_pkg="@daugt/wisch-darwin-arm64" ;;
  Darwin-x86_64) native="daugt-wisch-darwin-x64-$VERSION.tgz"; native_pkg="@daugt/wisch-darwin-x64" ;;
  Linux-x86_64) native="daugt-wisch-linux-x64-$VERSION.tgz"; native_pkg="@daugt/wisch-linux-x64" ;;
  Linux-aarch64|Linux-arm64) native="daugt-wisch-linux-arm64-$VERSION.tgz"; native_pkg="@daugt/wisch-linux-arm64" ;;
  MINGW*|MSYS*|CYGWIN*) native="daugt-wisch-windows-x64-$VERSION.tgz"; native_pkg="@daugt/wisch-windows-x64" ;;
  *) echo "Unsupported host: $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac

echo "=== Install packed tarballs outside the repository ==="
mkdir -p "$WORK/install"
cd "$WORK/install"
npm init -y >/dev/null
npm install --no-audit --no-fund \
  "$WORK/dist/wisch-$VERSION.tgz" \
  "$WORK/dist/$native"
NATIVE_PKG="$native_pkg" node -e "
  const fs = require('node:fs');
  const path = require('node:path');
  const pkg = JSON.parse(fs.readFileSync(path.join('node_modules', process.env.NATIVE_PKG, 'package.json')));
  if (pkg.bin) throw new Error('native package must not declare a bin entry');
  if (process.platform !== 'win32') {
    const real = fs.realpathSync('node_modules/.bin/wisch');
    if (!real.endsWith(path.join('wisch', 'bin', 'wisch.js'))) {
      throw new Error('node_modules/.bin/wisch bypasses the starter: ' + real);
    }
  }
"

echo "=== Run the installed CLI ==="
./node_modules/.bin/wisch --version
./node_modules/.bin/wisch init --name "Smoke Test" --language en-GB --currency EUR
mkdir -p docs
printf '# Offer\n\nA smoke test document.\n' > docs/offer.md
./node_modules/.bin/wisch validate docs/offer.md
./node_modules/.bin/wisch render docs/offer.md
test -f docs/offer.pdf
echo "PDF OK"

echo "=== MCP initialize / tools-list ==="
node "$REPO/packaging/smoke/mcp-smoke.mjs" . --read-only >/dev/null

echo "=== wisch ui ==="
node "$REPO/packaging/smoke/ui-smoke.mjs"

echo "=== Measurements ==="
echo "starter tarball: $(size "$WORK/dist/wisch-$VERSION.tgz") bytes"
echo "native tarball: $(size "$WORK/dist/$native") bytes"
node -e "
  const { execFileSync } = require('node:child_process');
  const start = Date.now();
  execFileSync(process.execPath, ['node_modules/wisch/bin/wisch.js', '--version'], { stdio: 'ignore' });
  console.log('cold start: ' + (Date.now() - start) + ' ms');
"
echo "All local verification steps passed."
