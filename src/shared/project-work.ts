import { todaySlot, onDay, futureReservation } from "../lib/task-list";
import { priorities, type Project } from "./projects";
import type { Todo } from "./todos";
import type { PortfolioRow } from "./portfolio";

export const unfinishedIds = (tasks: Todo[]) => new Set(tasks.filter((t) => !t.completedAt).map((t) => t.id));

export function workQueue(tasks: Todo[], allTasks: Todo[], today: string, unfinished = unfinishedIds(allTasks)) {
  const blocked = new Set(
    tasks
      .filter(
        (t) =>
          !t.completedAt && (t.meta?.stage === "waiting" || t.meta?.depends.some((id) => unfinished.has(id))),
      )
      .map((t) => t.id),
  );
  const score = (t: Todo) =>
    t.completedAt
      ? 7
      : blocked.has(t.id)
        ? 6
        : t.dueDate && t.dueDate < today
          ? 0
          : t.meta?.stage === "doing"
            ? 1
            : onDay(t, today)
              ? 2
              : futureReservation(t, today)
                ? 5
                : 3;
  const priority = (t: Todo) => priorities.indexOf(t.meta?.priority ?? "normal");
  const rows = [...tasks].sort(
    (a, b) =>
      score(a) - score(b) ||
      priority(a) - priority(b) ||
      todaySlot(a, today).localeCompare(todaySlot(b, today)) ||
      (a.dueDate ?? "z").localeCompare(b.dueDate ?? "z"),
  );
  return { rows, blocked, next: rows.find((t) => !t.completedAt && !blocked.has(t.id)) };
}

// Preserve the queue's ordering and dependency checks across the overview
// and its task filters. An overdue task may also be blocked.
export function projectTaskGroups(work: ReturnType<typeof workQueue>, today: string) {
  const { rows, blocked } = work;
  const open = rows.filter((t) => !t.completedAt);
  return {
    all: rows,
    open,
    doing: open.filter((t) => t.meta?.stage === "doing" && !blocked.has(t.id)),
    blocked: open.filter((t) => blocked.has(t.id)),
    overdue: open.filter((t) => t.dueDate && t.dueDate < today),
    done: rows.filter((t) => t.completedAt),
  };
}

// Prefer an outstanding owner decision to suggesting unrelated new work.
export function milestoneReview(p: Project, work: ReturnType<typeof workQueue>) {
  const lost = p.milestones.find(m => m.work?.needsReview);
  if (lost) return "Review task links · " + lost.title;
  if (!p.milestones.some(m => !m.done && m.work?.mode === "review")) return;
  const completed = new Set(work.rows.filter(t => t.completedAt).map(t => t.id));
  const pending = p.milestones.find(m => !m.done && m.work?.mode === "review" && m.work.ids.every(id => completed.has(id)));
  if (pending) return "Sign off · " + pending.title;
}

export function projectAction(p: Project, work: ReturnType<typeof workQueue>, portfolio: PortfolioRow[]) {
  if (p.archived || p.tracking?.status === "released") return;
  const review = milestoneReview(p, work);
  if (!review && portfolio.some((r) => r.p.name === p.name && r.finished)) return;
  if (p.tracking?.status === "blocked" || p.tracking?.blockers)
    return { kind: "edit", label: "Review project blockers" } as const;
  const dependency = p.tracking?.depends?.find(
    (name) => !portfolio.find((row) => row.p.name === name)?.finished,
  );
  if (dependency) return { kind: "project", label: "Waiting on " + dependency, name: dependency } as const;
  if (p.tracking?.status === "paused") return { kind: "edit", label: "Review paused project" } as const;
  if (review) return { kind: "steps", label: review } as const;
  if (work.next) return { kind: "task", label: work.next.title, task: work.next } as const;
  if (work.blocked.size) {
    const task = work.rows.find((t) => work.blocked.has(t.id))!;
    return { kind: "task", label: "Review blocked task · " + task.title, task } as const;
  }
  const milestone = p.milestones
    .filter((m) => !m.done)
    .sort((a, b) => (a.date ?? "z").localeCompare(b.date ?? "z"))[0];
  if (milestone) return { kind: "edit", label: "Plan work for " + milestone.title } as const;
  return { kind: "new", label: "Plan a task" } as const;
}
