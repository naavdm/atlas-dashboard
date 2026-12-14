# Atlas Dashboard 0.1.0-beta.6

**Windows and Linux desktop beta · 14 December 2026**

Choose one installer, open Atlas and pick your layout. The app includes its own runtime, works offline and saves your workspace on your computer. No terminal or account needed for the dashboard.

| Download | How to start |
| --- | --- |
| [Windows 10 and 11 · x64](https://github.com/naavdm/atlas-dashboard/releases/download/v0.1.0-beta.6/Atlas-Dashboard-0.1.0-beta.6-Setup.exe) | Open Setup, select **Install** and choose **Finish**. Use the Start menu to return later. |
| [Ubuntu 22.04+ and Debian 12+ · amd64](https://github.com/naavdm/atlas-dashboard/releases/download/v0.1.0-beta.6/atlas-dashboard-0.1.0-beta.6-amd64.deb) | Open the package with your software installer. Choose **Install**, then open Atlas Dashboard in Applications. |
| `atlas-dashboard-0.1.0-beta.6-linux.tar.gz` | Linux browser edition with Bash, Node.js 22.16+ and util-linux. |
| `atlas-dashboard-0.1.0-beta.6-source.tar.gz` | Editable source, dependency lock, tests and packaging scripts. |

**Unsigned beta.** Windows may flag an unknown publisher. Verify your download against `SHA256SUMS`. Follow your device’s software installation policy. The desktop app was exercised on Linux. Windows installation, reinstallation and removal were checked under Wine. Native Windows testing is still needed.

![Set up Atlas on your desktop](https://raw.githubusercontent.com/naavdm/atlas-dashboard/v0.1.0-beta.6/docs/setup.png)

## Your first minute with Atlas

1. Name your workspace. Choose **Overview** to see all eight built-in widgets, **Focus** for a timer beside your notes, or **Planner** for deadlines and tasks.
2. Select **Create dashboard**. Add a task with a project name. Open the Projects card to plan a release.
3. Select **Customize Home** to move or hide widgets. The title bar menu includes zoom, full screen, workspace files and optional [AI quota connections](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.6/docs/quota.md).

**Moving from the Linux browser beta?** The desktop app uses a separate profile. Back up your work and follow the [migration instructions](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.6/README.md#install-atlas) before creating a new workspace. Notes, timers and usage history stay in the original browser. Uninstalling the desktop app leaves your profile in place. Updates are manual.

The desktop app handles dashboard requests internally. The browser edition uses a loopback server without a login. Use a trusted computer. Project checks contact GitHub on demand. Optional quota tools require separate setup.

For feedback include your operating system, version and steps to reproduce the issue. Keep personal notes, account details and private workspace files out of public reports.

[MIT license](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.6/LICENSE) · [Atlas branding](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.6/BRANDING.md) · [Third-party notices](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.6/THIRD_PARTY.md)
