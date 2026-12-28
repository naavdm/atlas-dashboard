# Connect your tools

Atlas works with native records alone. Add each source deliberately in **Integrations**. Choose a provider, give it a recognizable name and supply only the requested identifier or credentials. Start with **Manual** refresh. Save, check the connection, then inspect the last successful time, coverage warnings and returned data. You can have up to 40 connections per workspace.

## Finding a connection

The search at the top matches both available tools and saved connection names. Try a device such as **Pixel Watch**, a metric such as **Body Battery**, or a format such as **.ics**. A specific watch opens the instructions for that device. **Personal** finds wearable settings, **AI** includes both subscription limits and measured usage, and **Files** includes the manual paths for calendars, health, time, tasks, usage, reports and notes. Clear the filters to see all sources, review pending suggestions or check for installed tools. Search runs locally and never triggers discovery, sign-in or a connection test.

## Check your first reading

1. Open **Integrations** and search by tool or capability. **Recommended** includes Codex, Claude Code, Hermes, OpenClaw, GitHub, Todoist, Google Calendar and Outlook. The card explains the connection method. Local files, cloud accounts and subscriptions use different setup steps.
2. On your installed dashboard you can also choose **Find local tools**. This checks for standard Codex, Claude, Hermes and OpenClaw directories on the computer running Atlas. It does not list files, open conversations, execute commands or sign you in. A folder match only suggests where to start.
3. Review the data and access required. Choose **Connect and check** to save the settings and try a real read. **Read verified** means the reader returned a valid result. An empty result can be valid. Check the coverage, dates and account before relying on its contents. Subscription limits and session usage need separate checks. See [Quota](quota.md).
4. Filter by **Needs attention** to find missing access, interrupted checks and sources waiting for a refresh. **Refresh overdue** means two scheduled intervals elapsed without a successful reading. Manual and paused sources have no scheduled refresh deadline. Older readings can stay visible as history. Atlas stops treating schedules, agent activity and linked fields as current after a day, even on manual refresh.

## Review saved connections

In **Integrations → Your connections → Review connections**, start with the rows needing attention. Atlas shows the source, last successful read this session, failed attempt if any, provider wait and next action. **Check** requests one read. **Reconnect** opens the access form. Paused sources stay paused. This review covers connections saved in Integrations. Device quota history, personal file imports and calendar subscriptions are managed in their own panels.

An incomplete calendar can block scheduling even if the account is connected. Check the calendar before reserving time. An agent can also keep supplying an old snapshot successfully. Update the source file first. A successful read does not prove that the source holds any data or that a task was completed.

## Refresh, privacy and removal

- If another tab changes a connection while you edit it, Atlas keeps the draft open and protects the newer settings. Choose **Discard draft and reload** to review them before making further changes. This also applies when someone replaces the sign-in under the same name or restarts Atlas. Ordinary refreshes and automatic token renewal leave the draft usable.
- Choose **Manual**, 5, 15 or 60 minutes under **Refresh while open**. The device’s manual refresh setting takes precedence over automatic polling. You can refresh an individual source or pause it. Atlas does not install a background synchronization service.
- A failed refresh can leave an older snapshot on screen. Check **Refresh delayed**, the last successful time and any partial result warnings. **Reconnect** means the reader needs access again. Open the source and use **Change access** to replace credentials. An empty list can also mean the token cannot see that project, the selected list is empty or the source returned only part of its history.
- If a provider asks Atlas to wait, a retry time appears. Both scheduled and manual checks respect it. Atlas saves the retry time locally, so pausing, relinking or restarting this connection cannot trigger an early request. You can replace credentials during the wait. An ordinary rejected token can be replaced immediately. Atlas understands [Retry-After](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After) and [GitHub rate-limit resets](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api). It uses a one-minute fallback when the provider returns HTTP 429 without timing information and caps the wait at 24 hours. Choose a longer interval if it happens often.
- Use **Change access** to switch accounts or replace a token. Review the new account and its permissions before saving. For unrelated accounts, keeping separate named connections avoids mixing previously copied work.
- API keys and tokens stay in the local server session by default. Closing just a browser tab leaves that server running. If the desktop offers secure storage, you can explicitly opt into retaining supported credentials. Local HTTP readers that require a key are session-only. Use an account with the smallest available permissions and keep its credentials out of dashboard labels, links, notes and diagnostics.
- The active connection file contains labels, targets, options, provider retry times, optional history and any encrypted credential material. External snapshots are short-lived. **Disconnect** removes the active connection and its saved credentials. Also revoke access at the provider if no longer needed. Removing a connection does not delete copied tasks, locally accepted progress, prior exports or local recovery points. Clear retained history before exporting sensitive data.
- The isolated preview deliberately blocks readers of host files, saved credentials and private accounts. Connect these in your own installed copy. A provider appearing in the list does not mean you have connected it. The list describes implemented readers. Your installation and the provider’s access policy determine what you can read.

