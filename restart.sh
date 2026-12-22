#!/usr/bin/env bash
set -Eeuo pipefail

REPO_URL="https://github.com/MEIRMEIR513/remote-browser.git"
BRANCH="1"
REPO_DIR="$HOME/remote-browser"
LOG_FILE="$HOME/remote-browser-server.log"

echo "== Remote Browser: preparing Cloud Shell =="

if ! command -v git >/dev/null 2>&1; then
  echo "ERROR: git is not installed."
  exit 1
fi

if [ ! -d "$REPO_DIR/.git" ]; then
  if [ -e "$REPO_DIR" ]; then
    echo "ERROR: $REPO_DIR exists but is not a Git repository."
    exit 1
  fi
  git clone --branch "$BRANCH" "$REPO_URL" "$REPO_DIR"
else
  git -C "$REPO_DIR" fetch origin "$BRANCH"
  if git -C "$REPO_DIR" show-ref --verify --quiet "refs/heads/$BRANCH"; then
    git -C "$REPO_DIR" checkout "$BRANCH"
  else
    git -C "$REPO_DIR" checkout -b "$BRANCH" "origin/$BRANCH"
  fi
  git -C "$REPO_DIR" pull --ff-only origin "$BRANCH"
fi

cd "$REPO_DIR"
chmod +x start.sh setup-libs.sh tunnel.sh

if [ ! -d "$HOME/mamba/envs/chromelibs/lib" ]; then
  echo "== Installing Chrome system libraries and audio tools =="
  ./setup-libs.sh
else
  echo "== Chrome libraries already installed; skipping setup =="
fi

echo "== Restarting Remote Browser to apply the latest code =="

if curl -fsS "http://127.0.0.1:8077/state" >/dev/null 2>&1; then
  if command -v fuser >/dev/null 2>&1; then
    fuser -k 8077/tcp >/dev/null 2>&1 || true
  elif command -v lsof >/dev/null 2>&1; then
    OLD_PIDS="$(lsof -tiTCP:8077 -sTCP:LISTEN || true)"
    if [ -n "$OLD_PIDS" ]; then
      kill $OLD_PIDS 2>/dev/null || true
    fi
  else
    echo "ERROR: port 8077 is occupied, but neither fuser nor lsof is installed."
    echo "Install psmisc or lsof, then run restart.sh again."
    exit 1
  fi

  STOPPED=0
  for _ in $(seq 1 20); do
    if ! curl -fsS "http://127.0.0.1:8077/state" >/dev/null 2>&1; then
      STOPPED=1
      break
    fi
    sleep 1
  done
  if [ "$STOPPED" -ne 1 ]; then
    echo "ERROR: the old server is still responding on port 8077."
    exit 1
  fi
fi

echo "== Starting Remote Browser server in background =="
nohup ./start.sh >"$LOG_FILE" 2>&1 </dev/null &
SERVER_PID=$!
echo "Server PID: $SERVER_PID"
echo "Server log: $LOG_FILE"

READY=0
for _ in $(seq 1 300); do
  if curl -fsS "http://127.0.0.1:8077/state" >/dev/null 2>&1; then
    READY=1
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    break
  fi
  sleep 1
done

if [ "$READY" -ne 1 ]; then
  echo "ERROR: server did not become ready. Last log lines:"
  tail -n 60 "$LOG_FILE" || true
  exit 1
fi

echo
echo "== Starting Dev Tunnel =="
echo "Keep this terminal open. Open the regular URL ending in .devtunnels.ms (not the -inspect URL)."
exec ./tunnel.sh
