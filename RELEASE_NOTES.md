# Atlas Dashboard 0.2.0-rc.4

Desktop release candidate. Adds workspace selection, Tailscale host verification, a separate shared data folder, approved device management and automatic return to the last selected mode. Existing desktop profiles stay local until the owner switches modes.

**Pre-release for evaluation** · [Setup, privacy and migration](README.md) · [MIT](LICENSE) · [Branding](BRANDING.md)

## New in this candidate

**0.2.0-rc.4** · Updates the Windows and Linux runtime to Electron 45.8.2, tightens checks on shared device permissions and restricts packaging to reviewed files. Before updating, close Atlas and keep a complete [profile backup](docs/recovery.md#before-an-upgrade). If you run Atlas Host, back up its separate device registry and shared workspace with the host stopped. A desktop app update does not replace a separately installed Linux host service.

**28 December 2026** · Connect to a host now finds available Atlas workspaces on the default private port. Select one to connect or request access. Match the six digits on the host computer before approving. An owner can decline, and a requester can cancel. Pending requests expire after five minutes or on restart. The app remembers a connection only after opening the approved workspace. Previously approved devices and local profiles carry forward.

**27 December 2026** · For existing installations, [save the full profile before installing](docs/recovery.md#before-an-upgrade). Version 0.2.0-rc.2 follows 0.2.0-beta.1 and the private 0.2.0-beta.2. The lists below separate this pass from work carried forward.

### From one task to a planned release

- **Plan my first day** opens a short offline path with an optional project, estimates and a live My Day preview. Saved tasks appear on Home. Marking a task done updates linked task-based progress. You can still start with guided setup, a proposal from your own AI tool, a preset, an empty workspace or a backup.
- **Projects → Forecast → Schedule work** proposes exact sessions for a release or a milestone and its prerequisites. A long task can span days. Existing bookings, work hours, calendar coverage and a daily buffer affect what fits. Each project shares the same reserved time.
- Review the dates, select blocks and confirm any sessions after the deadline. The save checks the local calendar again. A conflict requires another review. The planner changes local records only. Use **Saved schedules → Undo schedule** to release this plan’s unchanged open blocks. Completed tasks, notes, manual rescheduling and time logs stay in place.
- The [scheduler guide](docs/tracking.md#schedule-the-work) explains the six-week forecast window, estimates, unsupported dates, the 256-session review limit and the difference between a flat task file and a complete workspace backup.

### Understand time, quota and spend

- **AI Usage → Explain totals** traces a measure back to its records. Compare projects, models, providers, agents, jobs, sessions and other source fields. See days covered, missing values, duplicate evidence, unassigned work, price sources and linked time. Filter a group to review its records. Estimates and hypothetical API prices stay separate from reported spend.
- Keep the seven-day quota view or opt into [28 days of checks for both supported readers](docs/quota.md#manage-saved-readings). The longer view reuses successful readings, retains older points at lower resolution and adds no polling. It cannot reconstruct missing history.
- **Review connections** brings failed, stale and incomplete sources together with the last successful readings. Recheck a source or open its settings. Provider retry limits still apply. Incomplete calendar coverage also limits forecasts.
- **Insights** checks whether several upcoming deadlines fit the same seven days. It shows the underlying work, time and available capacity. Period comparisons show measured coverage and project contributions where supported. Sparse history can prevent a comparison.

### Protect existing work

- First launch saves and verifies an [upgrade copy](docs/recovery.md#install-over-an-earlier-version) of recognized dashboard files. Insufficient space, mismatched contents or an unreadable source stop the upgrade. A newer profile cannot be silently opened for writing by this candidate. An old open tab must reload before saving.
- The copy is local and unencrypted. It excludes device and browser state, saved secrets in the OS vault, external source folders and assistant files. Preserve the complete closed profile separately and keep the previous installer. A [rollback](docs/recovery.md#roll-back-safely) needs the matching older copy. Exporting one workspace is a separate operation.
- Retained desktop app identifiers and storage locations. Windows binary versions and Debian package versions order the candidate after both betas. Earlier single-theme profiles keep Ion. New profiles start in Aurora. The standard Developer layout now fits four project covers in two rows on larger displays.
- On small screens the first saved plan brings the actual task list into view. Keyboard focus returns to the correct opener when leaving a nested schedule review.

### Optional assistant

- The Linux browser experience includes a focused call view, linked project context, follow-up review, work receipts and a path back to the full conversation. A local extension or desktop queue can handle selected, individually approved work on supported hosts. These are separate from routine read-only integrations.
- Usage accounting records a confirmed call duration before discarding its recovery record. Retrying after a local save error keeps that duration and prevents duplicate entries. A timed-out tab, an unconfirmed provider hangup and a pending local save have different recovery paths. [Check available permissions and costs](docs/agent-feeds.md#voice-and-privacy) before enabling voice.
- The desktop app blocks the microphone. Preview mode disables assistant providers. Connecting an actual model, browser session, wearable, task service or calendar may require its own account, permissions or helper. Availability varies by platform.

## Features carried forward

**Project forecasts** show available hours, remaining work and likely finish dates for linked milestones. Compare new dates, daily limits and estimates with your saved plan. Calendar gaps and incomplete estimates stay visible. [Forecast delivery](docs/tracking.md#forecast-delivery)

**Milestones** can now follow project tasks. Check what remains, see which prerequisite is blocking a task and choose automatic completion or personal sign-off. Hybrid tracking counts linked work once. [Link tasks to a milestone](docs/tracking.md#link-tasks-to-a-milestone)

**Project check-ins** show what changed since your last update, flag blockers and suggest a next step. Compare an agent's report with recorded work, preview its effect on progress or save a manual update without an AI account. [Check in on a project](docs/tracking.md#project-check-ins)

**Projects → Review** brings overdue work, blockers, near deadlines and incoming reports together. Compare seven-day progress across projects, see what changed and add a ready task to My Day. [How the signals work](docs/tracking.md#find-the-next-action)

**Plan my day** stays available on Home after setup. Create a project and tasks in one save, pull existing work into today, and check off tasks directly on Home. My Day includes planned and due work. The separate Due today filter preserves deadline-only lists. Your saved layout stays intact.

Aurora is the default theme. The updated design uses local Inter fonts, lighter toolbar controls and closer spacing in lists. Switch themes in **Settings → Display**. Atlas keeps existing Ion selections on each device.

Aurora now gives brief feedback on navigation, clicks and saved task changes. In Automatic mode the Digital Twin rests after one minute without input. Move the pointer, scroll, tap or press a key to resume. To keep it animating on a second screen, uncheck **Rest the Digital Twin** in **Settings → Resources**.

Home editing now previews the destination before a drop, with dedicated width and height handles, alignment guides and keyboard control. Existing saved layouts keep their dimensions. [Read the editing shortcuts](docs/start.md#set-up-a-second-screen).

The Widget Library has layout previews, seven categories, instant search and filters for available and active widgets. Add a card in one click or choose its exact position in a column.

Widget settings now preview a single read-only card with a comparison switch. Adjust appearance per widget and choose content options including list lengths, project ordering, quota charts, clock dates and Digital Twin backgrounds. Saved layouts retain their previous defaults.

Choose a built-in look or save a personal widget preset on this device. Copy and paste appearance within a workspace, preview it on other widgets and style selected widgets or all of Home in one undoable edit. [Learn how to reuse styles](docs/start.md#reuse-a-widget-style).

The [Appearance editor](docs/start.md#create-a-personal-theme) previews custom themes on the current dashboard page. Save colors, backgrounds, typography, spacing and widget finishes for this device. Compare, undo and switch back to Aurora or Ion without changing the saved layout.

Keep a copy of the complete profile before upgrading. Start a fresh workspace for evaluation if you want to keep current data separate.

| File | Purpose |
| --- | --- |
| `Atlas-Dashboard-0.2.0-rc.4-Setup.exe` | Per-user Windows x64 installation |
| `atlas-dashboard-0.2.0-rc.4-amd64.deb` | Linux amd64 desktop package |
| `atlas-dashboard-0.2.0-rc.4-linux.tar.gz` | Linux browser edition with a loopback launcher |
| `atlas-dashboard-0.2.0-rc.4-source.tar.gz` | Source, pinned dependencies, tests and packaging scripts |

Desktop installers are unsigned. Verify each file against the supplied checksum list.

## Changes since 0.1.0-beta.6

- **Home and navigation**. Keep the Ion theme and your saved widget positions. Add widgets from the expanded library. Collapse, hide, reorder or move the sidebar. Use the keyboard palette to navigate and capture work. Keep separate workspaces for different contexts.
- **Planning**. Organize tasks by priority, date, label, stage, project, goal and dependency. Batch edits, My Day, timeline and board views complement the Home checkbox. Add recurring tasks and events. Overlay feeds, deadlines and project targets in Calendar.
- **Projects**. Choose manual, automatic, task, milestone, weighted, GitHub, agent or hybrid tracking. Inspect the basis of progress, compare its history, link time and notes, set a budget and accept, reject or correct proposed reports.
- **Goals and routines**. Log measurements and check-ins, track weekly targets and view history. Use scheduled routines, skipped days and streaks alongside personal goals.
- **Time and notes**. Keep a project notebook, bookmarks, focus sessions, time entries, counters and a restartable stopwatch. Quick note remains local to the current device.
- **AI usage**. Filter recorded consumption by provider, model, project, agent, job, session and source. Inspect time patterns and cost coverage. Manual entries and imports work without a provider account.
- **Agents and automations**. Read local Hermes job and session data or contribute a structured agent feed. Register agents, jobs and outcomes by hand. Inspect recorded runs without giving Atlas permission to run jobs.
- **Integrations**. Manage local files, work providers, repositories, sites, Docker, weather and AI sources in one place. Inspect failures, pause readers, refresh and reconnect. Review external tasks before copying them into Atlas.
- **Personal**. Add the Digital Twin and choose which readings to pin. Use [wearable imports](docs/wearables.md) or manual daily logs. Keep dated readings on the device only when requested.
- **Review**. Follow real events, choose insight topics and export a daily or weekly summary. Configure local reminders and quiet hours.
- **Customization**. Add up to four data-driven widgets using the builder. Choose starter layouts, screen profiles, text density, contrast, motion and refresh behavior.
- **Reliability**. Restore local snapshots or move an encrypted archive to another installation. Interrupted linked edits recover from a journal. Stale revisions and changed workspaces reject writes. Large task lists render in batches. The browser reuses versioned static assets and checks unchanged records without transferring them again.

## Using the new workspace

Start in Home and open **Projects** to set a target. Add a task and choose its project. Open **Calendar** to plan when to do it, then use **Insights** to review your week. All of these steps work on a fresh installation with no connected accounts.

### Start with your own setup

Use **Developer** for a broad view or **Daily planner** to put today's work first. The older starters, including **Full Productivity**, remain available. Existing Home layouts keep the previous cards in place. The library now has 53 widget slots, including four configurable widgets. You can switch screen profiles, keep an uncluttered full-screen display, set an initial page and choose the side and order of the navigation, collapse it to icons or use the menu button.

Press **Ctrl+K** to find work, search notes, start focus, log goal progress or open a section of Settings. **F1** opens the searchable guide bundled with the app. **Shift+P** covers visible content, including open editors. Anyone with device access can reveal the screen again. Choose a workday time zone and how short dates appear in Display. Native appointments use local calendar dates and times, while imported timed appointments follow their original instant.

### Plan and deliver

- Check tasks directly from Home or Calendar. Use planned and due dates separately, select tasks in bulk, drag work between stages, follow dependencies and filter by project, priority or tag. Import or export local tasks as CSV or JSON.
- In Calendar, combine local events with tasks, project targets and deadlines. Move or skip a single occurrence, restore it, or edit the series. Export a calendar file. Google Calendar and Outlook are read-only alongside iCalendar.
- Review your portfolio by stage or date. See pending approvals, blockers, milestones, linked work, time, AI spending and release targets. A weighted project with unfinished work cannot round up to completion.
- Let a goal follow project progress, linked task completions, routine check-ins or time. Manual readings, dated history and a tracking start date let you control the comparison. Routine schedules distinguish a skip from a completion.
- Keep a timer running across a reload and save the result to a project. Use Notes for the decisions behind a milestone. Review each day's activity and export a day or week in Markdown.

### Connect sources deliberately

The [Integration Center](docs/integrations.md) covers 46 reader types. Each connection has its own check result. A failed refresh can keep the last valid data visible with a warning and its last successful time. Pause, refresh, reconfigure or disconnect sources individually.

- Start with a local task or a selected copy from a connected list. Choose which fields can follow later upstream changes. Local edits take precedence. Review completion evidence from Todoist or GitHub before marking a local copy complete. Atlas leaves remote tasks alone.
- Google Tasks, Google Calendar, Google Drive, Microsoft To Do, Outlook and OneDrive support read-only sign-in using an application you register. Session access is the default. Supported desktop profiles can opt into OS-protected storage. A private remote preview cannot initiate those sign-ins.
- Inspect local Hermes and OpenClaw jobs, observed outcomes and available usage. Add a scoped Paperclip organization, local service reader or structured file. The optional [MCP companion](docs/agent-feeds.md) shares an explicitly exported project snapshot. Proposals require local review. Atlas never runs an agent job.
- Add **Cloud storage** to check OneDrive, Google Drive and Dropbox capacity. Distinguish your own use from shared totals. Storage connections start with manual refresh and never request a list of files.
- Track builds, commits and reviews, watch an HTTPS service, read resource and container status or select one numeric field from a local file or public JSON endpoint. Historical checks require explicit retention where offered.
- Use the builder to create a chart, number, checklist or countdown. Share a design without sending your records, names, linked project or source configuration. A recipient chooses their own source.

### Understand AI consumption

Separate available quota, token counters, estimates, credits and reported charges. Filter by date, model, provider, project, agent, job or session when those fields exist. Review individual records, pivot by session or inspect the day and hour chart. Assign a session to a project or apply rules for matching folders, agents and automations.

- Opt into additional Codex token fields or interval measurements for supported local counters. Gaps and incomplete records stay visible. A quota trend needs enough readings from the current window.
- Import local OpenAI, Anthropic, Gemini or Cursor usage data. View reported Copilot credits and Paperclip company spending separately to limit double counting. Optional, dated model rates yield labeled estimates when the recorded inputs support them.
- Use a monthly budget or project limit, set reminder thresholds and export the records for your own analysis. Unknown cost does not count as a free request.

### Make a dependable second screen

The original Digital Twin artwork and poses remain in place. The Automatic setting synchronizes effects with the figure on supported devices. Balanced, Low resource and Motion disabled settings reduce the load. Motion responds to visibility, privacy and system preferences. Core widgets and the app guide work without an external account.

Choose daily readings manually or import compatible data. Opt in separately to local personal history and to comparisons in Insights. Work-only reviews exclude personal trends. Quiet hours, snooze, dismiss and optional desktop reminders keep alerts under your control.

### Upgrade and recovery

1. Close Atlas. Save the previous version and a separate copy of the complete profile before trying a new build.
2. First launch with the same profile to continue your work, or use a clean test profile. Check your layout, selected sources and stored planning data.
3. In **Settings → Backup and recovery**, save a point and verify its integrity. Keep the unencrypted local point private. A portable encrypted file excludes credentials, connection settings and temporary source snapshots.
4. Choose **Restore backup** during setup on another trusted computer, or use **Import** in Settings. Review the file on the device before confirming. Imports default to keeping both workspaces. Bringing over personal readings is a separate choice.
5. To roll back, close the candidate and open the old version on the separate pre-upgrade copy. Never point an older build at data rewritten by a newer build.

If startup detects a damaged workspace, use the [recovery guide](docs/recovery.md). Depending on the damage, restore a verified local point or a password-protected archive. Restored data opens in a new directory. Older tabs must reload.

### Engineering and test coverage

The server serves precompressed static resources, supports conditional requests, lets browsers reuse validated byte ranges from the original Digital Twin videos, keeps private API responses out of the HTTP cache and reuses unchanged record and source snapshots in memory. Long lists render in batches. The source archive includes disposable-profile browser tests for startup, migration, privacy, data integrity, reader failures, responsiveness, motion and keyboard use. [Run the checks](docs/testing.md) before using a new build for daily work.

## Boundaries for testers

The app is single-owner. A workspace switch applies to the installation. Reminders run while Atlas is open. Connected data is limited to the selected source’s available history and fields. Unreported costs and unavailable measurements remain unknown. API-file readers use supplied usage records. Read-only calendar subscriptions and imported tasks do not write back to the provider. Keep a private local backup and verify restored data before changing profiles.
