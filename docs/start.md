# Welcome to Atlas

Choose **Plan my first day** for the quickest local start. Enter a task, optionally give it a project and minutes, then select **Save plan**. My Day, Calendar and Projects share the same records. Check a task off directly on Home to update progress. **More options** opens the full planner with dates, import and time blocks. To pause before saving, choose **Maybe later → Save draft on this device** and resume in **Settings → Resume setup**. A draft stays on this device until applied or removed. It does not create tasks.

For a guided start, give your workspace a name and choose **Guide me through setup** for a personalized Home. You can finish without any online account. **Choose a layout** opens the preset gallery. Choose **Skip setup** to start with a small local dashboard. Within the guide, **Skip** clears only the current step. **Exit setup** leaves the guide and clears its draft. **Finish later** keeps your place on this device. For a second workspace or a fresh start, use **Settings → Workspace**. Switching workspaces keeps your existing one.

Moving from another computer? Choose **Restore backup** on the first screen of the local app. You can also [import an encrypted backup](recovery.md) in Settings and keep both workspaces.

## Build a useful Home in a few steps

1. Choose what you want to do, your screen and how to track your work. **By hand** skips connecting tools. You can skip any question.
2. Select tools you actually use. **Find local tools** checks for standard folders on the Atlas host when available. Choose a tool to review access and run a first check. A successful connection takes effect immediately and stays connected if you leave setup. Linking accounts is optional.
3. Choose **Add a project and tasks**. Try one project and two next steps. Enter adds another row. Plan one task for today and add a due date only if it has a deadline. To use an existing project leave the name blank and choose **Assign to** during review. A project saved with an earlier version may need to be opened and saved once before it can be selected.
4. Choose **Review records**. Uncheck anything you don't want. Keep the current layout, add selected widgets or use the suggested layout. Open **Live preview** to compare **Your data** (including draft records) with **Sample data** in the same layout. Examples disappear when you close the preview. Applying the layout saves only the changes you selected in review. The review names the affected layout.
5. Apply the changes and open Home. Check off the task in **My Day**. Project progress and any linked task goal update with it. **Undo layout** restores the previous arrangement. To undo the records, review the automatic recovery point in **Settings → Backup and recovery**.

Already have a task list? Select your task tool during setup and choose **From tools** at review. Check the tasks to include in My Day. Each becomes a local copy linked to your selected project. Switching back to **By hand** leaves these picks out. Review any changed tasks again after resuming. Connecting a source and copying a task are separate choices.

Only you can select connected tasks inside Atlas. The assistant prompt and its JSON do not carry these choices. Explicitly saving a draft stores the selected task titles, project labels and source references unencrypted in this browser. You can discard a draft in setup or clear it in Settings.

Already working on code? Under **Add a project and tasks** or **Edit records**, choose **Link a repository or folder**. Select a connected repository, enter a GitHub, GitLab or Bitbucket Cloud URL, or choose **Local directory**. Give the project a short name and select **Use in draft**. Atlas uses the repository name or a folder fingerprint and its label. A raw folder path stays out of the draft, assistant text and workspace. No reader is enabled by this step.

