import { usageRow, type UsageRow } from "./usage-row";
export { usageRow, type UsageRow } from "./usage-row";
import { trackedTime, codingTime, rescueDays, clockifyId, clockifyRegion } from "./connected-time";
import { z } from "zod";
import { unpackUsage } from "./usage-wire";
import { finish, type Steps } from "./usage-steps";
import {todoistStamp} from "./todoist-review";
import { metricSource, metricSamples, metricNumber, metricPath } from "./metric";
import { counterEvidence, intervalHistory } from "./token-intervals";
import { calendarEventSchema, calendarColors } from "./calendar";
import { calendarKey, calendarPick, isCalendarSource } from "./calendar-choice";
import { milestoneProof, reportInput } from "./tracking";
import { gitlabIdentity, gitlabRepository, gitlabTracking } from "./gitlab";
import { safeLink } from "./planner";
import { repositorySchema } from "./projects";
import { homeDeadlineSchema } from "./atlas-home";

export const providers = {
  hermes: "Hermes",
  paperclip: "Paperclip",
  openclaw: "OpenClaw",
  codex: "Codex sessions",
  claude: "Claude Code sessions",
  reports: "Agent reports",
  agentFeed: "Local agent feed",
  openai: "OpenAI usage file",
  anthropic: "Anthropic usage file",
  openrouterFile: "OpenRouter usage file",
  gemini: "Gemini usage file",
  cursor: "Cursor CSV",
  copilot: "GitHub Copilot credits",
  googleCalendar: "Google Calendar",
  outlook: "Outlook Calendar",
  oneDrive: "OneDrive",
  googleDrive: "Google Drive",
  dropbox: "Dropbox",
  github: "GitHub",
  gitlab: "GitLab",
  todoist: "Todoist",
  toggl: "Toggl Track",
  clockify: "Clockify",
  wakatime: "WakaTime",
  rescuetime: "RescueTime",
  microsoft: "Microsoft To Do",
  google: "Google Tasks",
  linear: "Linear",
  clickup: "ClickUp",
  asana: "Asana",
  trello: "Trello",
  jira: "Jira Cloud",
  notion: "Notion",
  bitbucket: "Bitbucket Cloud",
  n8n: "n8n",
  homeassistant: "Home Assistant",
  tailscale: "Tailscale",
  prometheus: "Prometheus",
  kuma: "Uptime Kuma",
  docker: "Docker",
  weather: "Open-Meteo",
  ollama: "Ollama",
  openrouter: "OpenRouter",
  site: "Website status",
  metricFile: "Local JSON metric",
  metricApi: "Public JSON metric",
};
export const connectors = Object.keys(providers) as (keyof typeof providers)[];
export const calendarSources = ["googleCalendar", "outlook"];
export const driveSources = ["oneDrive", "googleDrive", "dropbox"];
export const localTokenSources = ["n8n", "homeassistant"];
export const localSources = [
  ...localTokenSources,
  "metricFile",
  "paperclip",
  "openclaw",
  "hermes",
  "codex",
  "claude",
  "reports",
  "agentFeed",
  "openai",
  "anthropic",
  "openrouterFile",
  "gemini",
  "cursor",
  "ollama",
  "docker",
  "tailscale",
  "prometheus",
];
export type Source = keyof typeof providers;
export const agentSources: Source[] = ["hermes", "agentFeed", "openclaw"];
export const jobSources: Source[] = [...agentSources, "n8n", "homeassistant"];
export const canRetainHistory = (source: Source) =>
  metricSource(source) || source === "site" || source === "n8n" || agentSources.includes(source);
