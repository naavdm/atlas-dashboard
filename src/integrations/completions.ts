import { todoistStampFor } from "./todoist-review";
import { githubWorkKey } from "./github-identity";
import type { Payload } from "../shared/connections";
import { item, list, maybe, object, type Context } from "./common";

type Proof = NonNullable<Payload["completions"]>[number];

// Only a hashed external key, completion type and time survive the scan.
// Never request closed work unless the owner explicitly enables it.
export async function closedWork(
  { get, config, warnings }: Context,
  open: Set<string>,
): Promise<Proof[] | undefined> {
  if (!config.reviewClosed) return;
  const now = Date.now(),
    since = now - 30 * 86400000;
  const proof = new Map<string, Proof>();
  function add(kind: Proof["kind"], key: string | undefined, at: unknown, stamp?: Proof["todoistStamp"]) {
    if (typeof at !== "string" || !/(Z|[-+]\d\d:\d\d)$/.test(at)) return;
    const time = Date.parse(at);
    if (!(time >= since && time <= now)) return;
    if (!key) return;
    if (open.has(key)) return;
    const iso = new Date(time).toISOString();
    const previous = proof.get(key);
    // Duplicate completions may describe a reopened task. They are never
    // sufficient for the stricter cross-account completion review.
    if (previous) delete previous.todoistStamp;
    if ((previous?.at ?? "") < iso) proof.set(key, {
      kind, key, at: iso, ...(!previous && stamp ? {todoistStamp:stamp} : {}),
    });
  }
  try {
    if (config.source === "todoist") {
      const params = new URLSearchParams({
        since: new Date(since).toISOString(),
        until: new Date(now).toISOString(),
        limit: "50",
      });
      for (let page = 0; page < 5; page++) {
        const data = object(
          await get("https://api.todoist.com/api/v1/tasks/completed/by_completion_date?" + params),
        );
        for (const row of list(data.items)) {
          if (row.is_deleted || maybe(row.due).is_recurring || !row.id) continue;
          add("task", item("task", "Closed", row.id).key, row.completed_at, todoistStampFor(row));
        }
        if (!data.next_cursor) break;
        if (typeof data.next_cursor !== "string" || data.next_cursor.length > 2048) throw Error();
        params.set("cursor", data.next_cursor);
        if (page === 4) warnings.push("Only the first 250 recent completions were checked.");
      }
    } else if (config.source === "github") {
      const args = new URLSearchParams({
        state: "closed",
        sort: "updated",
        per_page: "100",
        since: new Date(since).toISOString(),
      });
      const rows = list(await get("https://api.github.com/repos/" + config.target + "/issues?" + args));
      for (const row of rows) {
        if (!row.number || row.state !== "closed") continue;
        if (row.pull_request)
          add("review", githubWorkKey(config.target, "review", row), maybe(row.pull_request).merged_at);
        else if (row.state_reason === "completed")
          add("issue", githubWorkKey(config.target, "issue", row), row.closed_at);
      }
      if (rows.length === 100)
        warnings.push("Checked only 100 recently updated closed issues and pull requests.");
    }
    return [...proof.values()].slice(0, 250);
  } catch {
    warnings.push("Could not check recent completions. No matching tasks will be suggested.");
    return;
  }
}
