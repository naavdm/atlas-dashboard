import { calendarClock } from "../../lib/zoned";
import type { Connection, Source } from "@shared/connections";
import type { Planner } from "@shared/planner";
import type { Todos } from "@shared/todos";
import { z } from "zod";
import { aims, screens, trackingModes, type SetupPlan } from "@shared/setup-plan";
import { sources } from "@shared/wearables";
import { providers } from "@shared/connections";
import { connectionHealth } from "@shared/connection-health";
import { readsCommits } from "@shared/repository-activity";
import { monitoringSource } from "@shared/status-checks";
import {
  columns,
  decodeLayout,
  visible,
  locationOf,
  widgetIds,
  type Widget,
  type Layout,
  type Column,
  type Size,
} from "../../components/home/home-layout";

import { assistantNames } from "@shared/assistant-client";
export { assistantNames };
export type Mode = "guided" | "ai";
export const draftSchema = z
  .object({
    version: z.literal(1),
    step: z.enum(["start", "where", "tools", "wearable", "review", "assistant"]),
    aims: z.array(z.enum(aims)).max(aims.length),
    screen: z.enum(screens),
    tracking: z.enum(trackingModes),
    tools: z
      .array(z.enum(Object.keys(providers) as [Source, ...Source[]]))
      .max(Object.keys(providers).length),
    assistant: z.enum(assistantNames),
    wearable: z.enum(Object.keys(sources) as [keyof typeof sources, ...(keyof typeof sources)[]]).optional(),
  })
  .strict();
export type Draft = z.infer<typeof draftSchema>;
import { setupStorage } from "./device";
export const draftKey = setupStorage.draft;
export function getDraft(id: string) {
  try {
    const result = draftSchema.safeParse(JSON.parse(localStorage.getItem(draftKey(id)) ?? "null"));
    if (result.success) return result.data;
  } catch {
    /* Skip corrupt device-only choices. */
  }
}
export function blankDraft(mobile: boolean): Draft {
  return {
    version: 1,
    step: "start",
    aims: [],
    tools: [],
    tracking: "both",
    screen: mobile ? "mobile" : "desk",
    assistant: "Codex",
  };
}
export const toolGroups: { title: string; aims: Draft["aims"]; items: Source[]; more?: Source[] }[] = [
  {
    title: "Which AI assistants do you use?",
    aims: ["usage", "build"],
    items: ["codex", "claude", "hermes", "openclaw"],
    more: [
      "cursor",
      "copilot",
      "anthropic",
      "openai",
      "gemini",
      "agentFeed",
      "openrouter",
      "openrouterFile",
      "paperclip",
    ],
  },
  { title: "Where is your code?", aims: ["build"], items: ["github", "gitlab", "bitbucket"] },
  {
    title: "Where do you keep tasks?",
    aims: ["plan", "build", "habits"],
    items: ["todoist", "google", "microsoft", "linear"],
    more: ["trello", "asana", "clickup", "notion", "jira"],
  },
  {
    title: "Which calendars do you check?",
    aims: ["plan", "focus", "habits"],
    items: ["googleCalendar", "outlook"],
  },
  { title: "Do you track your time?", aims: ["focus"], items: ["toggl", "clockify", "wakatime", "rescuetime"] },
  {
    title: "What do you run?",
    aims: ["system"],
    items: ["docker", "n8n", "homeassistant", "kuma"],
    more: ["site", "prometheus", "tailscale", "ollama", "dropbox", "oneDrive", "googleDrive"],
  },
];
export function journey(draft: Draft) {
  const values: Draft["step"][] = ["start", "where"];
  if (
    draft.tracking !== "manual" &&
    (!draft.aims.length || draft.tools.length || draft.aims.some((a) => a !== "personal"))
  )
    values.push("tools");
  if (draft.aims.includes("personal")) values.push("wearable");
  values.push("review");
  return values;
}
export function selection(d: Draft): SetupPlan {
  const tools = d.tracking === "manual" ? [] : d.tools;
  // People may skip the first question and start with their tools.
  const aims = d.aims.length
    ? d.aims
    : toolGroups
        .filter((g) => [...g.items, ...(g.more ?? [])].some((source) => tools.includes(source)))
        .map((g) => g.aims[0]);
  return {
    version: 1,
    aims: aims.length ? [...new Set(aims)] : ["plan"],
    screen: d.screen,
    tracking: d.tracking,
    tools,
  };
}
// The proposal stays intact for Back. Only choices the owner kept can
// contribute to layout suggestions, reminders or a saved draft.
export type ToolChoice = { manual: boolean; selected: Source[] };
export function reviewSelection(proposal: SetupPlan, choice?: ToolChoice): SetupPlan {
  if (!choice && proposal.tracking !== "manual") return proposal;
  if (!choice || choice.manual) return { ...proposal, tracking: "manual", tools: [] };
  return {
    ...proposal,
    tracking: proposal.tracking === "manual" ? "both" : proposal.tracking,
    tools: choice.selected,
  };
}

