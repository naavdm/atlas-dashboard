import type { OriginalDay, Todo } from "@shared/todos";
import type { dailyTime } from "@shared/time-ledger";
import { onDay } from "./task-list";
import { calendarClock } from "./zoned";

type Activity = { key: string; taskId?: string; title: string; ms: number; count: number };
export type DailyCredit = ReturnType<typeof dailyTime>[number];
type Group = {
  project: string;
  taskOnly: boolean;
  ms: number;
  activities: Map<string, Activity>;
  unassigned: DailyCredit[];
};

// Use the same daily credits as Time. Never resolve overlaps within each
// project separately, or infer a historical project from a task's current one.
export function reviewTime(
  daily: ReturnType<typeof dailyTime>,
  tasks: Todo[],
  today: string,
  clock = calendarClock,
) {
  const { start, end } = clock.bounds(today);
  const names = new Map(tasks.map((task) => [task.id, task.title]));
  const groups = new Map<string | null, Group>();
  let total = 0;
  for (const row of daily) {
    const at = Date.parse(row.at);
    if (at < start || at >= end || !row.creditedMs) continue;
    const project = row.project;
    // A real task can stand on its own. Never create a synthetic project
    // or combine it with a user-created project bearing the same label.
    const taskOnly = !project && !!row.taskId && names.has(row.taskId);
    const bucket = taskOnly ? null : project;
    let group = groups.get(bucket);
    if (!group) {
      group = { project, taskOnly, ms: 0, activities: new Map(), unassigned: [] };
      groups.set(bucket, group);
    }
    if (!project && !taskOnly) group.unassigned.push(row);
    const key = row.taskId ? "task:" + row.taskId : "activity:" + row.title;
    const activity = group.activities.get(key) ?? {
      key,
      taskId: row.taskId || undefined,
      title: (row.taskId && names.get(row.taskId)) || row.title || "Untitled activity",
      ms: 0,
      count: 0,
    };
    activity.count++;
    activity.ms += row.creditedMs;
    group.activities.set(key, activity);
    group.ms += row.creditedMs;
    total += row.creditedMs;
  }
  const projects = [...groups.values()]
    .sort((a, b) => b.ms - a.ms || a.project.localeCompare(b.project))
    .map(({ project, taskOnly, unassigned, ms, activities }) => ({
      project,
      taskOnly,
      unassigned,
      ms,
      rows: [...activities.values()].sort((a, b) => b.ms - a.ms || a.title.localeCompare(b.title)),
    }));
  return { total, projects };
}

// Compare like with like. Reuse the credited project rows (including hidden
// groups), but join by task ID even if the task moved between projects.
export function reviewPlan(
  report: ReturnType<typeof reviewTime>,
  tasks: Todo[],
  today: string,
  clock = calendarClock,
  original?: OriginalDay,
) {
  const credits = new Map<string, number>();
  for (const project of report.projects) {
    for (const { taskId, ms } of project.rows) {
      if (taskId) credits.set(taskId, (credits.get(taskId) ?? 0) + ms);
    }
  }
  const { start, end } = clock.bounds(today);
  let planned = 0,
    tracked = 0,
    outside = 0,
    unestimated = 0;
  const rows = [],
    withoutEstimate = [];
  const baseline = original?.day === today ? original : undefined;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const compared =
    baseline?.tasks ??
    tasks
      .filter((task) => {
        const finished = task.completedAt ? Date.parse(task.completedAt) : null;
        return onDay(task, today) && (finished === null || (finished >= start && finished < end));
      })
      .map((t) => ({ id: t.id, minutes: t.meta?.minutes ?? 0 }));

  // Consume each task's time once. Deleted tasks keep their estimate, but
  // never retrieve private titles or guess from similar-looking entries.
  for (const { id, minutes } of compared) {
    const task = byId.get(id);
    const ms = credits.get(id) ?? 0;
    credits.delete(id);
    const estimate = minutes * 60000;
    const row = {
      id,
      title: task?.title ?? "Removed task",
      project: task?.project ?? "",
      estimate,
      ms,
      done: !!task?.completedAt,
    };
    if (!estimate) {
      withoutEstimate.push(row);
      unestimated += ms;
      continue;
    }
    planned += estimate;
    tracked += ms;
    rows.push(row);
  }
  const outsideTasks = new Map<string, string>();
  for (const [id, ms] of credits) {
    const task = byId.get(id);
    if (!task) continue;
    outsideTasks.set(id, task.title);
    outside += ms;
  }
  // Entries that can't be associated with an identifiable task stay separate.
  const unlinked = report.total - tracked - outside - unestimated;
  rows.sort(
    (a, b) =>
      Math.max(0, b.ms - b.estimate) - Math.max(0, a.ms - a.estimate) ||
      b.ms - a.ms ||
      a.title.localeCompare(b.title),
  );
  return {
    planned,
    tracked,
    outside,
    outsideTasks,
    unestimated,
    missing: withoutEstimate.length,
    withoutEstimate,
    unlinked,
    rows,
  };
}
