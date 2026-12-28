# Atlas Dashboard

**A personal productivity dashboard you can shape around the way you work.**

Keep your editor on one screen and your day on the other. See what needs doing, how much time you have and what’s coming up without switching tabs. Give the important things more room, hide the rest and save a different layout for each kind of day.

Track all your projects, see where your AI usage goes and check what your agents did overnight. Build a widget from your own data or extend Atlas in React. The core workspace works offline without an Atlas account.

**0.2.0-rc.4 · Release candidate** · [Install](#install-atlas) · [Changes](RELEASE_NOTES.md) · [Features](#feature-matrix) · [Widgets](docs/widgets.md) · [Wearables](docs/wearables.md) · [AI quota](docs/quota.md) · [Build from source](#build-from-source)

![Developer layout showing projects, tasks, the Digital Twin and upcoming work in an isolated Atlas test workspace](docs/full-dashboard.png)

All screenshots show the running app with generated examples, including project names, host readings, wearable measurements, AI costs and quota. New workspaces open without these examples.

## Can this release ship on time?

Give a project a target, add task estimates and tell Atlas when you work. **Projects → Forecast** checks the calendar you actually have. A late milestone, an unfinished prerequisite or a missing estimate changes what you can plan. Edit dates in a preview before deciding what to move.

![A demo release needs 24 hours with only 18 left before its deadline. The forecast shows which milestones slip.](docs/forecast.png)

**Schedule work** turns the forecast into proposed sessions. Keep the ones you want. Atlas rechecks for conflicts and saves the chosen blocks to My Day and your local Calendar. Other projects see that time as reserved. If the week changes, undo that schedule while keeping later edits.

![Schedule review with a split task around a meeting, a weekday limit and explicit confirmation for sessions after the deadline](docs/schedule.png)

[Plan a release](docs/tracking.md#forecast-delivery) · [Connect an existing project](docs/tracking.md#track-with-ai) · [Use an MCP client with one project](docs/agent-feeds.md#give-an-mcp-client-one-project)

## Which project used the most AI?

Start with a local session log, import a file or enter usage by hand. Compare projects across providers. Open a day to see the records behind a spike. Group by model, agent, job or session when the source includes those details.

![A 30-day usage chart in a demo workspace comparing three projects, with a separate quota reading and recorded spend](docs/overview.png)

Open **Explain totals** to see how much each project contributed, the days measured and the records that support each figure. Check logged hours alongside tokens. Reported charges, subscription fees, cost estimates and API-equivalent prices stay separate. Missing prices stay unknown.

![Example breakdown by project with period changes, price coverage and logged work](docs/totals.png)

[Connect a coding tool](docs/quota.md) · [Attribute work to a project](docs/tracking.md#link-work-to-the-right-project) · [Record API usage](docs/api-usage.md)

## Choose what belongs on Home

**Aurora** is the default, with borderless cards and subtle controls. Choose **Ion** in **Settings → Display** for crisp outlines. Each device remembers its own choice.

Start with **Developer** for a second monitor, **Daily planner** to put today’s commitments first or **Full Productivity** for the original eleven cards and the Digital Twin. **Overview**, **Focus** and **Planner** keep things simpler.

**Customize Home** opens your current layout. Move, resize, show or hide widgets. Save a template before trying a new arrangement. Choose **Widget builder** for a live task list, countdown or chart powered by tasks, time, routines, AI consumption or a series you enter yourself. Layout files share the design without your workspace records.

## Feature matrix

| Open | What you can do |
| --- | --- |
| Tasks, Calendar | Plan your day, group work by project, move tasks between stages, schedule repeating events and overlay calendar feeds. |
| Projects | Track manually, by tasks or weighted milestones, with repository data or through reviewed agent updates. Check forecasts, compare scenarios and schedule work. |
| Goals, Routines | Set a measurable outcome, link habits or tasks and revisit check-ins and progress over time. |
| Notes, Time | Capture ideas, save links and track time manually or with a focus timer or stopwatch. |
| AI Usage | Trace tokens and spend to source records. Explore coverage, unassigned work, rates, session activity and quota history. |
| Agents, Automations | Connect Hermes or a local agent feed. Review available job outcomes, activity and usage. Maintain a manual register if you prefer. |
| Activity, Insights | Follow changes, compare periods and export a daily or weekly review. |
| Personal | Choose your Digital Twin’s readings. Import a compatible wearable file or keep a manual log. |
| Integrations, Settings | Manage sources, workspaces, device privacy, in-app reminders, accessibility, motion, storage and recovery. |

Use **Ctrl+K** to find a page or capture work. **Shift+P** covers private content. **Shift+D** toggles the Home display mode and **Escape** exits it. Press **F1** for the searchable offline guide.

New here? [Plan your first day](docs/start.md) or learn how [task progress, goals and usage attribution](docs/tracking.md) fit together.

## Desktop workspace modes

The Windows and Linux apps offer **Standalone**, **Host a workspace** and **Connect to a host**. Existing local work opens as usual. Use the Atlas menu or Ctrl+, to change modes. Connecting opens the private host in an isolated window. It does not merge or upload a local workspace. The browser edition still uses its existing launcher. See [desktop connections](desktop/CONNECTED.md) for private Tailscale pairing and device access.

## Install Atlas

**Already using Atlas?** [Back up the full profile first](docs/recovery.md#before-an-upgrade). Keep the same OS user, app edition and profile to continue your current workspace. Close old tabs and the running app before installing.

Both desktop packages include the app runtime. Use the matching release files and verify their SHA-256 digests against the supplied `SHA256SUMS`. These builds are unsigned. Follow your organization’s installation policy. Do not ignore a checksum mismatch.

| Computer | Package |
| --- | --- |
| Windows 10 or 11, x64 | Run `Atlas-Dashboard-0.2.0-rc.4-Setup.exe`. Choose **Install**, then **Finish**. Find Atlas Dashboard in Start. |
| Ubuntu 22.04+ or Debian 12+, amd64 desktop | Open `atlas-dashboard-0.2.0-rc.4-amd64.deb` with your package installer. Launch Atlas Dashboard from Applications. The installer may need system libraries. |
| Linux browser edition | Extract `atlas-dashboard-0.2.0-rc.4-linux.tar.gz` and use the local launcher below. |
| Editable source | Use `atlas-dashboard-0.2.0-rc.4-source.tar.gz` with the build steps below. |

In PowerShell, use `Get-FileHash -Algorithm SHA256 .\Atlas-Dashboard-0.2.0-rc.4-Setup.exe`. On Linux, run `sha256sum atlas-dashboard-0.2.0-rc.4-amd64.deb`. Compare the complete result with the line for that filename. A matching hash checks file integrity. This release has no publisher signature.

## Start with your own work

![Four paths through Welcome, with options to skip setup or restore a backup](docs/setup.png)

**For a quick start**, choose **Plan my first day**. Type one task, optionally add a project and minutes, then save. Check the task off on Home and see its project update. You can do this offline.

![Plan my first day with two example tasks, estimated minutes and a live Home preview](docs/first-day.png)

**For a tailored Home**, choose **Guide me through setup** and tell Atlas which tools you use. Connect only what you want to check now. Compare a labeled example with your own preview before applying the plan. You can also pick a layout, skip setup or restore a backup.

**For help from an AI tool**, choose **Set up Atlas with AI**. Use the instructions with Codex, Claude Code, Hermes or OpenClaw. Review the proposed changes in Atlas. Keep private keys out of the conversation. See [the setup walkthrough](docs/start.md#set-up-atlas-with-ai).

On desktop, open the Atlas menu with **Ctrl+,** for workspace files, optional coding tools and zoom. **F11** toggles full screen.

### Start in a terminal

Use a regular Linux account with Bash, Node.js 22.16+ and util-linux. Extract into a fresh directory.

```sh
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf atlas-dashboard-0.2.0-rc.4-linux.tar.gz &&
  cd atlas-dashboard &&
  ./atlas
```

Open `http://127.0.0.1:3189` if a browser does not open. Stop with **Ctrl+C**. Use `./atlas --no-open` for a terminal-only launch. To change the port, run `ATLAS_PORT=3191 ./atlas`. Browser storage is separate per origin, including the port.

**Use a trusted computer.** The launcher binds to IPv4 loopback. Other programs or users on the same host may be able to access the workspace while Atlas is running. It has no account login. Keep it private. Do not forward the port or expose it to a network.

## Atlas assistant

Local shortcuts work without a paid account. External models, delegated jobs and live voice require separate setup and may cost money. The desktop app blocks microphone access. Use a supported browser with the Linux launcher for voice. Preview hosts disable assistant providers.

For a first connection on Linux, create your workspace, stop the launcher and run `./atlas --assistant-setup` in the same folder. The [guided setup](docs/agent-feeds.md#personal-provider-setup) keeps your keys in a private file and leaves models off until you choose to enable them.

[Connect a screenshot folder](docs/agent-feeds.md#collect-project-screenshots) to compare new builds while you talk. Atlas watches only folders created for selected projects. Images stay local unless you choose to share them.

Moving from the previous Atlas? [Review saved Codex chats across projects](docs/agent-feeds.md#connect-several-projects-at-once) with `./atlas --codex-links` on the Linux host. It checks selected titles and folders locally. Reading and sharing replies each require a separate choice.

Open the waveform for a project briefing, a private conversation, decisions and visual explanations. Use local shortcuts first. Configure your own model or approve individual agent jobs when ready. The [assistant guide](docs/agent-feeds.md#atlas-assistant) covers costs and privacy. Linux users can optionally [pair a private browser](docs/agent-feeds.md#pair-your-own-phone-or-computer) through a separate authenticated connection with `./atlas --companion`. The optional [ChatGPT browser connector](docs/agent-feeds.md#connect-selected-chats-in-a-browser) can read selected replies and submit individually approved prompts on the same Linux computer.

## Connect tools on your terms

Start with native tasks, projects, events, goals, notes and timers. Add sources individually in **Integrations**. A local task copied from a service belongs to Atlas. Completing that copy leaves the original unchanged. Integration readers have read-only access. The assistant has separate controls for sending approved work. Check the last successful refresh and any warnings before relying on a number. Session-only credentials must be supplied again after a restart.

Use the [connection guide](docs/integrations.md) for permissions, setup and limits. Atlas has 46 reader types, ranging from local files to authenticated APIs. The count includes separate formats and services. Availability depends on your platform, permissions and installed tools. Choose only the ones you need.

- **AI tools** · [Codex and Claude Code quota](docs/quota.md), local usage records, Cursor CSV, GitHub Copilot credits, OpenRouter and Ollama. Quota, counted tokens and charges are different measures.
- **Agents and services** · Hermes, OpenClaw, Paperclip, n8n, Home Assistant, Docker, Prometheus, Uptime Kuma, Tailscale and HTTPS checks.
- **Projects and tasks** · GitHub, GitLab, Bitbucket, Todoist, Microsoft To Do, Google Tasks, Linear, ClickUp, Asana, Jira Cloud, Trello and Notion.
- **Cloud storage** · See available capacity from an existing OneDrive, Google Drive or Dropbox account without listing your files.
- **Your own integrations** · [Agent reports, jobs, task proposals and counters](docs/agent-feeds.md) and [usage records from API responses](docs/api-usage.md).
- **Calendar and personal data** · Connect Google Calendar or Outlook, subscribe to an iCalendar feed, import an ICS file or enter events by hand. See the [wearable guide](docs/wearables.md) for precise import and helper requirements.

## Data and privacy

| Edition | Where records live |
| --- | --- |
| Windows desktop | `%APPDATA%\Atlas Dashboard\workspace` |
| Linux desktop | `~/.config/Atlas Dashboard/workspace` or `$XDG_CONFIG_HOME/Atlas Dashboard/workspace` |
| Linux browser launcher | `~/.atlas-local` |
| Device storage | Preferences, Quick note, timers, quota history, local layout edits and optional personal readings live in the current app or browser profile. |

The desktop edition serves the workspace inside the app. Starting Google sign-in opens a temporary loopback port solely for its callback. Atlas uses local workspace files and profile storage. Protect these locations. Calendar URLs can grant private access. Where the operating system offers a supported vault, desktop users can choose to retain an integration credential. Connected sources make outbound requests when used or refreshed.

### Upgrade, move or recover

Read the [backup and recovery guide](docs/recovery.md) before testing a restore. It explains what stays in device storage and how to recover if a workspace cannot open.

1. Close Atlas, copy the complete profile and keep the earlier installer. Use the same account and edition. Install over the existing desktop app or extract the browser program into its own directory and keep the original origin. On first open, Atlas saves and verifies the earlier dashboard files before writing. See [upgrade and rollback](docs/recovery.md#install-over-an-earlier-version). Previously saved layouts keep new cards hidden.
2. In **Settings → Backup and recovery**, create a local point before large changes. Verify it. These files can contain private subscription URLs and encrypted credential blobs. Keep the recovery directory private.
3. For another installation, use **Export** and move the password-protected `.atlas` archive privately. Choose **Restore backup** on first launch, or **Import** under Settings. **Keep both workspaces** gives the import its own history. Keep the password separately. Portable files exclude connection credentials, calendar subscriptions and cached external data. Include personal readings only if intended. Reconnect external services in the new profile.
4. A restore creates a fresh workspace directory and preserves the previous files. Reopen other tabs to avoid editing an old view. Check saved work and readings after restoring.

The desktop and browser editions use different profiles. Uninstalling the app leaves your data in place. If you enabled a status line helper, [disconnect it](docs/quota.md#claude-code) separately.

## Build from source

On a Linux development machine with Node.js 22.16+, npm and Python 3.10+, extract the source archive or use a clean checkout. Use a regular account. Dependency installation normally needs internet access.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
./atlas
```

The build checks TypeScript and creates the client, server, worker bundles, static assets and dependency notices. Tests use disposable data and local fixture services. See [Extending Atlas](docs/development.md) to add a page, widget or read-only provider. To run the optional Chromium, Firefox and WebKit workflows, see [Testing a build](docs/testing.md). Stop the app before packaging.

```sh
python3 package.py
(cd releases/atlas-dashboard-0.2.0-rc.4 && sha256sum --check SHA256SUMS)
```

### Build the desktop installers

On Linux, install Pillow, librsvg2-bin, desktop-file-utils, dpkg-deb and NSIS 3. Then build from the repository root.

```sh
python3 desktop/build.py releases/desktop
```

The build checks pinned Electron archive digests before extraction. Use `--cache DIRECTORY` to reuse downloads or `--target linux` or `--target win32` to build a single installer.

## Beta feedback

Include your Atlas version, operating system, browser if applicable and reproduction steps. Settings includes a device diagnostics summary. Review any material before sharing it. Keep workspace files, subscription links, tokens and personal data private.

## Licenses

See the [MIT License](LICENSE), [branding terms](BRANDING.md) and [third-party notices](THIRD_PARTY.md). Atlas branding and artwork have separate terms from the source code.
