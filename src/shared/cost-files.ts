import { credentialText, credentialWarning } from "./credential-text";
import {
  checkReport,
  day,
  decimal,
  fileLimit,
  rowLimit,
  stop,
  units,
  type CostLine,
  type CostPeriod,
  type CostSource,
} from "./cost-reports";

// Source contracts and headers. Only explicit links are opened by the UI.
// The request builder produces plain text, never an authenticated request.
export const costDocs = {
  openai:
    "https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs",
  analytics: "https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api",
  console: "https://platform.claude.com/docs/en/build-with-claude/usage-cost-api",
};
const paths = {
  openai: "/v1/organization/costs",
  analytics: "/v1/organizations/analytics/cost",
  console: "/v1/organizations/cost_report",
};
export function requestText(
  source: CostSource,
  from: string,
  through: string,
  group: boolean,
  now = Date.now(),
) {
  const validDay = (v: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v;
  if (!validDay(from) || !validDay(through)) return "";
  const start = Date.parse(from),
    end = Date.parse(through) + day;
  if (
    end <= start ||
    end > now ||
    end - start > 31 * day ||
    (source === "analytics" && start < Date.UTC(2026, 0))
  )
    return "";
  const query = new URLSearchParams();
  if (source === "openai") {
    query.set("start_time", String(start / 1000));
    query.set("end_time", String(end / 1000));
    query.set("bucket_width", "1d");
    query.set("limit", "31");
    if (group) query.set("group_by", "line_item");
  } else {
    query.set("starting_at", new Date(start).toISOString());
    query.set("ending_at", new Date(end).toISOString());
    query.set(source === "analytics" ? "time_bucket_width" : "bucket_width", "1d");
    query.set("limit", source === "analytics" ? "1000" : "31");
    if (group) query.set("group_by[]", source === "analytics" ? "model" : "description");
  }
  return (
    "GET " +
    paths[source] +
    "?" +
    query +
    (source === "openai" ? "" : "\nanthropic-version: 2026-10-21") +
    (source === "analytics" ? "\nanthropic-beta: analytics-usage-cost-2026-08-24" : "")
  );
}

type Row = Record<string, unknown>;
const invalid = () => stop("Choose the original JSON response from a supported organization cost endpoint.");
function obj(v: unknown): Row {
  if (!v || typeof v !== "object" || Array.isArray(v)) return invalid();
  return v as Row;
}
function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : invalid();
}
function text(v: unknown): string {
  return typeof v === "string" ? v : invalid();
}
function optional(v: unknown) {
  return v == null ? undefined : text(v);
}
function time(v: unknown) {
  const stamp = text(v);
  if (
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(stamp) ||
    !Number.isFinite(Date.parse(stamp)) ||
    new Date(stamp.slice(0, 10)).toISOString().slice(0, 10) !== stamp.slice(0, 10)
  )
    stop("Check the dates and timezone in the original response.");
  return Date.parse(stamp);
}
const seconds = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) ? v * 1000 : invalid());
async function fingerprint(s: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(bytes).slice(0, 6), (n) => n.toString(16).padStart(2, "0")).join("");
}
// JSON.parse's reviver exposes exact source numbers in modern engines. Older
// engines can still use their canonical decimal representation.
class Price {
  constructor(public value: string) {}
}
function decode(raw: string) {
  if (raw.length > fileLimit || new TextEncoder().encode(raw).length > fileLimit)
    stop("Choose one cost report under 3 MB.");
  if (credentialText(raw)) stop(credentialWarning);
  try {
    return JSON.parse(raw, (key: string, value: unknown, context?: { source?: string }) =>
      key === "value" && typeof value === "number" ? new Price(context?.source ?? String(value)) : value,
    );
  } catch {
    stop("This isn’t readable JSON. Choose the saved API response, without request headers or extra text.");
  }
}

