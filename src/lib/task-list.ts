import type { Todo, Todos } from "@shared/todos";

// Date fields are calendar days. Adding 24 hours to a local timestamp can skip a day at DST.
export function nextDay(today: string) {
  const date = new Date(today + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function taskBlocks(task: Todo) {
  const block = task.meta?.block;
  return !block ? [] : task.booking?.more.length ? [block, ...task.booking.more] : [block];
}

export function visibleBlock(task: Todo, day: string, minute = "") {
  const slots = taskBlocks(task);
  return slots.find(b => b.day > day || (b.day === day && b.until > minute)) ?? slots.at(-1);
}

export function inMyDay(task: Todo, today: string) {
  return !task.completedAt && onDay(task, today);
}

// Completing a task removes it from the open list, but not from today's review.
export function onDay(task: Todo, today: string) {
  return task.meta?.planned === today || task.dueDate === today || taskBlocks(task).some(b => b.day === today);
}

export function futureReservation(task: Todo, today: string) {
  return [task.meta?.planned, ...taskBlocks(task).map(b => b.day)]
    .filter((d): d is string => !!d && d > today)
    .sort()[0];
}

// Use each task once, keyed to its next relevant date in the selected window.
export function workDate(t: Todo, after = "") {
  const values = [...taskBlocks(t).map(b => b.day), t.meta?.planned, t.dueDate];
  let nearest = "";
  for (const date of values) {
    if (date && date > after && (!nearest || date < nearest)) nearest = date;
  }
  return nearest;
}
export function todaySlot(t: Todo, day: string) {
  return taskBlocks(t).find(b => b.day === day)?.from ?? "z";
}
export function taskLists(items: Todo[], project: string | null, today: string) {
  const subset = project === null ? items : items.filter((t) => t.project === project);
  const open = subset
    .filter((t) => !t.completedAt)
    .sort((a, b) => (a.dueDate ?? "z").localeCompare(b.dueDate ?? "z"));
  const done = subset
    .filter((t) => t.completedAt)
    .sort((a, b) => b.completedAt!.localeCompare(a.completedAt!));
  return {
    open,
    day: open
      .filter((t) => inMyDay(t, today))
      .sort((a, b) => todaySlot(a, today).localeCompare(todaySlot(b, today))),
    today: open.filter((t) => t.dueDate === today),
    done,
  };
}

// Daily order is independent of task priority. Ignore stale references in
// restored snapshots and keep the original relative order of unranked work.
export function dailyPicks(data: Todos | undefined, day: string) {
  if (!data?.topThree || data.topThree.day !== day) return [];
  const active = new Set(data.items.filter((t) => inMyDay(t, day)).map((t) => t.id));
  return data.topThree.ids.filter((id) => active.has(id));
}

export function prioritiesFirst(rows: Todo[], picks: string[]) {
  if (!picks.length) return rows;
  const byId = new Map(rows.map((t) => [t.id, t]));
  const first = picks.flatMap((id) => byId.get(id) ?? []);
  return [...first, ...rows.filter((t) => !picks.includes(t.id))];
}
