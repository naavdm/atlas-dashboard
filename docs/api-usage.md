# Record usage from an application

Choose what you have available.

- **Your own Node.js app**. Choose **Node.js app** in your provider’s usage file connection for an optional [local recorder](#record-from-nodejs). It uses final responses already available in your application.
- **App or API responses**. Connect a usage file in **Integrations**. Follow the steps below. Atlas reads it locally without an API key or network access. No prompts, replies or credentials are needed.
- **Only an OpenRouter key**. Search Integrations for OpenRouter to see reported spending and any remaining key limit. For token details you also need an **OpenRouter usage file**.
- **Organization billing export**. Use **AI Usage → Tools → Cost reports** for supported OpenAI or Anthropic reports. These summaries stay separate from your records and project budgets.
- **No export**. Use **AI Usage → Log usage** for manual records, including subscriptions. **Tools → Import** accepts Atlas manual entries. Avoid entering the same work twice.

1. Create a private folder named `.atlas-usage` under your user folder. For Windows this is `%USERPROFILE%\.atlas-usage`. On Linux use `~/.atlas-usage`.
2. From your application, save only the fields listed below. Use UTF-8. Each named JSON file can contain one record, a JSON array, or one complete JSON object per line. Include at most 5,000 responses and 8,000,000 bytes per file. Use complete responses, since streaming chunks may report partial totals.
3. Choose the corresponding **usage file** in **Integrations** and select **Connect and check**. Set how frequently to reread it while Atlas is open.
4. Open **AI Usage**. Filter by source, model or project. Select a record to see exactly which counts are known. Check each integration for refresh errors.
5. Keep all records that should remain visible in the file. To avoid a broken read during an update, replace the file in one operation after writing a separate temporary file. Pausing or disconnecting removes its records from the current view. The original stays on disk.

Use direct response objects where supported. To add your own fields, put the provider record inside `response`. Add `at` (an ISO timestamp with offset), `project`, `agent` or `session` beside `response`, outside the provider record. The time supplied by the provider takes priority. Atlas hashes session and response IDs locally. Keep original IDs in the source file to recognize overlapping exports.

## Record from Node.js

Use this optional helper for a trusted local application that already makes API calls. It works offline, has no API key input and makes no service requests. Run it on the computer and operating system account where Atlas reads files. Avoid deploying it to a remote server or calling it from a browser.

1. In **Integrations** search for the provider and open its usage file connection. Choose **Node.js app**. If an export is already connected, add the second reader. A saved connection never changes location silently.
2. Select **Download recorder**. Put `atlas-usage.mjs` next to your Node.js server module. The helper uses [Node’s SQLite library](https://nodejs.org/api/sqlite.html). Use Node.js 22.16 or later. Some releases may print an experimental SQLite notice. The module needs no extra packages.
3. Add a short optional project label. Select **Copy example** and use the snippet below your app’s own import statements. Pass the final provider response after an ordinary successful request. No extra request is necessary.
4. Choose **Connect and check**. If no reading exists yet, return after the next normal request and press **Refresh**. Select **AI Usage** to check the model, time and counters. The connection name for this reader ends in **Node recorder** by default.

```js
import { recordUsage } from "./atlas-usage.mjs"

export async function collectCounters(response, sessionId) {
  return recordUsage("openai", response, {
    project: "Local app",
    agent: "Assistant",
    session: sessionId
  })
}
```

Choose `openai` for a final Responses or Chat Completions result, `anthropic` for a final Message, `gemini` for GenerateContent or `openrouter` for an existing generation details record. See [supported inputs](#supported-inputs). Avoid partial streaming chunks. Use the original response ID. If the provider omits a date, the helper timestamps receipt. For undated historical data supply the original ISO timestamp including its offset as `at` in the third argument.

The result is `saved`, `duplicate` or `updated` for a successful write or matching retry. `conflict` preserves the old row. `invalid` means a missing or inconsistent response, time or label. For `busy`, retry the recording of the same response later. Avoid repeating a paid request. For `unavailable`, check the Node version, user and access to your private folder. The module uses a short synchronous database transaction. If latency matters, invoke it in your app’s background worker.

The helper writes a private SQLite file under `.atlas-usage/recordings/` in your home folder. Each provider has a separate file such as `openai.sqlite`. On Linux keep the parent folder owned by your user and protected from group or public writes. The recordings directory and files must be private. Existing JSON exports remain untouched. If a first write is interrupted, the helper will leave any existing blank file or recovery files alone. Close your app and keep a separate copy of the complete folder before moving a damaged recording aside. Never run two applications on different machines against a shared recording.

Atlas stores counters, model, date, optional chosen labels and hashed response and session identifiers. Provider prompts, message bodies, tool arguments and secrets are excluded. Avoid entering sensitive labels. The database is local and unencrypted. Keep these files outside synced or shared folders. Protect them separately from Atlas workspace backups.

The reader shows the latest 10,000 receipts per provider with a partial-history notice when appropriate. The helper returns `full` after 50,000 unique receipts or if storage is full. It never prunes old data. To archive or remove a recording, stop the app’s recorder calls, close Atlas, and move the file with any matching SQLite sidecars to a private location. Keep a backup before deleting. Disconnecting in Atlas stops reads. Remove the call from your application to stop writes.

## Link activity to a project

Use a short, consistent `project` label. A label alone can suggest a saved project. To confirm the connection, open **AI Usage → Tools → Project rules → New rule**. Choose the reader, **Folder or project**, the exact label including case, and the destination project. Review the matching records before saving. An `agent` label can also serve as a rule when it consistently works on one project.

For individual exceptions include a stable `session` ID. Select a record, choose a project and press **Assign session**. This overrides rules for every record with that session on that connection. If you only need to assign an automation, leave Project empty to keep automatic matching. Records without a session need a source label for project rules.

## Check your costs and allowance

**OpenAI** and **Anthropic** usage files supply token counts. For a cost estimate, open **AI Usage → Tools → Model prices**. A dash means Atlas lacks the required data. An API equivalent is a comparison at saved prices. Atlas never adds it to recorded spend.

Under **Monthly budget → Set budget**, choose recorded spend, reported charges, estimates or API equivalent. Targets cover the calendar month across sources. They do not stop requests. OpenRouter key totals stay separate.

For a subscription limit, use **Integrations → AI quota setup** with a supported local tool, or **AI Usage → Tools → Manual allowance** to record a remaining percentage. Token logs alone cannot determine your remaining allowance.

## Supported inputs

- **OpenAI** in `openai.json` accepts [Responses](https://developers.openai.com/api/reference/resources/responses/methods/create) with `object` equal to `response`, `id`, `created_at`, `model` and `usage`. [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) instead use `object` equal to `chat.completion` and `created`. Times are Unix seconds. Atlas uses `total_tokens` and displays input, output, cached input, cache writes and reasoning details when present. Those details are already part of the total.
- **Anthropic** in `anthropic.json` accepts [Messages](https://platform.claude.com/docs/en/api/messages/create). Use the wrapper with an explicit observation time. In `response`, include `type` equal to `message`, `id`, `model` and `usage`. Input, output, cache reads and cache creation contribute separately. An identical Message ID in Claude Code and in this file counts once.
- **Google Gemini** in `gemini.json` accepts [GenerateContent](https://ai.google.dev/api/generate-content) records with `responseId`, `modelVersion`, `createTime` and `usageMetadata`. Supply the wrapper timestamp when needed. Atlas uses `totalTokenCount`. Prompt size includes cached tokens. Candidate and thought counts are shown separately when present.

Atlas rejects malformed files, future timestamps and duplicate IDs with conflicting data. Identical records are counted once. A repeated response may supply additional cache or reasoning details if its identity, timestamp, labels, total and other known values agree. Atlas uses the richer response as a whole. Separate fragments without a single complete match cannot be combined. A failed refresh retains the last valid snapshot during this launch. Exclude prompts, completions, tools, credentials and confidential IDs from your exports whenever possible. A worker reads the file locally and passes only counters, hashed identifiers, timestamps and approved labels to the UI.

To verify your exporter, compare with the `tests/api-usage.test.mjs` in the source archive. If you need explicit costs, job attribution or tool counts, see [local agent feeds](agent-feeds.md). Avoid tracking the same work with multiple sources. Aggregated session counters cannot reliably be matched to individual API responses.

## OpenRouter generation files

Use **OpenRouter usage file** for a local copy of [OpenRouter generation details](https://openrouter.ai/docs/api/api-reference/generations/get-generation). The separate OpenRouter key connection shows provider totals. It does not retrieve individual generations.

Save `openrouter.json` in the same private folder. Each response can be a generation object or the provider's `data` envelope. Keep the generation `id` beginning with `gen-`, the ISO `created_at` timestamp, `model`, `native_tokens_prompt` and `native_tokens_completion`. Optional `native_tokens_cached` and `native_tokens_reasoning` must fit within prompt and completion respectively. Add `session_id` for grouping. The same optional `response` wrapper supports project and agent labels.

- Atlas counts `total_cost` as a reported USD credit charge only when `is_byok` is explicitly false. With your own provider key or unknown billing mode, the charge stays blank. Credit purchases, taxes and separate upstream fees are outside this figure. See [OpenRouter billing](https://openrouter.ai/support/).
- Include `upstream_id` when available. Atlas uses an exact, locally hashed OpenAI or Anthropic response ID to collapse duplicates across imports. Two records with similar times or model names stay separate. Avoid overlapping feeds when the upstream identity is absent.
- Keep secrets out of the export. Atlas never uses the generation file to call OpenRouter.

## Cursor export

Open [Cursor Usage](https://cursor.com/dashboard/usage), export one person’s activity and save the UTF-8 file as `.atlas-usage/cursor.csv` in your home folder. Add **Cursor CSV** under **Integrations** and refresh when you replace the file. Keep up to 10,000 rows and 8 MB, with one header row. To retain earlier events, keep them in the current export.

This reader accepts the [event format](https://forum.cursor.com/t/composer-2-cache-read-issues/155983) with **Date** or **Date (UTC)**, **Model**, and **Total Tokens**. Use ISO dates with a UTC designator or offset, and a positive whole number of tokens. Identical event counters for the same model and timestamp count once. Check any skipped-row warnings. Exports that span multiple recognized user identities are rejected.

**Input (w/o Cache Write)**, **Input (w/ Cache Write)**, **Cache Read** and **Output Tokens** are displayed separately only when the four counts add up to the reported total. The reader discards user identifiers and cost labels. It does not infer a subscription charge, session, project or API call count. If you have reliable prices, set dated rules in **AI Usage** for a separate estimate. To remove the data, disconnect the source and remove the original file yourself.

## Organization cost reports

Choose **AI Usage → Tools → Cost reports** to read OpenAI or Anthropic billing data locally. The result is a subtotal of lines in a file. Atlas cannot verify the account, query filters, whether there were earlier pages or the final invoice. These amounts stay separate from the AI Usage log, project budgets, per-session charges, subscriptions, quota and API-equivalent estimates.

1. Open **How to get a report**, select the API and choose 1–31 completed UTC days. **Through** includes the selected date. The request ends at the next UTC midnight. Add a category or model breakdown if useful.
2. **Copy request** copies a read-only API path, dates and any required version headers. Ask your organization’s administrator to run it with their approved tools. Keep their credentials, request headers and any personal information out of your files. Atlas makes no API call.
3. Save just the first JSON response body without a page cursor. If it has more pages, shorten the period or turn off grouping until a single response covers it. Never combine multiple exports, grouped and ungrouped totals, or results from different accounts.
4. Select **Choose cost JSON**. Review the periods and breakdown before saving. Select **Billed model** when supplied. A billing family can cover several models. Atlas lists families separately. The model charged may differ from the requested model. **All reports** or closing the dialog discards an unsaved review.

### Supported cost responses

- [OpenAI Organization Costs](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs) uses the organization's admin API access. Follow [OpenAI's cost export guidance](https://developers.openai.com/cookbook/examples/completions_usage_api) with your own approved tooling. Atlas reads daily buckets, Unix seconds and the numeric amount in each line’s reported currency. It does not derive costs from token quantities.
- [Anthropic Analytics Cost](https://platform.claude.com/docs/en/api/beta/organization/analytics/cost/list) is a beta endpoint. Use eligible Claude Console admin access or an authorized Enterprise analytics key as described in [Anthropic's access guide](https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api). Atlas converts fractional cents to USD using the discounted amount before credits. List prices and request counts are excluded. The provider refresh timestamp marks where the data can still be incomplete. Charges may change during reconciliation.
- [Anthropic Console Cost Report](https://platform.claude.com/docs/en/build-with-claude/usage-cost-api) is the older daily organization report. Atlas converts decimal cents to USD. Priority Tier costs may be absent. Prefer Analytics Cost for new exports. The older Enterprise cost report can omit groups and is unsupported.

Choose UTF-8 JSON of up to 3 MiB with at most 5,000 cost lines, 2,000 periods and 250 distinct provider projects or workspaces. Use one supported currency per report. Atlas displays the original currency without applying a device exchange rate. It accepts completed or partial periods covering at most 180 days for OpenAI or 31 days for Anthropic. Gaps and empty intervals stay unknown. A reported zero remains zero.

Avoid personal, session, API key, team and custom tag grouping. Overlapping team membership can overstate costs. Provider project and workspace IDs become short local fingerprints. No project, task or agent in Atlas receives any part of an organization subtotal. A malformed file or failed read leaves prior summaries in place.

### Keep or remove a summary

**Save on this device** retains normalized lines, group labels and timestamps in this browser profile for the current workspace. The original source file stays where you put it. Saved reports are local financial data, outside workspace backups and AI tools. The private preview is for test files only and cannot save reports.

Atlas checks for duplicate or overlapping periods for each provider, including across both Anthropic formats. Use one organization per provider in a workspace. For a revised report with the same period, source and currency, check the old amount and confirm replacement only after verifying the same organization and filters. An earlier known snapshot cannot replace a newer one. A stale tab must reload the saved list before changing it.

To move a summary, choose **Export summary**, store the plain JSON privately and open it through **Choose cost JSON** on the other device. Earlier imports are snapshots. Refresh them by reviewing a newer export yourself. Keep up to 60 summaries within 6 MiB of local storage. **Remove report** and **Clear saved reports** remove saved lines after confirmation. Original files, downloads and other devices are unaffected. Clearing the browser profile also removes its saved summaries.

Open cost panels in the same browser profile check for changes when notified or when you return to the tab. Removing or replacing a saved report closes its previous view. Atlas rechecks the saved list before exporting and cancels the download if it has changed or cannot be read. A file you chose for review remains available until you close it, even if a matching saved copy is removed.
