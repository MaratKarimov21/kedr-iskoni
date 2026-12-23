#!/usr/bin/env bash
set -euo pipefail

REMOTE_URL="$(git remote get-url origin)"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

cp -R dist/. "$TMP_DIR/"
touch "$TMP_DIR/.nojekyll"

cd "$TMP_DIR"
git init -q -b gh-pages
git add -A
git commit -q -m "deploy: update GitHub Pages static bundle"
git push -f "$REMOTE_URL" gh-pages:gh-pages
echo "Deployed dist/ to gh-pages on $REMOTE_URL"
