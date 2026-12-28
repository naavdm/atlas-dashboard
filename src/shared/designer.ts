import { z } from "zod";
import { homeDeadlineSchema } from "./atlas-home";
import type { Todo } from "./todos";
import { colors } from "./projects";

export const slots = ["customA", "customB", "customC", "customD"] as const;
export type Slot = (typeof slots)[number];
export const signals = {
  tasks: "Tasks completed",
  time: "Time logged",
  focus: "Focus minutes",
  routines: "Routine check-ins",
  tokens: "AI tokens",
  cost: "Recorded AI spend",
  billed: "Reported AI charges",
  subscription: "AI subscription fees",
  estimate: "AI cost estimates",
  equivalent: "AI equivalent at API rates",
  automated: "Automation tokens",
  reasoning: "Reasoning tokens",
  cacheRead: "Cached input tokens",
  cacheWrite: "Cache creation tokens",
  calls: "AI requests",
  tools: "AI tool calls",
  manual: "Manual or file data",
  metric: "Connected JSON metric",
  checklist: "Task checklist",
  countdown: "Countdown",
};
export const units = {
  tasks: "tasks",
  time: "min",
  focus: "min",
  routines: "check-ins",
  tokens: "tokens",
  cost: "USD",
  billed: "USD",
  subscription: "USD",
  estimate: "USD",
  equivalent: "USD",
  automated: "tokens",
  reasoning: "tokens",
  cacheRead: "tokens",
  cacheWrite: "tokens",
  calls: "requests",
  tools: "calls",
  manual: "",
  metric: "",
  checklist: "",
  countdown: "",
};
export const charts = {
  number: "Number",
  ring: "Progress ring",
  meter: "Progress bar",
  line: "Line chart",
  bar: "Bar chart",
  table: "Table",
  heat: "Heatmap",
  signal: "Target status",
};
export const summaries = {
  sum: "Total",
  mean: "Mean per recorded day",
  latest: "Latest day",
  peak: "Highest day",
};
const limit = 1e16;
const short = (n: number) =>
  z
    .string()
    .trim()
    .max(n)
    .regex(/^[^\x00-\x1f\x7f]*$/);
const measurement = z
  .object({ day: homeDeadlineSchema.shape.dueDate, value: z.number().min(0).max(limit) })
  .strict();
export const seriesSchema = z
  .array(measurement)
  .max(1000)
  .refine((rows) => new Set(rows.map((r) => r.day)).size === rows.length);
export const checklistFilters = {
  open: "All open",
  day: "My Day",
  today: "Due today",
  late: "Overdue",
  priority: "High and urgent",
};
export const clocks = {
  date: "Choose a date",
  deadline: "Saved deadline",
  project: "Project target",
  goal: "Goal due date",
};
const countdown = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("date"), date: homeDeadlineSchema.shape.dueDate }).strict(),
  z.object({ kind: z.literal("deadline"), id: z.string().uuid() }).strict(),
  z.object({ kind: z.literal("project") }).strict(),
  z.object({ kind: z.literal("goal"), id: z.string().uuid() }).strict(),
]);
const display = {
  filter: z.enum(Object.keys(checklistFilters) as (keyof typeof checklistFilters)[]).optional(),
  color: z.enum(colors),
  source: z.enum(Object.keys(signals) as (keyof typeof signals)[]),
  chart: z.enum(Object.keys(charts) as (keyof typeof charts)[]),
  summary: z.enum(Object.keys(summaries) as (keyof typeof summaries)[]),
  days: z.enum(["1", "7", "14", "30", "90", "365"]),
};
const starter = z
  .object({ format: z.literal("atlas-widget"), version: z.literal(1), ...display })
  .strict()
  .refine((w) => (w.source === "checklist" ? !!w.filter : !w.filter))
  .refine((w) => !isAction(w.source) || w.chart === "number");
export const designerSchema = z
  .object({
    id: z.string().uuid(),
    slot: z.enum(slots),
    title: short(36).min(1),
    ...display,
    countdown: countdown.optional(),
    metricId: z.string().uuid().optional(),
    unit: short(18),
    project: short(48),
    // A project filter must never expand to the full workspace on deletion.
    awaitingProject: z.literal(true).optional(),
    target: z.number().positive().max(limit).nullable(),
    values: seriesSchema,
  })
  .strict()
  .refine(
    (w) =>
      !w.awaitingProject ||
      (!w.project &&
        !["routines", "manual", "metric"].includes(w.source) &&
        (w.source !== "countdown" || w.countdown?.kind === "project")),
  )
  .refine((w) => !needsTarget(w.chart) || !!w.target)
  .refine((w) => (w.source === "metric" ? !w.project && !!w.metricId : !w.metricId))
  .refine((w) => (w.source === "checklist" ? !!w.filter : !w.filter))
  .refine((w) => !isAction(w.source) || (w.chart === "number" && w.target === null))
  .refine((w) =>
    w.source === "countdown"
      ? !!w.countdown && (w.countdown.kind === "project" ? !!w.project || !!w.awaitingProject : !w.project)
      : !w.countdown,
  );
