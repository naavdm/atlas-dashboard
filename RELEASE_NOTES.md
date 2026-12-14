# Atlas Dashboard 0.1.0-beta.4

Native to-dos and project progress · Linux · 14 December 2026

Add tasks directly on Home, assign optional project names and due dates, and see progress across all your projects without a separate task app.

- **Open** sorts dated tasks first and flags overdue work. Check a box to complete a task immediately. Select its title to edit or delete it.
- **Done** keeps completed tasks available to reopen.
- **Projects** shows how many tasks are complete in each project and highlights overdue work. Select a project to filter the list. You can make this your starting view in widget settings.

Tasks stay in the local workspace. Exporting a layout shares the arrangement only. The project totals reflect tasks entered in Atlas.

**Upgrading?** Back up your workspace before switching. Existing layouts keep their current widgets. Choose **Customize Home → Widget library → To-dos → Add to Home** or start with a new **Overview** or **Planner** layout. Earlier versions may not read layouts saved with this release.

The code and documentation use the [MIT License](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.4/LICENSE). The Atlas name and artwork have [separate branding terms](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.4/BRANDING.md). See the [third-party notices](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.4/THIRD_PARTY.md) for bundled libraries and fonts.

## What to try

- Select a deadline, track the days remaining and see when it becomes overdue.
- Start a 15, 25 or 45 minute focus session. Pause or reset it from Home.
- Add a quick note and reopen the same browser profile to see it again.
- Use **Customize Home** to move and resize widgets, preview screen sizes, and save layouts as templates. Try exporting a layout and importing it back.

## Choose a download

| File | Use |
| --- | --- |
| `atlas-dashboard-0.1.0-beta.4-linux.tar.gz` | Ready to run with Node.js 22.16+, Bash and util-linux on Linux. No npm install required. |
| `atlas-dashboard-0.1.0-beta.4-source.tar.gz` | Editable source, dependency lock, tests and packaging script. |
| `SHA256SUMS` | SHA-256 checksums for both archives. |

Follow the [installation guide](https://github.com/naavdm/atlas-dashboard/blob/v0.1.0-beta.4/README.md) to verify and run the download.

## Before testing

This beta is for one trusted computer. Atlas has no login or hosted account sync. Quota integrations are optional. The Claude Code helper keeps writing snapshots when configured, even if Atlas is closed. Remove the helper from your status line to stop it. Other programs and users on the same machine can access the running server. The screen previews do not provide remote access.

Use the same browser profile and port for the quick note and timer. Save important notes separately. Stop Atlas and back up `~/.atlas-local` before testing over an existing local workspace.

## Reporting problems

Include the release version, Linux distribution, Node.js and browser versions, steps to reproduce, and what you expected to happen. Use an example workspace and remove personal data from screenshots and logs. Keep security details and workspace files out of public reports.
