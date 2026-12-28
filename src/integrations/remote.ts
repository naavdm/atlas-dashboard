import { gitlab } from "./gitlab";
import { toggl, wakatime, clockify, rescuetime } from "./connected-time";
import { readNumber } from "../shared/metric";
import { workLabels, todoistFields } from "./task-fields";
import { closedWork } from "./completions";
import { githubIdentity, githubWorkKey } from "./github-identity";
import { commitDay } from "../shared/repository-activity";
import { todoistStampFor, todoistURL } from "./todoist-review";
import { paperclip } from "./paperclip";
import { cloudStorage } from "./cloud-storage";
import {listCalendarNames} from "./calendar-directory";
import type {CalendarSource} from "../shared/calendar-choice";
import { cloudCalendar } from "./cloud-calendar";
import { n8n, homeAssistant } from "./local-services";
import { counted } from "../shared/wording";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { feedUrl, publicAddress } from "../calendar-feed";
import { digest } from "../files";
import { milestoneProof, type MilestoneProof } from "../shared/tracking";
import { kumaSummary, prometheus, tailscale } from "./monitoring";
import { docker } from "./docker";
import {
  coordinates,
  connectionPayload,
  type Config,
  type ExternalItem,
  type Source,
} from "../shared/connections";

import {
  SourceFailure,
  clean,
  due,
  list,
  maybe,
  object,
  safeUrl,
  item,
  type Context,
  type Adapter,
  type Obj,
} from "./common";
import { bitbucket, jira, trello, notion } from "./work";
export { SourceFailure } from "./common";
const dollars = (v: unknown) =>
  typeof v === "number" && v >= 0 && Number.isFinite(v)
    ? v > 0 && v < 1e-5
      ? "<$0.00001"
      : "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 5 })
    : null;
