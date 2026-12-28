# Digital Twin

Choose **Developer** or **Full Productivity** at setup. For an existing layout, open **Customize Home → Widget library → Digital Twin**, add the card and finish editing. Choose **Add wearable** on the card or use the manual log below.

## Set up a wearable without a terminal

1. Open **Source** and choose the tracker or file format. An older installation can show a labelled sample until you replace or disconnect it.
2. Select an existing Atlas snapshot on this computer, **Link a file** for automatic checks, or **Import once** for up to 12 related files from one provider and person. Only import files from sources you trust. See the device guides below for where to get them.
3. Review the readings and dates before saving. Toggle the numbered rows to choose one to six readings. The numbers show the display order. Press **Save to Home** to replace your previous snapshot. Back or close leaves your current source unchanged.

The desktop app can find existing Garmin, Oura, WHOOP and Polar helper files on this computer. The optional helper setup below is for advanced users who want to run their own exporter. A manual import never starts a background sync. Use the refresh button in **Source** to check a linked file immediately.

- **Customize** lets you pin one to six metrics, change their order, choose a pose and set distance units. The Home editor can hide either the figure or the readings.
- **All readings** shows the values and measurement dates. Use the plus and check buttons to change what you see on Home. A dash means no reading. Daily summaries only carry dates. The figure's breathing is decorative and does not measure your breathing or heart rate.

## Keep a manual log and optional history

Open **Personal → Log reading** to enter a dated value. **Import CSV** accepts up to 366 daily rows using a date column and supported metric keys. Review changes, then choose **Merge into manual log**. **Show manual readings on Twin** makes those values available to the card. The manual log is separate from the connected tracker.

**Keep tracker history on this device** records dated measurements from future snapshot updates. History keeps the latest value for each metric per recorded date. In **Personal → Privacy**, choose 7, 30, 90 or 366 dates. Shortening an existing history asks before dropping older dates. The latest snapshot has its own measurement timestamps. This does not fetch older data from your watch. Switching provider or disconnecting clears the tracker history. Use **Turn off and clear tracker history** to keep just the current snapshot.

A Personal CSV export is unencrypted. Portable backups exclude readings by default. Choose to include them only when moving to another trusted device. A linked file handle needs to be selected again. Local readings stay in this browser or desktop profile, including when you access a dashboard through a private preview.

### Reading dates and privacy

In the review step, **Save only selected metrics** retains just the numbered metrics on this device. The same selection applies to future reads from a linked file. Earlier records remain in your personal history. To narrow that history too, clear it first. To change the selection later, choose the source again. Pin order on Home has no effect on access.

**Saved** is the time Atlas accepted the snapshot. Open the **Reading times** info button or **All readings** to see measurement dates from the source. A daily summary may only have a date. Refresh checks an existing file. It never requests a new sensor sample. In **Personal** you can suspend automatic file checks without changing other integrations. The exporter and phone have their own permissions and schedules.

Use **Personal → Privacy → Remove all readings on this device** to remove the current workspace’s file link, latest values, histories and manual log, and to turn off personal insights. This has no effect on original files, provider permissions, exporter processes or backups.

## Choose a source