Check the link beside the project at review. Unchecking the project excludes its link. Saving a draft explicitly includes that link on this device. Changing the assistant reply resets the link for another review. Only you can select the link inside Atlas. After setup, add more repositories, review shared links, or enable folder matching for selected tools under [Project connections](tracking.md#link-work-to-the-right-project).

The sliders beside a task let you add a planned date, deadline, estimate in minutes and subtasks, one per line. **Today** rolls forward if you finish setup another day. A specific date stays fixed. Estimates do not block your calendar. Use **Plan my day** to find open time after setup. Subtasks start unchecked and stay attached to their task. On the review screen expand the subtask count to inspect them, or choose **Edit records** to change them.

Choose **Track AI usage** to record a **Manual allowance** or **Log usage** during review. You can do both without connecting a provider. Saving either form adds the reading to AI Usage immediately, even if you leave setup. A current allowance or recent token counts can then appear in your suggested Home. If you skip the first question, choose **A mix** or **From my tools** to see available connections.

Use **Finish later** and return through **Settings → Workspace → Resume setup**. Atlas remembers multiple-choice answers on this device. The device selection for a wearable and pasted assistant text are excluded. To retain selected draft records choose **Save draft and close**. This optional copy includes their titles and is unencrypted in this browser. You can remove these, setup choices, deferred tools and layout undo separately under **Settings → Storage → Data on this device**.

## Set up Atlas with AI

Choose **Set up Atlas with AI** on first launch, or **Configure with AI** in Settings or Integrations. Choose your assistant. Read or copy the setup prompt, paste it into a trusted assistant, answer its questions and paste the JSON reply back into Atlas. **Open JSON** also accepts a UTF-8 plan file up to 24 KB. A valid plan identifies version 1 and at least one aim. In a task, use `today` for the day you apply it or `planned` for a fixed date. The optional `due` date is independent. `minutes` accepts a whole number from 1 to 10080. `checklist` accepts up to 64 different short titles. The assistant can suggest a layout or tools and propose a new project with up to 25 tasks, a routine, a goal and a paused automation tracker.

The prompt can include the setup preferences you chose. It does not contain your workspace records or account credentials. Avoid putting private details in your chat. A proposal cannot select existing projects, authorize integrations, run jobs or install software. Pick a saved project privately during review. Check titles, links, dates and widget choices before applying.

Choose **Review tools** to jump to **Connections**. If an assistant combined **By hand** with tool suggestions, Atlas leaves them out unless you choose **Include tools**. Choose **Add a tool** to include one the assistant missed, even if it is already connected. For a wearable, ask for the personal aim and choose **Set up a wearable** under **Include tools**. Choose your tracker privately in Atlas. A selection helps Atlas suggest widgets. It never authorizes a connection. Widgets may combine data from all enabled sources. Connecting a service or logging a reading takes effect immediately and independently of applying the layout. Removing a tool from this plan leaves existing connections alone.

Check **Layout change** and **Live preview** on the device where you plan to use Atlas. A requested widget may need a selected tool with current data, a local entry or a separate permission. Expand **Why some widgets were left out** for instructions. If none are available Atlas suggests other widgets. Saved designs in Widget Library stay under your control. An AI budget only shows matching monthly costs. Log a charge in AI Usage or set your own target there. A session, an account allowance and a bill are different records.

Opening an invalid plan file leaves your previous reply and selections intact. If a save loses its connection, retry the same plan from the open review. If you need to close Atlas, use **Save draft and close** and resume on this device. If another window already applied the draft, check your existing records before starting a new plan.

### Optional MCP setup

The copy-and-paste path works on its own. For a compatible local client expand **Use a local MCP client instead**. Download the helper, keep the filename and enter its folder on the computer running the assistant. Copy the configuration into your private client settings. Merge it with existing entries. Node.js 22.16 or later must be available as `node`.

- [Codex](https://developers.openai.com/codex/mcp/) uses a TOML server section.
- [Claude Code](https://code.claude.com/docs/en/mcp) uses JSON. Use private settings for local paths.
- [Hermes](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp) uses YAML in the active profile.
- [OpenClaw](https://docs.openclaw.ai/cli/mcp/registry) uses the MCP server registry. Your host and agent policies control tool availability.

Ask the client to call `atlas_setup_guide` and check its plan with `atlas_validate_setup`. Paste the validated JSON in Atlas for review. The helper uses standard input and output and opens no network port. Its **--setup** mode has no access to the workspace. Remove the entry and restart the client when you're done. [Project snapshots](agent-feeds.md) use separate explicit permissions.

## Plan your first day

Have a list already? Choose **Paste a list** or paste several lines into an empty task in **Plan your first day**. Pick the tasks you want, choose whether to plan them for today and review the draft. The review skips completed checkboxes and repeated titles. No pasted text is saved until you apply the plan or explicitly save the draft.

1. Choose **Plan my day** (the sunrise on smaller screens) on Home. Use **Maybe later** to skip it. Choose **From tools** to connect a list and pick open work without leaving your plan. **Import tasks** adds a CSV or Atlas JSON file directly to Tasks. You can then choose which items to schedule.
2. Start a project, choose an existing one or select **No project**. Give a new project an optional target. Add up to 12 tasks at once. Press Enter to add another row. Switch **Today** to **Later** to keep a task open without scheduling it. Use the calendar icon to add a separate due date.
3. Choose **Save plan**. Under **To-dos → My Day** check a task to finish it immediately. New projects track the share of tasks completed until you add milestones or change the progress method. If your layout hides To-dos, the planner offers the checklist directly.
4. Save a decision in **Notes**. Start a timer in **Time** or enter time manually. Open the project again to review the connected records.
5. For a repeated action, create a **Routine**. For a measurable result, create a **Goal**. Open **Insights** for your briefing and daily or weekly review.

Open **Plan my day** again to bring existing tasks into today. This moves their planned dates and keeps their projects and deadlines. **My Day** on Home and in Tasks includes unfinished work planned or due today. **Due today** on Home shows just deadlines. Due dates appear on Calendar. Select a task title on Home to change either date. To make **My Day** the starting view, choose it in the To-dos widget settings.

Open the waveform in the header to ask **What’s next?**. The [Atlas assistant](agent-feeds.md#atlas-assistant) can show the project roadmap and save a private decision. Choose **Update tracker & tasks** to save an update in the tracker. See [Projects, tasks and usage](tracking.md) for how the Dashboard measures progress.

### Today’s Top 3

Choose the star in **Home → To-dos**, **Plan my day → Top 3** or **Tasks → My Day → Top 3**. Pick up to three saved My Day tasks, adjust their order and choose **Save priorities**. The first three slots are optional. **Clear picks** takes effect when you save.

Your choices appear first in Home’s Open and My Day lists and in the default My Day order in Tasks. Filters still apply. The stopwatch beside a pick opens with the task and project selected. If another timer is running or paused, Atlas shows it first. You can finish it or close the window and leave it alone.

The order belongs to the workspace for the selected local day. Completing a task or removing it from My Day frees its slot. A new day starts with no picks. Task priorities, deadlines and connected accounts stay unchanged.

### Review today

Open **Home → Plan my day → Review today** or **Tasks → My Day → Review today**. Expand completed tasks and routines to see what you finished, skipped or left open. Tomorrow’s agenda follows your Calendar filters. A warning means some events may be missing.

**Planned vs tracked** compares saved estimates with today’s logged time on the same tasks. Expand it for the breakdown. Amber shows time over estimate. Open tasks show how much of the estimate is left. Completed tasks show how far under or over they finished based on today’s entries. A missing log never counts as time saved.

**Original plan** keeps the first set of open tasks and estimates you confirm with **Save plan** or a scheduled plan for today or tomorrow. If your day is already filled in, choose **Save plan** to confirm it as it stands. Carrying tasks forward alone leaves tomorrow open for planning. Subsequent saves keep the original estimates.

In **Review today**, switch between **Original plan** and **Current plan**. The first uses the saved list even if a task moves. The second uses tasks due, scheduled or planned for today, including today’s completions. **Since the first plan** compares the current list with the saved one and shows additions, postponements, removals and changed estimates. Both views use today’s linked time. Without a saved plan, you get the current comparison only.

Atlas keeps up to 31 recent days plus tomorrow locally, trimming older comparisons when a new day is saved. The saved plan uses task IDs, estimates and existing future reservations. Titles come from current tasks, so deleted tasks appear as “Removed task”. Atlas lists tasks without estimates, tasks outside My Day and time without a linked task separately. To include a project-only entry in a task comparison, link it to the task on the Time page.

**Tracked time** uses the same saved entries and time zone as the Time page. Expand a project to see its tasks and activities. **Unassigned** includes entries without a project or a current task link. The bar shows each share of the total, including completed focus sessions. Running timers and AI usage are excluded.

Open **Unassigned**, check one or more entries and choose **Assign**. Select a project, a task, or both, then confirm the time. A task supplies its project automatically. A task without a project appears under **Task only**. Atlas updates local time records only. No task or external service is changed.

You can assign up to 500 entries at once. The graph counts only today’s share. If an entry spans midnight, the confirmation shows the full amount across days because the whole entry moves. Choose **Undo** in the review before the next planner change or closing the review. For later corrections, edit individual entries on the Time page.

Choose **Log time** to add missing work without leaving the review. Link it to a task under **Link to work** if you like. A start time lets Atlas count overlapping intervals once and split sessions at midnight. Without a start time, the whole duration counts on the chosen date. Time saves separately from tomorrow’s plan.

Select the unfinished tasks you want on tomorrow’s plan, then choose **Carry forward**. Nothing moves automatically. A task with a future plan or time block keeps its place. Tasks due or scheduled today can still appear in My Day after you carry them forward because deadlines and time blocks stay fixed. Only local task records change, including local copies of linked tasks. The review uses saved work, so save any new tasks in the planner first.

### Weekly review

For a single project, open **Projects → select a project → [Weekly review](tracking.md#review-a-projects-week)**. You can inspect overruns, log time and request an AI report directly from the review.

Open **Insights → Weekly review** for the seven complete days ending on the selected Insights date. Move between weeks with the arrows. Expand **How the week adds up** for a breakdown of all logged time. Select any day to see where the hours went. Planned hours add up the original daily estimates. Logged hours include all credited time, even on days with no saved plan.

**Outside the plan** includes time linked to identifiable tasks outside that day’s saved list. Unlinked time, planned work without estimates and days with no plan stay separate. **Average estimate error** is the average absolute difference between each daily estimate and its logged time. It includes unfinished work and skips estimates with no logged time. A task planned twice counts separately on each day.

Select **Outside the plan** to inspect the week or use the same link beside a day’s totals. Select a day, then choose **Tasks** or **Projects** and select a row to filter the time entries. Choose **Full week** to reset the filters. An entry opens in a new tab in **Time**, where you can review the original duration, overlap deductions and credits by date. The weekly view counts only the portion credited to each eligible day. Project filters use the project recorded on each time entry, even if a task has since moved.

**Project estimates** groups estimated tasks by their current project, ordered by largest overrun. It compares all their saved estimates against time linked to those same tasks on the same days. A shortfall can mean missing logs or unfinished work. Historical time entries keep their original project on the Time page.

For progress calculations and imports, see [Projects, tasks and usage](tracking.md).

## Choose a theme

Go to **Settings → Display → Theme on this device**. Aurora is the default. It combines borderless cards and subtle buttons with Inter for reading and Rajdhani for compact labels and gauges. Ion keeps its thin outlines and Rajdhani typography. Atlas applies your choice immediately and remembers it for this workspace in the current browser profile. Other tabs in that profile follow along. Choose separately on your phone, TV or another computer. Switching themes keeps your Home layout and records in place.

### Create a personal theme

Use the palette button in the header or **Settings → Display → Appearance editor**. The preview uses a read-only snapshot of the current page. Open it from Home to see your widgets or from another tab to see that page. It does not open another account session.

1. Choose Aurora, Ion or a saved design as your starting theme. Pick an accent, background and backdrop. The color picker accepts custom colors. Atlas lightens very dark accents and darkens bright backgrounds for readability.
2. Choose a typeface and heading style, then adjust text scale, spacing, widget surfaces, corners and borders. Your individual widget overrides still take priority.
3. **Compare** switches between your draft and the current theme. Expand the preview for a closer look. Use the arrows to undo or redo edits. Reset restores the base design. Switching the starting theme replaces the draft.
4. Name your design and choose **Save theme**. The theme applies across the workspace on this device. **Update theme** replaces an existing design. Changing the name saves a separate copy. Cancel discards unsaved edits.

Keep up to 24 themes in each workspace and browser profile. Switch in **Settings → Display**. To delete a design, choose it in the editor and confirm removal with the trash button. Removing the active theme returns to its built-in base. Encrypted backups that include device preferences include your themes.


## Set up a second screen

Open **Customize Home** to edit a smaller view of your actual layout. Each change saves when you release the handle. Use **Undo** or **Redo** before closing. Choose **Edit on Home** for a full-size draft with **Save** and **Cancel**. The Digital Twin rests while the editor is open.

- **Move.** Drag a card by its top grip. The highlighted edge, position label and small diagram show where it will go. Hold near the top or bottom to scroll. Press **Escape** to abandon a drag.
- **Resize.** Select a widget. Pull the side handle to change shared width, the bottom handle to adjust height or the lower corner to change both. The next card gives up space until it reaches its minimum. Progress rings in a row share a height. Stacked columns have a height handle only.
- **Align.** A guide and check mark appear when edges line up or adjacent widgets split the space evenly. Hold **Alt** to bypass snapping.
- **Keyboard.** Focus a widget and use **↑ ↓** to reorder or **← →** to change columns. Hold **Shift** to resize in 16-pixel steps, or **Alt + Shift** for one pixel. Right widens, left narrows, up shortens and down lengthens. The toolbar also offers movement, column and size controls. **Reset custom sizes** keeps your card order.

Open **Widget library** in either editor. Browse by category or filter to **Available** and **On Home**. The illustrations show widget layouts without fetching account data. Search by name, service or activity. Use Ctrl+K or ⌘K to select the search field, then Enter to inspect the first match. Escape returns to the results or clears the query.

Choose **+** to add a widget at its previous or default position. For a precise spot, open the preview, choose a column and position, then **Add to Home**. The arrow on an existing widget selects it in the editor. **Undo** reverses an addition in one step.

Select a widget and open **Settings** in either editor. The preview shows the selected card with its current data and draft settings. Use **Compare** to switch between the original and the draft. The preview is read-only and scales to fit. Choose **Defaults** to reset just this widget, or **Cancel** to discard changes. **Apply** makes one undoable edit. In Edit on Home, choose **Save** to commit the layout.

### Reuse a widget style

In **Widget settings**, open **Presets** to preview a look. Choose **Theme** to reset just the appearance. To keep your own look, give it a name and choose **Save preset**. You can save up to 32 presets per workspace in this browser. Saving or removing a preset is independent of applying changes to Home.

- **Copy** remembers the displayed accent, background, spacing, corners and heading within the current tab and workspace. You can cancel, open another widget and choose **Paste** to preview the style. Atlas leaves your system clipboard alone.
- **Apply to…** opens the widget list. Tick individual widgets or choose **All on Home** for the visible widgets in the active layout. Search filters the list without losing your selection. Use the eye button for a preview and **Compare** to check the original.
- **Apply** updates the selection in one undoable step. In **Edit on Home**, choose **Save** to keep it. Any content edits you explicitly made on the source apply there alone. The other widgets keep their settings, sizes, sources and positions.

Styles applied to widgets follow layout sync. Named presets stay in the local browser. Hidden widgets, other display layouts and saved templates stay unchanged.


Each card can have its own accent, background, spacing, corners and heading style. Content options depend on the widget. Open the Digital Twin’s own gear to choose health readings. Home sync stores display choices with the layout, while files exported for sharing omit these choices.

Use **Layouts & templates** to save an arrangement or configure screen layouts. A layout export contains positions, visibility and sizes only. A [custom widget](widgets.md) can draw from your own records.

Try **Settings → Display mode** and select just the widgets you want others to see. Review those widgets first. They still show their actual contents. Enter display mode on Home with **Shift+D** and leave with **Escape**. For privacy, use **Shift+P** to cover the workspace. The cover protects against a glance. Anyone with access to the device can reveal it.

Enable **Open Atlas with the privacy cover on** to open Atlas with the screen covered. The app still needs to read the workspace header. It waits until you reveal the workspace to open Home and read its records. Covering an open tab keeps your drafts and pauses its periodic refreshes. An already started request or pending save can finish. Other tabs and services are independent. Timers keep elapsed time and catch up when you reveal Atlas.

For a second screen left on all day, start with **Automatic**. In Aurora, the Digital Twin rests after one minute without input. Move the pointer, scroll, tap or press a key to resume. Data and reminders stay active. For continuous motion, clear **Rest the Digital Twin** in **Settings → Resources**. A manual pause always takes priority. Try **Balanced** for a still figure with animated surroundings, **Low resource** for less frequent polling and a static dashboard or **Motion disabled** to keep your usual refresh policy. System reduced motion and your manual pause are respected.

## Move around quickly

- **Ctrl+K** opens search and quick actions. Use the magnifying glass on touch screens. Type part of a note, a deadline or a project milestone. Narrow results with **All** → **Tasks**, **Projects** or another category. Arrow keys move between results and **Enter** opens one. Search terms stay in memory while search is open.
- Choose **Actions** or type **>**. Try **>plan** to plan the day or **>task Check the release notes** to start a task with a title. Use **>note** the same way. Review and save the draft when you’re ready. **Shift+T** and **Shift+N** open blank drafts when the dashboard has focus.
- **F1** opens this guide while the dashboard is active. You can also use **Settings → About Atlas**. The guide is included in this build. External links require a connection.
- **Ctrl+,** on the desktop app opens its menu. Zoom and full screen are available there.
- **Settings → Navigation** controls the sidebar, page order within each section, initial page and keyboard shortcuts. On a phone, use the menu button at the top.

## Keep one workday across devices

Atlas starts with the device time zone. Under **Settings → Display → Workday time zone**, you can choose a city or UTC and an optional numeric style for short date labels. Choose **Apply and reload**. This preference belongs to this workspace on this device. Set the same zone on your other devices for a consistent workday. Reload other open tabs once you have saved any edits.

Tasks, routines and native events use calendar dates and clock times. A 9 AM native appointment remains at 9 AM. Imported timed calendar events represent instants, so a change of zone can move them across midnight. All-day events retain their dates. The clock setting also changes daily grouping for usage, completion history, work time and reminders. It leaves source-supplied daily health readings on their original dates.

For manual usage and job records Atlas rejects times missing from the clock when it moves forward. New records in a repeated hour use the first occurrence. Editing another field preserves the original instant. Imported task due times become local calendar values when read. If you connect Todoist, use the same zone as the host for matching times on copied tasks.

## Add one source at a time

Start with [Integrations](integrations.md). Connect a source and check its last refresh. Open **Tasks → Connected** to review work before making local copies. Calendar subscriptions and connected calendars are read-only. You can also enter your own events.

Choose [quota](quota.md) to track an allowance, [usage](api-usage.md) to explore recorded activity and [agent feeds](agent-feeds.md) to review agent proposals. You can log usage, jobs and project progress by hand. For health data, start with the [Digital Twin guide](wearables.md). The isolated preview keeps private accounts and host readers disabled.

## Recovery and privacy

Workspaces separate records on one installation. Switching changes the active workspace for all tabs. A workspace and its privacy cover do not provide separate user accounts. Protect the computer and the profile. Read [Backups and recovery](recovery.md) before upgrading, moving to another computer or clearing device storage.

If an external service is offline, continue with local records. If the Atlas server itself is unavailable, keep the page open and reconnect before retrying an edit. Check the saved record after a timeout. Unsaved drafts in a tab are not a backup.
