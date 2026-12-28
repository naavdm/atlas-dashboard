import type { Project } from "./projects";
import type { Todo, Todos } from "./todos";
import { progress, finishedProject, type Report } from "./tracking";
import { counted } from "./wording";

function group<T extends { project: string }>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const list = groups.get(row.project) ?? [];
    list.push(row);
    groups.set(row.project, list);
  }
  return groups;
}

export function summarize(projects: Project[], data: Pick<Todos, "items" | "reports">) {
  const groups = group<Todo>(data.items);
  const claims = group<Report>(data.reports ?? []);
  return new Map(
    projects.map((p) => {
      const tasks = groups.get(p.name) ?? [];
      const reports = claims.get(p.name) ?? [];
      const tracked = progress(p, tasks, reports);
      const pending = reports.filter((r) => r.state === "pending").length;
      return [p.name, { p, tracked, tasks, pending, finished: finishedProject(p, tracked.value) }];
    }),
  );
}

// Compute dependencies before filtering the list so a hidden prerequisite
// still contributes to the schedule. Never treat a missing value as zero.
export function portfolio(projects: Project[], data: Pick<Todos, "items" | "reports">, today: string) {
  const all = summarize(projects, data);
  return Array.from(all.values(), (row) => {
    const { p, finished, tasks, pending } = row;
    const released = p.tracking?.status === "released";
    const open = tasks.filter((t) => !t.completedAt);
    const lateTasks = open.filter((t) => t.dueDate && t.dueDate < today);
    const unfinished = p.milestones.filter((m) => !m.done);
    const dated = unfinished.filter((m) => !!m.date).sort((a, b) => a.date!.localeCompare(b.date!));
    const lateSteps = released ? [] : dated.filter((m) => m.date! < today);
    const upcoming = released
      ? []
      : dated
          .filter((m) => m.date! >= today)
          .map((m) => ({ day: m.date!, name: m.title, kind: "Milestone" }));
    if (!finished && p.target && p.target >= today)
      upcoming.push({ day: p.target, name: p.release || "Project target", kind: "Release" });
    const lateTarget = !!(p.target && !finished && p.target < today);
    const waiting = finished ? [] : (p.tracking?.depends ?? []).filter((dep) => !all.get(dep)?.finished);
    const deadline = p.tracking?.start ?? p.target;
    const risks = waiting.filter((dep) => {
      const target = all.get(dep)?.p.target;
      return target && deadline && target > deadline;
    });
    const blocked = !released && (p.tracking?.status === "blocked" || !!p.tracking?.blockers);
    const concerns = [
      lateTarget && "Past target",
      blocked && "Blockers recorded",
      risks.length > 0 && counted(risks.length, "timing conflict"),
      waiting.length > risks.length && "Waiting on " + counted(waiting.length - risks.length, "project"),
      lateSteps.length > 0 && counted(lateSteps.length, "late milestone"),
      lateTasks.length > 0 && counted(lateTasks.length, "overdue task"),
      pending > 0 && counted(pending, "report") + " to review",
    ].filter((s): s is string => !!s);
    const dates = [...lateTasks.map((t) => t.dueDate!), ...lateSteps.map((m) => m.date!)];
    if (lateTarget) dates.push(p.target!);
    return {
      ...row,
      open: open.length,
      concerns,
      waiting,
      risks,
      lateTarget,
      earliest: dates.sort()[0] as string | undefined,
      upcoming,
    };
  });
}
export type PortfolioRow = ReturnType<typeof portfolio>[number];
