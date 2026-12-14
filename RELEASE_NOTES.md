# Atlas Dashboard 0.1.0-beta.5

Projects and releases · Linux · 14 December 2026

The new **Projects** widget brings your work together on Home. Named task groups appear automatically. Select **New** to start a project before adding tasks.

- Choose a color or upload a cover. Switch between cards and a compact list.
- Add a release name, target date and milestone checklist. Progress counts milestones when present and tasks otherwise.
- Save project shortcuts and check a public GitHub repository’s default branch, latest push and published release on demand.
- Rename projects without losing task links. Removing a project keeps its tasks unassigned.

**Upgrading?** Back up your workspace before switching. Saved layouts keep their current widgets. Select **Customize Home → Widget library → Projects → Add to Home** or start with a fresh **Overview**. Earlier versions may not read the new workspace data.

The code and documentation use the [MIT License](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.5/LICENSE). The Atlas name and artwork have [separate branding terms](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.5/BRANDING.md). See the [third-party notices](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.5/THIRD_PARTY.md) for bundled libraries and fonts.

## What to try

- Select a deadline, track the days remaining and see when it becomes overdue.
- Start a 15, 25 or 45 minute focus session. Pause or reset it from Home.
- Add a quick note and reopen the same browser profile to see it again.
- Use **Customize Home** to move and resize widgets, preview screen sizes, and save layouts as templates. Try exporting a layout and importing it back.

## Choose a download

| File | Use |
| --- | --- |
| `atlas-dashboard-0.1.0-beta.5-linux.tar.gz` | Ready to run with Node.js 22.16+, Bash and util-linux on Linux. No npm install required. |
| `atlas-dashboard-0.1.0-beta.5-source.tar.gz` | Editable source, dependency lock, tests and packaging script. |
| `SHA256SUMS` | SHA-256 checksums for both archives. |

Follow the [installation guide](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.5/README.md) to verify and run the download.

## Before testing

This beta is for one trusted computer. Atlas has no login or hosted account sync. Quota integrations are optional. GitHub checks send the repository identifier to GitHub only when requested. The Claude Code helper keeps writing snapshots when configured, even if Atlas is closed. Remove the helper from your status line to stop it. Other programs and users on the same machine can access the running server. The screen previews do not provide remote access.

Use the same browser profile and port for the quick note and timer. Save important notes separately. Stop Atlas and back up `~/.atlas-local` before testing over an existing local workspace.

## Reporting problems

Include the release version, Linux distribution, Node.js and browser versions, steps to reproduce, and what you expected to happen. Use an example workspace and remove personal data from screenshots and logs. Keep security details and workspace files out of public reports.
