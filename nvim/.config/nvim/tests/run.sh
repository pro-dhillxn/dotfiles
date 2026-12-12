#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT

XDG_CONFIG_HOME="$tmp/config" \
XDG_STATE_HOME="$tmp/state" \
XDG_CACHE_HOME="$tmp/cache" \
NVIM_TEST_DIR="$tmp" \
    nvim --headless -u NONE -n -i NONE -l tests/headless.lua