export async function costFile(raw: string, now = Date.now()) {
  const page = obj(decode(raw));
  if (page.format === "atlas.costs") {
    if (page.version !== 1)
      stop("This summary uses a different Atlas format. Open it with a compatible version.");
    return { report: checkReport(page, now), portable: true };
  }
  if (page.has_more === true || page.next_page != null)
    stop(
      "More pages are available. Request a shorter period or fewer groups so one response contains all the results.",
    );
  if (page.has_more !== false || page.next_page !== null || page.error != null) return invalid();
  const data = list(page.data);
  if (!data.length) stop("This response has no cost periods. Check the date range or try a later export.");
  const source: CostSource =
    page.object === "page" ? "openai" : "cost" in obj(data[0]) ? "analytics" : "console";
  if (source === "console" && "data_refreshed_at" in page)
    stop("Use Anthropic Analytics Cost. Older Enterprise reports can omit groups from their totals.");
  if (source === "analytics" && !page.data_refreshed_at)
    stop("Anthropic has not supplied a refresh time. Try again after its next data refresh.");
  if (
    Object.keys(page).some(
      (k) => !["object", "data", "has_more", "next_page", "data_refreshed_at"].includes(k),
    )
  )
    return invalid();

  let currency = "",
    count = 0;
  const ids = new Map<string, Promise<string>>();
  const periods = new Map<number, CostPeriod>();
  const pending: Promise<void>[] = [];
  const nullable = new Map<CostLine, Row>();
  function append(p: CostPeriod, row: Row) {
    if (++count > rowLimit) stop("Choose a shorter report with at most 5,000 cost lines.");
    const group = source === "analytics" ? obj(row.group) : row;
    const cost = source === "analytics" ? obj(row.cost) : source === "openai" ? obj(row.amount) : row;
    const code = text(cost.currency).toUpperCase();
    if (currency && currency !== code)
      stop("This file mixes currencies. Choose a report in a single currency.");
    currency = code;
    if (source === "openai" && (row.object !== "organization.costs.result" || !(cost.value instanceof Price)))
      return invalid();
    if (source !== "openai" && typeof cost.amount !== "string") return invalid();
    // Reject personal and potentially overlapping groups instead of silently
    // discarding their identity and combining charges (e.g. RBAC membership).
    if (group.rbac_group_id != null)
      stop("A person can belong to several teams. Request this report without team grouping.");
    if (group.actor != null || group.user_id != null || group.api_key_id != null || group.session_id != null)
      stop(
        "Request this report without users, sessions or API keys. For a useful breakdown try billing categories.",
      );
    if (
      source === "analytics" &&
      Object.entries(group).some(
        ([k, v]) =>
          v != null &&
          ![
            "model",
            "product",
            "workspace_id",
            "service_tier",
            "cost_type",
            "token_type",
            "speed",
            "inference_geo",
            "context_window",
          ].includes(k),
      )
    )
      stop("Request this report without personal or custom groups. Try grouping by model.");
    const line: CostLine = {
      amount: decimal(
        cost.value instanceof Price && source === "openai"
          ? units(cost.value.value)
          : units(text(cost.amount), true),
      ),
      category: optional(
        source === "openai"
          ? row.line_item
          : source === "console"
            ? (row.description ?? row.cost_type)
            : group.cost_type,
      ),
      model: optional(group.model),
      family: optional(group.model_family),
      token: optional(group.token_type),
      product: optional(source === "openai" ? group.api_source : group.product),
      tier: optional(group.service_tier),
      speed: optional(group.speed),
      context: optional(group.context_window),
      region: optional(group.inference_geo),
      window: optional(group.completion_window),
    };
    const external = optional(source === "openai" ? group.project_id : group.workspace_id);
    if (external !== undefined) {
      if (!/^[a-zA-Z0-9_-]{1,140}$/.test(external) || credentialText(external)) return invalid();
      if (!ids.has(external)) {
        if (ids.size >= 250) stop("Limit this report to 250 provider projects or workspaces.");
        ids.set(external, fingerprint(source === "openai" ? "project/" + external : "workspace/" + external));
      }
      pending.push(
        ids.get(external)!.then((id) => {
          line.group = id;
        }),
      );
    }
    for (const key of Object.keys(line) as (keyof CostLine)[]) if (line[key] === undefined) delete line[key];
    if (Object.keys(line).length === 1 && !external) nullable.set(line, group);
    p.lines.push(line);
  }
  for (const item of data) {
    const row = obj(item);
    const from = source === "openai" ? seconds(row.start_time) : time(row.starting_at);
    const to = source === "openai" ? seconds(row.end_time) : time(row.ending_at);
    const existing = periods.get(from);
    if (existing && (source !== "analytics" || existing.to !== to))
      stop("The report contains duplicate or inconsistent periods. Export a single query again.");
    const p = existing ?? { from, to, lines: [] };
    periods.set(from, p);
    if (source === "analytics") append(p, row);
    else {
      if (source === "openai" && row.object !== "bucket") return invalid();
      for (const line of list(row.results)) append(p, obj(line));
    }
  }
  await Promise.all(pending);
  if (!count) stop("This export has no cost lines. Check its dates and filters.");
  // Providers can explicitly return a null dimension for unattributed charges
  // (e.g. OpenAI billing family). A missing dimension, by contrast, could be a
  // second aggregate. Require explicit nulls for the groups used by other rows.
  for (const period of periods.values()) {
    if (period.lines.length < 2) continue;
    const rawKeys: Record<string, string> = {
      group: source === "openai" ? "project_id" : "workspace_id",
      family: "model_family",
      category: source === "openai" ? "line_item" : source === "analytics" ? "cost_type" : "description",
      token: "token_type",
      product: source === "openai" ? "api_source" : "product",
      tier: "service_tier",
      context: "context_window",
      region: "inference_geo",
      window: "completion_window",
    };
    const used = new Set(period.lines.flatMap((line) => Object.keys(line).filter((k) => k !== "amount")));
    if (!used.size) continue;
    for (const line of period.lines) {
      const original = nullable.get(line);
      if (original && [...used].every((k) => original[rawKeys[k] ?? k] === null)) line.unassigned = true;
    }
  }
  const report = checkReport(
    {
      format: "atlas.costs",
      version: 1,
      source,
      currency,
      readAt: now,
      refreshed: source === "analytics" ? time(page.data_refreshed_at) : null,
      periods: [...periods.values()],
    },
    now,
  );
  return { report, portable: false };
}