export const maxConnections = 40;
export const supportsToken = [
  ...localTokenSources,
  ...calendarSources,
  ...driveSources,
  "toggl",
  "clockify",
  "wakatime",
  "rescuetime",
  "copilot",
  "trello",
  "jira",
  "notion",
  "bitbucket",
  "todoist",
  "google",
  "microsoft",
  "github",
  "gitlab",
  "linear",
  "clickup",
  "asana",
  "openrouter",
];
export const needsToken = [
  ...localTokenSources,
  ...calendarSources,
  ...driveSources,
  "toggl",
  "clockify",
  "wakatime",
  "rescuetime",
  "copilot",
  "trello",
  "jira",
  "notion",
  "todoist",
  "google",
  "microsoft",
  "linear",
  "clickup",
  "asana",
  "openrouter",
];
const label = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\x00-\x1f\x7f]*$/);
const at = z.string().datetime({ offset: true });
const nonnegative = z.number().finite().min(0).max(1e16);
const id = z.string().uuid();
export function coordinates(input: string) {
  const pair = input.split(",").map((s) => s.trim());
  if (pair.length !== 2 || pair.some((s) => !/^[-+]?\d{1,3}(?:\.\d{1,5})?$/.test(s))) return null;
  const [lat, lon] = pair.map(Number);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}
