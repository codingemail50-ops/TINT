#!/bin/bash
# Checks every screen and component for the React mistake that crashed the schedule on 2 Dec ("Rendered more hooks than during
# the previous render"): a hook (useState, useAnimatedStyle, ...) used after an early `return`, inside an `if`, or in a loop.
# Also lists unused imports and variables (warnings). It installs the checker into a temporary folder (nothing is added to the project). Usage: scripts/check-hooks.sh
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
cd "$TMP"
npm init -y >/dev/null 2>&1
npm i --no-audit --no-fund --loglevel=error eslint@8.57.0 eslint-plugin-react-hooks@4.6.2 @typescript-eslint/parser@7.18.0 @typescript-eslint/eslint-plugin@7.18.0 typescript@5.5 >/dev/null
cat > eslintrc.json <<'JSON'
{ "root": true, "parser": "@typescript-eslint/parser",
  "parserOptions": { "ecmaVersion": 2022, "sourceType": "module", "ecmaFeatures": { "jsx": true } },
  "plugins": ["react-hooks", "@typescript-eslint"], "rules": { "react-hooks/rules-of-hooks": "error" } }
JSON
cat > unused.json <<'JSON'
{ "root": true, "parser": "@typescript-eslint/parser",
  "parserOptions": { "ecmaVersion": 2022, "sourceType": "module", "ecmaFeatures": { "jsx": true } },
  "plugins": ["@typescript-eslint"], "rules": { "@typescript-eslint/no-unused-vars": ["warn", { "argsIgnorePattern": "^_", "varsIgnorePattern": "^_", "caughtErrors": "none" }] } }
JSON
cd "$ROOT"
"$TMP/node_modules/.bin/eslint" --no-eslintrc --no-inline-config -c "$TMP/eslintrc.json" --resolve-plugins-relative-to "$TMP" --ext .ts,.tsx src App.tsx
echo "HOOKS OK"
# unused imports and variables (a warning list, to clean up after removing a feature; it does not fail the check)
"$TMP/node_modules/.bin/eslint" --no-eslintrc --no-inline-config -c "$TMP/unused.json" --resolve-plugins-relative-to "$TMP" --ext .ts,.tsx src App.tsx -f unix || true
