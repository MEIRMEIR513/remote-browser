#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
if [ -d "$HOME/mamba/envs/chromelibs/lib" ]; then
 export LD_LIBRARY_PATH="$HOME/mamba/envs/chromelibs/lib:$LD_LIBRARY_PATH"
 export PATH="$HOME/mamba/envs/chromelibs/bin:$HOME/bin:$PATH"
fi
[ -d node_modules ] || npm install --no-audit --no-fund
if ! ls "$HOME"/browser/chrome/*/chrome-linux64/chrome >/dev/null 2>&1; then npx --yes @puppeteer/browsers install chrome@stable --path "$HOME/browser"; fi
export CHROME_PATH="$(ls "$HOME"/browser/chrome/*/chrome-linux64/chrome | head -n1)"
missing=$(ldd "$CHROME_PATH" 2>/dev/null | grep "not found" || true)
if [ -n "$missing" ]; then echo "$missing"; echo "Run ./setup-libs.sh first."; exit 1; fi
if [ -z "$PORT" ]; then PORT=8078; fi
export PORT
exec node server.js
