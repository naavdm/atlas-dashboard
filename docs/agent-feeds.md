# Connect your own agent

Local agent feeds let any program that can write JSON contribute to Atlas. The desktop app and local browser launcher can read these files. Remote previews deliberately disable host readers.

1. Make a folder named `.atlas-agents` directly inside your user folder. Use a private directory on your computer. Each feed has its own file.
2. Have the agent write a single UTF-8 snapshot with a `.json` extension. Choose a lower-case name of 1–48 letters, digits, underscores and hyphens, beginning with a letter or digit. Windows device names are reserved. Write a temporary file in the same folder and rename it into place after closing it.
3. In **Integrations → Local agent feed**, enter the name without the extension. Select a refresh interval and choose **Connect and check**. Checking and automatic refresh read the local file. No process or model is launched.
4. Inspect the snapshot timestamp and status on **Agents**. **Automations** shows the last observed state of each schedule and token attribution when available. Choose **Connected** in Tasks to copy a suggestion. In Projects, add evidence to the review queue, then approve, revise or reject the proposed percentage.
5. Turn on result history to retain the latest 500 observed job results across restarts. A missed run cannot be inferred. Turn history off to clear it. Disconnecting removes that feed and its active history. Copies you approved, past backups and the original file remain.

Give each agent its own file and keep its name and task IDs stable. Never recycle an ID for a different task. To prevent accidental updates, Atlas pauses older links until you [confirm the source](integrations.md#tasks-repositories-and-calendars). A different agent reusing the file cannot inherit a verified task link.

The time of the agent’s report and the time Atlas read the file are separate. A snapshot older than 24 hours remains available for review. It cannot update followed fields or establish that a job is active. During a normal refresh, Atlas also rejects an earlier snapshot of the same agent while the newer one is still in memory. Publish a fresh snapshot and refresh the connection to resume.

## Give an MCP client one project

The local desktop app and Linux launcher include an optional [MCP tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) server. It uses [standard input and output](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). It has no network listener. The helper is independent of the dashboard process and needs Node.js 22.16 or later. Remote previews disable this feature.

1. Open a saved project. Choose **Track with AI → Automate with MCP** to copy a project rule for your assistant. Choose **Connect an MCP client** here or under **Agent reports**. Decide whether to include milestone details or the first 100 open task titles and due dates. By default the snapshot includes the project name, stage, target date, progress, counts and technical metadata. Review the exact JSON. Any text included in the file may be sent to a model provider by your client.
2. Keep **Read snapshot only** or allow task suggestions, progress proposals or both. Download the project snapshot and Node helper. Keep both in a private local folder. The JSON is unencrypted. Use only a helper from a trusted build.
3. Choose your assistant and enter the private download folder for client-specific settings. In a trusted local MCP client add a standard I/O server. Choose the Node executable as the command. Use the full path of `atlas-mcp.mjs`, `--context` and the full path of the project JSON as separate arguments. The dialog supplies a configuration example. For a Windows JSON configuration use a path such as `C:/Users/your-name/.../atlas-mcp.mjs`. Replace the paths with your own. No package install is required.
4. To enable proposals, also pass `--propose` followed by `tasks`, `progress` or `both`. Omitting this argument always gives read-only access. The helper rejects requests for more than the exported permissions. Restart the client. Use `atlas_project` to read the snapshot and check its capture time.
5. After the first proposal, choose how often to check the file and select **Connect proposal feed**. Automatic checks run while Atlas is visible and follow your global refresh setting. If the dialog was closed, add a **Local agent feed** in Integrations using `mcp-` followed by the exported `channel` UUID. Refresh the connection or set an interval. Review `atlas_propose_task` results under **Tasks → Connected** and `atlas_propose_progress` results under **Projects → Incoming reports**. You still decide what to copy or approve. An identical proposal to the same feed is stored once.

The helper reads a frozen snapshot at launch. Export another snapshot for updated context and switch the client to the new file and feed. It cannot change Atlas records, read the rest of the workspace or change a provider. The helper has no control over permissions you give the client separately. Treat suggestions as unverified. Connect a proposal feed only to its intended workspace.

Each review feed lives under `.atlas-agents` and contains the SHA-256 digest of its snapshot in the reserved `mcpContext` field. Existing unrelated feeds are rejected. At most 500 task suggestions and 100 reports fit. A busy inbox can be retried. If a crash leaves a lock, stop all clients and export a new snapshot for a new inbox. Each request must fit on one UTF-8 line within 64 KiB.

To stop sharing, remove the client configuration and stop its helper process. Disconnect the source in Integrations, remove its feed file and delete the exported project snapshot. Previously copied tasks, accepted reports, backups and any information already shared with the client or its model provider remain separate.

## Version 1 format

The entire file is one JSON object. Unknown fields, malformed entries, repeated IDs within a list and references to unknown jobs invalidate the snapshot. The maximum size is 4,000,000 bytes. Keep the last snapshot in place until the new one is complete. A failed refresh displays the error and retains the prior snapshot for this launch.

All timestamps are ISO 8601 strings with an offset or Z. Date-only values use YYYY-MM-DD. Timestamps describing work already performed must be in the past, allowing a minute of clock skew. IDs are local to the feed and contain 1–70 ASCII letters, digits, underscores, dots or hyphens. Keep IDs stable across refreshes.

| Field | Required contents |
| --- | --- |
| `version` | Integer 1 |
| `at` | Snapshot timestamp |
| `agent` | Display name, up to 96 characters |
| `status` | Self-reported status, up to 60 characters |
| `active` | Optional non-negative count of active agents or null |
| `jobs` | Optional array, up to 500. Each entry requires `id`, `name`, boolean `enabled`, `schedule` text, nullable timestamps `last` and `next`, plus `status` from success, failed, running, skipped or unknown. A completed result requires a last run time. Include optional `durationMs` when you have a measured, non-negative integer duration in milliseconds. |
| `usage` | Optional array, up to 5,000. Each record requires `id`, `at`, `provider` and the inclusive token count `total`. Optional fields are listed below. |
| `tasks` | Optional array of up to 500 suggestions. Supply `id`, `title` and optionally `project`, `detail`, date-only `due` and `priority` from low, normal, high or urgent. |
| `reports` | Optional array of up to 100 project reports. Each needs a saved `project` name, `observedAt` timestamp, integer `percent` from 0 to 100, a `summary` and `evidence` containing 1–12 nonempty strings. Optionally add up to 12 `blockers`. The top-level agent name applies to each report. |

Usage records may include `model`, `project`, `session` ID, `job` ID, `elapsed` seconds, `calls`, `tools`, `input`, `output`, `cacheRead`, `cacheWrite` and `reasoning`. Omit unknown measurements. Token details never increase the total you supplied. If a cost is known, send both `usd` and `basis` with either billed or estimate. Avoid overlapping usage from other readers. The reader replaces its view on every successful refresh. Include all records you want to keep viewing.

The exact schema lives in `src/integrations/agent.ts` in the source archive. Test fixtures are in `tests/agent-feed.test.mjs`. No task suggestion, schedule or report grants access to run a command or change another service.

## Only sending project reports

**Integrations → Agent reports** reads individual JSON files in `.atlas-reports` in your user folder. Use the same report fields, with an additional `agent` display name on each report. Check the newest 100 files, up to 64,000 bytes each. A report is identified by its project, agent and timestamp. Use **Projects → select a project → Agent reports → Import report** to review one record without connecting a folder.

## Atlas assistant

Choose the waveform in the Dashboard header. Open it from a project to bring that project into focus. The expand button opens the full workspace. Closing the panel keeps your draft and any call running. Use **End call** to stop. Privacy mode conceals the journal and releases the microphone.

1. Start locally with **What’s next?**, **Show the roadmap**, **What’s on my calendar?** or **What did we decide?**. These shortcuts read the active workspace without calling a model. Briefings rank approved blockers, deadlines, focus tasks and priority. A dated report can be stale. Review the project before acting.
2. Open **Visual library** in a project. Add a screenshot, or draw the milestones and tasks currently in the tracker. Use the composer to add a plain text document or a concept flow with one step per line. A roadmap is a dated snapshot. Draw a new one to compare progress.
3. Pick a point in the first image or move it with arrow keys. Use Shift for fine movement. Zoom, label a pin and select **Save view**. Select a second item for comparison. Reopen any saved view from history. Try **Zoom to** followed by the pin name. Ask a connected live model for a saved point by name. It can read titles and points when context sharing is enabled.
4. Save a decision or note from the composer. For migration, review old notes privately, choose their destination project and use **Import notes**. Separate entries with a blank line. Paste up to 50 entries of up to 2,000 characters each within the composer limit. For a JSON page from the original private call history, open **History and decisions → Import a private Atlas call**. Choose the excerpts to keep. This reads the previous private call format only. It never follows a source URL or connects to an old account. Imports are reference material only. Never transfer keys, hidden reasoning, unreviewed output or old approvals.
5. Turn on the optional Home shortcut in **Voice and privacy**. The Home shortcut preference is also cached on this browser. The panel loads on demand. A second browser using the same authorized server and workspace reads the same saved history. Local drafts, microphone access and live connections stay on the original device.

### Focus on a document passage

Open a saved document and type in **Find in document**. Use **Compare with** to search both versions. Matches ignore case and differences in spacing. Enter and Shift+Enter move through repeated matches. Use the arrows beside A or B to line up different occurrences independently. Escape clears a search. Zoom changes text size and keeps the selected passage in view. **Save view** or **Save a decision with this view** preserves each highlight and the zoom in history.

With a project selected, type *Find "launch window" in the Release document*. During a call with context sharing enabled, ask Atlas to show the second occurrence of “launch window” in a named document. The voice provider receives your spoken request. The search runs on this device. The result sent back to the model reports neither document contents nor whether your phrase matched. Driving mode saves the view for later. Review visuals only when parked.

In a supported call, **Discuss in call** opens a preview. For a highlight, review the exact phrase and the surrounding text on the same line or lines, capped at 720 characters of context per document. A missing match blocks that preview. Choose another phrase or remove the unmatched comparison. Clearing the search restores the default preview from the beginning of the document. Only **Share once** sends that preview to the call. Searches in the find box are temporary. A saved view stores positions in the original documents. Typed questions and saved transcripts can contain your words. Use the same or a newer Dashboard build when restoring history with document highlights.

### Collect project screenshots

On the Linux host, select a saved, active tracker project and open **Visual library → Screenshot folder**. Choose **Create folder**. Atlas creates an empty private folder under `~/.atlas-visuals`. Copy the displayed path to a trusted local build step or open it in your file manager. This connects only that folder. It grants no permissions to other accounts, agents or projects.

Save a static RGB or RGBA PNG there, for example `Checkout.png`. Save an updated design under the same name to get a new version. For build tools, write to a hidden temporary file in the folder, set its permissions to owner read and write only (0600), then rename it into place once complete. In a conversation try “Compare the latest two checkout screenshots for Studio”. A new copy enters the library quietly. It will never close an open view. A file arriving during a call does not trigger a model request. With context sharing on, titles and saved labels can reach the model. Review the crop in **Discuss in call** before sending any image.

- Use only material intended for this workspace. Saved copies are visible to paired devices and can be included in private assistant history backups. Atlas strips embedded PNG metadata. It cannot remove sensitive information visible in the picture or its filename.
- The active assistant watches for file changes and checks again when opened after a break. No model or directory crawler runs in the background. Pausing or archiving a project suspends new imports. Use **Inactive screenshot folders** in the library to disconnect archived or missing projects. The files remain in place. Use **Check folder** after a missed change or to retry if the computer cannot watch a folder.
- Use up to eight folders, eight PNG names per folder at once and 32 saved versions per connection. Keep folders dedicated to screenshots, with no more than 40 entries. Each file must be owned by the local user and unavailable for group or public writes. Use static, non-interlaced, 8-bit RGB or RGBA images, up to 2,500,000 bytes and 2400 pixels per side. Atlas skips malformed, animated and linked files. Use **Add screenshot** for other supported formats.
- **Disconnect folder** stops imports and keeps saved pictures and source files. Reconnecting creates a fresh folder. Removing a visual does not erase the file in the folder. The same unchanged file stays dismissed. Transferring a workspace or assistant history does not transfer folder access.

After building with browser test dependencies, run `node tests/assistant-screenshots.test.mjs` and `node quality/assistant-screenshots.cjs` on Linux. Both use temporary folders and fictional projects.

### Find a visual or compare versions

Open a project’s **Visual library**. Search by a few words from the title, a saved pin, a document or a step. Choose a type to narrow the results. Library search uses the visual records already in this workspace. It does not scan your computer, open chats, download every image or contact a model. Uploaded images need meaningful names or pin labels. Atlas cannot search for objects or words inside the picture itself.

- Type “Show the previous checkout screenshot for Studio”, “Compare the latest two checkout screenshots” or “Zoom to Confirm order” for a saved pin. When several versions match, specify the newest, previous or oldest version. Otherwise pick one from the library. You need at least two matching entries of the same kind for the quick comparison.
- Matching filenames of the same type get local labels such as v1 and v2, based on the remaining saved copies in this project. Removing a copy can change the numbers. Saved views use the original records. **Compare newest two** is a preview until you choose **Save view** or save a decision. A typed or spoken display request records the view in history.
- With live context sharing enabled, try “Find my Studio checkout screenshots from May and compare the latest two.” A separate search can find older items beyond the 16 recent ones in a project briefing. It checks titles, current pin labels, type and the date saved in Atlas, using calendar days on the calling device. It returns up to six results at once. The live tool cannot search inside documents or steps. Its temporary references expire with the call. Showing an item never authorizes image sharing. Use **Discuss in call** to review exactly what would be sent.
- For a new roadmap, request “Show the roadmap”. To find an earlier one, ask for a saved roadmap. When driving, leave visual review for when parked.

### Reopen a decision with its original view

Open a visual, set its zoom, mark the relevant detail or choose a second version. Expand **Save a decision with this view**. Write down what you decided. If the view changes while you type, check it again before confirming. The decision preserves the selected items, zoom, focus and pins. It does not duplicate the image files.

During a shared call, explicitly ask “Save this decision with the view on screen” and state your decision. The view must be open in the same project and steady during the lookup. A hidden or changing view, or hands-free mode, prevents that attachment. You can still save a plain decision without a visual. Spoken text still goes to your voice provider.

In **History and decisions**, find the decision and choose **Reopen decision view**. Later changes to zoom and pins do not change the stored decision. Removing either visual drops the attached view and keeps the decision text. Use **Forget entry** to remove the decision itself. Prior provider disclosures are independent.

### Copy one decision between Atlas and a project notebook

On the host, select a saved project in Atlas. Open **History and decisions → Project notebook**. Choose **Review Atlas decisions** or **Review notebook decisions**. Open an entry to review the exact text, source date and destination. Use **Copy** only when ready. Each list shows up to six available decisions per page. Ordinary notes, messages, credentials detected by the content checks and attached views stay out of this flow.

A notebook copy appears in Projects and Notes. An Atlas copy is visible in assistant history, including on paired devices. It can reach an enabled model under existing context or history sharing rules. Review sensitive details before copying. The copy has its own save time. It includes the source date in UTC. Later edits and deletions stay in their respective records. Clearing the private journal leaves notebook copies intact. A matching record ID blocks a second copy, including after edits. Refresh and recheck both sides if a save is interrupted.

### Change project focus in conversation

Type “Show project focus” to see the current groups. Try “Make Studio a main project”, “Make Studio a side project”, “Make Studio normal priority”, “Pause tracking for Studio” or “Resume tracking for Studio”. Use the exact name from Projects. During a live call with project sharing enabled, you can say the same thing. If Atlas is uncertain about the name, clarify it before continuing.

The request saves a **private proposal**. During hands-free use, leave reviews for when you are parked. On the host, open **Conversation → Project focus**. Check the original and requested settings and choose **Apply priority**, **Pause project** or **Resume project**. A paired device can capture requests and see the updated status. Only the host can approve changes to Projects. Discarding a draft leaves the tracker unchanged. The typed shortcuts use no model. Voice uses the existing call.

The tracker is authoritative. Main means High or Urgent. Making an urgent project main preserves its urgency. Side means Low. Normal leaves it in the active list with ordinary priority. Actual blockers, outstanding work and deadlines can still make a side project important. Priority alone never changes a project’s stage. No additional tracker or permanent “main project” list is created.

Pausing sets the tracker stage to Paused. Atlas skips the project in routine catch-ups, scheduled checks of selected chat records and automatic browser updates. Running or unconfirmed work must be resolved first. Other automations and task due dates do not change. Resuming sets the stage to In progress, even if it was previously Planning or Blocked. Blocker text and other tracker details stay intact. Only existing connections and permissions can resume. Explicit reads and ordinary project access have separate controls. A focus request grants no access to messages or tools.

A competing proposal, renamed project or stale review requires a fresh check. Use **Check original save** if confirmation was interrupted. The check looks for the original tracker operation and never repeats it. If that entry has left the tracker’s recent activity log, review the project directly. A matching priority alone cannot prove the original operation succeeded. Dismissing a receipt or clearing the private journal never reverses an approved edit. Back up the journal before upgrading. An older installation may not understand the new proposal history.

### Catch up on active projects

Open **Catch up** in the conversation, type “What changed since we last spoke?” or ask during a call with context sharing. **All projects** covers active tracker projects. Choose a project for a narrower view, or type “Catch me up on Studio” with the exact project name. The local shortcut uses no model. A specific request such as “What's new on Studio?” still opens the usual detailed project sources. For an overview by voice, ask “Catch me up across all projects.” Drive hands-free and wait until parked to review evidence or approve work.

The start time is the last saved speech from a previous call anywhere in this workspace, excluding a live call. Keeping private transcripts makes this date available locally. Live voice additionally requires history sharing to use that time. The fallback covers the last 24 hours. An incomplete transcript, a deleted entry, or a call without saved speech can make this different from the last conversation you remember. No transcript text is needed for the comparison.

Atlas compares dated records available locally. These include the latest tracker check-in and approved report, current task creation, reopening or completion dates, recent work receipts, and selected chat records. Tasks are grouped by their latest recorded status. Changes to undated fields, deleted items, earlier revisions, inactive projects and unlinked chats can be absent. Current recommendations and blockers explain priority. They can predate the comparison window. A receipt can still need review. The spoken result contains at most three project highlights with up to three pieces of evidence per project. Ask about a project by name for details.

The comparison uses existing scheduled checks and saved timestamps. Opening it does not open chats, send messages, mark updates reviewed or run a model. Codex relies on the last software check since startup or a deliberate project read. After enabling a source, a check may be pending. A chat check before the comparison window or over two hours old is flagged as stale. An inaccessible or withheld source is counted as unknown. ChatGPT timestamps give no message content. Opening **Review agent work** can check the selected project's original sources. Only explicitly permitted chat sources contribute to a voice catch-up. General context sharing still sends the normal call context.

### What needs me?

Open **Catch up → Needs me** or ask “What’s still waiting for me?” or “What needs my attention for Studio?”. Type “What needs review across all projects?” for the wider list. This answers a different question from **Changes**. An unsent draft or uncertain outcome can still need review after several calls. Current tracker blockers and deadlines appear separately, including unfinished milestones and waiting tasks. A report can be old, so confirm reported blockers before acting.

- Review uncertain outcomes first. Atlas links back to the original receipt, work draft, task draft, project change or dated chat record. Opening a record leaves its review state unchanged. The original controls and permission checks still apply. Opening Agent work for a specific project can read its linked Codex sources.
- The list uses saved states. It excludes parked projects, except for proposed changes to a paused project, and shows personal drafts under All projects. A reviewed result leaves the list even when the owner requested follow-up. Check the original history for failed, stopped and previously reviewed work.
- Ask “What’s out of date?” or check **Source checks**. A local check can confirm only what was present locally. Atlas flags checks older than two hours, unverified local sources, broken list links and imported dates observed over a day ago. Re-reading a list today never changes when it was collected. A recent snapshot still cannot confirm current chat activity.
- Looking up reviews uses the current workspace records without model polling, transcript scans or new chat reads. During a shared call, the voice tool returns up to three review summaries, tracker priorities and source warnings per page. It omits prompts, task draft text, reply bodies, internal identifiers and chat names. Existing sharing preferences control which chat sources count. The voice provider still receives normal call context. Hands-free mode keeps this review spoken and leaves approvals for when parked.

### What can I fit in 25 minutes?

In the conversation, open **Catch up → Today**. Type “What needs me today?”, “What’s on my calendar?” or “What can I fit in 25 minutes for Studio?”. Use the exact name of an active project, or say “for all projects”. **Needs me** also understands “What’s still waiting for my approval?” and “Which projects are out of date?”. The host handles these shortcuts locally, including when a text provider is configured.

- Atlas reads the current workspace when you ask. **Check again** recalculates the answer. **Rest of today** clears a short window. These checks do not start a model, open chats, refresh integrations, book time or change a task.
- The calendar covers the day across projects. The task recommendation uses the selected project. It checks today’s plan, deadlines, top three and work in progress. Waiting work, unresolved dependencies, missed deadlines and saved time blocks cannot be suggested as new work. Add task durations in Tasks for better matches.
- Times use the Dashboard device’s time zone and working hours. A paired browser uses its own time zone and 09:00–17:00. A short window starts now, even before work hours. New blocks start on quarter hours. A calendar with a failed or outdated visible feed, an all-day hold or a clock change during a short-window day can prevent a recommendation.
- The same calendar rules as **Plan my day** apply to recurring events, exceptions, tentative meetings and task blocks. Free events and hidden calendars are excluded. Check hidden commitments separately. The preview shows at most three timed items and two all-day titles. The check uses all visible conflicts. Other projects’ task blocks use a generic label in a focused view.
- The detailed plan stays on the host by default. To allow it on calls, enable context sharing and **Let live voice and paired devices with model access check today’s plan** before starting. This also lets a paired device with model access check the plan outside a call. Shared results can include event and task titles, times, a recommended task and counts. Event locations, feed credentials, descriptions and full calendars stay out. The existing basic shared brief can include an upcoming imported event. Driving mode gives a spoken answer without opening this view.
- Run `node tests/assistant-day.test.mjs` and `node quality/assistant-day.cjs` after building with the test dependencies. Browser checks use a synthetic workspace, fake microphone and simulated voice service.

### Find project tasks and trace a blocker

In an active saved project, open **Project tasks** in the Atlas conversation. You can also type a request. Try a project name from your tracker in place of Studio.

- “What’s blocking Ship beta in Studio?”
- “Show overdue tasks for Studio”
- “List blocked tasks” in the selected project
- “Find task "Review for release"” using straight double quotes around a title that contains “in” or “for”

The host checks local Tasks only on request, including tasks outside the short briefing. These shortcuts work without a model. Search looks for all the words in a title. Choose **All** to include completed work. Each page shows up to four matches in tracker order. Search again to refresh the list or restart after the tracker changes.

A blocked task can be waiting for a decision, unfinished work or both. Atlas traces unfinished links inside this project and suggests one first step in tracker order. Other prerequisites may remain. Check planned dates and any warning from the tracker or the latest approved report first. Links outside the project stay unnamed. After a call, **First step** and **Open task** on the host go to the corresponding task in the Dashboard. No task is edited or assigned by this lookup.

For spoken lookup, enable context sharing and **Let live voice and approved devices search project tasks** in **Voice and privacy** on the host. Save before starting your call. This extra lookup is off by default. It shares matching task titles, dates, estimates, status, counts and a short dependency path on request. Descriptions, checklist text, source keys and task IDs are excluded from the model result. Paired browsers also need model access. The ordinary project brief can still contain its existing task previews under the general sharing setting.

During a call ask about one project and use words from the task title. Ask for the next page if needed. Atlas can show the same results during conversation. In hands-free mode the result is spoken only. Review task links on the host when parked. Live provider charges still apply to the call.

Run `node tests/assistant-tasks.test.mjs` to check project boundaries, permissions, tracker dates and prerequisite selection. In a built checkout, run `node quality/run.cjs assistant-tasks` with the browser dependencies installed. This uses a real temporary tracker with simulated audio and provider events.

### Show a project progress chart

Type “Show progress chart for Studio” using your project's name, or open the visual library in a project and choose **Draw progress chart**. Both routes use the tracker on this device and work without a text model. During a live call with project sharing enabled, ask Atlas to show the chart or focus on a numbered reading. Calls use your configured provider and can incur charges. Driving mode saves visuals for when you are parked.

The chart shows the current tracker value at capture and up to twelve recent recorded changes, oldest first. Select a bar or use the up and down arrows on it to inspect the timestamp, percentage and measurement. Spacing represents record order. The change in percentage points covers only the latest comparable stretch. A dashed line marks a break such as added scope, a different measurement, missing readings, restored records or dates out of order. Atlas leaves out the trend when the latest evidence no longer matches. It never projects a finish date from these bars.

Use **Save view** to remember focus and zoom. Drawing again reuses an identical snapshot. Changed readings create a new chart you can compare with the earlier one in the same project. The private library retains the measurements and date labels without the underlying task descriptions or report identifiers. Deleting a visual removes its saved views, leaving the tracker and earlier conversation text intact.

### Drawing during a call

With context sharing enabled, ask Atlas to draw a short proposed workflow. For example, “For Studio, sketch the review process in four steps and highlight sign-off.” Atlas can draw two to eight steps, focus on one, or show another saved visual beside it by title. Ask for a distinct name for each alternative. Proposed flows stay in your private visual history and never change task or milestone status. Select a step to highlight it, then use **Save view**. Reopening the visual restores the last saved view even after a long conversation.

Name a pin to revisit it on a saved screenshot. Updating a pin by name keeps the other pins. Live voice receives visual titles, step counts, selected step numbers and pin labels when requesting a brief. It receives no screenshot pixels through this tool. Choose **Ask about this image** if you want to send an image to a configured vision provider. Hands-free mode keeps drawings off the screen until you end the call and choose **I’m parked**.

### Discuss a visual during a call

1. While stationary, start an owner-authorized live call with **Share selected context** enabled. On the device that owns the call, open a project visual. Zoom into a region or choose **Compare with**. The first image can carry named pins. To discuss a document or flow, open the saved item.
2. Select **Discuss in call**. Check the preview and open **Crop and pins** for additional details. You can enlarge the previews, ask a short question or cancel. Opening a preview, following a visual from a paired device or asking Atlas to show an image sends no image pixels. This feature does not activate a camera.
3. **Share once** saves the selected view in the private journal and submits the reviewed material to OpenAI through the active call’s [Responses delegation](https://developers.openai.com/api/docs/guides/live-delegation). It can add provider charges. The submitted material includes the project and visual titles, the question, and up to two previews. Pictures are compressed JPEGs cropped to the displayed image area at preview time. Coordinates and visible pin labels may accompany them. For text and flows, review the displayed excerpt of up to 2,200 characters per item. Check for private details, including credentials inside images. The provider may retain context within the conversation. Sharing once does not enable automatic access to other visuals.
4. A small or unclear preview may need a closer zoom. If a tool is busy, wait for the answer and review a new preview. Visual delivery is never retried automatically. **Prepared for call** in history records the saved view, independently of whether the model received or understood it. The original image remains in your visual library. This differs from **Ask about this image**, which explicitly sends the entire first image to a separate configured vision provider.
5. Hands-free mode keeps this control unavailable. Another paired device cannot submit to your active call. End the call before switching devices. To check the local flow with synthetic images and simulated media, run `node tests/assistant-views.test.mjs` and `node quality/assistant-views.cjs` from a built source checkout with browser dependencies.

### Bring over original Atlas projects

Use **Atlas assistant → Agent work → Bring over original Atlas projects** on the host. This is a one-time copy into the new tracker. The original tracker and its permissions stay unchanged. No model, remote connection or active call is needed.

1. Save a recovery point for the destination workspace. Find its ID under **Bring over original Atlas projects**. Verify that only intended people and paired browsers can see this workspace.
2. Use a trusted, standalone SQLite backup from one original owner tracker. Preserve the filename ending in `.COMPANY-ID.projects.sqlite`, with the original company UUID in place of COMPANY-ID. Use a consistent SQLite backup made by the owner. Never copy a live database file on its own or discard sidecar files. The helper rejects adjacent journal files. The filename identifies the source for review and duplicate detection. It does not authenticate the file.
3. In the Dashboard folder, use Python 3 with SQLite. Replace both IDs and use an unused output path in a private folder outside the installation.

```sh
python3 -I -B atlas-projects.py "/private/backup.COMPANY-ID.projects.sqlite" WORKSPACE-ID "/private/review.json"
```

4. Choose the resulting review file. Confirm the source company and destination. Nothing is selected initially. Expand each plan to check the goal, notes, milestone criteria and tasks. Select only your projects. For active work, choose separately whether to bring its tasks and link their progress. **Import** adds all selected records together. Check **Projects** and **Tasks** afterwards. Protect the backup and remove the private review file when finished.
5. Under **Voice and privacy**, optional description sharing lets Atlas discuss the first 480 characters of a selected or requested project's notes, starting with the imported goal. Requires context sharing. Paired browsers can read these excerpts when enabled. Other project context such as names, tasks and milestones follows the existing context controls. Reconnect chats and agents individually.

Main and side become high and low priority. Paused, parked and untracked work stays paused. Completed work is marked released. Archived work stays archived. Inactive projects add no tasks. An original goal becomes project notes, separate from personal goals. Projects keep targets and milestone weights. A milestone starts checked only if it has tasks and all are done. Native linked tasks retain dependencies, priorities, completion dates and due dates. Blocked becomes Waiting. The new creation time is the import time. Task weights and progress gates are reference notes. Original partial credit and external release estimates do not carry over. Progress can change. Without tasks, edit milestone completion manually.

The review file can contain private text from every project in the source. It excludes instructions, photos, proposals, source registrations, worker conversations and AI reviews. The browser sends only the selected plans and opted-in tasks to this workspace. Check free text for private content before importing. Obvious secrets, hidden reasoning tags, invalid dependencies and oversized records are rejected. Limits include 8 MB per file, 100 projects and 2,000 tasks per workspace, 48 characters per project name, 32 milestones per plan, 96 characters per milestone title, 2,500 characters of combined notes, and 24 prerequisites per task. Check skipped record numbers against the file in a private editor.

A duplicate, name conflict or changed tracker stops the batch. Check Projects and reload the review file before trying again, especially if a connection drops. The original source identity is remembered locally across renames. Deleting the project removes that link. Portable exports start independent workspaces. Reimporting does not merge changes or add omitted tasks. Use a recovery point if you need to roll back, accounting for unrelated changes since that snapshot.

### Bring an earlier Atlas call into the Dashboard

Use the host computer. This is a file import. The original live history reader requires an active authorized owner call. This tool cannot obtain those files, start a call for you or grant access to an old account. In **History and decisions**, choose the destination project, or clear the project for a personal topic. Open **Import a private Atlas call**. Choose private JSON history pages you have already saved. You can select pages from a single call together in any order. Files stay in the browser until you save your selection. Use up to 256 pages, 500 KB per file and 2.5 MB total.

The previous Atlas format identifies a call by ID, revision, start time, coverage and retained line count. Each numbered fragment includes the speaker, start and end times, complete line length and Unicode offsets. Atlas joins matching fragments by position. Incomplete lines and detected sensitive content are omitted. Mixed calls, mismatched revisions or conflicting positions stop the import. The source may have retained only part of the call. A file cannot prove identity or accuracy. Review both speakers carefully before saving.

Search a long call by keyword, select entries and review the selection. **Save selected speech** keeps up to 50 entries at once. Repeat with the same files to keep more. An identical entry in the same project is kept once. A changed entry at a saved position is refused. Reimporting a forgotten entry can restore it. The Dashboard saves speaker, original timing, order, a project-specific grouping key and source coverage. No source URL, original call ID, cursor or approvals are copied into the journal. Nothing contacts the previous installation. Older excerpts without numbered positions still use **Save selected notes**.

Open **Saved calls → Imported calls** to review the saved group. Use **Show in history** for surrounding entries from the same imported call or **Forget entry** to remove individual lines. The ordinary conversation, automatic model context, last-call lookup, catch-up clock and voice history search exclude these imports. They are searchable locally under **Calls**, and paired browsers with history access can read them.

To continue, enable live voice, context sharing and voice history access. Review the displayed excerpts and choose **Use for next call**, then start a call yourself. Only the displayed selection of up to six excerpts from this group, each up to 320 characters, accompanies the usual shared context for this start. Atlas marks it as incomplete and unverified. A saved excerpt grants no permission to act. Removing an entry or changing the journal invalidates an earlier selection.

### Search earlier conversations

Open **History and decisions**. Search across the entire saved journal, even when the entry is older than the conversation on screen. Select a project or keep **All projects**. Narrow results to decisions, notes and imports, calls, visuals or messages. Search for a few words, such as “checkout mobile”. All words must occur in the same entry in any order. Accents, capitalization and punctuation do not matter. Visual titles and saved pin labels are searchable. Atlas does not scan pixels, linked work sessions or attached document bodies. The newest matches appear in groups of 25. **Earlier entries** goes back further. **Show context** opens up to three neighboring entries on either side from the same project. **Forget entry** removes the selected record from future searches. Other copies and past disclosures are unaffected.

From text chat, try “Search history for launch” or “What did we decide about checkout in Studio?” An exact project name after “in” switches to that project. Without it, search uses the current project selection. These shortcuts open matching source entries without saving a duplicate message or using the text model.

Local search sends the query to your own Dashboard in the request body. It does not use a model or send the journal to an external search service. Authorized paired browsers can search the same history they can read. Searches use the current private journal without a separate index to back up.

To ask about older topics by voice, enable **Share selected context** and **Let live voice search older history** in **Voice and privacy** before starting a call. This extra setting defaults to off. For example, ask “What did we decide about mobile checkout in Studio?” The live model can request up to four short, dated matching excerpts per lookup in one exact project, or in unassigned entries when no project is named. The result can include decisions, private notes, imported owner excerpts and your saved words from older calls and messages. The current call, model replies, worker records, images and file contents are excluded from this lookup. Words copied into your own notes can still be found. Results are historical evidence. Verify current status and approve work separately. The model may request more than one lookup. Standard paid call and model usage still apply.

This permission is separate from sharing recent context, the last-call tool and individually enabled project connectors. Turn off context sharing to disable all live tools. Older versions can reject files containing new settings. Back up your private workspace before upgrading. Do not downgrade a modified workspace in place.

### Continue a saved call on another device

Enable **Save private call transcripts** before a call if you want to keep words on the host. This saves text, without recording an audio file. While parked, open **History and decisions → Saved calls** on the host or a paired device. A call covering multiple projects has a separate card for each project that has saved speech. Each card shows up to six excerpts (320 characters each). Use **Show in history** for surrounding entries. New voice decisions and saved views can appear with the speech. Imported excerpts remain under notes.

To continue by voice, enable calls, context sharing and **Let live voice search older history** on the host. A paired browser also needs model access. Review the excerpts and choose **Use for next call**. The conversation switches to that project and shows a removable selection. No microphone or paid request starts here. You can enter hands-free mode before starting. Start a new call yourself. The selected speech replaces the usual recent-message excerpt for this start. Normal shared profile, priorities, project, decisions and any other enabled sharing still apply. The selected speech carries no approval and no image pixels. Check the original source before acting.

The selection is temporary. Closing the assistant or switching project clears it. An intervening journal change requires another review. The previous call must end first. A new call on another device starts a new provider session with its own charges and time limit. There is no automatic call transfer. Forgetting a transcript entry removes it from the next lookup. Separately saved decisions and pictures have their own removal controls.

With transcript saving enabled, the browser sends text at speaker changes, pauses and approximately every five seconds of continuous speech. Ending a call sends up to eight pending fragments with the hangup request, within 19 KB including encoding. Duplicate receipts are ignored. If saving fails, the host still requests hangup. Unexpected browser termination, a network outage or a provider that never sent text can leave gaps. An empty list does not prove that no call happened.

### Capture follow-ups while you talk

With live context sharing on, try “For Studio, save a follow-up to review guest checkout on Friday.” Atlas can draft the item during a call even when transcript saving is off. Ask for the intended date explicitly when timing matters. The model can misunderstand a name or date. A draft sends no notification and creates no calendar event. The call can continue while you capture another item. In hands-free mode, leave reviews until parked.

Without a call, choose **Draft a follow-up** in the message menu. Use **All projects** for a personal item. In **Conversation → Follow-ups**, review the title, project and optional due date. Close any open visual to see this list. Your paired devices can capture and view drafts. Only the host Dashboard can add a task or dismiss a draft. If a project has changed, choose its destination again. Paused and completed projects are excluded.

**Add to Tasks** creates a local Dashboard task. Its title, project and due date become visible wherever those tasks normally appear, including authorized project context. No transcript, agent prompt or conversation history is attached. It uses the same workspace, activity log and revision checks as manual creation. An open task with the same title in that list blocks another copy.

**Open task** goes to the exact task after your call. A receipt records creation only. If a save was interrupted, **Check save** compares the original identifier and approved fields with Tasks and sends nothing. Check Tasks yourself if the item has since been edited or removed. Never infer a failed write from a lost connection. Dismissing a receipt or erasing the journal leaves the native task untouched.

The private journal keeps up to 100 pending items and 20 recent creation receipts. Pending titles are excluded from model context. The live briefing can report the number awaiting review. Existing transcript and sharing preferences still apply to what you say in the call.

### Personal provider setup

#### Guided first connection on Linux

You can always start in local mode without a key. For live voice or open conversation, the Linux browser launcher includes a guided first connection. It uses the same workspace and model checks as the Dashboard.

1. Open Atlas and create or select your workspace. In **Voice & privacy → Connection check**, note the first eight characters of its workspace ID. If old voice or text permissions are still enabled without a provider file, disable them and save. Finish calls and work, then stop the launcher with Ctrl+C.
2. In your private terminal, from the extracted Dashboard folder, run `./atlas --assistant-setup`. Use a terminal you trust. Never put keys in a command, clipboard shared with others, project document or conversation. The helper hides all typed answers. Press Enter after each one.
3. Check the workspace name and short ID. Choose **1** for OpenAI live voice, **2** for local text, **3** for OpenAI text, **4** for both OpenAI services using one key or **5** for OpenAI voice and separate local text. Local text requires a compatible server you trust at 127.0.0.1. Have its port and model ID ready. Only enter the local server’s own key at the local key prompt, or leave it blank if it needs none. Setup never downloads a model.
4. Type **SAVE** at the final prompt to create an owner-only file. Any other answer there cancels. Keys are stored as plain text in the private provider file on this computer. Protect the host and its backups. The helper checks the file locally. It makes no provider request, starts no microphone and does not change any sharing, agent or device permissions.
5. Start `./atlas` again. **Configured · off** means setup succeeded locally. Check your limits and privacy choices before enabling a model. Save preferences. Actual availability and billing depend on the provider. The first call still requires **Talk to Atlas**.

If a provider file exists, running the same command only checks its format and workspace match. It never replaces existing keys or routes. Use the private editor instructions below to add, change or remove a provider. The helper is separate from the desktop app and unavailable from paired devices.

#### Private editor setup

Open **Voice and privacy → Connection check** on the host. This reads the saved configuration at startup. Local project answers work without a provider. The check never contacts a service, requests a microphone or validates a subscription. **Configured · off** means a setting was found but you have not enabled it. **Enabled** means a saved preference permits use. Neither state verifies credentials, account access, pricing, network reachability or delivery. Reopen Atlas after correcting setup problems. A paired device cannot see file diagnostics.


The Linux browser launcher reads an optional private file named `~/.atlas-local/assistant-providers.json` on startup. Create it using a private editor with owner-only permissions (0600) on the same machine. Atlas ignores symlinks, permissions that allow other users, invalid JSON and files over 64 KB. Keep the file out of Git, shared folders and backups sent to others. Use strings for credentials and names. The agent and Codex lists also accept JSON arrays. Only the exact workspace ID shown in **Voice and privacy** is eligible.

```json
{
  "ATLAS_ASSISTANT_WORKSPACE": "replace-with-the-workspace-id",
  "ATLAS_ASSISTANT_CHAT_URL": "http://127.0.0.1:8080/v1/chat/completions",
  "ATLAS_ASSISTANT_MODEL": "replace-with-your-model-id"
}
```

- **Text** supports a compatible Chat Completions server on loopback or `https://api.openai.com/v1/chat/completions`. Add `ATLAS_ASSISTANT_CHAT_KEY` for authentication. Check whether your server supports the specified model, store flag, completion token limit and optional image input.
- **Voice** uses `WORKSPACE_ATLAS_REALTIME_API_KEY` in the same private file. The adapter targets GPT-Live-1.1 with Stone and a separate delegated tool model when sharing is enabled. Account access, availability and charges depend on the provider. A ChatGPT subscription alone does not configure this integration.
- Restart your own local Dashboard after changing that file. Enable only the services you intend to use. Electron’s existing permission policy blocks microphone use. Preview mode disables all assistant providers. The default launcher keeps access on this computer. Keep the local server private. Do not expose it directly on a network.

### Voice and privacy

**Talk to Atlas** requests microphone access and starts a potentially billable call. A call has a configurable 1–60 minute ceiling, initially five minutes. Silence for 60 seconds or loss of the client heartbeat for 25 seconds triggers a server hangup attempt. A client or server failure can delay confirmation. Server restart attempts to close a saved provider lease. Use **End previous call** in settings to retry. Check provider usage after an uncertain connection or hangup. Local elapsed time and reported text tokens are partial measurements, not billing records.

Select **Hands-free mode** before departing. The call stays audio-first and saves visual requests for review when parked. Stop in a safe place before interacting. This mode allows audio and the microphone to continue when another app is visible, where supported. During a hands-free call Atlas registers the optional media stop and hangup actions. Support varies by browser, headset and car. Check the controls while parked. End the call before leaving the device unattended.

When the provider confirms hangup, Atlas saves the call duration before clearing its recovery record. If **Saving call usage** remains visible, check free disk space and folder access. **Retry save** finishes local accounting using the recorded duration. An interrupted save can resume on restart. Do not remove the assistant journal or call file during recovery.

#### Daily limits and private activity

On the computer running Atlas, open **Voice and privacy → Daily limits**. Set either daily voice minutes or a number of text and image model requests. Leave a field empty to disable that daily limit. The regular one-call ceiling, idle timeout and provider limits still apply. The defaults leave both daily limits unset. Preferences and the daily amounts are shared across your authorized devices in this workspace.

- The Dashboard host uses its own calendar day. A call or request belongs to the day it starts, including when you cross midnight. Calls reserve up to the smaller of the remaining daily time and the per-call limit. A confirmed end releases the unused part. Elapsed time is rounded up to seconds and includes connection and hangup time. An ambiguous call start can leave time reserved for that day. A cancellation before the provider request releases the reservation.
- Each connected text or image request uses one slot. A missing response can still use a slot. Typed local shortcuts such as “What’s next?”, “What’s on my calendar?” and “How much voice time do I have left today?” remain available. Lookups during a live conversation still use the call. Agent runs, linked chats, voice tools and outside provider activity have their own charges.
- Open **AI Usage → Atlas assistant** on the host for the last 30 calendar days. Use **Refresh activity** after changes. Closed calls, held time, requests, replies and reported text tokens are shown separately. Missing token counts appear as unknown. Earlier totals stay under **Recorded usage** without invented dates. The journal keeps up to 30 active dates. The report reads only when opened or refreshed, contains no message text and is kept out of usage exports and shared layout files. The paired interface can check its available allowance with model permission. It cannot change the limits or read the dated report.
- These local limits cannot enforce a currency budget at the provider. Lost replies, delayed hangups and outside activity can affect billing. Changing a limit preserves recorded use. Erasing assistant data also erases these counters and limits.

Run `node tests/assistant-allowance.test.mjs` and `node quality/assistant-allowance.cjs` in a built test checkout. On Linux, add `ATLAS_QA_FULL_MINUTE=1` before the second command to wait a full minute for a simulated call to end automatically. The browser test uses a synthetic microphone and local provider responses.

#### If a voice connection drops

For a brief network or audio interruption, Atlas mutes both microphone and playback. It checks the existing call for up to 18 seconds. The recovery time can be shorter when a call limit is near or the last successful connection check was more than a few seconds ago. A normal call also mutes if the page becomes hidden and ends after 15 seconds away. Switching from hidden to visible requires confirmation from the host before resuming. Returning from a long device sleep can end the call immediately.

A confirmed check restores the same microphone and session. The check never creates a new call, repeats a work request, resends an image or counts the check as speech. Unverified connection time can still be billable. Select **End call** at any time. A closed voice channel, a failed audio connection, an invalid reply or revoked access ends the local call. If the host cannot confirm hangup, check provider usage and open **Call status**. When the call has ended, start a new one yourself. Private transcripts and **Saved calls** can help you pick up a conversation. An abrupt shutdown can lose recent words.


**Recover from a closed browser.** If the old connection is still recorded, choose **Call status** or open settings. Check the start time before using **End previous call**. The host can close the displayed call. A paired browser with model access can only end a call it started. If the original browser is unavailable, use the computer hosting Atlas. A stale screen cannot end a newer connection. Use **Check status** to refresh without starting a call.

When the browser stops checking in, Atlas requests hangup after 25 seconds. If the host restarts it tries to close a saved connection. **Waiting for hangup** means the provider has not confirmed the end. Local deadlines and microphone state cannot establish the bill. Automatic retries slow down to once per minute. **Retry hangup** requests another attempt for the same call. Keep the host running. Check provider usage if uncertainty persists. A new call stays blocked until the previous one is closed. No microphone or model is started by checking status.

Enabled text providers receive the submitted message. Live voice sends audio. The optional context switch also sends your private profile, current priorities, next event, scoped tracker details, selected recent conversation and decisions. Live tools may read projects, agent status and visual labels, save decisions, open a visual or create a draft. They cannot approve work. For a vision-capable text provider, **Send image once** transmits the full first picture and question, including anything outside the zoomed region. Review the entire picture before sending. A saved reply can be included in later shared context.

The private workspace directory contains `assistant.json`, separate image files and the current call lease. These local files are not encrypted by Atlas. They are excluded from layout sharing and the standard workspace recovery archive. Entries and saved images can be removed individually. Erasing this journal does not remove external provider records, your backups or Dashboard project records. Removing a project does not erase historical conversation entries.

### Back up and restore private Atlas history

On the host computer, use **Atlas assistant → Voice and privacy → Private history backup**. A paired browser cannot create or restore these files. You can check a file without importing anything.

1. End the call and settle open or uncertain agent work. Save a matching [Dashboard backup](recovery.md) first so the projects and their original identifiers can travel with you.
2. Select **Create a backup**. Choose all saved conversations, one project or the personal conversation. Enter a unique password of 10–256 characters twice and choose **Download encrypted history**. Store the password separately. Atlas cannot reset it.
3. Choose **Open a backup**, select the downloaded `.atlas-history` file, enter its password and use **Check file and review**. Atlas checks it in your browser. Review the date and counts. Use **Close file** to finish without writing anything.
4. To move to a new computer, restore the matching Dashboard backup first. Turn off context sharing and save. Open the history file on that host. Check the destination workspace name and identifier. Nothing is selected initially. Select only the histories you want, confirm you trust the file and choose **Restore selected history**.
5. Check the conversation and reopen a saved visual before removing your old copy. Review access for paired devices and any context you want to share before enabling those features again.

Only selected histories go to the local host for restoration. The password stays in your browser. Each destination conversation must be empty. A project needs its original ID and exact name. A new project with the same name cannot take its place. If an unavailable or deleted project lacks a name or stable ID in the export, its history cannot be restored. Keep the original workspace in that case. If the destination changed during review, refresh the list and review again. If the connection breaks during restore, check the destination before retrying.

Files can contain private text, saved call transcripts, decisions, annotations, comparisons and original images, including content outside the saved zoom. Treat the whole file as sensitive. Automatic checks cannot detect every secret. This feature excludes raw audio, provider setup, private profile settings, permissions, payment limits, drafts, agent jobs and dispatch receipts. Restoring never resumes a call or sends a prompt. Paired devices with access to this workspace can read restored history. Some restored text may enter future provider requests if you enable context sharing.

The encrypted file limit is 64 MiB. For large libraries, save separate projects. Each workspace journal holds up to 20,000 entries and 512 visuals within 24 MiB of journal data, with image files stored separately. An oversized selection is refused. Keep the original data until you have verified recovery.

To test with fictional workspaces, run `node tests/assistant-backup.test.mjs`, then build the Dashboard and run `node quality/run.cjs assistant-backup recovery` with the browser test dependencies installed.

### Pair your own phone or computer

Device access is optional and off by default. It requires the Linux browser launcher, a trusted host and a private HTTPS address dedicated to Atlas. The host must stay awake with the selected workspace open. Start with local chat. You can test pairing without an AI account.

1. In **Atlas assistant → Voice and privacy**, copy the workspace ID. In the same private provider file described above, include these three fields. Keep your other settings. Use your actual private hostname and owner login. Include a nonstandard port if needed, with no path or scheme.

```json
{
  "ATLAS_ASSISTANT_WORKSPACE": "replace-with-the-workspace-id",
  "ATLAS_ASSISTANT_DEVICE_HOST": "example.your-tailnet.ts.net:8831",
  "ATLAS_ASSISTANT_DEVICE_LOGIN": "owner@example.com"
}
```

2. Start the Linux launcher with `./atlas --companion`. It creates an owner-only Unix socket at `~/.atlas-local/atlas-assistant.sock`. The data directory must belong to you and be private (0700). The companion adds no TCP listener. **Your devices** shows the configured address once the local socket is ready. This does not confirm the phone can reach it.
3. On a network you administer, arrange a dedicated private HTTPS origin in [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve#identity-headers). Restrict access to your own devices. Route only its root to the absolute Unix socket path. Serving a Unix socket on Linux needs administrator setup. Do not run Atlas as root. Use your own signed-in device, since a tagged device can lack a user identity. Keep request headers, authorization and bodies out of logs. Never route the Dashboard port, trust a browser-supplied identity, share the origin with other apps or use public Funnel. Atlas never configures the network for you.
4. Open that private address on your second device. Choose **Connect this device**. Enter the eight digits shown there in **Your devices** on the host within five minutes. Give the browser a recognizable name and select 1, 7 or 30 days. Only approve a browser in your possession. Choose **Approve device**, then **Check approval** on the second screen.
5. The paired browser can see this workspace’s private assistant journal, briefing, project context, visuals, work receipts and linked results. It can save messages, decisions, visuals and drafts. Pairing is for the same owner. Keep the device locked when unattended. The Dashboard, provider setup, erasing history and managing other devices stay on the host.
6. **Allow configured text, image and voice models** permits use of services enabled on the host. Charges and context sharing follow the host settings. **Allow work approvals and controls** permits reviewing and authorizing individual drafts or controlling eligible work. Both are off for each new pairing. Revoke and pair again to change them.
7. Save a decision on one screen and check it on the other. To present a drawing, enable **Follow new visuals from my other screen** on the viewing device and leave the conversation open. This follows newly saved views while you are idle. It avoids interrupting a call, hands-free mode or a message you are composing. End a call before switching devices. Start audio yourself on the other device. Unsent drafts and live microphone streams stay on their original screen.

### Check private phone access

Run `./atlas --companion-check` in another terminal on the Linux host. Keep the launcher open. The check is read-only. You can also run it before setup to find the first missing step. It never creates a workspace, approves a device, sends a prompt, turns on the microphone or starts a model.

- First it checks the private settings against the selected workspace and tries to connect to the owner-only socket without sending a request.
- With matching settings it asks `/usr/bin/tailscale` for local status without peers and for Serve status. It checks this machine’s name, HTTPS port, a dedicated root handler, the exact socket target and the Funnel flag for this address. It only prints fixed messages. No raw network details or account names are logged. An unrecognized configuration needs manual verification.
- If the route is missing, have the network administrator check the local `tailscale serve --help` for Unix socket support and verify a spare port first. For the example address above the target is HTTPS port 8831, path `/`, proxy `unix:/absolute/path/to/.atlas-local/atlas-assistant.sock`. Avoid replacing any existing service. A foreground Serve route disappears when its terminal closes.
- A host check cannot verify a phone’s network, access rules, identity, certificate or microphone. On the phone, use the address under **Your devices** and finish pairing. Select **Refresh device activity** on the host. **Last verified** records the latest authenticated request or proof for an active session. It does not imply a call is open. It clears with those sessions and stays out of exports.

[Serve v1.104.7](https://github.com/tailscale/tailscale/blob/v1.104.7/ipn/ipnlocal/serve.go#L936-L943) sends `Host: localhost` to a Unix socket. Atlas accepts that form only with the [Serve-supplied original host and HTTPS scheme](https://github.com/tailscale/tailscale/blob/v1.104.7/ipn/ipnlocal/serve.go#L1066-L1079), an exact private address including any nonstandard port and the matching owner login. The private socket also supports an unchanged host. Contradictory forwarding headers fail closed. Browser writes must come from the configured HTTPS origin. Pairing and separate model and work permissions still apply.

### Present a view on a second screen

Use two screens you control in the same private workspace. You can speak on one screen and show a roadmap, screenshot or document on the other. The viewing screen needs access to the saved visuals. It does not need permission to use a model or approve agent work.

1. On the viewing screen, open **Voice and privacy** and choose **Follow new visuals from my other screen**. Return to **Conversation**. This option is temporary. Keep the screen visible. Do not start a call on the viewing device.
2. On the presenting screen, open a saved visual. Optionally compare it with a second visual from the same project. Choose **Present live**, then **Start presenting**. A call on this screen can stay open.
3. Zoom, select a step or chart point, or highlight a passage. The second screen fits the same focus to its own layout. Only screens following this workspace see the live movements. They resolve previously saved content and labels from their own authorized copies. Unsaved pin labels, questions, decisions and provider credentials stay out of the presentation. Use **Save view** for pins or any position you want to keep. Presenting itself never sends a picture to a model.
4. Choose **Stop presenting**, change the visual or comparison, hide the tab or close the view to end the live link. If the presenter vanishes, the host expires the link after 24 seconds without contact. Only one screen can present at once. The last visible position can stay on the viewing screen. Choose **Stop following**, interact with the local view, close Atlas or start a local call to leave follow mode. An idle viewer may continue following newly saved views after the live presentation ends.

Live positions are temporary. They are excluded from history, provider prompts, usage reports and backups. Losing the host ends the presentation. Start it again after reconnecting. Use the visual controls only when stationary and safely parked.

A browser stores a non-exportable signing key in its own local storage database. Clearing site data or changing browser profiles can require pairing again. The host keeps device names, public keys, expiry and permissions in `assistant-devices.json` outside workspace exports. Sessions expire within 12 hours and require fresh proof after a host restart. Reopen the private address to sign in again during the grant period.

To remove access, select **Revoke** on the host or **Disconnect this device** in the paired browser. The host rejects later requests and attempts to end a call started there. Confirm hangup in **Voice and privacy** if the provider is unavailable. Already delivered information, approved jobs and previously submitted model requests can outlive a connection. An offline screen can retain earlier content. Close it and clear site data if needed.

To disable access, revoke devices, remove the private route you set up and launch without `--companion`. Changing workspace, hostname or owner requires new pairing. If an earlier device file belongs to a different configuration, close Atlas, keep that file in a private location outside the data folder and start with a fresh device list.

Before relying on mobile audio, test while parked. Verify owner identity, browser microphone permission, clear speech, interruption, stop, idle timeout, phone locking, lost connectivity, recovery and a revoked device. Inspect actual provider usage separately. A desktop browser simulation cannot verify phone audio or background behavior.

### Talk while an existing chat works

Open **Atlas assistant** after setting up voice. On the call screen, choose **Talk to Atlas**. The centre mark responds to the speaking state. **More** opens the conversation, history, agent work and privacy controls. **Back to Atlas Live** returns to the same call. Escape returns from details or dismisses a visual first. Closing the assistant keeps an ongoing call running. Use **End call** to disconnect.

When you’re parked or at your desk, ask Atlas to show a project roadmap, diagram or saved image. The visual fills the call screen. Use **More** for zoom, comparisons and other tools. Hands-free mode keeps visuals and approvals out of the way while driving.

For a connected destination, try “Draft a prompt for the Design review chat in the Studio project on Codex.” Identify ChatGPT explicitly for a browser chat. The project briefing reports available routes separately from saved references. Atlas can summarize the instruction aloud. **Review prompt** shows the project, app, original chat, ID and complete text. Choose **Approve & queue** for Codex or **Approve & send** for ChatGPT only after checking those details. Closing a review leaves a draft. **Discard** cancels the draft. A model, transcript or reply cannot approve a send. Return from a visual to see pending drafts. Additional receipts are in **More → Agent work**.

The call continues while the original chat processes the request. You can switch topics or use a different project. One unresolved request per project blocks another send. Ask Atlas for work status. Queued work has not necessarily started. If the receipt is uncertain, check the source and verify the original request rather than resending. The browser checks the selected conversation before a voice draft and checks it again at delivery. If it changed, review the new reply before requesting another draft.

For local acceptance on Linux, run `node quality/assistant-desktop-queue.cjs --in-call` and `node quality/assistant-browser.cjs --in-call` after building and installing the test browsers. Both use a simulated realtime provider and microphone. The first uses the installed desktop queue with a disposable profile. The second runs the native messaging extension against an isolated synthetic chat page with its test host permission already granted. They do not confirm a personal account or a real audio session.

### Connect selected chats in a browser

This optional Linux preview works with your signed-in desktop browser on the same trusted computer as the Dashboard. It uses a [Chrome native messaging host](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) connected to a private local socket. There is no new web server or public port. The desktop catalogue below is independent. You can use either or both.

**Set up on the host**

1. Start the Linux browser edition once and copy the workspace ID in **Voice and privacy**. Use a private installation in a stable location owned by you. If building from source, use a fresh checkout with `umask 077` before building. Keep both the installation and `~/.atlas-local` private. The host checks ownership and refuses a data directory readable by other users.
2. In your chosen browser profile, open Extensions, turn on developer mode and load the unpacked `dist/chatgpt` folder. Copy its 32-letter extension ID. Use a dedicated profile with your intended ChatGPT account. Never pair a shared computer, managed profile or another person’s account.
3. From that installation run `node dist/bridge-host.mjs --install chromium YOUR_EXTENSION_ID`. Substitute your actual ID. For standard Google Chrome or Brave Linux profile locations replace `chromium` with `chrome` or `brave`. The command registers only that extension. It refuses to overwrite a different registration. Moving the installation, using a self-contained browser package or switching Node installations can break the path.
4. In the [private provider file](#personal-provider-setup), set `ATLAS_ASSISTANT_WORKSPACE` to the exact workspace ID and `ATLAS_ASSISTANT_BROWSER_ID` to the extension ID. Start the Linux edition with `./atlas --chatgpt-browser`. Keep both programs running. Optional device and agent flags remain separate. Only one browser connection is accepted at a time.
5. Sign in and open a private conversation you own on chatgpt.com. Click the extension, verify the chat title and identifier, and offer it for reading. For sending, explicitly select **Allow individually approved prompts** before offering. The browser asks for permission on chatgpt.com. That permission is site-wide. Atlas restricts reads to the individual conversations you offer and then link in the Dashboard. No API key is needed for this link.
6. On the host, select an active, saved project. Choose **Atlas assistant → Agent work → Browser chats → Find offered chats**. Check the project, chat title and full ID. Choose **Link for reading** or **Link with approved prompts**. Start with reading. Use **Read latest reply** to check against the original. Initial setup and connection changes require the host. A paired device with access to the assistant can read linked replies.

**Use it**

- Open linked conversations update from page changes. Background checks never open every chat. An explicit read or approved prompt can reopen the exact conversation in a background tab. Page loads use the signed-in site. The connector does not use a model to check for changes.
- In **Voice and privacy**, both **Share selected context** and **Share linked browser chat titles and visible reply excerpts with enabled models** are required to share browser context automatically. Ask for the latest reply by project and exact chat title, or for a short draft. The voice assistant can propose a prompt. Only a separate, authorized **Approve & send** action can submit it. Check the destination, exact text, account and any cost before approving. Review when parked.
- The extension supports one unambiguous tab, visible message IDs, a stable title and an empty plain or rich-text composer. It refuses to replace drafts or send attachments. Unknown layouts, partially loaded pages, sign-in changes, duplicates and ongoing generation can prevent verification. Check the source chat yourself before trying anything else. The page layout is outside Atlas’s control. This is a browser integration, independent of the ChatGPT desktop app and Codex.
- Atlas records approval before contacting the browser. A matched reply needs a new user turn with the exact prompt after the reviewed exchange. **Completed** means a matching visible answer was observed. Check the substance before marking it verified. **Uncertain** means the outcome is unknown. A failed operation may have left text in the composer or may already have sent it. **Verify** reads only. Reconnecting never replays a send. **End local tracking** cannot cancel work already received by ChatGPT.
- The extension stores chat titles, IDs, workspace, grants and single-use attempt markers locally. The private assistant journal stores a preview of up to 8,000 characters, approved prompts, receipts, matched replies and message identifiers. Optional model context is limited to excerpts of up to 1,200 characters per reply. Filters reject known reasoning markup and common credential patterns, but cannot recognize every secret. Choose chats accordingly. Assume anything you say or type to a provider can be included in that conversation.
- To disconnect, unlink in **Agent work**, disconnect the chat in the extension and revoke site access if finished. Unlinking removes the preview. Existing receipts and records at the provider remain. Quit and start Atlas without `--chatgpt-browser` to disable the local bridge. For full removal, remove the extension and its own `local.atlas.chatgpt.json` in the browser’s `NativeMessagingHosts` folder and matching `~/.atlas-local/chatgpt-host-YOUR_EXTENSION_ID` launcher after verifying their paths.

**Verify from source** with `node tests/assistant-browser.test.mjs` and, on Linux with the quality browser dependencies, `node quality/assistant-browser.cjs`. The latter runs a real browser extension and native host against a simulated chat page. It grants the test copy site access in a disposable profile. A signed-in owner still needs to verify the permission dialog and page compatibility, starting with a read-only chat. Never test a send without specific approval.

### Import selected ChatGPT references

In **Agent work → Saved ChatGPT references** on the host computer, choose a private Atlas reference list. Review the ChatGPT source group, choose one saved active tracker project and select the conversations to keep. Verify the destination carefully. Similar names are not enough. After saving a group, choose another group from the same file. **Close file** clears the preview. Switch to **All projects** before opening the file to map several groups without leaving the screen.

A saved reference gives you a link to the original and the date from the list. It does not read a chat, request a browser grant or create a delivery destination. Atlas cannot verify a file's origin. Use only a list you trust. Paired browsers can read saved references. The owner's separate **Let voice use imported chat titles and dates** setting permits live tools to use that metadata alongside shared context. A project briefing can include up to six recent reference titles. Catch-up can include an imported date when it falls within the comparison window. Neither proves online status. Unsaved entries stay in the local preview. The standard recovery export excludes the private assistant journal.

If the [desktop activity reader](#track-changes-in-selected-chatgpt-conversations) is configured, select a single active tracker project and choose **Track matching chats**. The host checks saved links for this project only. One exact local record must corroborate each thread ID, source project ID and title. Its clock cannot be older than the saved update. Matching links move to **ChatGPT activity** with the account binding and two-hour checks. Unmatched links stay saved only. A change to a matched chat after the recorded update appears for review. Tracked activity has its own sharing permission. Manual file refreshes can update a saved reference only when the observation is newer, the update time has not gone backwards and the project, ID and title are unchanged. Removing a reference leaves the original conversation, any independent browser link and previous model disclosures alone.

#### Match missing conversations automatically

A chat can appear in the ChatGPT project list before it appears in the desktop app’s local library. On the host, track at least one conversation from the desired account first. Close the file preview. Under **Saved ChatGPT references → Automatic matching**, choose an already tracked conversation to identify the account. Review the saved links, select the ones you want and choose **Start automatic matching**. Use **All projects** to include several active projects at once. Future imports start with matching off.

The host checks once immediately, when the Dashboard starts with that workspace active and every two hours while the workspace stays active. It only compares selected desktop records. This uses no AI tokens, opens no conversations and has no access to online message contents. It does not force the desktop app to refresh its library. Some conversations may never appear there. A last attempt is not evidence that the conversation is up to date.

Atlas records a workspace-specific fingerprint for the selected account. The chosen example must still match when you enable the checks. Removing that example later does not change the account for the waiting links. Renamed, moved, duplicated, stale and wrong-account records cannot advance. To change the account, stop matching and make a new selection. If you disable the desktop reader or pause a project, its checks stop until resumed.

A verified match moves into **ChatGPT activity**. A later update time than the imported one appears for review. Tracked titles and dates then follow the separate activity sharing setting. Matching never enables a new sharing permission. **Stop matching** keeps a dated link. **Remove reference** forgets the link and its pending checks. For an already matched conversation use **Stop tracking** under ChatGPT activity.

#### Refresh waiting links from a private project list

Use this optional fallback for links missing from the desktop library. The Dashboard can compare a small file on this computer when you or a trusted exporter supplies a newer project list. **The Dashboard cannot request this list from ChatGPT itself.** Without a new list, the imported dates stay where they were. A successful file check says nothing about unread messages or whether a new reply exists.

1. Complete automatic matching above. Keep one current tracked example from the correct account in an active project. Choose only the missing conversations you want to check.
2. Place an Atlas reference file in the format shown below in the private folder for this workspace. The default Linux path is `~/.atlas-local/<workspace-id>/assistant-chat-list.json`. Find your own workspace ID under **Voice and privacy**. Use an ordinary file owned by you with permissions 0600. Keep it outside the installation and version control. Never put account keys, an account export or message content there.
3. Include the tracked example and the waiting conversations, each under its exact original ChatGPT project. Use the actual time you observed the listing. Changing the date on an old export would misrepresent its freshness. The list must be less than a day old and observed at or after the desktop example’s latest activity. A listing may give the same exchange a slightly different timestamp. Atlas never copies the example’s date into the desktop library.
4. On the host, close any preview. Open **Saved ChatGPT references → Private list updates**. Choose the example, select the links to include and click **Enable list updates**. Setup requires every selection to match. Use **All projects** to include several active groups. Newly saved links stay out until chosen.
5. The host checks on startup and every two hours while the workspace is active. **Check list now** runs one extra local check. A trusted exporter can write a new complete file privately to the same folder and rename it into place. Keep the example in each file. No model or network request is made by this reader. Any separate exporter has its own costs and access requirements.
6. **Mark date reviewed** acknowledges the displayed timestamp only. Newer dates stay visible until reviewed, including when a waiting chat becomes available in the desktop library. Ask “What changed on ChatGPT?” for counts. Live briefings can use these dates only with context and reference sharing enabled. Desktop activity has its own sharing setting.

The local account is checked against the exact tracked example. This cannot prove who created a file. Only use a trusted source. Missing, shared, expired or malformed files leave the previous information in place. Moved, renamed, conflicting, omitted or older entries cannot advance. Watch the observation time separately from the last check. Pausing a project suspends its updates. Pausing the example’s project prevents verification.

Choose **Manage link → Stop list updates** to keep desktop matching. **Stop matching** ends both checks for the waiting link. Removing the tracked example stops its dependent list checks. A successful desktop match switches that conversation to the desktop reader. Removing links or clearing the journal leaves the separate input file on disk. Remove that file yourself when finished.

#### Reference file for other installations

Use an authorized project listing, or enter metadata for your own projects. A full account export, private keys, signed-in browser data, message text, commands, summaries and extra fields are unsupported. This is a small Atlas interchange format. The app does not depend on a particular ChatGPT export command or a running model. Store the file privately outside the installation. Use a unique original conversation ID from the private chat URL and the original source project ID. The two dates are Unix milliseconds. The observation must be at least as recent as the update. A file may be up to 128 KB with up to 64 distinct conversations in total. The workspace holds up to 64 saved and automatically tracked references combined.

The following example uses illustrative identifiers. Replace them with verified data before use.

```json
{
  "format": "atlas-chat-references/1",
  "observed": 1767225600000,
  "groups": [{
    "id": "g-p-example",
    "label": "Design",
    "chats": [{
      "thread": "00000000-0000-4000-8000-000000000001",
      "title": "Design review",
      "updated": 1767225500000
    }]
  }]
}
```

### Track changes in selected ChatGPT conversations

Use this when a project has chats in ChatGPT outside the Codex work area. The optional Linux reader uses the desktop app’s local catalogue. It can detect that a timestamp advanced. It cannot confirm the latest online state, read replies or send prompts.

1. In the [private provider file](#personal-provider-setup) set the exact workspace ID and add `"ATLAS_ASSISTANT_CHATGPT": "catalog"`. No API key is needed. Restart your local browser edition. Only enable the reader for a workspace you own on a trusted host.
2. Open the chat in your ChatGPT desktop app so its entry is available locally. In the Dashboard, open an active saved project and choose **Atlas assistant → Agent work → ChatGPT activity**. Enter the original chatgpt.com conversation address and exact chat title. Choose **Track this chat**. A public share link cannot identify your private chat. Linking creates a starting point for future comparisons.
3. Atlas checks selected entries when the host starts and every two hours while that workspace is open. Paused, released, archived or completed projects skip checks. **Check for changes** reads only linked entries for the selected project. No model or external request runs for a check. Up to 64 chats can be linked, each to one project.
4. Ask “What changed on ChatGPT?” or select an update from the conversation. **Open original chat** opens ChatGPT in your browser. Sign in to the right account to read it. **Mark reviewed** acknowledges just the timestamp you saw. If a newer update arrived, check again. The local browser controls tracking and review. A paired browser can see the same notices and source links.
5. The assistant journal stores the selected title, conversation and project IDs, a fingerprint of the original account and project, timestamps and verification state. It excludes the account identifier and message bodies. A missing, ambiguous, renamed or moved chat stays unverified. If you have checked a deliberate change, stop tracking and link the corrected chat again. The desktop catalogue is an implementation detail and can lag behind or change format.
6. Model access requires both **Share selected context** and **Share update counts and changed chat titles and dates** under **Voice and privacy**. This optional summary includes counts and up to six changed titles and dates. Never put secrets in titles. As with other content, anything you type or discuss yourself can appear in the conversation.
7. Choose **Stop tracking** to remove a saved link. Open **Agent work** without a selected project to manage older links. Removing the catalogue setting stops the reader on the next launch. Previously saved messages and provider records are independent.

To verify with a disposable catalogue, run `node tests/assistant-chatgpt.test.mjs` and `node quality/run.cjs assistant-chatgpt` from a built checkout with browser dependencies.

### Saved Codex replies

The Linux browser edition can check selected Codex desktop chats on the same computer. This is separate from the AI Usage connection. Installing a usage reader or enabling folder matching never grants access to message content.

### Connect several projects at once

If you have the previous Atlas version 1 Codex read targets file, set up the matching projects in the tracker first. Keep this file private. Use the same computer and desktop account as the original chats.

1. Open the intended workspace. End any call and turn off local Codex checks and excerpt sharing. Stop the Linux launcher and run `./atlas --codex-links`. If a provider file exists it must match this workspace.
2. Open **Atlas assistant → Agent work → Connect saved Codex chats** and choose the previous list (up to 1 MB and 500 entries). The page filters out remote targets, repeated chat IDs, invalid fields, unmatched or ambiguous project names and parked projects. It sends only selected references for verification. Pick chats individually or by project.
3. Choose **Verify selected**. The host checks the title, ID, folder, archive flag and expected session path in the local index. This checks identity only. It cannot confirm that a saved answer is available. Review any skipped rows. Confirm within five minutes to save only the verified links. Existing registrations stay unchanged. Allow up to 12 per project and 64 total across both sets.
4. Restart normally with `./atlas` to close setup. In **Voice & privacy** enable **Check linked Codex chats locally** and save. Excerpt sharing requires separate permission. These links cannot queue messages. See the saved reply controls below.

Atlas stores these references separately in `~/.atlas-local/assistant-codex-links.json` with private permissions. They stay on the host, outside workspace backups. If it reports a conflict, verify the workspace ID, file owner, permissions (0600) and overlap with manual links. No imported links are used during a conflict. To revoke access, disable checks and sharing, reopen setup and confirm **Remove imported links**. Original chats, manual links and saved conversation notes remain. To change just the selection, remove the imported set and review a new one.

### Configure individual links manually

1. Save a project in the tracker. Choose the assistant waveform and open **Agent work** for that project. Expand **Prepare Codex links**.
2. Select your old Atlas Codex read targets file, if available. Only local entries with the exact current project name appear. Pick each chat explicitly. Alternatively, enter its Codex thread link or ID, exact saved title and full Linux working folder. Chat titles and credentials are different. Keep secrets out of the setup form.
3. Review the private setup preview. The selection is temporary. Closing the form clears it. For a first installation, put the preview in the private file described above. For an existing installation, keep the same workspace ID and add entries to its `ATLAS_ASSISTANT_CODEX` array. Use each thread once, with up to 12 per project and 64 total. Keep unrelated settings intact. Never share this file or put it in a repository.
4. Reopen Atlas. In **Voice & privacy**, enable **Check linked Codex chats locally** and save. Try “What’s new on Studio?” with your own project name. You can also open **Agent work** and check again. Atlas groups linked chats by the tracker project ID, even after a project rename.
5. For voice summaries or a connected text model, also enable context sharing and **Share saved reply excerpts**. This sends selected project evidence when a status request uses it. Up to four replies can be excerpted at 1,200 characters each, including chat names, timestamps and recent tool labels. Spoken responses or saved conversations may repeat that information. Turning off local checks stops future reads and removes cached answers. To disconnect a chat, remove its private entry and reopen Atlas.

While the local server is running, the active authorized workspace checks linked, unfinished projects every two hours without a model call. An on-demand check verifies the selected project again. The reader uses the local desktop index, skips archived and mismatched entries, and reads only the last 256 KiB of a changed plain history file. For a compressed history it checks the desktop turn index and the exact final message without unpacking the archive. It requires a matching final answer and completion for the same turn. It never interprets a tool result, private reasoning or an earlier turn as the latest answer. An unconfirmed result can mean a new turn is still open, an unsupported format or insufficient evidence near the end. Use the original chat to verify. Opening the link requires a registered Codex desktop handler on the viewing device.

The local card shows up to 8,000 characters and the last eight recognized tool events from the checked portion. It omits command arguments and tool results. Sensitive-looking replies are withheld, but filters can miss personal information. Review the linked chats before allowing model access. The card reflects saved history only. This reader cannot start turns, change models, verify a live worker or send a prompt. Web ChatGPT conversations require a separate connection.

### Sending to an existing Codex desktop chat

This is an optional Linux integration. It requires the desktop application on the Dashboard host, its local turn index, the experimental desktop queue protocol in `/usr/lib/chatgpt/resources/codex`, Python 3 and libseccomp. A desktop update can change those formats. The reader and the queue have separate permissions. The desktop account controls model choice, tool permissions and charges.

1. In **Prepare Codex links**, choose **Allow individually approved messages** only for chats where you intend to queue work. The preview adds `ATLAS_ASSISTANT_CODEX_QUEUE` as a list of the corresponding thread IDs in your private file. Every ID must already have an exact project, title and folder in `ATLAS_ASSISTANT_CODEX`. An unknown or repeated ID disables the entire queue connection.
2. Launch `./atlas --codex-queue` in your desktop session. Enable local checks. Leave sharing off to prepare drafts by hand. To let a live call look up chat names, request saved excerpts and prepare work by title, enable both sharing switches. Say the project and the destination. If several chats match, choose one in **Agent work**.
3. When parked, check the exact title, chat ID and full draft. Only **Approve & queue** adds the message. Atlas checks that the original saved turn is unchanged and the queue is empty. The local queue helper runs with sockets disabled. It cannot run an agent or approve a tool. Dashboard separately asks the desktop to open the registered chat. If this fails, open the original chat yourself. A message can run later even after Dashboard closes. Desktop work has no Dashboard time limit or automatic expiry.
4. **Queued** confirms the desktop accepted the message. **Running** requires an exact saved user message and active turn. **Completed** means that turn recorded a matching final reply. Review the actual work in Codex. The local journal stores the draft, receipts, tool categories and up to 8,000 characters of the matched reply unless withheld. A newer unrelated answer cannot replace it. A private review note can record your decision.
5. **Remove queued message** only removes the same pending message if its full text and both identifiers still match. If it has started, stop it in Codex. **Verify** checks the original receipt without sending again. While Dashboard is running, file changes trigger local checks for up to six hours per observation period. Opening the assistant again after a restart reconciles active receipts. Initial matching checks up to 16 turns following the reviewed checkpoint. Once matched, Atlas follows only the recorded turn. Missing evidence stays uncertain. An unrelated conversation update cannot redirect a removal. Atlas checks that the original project route, job, prompt and pending queue receipt still match. Only a confirmed removal counts as cancelled. Check the original session if the receipt changes or delivery remains uncertain.
6. Turning off local checks pauses observation. Re-enable to check the original receipt. **End local tracking** closes only the local receipt and leaves the outcome unknown. It never removes desktop work. Check the original chat before starting a replacement. For complete disconnection remove the allowed queue IDs from the private file and reopen without the flag. Existing local history stays private until cleared.

A private provider entry can point to the same chat as a previously imported read link. With link setup closed, Atlas merges identical project, thread, folder and title records for reading. A mismatch keeps the conflict visible. Only the explicit provider entry and its message allowlist can authorize the route. An import alone never grants sending.

### Agent routing

A project needs a stable tracker ID. Save a legacy project first. A local operator can assign a dedicated project-bound Runs adapter by adding `ATLAS_ASSISTANT_AGENTS` with a **string** value containing a JSON array, plus its separate bearer secret, such as `ATLAS_AGENT_KEY_BUILDER`. Each item in the array has this form.

```json
{
  "project": "replace-with-project-uuid",
  "name": "Builder",
  "profileId": "studio",
  "session": "studio_main",
  "root": "/example/studio",
  "port": 4321,
  "keyEnv": "ATLAS_AGENT_KEY_BUILDER"
}
```

Use a dedicated authorized endpoint on 127.0.0.1. It must enforce its own approval, scope, tool, budget, cancellation and ownership rules. Never point it at a generic gateway to bypass task checkout. Atlas checks profile, session-aware run receipts and reconciliation on /health, then requires a matching session and root, cooperative stop, project binding and hard deadline support on /v1/capabilities. Work is submitted once to /v1/runs. The adapter must implement /workspace/submissions/{request_id}, /v1/runs/{run_id}/events and /v1/runs/{run_id}/stop. Compatible agent integrations depend on these capabilities. Discovery alone cannot grant access to chat threads.

Review the exact destination, prompt and time limit, then choose **Approve & send**. Only this prompt is dispatched. A draft never grants approval. The worker runs independently while you converse. **Verify** reconciles the original request and reconnects its event stream. **Stop** requests a cooperative stop. Confirm the final receipt before assuming work stopped. A completed receipt means the worker reported completion. Verify the actual result separately. Record a review note with **Mark verified** or **Needs follow-up**. The review becomes a private decision. Use the session ID to check original evidence if delivery is uncertain. Avoid sending a replacement prompt until resolved.

#### Check a project agent before sending work

Open an active project on the host computer. In **Agent work**, select the time-limited agent if the project has more than one destination. Choose **Check agent**. Atlas checks that the configured profile supports session receipts, time limits, project restrictions and stop requests. It verifies the exact session and project folder together. Only the two authenticated local reads run. Checking sends no prompt and creates no job or approval.

- **Matched** is a point-in-time result. It cannot guarantee that a worker is idle, has budget or will complete the task. If the agent allows fewer minutes than your draft, you can choose its limit. Check again to refresh. Atlas always repeats the checks on approval.
- **Unverified** includes the reason when available. Check the original session, exact project folder and private setup on the host. A general chat gateway cannot substitute for a project-bound agent. Existing Codex and ChatGPT chats have separate controls.
- For live calls, enable context sharing and **Let live voice check project agents** in **Voice & privacy** before starting the call. Ask “Can the agent for Studio take work?” using one exact project name. The model receives a short status, timestamp and applicable time limit. The check omits keys, ports, profile IDs, session IDs, folders and provider messages. Normal live call charges still apply. A paired browser needs both model and work permissions.

Use `node tests/assistant-agent-check.test.mjs` and `node quality/assistant-agent-check.cjs` with a built test checkout. These use disposable workspaces and a local test endpoint.

### Follow agent work across calls

You can save a note or decision while a browser chat or agent reports progress. Atlas checks that the project and any referenced visual still exist. If another edit, a change to permissions or a restart intervenes, refresh and check the conversation before saving again. A progress update never approves work, sends another prompt or starts a model request.

Open **Agent work** in the assistant. The summary counts open work, paused drafts and outstanding follow-ups. Type “What are my agents working on?”, “What’s still running across all projects?” or “Show the latest agent result for Studio”. The local shortcuts open saved receipts in this workspace. They never resend work. A result includes the worker’s reported outcome, which can be a failure or cancellation. A missing receipt cannot establish that the agent is idle.

1. For a new goal, prepare the first instruction and choose the exact destination. **Pause draft** and **Resume draft** work before approval, including after a restart. Resuming puts the instruction back in review. You can also discard it.
2. Check the message, destination and time limit, then approve that checkpoint. The message goes to the existing session unchanged. A time-limited Runs adapter must enforce the deadline for each checkpoint. Chat destinations have their own limits. A checkpoint is a Dashboard record and does not invoke a provider’s native goal command.
3. Keep talking during the run. With shared context, ask Atlas to check agent work, what needs approval or how the latest checkpoint ended. Source permissions still apply. The optional **Let live voice read agent result excerpts and tool names** setting adds up to 800 characters and three recorded tool events per returned job on request. The status tool returns up to four jobs per page. It omits original prompts, review notes, raw tool arguments and internal session IDs. Decisions saved in the journal follow the separate general context and history settings.
4. A worker can ask for separate permission in its own session. Check the original session for the request and its details. Atlas verifies the waiting state against the receipt and stays connected through a Dashboard restart. A tool event after you decide triggers a status check. Atlas cannot grant that permission. For a running agent, **Stop** requests cancellation. Only a final receipt confirms the outcome. A stop that races completion can return the finished result. For active browser or desktop chats, check the original chat before intervening. There is no general way to pause a running external job. A Dashboard restart can reconnect the original agent stream or look up a final receipt after the deadline. It does not repeat the original submission.
5. Check the original result. **Mark verified** requires an agent-reported completion and an owner review. **Needs follow-up** is also available on failed and cancelled jobs. Enter a review note and select **Draft next checkpoint**, or explicitly ask during a shared call to draft the next instruction for that follow-up. If the voice tool needs a reference it can check work status again in the current call.
6. Review the earlier checkpoints alongside the exact new instruction. No prior text is automatically appended. Only one subsequent checkpoint can remain attached to that review. The original project and destination must still match. If a browser or desktop conversation moved to a newer turn, check the newer material and prepare a fresh instruction there instead. Every submission needs its own approval. A follow-up cannot authorize additional work by itself.

**Test locally** with `node tests/assistant-checkpoints.test.mjs` and `node quality/assistant-checkpoints.cjs` after building with the test dependencies. The browser test uses a loopback test agent, synthetic speech events and a disposable workspace. It checks pause, restart, exact submission, reconnect, follow-up, cancellation and three linked checkpoints. It verifies the requested two-hour deadline in the submission. It does not wait two hours or rely on a real model or microphone.

### Assistant checks

For an optional local call across two fictional projects, run `node quality/assistant-project-call.cjs` from the built Linux source folder with Chromium and the browser test dependencies installed. Set `ATLAS_QA_BROWSER=webkit` to test a WebKit client with the Chromium peer. The test requires local browser media transport. It creates its own temporary desktop index and uses generated silence and a simulated provider. It checks project switching, a second update in the same project, the original source links, a retained roadmap and closure of exactly one call. It does not use a physical microphone or test a paid account.

Run `node tests/assistant-focus.test.mjs` to check project proposals, owner review, stale receipts and paused checks. After building, `node quality/assistant-focus.cjs` exercises simulated speech, review, native priority changes, pause, resume, restart and four viewport sizes.

Run `node tests/assistant-connection.test.mjs` to check call recovery limits, stale replies and interruption handling. After building, `node quality/assistant-connection.cjs` exercises the browser controls and an interrupted call with a temporary workspace, simulated media and a local provider fixture.

Run `node tests/assistant-archive.test.mjs` to check original call pages, privacy, conflict rejection and restart. After building, `node quality/assistant-archive.cjs` exercises the multi-file preview, saved call and simulated voice continuation with a disposable workspace.

Run `node tests/assistant-progress.test.mjs` to check tracker evidence, chart history, sharing and project isolation. After a build, `node quality/assistant-progress.cjs` tests simulated live requests, driving, zoom, comparison, restart, keyboard access and local text requests at four screen sizes.

Run `node tests/assistant-references.test.mjs` to check reference import, project and device boundaries, verified local tracking, privacy and removal. After building, `node quality/assistant-references.cjs` tests the review screen, restart and tracking with a synthetic catalogue.

Run `node tests/assistant-catch-up.test.mjs` to check dated evidence, consent, missing sources and read revocation. After building, `node quality/assistant-catch-up.cjs` uses a temporary tracker, synthetic linked desktop source, simulated voice and a restart to verify the hands-free and on-screen paths.

Run `node tests/assistant-continuity.test.mjs` to check call history isolation, selection, deletion, hangup and replay handling. After building, `node quality/assistant-continuity.cjs` exercises the browser through a simulated call interruption, restart, one-time continuation, delayed transcript acknowledgement and reopening a drawing.

Run `node tests/assistant-followups.test.mjs` for approval, device permissions, recovery and duplicate checks. Run `node quality/assistant-followups.cjs` after building for a synthetic call, real disposable Dashboard restart, task creation and direct link. No provider or microphone is used.

Build the Dashboard, run `node tests/assistant.test.mjs`, `node tests/assistant-codex.test.mjs` and `node tests/assistant-delivery.test.mjs`, then use `node quality/run.cjs assistant assistant-codex assistant-live` with the project browser test dependencies installed. The first browser test uses a real disposable Dashboard and generated sample pictures. The second uses a temporary Codex database and saved replies. The last simulates the provider, worker and browser media devices. None requires a microphone, an API key or a real worker.

On Linux, `node tests/assistant-devices.test.mjs` covers the private device registry and permissions. `node quality/run.cjs assistant-devices` exercises two browser profiles, the real local socket, cross-screen continuity and revocation. The HTTPS proxy, owner header, provider and media devices are simulated.

On a supported Linux desktop, `node quality/assistant-desktop-queue.cjs` tests approval, real queue acknowledgement, a Dashboard server restart, mobile layout and exact removal. It creates its own disposable profile, synthetic history and test project. It excludes the desktop display, provider credentials and sockets from the queue helper. This opt-in test never opens a personal chat or executes a model. Live audio, desktop wake and a real agent response need separate acceptance.

Run `node tests/assistant-transfer.test.mjs` to check project imports and privacy. After building, `node quality/assistant-transfer.cjs` checks the local backup helper and the review flow across four viewport sizes using fictional projects. Use `node quality/assistant-notebook.cjs` for two-way decision copying and stale reviews.
