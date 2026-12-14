# Atlas Dashboard 0.1.0-beta.2

Codex quota tracking · Linux · 14 December 2026

See how much Codex quota you have left and when it resets. Switch between the usage windows your account reports and inspect up to seven days of local history.

Start with `./atlas --codex` to enable the widget using your signed-in Codex CLI. The regular `./atlas` command still works offline. See [setup and privacy](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.2/README.md#track-your-codex-quota).

**Upgrading from beta.1?** Stop Atlas and back up your data before switching. Your layouts and templates keep their existing widgets. Add **AI quota** through **Customize Home → Widget library**. A new **Overview** includes all six widgets. Once saved with beta.2, layouts may be unreadable by beta.1. Keep your backup if you plan to roll back.

The code and documentation use the [MIT License](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.2/LICENSE). The Atlas name and artwork have [separate branding terms](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.2/BRANDING.md). See the [third-party notices](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.2/THIRD_PARTY.md) for bundled libraries and fonts.

## What to try

- Select a deadline, track the days remaining and see when it becomes overdue.
- Start a 15, 25 or 45 minute focus session. Pause or reset it from Home.
- Add a quick note and reopen the same browser profile to see it again.
- Use **Customize Home** to move and resize widgets, preview screen sizes, and save layouts as templates. Try exporting a layout and importing it back.

## Choose a download

| File | Use |
| --- | --- |
| `atlas-dashboard-0.1.0-beta.2-linux.tar.gz` | Ready to run with Node.js 22.16+, Bash and util-linux on Linux. No npm install required. |
| `atlas-dashboard-0.1.0-beta.2-source.tar.gz` | Editable source, dependency lock, tests and packaging script. |
| `SHA256SUMS` | SHA-256 checksums for both archives. |

Follow the [installation guide](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.2/README.md) to verify and run the download.

## Before testing

This beta is for one trusted computer. Atlas has no login or hosted account sync. Codex requires internet access only if enabled. Other programs and users on the same machine can access the running server. The screen previews do not provide remote access.

Use the same browser profile and port for the quick note and timer. Save important notes separately. Stop Atlas and back up `~/.atlas-local` before testing over an existing local workspace.

## Reporting problems

Include the release version, Linux distribution, Node.js and browser versions, steps to reproduce, and what you expected to happen. Use an example workspace and remove personal data from screenshots and logs. Keep security details and workspace files out of public reports.
