import { z } from "zod";
import {
  comparableProgress,
  matchesReading,
  progressMethod,
  type ProgressPoint,
} from "../shared/progress-history";

const percent = z.int().min(0).max(100).nullable();
const method = z.union([progressMethod, z.literal("legacy")]);
const reading = z.strictObject({
  at: z.int().min(-8640000000000000).max(8640000000000000),
  value: percent,
  method,
  link: z.enum(["start", "same", "gap", "scope", "restored", "order", "legacy"]),
});
export const series = z.strictObject({
  current: percent,
  method,
  aligned: z.boolean(),
  truncated: z.boolean(),
  points: z.array(reading).max(12),
});
export type Series = z.infer<typeof series>;
type Reading = z.infer<typeof reading>;
const methodName: Record<Reading["method"], string> = {
  manual: "Manual estimate",
  hybrid: "Combined sources",
  auto: "Automatic",
  tasks: "Tasks",
  weighted: "Weighted milestones",
  milestones: "Milestones",
  agent: "Approved report",
  github: "Repository milestone",
  legacy: "Older record",
};
export const basis = (m: Reading["method"]) => methodName[m];
export const boundary: Record<Reading["link"], string> = {
  start: "First reading shown",
  same: "Same measurement",
  gap: "Missing reading",
  scope: "Scope or measure changed",
  restored: "Restored data",
  order: "Dates out of order",
  legacy: "Earlier scope unavailable",
};
function measure(r: ProgressPoint): Reading["method"] {
  const c = r.calculation;
  if (!c)
    return r.basis === "Manual estimate" ? "manual" : r.basis === "Reviewed report" ? "agent" : "legacy";
  return c.method === "auto" ? c.parts[0].source : c.method;
}
function link(prev: ProgressPoint | undefined, r: ProgressPoint): Reading["link"] {
  if (r.reconciled || prev?.reconciled) return "restored";
  if (r.percent === null || prev?.percent === null) return "gap";
  if (!prev) return "start";
  if (Date.parse(r.at) <= Date.parse(prev.at)) return "order";
  if (measure(prev) === "legacy" || measure(r) === "legacy") return "legacy";
  return comparableProgress(prev, r) ? "same" : "scope";
}
// Tracker records are newest first. Never re-sort a damaged series into a plausible trend.
// No raw calculation details, names, scope keys or arbitrary basis strings enter the chart.
export function makeSeries(
  history: ProgressPoint[],
  current: Omit<ProgressPoint, "at">,
  now: number,
): Series {
  const relevant = history.filter((h) => h.name === current.name);
  const recent = relevant
    .slice(0, 12)
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => Date.parse(row.at) <= now)
    .reverse();
  const last = recent.at(-1)?.row;
  const here = { ...current, at: new Date(now).toISOString() };
  const aligned =
    !!last &&
    last === relevant[0] &&
    last.percent === current.percent &&
    (last.calculation
      ? !!current.calculation &&
        comparableProgress(last, here) &&
        matchesReading(last, { ...current.calculation, value: current.percent })
      : last.basis === current.basis && measure(last) !== "legacy");
  return {
    current: current.percent,
    method: measure(here),
    aligned,
    truncated: relevant.length !== recent.length,
    points: recent.map(({ row: r, index }, i) => ({
      at: Date.parse(r.at),
      value: r.percent,
      method: measure(r),
      link: i > 0 && recent[i - 1].index !== index + 1 ? "order" : link(recent[i - 1]?.row, r),
    })),
  };
}
export function movement(data: Series) {
  if (!data.aligned || data.current === null) return;
  const rows = data.points;
  let first = rows.length - 1;
  while (first > 0 && rows[first].link === "same") first--;
  const start = rows[first];
  if (first === rows.length - 1 || !start || start.value === null) return;
  return {
    delta: data.current - start.value,
    from: start.at,
    to: rows[rows.length - 1].at,
    readings: rows.length - first,
  };
}
export const asPercent = (n: number | null) => (n === null ? "No reading" : n + "%");
export function chartSummary(data: Series) {
  const m = movement(data);
  const summary = asPercent(data.current) + " · " + basis(data.method) + ". ";
  if (!m) return summary + "No comparable trend for this reading.";
  return (
    summary +
    (m.delta === 0
      ? "Unchanged"
      : (m.delta > 0 ? "Up " : "Down ") +
        Math.abs(m.delta) +
        " percentage " +
        (Math.abs(m.delta) === 1 ? "point" : "points")) +
    " over the last " +
    m.readings +
    " comparable readings."
  );
}
export function chartText(data: Series, focus?: number) {
  return [
    chartSummary(data),
    "Recorded changes, oldest first. Compare only within the same measurement. No forecast.",
    ...data.points.map(
      (r, i) =>
        (focus === i + 1 ? "→ " : "") +
        (i + 1) +
        ". " +
        new Date(r.at).toISOString() +
        " · " +
        asPercent(r.value) +
        " · " +
        basis(r.method) +
        " · " +
        boundary[r.link],
    ),
    ...(data.truncated ? ["Only recent, dated records are shown."] : []),
  ].join("\n");
}
