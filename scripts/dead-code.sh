#!/bin/bash
# Lists code nothing uses any more (files, exported functions, types), so removed features leave no trace behind.
# Run after every removal: it should shrink, and anything from the removed feature must NOT appear.
# Installs the checker into a temporary folder (nothing is added to the project). Usage: scripts/dead-code.sh [word ...]
# With words (for example: task distract timer) it also lists every line of the app that still mentions them.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; TMP="$(mktemp -d)"; cd "$TMP"
npm init -y >/dev/null 2>&1; npm i --no-audit --no-fund --loglevel=error knip@5 typescript@5.5 >/dev/null 2>&1
cat > knip.json <<'JSON'
{ "entry": ["index.ts", "App.tsx", "src/**/*.test.ts", "scripts/*.mjs"], "project": ["src/**/*.{ts,tsx}", "App.tsx", "index.ts"], "ignoreDependencies": [".*"], "ignoreBinaries": [".*"], "ignoreUnresolved": [".*"] }
JSON
cd "$ROOT"
"$TMP/node_modules/.bin/knip" --config "$TMP/knip.json" --no-progress --include files,exports,types || true
for w in "$@"; do echo; echo "== still mentions \"$w\":"; grep -rniE "$w" src App.tsx modules/tint-app-blocker/android/src --include=*.ts --include=*.tsx --include=*.kt --include=*.xml | cut -c1-170 || true; done
