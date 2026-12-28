# Optional AI quota tracking

The **AI quota** widget displays reported usage windows, reset times and a local history chart. Pick **Overview** on a new workspace or add **AI quota** through **Customize Home → Widget library**. Use the widget settings to choose **Remaining** or **Used**.

## Your first reading

In **Guide me through setup**, select **Track AI usage**, choose **From my tools** or **A mix**, then select **Codex** or **Claude Code**. Pick either or both options for each tool.

- **Token usage → Connect** reads local session counters. If the store is empty, check the selected location or wait for a session to record usage. Use **Check again** after a new record appears. Atlas keeps an empty reader on your setup list if you choose to remember it.
- **Subscription quota → Quota setup** shows how to enable your reader. Select **Check limits** for your tool. The setup card shows the reported windows when you return. Opening setup and previewing Home do not start a quota check.
- **By hand** skips connections. Select **Manual allowance** or **Log usage** at review. These records are saved immediately, even if you leave setup.

For a new suggested layout, Atlas starts with the first selected tool with an active quota reading, or an active manual allowance. A provider you already picked on this device keeps priority. Use the widget’s provider menu to switch. Private previews support manual tracking only for these local readers.

## Desktop app

Open **AI quota setup** in the setup guide or Integrations. Choose your tool and select **Connect**. You can also use **Atlas Dashboard** in the title bar or press **Ctrl+,** from any page. Confirm the request in the desktop dialog. Both paths keep your open page and unsaved edits. You can disconnect from either place.

Connecting enables the reader for this installation. Use **Check limits** in setup or open the quota widget for the latest reading. Disconnecting stops new reads and hides earlier measurements. Reconnecting starts a separate chart. The prior measurements remain on the device until cleared or aged out of active history.

