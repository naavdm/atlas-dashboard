# Extending Atlas Dashboard

Atlas runs on one trusted device and has one active workspace per installation. The public source can run independently. It needs no external company service, web account, AI model or cloud database. Start with the [source instructions](../README.md#build-from-source) and use only a disposable profile for development.

## Where a change belongs

| Area | Start here |
| --- | --- |
| App, startup and navigation | `src/app.tsx`, `src/studio/Navigation.tsx`, `src/studio/state.tsx`, `src/pages` |
| Ion controls and Home | `src/studio/ui.tsx`, `src/studio/studio.css`, `src/components/home`, `src/studio/HomeCards.tsx` |
| Data contracts | `src/shared`. Share validation and calculations between server, workers and React. |
| Commands and storage | `src/server.ts`, `src/records.ts`, `src/planner.ts`, `src/todos.ts`, `src/files.ts` |
| Integration Center | `src/shared/connections.ts`, `src/integrations`, `src/studio/IntegrationPage.tsx` |
| Recovery | `src/startup.ts`, `src/workspaces.ts`, `src/recovery.ts`, `src/shared/recovery.ts`, `src/studio/backup-file.ts` |
| Desktop | `desktop/main.cjs`, `desktop/preload.cjs`, `desktop/reminders.cjs` |
| Build and verification | `build.mjs`, `build-state.mjs`, `guides.mjs`, `package.py`, `desktop/build.py`, `tests` and `quality` |

The browser launcher uses a local HTTP server. The desktop edition handles the same request contract inside the application. Keep filesystem access, API secrets and desktop privileges out of browser modules. The app builds JavaScript bundles for local readers, calendar handling, the optional wearable helper and a separate MCP client companion. New source files and documentation need an explicit entry in the distribution allowlist.

## Adding a page or widget

1. Reuse an existing page query when possible. Keep the workspace ID in every cache key. The server checks the current workspace before it serves a scoped route.
2. Add navigation in `src/studio/Navigation.tsx`. Check deep links, search, the phone drawer, hidden sidebar, saved page order, initial page and keyboard navigation. Include the route in `quality/screen-tools.cjs`.
3. For an optional widget, use the [widget extension guide](widgets.md). Append a stable ID to the card catalog. Keep it hidden on older dashboards and use a migration test before changing any saved option. Keep visibility and placement separate from data and secrets.
4. Use the existing colors, text scale, borders and focus indicators. Support touch and keyboard as well as hover. Ensure the empty, loading, offline, disconnected and last-successful states make sense at narrow widths.
5. Prefer the shared visibility and motion controls over a new animation loop. Avoid requesting a different copy of the same data in each widget. A reader should remain dormant until a user connects it.

## Adding a read-only provider

The local JSON and public HTTPS metric readers illustrate a small, single-purpose integration. The [JSON metric guide](integrations.md#json-metrics) explains their user-facing behavior. Provider code runs in the trusted application. Atlas does not load arbitrary plug-in JavaScript from a workspace or a design file.

1. In `src/shared/connections.ts` add an ID, label, target validator and capability flags. Classify local sources, required and optional secrets and history support explicitly. Reject unrelated options for the provider. Keep the normalized payload small and bound every collection.
2. Choose a worker in `src/integrations/local-worker.ts` for local files or a fixed client in `src/integrations/remote.ts` for provider APIs. Local readers use explicit locations and restricted fields. Public URL readers require validated HTTPS destinations. Never pass a credential to a user-provided hostname or follow a redirect with it.
3. Parse a provider response into the shared payload. Never return credentials, requests or raw provider errors to the renderer. Preserve units, measurement time, provenance, rounding and partial coverage. Distinguish missing measurements, genuine zeroes and unavailable sources. Surface any truncation.
4. Use `src/integrations/index.ts` for configuration, auth lifetime, refresh coalescing and the last usable result. Publish a new payload object after a successful refresh. Treat cached payloads as immutable. Transport references in `src/integrations/wire.ts` can omit unchanged payloads but cannot grant access. Protect private connections in server-side preview checks.
5. Add guided input, permission and retention explanations, refresh controls and removal in `src/studio/IntegrationPage.tsx`. Use the shared source state. An integration may request consent for optional history. It should never place tokens in a portable backup, diagnostic file or copied design.
6. Test the actual adapter with a disposable profile and a restricted provider fixture. Verify malformed replies, expiry, authorization denial, timeout, pause, recovery, concurrent changes and disconnect. Only test a live read with authorization. Mark fixture and live outcomes separately.

## Data changes and recovery

Before opening an existing installation, `src/upgrade.ts` copies the allowlisted dashboard files and verifies the bytes before any cross-store replay. The active index still determines the owner. Each package version must be unique. Keep the server and web build together. For workspace writes the browser sends `X-Atlas-Client` with the package version. Older or missing clients receive HTTP 412 and must reload. This compatibility check is independent of origin, identity and revision validation. Use the shared request helper for all writes.

A saved edit carries its workspace and the revision on which the editor started. A stale revision must give the user a chance to keep their draft. Preserve idempotency for retried commands. Use the existing queues and atomic save helpers. Cross-file changes, such as a project rename that touches tasks and planning records, go through the linked-record journal.

Add an optional field or a default for data from older profiles. Validate links at the write boundary. Review active-workspace storage, device-local storage, verified recovery points, encrypted exports, imports and any public design format separately. An export meant for sharing should be allowlisted by purpose. Explicitly document anything excluded or requiring a fresh grant.

A browser origin has its own settings, local notes and optional readings. A workspace switch applies across tabs. A restored workspace has a fresh identity. Tests must exercise old profile data, stale tabs, interrupted saves, browser restart and failed recovery as well as the normal save path.

## Releasing a change

Run [the test and installation checks](testing.md). The optional browser suite is separate from application dependencies. Node tests use disposable workspaces. Rebuild whenever the app, input files or offline guides change. Check the source archive in a clean directory, compare runtime files, and verify both desktop packages against their checksum list. The local build receipt detects stale or partial output. Distribution checksums identify individual files. Neither replaces platform signing or testing on the target operating system.

Keep credentials, personal records, build caches and test evidence out of redistributable packages. Place example records only in tests or clearly labeled documentation. Preserve the [licenses](../LICENSE), [branding terms](../BRANDING.md) and [third-party notices](../THIRD_PARTY.md) when preparing a fork.
