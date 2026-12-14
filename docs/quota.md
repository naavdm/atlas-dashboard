# Optional AI quota tracking

The **AI quota** widget displays reported usage windows, reset times and a local history chart. Pick **Overview** on a new workspace or add **AI quota** through **Customize Home → Widget library**. Use the widget settings to choose **Remaining** or **Used**.

## Desktop app

Select **Atlas Dashboard** in the title bar or press **Ctrl+,**. Save any edits before connecting or disconnecting a tool. Atlas reloads Home after a change. Both tools are optional.

- **Connect Codex** opens a file picker. Choose your trusted, signed-in Codex CLI executable, named `codex` on Linux or `codex.exe` on Windows. The desktop app runs that executable to check limits. Windows shell wrappers such as `.cmd` are unsupported.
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

1. For the desktop app, use the helper path above. For the Linux browser launcher, from the Atlas folder run `./atlas --claude-setup`. It prints a JSON snippet with the absolute path to the helper. It makes no settings changes.
2. Merge the **statusLine** entry into your [Claude Code user settings](https://code.claude.com/docs/en/settings), normally `~/.claude/settings.json`. Preserve the other entries. If you have a custom status line already, see below first.
3. Restart Claude Code and use it normally. When Claude Code supplies usage data, the helper displays your remaining percentages in the terminal.
4. Choose **Connect Claude Code** on desktop or start the browser launcher with `./atlas --claude`. The widget checks the local snapshot every 30 seconds while selected and visible. **Refresh** rereads that file. It never sends a prompt to obtain a reading.

The status line receives session metadata on standard input. The helper keeps only a timestamp, window lengths, percentages and reset times in `~/.atlas-local/claude-quota.json`. It stores no raw payload, credentials, paths or prompts. Atlas labels older readings and drops expired windows. If the widget is waiting, confirm the helper path, check your account supports usage windows and wait for the next eligible Claude Code response.

**Already using a custom status line?** Keep the existing command. In a Bash status-line script that already has the JSON in a variable named `input`, add this before printing your usual output. Replace the example path with the actual helper path. Use the Node executable from the generated snippet if Node is missing from your shell path.

```bash
printf '%s' "$input" | node '/absolute/path/to/claude-statusline.mjs' --quiet || true
```

**Disconnect or upgrade.** Starting without `--claude` turns off Atlas reads. To stop the helper from writing, restore your previous status line or remove the helper entry and restart Claude Code. Then you can delete the snapshot. If you move Atlas or unpack a new version, regenerate the snippet to update the path.

## Codex

Install the [Codex CLI](https://developers.openai.com/codex/cli/) and sign in with a ChatGPT account that reports usage limits. Choose **Connect Codex** on desktop or start the browser launcher with `./atlas --codex`. The [Codex app server](https://developers.openai.com/codex/app-server/) handles the `account/rateLimits/read` request with its own session. The CLI contacts its provider. Atlas starts no coding turn and reads no chat logs.

Atlas checks every five minutes while the widget is visible and Codex is selected. **Refresh** checks sooner. Requests within 30 seconds can reuse a reading. If usage is unavailable, check your sign-in, connection and CLI version. Only the Codex bucket is supported.

## Read the chart

Switch windows to see the next reset. The chart appears after two samples in different five-minute intervals. Hover or use the arrow keys to inspect readings. The line connects observed values across resets, including gaps without measurements.

History stays in browser storage by workspace and provider. The chart shows up to seven days. Only the selected provider collects chart history. Select **Clear history** before changing accounts. A fresh reading can start a new chart. Layout exports exclude quota data.