// A readable local database may be empty. Keep the setup reminder until a
// measured row exists, without treating the connection itself as broken.
export function setupReadingReady(s: Connection, now: number, refresh: string) {
  if (connectionHealth(s, now, refresh).state !== "connected") return false;
  if (s.config.source !== "codex" && s.config.source !== "claude") return true;
  if (s.usageSummary)
    return [s.usageSummary.latest, s.usageSummary.next].some((at) => at && Date.parse(at) <= now);
  return !!s.data?.usage.some((r) => r.tokenState !== "missing" && Date.parse(r.at) <= now);
}

export const readyConnections = (rows: Connection[], now: number, refresh: string) =>
  rows.filter((s) => connectionHealth(s, now, refresh).state === "connected");
function recentToken(now: number) {
  const first = new Date(Date.parse(calendarClock.day(now)) - 29 * 86400_000).toISOString().slice(0, 10);
  return (r: { at: string; tokenState?: string }) => {
    const stamp = Date.parse(r.at);
    if (stamp > now || stamp < now - 31 * 86400_000 || r.tokenState === "missing") return false;
    return calendarClock.day(stamp) >= first;
  };
}
export function sourceWidgets(s: Connection, now = Date.now()): Widget[] {
  const source = s.config.source,
    d = s.data;
  if (!s.config.enabled || s.error || s.auth === "needed" || !d || !s.updated) return [];
  const widgets = new Set<Widget>();
  if (s.usageSummary) {
    const usable = recentToken(now);
    if ([s.usageSummary.latest, s.usageSummary.next].some((at) => at && usable({ at }))) widgets.add("usage");
  } else if (d.usage.length && d.usage.some(recentToken(now))) widgets.add("usage");
  if (d.jobs.length) widgets.add("jobs");
  if (d.agent) widgets.add("agents");
  if (d.calendar) widgets.add("calendar");
  if (d.items.some((i) => ["task", "issue", "review"].includes(i.kind))) widgets.add("reviews");
  if (d.capacity?.length) widgets.add("cloudStorage");
  if (source === "github" && d.items.some((i) => ["build", "release"].includes(i.kind)))
    widgets.add("builds");
  if (source === "weather") widgets.add("weather");
  if (source === "docker") widgets.add("docker");
  if (["site", "kuma", "tailscale", "prometheus"].includes(source)) widgets.add("services");

  return [...widgets];
}
type Evidence = {
  connections: Connection[];
  planner?: Planner;
  tasks?: Todos;
  selectedWork?: boolean;
  personal: boolean;
  quota: boolean;
  calendars: boolean;
  deadline: boolean;
  preview: boolean;
  personalInsights?: boolean;
  budget?: number;
};
export const mergeOptions = {
  suggest: "Use suggested layout",
  append: "Add to Home",
  keep: "Keep current layout",
};
export type Policy = keyof typeof mergeOptions;
export function suggestedLayout(
  base: Layout,
  plan: SetupPlan,
  e: Evidence,
  policy: Policy,
  exclude: Widget[] = [],
) {
  const goals = plan.aims;
  const mobile = plan.screen === "mobile",
    wide = plan.screen === "display";
  const tracking = plan.tracking !== "manual";
  const selected = tracking
    ? e.connections.filter((s) => plan.tools?.includes(s.config.source))
    : [];
  const linked = new Set<Widget>(selected.flatMap((s) => sourceWidgets(s)));
  const proposed = plan.create;
  const activeGoals = proposed?.goal || e.planner?.goals.some((g) => !g.data.archived);
  const choices = new Map<Widget, { lane: Column; size: Size }>();
  const add = (id: Widget, lane: Column, size: Size = "medium") => {
    if (!choices.has(id)) choices.set(id, { lane, size });
  };
  const supported = new Set<Widget>([
    "todos",
    "focus",
    "calendar",
    "note",
    "clock",
    "year",
    "custom",
    "projects",
    "briefing",
    "week",
    "notes",
    "focusQueue",
    "habits",
    "goalGauge",
    "activity",
    "counters",
    "bookmarks",
    "stopwatch",
    "zones",
    "focusStats",
    "output",
  ]);
  if (e.personal) for (const id of ["twin", "health", "sleep"] as const) supported.add(id);
  const quotaReady =
    (e.quota && tracking) ||
    !!e.planner?.allowances?.some((r) => {
      const p = r.data.points.at(-1);
      return p && p.at <= Date.now() && (!p.reset || p.reset > Date.now());
    });
  if (quotaReady) supported.add("quota");
  if (e.deadline) supported.add("deadline");
  if (!e.preview)
    for (const id of ["status", "resources", "storage", "backups", "network"] as const) supported.add(id);
  if (e.tasks?.projects?.some((p) => !p.archived) || proposed?.project)
    for (const id of ["trajectory", "milestones"] as const) supported.add(id);
  if (e.planner?.agents.length) supported.add("agents");
  if (e.planner?.jobs.length || proposed?.automation || linked.has("jobs"))
    for (const id of ["automationGauge", "jobs"] as const) supported.add(id);
  const usable = recentToken(Date.now());
  if (
    e.planner?.usage.some(({ data: r }) => r.input + r.output + r.cacheRead + r.cacheWrite > 0 && usable(r))
  )
    supported.add("usage");
  linked.forEach((id) => supported.add(id));
  // Explicit choices only. Don't expand automatic suggestions or inspect raw
  // session history. A source summary cannot prove matching prices or insights.
  if (plan.widgets?.length) {
    for (const s of selected) {
      const { config, data } = s;
      if (!config.enabled || s.error || s.auth === "needed" || !data || !s.updated) continue;
      if (monitoringSource(config.source)) supported.add("serverMonitor");
      if (readsCommits(s) && data.items.some((i) => i.kind === "commit")) supported.add("commits");
      if (config.source === "site" && config.history &&
          s.observations?.some((o) => o.result === "success" || o.result === "failed"))
        supported.add("uptime");
      if (s.usageSummary?.count || data.usage.length) supported.add("budget");
    }
    if (e.budget || e.planner?.usage.length) supported.add("budget");
    if (e.selectedWork || proposed?.tasks?.length || e.tasks?.items?.some((t) => !t.completedAt)) supported.add("distribution");
    const hasWork =
      supported.has("trajectory") || supported.has("usage") || supported.has("distribution") ||
      supported.has("jobs") || activeGoals || proposed?.routine || e.planner?.routines?.length ||
      e.tasks?.items?.length || e.planner?.time?.length;
    if (hasWork && (!e.personalInsights || goals.includes("personal"))) supported.add("insight");
  }
  const usageFirst = goals.length === 1 && goals[0] === "usage" && (quotaReady || supported.has("usage"));
  // An imported plan cannot make Atlas poll an unavailable source, add a
  // hidden private reading, or overwrite an existing widget's configuration.
  const held: Widget[] = [];
  for (const w of plan.widgets ?? []) {
    if (!supported.has(w.id) || (["health", "sleep", "twin"].includes(w.id) && !goals.includes("personal")))
      held.push(w.id);
    else add(w.id, w.lane, w.size);
  }
  if (!choices.size) {
    const connected = (id: Widget) => linked.has(id);
    if (goals.includes("personal") && e.personal) add("twin", "center", mobile ? "medium" : "large");
    if (goals.includes("build") || proposed?.project)
      add("projects", choices.has("twin") ? "left" : "center");
    if (goals.includes("plan") || goals.includes("build") || proposed?.tasks || e.selectedWork || !goals.length)
      add("todos", choices.size ? "right" : "center", mobile ? "medium" : "large");
    if (goals.includes("usage") || goals.includes("build")) {
      // The right lane appears first on small screens. Separate the two
      // charts on a computer so a single scratchpad cannot take half of it.
      if (quotaReady) add("quota", usageFirst && mobile ? "right" : "left");
      if (supported.has("usage")) add("usage", usageFirst ? (mobile ? "right" : "center") : "left");
      if (connected("jobs") || proposed?.automation) add("jobs", "center");
      if (connected("agents")) add("agents", "center");
      if (connected("builds")) add("builds", "right");
    }
    if (goals.includes("system")) {
      if (!e.preview) add("status", "left");
      if (connected("docker")) add("docker", "center");
      if (connected("services")) add("services", "right");
      if (connected("cloudStorage")) add("cloudStorage", "left");
    }
    if (goals.includes("habits") || proposed?.routine) add("habits", "right");
    if ((goals.includes("habits") || proposed?.goal) && activeGoals) add("goalGauge", "center", "small");
    if (goals.includes("focus") || choices.size < 3) add("focus", "left", wide ? "medium" : "small");
    if (!choices.has("todos") && (usageFirst || goals.includes("focus") || choices.size < 3))
      add("todos", usageFirst && !mobile ? "right" : "center", "large");
    if (connected("reviews")) add("reviews", "right");
    if (goals.includes("plan") || connected("calendar") || e.calendars) add("calendar", "right");
    if (wide || (!choices.has("twin") && choices.size < 6)) add("clock", "left", wide ? "medium" : "small");
    if (wide && choices.size < 7) add("briefing", "center");
    if (choices.size < 6) add("note", choices.has("calendar") || usageFirst ? "center" : "right", "small");
    // Reserve room for tasks on a busy day. A clock is useful above a
    // schedule, but takes almost a full screen when alone in its lane.
    const count = (lane: Column) => [...choices.values()].filter((item) => item.lane === lane).length;
    if (
      choices.has("clock") &&
      count("left") === 1 &&
      count("right") > 1 &&
      choices.get("calendar")?.lane === "right"
    ) {
      choices.set("calendar", { lane: "left", size: "medium" });
    }
  }
  const picked = [...choices.keys()].filter((w) => !exclude.includes(w));
  const append = policy === "append";
  const lanes: Layout["lanes"] = { left: [], center: [], right: [] };
  const sizes: Layout["sizes"] = { ...base.sizes },
    settings: Layout["settings"] = { ...base.settings };
  if (append) for (const c of columns) lanes[c] = visible(base, c);
  for (const id of picked) {
    if (append && !base.hidden.includes(id)) continue;
    const { lane, size } = choices.get(id)!;
    lanes[lane].push(id);
    if (!append || !sizes[id]) sizes[id] = size;
    if (!settings[id]) {
      if (id === "todos") settings[id] = ["day"];
      if (id === "reviews") settings[id] = ["all"];
      if (id === "projects") settings[id] = [mobile || wide ? "list" : "cards"];
      if (id === "calendar") settings[id] = [wide ? "agenda" : "today"];
      if (id === "usage") {
        const byProvider =
          usageFirst &&
          !linked.has("usage") &&
          !e.planner?.usage.some(({ data }) => data.model && usable(data));
        settings[id] = [goals.includes("build") ? "project" : byProvider ? "provider" : "model", "range:30"];
      }
      if (id === "clock" && mobile) settings.clock = ["local", "zone:off"];
    }
  }
  const hidden = widgetIds.filter((w) => !picked.includes(w) && (!append || base.hidden.includes(w)));
  for (const id of hidden) lanes[locationOf(base, id)].push(id);
  const layout: Layout =
    policy === "keep" || hidden.length === widgetIds.length
      ? base
      : { lanes, hidden, sizes, settings, ...(append && base.geometry ? { geometry: base.geometry } : {}) };
  return {
    layout: decodeLayout(layout),
    held,
    recommended: [...choices.keys()],
    newOnes: picked.filter((id) => base.hidden.includes(id)),
    picked,
  };
}