const config = z
  .object({
    id,
    source: z.enum(connectors),
    label: label(64).min(1),
    target: label(256),
    enabled: z.boolean(),
    history: z.boolean().optional(),
    executionLog: z.boolean().optional(),
    clockifyRegion: clockifyRegion.optional(),
    calendarVisible: z.boolean().optional(),
    calendarColor: z.enum(calendarColors).optional(),
    metricPath: metricPath.optional(),
    intervals: z.boolean().optional(),
    intervalDetails: z.boolean().optional(),
    breakdown: z.boolean().optional(),
    pathMatching: z.boolean().optional(),
    subagents: z.boolean().optional(),
    reviewClosed: z.boolean().optional(),
    gitlabTracking: gitlabTracking.optional(),
    previousMonth: z.boolean().optional(),
    paperclipPort: z.union([z.literal(3100), z.literal(3101)]).optional(),
    paperclipCost: z.boolean().optional(),
    dateField: label(100).optional(),
    doneField: label(100).optional(),
    minutes: z.union([z.literal(0), z.literal(5), z.literal(15), z.literal(60)]),
  })
  .strict()
  .refine((c) => {
    if (metricSource(c.source) !== !!c.metricPath) return false;
    if (c.gitlabTracking && (c.source !== "gitlab" || !gitlabRepository(c.target))) return false;
    if (c.previousMonth !== undefined && c.source !== "copilot") return false;
    if (c.reviewClosed && c.source !== "todoist" && c.source !== "github") return false;
    if (c.breakdown !== undefined && c.source !== "codex") return false;
    if (c.pathMatching !== undefined && !["codex", "hermes", "claude"].includes(c.source)) return false;
    if (c.subagents !== undefined && c.source !== "claude") return false;
    if (c.intervals && c.source !== "hermes" && c.source !== "codex") return false;
    if (c.intervalDetails && !c.intervals) return false;
    if (c.clockifyRegion !== undefined && c.source !== "clockify") return false;
    if (c.executionLog !== undefined && c.source !== "hermes") return false;
    if (c.history && !canRetainHistory(c.source)) return false;
    if (c.source !== "paperclip" && (c.paperclipPort !== undefined || c.paperclipCost !== undefined))
      return false;
    if (c.source !== "notion" && (c.dateField !== undefined || c.doneField !== undefined)) return false;
    if ((c.calendarVisible !== undefined || c.calendarColor !== undefined) && !isCalendarSource(c.source)) return false;
    switch (c.source) {
      case "googleCalendar":
      case "outlook":
        return c.target === "" || calendarKey.safeParse(c.target).success;
      case "clockify":
        return clockifyId.safeParse(c.target).success;
      case "rescuetime":
        return c.minutes === 0 && c.target === "";
      case "oneDrive":
        return /^[A-Za-z0-9][A-Za-z0-9_!-]{5,159}$/.test(c.target);
      case "paperclip":
        return id.safeParse(c.target).success;
      case "n8n":
        return /^[A-Za-z0-9_-]{1,80}$/.test(c.target);
      case "homeassistant":
        return /^(automation|binary_sensor|sensor|switch)\.[a-z0-9_]{1,96}$/.test(c.target);
      case "notion":
        return /^(?:[0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/.test(c.target);
      case "jira":
        return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(c.target);
      case "trello":
        return /^(?:[a-zA-Z0-9]{8}|[a-f0-9]{24})$/.test(c.target);
      case "bitbucket":
        return /^[\w][\w-]{0,61}\/[\w][\w.-]{0,99}$/.test(c.target);
      case "copilot":
        return /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(c.target) && !c.target.includes("--");
      case "github":
        return repositorySchema.safeParse(c.target).success;
      case "gitlab":
        return /^[\w-]+(?:\/[\w-][\w.-]*){1,8}$/.test(c.target);
      case "weather":
        return !!coordinates(c.target);
      case "kuma":
        return (
          /^https:\/\/[a-z0-9.-]+\/status\/[a-z0-9_-]{1,80}\/?$/i.test(c.target) &&
          safeLink.safeParse(c.target).success
        );
      case "metricApi":
      case "site":
        return safeLink.safeParse(c.target).success && !/[?#]/.test(c.target);
      case "asana":
      case "clickup":
        return /^\d{1,28}$/.test(c.target);
      case "metricFile":
      case "agentFeed":
        return /^(?!(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$)[a-z0-9][a-z0-9_-]{0,47}$/.test(c.target);
      case "hermes":
        return c.target === "" || /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(c.target);
      case "codex":
        return ["cli", "desktop"].includes(c.target);
      case "openai":
      case "anthropic":
      case "gemini":
      case "openrouterFile":
        return c.target === "" || c.target === "recorder";
      default:
        return c.target === "";
    }
  });
export type Config = z.infer<typeof config>;
export const connectionInfo = config;
export const connectionCommand = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("connect"),
      config,
      // null means create only. An existing account must match the editor's
      // opening revision. Optional for clients predating guarded requests.
      expectedRevision: id.nullable().optional(),
      grant: id.optional(),
      calendar: calendarPick.optional(),
      token: z
        .string()
        .min(6)
        .max(8192)
        .regex(/^[!-~]+$/)
        .optional(),
      remember: z.boolean().optional(),
    })
    .strict(),
  z.object({ action: z.literal("edit"), config, expectedRevision: id.optional(), verify: z.literal(true).optional() }).strict(),
  z.object({ action: z.literal("calendarVisibility"), id, expectedRevision: id.optional(), visible: z.boolean() }).strict(),
  z.object({ action: z.literal("remove"), id, expectedRevision: id.optional() }).strict(),
  z.object({ action: z.literal("refresh"), id, expectedRevision: id.optional(), force: z.boolean() }).strict(),
]);
export type ConnectCommand = z.infer<typeof connectionCommand>;
// Keep only known outcome categories. Never send provider errors, prompts or output.
const runMetadata = {
  durationMs: z.number().int().nonnegative().optional(),
  notice: z.enum([
    "delivery-failed", "delivery-queued", "configuration", "crash", "cancelled", "missed",
  ]).optional(),
};
export const job = z
  .object({
    ...runMetadata,
    agent: label(96).optional(),
    runningSince: at.optional(),
    // Optional source timestamp only, never the failure message.
    lastFailureAt: at.optional(),
    completed: z.literal(true).optional(),
    id: label(80),
    name: label(120),
    enabled: z.boolean().nullable(),
    schedule: label(140),
    last: at.nullable(),
    next: at.nullable(),
    status: z.enum(["success", "failed", "unknown", "skipped", "running"]),
  })
  .strict();
export type Job = z.infer<typeof job>;
export const externalItem = z
  .object({
    todoistStamp: todoistStamp.optional(),
    tags: z.array(label(32).min(1)).max(12).optional(),
    minutes: z.number().int().min(1).max(10080).optional(),
    time: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    priority: z.enum(["urgent", "high", "normal", "low"]).optional(),
    key: label(160),
    title: label(160).min(1),
    project: label(48),
    due: homeDeadlineSchema.shape.dueDate.nullable(),
    url: safeLink.nullable(),
    kind: z.enum([
      "issue",
      "task",
      "review",
      "build",
      "release",
      "commit",
      "model",
      "status",
      "balance",
      "container",
      "forecast",
    ]),
    detail: label(160),
    state: z.enum(["open", "passed", "failed", "pending", "closed", "unknown"]),
  })
  .strict();
