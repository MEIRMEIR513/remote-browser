#!/usr/bin/env bash
# Exposes local port 8079 through Microsoft Dev Tunnels (supports WebSocket). Run in a SECOND Cloud Shell tab.
#   ./tunnel.sh            only you can open it (Microsoft login required in the browser)  <- safer
#   ANON=1 ./tunnel.sh     anyone with the URL can open it: use together with REQUIRE_TOKEN=1 TOKEN=... ./start.sh
set -e
mkdir -p "$HOME/bin"
export PATH="$HOME/bin:$HOME/.local/bin:$PATH"

if ! command -v devtunnel >/dev/null 2>&1; then
  echo "Installing devtunnel into \$HOME/bin ..."
  curl -sL https://aka.ms/DevTunnelCliInstall | bash || true
  if ! command -v devtunnel >/dev/null 2>&1; then
    curl -sL https://aka.ms/TunnelsCliDownload/linux-x64 -o "$HOME/bin/devtunnel"
    chmod +x "$HOME/bin/devtunnel"
  fi
fi

devtunnel user show >/dev/null 2>&1 || devtunnel user login -d   # prints a code; open the link and enter it

if [ "${ANON:-0}" = "1" ]; then
  exec devtunnel host -p 8079 --allow-anonymous
else
  exec devtunnel host -p 8079
fi
