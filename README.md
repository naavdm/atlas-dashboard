# Atlas Dashboard

**A personal productivity dashboard you can shape around the way you work.**

Keep your editor on one screen and your day on the other. See what needs doing, how much time you have and what’s coming up without switching tabs. Give the important things more room, hide the rest and save a different layout for each kind of day.

Atlas is free and open source. **Arrange widgets in the browser or build your own in React.**

[**Download the Linux beta**](https://github.com/naavdm/atlas-dashboard/releases/tag/v0.1.0-beta.4) · [Quick start](#start-in-a-terminal) · [Build a widget](docs/widgets.md) · [Build from source](#build-from-source) · [Data and privacy](#data-and-privacy)

![Illustration of the personal build with sample projects, tasks, calendar and health readings](docs/full-dashboard.png)

*The personal setup that inspired Atlas, illustrated with sample data. The Digital Twin, standalone Projects panel, Garmin, Todoist and Outlook are specific to this build. The screenshot below shows the downloadable beta.*

## One screen for deep work. Another for release day.

Start with **Focus** and set a 25-minute timer. Keep a note beside it for ideas you want to come back to. When it’s time to ship, switch to **Planner** to check your deadline and the milestones you still need to hit.

Prefer everything in view? Start with **Overview** and arrange it yourself. In this example, a developer has added a workday tracker beneath their to-do list.

![The Linux beta with native to-dos grouped by project, a workday tracker, release countdown, focus timer and sample usage data](docs/overview.png)

## Track all your projects at once

Add a task to **To-dos**, give it a project name and set a due date if you have one. The **Open** view puts dated tasks first, starting with the most overdue. Check a box to finish a task or reopen it from **Done**. Select the title to edit, move or delete the task.

Switch to **Projects** to see how many tasks you’ve finished in each project and which ones have overdue work. Select a project to see its tasks. Progress is based on the tasks you keep in Atlas. No external account or sync service is required.

New **Overview** and **Planner** layouts include To-dos. On an existing dashboard, choose **Customize Home → Widget library → To-dos → Add to Home**. In the widget settings, choose whether to start with open tasks or project progress.

## Make it yours

| What you want to do | How to do it |
| --- | --- |
| Focus on one priority | Open **Customize Home**. Move, resize or hide widgets in the live preview. |
| Switch between routines | Save a layout as a template. Keep one for coding, another for planning and a third for release day. |
| Fit a different screen | Preview phone, tablet, monitor and TV layouts on your computer. Adjust the arrangement for each size. |
| Share your setup | Export your layout. Friends can import the arrangement without receiving your tasks, project names, notes, deadlines or history. |
| Keep your tools in view | Follow the [optional AI quota guide](docs/quota.md) to see usage and reset times alongside your work. |

## Build the widget you wish you had

What would help you stay productive at a glance? A clock for a teammate across the world? A countdown to the end of your workday?

Open **Customize Home → Widget library → My widget** to try the Workday example. To make your own, edit the starter React component in the source and rebuild. Atlas handles placement, resizing and saved layouts.

[**Build your first widget**](docs/widgets.md) · [Suggest a widget](https://github.com/naavdm/atlas-dashboard/issues)

The core dashboard runs locally on Linux and works offline without an account.

## Start in a terminal

Use a regular Linux account on a computer you trust. You need Bash, Node.js 22.16 or newer, `flock` from util-linux, and a modern browser with JavaScript and site storage enabled. The prebuilt archive includes the application libraries. You can check the prerequisites with `node --version` and `flock --version`.

1. Open the [beta release page](https://github.com/naavdm/atlas-dashboard/releases/tag/v0.1.0-beta.4) and expand **Assets**. Download `atlas-dashboard-0.1.0-beta.4-linux.tar.gz` and `SHA256SUMS` from the same release. Put them together in an empty folder.
2. Open a terminal there. Run the following commands. Stop if the checksum fails.

```sh
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf atlas-dashboard-0.1.0-beta.4-linux.tar.gz &&
  cd atlas-dashboard &&
  ./atlas
```

3. Open [Atlas Dashboard](http://127.0.0.1:3189) if your browser doesn't open automatically. Enter a workspace name, pick a starter and select **Create dashboard**.

Leave the terminal open while you use Atlas. Press **Ctrl+C** there to stop the server. To return later, run `./atlas` from the same folder.

## Data and privacy

**Use a trusted computer.** The server accepts connections on IPv4 loopback only. There is no login. Other accounts or programs on the same machine can read or change workspace data while the server is running. Keep the port private. Do not expose it through a proxy, tunnel or port forward.

| Location | Contents |
| --- | --- |
| `~/.atlas-local` | Workspace identity, saved layouts, templates, tasks, project names, deadlines and change history, including removed deadlines. The optional Claude Code helper writes a local quota snapshot here. |
| Browser site storage | Quick note, timer, cached settings, local edits and optional quota history (time, window length and usage percentage) |
| Exported layouts | Widget positions, visibility and sizes only |

Quota history belongs to this workspace in this browser profile. Select **Clear history** before changing provider accounts to keep their charts separate. Opening Atlas offline leaves previously saved readings in browser storage.

Atlas does not encrypt these files. Back them up privately. Copy important notes separately before changing browser, profile or port, or clearing site data.

**Update or move the app.** Stop Atlas, copy the entire `~/.atlas-local` folder for backup, then extract the next release in a new directory. Running it as the same Linux user uses the same workspace. Earlier installations using other data folders stay separate. There is no automatic migration from other dashboards.

**Remove the app.** If you enabled a status line helper, [disconnect it](docs/quota.md#claude-code) first. Stop the server and remove the extracted application folder. The data folder and browser storage stay behind. Only clear those if you want to erase the saved data too.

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
  tar -xzf atlas-dashboard-0.1.0-beta.4-source.tar.gz &&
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
cd releases/atlas-dashboard-0.1.0-beta.4
sha256sum --check SHA256SUMS
```

## Beta feedback

After using your dashboard for a few days, tell us which widgets you kept and what would make you open it again. Use [GitHub Issues](https://github.com/naavdm/atlas-dashboard/issues) for feedback. Include your browser, Linux distribution and steps to reproduce any problems. Keep personal notes, workspace files and sensitive details out of public reports.

## Licenses

Atlas Dashboard code and documentation are available under the [MIT License](LICENSE). You can use, change and distribute the software, including commercially. Keep the copyright and permission notices with copies or substantial portions.

The Atlas name, wordmark and icon have [separate branding terms](BRANDING.md). See [third-party notices](THIRD_PARTY.md) for the font and bundled libraries.