export type ExternalItem = z.infer<typeof externalItem>;
export const observation = z
  .object({
    ...runMetadata,
    jobId: label(80),
    at,
    result: z.enum(["success", "failed", "skipped", "unknown"]),
  })
  .strict();
export type Observation = z.infer<typeof observation>;
export const paperclipOrg = z
  .object({
    members: z
      .array(
        z
          .object({
            id: label(40),
            parent: label(40),
            name: label(120),
            role: label(64),
            state: label(40),
            level: z.number().int().min(0).max(100),
          })
          .strict(),
      )
      .max(1500),
    costs: z
      .object({
        from: at,
        to: at,
        rows: z
          .array(
            z
              .object({
                id: label(40),
                name: label(120),
                provider: label(100),
                model: label(100),
                biller: label(100),
                kind: label(64),
                cents: nonnegative.int(),
                input: nonnegative.int(),
                output: nonnegative.int(),
                cached: nonnegative.int(),
              })
              .strict(),
          )
          .max(3000),
      })
      .strict()
      .optional(),
  })
  .strict();
export type CompanySummary = z.infer<typeof paperclipOrg>;
export const creditReport = z
  .object({
    year: z.int().min(2000).max(2199),
    month: z.int().min(1).max(12),
    rows: z
      .array(
        z
          .object({
            sku: label(120),
            model: label(100),
            gross: nonnegative,
            net: nonnegative,
            amount: nonnegative.nullable(),
            discount: nonnegative.nullable(),
            input: nonnegative.nullable(),
            output: nonnegative.nullable(),
            imageInput: nonnegative.nullable(),
            imageOutput: nonnegative.nullable(),
            cacheRead: nonnegative.nullable(),
            cacheWrite: nonnegative.nullable(),
          })
          .strict(),
      )
      .max(2000),
  })
  .strict();
const storedBytes = z.number().int().nonnegative();
export const capacityVolume = z
  .object({
    scope: z.enum([
      "Microsoft storage",
      "Google account or pool",
      "Drive files",
      "Dropbox account",
      "Team member",
      "Whole team",
    ]),
    used: storedBytes,
    limit: storedBytes.nullable(),
    remaining: storedBytes.nullable(),
    trash: storedBytes.nullable(),
  })
  .strict();
export type Volume = z.infer<typeof capacityVolume>;
export const connectionPayload = z
  .object({
    trackedTime: trackedTime.optional(),
    codingTime: codingTime.optional(),
    rescueDays: rescueDays.optional(),
    credits: creditReport.optional(),
    capacity: z.array(capacityVolume).min(1).max(2).optional(),
    metric: metricNumber.optional(),
    company: paperclipOrg.optional(),
    calendar: z.array(calendarEventSchema).max(2000).optional(),
    recent: z.array(observation).max(500).optional(),
    runLog: z.array(observation).max(500).optional(),
    completions: z
      .array(
        z
          .object({
            key: label(100).min(1),
            todoistStamp: todoistStamp.optional(),
            kind: z.enum(["task", "issue", "review"]),
            at: z.string().datetime(),
          })
          .strict(),
      )
      .max(250)
      .optional(),
    countersRead: z.literal(true).optional(),
    countersPartial: z.literal(true).optional(),
    coverage: z
      .object({
        files: z.int().nonnegative(),
        reused: z.int().nonnegative(),
        skipped: z.int().nonnegative(),
        duplicates: z.int().nonnegative(),
        conflicts: z.int().nonnegative().optional(),
        partial: z.boolean(),
      })
      .strict()
      .optional(),
    summary: label(240),
    warnings: z.array(label(260)).max(12).default([]),
    gitlabIdentity: gitlabIdentity.optional(),
    milestones: z.array(milestoneProof).max(100).default([]),
    jobs: z.array(job).max(2000).default([]),
    usage: z.array(usageRow).max(10000).default([]),
    reports: z.array(reportInput).max(100).default([]),
    items: z.array(externalItem).max(2000).default([]),
    agent: z
      .object({ name: label(96).optional(), status: label(60), at: at.nullable(), active: nonnegative.nullable() })
      .strict()
      .optional(),
  })
  .strict();
