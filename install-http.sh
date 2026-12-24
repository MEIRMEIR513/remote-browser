#!/usr/bin/env bash
# HTTP-only Remote Browser + Microsoft Dev Tunnel. Run: bash install-http.sh
set -euo pipefail
cd "$(dirname "$0")"
PORT="${PORT:-8079}"
mkdir -p "$HOME/bin"
export PATH="$HOME/bin:$HOME/.local/bin:$HOME/.devtunnel/bin:$PATH"

echo "[1/4] Installing Microsoft Dev Tunnels CLI..."
if ! command -v devtunnel >/dev/null 2>&1; then
  curl -fsSL https://aka.ms/DevTunnelCliInstall | bash
  export PATH="$HOME/bin:$HOME/.local/bin:$HOME/.devtunnel/bin:$PATH"
fi
command -v devtunnel >/dev/null 2>&1 || { echo "Could not find devtunnel after installation."; exit 1; }

echo "[2/4] GitHub sign-in (device-code flow)...
Run the displayed URL/code if the CLI asks you to complete sign-in."
devtunnel user login -g

echo "[3/4] Installing Node dependencies and Chrome..."
[ -d node_modules ] || npm install --no-audit --no-fund
if ! find "$HOME/browser/chrome" -path "*/chrome-linux64/chrome" -type f -print -quit 2>/dev/null | grep -q .; then
  npx --yes @puppeteer/browsers install chrome@stable --path "$HOME/browser"
fi
CHROME_PATH="$(find "$HOME/browser/chrome" -path "*/chrome-linux64/chrome" -type f -print -quit)"
[ -n "$CHROME_PATH" ] || { echo "Chrome installation failed."; exit 1; }
export CHROME_PATH PORT
missing="$(ldd "$CHROME_PATH" 2>/dev/null | grep "not found" || true)"
if [ -n "$missing" ]; then
  echo "Chrome is missing system libraries. Run ./setup-libs.sh, then rerun this script:"
  echo "$missing"
  exit 1
fi

echo "[4/4] Preparing audio capture (PulseAudio + FFmpeg)..."
if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v pulseaudio >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then
    sudo apt-get update
    sudo apt-get install -y ffmpeg pulseaudio
  else
    echo "Install ffmpeg and pulseaudio, then rerun this script."
    exit 1
  fi
fi
pulseaudio --start --exit-idle-time=-1
pactl load-module module-null-sink sink_name=rb_audio sink_properties=device.description=RemoteBrowserAudio >/dev/null 2>&1 || true

echo "[5/5] Starting the HTTP server and publishing its port anonymously..."
node server.js &
SERVER_PID=$!
cleanup(){ kill "$SERVER_PID" 2>/dev/null || true; }
trap cleanup EXIT INT TERM
for i in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:$PORT/" >/dev/null 2>&1; then break; fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then echo "Browser server failed to start."; exit 1; fi
  sleep 1
done
devtunnel host -p "$PORT" --allow-anonymous