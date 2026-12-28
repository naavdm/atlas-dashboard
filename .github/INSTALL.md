# Install Atlas Dashboard

**0.2.0-rc.4 · Release candidate** · [All files](https://github.com/naavdm/atlas-dashboard/releases/tag/v0.2.0-rc.4) · [Checksums](https://github.com/naavdm/atlas-dashboard/releases/download/v0.2.0-rc.4/SHA256SUMS) · [Upgrading an existing workspace](#upgrading)

Choose one download. The desktop apps include their runtime. **Standalone** is the simplest way to get started. It works offline without an Atlas account.

| Computer | Download | What to do after verification |
| --- | --- | --- |
| Windows 10 or 11, x64 | [Windows installer · EXE](https://github.com/naavdm/atlas-dashboard/releases/download/v0.2.0-rc.4/Atlas-Dashboard-0.2.0-rc.4-Setup.exe) | Run the installer. Choose **Install → Finish**, then open **Atlas Dashboard** from Start. |
| Ubuntu 22.04+ or Debian 12+, amd64 desktop | [Linux desktop · DEB](https://github.com/naavdm/atlas-dashboard/releases/download/v0.2.0-rc.4/atlas-dashboard-0.2.0-rc.4-amd64.deb) | Open in your package installer. Allow for system libraries. Launch **Atlas Dashboard** from Applications. |
| Linux with Node.js 22.16+, Bash and util-linux | [Browser launcher · TAR.GZ](https://github.com/naavdm/atlas-dashboard/releases/download/v0.2.0-rc.4/atlas-dashboard-0.2.0-rc.4-linux.tar.gz) | [Start on loopback](#linux-browser-edition) as a regular user. |
| Building it yourself | [Packaged source · TAR.GZ](https://github.com/naavdm/atlas-dashboard/releases/download/v0.2.0-rc.4/atlas-dashboard-0.2.0-rc.4-source.tar.gz) | Extract and follow [Build from source](../README.md#build-from-source). |

## Verify your download

These packages are **unsigned**. A matching checksum confirms the bytes match the published file. It cannot establish publisher identity. Use the repository's [release page](https://github.com/naavdm/atlas-dashboard/releases/tag/v0.2.0-rc.4), follow your device policy and stop if a check fails or your system blocks installation.

Download [SHA256SUMS](https://github.com/naavdm/atlas-dashboard/releases/download/v0.2.0-rc.4/SHA256SUMS) from the same release. Open a terminal in your downloads folder. Compare the **entire** result with the line for your exact filename. Uppercase and lowercase letters count the same.

**Windows · PowerShell**

```powershell
Get-FileHash -Algorithm SHA256 .\Atlas-Dashboard-0.2.0-rc.4-Setup.exe | Select-Object -ExpandProperty Hash
```

**Linux · run the line for your file**

```sh
sha256sum atlas-dashboard-0.2.0-rc.4-amd64.deb
sha256sum atlas-dashboard-0.2.0-rc.4-linux.tar.gz
sha256sum atlas-dashboard-0.2.0-rc.4-source.tar.gz
```

## First launch

![Desktop setup showing Standalone, Host a workspace and Connect to a host](images/modes.png)

- **Standalone** keeps the workspace on this computer. Existing desktop profiles continue to open locally.
- **Host a workspace** creates a separate shared workspace on a trusted machine. Keep Atlas running and the machine awake.
- **Connect to a host** opens that workspace on another device. Select a host, request access and compare all six digits before approving on the host.

Sharing requires [Tailscale setup and device approval](../desktop/CONNECTED.md). Every approved device has full workspace access. Changing modes leaves your existing workspace in place. To move it, export an encrypted backup and restore it into the new workspace. Verify the result before retiring the old one.

On a new workspace, choose [Plan my first day](../docs/start.md#plan-your-first-day) for a quick start. On desktop, **Ctrl+,** opens the Atlas menu. **F11** toggles full screen.

## Linux browser edition

After verifying the archive, use a fresh directory. Keep the launcher separate from the data folder.

```sh
tar -xzf atlas-dashboard-0.2.0-rc.4-linux.tar.gz
cd atlas-dashboard
./atlas
```

Open `http://127.0.0.1:3189` if a browser does not open. Stop with **Ctrl+C**. Use only a trusted computer. Other local users or applications may be able to access this address. There is no login on the launcher. Never forward its port or expose it to the network. For another device, use [Atlas Host](../desktop/CONNECTED.md).

## Upgrading

1. **Save a way back.** Save edits and record running timers. If available, use **Settings → Backup and recovery** to back up and verify. Keep the previous installer.
2. **Close Atlas completely.** Stop the host if you use it. Make a separate private copy of the full profile. Include the shared workspace and device registry on a host. See [storage locations](PRIVACY.md#files-to-protect).
3. **Update the same edition** under the same OS account. Rerun the Windows installer or upgrade the Linux package. For browser installs, extract into a new directory and use the same browser profile, host, port and reader options. A separately installed Linux host service needs [its own update](../host/README.md).
4. **Check your work.** Confirm the workspace, tasks, layouts and connections. For an existing profile, look in **Settings → Storage** for the verified upgrade copy. Keep the full backup. The automatic copy covers selected workspace files and is unencrypted.

If files are missing, stop before creating another workspace. [Follow the recovery guide](../docs/recovery.md) to check the profile or restore a closed copy with its matching version. Never open upgraded data with an older build.

[Get help](SUPPORT.md) · [Privacy and limits](PRIVACY.md) · [Back to Atlas](README.md)