// Enforce a provider's reset time on the host. A second tab or a force
// refresh cannot consume more requests during this connection's cooldown.
// Keep only a bounded timestamp, never a response header or error payload.
function cooldown(res: Response, now = Date.now()) {
  const hint = res.headers.get("retry-after") ?? "";
  const reset = res.headers.get("x-ratelimit-reset") ?? "";
  const exhausted = res.headers.get("x-ratelimit-remaining") === "0";
  const delay = /^\d+$/.test(hint)
    ? now + Number(hint) * 1000
    : / GMT$/i.test(hint) ? Date.parse(hint) : NaN;
  const gate = exhausted && /^\d{10}$/.test(reset) ? Number(reset) * 1000 : 0;
  if (res.status !== 429 && !(res.status === 403 && exhausted)
    && !([403, 503].includes(res.status) && Number.isFinite(delay))) return;
  const at = Math.max(Number.isFinite(delay) ? delay : 0, gate);
  return Math.min(now + 86_400_000, at > now ? at : now + 60_000);
}
function fail(res: Response) {
  const { status } = res;
  const retryAt = cooldown(res);
  if (retryAt) throw new SourceFailure(
    status === 503 ? "The service is temporarily unavailable." : "The provider is rate limiting requests.",
    false, retryAt,
  );
  if (status === 401) throw new SourceFailure("Access denied. Reconnect with a valid token.", true);
  if (status === 403)
    throw new SourceFailure("Access denied. Check the token and read permissions.");
  if (status === 404) throw new SourceFailure("Source not found. Check the target and access permissions.");
  throw new SourceFailure("Service returned HTTP " + status + ". Try refreshing later.");
}
async function read(
  url: string,
  signal: AbortSignal,
  headers: Record<string, string>,
  body?: string,
  emptyRpc = false,
  metadata?: (headers: Headers) => void,
): Promise<unknown> {
  // A retired connection can finish an already issued request. Stop even
  // non-cooperative transports before starting another page or lookup.
  signal.throwIfAborted();
  const res = await fetch(url, {
    headers: { "User-Agent": "Atlas-Dashboard", Accept: "application/json", ...headers },
    method: body || emptyRpc ? "POST" : "GET",
    body,
    signal,
    redirect: "error",
    cache: "no-store",
  });
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    fail(res);
  }
  const reader = res.body!.getReader(),
    chunks: Buffer[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((bytes += value.length) > 4 * 1024 * 1024)
        throw new SourceFailure("The response exceeded 4 MB. Choose a smaller source.");
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  metadata?.(res.headers);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
async function publicHost(target: string, signal: AbortSignal) {
  const url = feedUrl(target);
  const addresses = await Promise.race([
    lookup(url.hostname, { all: true, order: "ipv4first" }),
    new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(Error()), { once: true }),
    ),
  ]);
  if (!addresses.length || !addresses.every((a) => publicAddress(a.address)))
    throw new SourceFailure("Choose a public HTTPS address.");
  return { url, address: addresses[0].address, family: addresses[0].family };
}
async function website(target: string, signal: AbortSignal) {
  const { url, address, family } = await publicHost(target, signal);
  const start = Date.now();
  const status = await new Promise<number>((resolve, reject) => {
    const req = request(
      url,
      {
        method: "HEAD",
        agent: false,
        signal,
        family,
        lookup: (_host, _options, done) => done(null, address, family),
        headers: { "User-Agent": "Atlas-Dashboard" },
      },
      (response) => {
        response.destroy();
        resolve(response.statusCode ?? 0);
      },
    );
    req.once("error", reject);
    req.end();
  });
  const detail = "HTTP " + status + " · " + (Date.now() - start) + " ms";
  return {
    summary: detail,
    items: [
      item("status", url.hostname, url.href, {
        state: status >= 200 && status < 400 ? "passed" : "failed",
        detail,
        url: url.href,
      }),
    ],
  };
}
// Pin requests to a validated public IP. Keep the hostname for TLS and never
// forward credentials, cookies or redirects to a user-configured endpoint.
function publicJson(
  host: Awaited<ReturnType<typeof publicHost>>,
  path: string,
  signal: AbortSignal,
  limit: number,
) {
  const { url, address, family } = host;
  const target = new URL(url.href);
  target.pathname = path;
  return new Promise<unknown>((resolve, reject) => {
    const req = request(
      target,
      {
        agent: false,
        signal,
        family,
        lookup: (_host, _options, done) => done(null, address, family),
        headers: {
          "User-Agent": "Atlas-Dashboard",
          Accept: "application/json",
          "Accept-Encoding": "identity",
        },
      },
      (res) => {
        res.on("error", reject);
        if (res.statusCode !== 200) {
          res.destroy();
          reject(new SourceFailure("The public source must return HTTP 200 without redirects."));
          return;
        }
        let size = 0;
        const parts: Buffer[] = [];
        res.on("data", (part: Buffer) => {
          if ((size += part.length) > limit) {
            reject(new SourceFailure("The public response is too large."));
            res.destroy();
          } else parts.push(part);
        });
        res.once("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(parts).toString("utf8")));
          } catch {
            reject(new SourceFailure("Expected a JSON response."));
          }
        });
      },
    );
    req.once("error", reject);
    req.end();
  });
}
async function statusPage(target: string, signal: AbortSignal) {
  const host = await publicHost(target, signal);
  const slug = host.url.pathname.split("/")[2];
  const page = await publicJson(host, "/api/status-page/" + slug, signal, 4 * 1024 * 1024);
  const beats = await publicJson(host, "/api/status-page/heartbeat/" + slug, signal, 4 * 1024 * 1024);
  return kumaSummary(page, beats, host.url.href);
}
async function metricEndpoint(config: Config, signal: AbortSignal) {
  const host = await publicHost(config.target, signal);
  const raw = await publicJson(host, host.url.pathname, signal, 512 * 1024);
  const metric = readNumber(raw, config.metricPath!);
  if (metric === undefined)
    throw new SourceFailure("Choose a field containing a non-negative number. Check the JSON path.");
  return connectionPayload.parse({ metric, summary: "Observed value · " + metric });
}
async function todoist({ get, warnings }: Context) {
  async function pages(path: string) {
    const rows: Obj[] = [];
    const seen = new Set<string>();
    let cursor = "";
    for (let i = 0; i < 5; i++) {
      const data = object(
        await get(
          "https://api.todoist.com/api/v1/" +
            path +
            "?limit=100" +
            (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
        ),
      );
      rows.push(...list(data.results));
      if (data.next_cursor == null || data.next_cursor === "") {
        cursor = "";
        break;
      }
      if (typeof data.next_cursor !== "string" || data.next_cursor.length > 2048 ||
          !data.next_cursor.trim() || seen.has(data.next_cursor))
        throw new SourceFailure("Todoist returned an invalid page. Refresh the connection.");
      cursor = data.next_cursor;
      seen.add(cursor);
    }
    if (cursor) warnings.push("Showing the first five pages of " + path + ".");
    return rows;
  }
  const projects = new Map<unknown,Obj>();
  const duplicateProjects = new Set<unknown>();
  try {
    for (const p of await pages("projects")) {
      if (projects.has(p.id)) duplicateProjects.add(p.id);
      projects.set(p.id,p);
    }
  } catch {
    warnings.push("Project names unavailable.");
  }
  const tasks = await pages("tasks");
  const parents = new Set(tasks.map(t=>t.parent_id));
  const distinct = new Map<unknown,Obj>();
  const duplicates = new Set<unknown>();
  for (const t of tasks) {
    if (distinct.has(t.id)) duplicates.add(t.id);
    distinct.set(t.id,t);
  }
  const items = [...distinct.values()].map((t) =>
    item("task", t.content, t.id, {
      todoistStamp: todoistStampFor(t,{
        project: projects.get(t.project_id),
        duplicate: duplicates.has(t.id) || duplicateProjects.has(t.project_id),
        children: parents.has(t.id),
        partial: !!warnings.length,
      }),
      priority: ({ 1: "low", 2: "normal", 3: "high", 4: "urgent" } as const)[
        Number(t.priority) as 1 | 2 | 3 | 4
      ],
      ...todoistFields(t),
      project: clean(projects.get(t.project_id)?.name,48),
      detail: [
        t.responsible_uid ? "Assigned" : "",
        maybe(t.due).is_recurring ? "Recurring" : "",
        t.priority && Number(t.priority) > 1 ? "P" + (5 - Number(t.priority)) : "",
      ]
        .filter(Boolean)
        .join(" · "),
      url: todoistURL(t.id),
    }),
  );
  return { summary: counted(items.length, "active task"), items };
}
async function github({ get, target, warnings }: Context) {
  const base = "https://api.github.com/repos/" + target;
  const repo = object(await get(base));
  if (typeof repo.full_name !== "string" || repo.full_name.toLowerCase() !== target.toLowerCase())
    throw new SourceFailure("The repository name changed. Review the GitHub connection.");
  const project = clean(repo.name, 48);
  const items: ExternalItem[] = [];
  const baseInfo = clean(repo.default_branch, 50) + " · " + clean(repo.stargazers_count) + " stars";
  items.push(
    item("status", repo.full_name, repo.full_name, {
      state: "passed",
      detail: baseInfo,
      url: safeUrl(repo.html_url),
      project,
    }),
  );
  const optional = async (path: string, add: (v: unknown) => ExternalItem[], warning: string) => {
    try {
      items.push(...add(await get(base + path)));
    } catch {
      warnings.push(warning);
    }
  };
  await optional(
    "/issues?state=open&per_page=50&sort=updated",
    (raw) => {
      const issues = list(raw);
      if (issues.length === 50) warnings.push("Showing up to 50 recently updated issues and pull requests.");
      const verified: ExternalItem[] = [];
      for (const t of issues) {
        const kind = t.pull_request ? "review" : "issue";
        const key = githubWorkKey(target, kind, t);
        if (!key) continue;
        verified.push(item(kind, t.title, t.number, {
          key,
          detail:
            "#" + clean(t.number) + (Array.isArray(t.assignees) && t.assignees.length ? " · Assigned" : ""),
          tags: workLabels(t.labels),
          url: safeUrl(t.html_url),
          project,
          due: due(maybe(t.milestone).due_on),
        }));
      }
      if (verified.length < issues.length) warnings.push("Skipped issues or pull requests without stable IDs.");
      return verified;
    },
    "Issues and pull requests unavailable.",
  );
  await optional(
    "/actions/runs?per_page=10",
    (raw) =>
      list(object(raw).workflow_runs).map((t) =>
        item("build", t.name || t.display_title, t.id, {
          state:
            t.conclusion === "success"
              ? "passed"
              : ["failure", "timed_out", "action_required", "startup_failure"].includes(clean(t.conclusion))
                ? "failed"
                : t.status === "completed"
                  ? "closed"
                  : "pending",
          project,
          detail: clean([t.head_branch, t.conclusion || t.status].filter(Boolean).join(" · ")),
          url: safeUrl(t.html_url),
        }),
      ),
    "Actions unavailable.",
  );
  await optional(
    "/releases?per_page=3",
    (raw) =>
      list(raw).map((t) =>
        item("release", t.tag_name, t.id, {
          project,
          state: "passed",
          url: safeUrl(t.html_url),
          detail: clean(t.published_at, 10) + (t.prerelease ? " · Pre-release" : ""),
        }),
      ),
    "Releases unavailable.",
  );
  let milestones: MilestoneProof[] = [];
  try {
    const rows = list(await get(base + "/milestones?state=all&sort=updated&direction=desc&per_page=100"));
    const recorded = new Date().toISOString();
    for (const row of rows) {
      const identity = githubIdentity(row);
      if (!identity) continue;
      milestones.push(milestoneProof.parse({
        identity,
        number: row.number,
        title: clean(row.title, 120),
        open: row.open_issues,
        closed: row.closed_issues,
        repository: target,
        recorded,
      }));
    }
    if (milestones.length < rows.length) warnings.push("Skipped milestones without stable IDs.");
    if (rows.length === 100) warnings.push("Showing the 100 most recently updated milestones.");
  } catch {
    warnings.push("Milestone counts unavailable.");
  }
  await optional(
    "/commits?per_page=8",
    (raw) =>
      list(raw).map((t) => {
        const commit = object(t.commit);
        const date = commitDay(maybe(commit.committer).date);
        return item("commit", "Commit " + clean(t.sha, 8), t.sha, {
          project,
          state: "closed",
          detail: date,
          url: safeUrl(t.html_url),
        });
      }),
    "Recent commits unavailable.",
  );
  return {
    milestones,
    summary:
      counted(items.filter((i) => i.kind === "issue").length, "issue") +
      " · " +
      counted(items.filter((i) => i.kind === "review").length, "pull request") +
      " in view",
    items,
  };
}
function ranked(n: unknown) {
  if (typeof n !== "number" && typeof n !== "string") return;
  return ([undefined, "urgent", "high", "normal", "low"] as const)[Number(n)];
}
async function linear({ get, warnings }: Context) {
  const items = new Map<string, ExternalItem>();
  let after: string | null = null;
  for (let page = 0; page < 5; page++) {
    const raw = object(
      await get(
        "https://api.linear.app/graphql",
        JSON.stringify({
          query:
            'query AtlasAssigned($cursor: String) { viewer { assignedIssues(first: 100, after: $cursor, filter: {state: {type: {nin: ["completed", "canceled"]}}}) { pageInfo { hasNextPage endCursor } nodes { id identifier title url priority dueDate project { name } state { name } } } } }',
          variables: { cursor: after },
        }),
      ),
    );
    if (raw.errors)
      throw new SourceFailure("Linear declined the request. Check the API key and issue access.");
    const issues = object(object(object(raw.data).viewer).assignedIssues);
    const info = maybe(issues.pageInfo);
    for (const t of list(issues.nodes)) {
      const row = item("issue", t.title, t.id, {
        project: clean(maybe(t.project).name, 48),
        due: due(t.dueDate),
        url: safeUrl(t.url),
        priority: ranked(t.priority),
        detail: clean([t.identifier, maybe(t.state).name].filter(Boolean).join(" · ")),
      });
      items.set(row.key, row);
    }
    if (!info.hasNextPage) break;
    if (
      typeof info.endCursor !== "string" ||
      !info.endCursor ||
      info.endCursor === after ||
      info.endCursor.length > 16384
    )
      throw new SourceFailure("Invalid or missing Linear page cursor.");
    if (page === 4) warnings.push("Showing the first five pages of assigned issues.");
    after = info.endCursor;
  }
  return { summary: counted(items.size, "assigned issue") + " in view", items: [...items.values()] };
}
async function clickup({ get, target, warnings }: Context) {
  const items = new Map<string, ExternalItem>();
  for (let page = 0; page < 5; page++) {
    const data = object(
      await get(
        "https://api.clickup.com/api/v2/list/" +
          target +
          "/task?include_closed=false&subtasks=true&page=" +
          page,
      ),
    );
    const tasks = list(data.tasks);
    for (const t of tasks) {
      const dueTime = Number(t.due_date);
      const dueAt =
        t.due_date && Number.isSafeInteger(dueTime) && dueTime > 0 && dueTime <= 8.64e15
          ? due(new Date(dueTime).toISOString())
          : null;
      const row = item("task", t.name, t.id, {
        url: safeUrl(t.url),
        detail: clean(maybe(t.status).status),
        project: clean(maybe(t.list).name, 48),
        due: dueAt,
        priority: ranked(maybe(t.priority).id),
      });
      items.set(row.key, row);
    }
    if (data.last_page === true || tasks.length < 100) break;
    if (page === 4) warnings.push("Showing the first five pages of ClickUp tasks.");
  }
  return { summary: counted(items.size, "open task") + " in view", items: [...items.values()] };
}
async function asana({ target, get, warnings }: Context) {
  const items: ExternalItem[] = [];
  let offset = "";
  for (let page = 0; page < 5; page++) {
    const url = new URL("https://app.asana.com/api/1.0/projects/" + target + "/tasks");
    url.searchParams.set("limit", "100");
    url.searchParams.set("completed_since", "now");
    url.searchParams.set(
      "opt_fields",
      "gid,name,completed,due_on,due_at,permalink_url,projects.gid,projects.name",
    );
    if (offset) url.searchParams.set("offset", offset);
    const raw = object(await get(url.href));
    for (const t of list(raw.data)) {
      if (t.completed === true) continue;
      const project = Array.isArray(t.projects)
        ? list(t.projects).find((p) => String(p.gid) === target)
        : null;
      items.push(
        item("task", t.name, t.gid, {
          project: clean(project?.name, 48),
          due: due(t.due_on ?? t.due_at),
          url: safeUrl(t.permalink_url),
        }),
      );
    }
    offset = clean(maybe(raw.next_page).offset, 2048);
    if (!offset) break;
  }
  if (offset) warnings.push("Showing the first five pages of Asana tasks.");
  return { summary: counted(items.length, "open project task") + " in view", items };
}
async function ollama({ get }: Context) {
  const raw = object(await get("http://127.0.0.1:11434/api/tags"));
  const items = list(raw.models).map((t) =>
    item("model", t.name, t.name, {
      state: "passed",
      detail: [
        clean(maybe(t.details).parameter_size, 36),
        typeof t.size === "number" ? (t.size / 1e9).toFixed(2) + " GB" : "",
      ]
        .filter(Boolean)
        .join(" · "),
    }),
  );
  return { summary: counted(items.length, "installed model"), items };
}
async function openrouter({ get }: Context) {
  const key = object(object(await get("https://openrouter.ai/api/v1/key")).data);
  const items: ExternalItem[] = [];
  for (const [field, title] of Object.entries({
    usage: "Total key usage",
    usage_daily: "Today",
    usage_weekly: "This week",
    usage_monthly: "This month",
    limit_remaining: "Remaining key limit",
  })) {
    const value = dollars(key[field]);
    if (value) items.push(item("balance", title, field, { detail: value, state: "passed" }));
  }
  if (!items.length) throw new SourceFailure("The key did not report usage.");
  return { summary: items[0].title + " · " + items[0].detail, items };
}
// Follow only pagination for the same provider endpoint. Redirects are
// disabled by read() and an external nextLink cannot receive the bearer token.
async function taskLists({ get, warnings }: Context, microsoft: boolean) {
  const google = "https://tasks.googleapis.com/tasks/v1";
  const graph = "https://graph.microsoft.com/v1.0/me/todo/lists";
  let truncated = false;
  async function rows(first: string, pages: number) {
    const base = new URL(first);
    const entries: Obj[] = [];
    let next = first;
    for (let i = 0; i < pages && next; i++) {
      const payload = object(await get(next));
      entries.push(...list(microsoft ? payload.value : (payload.items ?? [])));
      next = "";
      if (microsoft && payload["@odata.nextLink"]) {
        const url = new URL(String(payload["@odata.nextLink"]));
        if (
          url.origin !== base.origin ||
          url.pathname !== base.pathname ||
          url.username ||
          url.password ||
          url.hash
        )
          throw new SourceFailure("Invalid task pagination link.");
        next = url.href;
      } else if (!microsoft && payload.nextPageToken) {
        const url = new URL(first);
        url.searchParams.set("pageToken", String(payload.nextPageToken));
        next = url.href;
      }
    }
    if (next) truncated = true;
    return entries;
  }
  const lists = await rows(
    microsoft
      ? graph + "?$select=id,displayName&$top=30"
      : google + "/users/@me/lists?maxResults=30&fields=items(id,title),nextPageToken",
    1,
  );
  const items: ExternalItem[] = [];
  if (lists.length > 12) truncated = true;
  const limited = lists.slice(0, 12);
  for (let i = 0; i < limited.length; i += 3) {
    const results = await Promise.all(
      limited.slice(i, i + 3).map(async (group) => {
        const key = encodeURIComponent(String(group.id ?? ""));
        if (!key || key === "." || key === "..")
          throw new SourceFailure("The provider returned an invalid task list.");
        const project = clean(microsoft ? group.displayName : group.title, 48);
        const tasks = await rows(
          microsoft
            ? graph + "/" + key + "/tasks?$select=id,title,dueDateTime,status,importance&$top=100"
            : google +
                "/lists/" +
                key +
                "/tasks?showCompleted=false&showAssigned=true&maxResults=100&fields=items(id,title,due,status,webViewLink),nextPageToken",
          2,
        );
        return tasks
          .filter((t) => t.status !== "completed" && !t.hidden && !t.deleted && clean(t.id) && clean(t.title))
          .map((t) =>
            item("task", t.title, key + "/" + t.id, {
              due: due(microsoft ? maybe(t.dueDateTime).dateTime : t.due),
              project,
              priority: microsoft
                ? t.importance === "high"
                  ? "high"
                  : t.importance === "low"
                    ? "low"
                    : "normal"
                : undefined,
              detail: microsoft ? clean(t.status) : "",
              url: microsoft ? null : safeUrl(t.webViewLink),
            }),
          );
      }),
    );
    items.push(...results.flat());
  }
  if (truncated || items.length > 1500)
    warnings.push("Showing up to 12 lists, two pages per list and 1,500 open tasks.");
  const visible = items.slice(0, 1500);
  return {
    summary: counted(visible.length, "open task") + " · " + counted(limited.length, "list"),
    items: visible,
  };
}
const microsoft: Adapter = (ctx) => taskLists(ctx, true);
const google: Adapter = (ctx) => taskLists(ctx, false);
function conditions(code: unknown) {
  const n = typeof code === "number" ? code : NaN;
  if (n === 0) return "Clear";
  if (n === 1) return "Mostly clear";
  if (n === 2) return "Partly cloudy";
  if (n === 3) return "Overcast";
  if ([45, 48].includes(n)) return "Fog";
  if ([51, 53, 55, 56, 57].includes(n)) return "Drizzle";
  if ([61, 63, 65, 66, 67].includes(n)) return "Rain";
  if ([71, 73, 75, 77, 85, 86].includes(n)) return "Snow";
  if ([80, 81, 82].includes(n)) return "Showers";
  if ([95, 96, 99].includes(n)) return "Thunderstorms";
  return "Forecast";
}
async function weather({ get, target }: Context) {
  const { lat, lon } = coordinates(target)!;
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    timezone: "auto",
    forecast_days: "5",
    current: "temperature_2m,weather_code",
    daily: "weather_code,temperature_2m_max,temperature_2m_min",
  }).toString();
  const data = object(await get(url.href));
  const now = object(data.current),
    daily = object(data.daily);
  const days = daily.time,
    codes = daily.weather_code,
    high = daily.temperature_2m_max,
    low = daily.temperature_2m_min;
  if (
    !Array.isArray(days) ||
    !Array.isArray(high) ||
    !Array.isArray(low) ||
    !Array.isArray(codes) ||
    !Number.isFinite(now.temperature_2m)
  )
    throw new SourceFailure("Forecast data unavailable. Refresh to try again.");
  const temp = (n: number) => Math.round(n) + "°C";
  const items = [
    item("forecast", conditions(now.weather_code), "now", {
      detail: temp(Number(now.temperature_2m)),
      state: "passed",
    }),
  ];
  days.slice(0, 5).forEach((date, i) => {
    const day = due(date);
    if (day && Number.isFinite(low[i]) && Number.isFinite(high[i]))
      items.push(
        item("forecast", conditions(codes[i]), day, {
          detail: temp(low[i]) + " – " + temp(high[i]),
          state: "pending",
          due: day,
        }),
      );
  });
  return { summary: items[0].title + " · " + items[0].detail, items };
}
import { copilot } from "./copilot";
const adapters: Partial<Record<Source, Adapter>> = {
  copilot,
  paperclip,
  googleCalendar: cloudCalendar,
  outlook: cloudCalendar,
  oneDrive: cloudStorage,
  googleDrive: cloudStorage,
  dropbox: cloudStorage,
  n8n,
  homeassistant: homeAssistant,
  prometheus,
  bitbucket,
  jira,
  trello,
  notion,
  weather,
  todoist,
  microsoft,
  google,
  github,
  gitlab,
  clickup,
  linear,
  ollama,
  openrouter,
  asana,
  toggl,
  wakatime,
  rescuetime,
  clockify,
};

