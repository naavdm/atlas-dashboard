# Backups and recovery

Back up each workspace you want to keep. Choose a local point for fast rollback and an encrypted file for a separate computer. Test the file before relying on it. Atlas does not send copies to a cloud drive or schedule uploads.

## If setup was interrupted

On first launch Atlas saves an empty starter before opening your workspace. If the disk fills up, check free space and folder access, then retry. Once a workspace is registered, **Open Home** on the **Finish opening Home** screen can finish activating that exact starter. Atlas never selects a different workspace by scanning folders. A pending layout that has no workspace identity cannot open or overwrite your data.

## Before an upgrade

1. Save open edits. Stop running timers and record their time. In **Settings → Backup and recovery**, select **Back up here** and give the point a name. Select **Verify** on the saved point.
2. For a copy off the computer, choose **Export**. Choose a unique password of at least ten characters. Store the password separately. Atlas cannot reset it. Keep the encrypted file in a private location and check that the download finished.
3. Close all copies of Atlas. Make a separate copy of the complete app profile or data folder. Keep the matching old app installer until you have checked the new version. See [data locations](../README.md#data-and-privacy).

## Install over an earlier version

Use the same OS user, installer family and profile. Rerun the Windows installer or upgrade the Linux package with the same package manager. For the browser edition, extract the new application into its own directory, stop the old launcher and start the new one on the same host and port. Use the same browser profile. Relaunch with the same reader options. Never put program files in the workspace folder.

A desktop profile includes the entire **Atlas Dashboard** folder one level above `workspace`. A browser user needs the launcher’s data folder and the original browser profile. Keep the independent, closed copy from the steps above. It covers items the automatic copy cannot include, such as saved device preferences and the assistant’s files.

Before the first open of an existing profile, this version makes a local byte-for-byte copy of the workspace index, catalog and known dashboard stores in all workspace folders, including archived ones and pending linked edits. It flushes and checks the files against their SHA-256 values before opening, repairing or updating records. The version marker `atlas-release.json` prevents repeated copies on restart. A fresh setup has nothing to copy.

Find **Settings → Storage → Verified upgrade copy**. Use **Inspect storage** to check it again. The copy is under `upgrade-saves/<installed-version>/profile` inside the [workspace data folder](../README.md#data-and-privacy). Keep the adjacent `manifest.json` with it. File verification confirms the bytes survived copying. A file that was already damaged may still require an older working backup.

- This copy is **unencrypted**. It can include subscription URLs and saved connection settings. Keep it private. Later removal of a source does not erase it from older copies.
- It excludes the OS vault, browser and app preferences, local readings, quota history, other recovery points, assistant files, user-selected folders and external records. Device-only information stays in the same profile. Keep a separate [assistant history backup](agent-feeds.md#back-up-and-restore-private-atlas-history).
- If Atlas pauses before opening, close every instance, check free space, folder permissions and version, and retry. Keep the original folder, the version marker and any recovery copies intact. A previously interrupted save can resume only when the verified copy still matches the source. Never combine versions by hand.
- Reopen other tabs after the upgrade. Copy unsaved drafts first. An outdated tab cannot save over the new version. Check your selected workspace, layout, task counts, project dates and source status. Manual connections need a refresh after startup. Session-only credentials need a new sign-in.

## Roll back safely

1. Save a separate encrypted export of new work where possible. Close the app, launcher and related tabs. Make a separate private copy of the entire current profile. Keep both versions.
2. Prefer restoring the **complete closed profile** saved before installing. Move the newer profile aside first. Reinstall the matching earlier version with the same OS user. On Linux, select the earlier package explicitly. Do not start it on the newer profile.
3. If only the verified upgrade copy is available, copy its **profile folder contents** into a new, empty workspace data folder at the original location. The folder should contain `workspace.json` and the matching workspace directories directly. Keep the folder private to your OS account. On Linux the launcher expects mode 700. Never overlay these files on newer records.
4. Open the previous version and check the active workspace, project links and settings. Reconnect any sources whose permissions expired. This fallback only restores dashboard files from the time of the upgrade. Use the separately saved profile for device or assistant data. To resume the candidate, close the old version and switch back to the untouched newer profile.

## Which data moves

| Data | Recovery point | Encrypted file |
| --- | --- | --- |
| Saved layouts, local tasks, projects, goals, events, routines, notes and usage entries | Included | Included |
| Preferences, Quick note and Digital Twin setup | Stored separately in the current device profile when available | Included from the exporting device |
| Personal readings and recorded history | Only if selected and saved in the current device profile | Only if selected |
| Local reader configurations, stored connection information and private calendar subscriptions | Included in local files | Excluded |
| Session-only passwords and tokens, external file handles and temporary provider results | Excluded | Excluded |
| Atlas assistant conversations, call transcripts, decisions and images | Excluded | Excluded |
| Other workspaces and earlier recovery points | Excluded | Excluded |

To move your assistant history, also save a [private history backup](agent-feeds.md#back-up-and-restore-private-atlas-history) on the host. Restore the Dashboard workspace first, then choose which personal or project conversations to bring back. This separate file cannot restore jobs, device permissions or provider settings.

Device-only state such as live timers, quota history, unsaved edits and browser file permissions does not move with an encrypted file. The portable archive includes your personal text, including copied tasks and anything you wrote into a note. Review this before transferring it. Do not share workspace backups as design templates.

Local points are **unencrypted** and may include private URLs and operating-system-encrypted credentials. Verification checks both the saved bytes and the formats Atlas needs to open. It does not sign in, contact a provider or test credentials. Device settings are kept separately in that browser or desktop profile. Clearing browser data can remove them. Saved credentials can depend on the original user and operating system. Reconnect any sources that need access.

## Remove saved readings

Choose **Settings → Backup and recovery → Manage saved readings**. This checks only this workspace’s recovery points on the current device. Select a point or all listed points with readings, review the count and confirm. Only the saved readings and their history are removed. Atlas keeps the device preferences, Quick note and workspace files. This is separate from clearing current readings in Personal Status. Manage exported files, other devices and any original sources separately.

## Restore a workspace

For local copies, **Connections and calendars** works the same at startup and in Settings. Changing this choice clears your confirmation. The original recovery point remains intact.

- **Restore paused** is the default. Saved integration settings return with readers off. Calendar subscriptions are hidden so they cannot refresh automatically. A file imported from disk keeps its previous visibility. Review each connection and calendar before switching it back on.
- **Without saved sources** leaves out the connection store and all calendar feeds, including imported calendar files. Local events, tasks, user-entered records and projects stay. Use this option if the optional stores cannot open. Atlas checks every file it uses. This choice cannot repair damaged core records.
- **Resume saved settings** can restart previously scheduled reads, including subscriptions you later disconnected. Only choose it if you still trust those sources and want them to run. Session-only credentials and previously linked files need fresh permission.

Personal readings require a separate choice when saving and when restoring. If a local point or file includes readings, select **Import personal readings and history on this device** to bring them back. Leave it unchecked to restore only the Digital Twin’s display preferences. This also applies during startup recovery. Removing readings from a workspace or declining to restore them leaves existing backups intact.

1. On a new local installation, choose **Restore backup** during setup. If you already have a workspace, save your work, close other tabs and use **Settings → Backup and recovery**. Choose **Restore** for a local point, or **Import** to open an encrypted file.
2. For a file, choose the `.atlas` archive, enter its password and select **Check file**. Review the name, date and record counts. Checking the password and format happens on your device. You can cancel here without making changes. Keep the original file until you are satisfied with the result.
3. With an existing workspace, **Keep both workspaces** opens a separate copy. Pick a unique name. The previous workspace remains in Settings, with its own local points, connections and device data. To use the archive in place of the active workspace, explicitly select **Restore over this workspace**. That flow keeps the previous recovery history. Both options save a recovery point of the current workspace first.
4. Confirm the switch and select **Restore workspace**. Atlas checks the records and opens the result in a new directory. Older tabs must reload. Check the active workspace, layouts, task counts, project dates and settings. Reconnect private sources and file links as needed. Opt in again to desktop notifications and personal insights if wanted.

An encrypted export uses a fresh salt and nonce, PBKDF2-SHA-256 with 600,000 iterations and AES-256-GCM. The size limit is 93 MiB. A forgotten password has no recovery mechanism. Restore only files from a trusted source.

## If Atlas cannot start

Keep the original profile. First check available disk space, access to the data folder and whether another instance is open. Try again. If Atlas offers recovery, use a verified local point or an encrypted file. Atlas opens a new copy and retains the original files. When the saved workspace identity cannot be established, Atlas cannot safely match a local point. Use a known encrypted backup if offered. If access itself is blocked, correct the access issue before continuing.

If no valid copy is available, make a private copy of the entire data directory before investigating. Do not clear the browser profile or delete the workspace index to force setup.
