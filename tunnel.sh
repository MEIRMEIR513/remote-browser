#!/usr/bin/env bash
set -e
mkdir -p "$HOME/bin"
export PATH="$HOME/bin:$HOME/.local/bin:$PATH"
if ! command -v devtunnel >/dev/null 2>&1; then
 curl -sL https://aka.ms/DevTunnelCliInstall | bash || true
 if ! command -v devtunnel >/dev/null 2>&1; then curl -sL https://aka.ms/TunnelsCliDownload/linux-x64 -o "$HOME/bin/devtunnel"; chmod +x "$HOME/bin/devtunnel"; fi
fi
devtunnel user show >/dev/null 2>&1 || devtunnel user login -d
if [ "$ANON" = "1" ]; then exec devtunnel host -p 8079 --allow-anonymous; else exec devtunnel host -p 8079; fi