export type Design = z.infer<typeof designerSchema>;
export type Series = Design["values"];
export function isAction(source: string) {
  return source === "checklist" || source === "countdown";
}
// A template is a public description. No UUID, user-provided strings or measurements can cross this boundary.
export function shareDesign({ filter, color, source, chart, summary, days }: Design) {
  return JSON.stringify(
    starter.parse({ format: "atlas-widget", version: 1, color, source, chart, summary, days, filter }),
    null,
    2,
  );
}
export function readDesign(raw: string, slot: Slot): Design {
  if (raw.length > 8192) throw Error("Design file too large.");
  const { filter, color, source, chart, summary, days } = starter.parse(JSON.parse(raw));
  return {
    id: crypto.randomUUID(),
    title: "",
    slot,
    source,
    chart,
    color,
    summary,
    days,
    filter,
    target: null,
    project: "",
    unit: units[source],
    values: [],
    countdown: source === "countdown" ? { kind: "date", date: "" } : undefined,
  };
}
export function selectTasks(w: Design, tasks: Todo[], today: string) {
  if (w.awaitingProject) return [];
  const rank = { urgent: 0, high: 1, normal: 2, low: 3 };
  const due = (t: Todo) => (t.dueDate ?? "z") + (t.meta?.time ?? "z");
  return tasks
    .filter((t) => {
      if (t.completedAt || (w.project && w.project !== t.project)) return false;
      if (w.filter === "today") return t.dueDate === today;
      if (w.filter === "day") return t.dueDate === today || t.meta?.planned === today;
      if (w.filter === "late") return !!t.dueDate && t.dueDate < today;
      if (w.filter === "priority") return t.meta?.priority === "urgent" || t.meta?.priority === "high";
      return true;
    })
    .sort(
      (a, b) =>
        due(a).localeCompare(due(b)) ||
        rank[a.meta?.priority ?? "normal"] - rank[b.meta?.priority ?? "normal"],
    );
}
export function countdownText(date: string, today: string) {
  const n = Math.round((Date.parse(date) - Date.parse(today)) / 86400000);
  return n === 0
    ? "Today"
    : Math.abs(n) + (Math.abs(n) === 1 ? " day" : " days") + (n > 0 ? " left" : " past");
}
export function needsTarget(k: string) {
  return ["meter", "ring", "signal"].includes(k);
}
export function readSeries(text: string, today: string) {
  let raw: unknown;
  if (text.trim().startsWith("[")) raw = JSON.parse(text);
  else {
    const lines = text
      .replace(/^\ufeff/, "")
      .trim()
      .split(/\r?\n/);
    if (!/^date,value$/i.test(lines.shift() ?? "")) throw Error("CSV requires date,value headings.");
    raw = lines.map((line) => {
      const parts = line.split(",");
      return {
        day: parts[0],
        value: parts.length === 2 && /^\d+(?:\.\d+)?$/.test(parts[1]) ? Number(parts[1]) : NaN,
      };
    });
  }
  const parsed = seriesSchema.safeParse(raw);
  if (!parsed.success || !parsed.data.length || parsed.data.some((r) => r.day > today))
    throw Error("Provide up to 1,000 unique dates through today and non-negative numeric values.");
  return parsed.data.sort((a, b) => a.day.localeCompare(b.day));
}
export function combine(current: Series, changes: Series) {
  const next = Array.from(new Map([...current, ...changes].map((r) => [r.day, r])).values()).sort((a, b) =>
    a.day.localeCompare(b.day),
  );
  if (next.length > 1000) throw Error("The combined data exceeds 1,000 dates. Remove old points first.");
  return next;
}
export function aggregate(rows: Series, method: Design["summary"]) {
  if (!rows.length) return null;
  if (method === "peak") return Math.max(...rows.map((r) => r.value));
  if (method === "latest") return rows.at(-1)!.value;
  return rows.reduce((n, r) => n + r.value, 0) / (method === "sum" ? 1 : rows.length);
}
