import type { Todos } from "@shared/todos";
import { reviewPlan, reviewTime, type DailyCredit } from "./review-time";
import { calendarClock } from "./zoned";
import { shift } from "./dates";

export type OutsideEntry = {
  day: string;
  taskId: string;
  task: string;
  record: DailyCredit;
};

type Project = { name: string; estimate: number; ms: number };

// Use the same ID joins and overlap-adjusted credits as Review today. Don't
// fall back to today's editable task list when a historical plan is missing.
export function weeklyReview(
  daily: DailyCredit[],
  todos: Pick<Todos, "items" | "originalDays">,
  last: string,
  clock = calendarClock,
) {
  const first = shift(last, -6);
  const outsideEntries: OutsideEntry[] = [];
  const plans = new Map(todos.originalDays?.map((plan) => [plan.day, plan]));
  const projects = new Map<string, Project>();
  const { start } = clock.bounds(first),
    { end } = clock.bounds(last);
  const byDay = new Map<string, DailyCredit[]>();
  for (const entry of daily) {
    const at = Date.parse(entry.at);
    if (!(at >= start && at < end) || !entry.creditedMs) continue;
    const day = clock.day(at);
    const entries = byDay.get(day) ?? [];
    entries.push(entry);
    byDay.set(day, entries);
  }
  let coverage = 0,
    planned = 0,
    total = 0,
    matched = 0,
    outside = 0,
    unestimated = 0,
    unlinked = 0,
    noPlan = 0,
    samples = 0,
    error = 0,
    estimated = 0;
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = shift(first, i);
    const original = plans.get(day);
    const entries = byDay.get(day) ?? [];
    const report = reviewTime(entries, todos.items, day, clock);
    total += report.total;
    if (!original) {
      noPlan += report.total;
      return { day, total: report.total, plan: null };
    }
    const plan = reviewPlan(report, todos.items, day, clock, original);
    // Only the daily comparison decides membership. Keep the credited slice
    // and recorded project even when the task was subsequently moved.
    for (const record of entries) {
      const taskId = record.taskId;
      if (!taskId) continue;
      const task = plan.outsideTasks.get(taskId);
      if (task !== undefined) outsideEntries.push({ day, taskId, task, record });
    }
    coverage++;
    planned += plan.planned;
    matched += plan.tracked;
    outside += plan.outside;
    unestimated += plan.unestimated;
    unlinked += plan.unlinked;
    for (const row of plan.rows) {
      estimated++;
      // A repeated task has a separate budget each day. Missing logs aren't
      // evidence of fast completion and don't count as estimation samples.
      if (row.ms) {
        samples++;
        error += Math.abs(row.ms - row.estimate);
      }
      const project = projects.get(row.project) ?? { name: row.project, estimate: 0, ms: 0 };
      project.estimate += row.estimate;
      project.ms += row.ms;
      projects.set(row.project, project);
    }
    return { day, total: report.total, plan };
  });
  return {
    first,
    last,
    days,
    coverage,
    planned,
    total,
    matched,
    outside,
    outsideEntries,
    unestimated,
    unlinked,
    noPlan,
    samples,
    estimated,
    meanError: samples ? error / samples : null,
    projects: [...projects.values()].sort(
      (a, b) => b.ms - b.estimate - (a.ms - a.estimate) || b.ms - a.ms || a.name.localeCompare(b.name),
    ),
  };
}

// An empty project name is a real bucket. Use undefined for the whole week.
export function groupOutside(entries: OutsideEntry[], by: "task" | "project", day?: string) {
  const groups = new Map<string, { key: string; label: string; ms: number; entries: OutsideEntry[] }>();
  const all = entries
    .filter((row) => !day || row.day === day)
    .sort((a, b) => b.day.localeCompare(a.day) || b.record.creditedMs - a.record.creditedMs);
  let total = 0;
  for (const row of all) {
    const { record } = row;
    const key = by === "task" ? row.taskId : record.project;
    const label = by === "task" ? row.task : record.project;
    const group = groups.get(key) ?? { key, label, ms: 0, entries: [] };
    group.ms += record.creditedMs;
    group.entries.push(row);
    total += record.creditedMs;
    groups.set(key, group);
  }
  return {
    all,
    total,
    groups: [...groups.values()].sort((a, b) => b.ms - a.ms || a.label.localeCompare(b.label)),
  };
}