| Device | How to connect | What to expect |
| --- | --- | --- |
| Garmin | Select an existing Atlas collector snapshot or use the Android companion with [Garmin sharing enabled](https://support.garmin.com/lv-LV/?faq=JToBEy0jfe6pIygark2Ui5). Body Battery and stress require Garmin data files or the optional helper below. You can also import Garmin Connect daily summary, sleep DTO and Body Battery JSON files together. | Sleep, Body Battery, daily stress and resting heart rate by default when available. Choose additional readings like steps and sleep stages. |
| Apple Watch | In the [Health app](https://support.apple.com/en-ca/guide/iphone/iph5ede58c3d/27/ios/27) open your profile, export all health data, unzip it locally and import `export.xml`. For a regularly updated file, link [Health Auto Export](https://help.healthyapps.dev/en/health-auto-export/export-format/health-metrics/) JSON with daily summaries enabled. | The XML reader streams records, merges overlapping sleep intervals in noon-to-noon nights, and uses the highest daily total from one source for steps, walking distance and active energy. Results can differ from Apple's own deduplication. Use the JSON option for large recurring exports. |
| Galaxy Watch, Fitbit, Pixel Watch, other Android devices | Enable your vendor app's sharing with Health Connect, then use the optional Android companion below. Fitbit main sleep JSON, daily steps time series and resting heart rate JSON are also supported. | Health Connect aggregates permitted apps. The source selector cannot isolate a particular watch. Manage data sources on the phone. |
| Oura | Import Oura v2 sleep, daily sleep, activity, SpO₂ or readiness responses in JSON. | Readiness, sleep, overnight HRV, activity and blood oxygen when present. |
| WHOOP | Import `physiological_cycles.csv`, `sleeps.csv`, or v2 recovery, cycle and sleep responses in JSON. | Recovery, strain, HRV and sleep stages. Choose the CSV files together. |
| Polar | Import AccessLink sleep or daily activity JSON. | Sleep stages, sleep score, activity and steps. |
| Other | Select **Other tracker** for the CSV or snapshot format below. | Only fields explicitly supplied by your source are displayed. |

Imports read local files. They do not authorize a watch account. Atlas has no vendor OAuth service. Where **Link a file** is available, grant read access to one file updated by a trusted exporter. Automatic mode checks the file at most every five minutes while the card is visible. Slow mode uses 25 minutes. Manual mode waits for you. If your browser withdraws permission, press refresh or link it again. A new filename requires a new link. Importing once never schedules another read. Keep JSON and CSV files under 16 MiB each.

## Garmin Connect helper

The desktop **Find local Garmin data** button reads `~/.atlas-wearable/latest.json` or, if absent, the existing `~/.local/state/atlas-garmin/latest.json`. It stays with the same source after connection. In the browser use **Link a file** to select the same file. If you have a collector already, use it and skip the steps below.

The optional Python helper uses the [unofficial garminconnect client](https://pypi.org/project/garminconnect/0.3.17/). It reads from Garmin Connect every 30 minutes while running. The watch continues to sync with your phone as usual. Garmin service changes can interrupt this integration. The [official Garmin Health API](https://developer.garmin.com/gc-developer-program/enterprise/health-api/) requires separate approval.

With Python 3.12 in the source directory, run the following in a personal account. Replace `.venv/bin/python` with `.venv\Scripts\python.exe` on Windows.

```sh
python -m venv .venv
.venv/bin/python -m pip install garminconnect==0.3.17
.venv/bin/python garmin-sync.py
```

Sign in at the terminal and enter a verification code if requested. Never share credentials or upload session files. The helper uses your home directory and stores a reusable session under `.atlas-wearable/session`. Credentials are entered interactively. Use `--once` to refresh just once. Keep the helper open for automatic updates. After quitting it, run `garmin-sync.py --forget` to remove its snapshot and local session. Separately disconnect the widget. The helper leaves any existing Atlas collector untouched.

## Account and phone requirements

Atlas uses the local data routes above. The links below explain provider requirements for someone planning a connection. Opening a provider site is optional.

- Garmin Connect must first receive the device sync. The [Garmin Health API](https://developer.garmin.com/gc-developer-program/enterprise/health-api/) requires separate approval. [Garmin’s Health Connect guide](https://support.garmin.com/lv-LV/?faq=JToBEy0jfe6pIygark2Ui5) describes Android sharing. Garmin-specific fields can be missing on that route.
- The [iPhone export](https://support.apple.com/en-ca/guide/iphone/iph5ede58c3d/27/ios/27) works offline after transfer. Ongoing [HealthKit access](https://developer.apple.com/documentation/healthkit/authorizing-access-to-health-data) requires an Apple application with permission by type. Atlas has no native iPhone reader.
- For [Galaxy Watch](https://developer.samsung.com/health/health-connect-faq.html) or a [Fitbit or Pixel Watch](https://support.google.com/googlehealth/answer/14506680?hl=en), allow the watch app to write to Health Connect first. The Atlas Android companion then needs permission to read the selected types. A direct [Google Health integration](https://developers.google.com/health/about) would require a separately authorized API client.
- Cloud reads require provider authorization. Review [Oura OAuth](https://cloud.ouraring.com/docs/authentication), [WHOOP OAuth](https://developer.whoop.com/docs/developing/oauth/) or [Polar user registration](https://www.polar.com/accesslink-api/) before configuring a helper. An exported file alone grants no cloud access.

## Optional API sync for developers

If you already have an authorized OAuth access token, the Node.js 22 helper can fetch snapshots for [Oura](https://cloud.ouraring.com/docs/), [WHOOP](https://developer.whoop.com/api/) or [Polar AccessLink](https://www.polar.com/accesslink-api/). Configure your provider application for the required read scopes and authorize your account. Use a secret manager to provide the corresponding environment variable only to the helper process.

| Provider | Environment variable | Read access |
| --- | --- | --- |
| Oura | `ATLAS_OURA_TOKEN` | Daily scores, activity and sleep |
| WHOOP | `ATLAS_WHOOP_TOKEN` | Recovery, cycle and sleep |
| Polar | `ATLAS_POLAR_TOKEN` | Registered user's sleep and daily activity |

After the app build, run `node dist/wearable-sync.mjs oura --watch`, replacing `oura` with `whoop` or `polar` as appropriate. Omit `--watch` for one read. In the widget choose that provider and link the corresponding JSON file under `~/.atlas-wearable/`. The helper polls every 30 minutes while open. It doesn't store, issue or renew tokens. If authentication expires or the provider reports a rate limit, the process exits. Stop the helper, disconnect the card and remove its JSON file to clear the local copy. Revoke authorization in the provider's account settings.

## Android companion preview

Android 14 or newer with [Health Connect](https://developer.android.com/health-and-fitness/health-connect/get-started) is required. Atlas Health requests read access for your selections. The companion has no internet permission. It writes one unencrypted JSON file where you choose. This file contains totals, the phone’s local date, the query cutoff with UTC offset, and an indication if any totals were missing. It omits sample records, app names and device identifiers.

1. With JDK 17+, Android SDK 36, Build Tools 36.0.0 and zip installed, set ANDROID_HOME and run `bash android/build.sh`. This creates a locally test-signed APK with a throwaway key. The test APK is separate from the desktop installers. A new build has a different signature.
2. Let your watch app share with Health Connect. Open **Atlas Health** and review **Privacy and data use**. Select readings and tap **Export selected readings**. If you grant only some permissions, check the remaining choices and tap Export again. **Manage Health Connect access** opens Android’s permission controls. You can export available readings if a source has no totals yet.
3. Optional automatic updates require [background access](https://developer.android.com/reference/android/health/connect/HealthPermissions#READ_HEALTH_DATA_IN_BACKGROUND) on a compatible device. Select **Keep this file updated** before exporting. If you decline, tap Export again for a one-time file. Android can delay the requested 30-minute schedule to save battery.
4. Choose a private location. For one import, transfer the file to the computer. For updates, use a folder that syncs to your computer and choose **Link a file** in Atlas. A folder provider may upload an unencrypted copy. If it cannot keep a write grant, Atlas Health saves once. If you move or delete the file, [Android may revoke access](https://developer.android.com/training/data-storage/shared/documents-files#persist-permissions). Stop updates, export again and link the new file.
5. On the computer, choose **Health Connect** or the relevant wearable, select one companion file and review the totals. A first import from the updated companion defaults to saving only numbered readings. Clear **Save only selected metrics** if you also want to keep the others. Open **Reading times** for the phone cutoff and any missing totals.
6. To change permissions or metrics, tap **Stop automatic updates** and export again. Stopping cancels the scheduled job and releases the saved write grant. Disconnect the file in Atlas separately. Delete any unneeded copies in the original folder, synced folders and backups.

### Reading the phone totals

Health Connect supplies [aggregates from permitted sources](https://developer.android.com/health-and-fitness/health-connect/aggregate-data). Check the Activity and Sleep app priorities on your phone if you use several trackers. Steps can include the phone’s [own count](https://developer.android.com/health-and-fitness/health-connect/read-data). Pulse summaries can include several sources.

**Through** identifies the end of the phone’s query. The watch may have synced earlier. Sleep covers the preceding 24 elapsed hours, which can include naps or parts of two nights. Activity, average resting pulse, and minimum and maximum pulse start at midnight in the phone’s time zone, including on days the clock changes. The date stays with the phone when the computer is in another time zone. **Saved** records when Atlas accepted the file.

Blank readings mean unavailable. A measured zero stays zero. Automatic export keeps the last file on a failed read or an empty result. A successful partial read can replace it with a smaller set. Atlas keeps the last accepted snapshot if the new copy is incomplete, older, or lacks all the metrics you elected to save. A linked file older than 90 minutes carries a reminder in its details. Check the phone, clock settings and folder sync. To deliberately use an earlier export, choose it again in **Source**.

Older companion files still import with their original dates. They lack the cutoff needed to compare updates within a day. The cutoff stays on the importing device. A restored portable backup retains the selected readings and dates if you included them, and requires a fresh link for updates.

## Bring another device

Use a simple comma-separated file with ISO dates, a header and one row per day. Use numbers without grouping or embedded commas.

```csv
date,sleepMinutes,steps,restingHeartRate,distanceMeters,activeCalories
2026-10-12,448,7430,56,5300,388
```

Or provide a JSON object with a `readings` array. Use the metric keys and units defined in `src/shared/wearables.ts` in the source archive and an optional ISO timestamp with offset.

```json
{"readings":[{"metric":"steps","value":7430,"calendarDate":"2026-10-12","observedAt":"2026-10-12T16:30:00Z"}]}
```

The Home snapshot shows the most recent valid reading per metric. The source selector identifies how to interpret the file. Atlas never converts one brand's proprietary score into another.

## Privacy

The widget keeps the latest values, dates, source, display preferences and any linked file handle in local IndexedDB per workspace. Health readings are excluded from server layouts, templates and shared preferences. These records are unencrypted. Use a private browser profile and protect your device and backups. **Disconnect** removes the widget's snapshot and file link. Hiding the widget preserves them. Disconnecting does not revoke a provider session, stop a separate exporter, erase backups or delete files. A cloud-synced folder can upload the original export. To clear readings previously saved to local recovery points, use [Manage saved readings](recovery.md#remove-saved-readings) in Settings. Never send raw health files with bug reports.
