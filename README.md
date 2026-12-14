# Atlas Dashboard

**A highly customizable personal dashboard for developers who build with AI.**

Give your code the main screen. Keep Atlas open on your second monitor so you can see what’s next without switching tabs. A glance tells you how much time you have left, what needs review and what you want to ship today.

[**Get the Linux beta**](https://github.com/naavdm/atlas-dashboard/releases/tag/v0.1.0-beta.2) · [Quick start](#start-in-a-terminal) · [Build from source](#build-from-source) · [Data and privacy](#data-and-privacy)

![Illustration of the personal build with sample AI quota usage, projects, Digital Twin, Garmin readings, tasks and calendar](docs/full-dashboard.png)

*The personal build, illustrated with sample data. The public beta includes [Codex quota tracking](#track-your-codex-quota), the layout editor and five offline widgets. The other connected widgets shown here belong to the personal build.*

## Why I built Atlas

When an AI agent is writing code, I want to know how much quota I have left, which project needs a review and whether I have time to finish before my next meeting. I built Atlas to answer those questions at a glance. My own setup also puts Garmin readings beside my work so I can see how I slept before I plan the day.

The open-source version gives you the tools I use to shape that screen. You choose what stays visible, how much space it gets and which layout to bring back tomorrow.

## What you can use today

The **Linux public beta** runs locally. The core dashboard works offline without an account. Optional quota tracking uses the signed-in Codex CLI. Start with one of three layouts and change anything on it.

| Start with | Try it while you work |
| --- | --- |
| **Overview** | See all six widgets, including **AI quota**. Use **Quick note** for a short to-do list and pin your next release with **Deadline**. |
| **Focus** | Set a 25-minute **Focus timer**, keep the **Local clock** visible and jot down what to test when your agent finishes. |
| **Planner** | Pair **Year progress** with a deadline and a note about the next milestone. |

![The downloadable Linux beta with example Codex usage, clock, year progress, deadline, focus timer and quick note](docs/overview.png)

### Make it fit your second screen

1. Open **Customize Home**. Move, resize or hide widgets in the live preview.
2. Check the phone, tablet, monitor and TV previews on your computer. Select **Done** to keep your changes.
3. Save a template for coding and another for release day. Export a layout to share the arrangement without sharing your notes or deadlines.

**Looking for Projects, the Digital Twin, Garmin, Todoist or Outlook?** Those integrations are part of my personal setup. [Tell me which one you’d use first](https://github.com/naavdm/atlas-dashboard/issues).

## Start in a terminal

Use a regular Linux account on a computer you trust. You need Bash, Node.js 22.16 or newer, `flock` from util-linux, and a modern browser with JavaScript and site storage enabled. The prebuilt archive includes the application libraries. You can check the prerequisites with `node --version` and `flock --version`.

1. Open the [beta release page](https://github.com/naavdm/atlas-dashboard/releases/tag/v0.1.0-beta.2) and expand **Assets**. Download `atlas-dashboard-0.1.0-beta.2-linux.tar.gz` and `SHA256SUMS` from the same release. Put them together in an empty folder.
2. Open a terminal there. Run the following commands. Stop if the checksum fails.

```sh
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf atlas-dashboard-0.1.0-beta.2-linux.tar.gz &&
  cd atlas-dashboard &&
  ./atlas
```

3. Open [Atlas Dashboard](http://127.0.0.1:3189) if your browser doesn't open automatically. Enter a workspace name, pick a starter and select **Create dashboard**.

Leave the terminal open while you use Atlas. Press **Ctrl+C** there to stop the server. To return later, run `./atlas` from the same folder.

## Track your Codex quota

Check how much of your allowance is left before starting a long coding session. The **AI quota** widget shows the windows Codex reports for your account, such as a five-hour window and a weekly one. Switch windows to see each reset time. In the widget settings, choose **Remaining** or **Used**.

1. Install the [Codex CLI](https://developers.openai.com/codex/cli/) on the same Linux computer. Sign in through Codex with a ChatGPT account that reports usage limits. Atlas never asks for your password or API key.
2. Stop Atlas with **Ctrl+C**. Start it from the extracted folder with `./atlas --codex`. This opts in for that run. Use plain `./atlas` for offline mode.
3. Choose **Overview** on a new workspace. If you already have a saved layout, open **Customize Home → Widget library** and add **AI quota**. Existing layouts and templates keep it hidden until you add it.

Atlas requests a reading every five minutes while the dashboard and widget are visible. **Refresh** checks sooner. Requests within 30 seconds can reuse a reading. The chart appears after two readings and connects observations across resets. Hover over the chart or use the arrow keys to inspect up to seven days of readings. Gaps between samples are not measured usage.

The optional widget uses the [Codex app server](https://developers.openai.com/codex/app-server/) to request `account/rateLimits/read`. The CLI contacts its provider using its own session. Atlas does not start a coding task, read conversation logs or calculate costs. Only the Codex bucket is supported. If no window appears, check your CLI sign-in and connection, update Codex and retry. Some accounts have no eligible window.

## Data and privacy

**Use a trusted computer.** The server accepts connections on IPv4 loopback only. There is no login. Other accounts or programs on the same machine can read or change workspace data while the server is running. Keep the port private. Do not expose it through a proxy, tunnel or port forward.

| Location | Contents |
| --- | --- |
| `~/.atlas-local` | Workspace identity, saved layouts, templates, deadlines and change history, including removed deadlines |
| Browser site storage | Quick note, timer, cached settings, local edits and optional quota history (time, window length and usage percentage) |
| Exported layouts | Widget positions, visibility and sizes only |

Quota history belongs to this workspace in this browser profile. Select **Clear history** before changing Codex accounts to keep their charts separate. Opening Atlas offline leaves previously saved readings in browser storage.

Atlas does not encrypt these files. Back them up privately. Copy important notes separately before changing browser, profile or port, or clearing site data.

**Update or move the app.** Stop Atlas, copy the entire `~/.atlas-local` folder for backup, then extract the next release in a new directory. Running it as the same Linux user uses the same workspace. Earlier installations using other data folders stay separate. There is no automatic migration from other dashboards.

**Remove the app.** Stop the server and remove the extracted application folder. The data folder and browser storage stay behind. Only clear those if you want to erase the saved data too.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| No browser window | Visit the address printed in the terminal. Use `./atlas --no-open` to skip automatic launch. |
| Port in use | Run `ATLAS_PORT=3190 ./atlas` and use the printed address. Switch back to the original port for your original browser data. |
| Already running | Use the existing tab or stop the other Atlas terminal with Ctrl+C. |
| Missing build | Download the Linux archive or build the source below. |
| Private directory or saved data error | Stop the server and preserve a copy of the folder. Check its owner, permissions and available space before restoring from backup. Atlas expects its data directory to belong to you with mode 700. |

## Build from source

Use a clean checkout, or download the source archive and `SHA256SUMS` together in an empty directory and run

```sh
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf atlas-dashboard-0.1.0-beta.2-source.tar.gz &&
  cd atlas-dashboard
```

From the project root, install the locked dependencies with npm. This step normally needs internet access. Use a regular Linux account for the tests and launcher.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
./atlas
```

The build checks TypeScript and bundles the client, server and dependency notices. Tests start temporary loopback servers with disposable home directories.

To create the two archives from a clean build, use Python 3.10 or newer.

```sh
python3 package.py
cd releases/atlas-dashboard-0.1.0-beta.2
sha256sum --check SHA256SUMS
```

## Beta feedback

After using your dashboard for a few days, tell us which widgets you kept and what would make you open it again. Use [GitHub Issues](https://github.com/naavdm/atlas-dashboard/issues) for feedback. Include your browser, Linux distribution and steps to reproduce any problems. Keep personal notes, workspace files and sensitive details out of public reports.

## Licenses

Atlas Dashboard code and documentation are available under the [MIT License](LICENSE). You can use, change and distribute the software, including commercially. Keep the copyright and permission notices with copies or substantial portions.

The Atlas name, wordmark and icon have [separate branding terms](BRANDING.md). See [third-party notices](THIRD_PARTY.md) for the font and bundled libraries.
