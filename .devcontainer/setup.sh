#!/usr/bin/env bash
# Installs what this repo's checks need and runs none of them. Claude, Codex and
# Antigravity cloud sessions run it (CLOUD-SETUP.md). Finished work is skipped,
# so it is safe to run again.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

readonly NODE_MAJOR=22 # the major CI uses (.github/workflows/ci.yml)
readonly NODE_HOME=/opt/node$NODE_MAJOR

as_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }

# Installs CI's Node only when the machine has an older one or none. The links
# go on the default PATH because a session does not see this script's PATH.
install_node() {
  local base=https://nodejs.org/dist/latest-v$NODE_MAJOR.x arch scratch archive tool
  [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -lt "$NODE_MAJOR" ] || return 0
  case "$(uname -m)" in aarch64 | arm64) arch=arm64 ;; *) arch=x64 ;; esac
  scratch=$(mktemp -d)
  curl -fsSL --retry 3 -o "$scratch/sums" "$base/SHASUMS256.txt"
  archive=$(sed -n "s/^[0-9a-f]*  \(node-.*-linux-$arch\.tar\.gz\)\$/\1/p" "$scratch/sums")
  curl -fsSL --retry 3 -o "$scratch/$archive" "$base/$archive"
  (cd "$scratch" && grep " $archive\$" sums | sha256sum --check --quiet)
  as_root mkdir -p "$NODE_HOME"
  as_root tar -xzf "$scratch/$archive" -C "$NODE_HOME" --strip-components=1 --no-same-owner
  for tool in node npm npx; do as_root ln -sf "$NODE_HOME/bin/$tool" "/usr/local/bin/$tool"; done
  rm -rf "$scratch"
  hash -r
}

# npm writes node_modules/.package-lock.json last, so a copy newer than the lock
# file means that install finished.
npm_target() {
  local dir=$1 target=$2
  [ "$dir/node_modules/.package-lock.json" -nt "$dir/package-lock.json" ] || make "$target"
}

browser_ready() {
  (cd src/website && node -e '
    const { chromium } = require("@playwright/test");
    process.exit(require("node:fs").existsSync(chromium.executablePath()) ? 0 : 1);') 2>/dev/null
}

# The website tests read the films, and a cloud clone holds only Git LFS pointers.
# git-lfs lists a file it has not downloaded with "-".
pull_media() {
  if ! command -v git-lfs >/dev/null; then
    as_root apt-get update -qq
    as_root apt-get install -y -qq --no-install-recommends git-lfs >/dev/null
  fi
  git lfs ls-files | grep -q '^[0-9a-f]* - ' || return 0
  git lfs install --local --skip-repo
  git lfs pull
}

install_node
pull_media
npm_target src/too-many-cooks _setup_mcp
npm_target src/too_many_cooks_vscode_extension _setup_vsix
npm_target src/website _setup_website
browser_ready || make _setup_browsers
