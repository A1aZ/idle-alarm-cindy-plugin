#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ "$(uname -s)" != Darwin ]; then
  printf '%s\n' 'Run this check on macOS.' >&2
  exit 1
fi
if ! /usr/bin/xcode-select -p >/dev/null 2>&1; then
  printf '%s\n' 'Run xcode-select --install to install the macOS compiler.' >&2
  exit 1
fi
node -e 'require("./plugin/node/compiler.cjs").createCompiler()().then(console.log, error => { console.error(error); process.exitCode = 1; })'
