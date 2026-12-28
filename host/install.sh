#!/usr/bin/env bash
# Install only the new private host. Never write into a standalone workspace.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
prefix="$HOME/.local/lib/atlas-host"
unit="$HOME/.config/systemd/user/atlas-host.service"
data="$HOME/.local/share/atlas-host"
unset ATLAS_HOST_DIR
[[ -x /usr/bin/node && -x /usr/bin/flock && -x /usr/bin/tailscale ]]
node --input-type=module -e 'import {verifyBuild} from "./build-state.mjs"; verifyBuild()'
if [[ -e "$unit" || -e "$prefix" || -e "$data" ]]; then
  echo "Existing Atlas Host found. Keep the existing devices and workspace." >&2
  exit 1
fi
node host/atlas-host.mjs init "${1:-}" "${2:-8461}"
mkdir -p "$prefix/host" "$(dirname "$unit")"
cp -R dist "$prefix/"
cp host/atlas-host.mjs "$prefix/host/"
cp LICENSE BRANDING.md THIRD_PARTY.md "$prefix/"
cat >"$unit" <<'UNIT'
[Unit]
Description=Atlas Host private workspace
After=network-online.target
StartLimitIntervalSec=0
[Service]
Type=simple
WorkingDirectory=%h/.local/share/atlas-host
ExecStart=/usr/bin/node %h/.local/lib/atlas-host/host/atlas-host.mjs run
Environment=PATH=/usr/bin:/bin
UMask=0077
Restart=always
RestartSec=10
TimeoutStopSec=15
KillMode=mixed
NoNewPrivileges=true
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now atlas-host.service
