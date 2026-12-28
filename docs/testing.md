# Verify a private Atlas build

Run these checks in a clean source checkout or an extracted **source** archive. The desktop and Linux browser packages omit test tooling. Keep real profiles, provider credentials and production services out of test runs. You need Node.js 22.16 or later, npm and permission to start a local loopback server. Use a disposable user profile or VM for install and upgrade checks.

## Local logic and server

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
```

The build type-checks Atlas, then bundles its client, server and isolated readers. Rebuild whenever the app changes. The test and packaging commands check the source, static resources, guide text and generated files against the hashes written at the end of the build. Missing or mismatched files require a rebuild. If an obsolete generated file remains after an upgrade, start from a clean source extraction. The test runner launches each file in its own Node process and reports passes, failures and platform-specific skips. It checks linked record writes, imports, backup integrity, startup recovery, desktop boundaries, provider parsing, date handling and saved data formats. For a targeted rerun, use `node tests/startup.test.mjs` after building.

## Browser workflows

These dependencies and browser binaries are optional. A first install requires package and browser downloads. Use a supported operating system with the Playwright system libraries, fonts and VP9 playback available.

```sh
npm --prefix quality ci --ignore-scripts --no-audit --no-fund
npm --prefix quality run browsers
node quality/run.cjs
```

The default run uses Chromium. Each workflow creates a local test profile, starts the built server on an ephemeral port and opens a fresh browser. The runner prints an evidence directory for saved screenshots and measurements. Test data is synthetic unless a test explicitly opts into a public read. **Passing a fixture does not establish access to a real account.**

To exercise the other engines, install their matching binaries first.

```sh
cd quality
npx playwright install firefox webkit
cd ..
node quality/run.cjs --browser=firefox
node quality/run.cjs --browser=webkit
```

Pass workflow names after the command for a shorter check.

```sh
node quality/run.cjs setup blank nav tasks projects recovery move startup offline
node quality/run.cjs first-load setup-viewport covered-reads private-drafts presentation idle-reads
node quality/run.cjs screens mobile reading fitting motion feedback playback
node quality/run.cjs home-gestures home-resize home-touch home-reflow library widget-settings widget-styles widget-catalog themes appearance
node quality/run.cjs region custom metrics portfolio mcp reminders guide
node quality/run.cjs providers calendar-sources ms-signin google-signin follow completions
node quality/run.cjs --live connections milestones cal-export infrastructure metrics
```

The final command makes **public network requests** for repository metadata, a public holiday feed, the npm download count for Express, an HTTPS site and weather. It can hit provider limits or fail on a restricted network. Running `node quality/run.cjs --live` selects the entire suite with public reads enabled. Authenticated provider scenarios still use isolated test transports. Use the [connection guide](integrations.md) for a separate, authorized live check. Record the date, provider, read scope, actual coverage and any limitations. Never retain tokens, subscription URLs, user records or raw provider payloads in test evidence.

The `blank`, `screens` and `mobile` workflows inspect responsive layouts, keyboard behavior and selected axe rules. Also check keyboard navigation, reduced motion, text zoom, large-font settings, screen readers and touch on physical devices before a public release. A viewport simulation cannot verify device performance or accessibility on its own.

The `drives` workflow routes every capacity request to a test transport. `ms-signin` and `google-signin` use isolated authorization flows for tasks, calendar and storage. `move` covers encrypted transfer between two local profiles, opt-in measurement history, keeping both copies and restarting the app. No account or real cloud directory is required.

The `first-load` workflow interrupts startup at the app, stylesheet, module and workspace boundaries. The privacy tests cover startup before any widget mounts, covered timers, reconnection and unsaved drafts. The `idle-reads` workflow checks a generated 750-event calendar, layout and deadlines for changes. It verifies the small response bodies on idle reads and a full refresh after another device edits the workspace or Atlas restarts.

### Release workflows

Use these smaller groups after changing a specific area. The main runner includes these checks on Linux with Chromium. It reports browser or host exclusions for the other engines.

```sh
node quality/run.cjs quick-start setup-resume setup-samples setup-safety
node quality/run.cjs project-forecast project-schedule forecast-scale workday-chain
node quality/run.cjs usage-statement quota-archive insight-capacity
node quality/run.cjs assistant-recovery assistant-allowance assistant-connection
ATLAS_QA_THEME=ion node quality/run.cjs screens
```

Assistant checks use disposable folders, local transports and simulated microphone or silent media. The Linux browser extension test uses a new Chromium profile, a synthetic page, and a preselected test permission. These checks do not verify a paid account. Use the extra in-call variants, elapsed time checks and screenshot generator separately.

```sh
node quality/assistant-browser.cjs --in-call
node quality/assistant-desktop-queue.cjs --in-call
ATLAS_QA_FULL_MINUTE=1 node quality/assistant-allowance.cjs
ATLAS_QA_LOST_BROWSER=1 node quality/assistant-recovery.cjs
ATLAS_QA_EVIDENCE="$PWD/demo-shots" node quality/gallery.cjs
```

The gallery uses isolated workspaces, synthetic health and host data, and two periods of example usage. Review each image before sharing. The Welcome capture becomes `docs/setup.png` and the filled setup form becomes `docs/first-day.png`.

## Performance

Use a quiet machine. Run one measurement at a time with the same browser build, viewport, display conditions and profile contents. On Linux, save a new set of results for each configuration.

```sh
ATLAS_QA_EVIDENCE="$PWD/bench-auto" node quality/benchmark.cjs
ATLAS_QA_EVIDENCE="$PWD/bench-balanced" ATLAS_BENCH_MOTION=balanced node quality/benchmark.cjs
ATLAS_QA_EVIDENCE="$PWD/bench-phone" ATLAS_BENCH_PHONE=1 node quality/benchmark.cjs
ATLAS_QA_EVIDENCE="$PWD/bench-power" node quality/power.cjs
node quality/twin-trails.cjs
node quality/run.cjs stress snapshots
ATLAS_LINK_PAGE=welcome ATLAS_QA_EVIDENCE="$PWD/bench-link" node quality/link-speed.cjs
ATLAS_LINK_PAGE=full ATLAS_QA_EVIDENCE="$PWD/bench-full" node quality/link-speed.cjs
```

The benchmark uses Chromium’s DevTools Protocol. On each launch, `videoWire` counts bytes for completed WebM transfers and `videoDiskHits` counts WebM responses Chromium marked as disk-cached. Compare repeats with a playing video. A paused or unavailable video can also transfer zero bytes. `benchmark/timings.json` includes individual launches, median cold and warm timings, bytes for completed transfers at reveal, video frames, animation activity, JS heap and browser process CPU. Browser CPU is summed process time relative to **one logical core**. It can exceed 100%. Compare that figure only to other runs under the same conditions. The stress workflow exercises a large synthetic workspace and unchanged-data transfers. It runs only in Chromium. The `snapshots` workflow loads 3,000 response counters in a test profile and refreshes an unrelated numeric source. It checks that less than two percent of the original response is transferred and that the full total remains in AI Usage. Only in-memory references are reused. Restarting, clearing a source or switching to a new profile cannot hydrate readings from the old session.

The link test measures a simulated 390 × 844 phone in Chromium. It defaults to three cold and warm runs with 3 Mbps download, 1 Mbps upload and 120 ms added latency. Set `ATLAS_LINK_RUNS` (1–15), `ATLAS_LINK_MBPS` and `ATLAS_LINK_RTT` to compare profiles. It distinguishes interactive controls, the finished reveal, fonts ready and decoded visible images. The results describe a local browser with network throttling. Verify an actual phone and the intended private network separately.

The power test leaves Home open through the real one-minute inactivity deadline. It checks all 36 particles, both rings and video playback during normal use, search, automatic rest, wake, manual pause and a phone-sized viewport. Allow about two minutes. Compare the six-second samples in `power/power.json` on the same host. The test checks motion and reports CPU use without imposing a hardware-specific cutoff.

The trail test samples the actual rendered pixels at two points in each rotation. It checks both highlights on each ring across five viewport sizes, including phones and tablets where a zero-size ring could otherwise appear to move in a transform-only test.

## Desktop checks

1. Verify the installer against `SHA256SUMS` and use a disposable profile. Check the welcome screen, icon, shortcut and installer exit behavior.
2. Launch, select a starter, create a task and note, then save a recovery point. Export an encrypted archive with a unique test password. Restart and confirm the same profile reopens.
3. Exercise the local readers against disposable files. Check disconnection, temporary failures, reconnection and that privacy mode covers open editors.
4. Restore the test archive in a separate workspace. Check the original profile still exists. Reinstall, uninstall and verify profile retention. Keep test profiles separate from normal use.
5. Repeat on native Windows and Linux before a public rollout. A Wine installer test and an extracted Linux package test only establish the specific workflows tested on those environments.

## Long-running and previous-version checks

After building, run `ATLAS_SOAK_MINUTES=60 node quality/endurance.cjs` for a Chromium endurance test with an isolated home. It measures the browser process tree in units of one logical core, page thread activity, requests, layouts, video frames, memory and recovery from inactivity. Keep the workstation otherwise quiet for comparable timings.

Compare `attachedListeners` for the current document and window with the summary’s `start` and `finish` counts after garbage collection. Chromium's raw `listeners` counter in each sample includes replaced event handlers until collection, even when only one handler is bound. Sustained growth after collection warrants investigation.

Run `ATLAS_UPGRADE_FROM=/absolute/path/to/older/dist node quality/upgrade.cjs` with a trusted, different prior build supporting the studio workspace format, including Ion and encrypted workspace backups. This executes the specified build locally. It uses a fresh browser and disposable profile throughout, preserves the web origin between versions, and checks prior device settings, Home layout, task and project edits, restart, checksum verification and restore from the older encrypted file. The previous version must support the controls targeted by this test. Never point either check at an existing workspace. Set `ATLAS_QA_EVIDENCE` to an empty private directory to retain captures.