export type Payload = z.infer<typeof connectionPayload>;
export const connectionsSchema = z.object({
  version: z.string().uuid().optional(),
  preview: z.boolean(),
  secureStorage: z.boolean(),
  homeAvailable: z.boolean(),
  sources: z
    .array(
      z
        .object({
          config,
          configRevision: id.optional(),
          intervals: intervalHistory.optional(),
          counterBaseline: counterEvidence.optional(),
          samples: metricSamples.optional(),
          observations: z.array(observation).max(500).optional(),
          renewing: z.boolean().optional(),
          auth: z.enum(["none", "needed", "session", "stored"]),
          checked: z.number().nullable(),
          retryAt: z.number().int().positive().optional(),
          updated: z.number().nullable(),
          error: label(250).nullable(),
          // Wire-only. An absent tag and null data always clear a previous reading.
          payloadTag: z.string().uuid().optional(),
          usageTable: z.unknown().optional(),
          usageSummary: z.object({
            count: z.int().positive().max(10000),
            latest: at.optional(),
            next: at.optional(),
          }).strict().optional(),
          usagePatch: z
            .object({
              from: z.string().uuid(),
              // -1 consumes the next newly validated row. Other entries are
              // unique indices into the exact previous snapshot for this source.
              order: z.array(z.int().min(-1).max(9999)).max(10000).optional(),
              // Compact, adjacent runs for a prepend or sparse correction.
              // [start, count] uses the same -1 marker for new rows.
              runs: z.array(z.tuple([z.int().min(-1).max(9999), z.int().positive().max(10000)]))
                .min(1).max(256).optional(),
            })
            .strict()
            .optional(),
          data: connectionPayload.nullable(),
        })
        .strict(),
    )
    .max(maxConnections),
});
export type Connections = z.infer<typeof connectionsSchema>;
export type Connection = Connections["sources"][number];
// A payload reference is usable only with the exact source and snapshot used for
// this request. All settings, auth, errors, dates and retained history are fresh.
export const sourceProtocol = "sources-v2.";
export const summaryProtocol = "source-summary-v1.";
export const historyProtocol = "source-history-v1.";
// Older watched clients have strict per-source schemas. Negotiate the
// additional configuration field without a separate round trip.
export const guardedWatch = "guarded-v1.";
// A capability token in the tag list is ignored by pre-baseline servers.
export const baselineWatch = "baseline-v1.";
export function sourceWatch(previous?: Connections, protocol = sourceProtocol) {
  const known = previous?.sources.flatMap((s) =>
    s.data && !s.usagePatch && !s.usageTable && s.payloadTag ? [s.payloadTag] : [],
  );
  return protocol + (known ?? []).join(".");
}

