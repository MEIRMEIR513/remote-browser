#!/usr/bin/env bash
# Installs everything under $HOME (no sudo / apt / docker) and starts the server.
set -e
cd "$(dirname "$0")"

# system libraries installed by setup-libs.sh (micromamba), if present
if [ -d "$HOME/mamba/envs/chromelibs/lib" ]; then
  export LD_LIBRARY_PATH="$HOME/mamba/envs/chromelibs/lib:${LD_LIBRARY_PATH:-}"
fi

[ -d node_modules ] || npm install --no-audit --no-fund

if ! ls "$HOME"/browser/chrome/*/chrome-linux64/chrome >/dev/null 2>&1; then
  npx --yes @puppeteer/browsers install chrome@stable --path "$HOME/browser"
fi
CHROME_PATH=$(ls "$HOME"/browser/chrome/*/chrome-linux64/chrome | head -n1)
export CHROME_PATH

missing=$(ldd "$CHROME_PATH" 2>/dev/null | grep "not found" || true)
if [ -n "$missing" ]; then
  echo "Missing shared libraries for Chrome:"
  echo "$missing"
  echo "Run ./setup-libs.sh first, then ./start.sh again."
  exit 1
fi

# Optional environment variables:
#   PROXY=socks5://127.0.0.1:1055     route Chrome through a proxy
#   REQUIRE_TOKEN=1 TOKEN=MyPass123   require ?token=MyPass123 in the URL
#   TZ_NAME=Asia/Jerusalem LANG_TAG=he-IL   identity; match it to the exit IP's country
#   WEBGL=1                           enable software WebGL
exec node server.js
