#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
if [ -d "$HOME/mamba/envs/chromelibs/lib" ]; then
 export LD_LIBRARY_PATH="$HOME/mamba/envs/chromelibs/lib:$LD_LIBRARY_PATH"
 export PATH="$HOME/mamba/envs/chromelibs/bin:$HOME/bin:$PATH"
fi
# Chromium runs in headful mode; use a fresh virtual display with known dimensions.
XVFB_PID=""
if [ -z "${DISPLAY:-}" ]; then
 if ! command -v Xvfb >/dev/null 2>&1; then
  echo "Xvfb is missing. Run ./setup-libs.sh, then retry."
  exit 1
 fi

 XVFB_LOG="/tmp/remote-browser-xvfb.log"
 XVFB_DISPLAY_FILE="$(mktemp)"
 echo "== Starting a fresh Xvfb display at 1280x800 =="
 Xvfb -displayfd 3 -screen 0 1280x800x24 -ac -nolisten tcp 3>"$XVFB_DISPLAY_FILE" >"$XVFB_LOG" 2>&1 &
 XVFB_PID=$!

 XVFB_DISPLAY_NUM=""
 for _ in $(seq 1 50); do
  if [ -s "$XVFB_DISPLAY_FILE" ]; then
   XVFB_DISPLAY_NUM="$(head -n 1 "$XVFB_DISPLAY_FILE" | tr -d '[:space:]')"
   break
  fi
  if ! kill -0 "$XVFB_PID" 2>/dev/null; then
   break
  fi
  sleep 0.1
 done
 rm -f "$XVFB_DISPLAY_FILE"

 if [ -z "$XVFB_DISPLAY_NUM" ]; then
  echo "Xvfb failed to start. Log: $XVFB_LOG"
  cat "$XVFB_LOG" || true
  kill "$XVFB_PID" 2>/dev/null || true
  wait "$XVFB_PID" 2>/dev/null || true
  exit 1
 fi

 export DISPLAY=":$XVFB_DISPLAY_NUM"
 echo "Using DISPLAY=$DISPLAY"
 trap 'if [ -n "$XVFB_PID" ]; then kill "$XVFB_PID" 2>/dev/null || true; wait "$XVFB_PID" 2>/dev/null || true; fi' EXIT
fi
[ -d node_modules ] || npm install --no-audit --no-fund
if ! ls "$HOME"/browser/chrome/*/chrome-linux64/chrome >/dev/null 2>&1; then npx --yes @puppeteer/browsers install chrome@stable --path "$HOME/browser"; fi
export CHROME_PATH="$(ls "$HOME"/browser/chrome/*/chrome-linux64/chrome | head -n1)"
missing=$(ldd "$CHROME_PATH" 2>/dev/null | grep "not found" || true)
if [ -n "$missing" ]; then echo "$missing"; echo "Run ./setup-libs.sh first."; exit 1; fi
if [ -z "$PORT" ]; then PORT=8077; fi
export PORT
node server.js
