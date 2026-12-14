# Atlas Dashboard

A customizable dashboard for one person on a Linux computer. Keep a deadline, a note and a focus timer in view without signing into a service. Atlas runs locally and can work offline.

**Public beta · Linux · 0.1.0-beta.1** · [Release notes](RELEASE_NOTES.md) · [Data and privacy](#data-and-privacy) · [Build from source](#build-from-source)

![Overview with a running focus timer, deadline and example notes](docs/overview.png)

## Start in a terminal

Use a regular Linux account on a computer you trust. You need Bash, Node.js 22.16 or newer, `flock` from util-linux, and a modern browser with JavaScript and site storage enabled. The prebuilt archive includes the application libraries. You can check the prerequisites with `node --version` and `flock --version`.

1. In the GitHub repository, open **Releases** and choose the beta. Download `atlas-dashboard-0.1.0-beta.1-linux.tar.gz` and `SHA256SUMS` from the same release. Put them together in an empty folder.
2. Open a terminal there. Run the following commands. Stop if the checksum fails.

```sh
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf atlas-dashboard-0.1.0-beta.1-linux.tar.gz &&
  cd atlas-dashboard &&
  ./atlas
```

3. Open [Atlas Dashboard](http://127.0.0.1:3189) if your browser doesn't open automatically. Enter a workspace name, pick a starter and select **Create dashboard**.

Leave the terminal open while you use Atlas. Press **Ctrl+C** there to stop the server. To return later, run `./atlas` from the same folder.

## Make Home yours

| Starter | Visible widgets |
| --- | --- |
| Overview | Local clock, year progress, deadline, focus timer and quick note |
| Focus | Focus timer, local clock and quick note |
| Planner | Year progress, deadline and quick note |

Open **Customize Home** to move, resize or hide widgets. Try a layout in the live preview, then select **Done** to keep it. Save alternative layouts as templates. Phone, tablet, monitor and TV previews help you check different screen sizes on this computer.

## Data and privacy

**Use a trusted computer.** The server accepts connections on IPv4 loopback only. There is no login. Other accounts or programs on the same machine can read or change workspace data while the server is running. Keep the port private. Do not expose it through a proxy, tunnel or port forward.

| Location | Contents |
| --- | --- |
| `~/.atlas-local` | Workspace identity, saved layouts, templates, deadlines and change history, including removed deadlines |
| Browser site storage | Quick note, timer, cached settings and local edits |
| Exported layouts | Widget positions, visibility and sizes only |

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
  tar -xzf atlas-dashboard-0.1.0-beta.1-source.tar.gz &&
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
cd releases/atlas-dashboard-0.1.0-beta.1
sha256sum --check SHA256SUMS
```

## Beta feedback

After using your dashboard for a few days, tell us which widgets you kept and what would make you open it again. Use GitHub Issues for feedback. Include your browser, Linux distribution and steps to reproduce any problems. Keep personal notes, workspace files and sensitive details out of public reports.

## Licenses

Atlas Dashboard code and documentation are available under the [MIT License](LICENSE). You can use, change and distribute the software, including commercially. Keep the copyright and permission notices with copies or substantial portions.

The Atlas name, wordmark and icon have [separate branding terms](BRANDING.md). See [third-party notices](THIRD_PARTY.md) for the font and bundled libraries.
