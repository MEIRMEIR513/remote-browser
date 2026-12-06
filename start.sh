#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
if [ -d "$HOME/mamba/envs/chromelibs/lib" ]; then
 export LD_LIBRARY_PATH="$HOME/mamba/envs/chromelibs/lib:$LD_LIBRARY_PATH"
 export PATH="$HOME/mamba/envs/chromelibs/bin:$HOME/bin:$PATH"
fi
# Chromium runs in headful mode; provide a virtual display on display-less hosts.
XVFB_PID=""
if [ -z "${DISPLAY:-}" ]; then
 if ! command -v Xvfb >/dev/null 2>&1; then
  echo "Xvfb is missing. Run ./setup-libs.sh, then retry."
  exit 1
 fi
 XVFB_DISPLAY_NUM="${XVFB_DISPLAY_NUM:-99}"
 Xvfb ":$XVFB_DISPLAY_NUM" -screen 0 1280x800x24 -ac -nolisten tcp >/tmp/remote-browser-xvfb.log 2>&1 &
 XVFB_PID=$!
 export DISPLAY=":$XVFB_DISPLAY_NUM"
 sleep 1
 if ! kill -0 "$XVFB_PID" 2>/dev/null; then
  echo "Xvfb failed to start. Log: /tmp/remote-browser-xvfb.log"
  cat /tmp/remote-browser-xvfb.log
  exit 1
 fi
 trap 'if [ -n "$XVFB_PID" ]; then kill "$XVFB_PID" 2>/dev/null || true; fi' EXIT
fi
[ -d node_modules ] || npm install --no-audit --no-fund
if ! ls "$HOME"/browser/chrome/*/chrome-linux64/chrome >/dev/null 2>&1; then npx --yes @puppeteer/browsers install chrome@stable --path "$HOME/browser"; fi
export CHROME_PATH="$(ls "$HOME"/browser/chrome/*/chrome-linux64/chrome | head -n1)"
missing=$(ldd "$CHROME_PATH" 2>/dev/null | grep "not found" || true)
if [ -n "$missing" ]; then echo "$missing"; echo "Run ./setup-libs.sh first."; exit 1; fi
if [ -z "$PORT" ]; then PORT=8077; fi
export PORT
node server.js