// Home and non-analytics pages need the presence and recency of counters,
// never their project names, path hashes or session identifiers.
type Evidence = NonNullable<Connection["usageSummary"]>;
const summaries = new WeakMap<UsageRow[], Evidence>();
export function sourceSummary(s: Connection): Connection {
  // Interval details are private to the usage screen, even during a
  // reconnect when per-session counters may be temporarily unavailable.
  if (s.intervals) {
    s = { ...s };
    delete s.intervals;
  }
  if (!s.config.enabled && s.data) return { ...s, data: null, payloadTag: undefined };
  const rows = s.data?.usage;
  if (!s.data || !rows?.length) return s;
  const now = Date.now();
  let evidence = summaries.get(rows);
  if (!evidence || (evidence.next && Date.parse(evidence.next) <= now) ||
      (evidence.latest && Date.parse(evidence.latest) > now)) {
    let latest = -Infinity, next = Infinity;
    for (const row of rows) {
      if (row.tokenState === "missing") continue;
      const at = Date.parse(row.at);
      if (at <= now && at > latest) latest = at;
      if (at > now && at < next) next = at;
    }
    evidence = {
      count: rows.length,
      ...(Number.isFinite(latest) && { latest: new Date(latest).toISOString() }),
      ...(Number.isFinite(next) && { next: new Date(next).toISOString() }),
    };
    summaries.set(rows, evidence);
  }
  return { ...s, payloadTag: undefined, usageSummary: evidence, data: { ...s.data, usage: [] } };
}
function restoreUsage(previous: UsageRow[], fresh: UsageRow[], patch: NonNullable<Connection["usagePatch"]>) {
  const invalid = () => new Error("Invalid usage update.");
  let { order } = patch;
  if (patch.runs) {
    if (order) throw invalid();
    order = [];
    for (const [start, count] of patch.runs) {
      if (count + order.length > 10000) throw invalid();
      for (let i=0; i<count; i++) order.push(start === -1 ? -1 : start+i);
    }
  }
  if (!order) {
    if (fresh.length) throw invalid();
    return previous;
  }
  const seen = new Set<number>();
  let next = 0;
  const rows = order.map((index) => {
    if (index === -1) {
      if (next >= fresh.length) throw invalid();
      return fresh[next++];
    }
    if (seen.has(index) || index >= previous.length) throw invalid();
    seen.add(index);
    return previous[index];
  });
  if (!seen.size || next !== fresh.length) throw invalid();
  return rows;
}

export function unpackSources(response: unknown, previous?: Connections): Connections {
  return finish(decodeSources(response, previous));
}

export function* decodeSources(response: unknown, previous?: Connections): Steps<Connections> {
  const snapshot = connectionsSchema.parse(response);
  yield;
  for (const s of snapshot.sources) {
    const patch = s.usagePatch;
    if (s.usageTable !== undefined) {
      if (!s.config.enabled || !s.payloadTag || !s.data || s.data.usage.length || s.usageSummary)
        throw new Error("Unexpected usage history.");
      s.data.usage = yield* unpackUsage(s.usageTable, usageRow);
      delete s.usageTable;
    }
    if (s.usageSummary && (patch || !s.config.enabled || !s.payloadTag || s.data?.usage.length))
      throw new Error("Unexpected usage summary.");
    if (!patch && (s.data || !s.payloadTag)) continue;
    const match = previous?.sources.find(
      (old) =>
        old.config.id === s.config.id &&
        old.config.source === s.config.source &&
        old.config.target === s.config.target &&
        !!old.config.pathMatching === !!s.config.pathMatching &&
        !!old.config.subagents === !!s.config.subagents &&
        !!old.config.breakdown === !!s.config.breakdown &&
        !!old.config.executionLog === !!s.config.executionLog &&
        !old.usagePatch &&
        !old.usageTable &&
        !!old.usageSummary === !!s.usageSummary &&
        old.config.enabled &&
        old.payloadTag === (patch?.from ?? s.payloadTag),
    );
    if (!match?.data || !s.config.enabled) throw new Error("Missing connection snapshot.");
    if (!patch) s.data = match.data;
    else {
      if (!s.data || !s.payloadTag || patch.from === s.payloadTag) throw new Error("Invalid usage update.");
      s.data.usage = restoreUsage(match.data.usage, s.data.usage, patch);
      delete s.usagePatch;
    }
  }
  return snapshot;
}
export const systemSchema = z.object({
  atlasCpu: z.number().min(0).max(100).nullable().optional(),
  network: z.object({ adapters: z.number(), ipv4: z.number(), ipv6: z.number() }).nullable().optional(),
  platform: z.string(),
  cpus: z.number().nullable(),
  uptime: z.number(),
  cpu: z.number().nullable(),
  memory: z.number().nullable(),
  free: z.number().nullable(),
  disk: z.number().nullable(),
  available: z.number().nullable(),
  rss: z.number().nullable(),
  at: z.number(),
  preview: z.boolean(),
});
