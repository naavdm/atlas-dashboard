# Atlas Host

Atlas Host is an optional Linux service for one person using several computers.
All approved browsers open the same workspace on the host. A device with the ordinary Windows or Linux app still opens its own local copy. Running a host never migrates or merges those copies automatically.

## Pairing

On Windows or Linux, choose **Connect to a host** to find this service on port 8461. For a browser or another port, use the private HTTPS address. On the host computer, open the same workspace and review pending requests from the network icon or welcome screen. Only approve a matching six-digit code on a device you trust. Same-account clients can request access, but only the host computer can grant it. Tickets expire after five minutes and disappear on restart. A declined request has a one-minute cooldown. A new Tailscale identity needs fresh approval even if its name is unchanged. Revoke a stale device name before reusing it.

## First connection

1. On a private, always-on Linux computer with systemd, install Node 22.16 or later, Tailscale and flock. Use the system Tailscale daemon and sign in with your own untagged device. The client must use that same owner. The host checks the Linux loopback peer via /proc/net/tcp and fails closed if the daemon runs without root privileges or the table is inaccessible.
2. Build Atlas in a clean checkout with npm ci and npm run build. In the project folder run the command below with the Tailscale computer name of the first client and an unused HTTPS port. The installer expects Node, flock and Tailscale in /usr/bin. The user must have permission to use Tailscale Serve.
3. Save the private address printed by the installer. Open that exact address on the approved device with Tailscale running. Use a bookmark or the browser’s Install option if available. The network icon in the header shows the current connection and approved computers.
4. Either create a new workspace once or choose Restore backup. For a transfer, open the standalone app first, go to Settings → Backup and recovery → Export and download an encrypted file. Keep its password separately. When the host opens the restored workspace, check your projects, notes and tasks before making any changes. After setup, use Import and Keep both workspaces if an existing workspace should also be retained. Changing the active workspace affects all connected devices. Keep the original app and backup until you have verified the transfer.

```sh
bash host/install.sh MY-DESKTOP 8461
systemctl --user status atlas-host.service
loginctl show-user "$USER" -p Linger
```

If Linger is disabled, the user service may stop at logout. Check the user service after a reboot. Only the new Atlas Host unit and a dedicated private route are needed. Never enable Funnel for this service.

## What follows you

| Shared through the host | Local to each browser or machine |
| --- | --- |
| Tasks, projects, goals, routines, notes and saved time entries | Quick Note text, active timer state, privacy cover and notifications |
| Saved planner records, calendars and deadlines | Theme, browser permissions, pinned screen profile and display overrides |
| Home layout, templates and widget settings when layout sync is enabled | Layout edits while layout sync is paused |
| Data recorded in this workspace and supported host integrations | Local agent logs, external app sessions, browser history and standalone app data |

The normal Notes page is shared. Quick Note is browser storage. Portable exports leave out connection secrets and source caches. A new host does not read the computer owner's Codex, Claude or Hermes folders. Reconnect any supported sources using the shared workspace. Local paths and tools on a client computer are not available to the server.

The browser needs the host for initial load and for committed changes. With an open workspace, a network interruption leaves the last loaded data in memory. Keep the tab open and check unsaved edits after reconnection. There is no general offline write queue. The Home layout editor has its own existing local draft and conflict handling. A concurrent edit can require review. Copy drafts before reloading after a workspace switch.

## Manage access from the host

```sh
hostctl="$HOME/.local/lib/atlas-host/host/atlas-host.mjs"
node "$hostctl" status
node "$hostctl" allow MY-LAPTOP
node "$hostctl" revoke MY-LAPTOP
systemctl --user restart atlas-host.service
systemctl --user disable --now atlas-host.service
```

The commands above are examples to use individually. Revocation applies to new requests immediately. A visible tab checks again after at most one normal 15-second wait plus network delay. A suspended or offline tab can retain data it has already displayed. Revoking a device does not erase its local copies. Only authorize private, trusted computers. Other users on a computer that shares its Tailscale session may have the same access. Each approved computer has full workspace access, including exports, restore and changes to integrations.

The service runs its own build from ~/.local/lib/atlas-host. The private configuration and workspace live in ~/.local/share/atlas-host. The source checkout and temporary preview folders are never the live data store. Keep this location private. Back up the entire data directory with the service stopped before upgrading. An encrypted portable export is useful for transfer but excludes provider secrets. Stopping the service removes only its foreground Serve route and keeps the data. The installer refuses to overwrite an existing installation. No public release or automatic host update is configured.

## Verification

Run the following checks after building. The two live scripts require the quality dependencies and installed Chromium, the owner’s Tailscale account and an unused port. Each creates its own temporary approved-host-only workspace. Never supply an existing service address or production data directory.

```sh
node --test tests/atlas-host.test.mjs tests/preview.test.mjs tests/workspaces.test.mjs
node quality/host-live.cjs 8463
node quality/host-live.cjs 8463 --transfer
node quality/host-transfer.cjs 8463
```
