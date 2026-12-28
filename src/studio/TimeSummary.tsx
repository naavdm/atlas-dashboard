import { useState } from "react";
import type { Item } from "@shared/planner";
import type { Project } from "@shared/projects";
import { timeValue, elapsedMs } from "@shared/time-ledger";
import { dateKey } from "./metrics";
import { shift } from "./state";
import { useMoney } from "./analytics";
import { Meter, Panel } from "./ui";

type Entry = Item<"time">;
const by = {
  project: "Project",
  taskId: "Task",
  category: "Category",
  kind: "Source",
  goalId: "Goal",
  routineId: "Routine",
} as const;
export const timeKinds = {
  manual: "Manual",
  focus: "Focus timer",
  timer: "Stopwatch",
  toggl: "Toggl Track",
  clockify: "Clockify",
  csv: "CSV",
};
export function timeSource(r: Entry) {
  return r.imported ? (r.imported === true ? timeKinds.csv : timeKinds[r.imported]) : timeKinds[r.kind];
}
export function logged(minutes: number) {
  if (!Number.isInteger(minutes)) {
    // Keep an unfinished minute or hour consistent with the stopwatch and goals.
    const seconds = Math.floor(minutes * 60 + 1e-8);
    if (!seconds) return minutes > 0 ? "<1s" : "0 min";
    if (seconds % 60 === 0) return logged(seconds / 60);
    const h = Math.floor(seconds / 3600),
      m = Math.floor(seconds / 60) % 60;
    return [h && h + "h", m && m + "m", (seconds % 60) + "s"].filter(Boolean).join(" ");
  }
  return minutes >= 60
    ? Math.floor(minutes / 60) + "h" + (minutes % 60 ? " " + (minutes % 60) + "m" : "")
    : minutes + " min";
}
export type TimeNames = Record<"taskId" | "routineId" | "goalId", Map<string, string>>;
export function TimeSummary({
  entries,
  names,
  projects,
  today,
  week,
}: {
  entries: Entry[];
  names: TimeNames;
  projects: Project[];
  today: string;
  week: string;
}) {
  const money = useMoney();
  const [dimension, group] = useState<keyof typeof by>("project");
  const [period, range] = useState("week");
  const [count, show] = useState(5);
  const recent =
    period === "today" ? today : period === "week" ? week : period === "month" ? shift(today, -29) : "";
  const rows = entries.filter((t) => (!recent || dateKey(t.at) >= recent) && dateKey(t.at) <= today);
  const groups = new Map<string, number>();
  for (const row of rows) {
    const key =
      dimension === "kind" && row.imported
        ? typeof row.imported === "string"
          ? row.imported
          : "csv"
        : row[dimension] || "";
    groups.set(key, (groups.get(key) ?? 0) + elapsedMs(row));
  }
  function name(key: string) {
    if (!key) return "Unassigned";
    if (dimension === "kind") return timeKinds[key as keyof typeof timeKinds];
    if (dimension === "project" || dimension === "category") return key;
    return names[dimension].get(key) ?? "Previous " + by[dimension].toLowerCase() + " unavailable";
  }
  const lines = [...groups].sort((a, b) => b[1] - a[1]).map(([key, ms]) => [key, ms / 60000] as const);
  const rates = new Map<string, number>();
  for (const p of projects) if (p.hourlyRate !== undefined) rates.set(p.name, p.hourlyRate);
  const { confirmed, focus, rated, value } = timeValue(rows, rates);
  return (
    <Panel
      title="Where time went"
      tools={
        <select
          className="st-auto"
          aria-label="Time summary period"
          value={period}
          onChange={(e) => {
            range(e.target.value);
            show(5);
          }}
        >
          <option value="today">Today</option>
          <option value="week">This week</option>
          <option value="month">Last 30 days</option>
          <option value="all">All time</option>
        </select>
      }
    >
      <div className="st-between">
        <small>
          {logged(confirmed)} confirmed · {logged(focus)} focus
        </small>
        <select
          className="st-auto"
          aria-label="Group time by"
          value={dimension}
          onChange={(e) => {
            group(e.target.value as keyof typeof by);
            show(5);
          }}
        >
          {Object.entries(by).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      </div>
      {lines.length ? (
        <div>
          {lines.slice(0, count).map(([key, minutes]) => (
            <div className="st-row" key={key}>
              <div className="st-source-note grow">
                <div className="st-between">
                  <strong>{name(key)}</strong>
                  <small>{logged(minutes)}</small>
                </div>
                <Meter label={name(key) + " time share"} value={(100 * minutes) / (confirmed + focus)} />
              </div>
            </div>
          ))}
          {count < lines.length && (
            <button className="st-link" onClick={() => show((n) => n + 20)}>
              Show more · {lines.length - count} left
            </button>
          )}
        </div>
      ) : (
        <small>No logged time for this period.</small>
      )}
      {rated > 0 && (
        <div>
          <div className="st-between">
            <span>Estimated time value</span>
            <strong>{money(value)}</strong>
          </div>
          <small>
            {logged(rated)} of {logged(confirmed)} confirmed time at current project rates. Focus timers excluded.
          </small>
        </div>
      )}
    </Panel>
  );
}
