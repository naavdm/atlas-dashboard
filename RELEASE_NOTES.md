# Atlas Dashboard 0.1.0-beta.3

Claude Code and custom widgets · Linux · 14 December 2026

- **Build your own widget.** Try the Workday tracker from **Customize Home → Widget library → My widget**. [Adapt the starter in React](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.3/docs/widgets.md) and rebuild to change what it shows.
- **Track Claude Code quota.** Run `./atlas --claude-setup` to print the status line configuration. Follow the [setup guide](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.3/docs/quota.md#claude-code) and start with `./atlas --claude`. Reading availability depends on your account and Claude Code session. The helper uses only the five-hour and seven-day usage readings.
- **Switch providers.** Start with `./atlas --codex --claude` to select either source in the AI quota widget. Each has separate browser history. The default `./atlas` command still works offline.

**Upgrading from beta.1 or beta.2?** Stop Atlas and back up your data first. Existing layouts keep new widgets hidden. Older versions may be unable to read a layout saved by beta.3, so keep your backup for rollback.

The code and documentation use the [MIT License](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.3/LICENSE). The Atlas name and artwork have [separate branding terms](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.3/BRANDING.md). See the [third-party notices](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.3/THIRD_PARTY.md) for bundled libraries and fonts.

## What to try

- Select a deadline, track the days remaining and see when it becomes overdue.
- Start a 15, 25 or 45 minute focus session. Pause or reset it from Home.
- Add a quick note and reopen the same browser profile to see it again.
- Use **Customize Home** to move and resize widgets, preview screen sizes, and save layouts as templates. Try exporting a layout and importing it back.

## Choose a download

| File | Use |
| --- | --- |
| `atlas-dashboard-0.1.0-beta.3-linux.tar.gz` | Ready to run with Node.js 22.16+, Bash and util-linux on Linux. No npm install required. |
| `atlas-dashboard-0.1.0-beta.3-source.tar.gz` | Editable source, dependency lock, tests and packaging script. |
| `SHA256SUMS` | SHA-256 checksums for both archives. |

Follow the [installation guide](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.3/README.md) to verify and run the download.

## Before testing

This beta is for one trusted computer. Atlas has no login or hosted account sync. Quota integrations are optional. The Claude Code helper keeps writing snapshots when configured, even if Atlas is closed. Remove the helper from your status line to stop it. Other programs and users on the same machine can access the running server. The screen previews do not provide remote access.

Use the same browser profile and port for the quick note and timer. Save important notes separately. Stop Atlas and back up `~/.atlas-local` before testing over an existing local workspace.

## Reporting problems

Include the release version, Linux distribution, Node.js and browser versions, steps to reproduce, and what you expected to happen. Use an example workspace and remove personal data from screenshots and logs. Keep security details and workspace files out of public reports.
