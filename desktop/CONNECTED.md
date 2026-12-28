# Atlas desktop connections

The app offers three choices the first time you open it. An upgrade with a local workspace starts in Standalone, so you can keep working. To switch later, click **Atlas Dashboard** or **Atlas Host** in the window title bar, or press **Ctrl+,**, and choose **Change workspace mode**.

## Standalone

Everything runs on this computer. Atlas keeps the existing desktop workspace, OS credential store and device integrations. No Tailscale sign-in is required. Switching modes does not upload, delete or merge this data.

## Connect to a host

1. Sign in to Tailscale using the account that owns both computers.
2. Choose **Connect to a host**. Select the host by name. Atlas checks one private HTTPS endpoint on online computers on your account, plus a previously saved address. Discovery runs only while setting up a connection. Use **Refresh** to retry.
3. An approved computer opens the workspace directly. Otherwise choose **Request access**. On the computer that runs the host, open its shared Atlas workspace and select **Device request** or the network icon. On the welcome screen, requests appear directly. Only approve a device you recognize when both six-digit codes match.
4. Approval grants the device full access to the shared workspace. The requesting app opens automatically and remembers the verified host. You can cancel, decline or wait five minutes for a request to expire. Restarting the host clears all pending requests.
5. For a custom port or older host, expand **Use a private address**. The default is 8461. A phone browser needs the private address once, then can request access on the page. A host older than rc.3 requires manual device approval.

The app remembers the host identity. It checks that identity on reopening and retries when the host is temporarily offline. It never silently creates a separate local workspace because the network failed. Only confirmed saves are shared. Keep unsaved drafts open until connectivity returns. A host whose Tailscale identity changed must be checked again. Switch to Standalone before deliberately connecting to a replacement with the same address.

An Atlas Host is a trusted computer. It supplies the dashboard interface and stores all records entered into it. Connected windows have their own browser storage and cannot use the standalone application's folder picker, local tools or native credential bridge. A remote host cannot automatically read your client-side Codex or Claude logs. Appearance settings, pinned layouts and Quick Note text are specific to each browser or app profile.

## Host a workspace

Use this option on a computer that will stay awake. It requires the Tailscale desktop client with its CLI, an untagged personal device, HTTPS and permission to run Tailscale Serve. On Windows the service must be installed in its standard location. On Linux the connection check requires the system daemon and access to the local TCP table.

1. Choose **Host a workspace** and an unused port. Existing Serve routes, including an independently installed Atlas Host, are left alone.
2. Check only the computers and phones you trust with full access. No peers are selected by default. Choose **Start hosting**.
3. Create a workspace or use **Restore backup**. To move existing work, first export an encrypted file from the original workspace under **Settings → Backup and recovery**. Keep the original until you verify the new workspace. Provider credentials and source caches do not move through a portable export.
4. Open **Atlas Host → Copy private address**. On a client, select **Connect to a host**. To approve or revoke another device, use **Atlas Host → Manage devices** on the hosting computer, then **Save device access**.

This desktop host shares while the app runs. Minimizing keeps the host available. Closing the app or switching modes stops the private route. Reopening in Host mode starts it again. The separate Linux user service described in [the host guide](../host/README.md) can remain on independently of the desktop app. For an existing service, use Connect to a host and manage devices on that server. Do not start another host for the same workspace.

## Recovery and testing

The desktop profile is under the current user's application data folder, named Atlas Dashboard. Its workspace folder holds local records. The shared-host folder holds desktop host records and the approved-device list. The mode.json file stores the selected mode and the approved host address and identifier. Back up the entire profile with Atlas closed before an upgrade. Never share a live data directory between two servers.

For development, build with npm run build, install the quality dependencies and run the native test from a graphical Linux desktop. Use an unused private test port and an installed app executable. The test starts its own disposable profiles, approves no peers, and verifies changes in a second application instance.

```sh
TEST_APP=/opt/atlas-dashboard/atlas-dashboard node quality/native-modes.cjs 8463
```
