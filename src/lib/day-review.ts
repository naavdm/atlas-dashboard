import type { Planner } from "@shared/planner";
import { routineDue } from "@shared/routine-plan";
import type { DayPlanCommand, OriginalDay, Todo } from "@shared/todos";
import { futureReservation, inMyDay, onDay, nextDay, todaySlot } from "./task-list";
import { calendarClock } from "./zoned";

export function reviewTasks(items: Todo[], today: string, clock = calendarClock) {
  const { start, end } = clock.bounds(today);
  const completed: Todo[] = [];
  const unfinished: Todo[] = [];
  const reserved = new Map<string, string>();
  for (const task of items) {
    if (task.completedAt) {
      const at = Date.parse(task.completedAt);
      if (at >= start && at < end) completed.push(task);
    } else if (inMyDay(task, today)) {
      unfinished.push(task);
      // A deadline can put the same task in My Day and a future plan.
      // Protect that plan, even when it is several days away.
      const future = futureReservation(task, today);
      if (future) reserved.set(task.id, future);
    }
  }
  completed.sort((a, b) => Date.parse(b.completedAt!) - Date.parse(a.completedAt!));
  unfinished.sort(
    (a, b) =>
      Number(reserved.has(a.id)) - Number(reserved.has(b.id)) ||
      todaySlot(a, today).localeCompare(todaySlot(b, today)),
  );
  return { completed, unfinished, reserved };
}

export function reviewRoutines({ routines, checks }: Planner, today: string) {
  const results = new Map(checks.filter((c) => c.day === today).map((c) => [c.id, c.result]));
  return routines
    .filter(({ data }) => routineDue(data, checks, today))
    .map(({ data }) => ({ ...data, result: results.get(data.id) }))
    .sort((a, b) => (a.time ?? "z").localeCompare(b.time ?? "z"));
}

export function carryPlan(today: string, ids: string[], review: ReturnType<typeof reviewTasks>) {
  const selected = new Set(ids);
  if (
    !ids.length ||
    ids.length > 500 ||
    selected.size !== ids.length ||
    review.unfinished.filter((t) => selected.has(t.id) && !review.reserved.has(t.id)).length !== ids.length
  )
    return null;
  return {
    action: "planDay",
    day: nextDay(today),
    selected: ids,
    tasks: [],
    priority: "normal",
    project: "",
    createProject: false,
    target: null,
  } satisfies Omit<DayPlanCommand, "expectedRevision" | "requestId">;
}

// A changed estimate and a move can occur together. Compare identities,
// not titles or array positions. An existing future booking isn't a move.
export function planChanges(original: OriginalDay, items: Todo[], clock = calendarClock) {
  const planned = new Map(original.tasks.map((row) => [row.id, row]));
  const current = new Map(items.map((t) => [t.id, t]));
  const changes = [];
  const { day } = original;
  const { start, end } = clock.bounds(day);
  for (const before of planned.values()) {
    const task = current.get(before.id);
    if (!task) {
      changes.push({ id: before.id, title: "Removed task", status: "Removed", minutes: before.minutes });
      continue;
    }
    const future =
      futureReservation(task, day) ??
      (!onDay(task, day) && task.dueDate && task.dueDate > day ? task.dueDate : undefined);
    const minutes = task.meta?.minutes ?? 0;
    const moved = !task.completedAt && future && (future !== before.reserved || !onDay(task, day));
    const status = moved ? "Postponed" : !onDay(task, day) ? "Off plan" : undefined;
    if (status || minutes !== before.minutes)
      changes.push({
        id: task.id,
        title: task.title,
        status,
        day: moved ? future : undefined,
        minutes,
        previous: before.minutes,
      });
  }
  for (const task of items) {
    if (planned.has(task.id) || !onDay(task, day)) continue;
    if (task.completedAt) {
      const completed = Date.parse(task.completedAt);
      if (completed < Math.max(start, Date.parse(original.savedAt)) || completed >= end) continue;
    }
    changes.push({ id: task.id, title: task.title, status: "Added", minutes: task.meta?.minutes ?? 0 });
  }
  return changes;
}