## Tasks, repositories and calendars

**Repository activity** combines up to eight recent commits for each GitHub or verified GitLab project and ten for each Bitbucket repository. The seven-day view uses UTC days and excludes commits without a usable date. These are bounded samples. **Partial read** means the reader skipped data or could not access part of the repository. A past failed build stays in build history and has no bearing on the connection status.

### GitLab project tracking

1. In **Integrations → GitLab**, enter the GitLab.com repository URL or a path such as `group/subgroup/project`. Public projects can work without a token. For private projects use a [read-only token](https://docs.gitlab.com/user/profile/personal_access_tokens/) with `read_api` and access to that project. Atlas uses GET requests only. Self-managed servers are outside this connector’s scope.
2. The default checks up to 50 recently updated open [issues](https://docs.gitlab.com/api/issues/) and 25 open [merge requests](https://docs.gitlab.com/api/merge_requests/). Existing connections keep this behavior. To add development activity, select **Verify project and show recent commits**. Atlas checks the [project ID](https://docs.gitlab.com/api/projects/) against its saved fingerprint, then reads up to eight [default-branch commits](https://docs.gitlab.com/api/commits/). Only the short hash, commit link and UTC date appear. The adapter discards commit messages, authors and email addresses.
3. Optional **Count visible milestone issues** adds up to five reads per refresh. Leave the field blank for all milestones with visible issues, or enter one exact title to narrow the results. The title goes to GitLab as a query filter. Leave credentials out of this field. GitLab reserves `Any` and `None`.
4. Save, then open **Projects → Import project** and choose the verified repository or [choose a milestone](tracking.md#track-a-gitlab-milestone) in the editor. If a link predates verification, use **More repositories and directories → Verify link** and save.

If GitLab reports a different project at the same path, Atlas stops reading that project. Confirm the path in GitLab. For an intended replacement, disconnect and add the connection again, then review the link and choose the new milestone in Projects. A token refresh cannot approve a replacement. A private repository can separately deny access to issues, commits or merge requests. Review the connection details before treating a partial read as the project’s activity.

### Access and task copies

When an existing GitHub, GitLab or Bitbucket connection needs credentials, enter a replacement token or explicitly choose **Switch to public access without a token**. Public access removes the saved sign-in for that source. To pause without replacing credentials, clear **Change access** and **Enable connection**, then save.

**Tasks → Connected** lets you review remote work. Copy a selection once or choose which supported fields to follow. A local change releases that field from updates. Task completion remains your decision. Optional completed-item review on Todoist and GitHub only offers a local completion for a matching, recently verified result. An item missing from a list is never proof it was completed. Recurring dates, blocked tasks and your previously completed work receive additional safeguards.

**Review an older task link**

Atlas uses a fingerprint of the GitHub issue or pull request ID in addition to the repository and number. A new item at the same address cannot update a previously verified copy. Agent suggestions use the feed name, agent, item ID and project snapshot when supplied.

Older copies keep their local content. To resume updates, refresh the source, then open the local task or choose **Review earlier link** in **Tasks → Connected**. Check the source, original item and title. Choose **Link this exact item when I save**, select matching fields and save. If the item changed, Atlas asks you to review again. If it is unrelated, leave it unlinked and copy the new item separately. A verified link to a different item cannot be reassigned this way.

An access rejection during any part of the read ends that check. Atlas tries supported sign-in renewal first. If access remains rejected, use **Reconnect**. A missing optional permission may still leave a partial reading. Check the listed warnings.

**Finishing a Todoist task**

1. Connect Todoist and copy the task from **Tasks → Connected**. Checking a task on Home completes only the copy in Atlas. No request goes to Todoist when you check the box.
2. In **Tasks → Connected → Done in Atlas**, choose **Review**. This refreshes the existing read-only connection. Compare the local and Todoist names, connection and project before leaving Atlas. The link expires after one minute or when the source changes.
3. **Open task in Todoist** opens the specific task in a new tab. Use the same account and decide there whether to complete it. A link contains only the Todoist task ID. Atlas sends no title, description or completion instruction.
4. To verify the result, enable **Check recent completions** in the connection settings. Return to the review and choose **Check completion**. Atlas checks up to 250 recent completion records over 30 days. It shows a completion time only for a matching, verified result. An absent, unavailable or changed task remains unconfirmed. Your local copy stays complete.

The handoff supports new, verified copies of ordinary, private, nonrecurring tasks without subtasks. It stores a connection ID and comparison hashes with the local copy. Older copies, incomplete reads, shared work and tasks that changed account, project, section, parent or version need direct review inside Todoist. Choose a recognizable connection name so you can check the account before following a link.

The [Todoist API](https://developer.todoist.com/api/v1/) allows a task to change between checking it and closing it. Closing may also finish subtasks or advance recurring work. Atlas keeps the final decision in Todoist and requests no additional write access.

| Reader | What to provide and expect |
| --- | --- |
| [GitHub](https://github.com/settings/personal-access-tokens) | `owner/repository`. Public access works within service limits. For private access, use a fine-grained read-only token limited to that repository. Results can include issues, pull requests, milestones, commits, releases and Actions. Missing access to an optional endpoint can give a partial result. |
| [GitLab](https://docs.gitlab.com/user/profile/personal_access_tokens/) | GitLab.com group and project path. For a private project use `read_api`. [GitLab project tracking](#gitlab-project-tracking) adds optional project verification, recent commits and visible milestone issue counts to the open issues and merge requests. |
| [Bitbucket Cloud](https://developer.atlassian.com/cloud/bitbucket/rest/intro/) | Workspace and repository, optionally a bearer token permitting repository and pull request reads. Open pull requests and commits. |
| [Todoist](https://developer.todoist.com/api/v1/) | Personal API token. Active tasks and project names, with dates, priorities, labels and estimates where available. Optional review of recently completed work is bounded. |
| [Google Tasks](https://developers.google.com/workspace/tasks/auth) | Google sign-in or a delegated access token with `tasks.readonly`. Reads task lists. |
| [Microsoft To Do](https://learn.microsoft.com/en-us/graph/api/todotasklist-list-tasks) | Delegated `Tasks.Read`. Lists, titles, due dates and importance. See Microsoft sign-in below. |
| [Linear](https://linear.app/developers/graphql) | A personal read key for the relevant teams. Assigned issues and project deadlines. |
| [ClickUp](https://developer.clickup.com/docs/authentication) and [Asana](https://developers.asana.com/docs/personal-access-token) | Personal token and numeric list ID for ClickUp or project ID for Asana. |
| [Trello](https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization/) | Own app key, a read token and board ID or short code. Excludes closed and due-complete cards. |
| [Jira Cloud](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/) | Cloud ID and delegated bearer token with `read:jira-work`. Active assigned work. |
| [Notion](https://developers.notion.com/reference/query-a-data-source) | Internal token with read content access and a shared data source ID. Date and completed property names are case-sensitive. |
| [Google Calendar](https://developers.google.com/workspace/calendar/api/auth) | Google sign-in or a delegated token with `calendar.events.readonly` for your primary calendar or a calendar ID. Choose from list adds `calendar.calendarlist.readonly`. |
| [Outlook Calendar](https://learn.microsoft.com/en-us/graph/api/calendar-list-calendarview) | Delegated `Calendars.ReadBasic` for primary or selected calendar events. See Microsoft sign-in below. |

### Choose a calendar connection

Select **Google Calendar** or **Outlook Calendar** in the guide or Integration Center. Simply opening the chooser makes no requests to your calendar provider.

| Method | When to use it | How it stays current |
| --- | --- | --- |
| **Import an .ics file** | Start with a file you exported locally. No registration or link is needed. | Choose **Calendar settings → Edit → Update from a new file**. Atlas checks the new file before replacing your existing calendar. |
| **Subscribe with a link** | Use an existing read-only link that you trust. Atlas stores the link locally without encryption. Anyone with the link may see events. | Refresh from Calendar or let Atlas check while open according to device preferences. |
| **Google sign-in** or **Microsoft sign-in** | Use your own registered app and approve read access. Google needs a desktop client file and a browser on the same computer. Microsoft uses a public client ID with device sign-in enabled. | The local server can renew access. Only choose **Remember with OS encryption** on a trusted device if available. |
| **Use an access token** | Advanced option if you already have delegated access. Never enter your account password. | Replace an expired token in the connection settings. |

**Other ways to connect** returns to the chooser and clears the unfinished sign-in or token. Use **Manage calendars** for other sources, including calendar exports from Apple Calendar and [Nextcloud](https://docs.nextcloud.com/server/stable/user_manual/en/groupware/calendar.html). CalDAV servers can supply exported .ics files. Atlas does not sign in using CalDAV. Avoid making a calendar public just to connect it. Connect each calendar once to avoid duplicate events. A calendar file or link does not authorize a Google or Microsoft account. On a private test preview use synthetic files only.

Direct cloud calendars and subscriptions are read-only. You can manage local events, recurrence exceptions and tasks without connecting a calendar. Keep exported schedules private.

#### Bring in a calendar export

If you received a ZIP archive, extract it on your computer first. Import one .ics file per calendar. Choose a distinct name and color for each. You can keep six file or link calendars in total. Each source can be up to 2 MB and show up to 2,000 events in the window from two days ago to 35 days ahead.

A file is a snapshot. Refreshing expands its recurring events again. To pick up edits in the original calendar, import a new export with **Edit → Update from a new file**. For a changed URL use **Edit → Change subscription link**. A rejected update leaves your current source and events in place. If **Refresh delayed** appears, verify any suggested openings against the original calendar.

Atlas uses the event’s time zone for [recurring appointments](https://datatracker.ietf.org/doc/html/rfc5545#section-3.8.5.3). A two-hour appointment still takes two hours when the clock changes. The same time tomorrow can be 23 or 25 hours away. [This and future](https://datatracker.ietf.org/doc/html/rfc5545#section-3.8.4.4) changes work within one time zone. If Atlas can’t determine the times for a series, try a fresh export with time zone information. For a schedule that changes zones or repeats on a new pattern partway through, export the two parts as separate series.

#### Recover a calendar subscription

Open **Calendar settings** from Home or Calendar. If a link fails, Atlas keeps the last saved events and marks them as potentially out of date. **Last success** is the last usable snapshot. **Last attempt** is the most recent check. Both dates use your workspace time zone. Check the original calendar before booking time.

- If the app denies access or the link opens a web page, copy a new private ICS subscription link from the calendar app. Choose **Change link** or **Edit → Change subscription link**. Atlas checks it before replacing the old one. Your calendar name, color and visibility stay in place unless you change them. Keep links private.
- If the computer running Atlas is offline, reconnect and use the calendar’s refresh button. For an invalid or oversized calendar, try a smaller export or a fresh subscription. An empty but valid update can clear old events.
- If the service asks Atlas to wait, **Try again after** shows the earliest manual retry. Refreshing everything still checks other eligible calendars. Automatic checks follow your refresh preferences and can run later. Waiting periods for connected links survive a restart. Atlas keeps only a temporary fingerprint and wait time for a rejected link in the running service.

Subscription recovery applies to links. For a calendar connected through account sign-in, use **Manage** in Calendar settings.

#### Select a calendar with an account

1. Choose account sign-in or an access token. Choose **Primary** for the calendar of the account you sign in with. Each provider supports one primary connection in this workspace. To connect another calendar, select **Add calendar** on the existing connection. Each calendar has its own access, name, color and refresh settings.
2. With Google, **Calendar ID** uses only [event access](https://developers.google.com/workspace/calendar/api/v3/reference/events/list). In Google Calendar settings, select the calendar and copy its [Calendar ID](https://support.google.com/calendar/answer/44105?hl=en) under **Integrate calendar**. Use an ID ending in `@group.calendar.google.com`, `@group.v.calendar.google.com`, `@resource.calendar.google.com` or `@import.calendar.google.com`. Keep your secret iCal address private. For a shared calendar listed under an email address, use **Choose from list**.
3. **Choose from list** uses the [Microsoft calendar list](https://learn.microsoft.com/en-us/graph/api/user-list-calendars?view=graph-rest-1.0) with the same read permission or requests an additional [Google list permission](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list). Choose this option before signing in. Use the account that can read the calendar. After approval, choose **Load calendars**. Atlas requests names and identifiers for selection. It skips primary calendars, hidden Google calendars and entries missing readable identifiers. Up to 250 choices can be shown across four provider pages. Some shared calendars require additional provider access outside this workflow.
4. Choose one calendar, check the display name and review **Calendar display**. **Connect and check** saves the selection and reads its events. A connection with a pinned calendar can be relinked with the same account without loading a list again. A new list request, credential change or expired selection requires choosing again. If the provider replaces a calendar ID, connect the replacement separately.
5. In **Calendar settings** use the eye beside any connected calendar to show or hide it. Hidden calendars stay out of Home, Calendar and scheduling conflicts. Hiding keeps the configured refresh policy. Pause a connection to stop reading it.

### Availability and privacy

Atlas reads [Google transparency and status](https://developers.google.com/workspace/calendar/api/v3/reference/events), [Outlook availability and response](https://learn.microsoft.com/en-us/graph/api/resources/event?view=graph-rest-1.0), and [iCalendar transparency and tentative status](https://www.rfc-editor.org/rfc/rfc5545). An event marked free can remain visible without occupying planning time. Tentative events may still conflict with work. Declined invitations are excluded when Outlook reports that response or Google identifies the current attendee as declined. Google guest names and email addresses are omitted from the requested fields. Atlas also recognizes [Microsoft busy-status extensions](https://learn.microsoft.com/en-us/openspecs/exchange_server_protocols/ms-oxcical/cd68eae7-ed65-4dd3-8ea7-ad585c76c736).

The chosen calendar ID, display name and preferences stay in local connection settings. They may be visible to anyone with access to that folder or a copy of it. Account events stay in memory. Atlas excludes these connection settings and events from portable exports. The private calendar list is used only for selection. An unclaimed choice expires within eight minutes. The provider may retain the granted permission until you revoke it.

Imported iCalendar events marked private or confidential have their names and locations hidden from the parsed schedule. The original file can still contain private details. Protect your local storage, recovery points, calendar files and feed links.

### Google sign-in

Use the installed app or local Linux launcher on a trusted computer. Remote preview connections cannot sign in. You need a personal [Google Desktop app registration](https://developers.google.com/identity/protocols/oauth2/native-app) and permission to use the chosen API. An existing delegated access token also works if you prefer to handle renewals yourself.

1. Enable the Google Calendar, Tasks or Drive API in your Google Cloud project. Configure its OAuth consent screen and allow your user if the app is in testing. Download the OAuth client JSON for a **Desktop app**. A web client, service-account file and API key are different credentials. Keep this file private.
2. In **Integrations** choose **Google Calendar**, **Google Tasks** or **Google Drive**, then **Google sign-in**. Select the downloaded JSON and choose **Start Google sign-in**. Atlas uses the installed client ID and optional client secret. It ignores supplied endpoints.
3. Choose **Open Google sign-in**. Use a browser on the same computer. Confirm your app name and requested read permissions. Calendar list access is optional and appears only if you chose to load names. Atlas requests offline access for renewal. Google handles account login. Atlas uses PKCE and a temporary IPv4 [loopback callback](https://developers.google.com/identity/protocols/oauth2/resources/loopback-migration).
4. Return to Atlas when prompted. If you chose list access, select **Load calendars** and choose one. Then choose **Connect and check**. Before saving, choose **Remember with OS encryption** on supported desktops if you want access to survive a restart. Otherwise the server session keeps the grant in memory. Start a separate connection for each API.

A pending authorization expires after eight minutes. Cancel it in the dialog or close the editor. If a browser cannot return to Atlas, check that it is on the same computer and the local callback is permitted. If access expires, choose **Manage → Change access** and authorize again. A new approval can be required for a testing app, a revoked grant or a provider policy change. Disconnect in Atlas and remove access in your Google account to withdraw the grant completely.

### Microsoft sign-in

For interactive sign-in, supply the application ID of your own [public client registration](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-registration). Enable public client flows, choose compatible account types and add delegated read permission for the chosen reader. The app uses the [Microsoft device code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code) with offline access for renewal. Enter the code at Microsoft only after starting your own connection. Check the application name, account and permission request there. No client secret goes into Atlas. Expired codes require a new attempt. A revoked grant requires a new sign-in.

Atlas requests one service permission per reader, plus offline access for renewal. Microsoft may include [basic sign-in and profile permissions](https://learn.microsoft.com/en-us/entra/identity-platform/consent-types-developer) such as User.Read. Atlas checks returned permissions at sign-in and [renewal](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow#refresh-the-access-token). It rejects additional services and write permissions. If this happens, review the registration and use a separate client for this reader if needed. Atlas makes no extra profile request.

You can also supply a delegated access token. Manually pasted access tokens must be renewed outside Atlas when they expire. Atlas cannot verify their full permission set. Connecting one reader grants no automatic access to another reader.

Canceling Microsoft or Google sign-in stops an active code exchange. When you pause, disconnect or replace access, Atlas cancels the active remote refresh and stops requesting more pages with the old access. Requests that already reached the provider cannot be recalled. Disconnecting locally does not revoke permission at the provider or remove previously saved recovery points.

## Cloud storage

Start in **Integrations → Systems**. Storage readers default to manual refresh. They request totals only. They never list files, upload backups or check the contents of a folder. A provider can grant broader access than the single request uses, so review the requested scope first.

- **OneDrive** requires an existing Microsoft Graph drive ID and delegated `Files.Read` permission. Ask your administrator for the ID if you do not have it. A folder URL or sharing link cannot be used. Atlas requests only [quota](https://learn.microsoft.com/en-us/graph/api/resources/quota?view=graph-rest-1.0) by [drive ID](https://learn.microsoft.com/en-us/graph/api/drive-get?view=graph-rest-1.0). The default-drive lookup can provision a new drive, so Atlas avoids it. Personal totals can include storage used by other Microsoft services.
- **Google Drive** uses `drive.metadata.readonly`. That permission allows reading file metadata. Atlas requests just [storageQuota](https://developers.google.com/workspace/drive/api/reference/rest/v3/about) via [about.get](https://developers.google.com/workspace/drive/api/reference/rest/v3/about/get). The account total can include other services or a shared pool. Drive and trash usage, when available, are already included.
- **Dropbox** needs a user access token with `account_info.read`. Atlas calls the [get_space_usage](https://www.dropbox.com/developers/documentation/http/documentation#users-get_space_usage) read operation. Dropbox uses POST for this query. It has no body. Member use is shown separately from team capacity. Replace the token when it expires.

Use **Customize Home** to add **Cloud storage**. Choose **Summary only** for a compact layout. Unknown limits stay unavailable. Atlas displays decimal units, uses the provider’s remaining bytes when supplied and shows the most recent successful observation during a failed refresh. These values do not verify whether a backup ran.

## Time trackers

Choose **Integrations → Work**. Start with manual refresh. Each reader makes read-only requests when checked. A provider may grant more access than its reader uses. Never paste passwords or access tokens into a connection name, target or filter. Atlas checks common credential patterns in new names, targets and property names, and rejects copies of a submitted key in those fields. This check cannot recognize every private string.

| Reader | What to provide and expect |
| --- | --- |
| [Toggl Track](https://engineering.toggl.com/docs/track/api/time_entries/) | Provide your [personal API token](https://engineering.toggl.com/docs/authentication/). Atlas requests your entries starting in the last seven days and shows up to 500 completed intervals. Check [request limits](https://support.toggl.com/en-us/article/api-webhook-limits-85auc8/) before enabling repeated checks. |
| [Clockify](https://docs.clockify.me/) | Use a personal API key, the 24-character workspace ID and that workspace's API region. Atlas first [identifies the signed-in user](https://clockify.me/help/troubleshooting/how-to-find-userid-in-the-api), then requests the [first page of 200 entries](https://clockify.me/help/troubleshooting/how-to-retrieve-more-than-50-results-via-api) for that user and workspace over the last seven days. Only regular, completed intervals qualify. A check uses two requests. |
| [WakaTime](https://wakatime.com/developers/) | Use a personal API key or an existing OAuth access token with `read_summaries.projects` access. Atlas shows seven-day coding estimates and up to 100 project labels per day. The provider determines day boundaries. These estimates stay separate from confirmed work and billed time. |
| [RescueTime](https://www.rescuetime.com/developers) | Connect your own account with a [personal API key](https://help.rescuetime.com/article/464-getting-your-api-key). Each check reads one daily summary feed for the previous two weeks. The reader runs on demand. |

On **Time**, choose **Review intervals** for Toggl or Clockify. Review project names, select the intervals to keep and check the effect of overlapping time before importing. Exact project names can match automatically. You can also assign a project yourself. Running timers, inconsistent entries and intervals over 24 hours are excluded. Time records use stable identifiers derived from the provider, workspace and entry. Reconnecting and checking again skips existing imports. Imported entries stay in your local ledger after disconnection. Provider edits and deletions do not change them.

### RescueTime daily activity

1. In RescueTime, open **Account Settings → API**. Create a separate key for your personal Atlas install. The key can also access write operations. Atlas only makes a read request. [Multiuser OAuth needs provider approval](https://help.rescuetime.com/article/463-api-overview) and is unavailable in this reader.
2. Open **Time → Connect a time tracker → Connect RescueTime**. Paste only the key into **RescueTime API key**. Access lasts for this server session unless you choose OS encryption on a supported desktop. Choose **Connect and check**.
3. Open **Time → Connected time → Daily activity and Productivity Pulse**. Use **Refresh** to check again. Connecting, reconnecting or re-enabling also requests a reading. There is no scheduled polling.

The [daily feed](https://help.rescuetime.com/article/465-analytic-data-api-what-you-can-access) skips today in the RescueTime account time zone. Missing dates stay out of totals. The [Pulse score](https://help.rescuetime.com/article/461-understanding-your-data) ranges from 0 to 100. A dash means no valid score was returned. Daily snapshots can differ from reports after you recategorize activities. Atlas keeps only the dates, hours and available scores in memory. It drops category breakdowns, never requests website or document history, and never imports this activity into work or billing totals.

If a refresh fails, check the last successful read before using the displayed snapshot. For a revoked or expired key, open **Integrations → RescueTime → Manage** and replace access. Disconnecting removes the connection from Atlas. Revoke the dedicated key at RescueTime to invalidate it there.

## Agent, coding and usage sources

Connect a local reader for recorded activity. Set up quota separately if you want to check your remaining subscription allowance.

### First reading on this computer

Choose **Find local tools** in **Integrations**. Detection checks standard directories on the computer running Atlas, even if you are viewing Atlas from a phone. It skips linked and inaccessible directories. You can also select a source directly. **Connect and check** tests the chosen store. **Connected · No readings yet** means the store opened but did not yield any usable activity.

| Reader | What to check first |
| --- | --- |
| Codex | Choose **Codex CLI** for the standard `.codex` folder. Choose **ChatGPT desktop · Linux** for `.local/share/chatgpt-desktop-account`. Atlas reads the most recently modified matching `state_*.sqlite` database with supported thread counters. Different locations require separate connections. Avoid connecting two copies of the same history. |
| Claude Code | Look for a project with a saved JSONL transcript under `.claude/projects`. Assistant messages need recorded usage. An empty project directory or a log with no measured responses can produce an empty reading. |
| Hermes | Leave the profile blank for `.hermes`. For a named profile enter its name only. The reader checks `.hermes/profiles/<name>`. Jobs, gateway status and session usage are independent. If the jobs load but usage is missing, check the selected profile’s `state.db`. |
| OpenClaw | Atlas reads the local jobs and run tables in `.openclaw/state/openclaw.sqlite`. Older JSON stores are unsupported. A schedule can be visible without any runs or reported token totals. |

Use **Refresh** after the source records activity. Open **Manage → Save and check** to retry an empty or failed reader. If access is denied, check that Atlas and the source run under the same OS user with read access. If the database is changing, wait for the writer to finish. For incompatible records check the installed version and use **AI Usage → Log usage** as a manual alternative. Keep your original databases and journal files intact. Atlas does not need elevated privileges.

Choose **View usage** on the connected card to inspect its counters. **Codex quota** and **Claude Code quota** lead to [subscription setup](quota.md). These checks are independent of session imports. Agent activity alone cannot establish your remaining subscription allowance.

### Reader coverage

| Reader | Source and limits |
| --- | --- |
| [Hermes](https://hermesagent.com/docs/user-guide/features/cron) | Standard local `.hermes` folder or a named profile. Reads available gateway state, job names, schedules, run status, and supported session counters from a read-only database. Atlas cannot run, pause or edit the jobs. |
| [OpenClaw](https://docs.openclaw.ai/automation/cron-jobs) | Reads the supported local `.openclaw/state/openclaw.sqlite` job and run tables. No job instructions or conversations are displayed. |
| Paperclip | A trusted, locally accessible company UUID on loopback port 3100 or 3101. Reads its organization and, if enabled, aggregated agent and model costs. Requires an installation that already permits local reads. No issues, agent configuration or sign-in changes. |
| Codex sessions, Claude Code sessions | Local counters from supported session stores. For Claude Code, the local parser reads JSONL files, discards message text and skips unsupported or oversized inputs. [Quota and context](quota.md) require separate setup. |
| Local agent feed, Agent reports | [File contracts](agent-feeds.md) for your own tools. Atlas reviews suggestions without executing code in a file. |
| OpenAI, Anthropic, Gemini usage files | [Local response metadata](api-usage.md) that your application supplies. No API billing account or cloud lookup. |
| Cursor CSV | [Export usage](https://cursor.com/dashboard/usage) for one person and save it under `.atlas-usage/cursor.csv`. See [required columns](api-usage.md#cursor-export). |
| GitHub Copilot credits | Your GitHub username and a separate fine-grained personal access token with read permission for **Plan**. Choose the current or previous UTC month. The [personal billing report](https://docs.github.com/en/rest/billing/usage?apiVersion=2026-03-10#get-billing-ai-credit-usage-report-for-a-user) is separate from repository access, organization billing and session estimates. |
| OpenRouter, Ollama | [OpenRouter](https://openrouter.ai/settings/keys) reports key limits and spending separately from session costs. Ollama lists locally installed models on port 11434 without running them. |

### Investigate a scheduled job

Open **Agents** to review availability, linked jobs and usage that can be attributed to an agent. In **Automations**, select a job to review its last successful execution, failures, durations and links to related usage or projects when available. Reliability uses observed completed results. Paused, skipped, pending and unreported runs do not establish a failure. No job starts or changes when you open its details.

For supported local Hermes versions, **Read Hermes execution history** requests up to 500 completed records from the read-only [execution ledger](https://github.com/NousResearch/hermes-agent/blob/main/cron/executions.py). It reads timing and status fields, keeping [execution and delivery outcomes](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/developer-guide/cron-internals.md) distinct. A successful run can still fail to deliver its message. Raw job output and provider errors stay outside the dashboard. **Keep local result history** separately retains observations across app restarts. Turn it off to clear that active history. Older backups remain.

**Last failure** uses recorded results or a timestamp in the [Hermes job record](https://github.com/NousResearch/hermes-agent/blob/main/cron/jobs.py) when available. Atlas ignores the accompanying explanation. A timestamp alone never adds a run to the reliability calculation. To avoid counting a single execution twice, the timeline uses the Hermes ledger for a job when available, otherwise locally observed results. It checks up to 1,000 recent attempts for up to 500 results across the selected profile. Running describes a source report. Atlas cannot verify that a worker is still alive.

For [OpenClaw](https://docs.openclaw.ai/automation/cron-jobs), the reader compares run starts to the schedule’s latest result. A completed run can supersede an older running marker. Activity and usage depend on current access to the local job and log tables. Logs without a comparable start may contribute reported usage while being excluded from the execution timeline to avoid duplicate counts. Grouping by agent uses the schedule’s current assignment. Changing it can regroup past runs. Partial coverage means only reported tokens are counted.

For other tools, use **Automations → Add tracker** and **Log result**. Atlas keeps the latest 250 results per manual tracker, warns before an older entry would be discarded and checks that the next expected time follows the latest result. Link costs manually in **AI Usage → Log usage → Automation**.

## Systems and local services

Open **Activity → Connections** or select a service in **Server monitor**. On your installed dashboard you can recheck one enabled monitor with its saved settings. This leaves an unsaved draft alone and respects any waiting period. A manual source can show **Awaiting refresh** after a restart. Paused sources stay paused.

**Read verified** confirms that Atlas received a result. The result can still call for attention. For example, HTTP 503 means the website answered a HEAD request with an error. Check that the chosen path supports HEAD. Tailscale sign-in and approval happen on the computer running Atlas. An unknown peer or an intentionally stopped Docker container does not imply a failed service.

The Activity feed shows observed service failures with the check time. If you enable **Keep local result history** for a website, its previous failed checks remain visible after recovery. **Website history** calculates the pass rate from known observations only. An unknown result never counts as a pass.

On **Activity → System Status**, open **Recent host readings** for host CPU, memory, Atlas server CPU or server resident memory. Server CPU is normalized across logical processors. It excludes the separate browser and GPU. Charts reuse up to 60 readings from the last hour in this tab, without an extra polling loop or permanent history. Check the computer running Atlas when comparing host measurements. An isolated preview does not show host readings.

Only connect services you know and trust. Loopback readers assume that the service on that port is yours. Do not send a credential to an unknown local process. The application cannot reduce permissions that an API token or socket grants.

| Reader | Source and limits |
| --- | --- |
| [n8n](https://docs.n8n.io/api/authentication/) | Local port 5678. Workflow ID and key permitting execution listing. Up to 100 execution records without payloads. Activation and schedules remain unknown. |
| [Home Assistant](https://developers.home-assistant.io/docs/api/rest/) | Local port 8123. Dedicated token and one sensor, binary sensor, switch or automation entity ID. Only reads state. |
| [Docker](https://docs.docker.com/reference/api/engine/) | Existing access to the default local engine socket or pipe using API 1.44. Lists container names and states. No remote engine or log access. |
| [Tailscale](https://tailscale.com/kb/1080/cli) | Standard local CLI. Shows connectivity and counts without exposing peer names or addresses. |
| [Prometheus](https://prometheus.io/docs/prometheus/latest/querying/api/) | Local port 9090. Up to 2,000 `up` values grouped by job. |
| [Uptime Kuma](https://github.com/louislam/uptime-kuma) | Public HTTPS status page URL ending in `/status/slug`. Reads status and reported latency from public feeds. |
| Website status | One public HTTPS HEAD request. No credentials, query, redirects followed or private networks. A reachable endpoint alone cannot prove application health. History reflects observations while Atlas was open. |
| [Open-Meteo](https://open-meteo.com/en/terms) | Approximate latitude and longitude for personal non-commercial use. Refresh sends coordinates to the provider. No GPS permission is needed. |

For personal tracking, see [wearable imports and optional helpers](wearables.md). For adding a new reader, start with the typed configuration and validation in `src/shared/connections.ts` and the implementations in `src/integrations`. Register the setup form in `src/studio/IntegrationPage.tsx`. Keep requests bounded, read-only and separate from credentials shown to the UI. Add fixture and browser tests before including a provider in the catalog.

## JSON metrics

Use a **Public JSON metric** for a public HTTPS endpoint. Atlas makes a GET request with no account, token or cookies. Use the standard port with no query, fragment, credentials or redirects. Requests go to a checked public address. Never include a secret in the URL or field path. The endpoint can see your network address.

An example using the [npm downloads API](https://github.com/npm/registry/blob/main/docs/download-counts.md) is `https://api.npmjs.org/downloads/point/last-week/express`. Set **Numeric field** to `downloads`. This is a count for the service’s reporting window, not a count for each day you checked.

For **Local JSON metric**, write a UTF-8 JSON file in `.atlas-metrics` under your home folder. For `checks.json`, enter `checks`. Use lowercase letters, digits, hyphens and underscores. Replace the finished file in a single rename where possible. Atlas reads a regular file and never runs a script. Both sources accept at most 512 KiB.

Separate keys with a dot. For a document with a top-level `builds` array, `builds.0.duration` selects the duration of its first element. Keys use letters, digits, underscores and hyphens. A numeric segment can select an array item. Paths are limited to 12 segments. The value must be a non-negative, finite JSON number up to 9,007,199,254,740,991. Strings, null, expressions and wildcards are unsupported.

Use one connection per field. Only that number and check metadata reach the card. **Keep local result history** retains the latest 500 successful observations on this installation while enabled. Turning this off clears those stored observations. Previously created recovery points remain unchanged. The encrypted portable export omits the connection and observation log. View the result in the [widget builder](widgets.md#make-a-metric-card).
