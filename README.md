# Atlas Dashboard

**A personal productivity dashboard you can shape around the way you work.**

Keep your editor on one screen and your day on the other. See what needs doing, how much time you have and what’s coming up without switching tabs. Give the important things more room, hide the rest and save a different layout for each kind of day.

Atlas is free and open source. **Arrange widgets in the browser or build your own in React.**

[**Download for Windows**](https://github.com/naavdm/atlas-dashboard/releases/download/v0.1.0-beta.6/Atlas-Dashboard-0.1.0-beta.6-Setup.exe) · [**Download for Linux**](https://github.com/naavdm/atlas-dashboard/releases/download/v0.1.0-beta.6/atlas-dashboard-0.1.0-beta.6-amd64.deb) · [Installation](#install-atlas) · [Build a widget](docs/widgets.md) · [Build from source](#build-from-source) · [Data and privacy](#data-and-privacy)

![Illustration of the personal build with sample projects, tasks, calendar and health readings](docs/full-dashboard.png)

*The personal setup that inspired Atlas, illustrated with sample data. The Digital Twin, Garmin, Todoist and Outlook are specific to this build. The screenshot below shows the downloadable beta.*

## One screen for deep work. Another for release day.

Start with **Focus** and set a 25-minute timer. Keep a note beside it for ideas you want to come back to. When it’s time to ship, switch to **Planner** to check your deadline and the tasks you still need to finish.

Prefer everything in view? Start with **Overview** and arrange it yourself. In this example, a developer has added a workday tracker beneath their to-do list.

![The Linux beta with project covers, release milestones, native to-dos, a workday tracker, release countdown, focus timer and sample usage data](docs/overview.png)

## Install Atlas

Both desktop downloads include the app runtime. No terminal, separate Node.js installation or Atlas account is needed for the dashboard.

| Computer | Start here |
| --- | --- |
| Windows 10 or 11, x64 | Open [Atlas Setup](https://github.com/naavdm/atlas-dashboard/releases/download/v0.1.0-beta.6/Atlas-Dashboard-0.1.0-beta.6-Setup.exe) and select **Install**. Choose whether to add a desktop shortcut, then select **Finish**. Find Atlas Dashboard in Start. |
| Debian 12+ or Ubuntu 22.04+, x64 desktop | Open the [Linux package](https://github.com/naavdm/atlas-dashboard/releases/download/v0.1.0-beta.6/atlas-dashboard-0.1.0-beta.6-amd64.deb) with your software installer and choose **Install**. Launch Atlas Dashboard from Applications. Your system may ask for authorization or download system libraries. |
| Other Linux distributions or earlier browser users | Use the [Linux browser launcher](#start-in-a-terminal). This version requires Node.js. |

**Beta downloads are unsigned.** Windows may show an unknown publisher warning. Get the files from the [official release](https://github.com/naavdm/atlas-dashboard/releases/tag/v0.1.0-beta.6) and compare their SHA-256 hashes with [SHA256SUMS](https://github.com/naavdm/atlas-dashboard/releases/download/v0.1.0-beta.6/SHA256SUMS). If your device requires a signed installer, wait for a signed build.

On first launch, keep the suggested workspace name or type your own. Choose **Overview**, **Focus** or **Planner**, then select **Create dashboard**. Next time Atlas goes straight to Home.

![Atlas desktop setup with the three starting layouts and workspace name](docs/setup.png)

Open the **Atlas Dashboard** menu in the title bar with a click or **Ctrl+,**. Connect coding tools, find workspace files or adjust zoom. **F11** toggles full screen. The [quota guide](docs/quota.md) covers the optional integrations.

**Already using the Linux browser beta?** The desktop app starts a separate workspace. To carry over projects, to-dos, layouts and deadlines, close both versions and back up your data first. Launch the desktop app once, close it on the setup screen **before creating a workspace**, then copy `workspace.json` and the folder named for its workspace ID from `~/.atlas-local` into the empty desktop workspace folder listed below. Reopen Atlas. Quick Notes, timer state and quota history stay in the original browser profile.

## Track all your projects at once

See which release needs attention without opening every repository. Start with **Overview**, or add **Projects** to a saved layout from **Customize Home → Widget library**. Switch between cover cards and a compact list. Choose your preferred starting view in widget settings.

- **Bring in existing work.** Any project name you already use in **To-dos** becomes a card automatically. You can also create a project before it has tasks. Choose a color or upload a JPEG, PNG or WebP cover up to 5 MB. Atlas saves a small cropped copy locally.
- **Plan a release.** Open a card and select **Edit project** to add a release name, target date and milestones. With no milestones, progress reflects the share of tasks completed. Add milestones and the percentage tracks those instead, with each milestone weighted equally. Check them off in the project details. Task totals stay visible separately.
- **Keep links handy.** Save up to six HTTPS shortcuts for docs, demos or other tools. Paste a GitHub URL or enter `owner/repository`. Choose **Check GitHub** to see a public repository’s default branch, last push and most recent published release, including pre-releases. This is a manual, read-only check. Milestones stay local.
- **Keep tasks together.** Rename a project and its tasks follow. Removing a project deletes its milestones, cover and links, and keeps its tasks under **No project**.

### Manage your to-dos

**Overview** and **Planner** include To-dos. Add the widget from the library on existing dashboards. Assign a project and due date if you like. The **Open** view puts dated tasks first, starting with the most overdue. Check a box to finish a task or reopen it from **Done**. Select the title to edit, move or delete it.

Inside **To-dos**, the **Projects** tab compares task counts and flags overdue work. Select a project to filter the list. This tab always counts tasks, even when the separate Projects widget shows release progress.

## Make it yours

| What you want to do | How to do it |
| --- | --- |
| Focus on one priority | Open **Customize Home**. Move, resize or hide widgets in the live preview. |
| Switch between routines | Save a layout as a template. Keep one for coding, another for planning and a third for release day. |
| Fit a different screen | Preview phone, tablet, monitor and TV layouts on your computer. Adjust the arrangement for each size. |
| Share your setup | Export your layout. Friends can import the arrangement without receiving your tasks, project details, notes, deadlines or history. |
| Keep your tools in view | Follow the [optional AI quota guide](docs/quota.md) to see usage and reset times alongside your work. |

## Build the widget you wish you had

What would help you stay productive at a glance? A clock for a teammate across the world? A countdown to the end of your workday?

Open **Customize Home → Widget library → My widget** to try the Workday example. To make your own, edit the starter React component in the source and rebuild. Atlas handles placement, resizing and saved layouts.

[**Build your first widget**](docs/widgets.md) · [Suggest a widget](https://github.com/naavdm/atlas-dashboard/issues)

The core dashboard works offline without an account.

## Start in a terminal

Use a regular Linux account on a computer you trust. You need Bash, Node.js 22.16 or newer, `flock` from util-linux, and a modern browser with JavaScript and site storage enabled. The prebuilt archive includes the application libraries. You can check the prerequisites with `node --version` and `flock --version`.

1. Open the [beta release page](https://github.com/naavdm/atlas-dashboard/releases/tag/v0.1.0-beta.6) and expand **Assets**. Download `atlas-dashboard-0.1.0-beta.6-linux.tar.gz` and `SHA256SUMS` from the same release. Put them together in an empty folder.
2. Open a terminal there. Run the following commands. Stop if the checksum fails.

```sh
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf atlas-dashboard-0.1.0-beta.6-linux.tar.gz &&
  cd atlas-dashboard &&
  ./atlas
```

3. Open [Atlas Dashboard](http://127.0.0.1:3189) if your browser doesn't open automatically. Enter a workspace name, pick a starter and select **Create dashboard**.

Leave the terminal open while you use Atlas. Press **Ctrl+C** there to stop the server. To return later, run `./atlas` from the same folder.

## Data and privacy

### Desktop app

The app handles dashboard requests inside the desktop process. It opens no listening port. Your workspace, settings and local web storage live in your desktop profile. Back up the entire profile with Atlas closed. Files are unencrypted.

| System | Default profile | Workspace files |
| --- | --- | --- |
| Windows | `%APPDATA%\Atlas Dashboard` | `workspace` inside the profile |
| Linux | `~/.config/Atlas Dashboard` or `$XDG_CONFIG_HOME/Atlas Dashboard` | `workspace` inside the profile |

Close Atlas before installing an update. Use **Installed apps** on Windows or your Linux package manager to remove Atlas. Your profile remains for a future reinstall. If you enabled the Claude Code helper, [disconnect it](docs/quota.md#claude-code) before uninstalling. Optional CLI tools manage their own data separately.

### Linux browser launcher

**Use a trusted computer.** The server accepts connections on IPv4 loopback only. There is no login. Other accounts or programs on the same machine can read or change workspace data while the server is running. Keep the port private. Do not expose it through a proxy, tunnel or port forward.

| Location | Contents |
| --- | --- |
| `~/.atlas-local` | Workspace identity, saved layouts, templates, tasks, projects, cover thumbnails, milestones, links, deadlines and change history, including removed deadlines. The optional Claude Code helper writes a local quota snapshot here. |
| Browser site storage | Quick note, timer, cached settings, local edits and optional quota history (time, window length and usage percentage) |
| Exported layouts | Widget positions, visibility and sizes only |

### Both editions

Projects work offline. **Check GitHub** sends only the repository identifier in requests to the public GitHub API, with no account credentials. Opening a shortcut or repository link takes you to the external site. Keep secrets out of saved URLs.

Quota history belongs to this workspace in this browser profile. Select **Clear history** before changing provider accounts to keep their charts separate. Opening Atlas offline leaves previously saved readings in browser storage.

Atlas does not encrypt these files. Back them up privately. Copy important notes separately before changing browser, profile or port, or clearing site data.

### Linux browser archive maintenance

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
  tar -xzf atlas-dashboard-0.1.0-beta.6-source.tar.gz &&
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
cd releases/atlas-dashboard-0.1.0-beta.6
sha256sum --check SHA256SUMS
```

### Build the desktop installers

After the steps above, stop the browser launcher. On a Linux build host with Python 3.10+, Pillow, librsvg2-bin, desktop-file-utils, dpkg-deb and NSIS 3, run

```sh
python3 desktop/build.py releases/desktop
```

The script downloads pinned Electron archives for x64 and checks their SHA-256 digests before extraction. Use `--cache DIRECTORY` to supply previously downloaded archives or `--target linux` or `--target win32` for one package. The build writes unsigned installers and leaves workspace data out of both packages.

## Beta feedback

After using your dashboard for a few days, tell us which widgets you kept and what would make you open it again. Use [GitHub Issues](https://github.com/naavdm/atlas-dashboard/issues) for feedback. Include your Atlas version, operating system, browser if applicable and steps to reproduce any problems. Keep personal notes, workspace files and sensitive details out of public reports.

## Licenses

Atlas Dashboard code and documentation are available under the [MIT License](LICENSE). You can use, change and distribute the software, including commercially. Keep the copyright and permission notices with copies or substantial portions.

The Atlas name, wordmark and icon have [separate branding terms](BRANDING.md). See [third-party notices](THIRD_PARTY.md) for the font and bundled libraries.