- **Connect Codex** in setup checks up to 64 PATH entries and common install locations on this computer. Atlas checks file metadata without running candidates. Review the full path and any symlink target in the desktop dialog. Use **Next installation** to review another match (up to four). Cancel and use **Choose file manually** for other locations. The title bar menu also opens the file picker directly. Choose your trusted, signed-in Codex CLI executable, named `codex` on Linux or `codex.exe` on Windows. The desktop app runs that executable to check limits. Windows shell wrappers such as `.cmd` are unsupported.
- **Connect Claude Code** enables reading the local snapshot. Configure the [Claude Code status line](#claude-code) first. This optional helper requires Node.js on PATH. With a standard desktop installation the helper lives at `/opt/atlas-dashboard/resources/app/claude-statusline.mjs` on Linux, or `%LOCALAPPDATA%\Programs\Atlas Dashboard\app\resources\app\claude-statusline.mjs` on Windows. Use the actual absolute path for your shell in the status line command, quoted for spaces. For example, on Linux use `node "/opt/atlas-dashboard/resources/app/claude-statusline.mjs"`. On Windows use the path as seen by your Claude Code shell. Keep existing status line configuration backed up.
- Use **Disconnect** in the same menu to stop Atlas checking a provider. Remove the helper separately if you configured it. Clear history in the widget to remove prior readings.

## Linux browser launcher

| Start Atlas with | What happens |
| --- | --- |
| `./atlas` | Both sources stay off. |
| `./atlas --claude` | Read the local Claude Code snapshot after the setup below. |
| `./atlas --codex` | Request limits through your signed-in Codex CLI. |
| `./atlas --claude --codex` | Switch providers from the widget header. |

Stop any running Atlas terminal with **Ctrl+C** before changing flags. You can combine these options with `--no-open`.

## Claude Code

Atlas uses the [Claude Code status line](https://code.claude.com/docs/en/statusline) on the same user account. Claude Code reports subscription limits after the first API response of an eligible session. Either the five-hour or seven-day window may be absent. Context-window fullness and gateway spending limits are different measurements and are ignored here.

1. In **AI quota setup**, select **Claude Code → Prepare status line**. This optional local check reads the default user settings file only when requested. Atlas returns its own helper command and the type of setup needed. It never saves or displays the contents of your existing settings. Private previews cannot run the check.
2. Back up your [Claude Code user settings](https://code.claude.com/docs/en/settings). Use **Copy configuration** to create a new file or merge the suggested property into an existing object as shown. Atlas never edits the file. On desktop, make sure your Claude shell can run Node.js. The Linux browser launcher uses its own Node executable. You can also generate the JSON with `./atlas --claude-setup`.
3. If you already have a status line, keep it. For a script you maintain, the **Silent helper** snippet expects the original JSON in a variable named `rawJson`. Choose the shell used by your script. Do not read standard input twice. If you use a custom config directory, a project override or another tool’s status line, check that configuration manually. Atlas cannot tell which settings Claude ultimately applies.
4. Save the settings and restart Claude Code. Choose **Connect Claude Code** on desktop or restart the browser launcher with `./atlas --claude`. Open **Prepare status line** again if needed, then select **Watch for a new reading**. Atlas checks its local snapshot every five seconds for up to two minutes while the dialog is visible. A new, valid report after preparation verifies the reading. Earlier reports may still show under **Last reading**. You can stop at any time or check once with **Check Claude Code limits**. An eligible Claude Code response must supply limits. Atlas sends no prompt.
5. The selected, visible quota widget checks the snapshot every 30 seconds with normal refresh settings. **Refresh** rereads the file. To undo setup, disconnect the reader and restore your original settings or script.

The status line receives session metadata on standard input. The helper keeps only a timestamp, window lengths, percentages and reset times in `~/.atlas-local/claude-quota.json`. It stores no raw payload, credentials, paths or prompts. Atlas labels older readings and drops expired windows. If the widget is waiting, confirm the helper path, check your account supports usage windows and wait for the next eligible Claude Code response.

**Optional context reading.** Append ` --context` to the helper command inside your Claude Code settings, then restart Claude Code. When the [status line](https://code.claude.com/docs/en/statusline) supplies both a context size and a used percentage, the helper writes those two numbers and a timestamp to `~/.atlas-local/claude-context.json`. **AI Usage** shows the last reporting session with its timestamp. This snapshot is shared by workspaces on the device. It contains no session identifier, prompts, token text or transcript. Remove the flag to stop collection and delete the optional file to clear the last reading. The context reading is independent of account quota, token consumption and charges.

**Already using a custom status line?** Keep the existing command. In a Bash status-line script that already has the JSON in a variable named `input`, add this before printing your usual output. Replace the example path with the actual helper path. Use the Node executable from the generated snippet if Node is missing from your shell path.

```bash
printf '%s' "$input" | node '/absolute/path/to/claude-statusline.mjs' --quiet || true
```

**Disconnect or upgrade.** Starting without `--claude` turns off Atlas reads. To stop the helper from writing, restore your previous status line or remove the helper entry and restart Claude Code. Then you can delete the snapshot. If you move Atlas or unpack a new version, regenerate the snippet to update the path.

## Codex

Install the [Codex CLI](https://developers.openai.com/codex/cli/) and sign in with a ChatGPT account that reports usage limits. Choose **Connect Codex** on desktop or start the browser launcher with `./atlas --codex`. The [Codex app server](https://developers.openai.com/codex/app-server/) handles the `account/rateLimits/read` request with its own session. The CLI contacts its provider. Atlas starts no coding turn and reads no chat logs.

By default, Atlas checks every five minutes while the widget is visible and Codex is selected. **Refresh** checks sooner. Requests within 30 seconds can reuse a reading. If usage is unavailable, check your sign-in, connection and CLI version. Atlas reads only the Codex bucket. If the CLI reports conflicting windows of identical duration, the reader declines the report.

## Verify or recover a reading

In **Integrations**, choose **AI quota setup** or open **Codex quota** or **Claude Code quota** on a saved session card. Opening this panel does not start a provider request. Choose **Check limits** for your tool to request a reading. The last known value may be older than ten minutes. Check the timestamp before relying on it.

- If Atlas cannot find Codex, install the CLI or choose its absolute path manually. If it moved, disconnect and reconnect. If Codex cannot be reached, check the CLI version, network and sign-in on the computer running Atlas. Run [`codex login status`](https://developers.openai.com/codex/cli/reference/) for the selected installation and `codex login` if signed out. The CLI account can differ from a desktop session account. Wait 30 seconds before retrying. A response without a supported active limit can indicate an ineligible account or an expired window.
- For Claude Code, **Waiting for a new window** can mean no file yet or an expired window. Check that the helper runs for the same user. If the snapshot is unreadable, confirm its permissions and system clock. On Linux, only the file owner should have access. Preserve any custom status line.
- You can enter a manual allowance in the panel. Manual readings stay separate from measured windows and session totals.

## Switch accounts

Atlas reads no account ID from either quota report. A CLI login change while the reader stays enabled can combine accounts. The latest Claude Code status line to report also supplies the shared snapshot. Avoid using the same helper file for different accounts at once.

1. Disconnect the reader before switching logins, then reconnect it. If you already changed accounts while connected, open **Integrations → AI quota setup**, choose the tool, expand **Switching accounts?** and select **Start a new chart**.
2. Check Codex again after 30 seconds. For Claude Code, wait for a fresh status line report. Older snapshots, including optional context readings, stay hidden.
3. Repeat in each browser profile or Atlas installation you use. Each profile saves the time of the reader change for all its workspaces. Atlas separates readings only when that profile observes the change. It cannot detect a switch that occurs entirely while closed.

Ordinary restarts, blocked requests and temporary outages keep the chart. If using the launcher, reload the page after changing flags. If storage is blocked, clear old history in **Settings → Data on this device** before reloading. A profile containing pre-upgrade history keeps that history on the first enabled launch. Use **Start a new chart** if the old readings could belong to another account.

## Read the chart

Open **AI Usage** and select a provider shortcut at the top to jump to the quota chart. A recent reading shows the window with the smallest remaining percentage. The shortcut reads the existing cache. It does not poll a second provider. Switch windows to see the next reset. The chart appears after two readings. Atlas normally keeps one observation per five-minute interval and window. It also retains observations on either side of a reset or correction when possible. A missing window can still show its saved chart, labeled **Saved**, without a live value or estimate. Hover, tap or use the arrow keys to inspect readings. Home and End reach the oldest and newest points. Page Up and Page Down move 12 readings at a time.

Dotted links connect measured values across a gap, reset or downward correction without shading the unmeasured interval. A vertical marker shows when the previous provider window was due to end. A point shows the first observed value afterward. Atlas does not insert a synthetic 100% allowance, infer a reset from a lower used percentage, or calculate quota from token counts.

**AI Usage** can show a conditional pace estimate below the chart. The estimate uses the average increase during one uninterrupted part of the current window. It needs at least five chart readings, two increases, three percentage points of usage, at least an hour of coverage for a five-hour window or a day for a weekly one, and a reading from the last ten minutes. A reset change, a lower observed percentage or a gap longer than half that minimum span starts a new segment. The estimate also stops at chart gaps. On a weekly window, readings over three hours apart cannot support a projection together. Old chart samples without a recorded reset time are excluded. The projection assumes a steady pace until the next reset. It shows a possible exhaustion time or the percentage that would remain at reset. It never estimates a bill.

## Explore a quota change

Select a segment on the Codex or Claude Code chart on Home or in AI Usage. With the keyboard, move to the ending reading with the arrow keys and press Enter. **Explore latest drop** in AI Usage jumps to the last decrease in remaining allowance with a consistent reset time and no long gap. Use the arrows in **Quota activity** to move between adjacent readings. If a session check is longer than your selection, choose **Include nearby readings**. This adds up to 30 minutes on either side using available readings and stops at discontinuities. The times and percentage change reflect the wider range. The dialog always shows remaining allowance, even if the chart shows usage. It withholds the change across a gap, reset, correction or uncertain reset time.

Connect the corresponding session reader in Integrations to add context. Choose one reader at a time. After a restart or if the last session check predates your selection, use **Refresh local sessions** to check the selected local reader. This view uses the selected interval and reader independently of the filters on AI Usage. It uses saved local records and current project and automation links. The quota report lacks account identity, so overlapping activity cannot establish which account, project or session consumed any specific share of a subscription.

- Claude Code includes reconciled responses after the first reading through the second. Incomplete and conflicting counts are excluded.
- For Codex, enable **Measure token changes between checks** and optionally **Keep session breakdowns** before the period you want to examine. Only whole checks inside the interval count. A check crossing either edge is excluded in full. An **Updated** session shows a thread update without a measured increase linked to that session. Model and agent labels come from the current thread. Missing measurements do not imply zero use.

### Link a session to a project

If you have no active projects, choose **Create project** on the unassigned session. Enter a name and choose **Create project** to save it locally. Atlas keeps the interval open and selects the new project. Choose **Link project** to confirm the assignment. Cancelling at this point keeps the project without linking the session.

If you already have projects, choose **Assign project**. Select an active project or choose **New project** to create one here. Then choose **Link project**. If several models share a session, one choice covers them all. The saved link applies to this reader’s entire session across dates and reports. You can also link a retained Codex increase after the original session leaves the reader. A session identifier is required.

Use **Undo** beside the session while viewing the same interval and reader. Later, edit the assignment in AI Usage. Existing automation links are preserved. Assignment changes only local attribution. Token counts, quota readings and provider files stay unchanged.

## Manage saved readings

Automatic chart history stays in the current browser profile, separately for each workspace and provider. By default the chart shows up to seven days for the selected provider. **Settings → Workspace storage → Data on this device → Keep 28 days for both quota readers** also retains successful Codex and Claude Code checks you already make in alerts, setup or the dashboard. It does not start a reader or add background requests. Switch **Chart history** in AI Usage between 7 and 28 days. Home keeps the short view.

The first week keeps five-minute samples. Older readings use hourly buckets, retaining a prior reset or correction where possible. Each provider keeps at most 4,100 recent and 1,280 older numeric points. Missing checks stay missing. Returning to seven days trims that provider on its next saved check. The chart never identifies an account from its login. If you switch accounts outside Atlas, start a separate history before refreshing. Opening a briefing or enabling quota reminders can check enabled readers separately. Manual readings stay in the workspace with the allowance you entered.

- **Clear history** removes the selected provider’s chart readings in this workspace, including hidden ones. It keeps a local timestamp to prevent other tabs or an unchanged helper snapshot from saving them again. A currently valid percentage can still be displayed.
- In **Settings → Data on this device**, turn off **Save quota history** to stop new chart entries. Choose **Clear quota history** there to remove both providers’ saved charts for the current workspace.
- Clear each workspace separately. These actions leave the CLI login, helper snapshot, other workspaces and manual allowances intact. Layout exports and recovery points exclude automatic chart history.
