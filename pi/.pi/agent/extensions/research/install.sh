#!/bin/sh
set -eu

# The extension directory is a Stow source, not a place for npm's generated files.
dir="${XDG_DATA_HOME:-$HOME/.local/share}/pi-research"
mkdir -p "$dir"
cp "$(dirname "$0")/package.json" "$dir/"
npm install --prefix "$dir" --ignore-scripts --no-fund --no-audit