// Shared limits, redirects and error handling with the event reader.
export function calendarDirectory(source: CalendarSource, token: string) {
  const signal = AbortSignal.timeout(14000);
  return listCalendarNames(source, url=>read(url,signal,{Authorization:"Bearer "+token}));
}
export async function remote(config: Config, token?: string, calendarId?:string, gitlabIdentity?:string,
  lifetime?: AbortSignal) {
  const timeout = AbortSignal.timeout(14000);
  const signal = lifetime ? AbortSignal.any([lifetime, timeout]) : timeout;
  signal.throwIfAborted();
  if (config.source === "metricApi") return metricEndpoint(config, signal);
  if (config.source === "tailscale") return tailscale(signal);
  if (config.source === "kuma") {
    const rows = await statusPage(config.target, signal);
    return connectionPayload.parse({
      ...rows,
      items: rows.items.map((r) => ({ ...r, key: digest([config.source, config.target, r.key]) })),
    });
  }
  if (config.source === "docker") {
    try {
      return await docker(signal);
    } catch {
      throw new SourceFailure(
        "No readable Docker Engine on the default local socket. Check the installation and API version. You can disconnect this source.",
      );
    }
  }
  if (config.source === "site") return connectionPayload.parse(await website(config.target, signal));
  const adapter = adapters[config.source];
  if (!adapter) throw new SourceFailure("Unavailable provider.");
  const headers: Record<string, string> = {};
  if (token) {
    if (config.source === "trello") {
      const [key, value] = token.split(":");
      headers.Authorization = 'OAuth oauth_consumer_key="' + key + '", oauth_token="' + value + '"';
    } else if (config.source === "n8n") headers["X-N8N-API-KEY"] = token;
    else if (config.source === "clockify") headers["X-Api-Key"] = token;
    else if (config.source === "toggl")
      headers.Authorization = "Basic " + Buffer.from(token + ":api_token").toString("base64");
    else if (config.source === "wakatime" && !token.startsWith("waka_tok_"))
      headers.Authorization = "Basic " + Buffer.from(token).toString("base64");
    else if (config.source === "gitlab") headers["PRIVATE-TOKEN"] = token;
    else headers.Authorization = (["clickup", "linear"].includes(config.source) ? "" : "Bearer ") + token;
  }
  if (config.source === "copilot") {
    headers.Accept = "application/vnd.github+json";
    headers["X-GitHub-Api-Version"] = "2026-03-10";
  }
  if (config.source === "notion") {
    headers["Notion-Version"] = "2026-12-01";
    headers["Content-Type"] = "application/json";
  }
  if (config.source === "linear") headers["Content-Type"] = "application/json";
  const warnings: string[] = [];
  let blocked: SourceFailure | undefined;
  const get: Context["get"] = async (url, body, metadata) => {
    if (blocked) throw blocked;
    // Dropbox uses a bodyless RPC POST for its read-only capacity check.
    const emptyRpc =
      config.source === "dropbox" && url === "https://api.dropboxapi.com/2/users/get_space_usage";
    try {
      return await read(url, signal, headers, body, emptyRpc, metadata);
    } catch (e) {
      // Optional reads may be unavailable. An expired credential or rate
      // limit must stop the entire refresh, including remaining optional reads.
      if (e instanceof SourceFailure && (e.retryAt || e.credentialsRejected)) blocked = e;
      throw e;
    }
  };
  try {
    const context = { get, warnings, target: config.target, config,calendarId,gitlabIdentity };
    const data = await adapter(context);
    signal.throwIfAborted();
    const closed = await closedWork(context, new Set(data.items.map((r) => r.key)));
    if (blocked) throw blocked;
    const scoped = <T extends { kind: string; key: string }>(row: T) => ({
      ...row,
      key: config.source === "github" && (row.kind === "issue" || row.kind === "review")
        ? row.key
        : digest([config.source, config.target, row.key]),
    });
    return connectionPayload.parse({
      ...data,
      warnings,
      completions: closed?.map(scoped),
      items: data.items.map(scoped),
    });
  } catch (e) {
    if (blocked) throw blocked;
    if (e instanceof SourceFailure) throw e;
    throw new SourceFailure(
      signal.aborted
        ? "Request timed out. Refresh to retry."
        : "Unable to read this source. Check connectivity and try again.",
    );
  }
}
