import type { Calendar } from "@shared/calendar";
import { calendarSources, type Connections } from "@shared/connections";
import type { Planner } from "@shared/planner";
import { priorities } from "@shared/projects";
import type { DayPlanCommand, DaySchedule, TaskBlock, TaskMeta, Todo, Todos } from "@shared/todos";
import { agendaFor } from "./agenda";
import { calendarCoverage } from "./calendar-coverage";
import { findSlots, fits, bookedSlots, minuteNumber, overlaps, type BusySegment } from "./time-slots";
import { calendarClock, createClock, validZone } from "./zoned";
import { inMyDay, taskBlocks } from "./task-list";

export function blockEnded(block: TaskBlock, today: string, minute: string) {
  return block.day < today || (block.day === today && block.until <= minute);
}

export function pastDue(t: Todo, today: string, minute: string) {
  return (
    !!t.dueDate && (t.dueDate < today || (t.dueDate === today && !!t.meta?.time && t.meta.time < minute))
  );
}

export function missedWork(t: Todo, today: string, minute: string) {
  return (
    !t.completedAt &&
    !!(
      pastDue(t, today, minute) ||
      (t.meta?.planned && t.meta.planned < today) ||
      (t.meta?.block && taskBlocks(t).every(b => blockEnded(b, today, minute)))
    )
  );
}

export function occupiedMinutes(busy: BusySegment[]) {
  const ranges: DaySchedule["occupied"] = [];
  for (const { start, end } of [...busy].sort((a, b) => a.start - b.start)) {
    const previous = ranges.at(-1);
    if (previous && start <= previous[1]) previous[1] = Math.max(end, previous[1]);
    else if (end > start) ranges.push([start, end]);
  }
  return ranges;
}

// Use exactly the calendars and busy/free rules used by single-task booking.
// An empty event list is evidence of availability only after checking coverage.
export function dayAvailability(
  day: string,
  tasks: Todos,
  planner: Planner,
  calendars: Calendar[],
  sources: Connections,
  now: number,
  refresh: DaySchedule["refresh"],
  zone = calendarClock,
) {
  const agenda = agendaFor(day, ["events", "tasks"], calendars, tasks, [], planner, undefined, sources, zone);
  const busy = bookedSlots(agenda, undefined, zone);
  const warnings = calendarCoverage(day, calendars, sources.sources, now, refresh, zone);
  const allDay = agenda.filter((r) => r.kind === "events" && !r.time);
  const holds = allDay.filter((r) => r.event && !r.event.free);
  const cloud = sources.sources.filter((s) => s.config.enabled && calendarSources.includes(s.config.source));
  const feeds = calendars.filter((c) => c.visible);
  const visible = cloud.filter((s) => s.config.calendarVisible !== false);
  const snapshots = [
    ...feeds.map((c) => (c.provider === "file" ? c.importedAt : c.refreshed)),
    ...visible.map((s) => s.updated),
  ].filter((at): at is number => typeof at === "number");
  return {
    busy,
    warnings,
    allDay,
    holds,
    occupied: occupiedMinutes(busy),
    count: feeds.length + visible.length,
    oldest: snapshots.length ? Math.min(...snapshots) : null,
    hidden: calendars.length - feeds.length + cloud.length - visible.length,
  };
}

export type DayAvailability = ReturnType<typeof dayAvailability>;
export type FitTask = Pick<Todo, "id" | "title" | "project" | "dueDate"> & {
  estimate: number;
  priority: TaskMeta["priority"];
  blocked: boolean;
  dueTime?: string | null;
  block?: TaskBlock | null;
  multiple?: boolean;
};
export type FitRequest = {
  day: string;
  startHour: number;
  endHour: number;
  now: number;
  order: "priority" | "short";
  limit?: number;
  buffer?: number;
  minutes: ReadonlyMap<string, number>;
  skipped: ReadonlySet<string>;
  replace: ReadonlySet<string>;
};
type Placement = {
  task: FitTask;
  minutes: number;
  state:
    "blocked" | "reserved" | "past" | "omitted" | "estimate" | "budget" | "buffer" | "gap" | "deadline" | "scheduled";
  block?: TaskBlock;
};

// A deterministic draft, not a calendar reservation. Never infer a duration,
// split a task, or move an existing reservation without an explicit decision.
export function fitDay(
  tasks: FitTask[],
  availability: DayAvailability,
  options: FitRequest,
  zone = calendarClock,
) {
  const { day, startHour, endHour, now } = options;
  const today = zone.day(now);
  const clock = zone.minute(now);
  if (availability.holds.length || availability.warnings.length || day < today || endHour <= startHour)
    return null;
  const earliest = day === today ? minuteNumber(clock) + 1 : 0;
  const from = Math.ceil(Math.max(earliest, startHour * 60) / 15) * 15;
  const until = Math.min(1439, endHour * 60);
  const occupied = availability.occupied;
  const busy = occupied.map(([start, end]) => ({ id: "", title: "", start, end }));
  const used = occupied.reduce(
    (total, [a, b]) => total + Math.max(0, Math.min(until, b) - Math.max(from, a)),
    0,
  );
  const bounds = zone.bounds(day);
  // A repeated or skipped clock hour has no simple wall-time total. Individual
  // suggestions still pass the same exact-instant check as manual scheduling.
  const capacity = bounds.end - bounds.start === 86_400_000 ? Math.max(0, until - from - used) : null;
  // Keep a total amount of time free. Gaps can be scattered and never
  // become artificial calendar holds. A custom maximum remains independent.
  const buffer = options.buffer ?? 0;
  const invalidBuffer = buffer !== 0 &&
    (!Number.isInteger(buffer) || buffer < 0 || capacity === null || buffer > capacity);
  const available = capacity === null ? null : Math.max(0, capacity - buffer);
  const length = (task: FitTask) =>
    options.minutes.get(task.id) ??
    (task.block && options.replace.has(task.id)
      ? minuteNumber(task.block.until) - minuteNumber(task.block.from)
      : task.estimate);
  const due = (task: FitTask) => (task.dueDate && task.dueDate <= day ? task.dueDate : "z");
  const deadline = (task: FitTask) => (task.dueDate === day && task.dueTime ? task.dueTime : "z");
  const sorted = [...tasks].sort(
    (a, b) =>
      (options.order === "short" ? length(a) - length(b) : 0) ||
      due(a).localeCompare(due(b)) ||
      deadline(a).localeCompare(deadline(b)) ||
      priorities.indexOf(a.priority) - priorities.indexOf(b.priority) ||
      (a.dueDate ?? "z").localeCompare(b.dueDate ?? "z"),
  );
  let total = 0;
  const tooLarge = new Set<number>();
  const earliestEnd = new Map<number, string>();
  const rows: Placement[] = [];
  for (const task of sorted) {
    const minutes = length(task);
    const skip = (state: Placement["state"]) => rows.push({ task, minutes, state });
    if (task.block && (task.multiple || !blockEnded(task.block, today, clock))) {
      skip("reserved");
      continue;
    }
    if (task.blocked) {
      skip("blocked");
      continue;
    }
    if (task.block && !options.replace.has(task.id)) {
      skip("past");
      continue;
    }
    if (options.skipped.has(task.id)) {
      skip("omitted");
      continue;
    }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1439) {
      skip("estimate");
      continue;
    }
    if (options.limit !== undefined && minutes + total > options.limit) {
      skip("budget");
      continue;
    }
    if (tooLarge.has(minutes) || (capacity !== null && total + minutes > capacity)) {
      skip("gap");
      continue;
    }
    if (invalidBuffer || (available !== null && minutes + total > available)) {
      skip("buffer");
      continue;
    }
    // Busy time only grows. Stop searching a gap known to finish too late
    // when several tasks of the same length share an early deadline.
    if ((earliestEnd.get(minutes) ?? "") > deadline(task)) {
      skip("deadline");
      continue;
    }
    const block = findSlots(day, busy, minutes, startHour, endHour, now, zone, 1)[0];
    if (!block) {
      tooLarge.add(minutes);
      skip("gap");
      continue;
    }
    if (block.until > deadline(task)) {
      earliestEnd.set(minutes, block.until);
      skip("deadline");
      continue;
    }
    busy.push({
      id: task.id,
      title: task.title,
      start: minuteNumber(block.from),
      end: minuteNumber(block.until),
    });
    rows.push({ task, minutes, state: "scheduled", block });
    total += minutes;
  }
  const slots = rows
    .filter((r): r is Placement & { block: TaskBlock } => !!r.block)
    .sort((a, b) => a.block.from.localeCompare(b.block.from));
  return { rows, slots, capacity, total, from, until, invalidBuffer };
}

// Check the authoritative snapshot inside the local task/planner write queue,
// after replay and revision checks. Nothing here contacts an external provider.
export function dayConflict(
  cmd: DayPlanCommand,
  tasks: Todos,
  planner: Planner,
  calendars: Calendar[],
  sources: Connections,
  now: number,
): string | undefined {
  const schedule = cmd.schedule;
  if (!schedule) return;
  if (!validZone(schedule.zone)) return "Choose a valid scheduling time zone.";
  const zone = createClock(schedule.zone);
  const today = zone.day(now);
  const clock = zone.minute(now);
  const day = cmd.day;
  const fresh = dayAvailability(day, tasks, planner, calendars, sources, now, schedule.refresh, zone);
  if (fresh.warnings.length || fresh.holds.length)
    return "Check calendar coverage and all-day events before scheduling.";
  if (JSON.stringify(schedule.occupied) !== JSON.stringify(fresh.occupied))
    return "Your calendar changed. Review the latest suggestions before saving.";
  const busy = [...fresh.busy];
  const open = new Map(tasks.items.filter((t) => !t.completedAt).map((t) => [t.id, t]));
  const selected = new Set(cmd.selected);
  const valid = (block: TaskBlock) => {
    const start = minuteNumber(block.from);
    const end = minuteNumber(block.until);
    if (
      block.day !== day ||
      day < today ||
      (day === today && block.from <= clock) ||
      start < schedule.startHour * 60 ||
      end > schedule.endHour * 60 ||
      start % 15 ||
      !fits(block, zone) ||
      overlaps(busy, start, end).length
    )
      return false;
    busy.push({ id: "", title: "", start, end });
    return true;
  };
  const collision = "A proposed time is no longer available. Review the latest suggestions.";
  for (const { id, block, previous } of schedule.rows) {
    const task = open.get(id);
    if (!task || (!selected.has(id) && !inMyDay(task, day)))
      return "One of these tasks is no longer in the plan.";
    if (task.meta?.stage === "waiting" || task.meta?.depends.some((id) => open.has(id)))
      return "A blocked task needs attention before it can be scheduled.";
    if (task.dueDate === day && task.meta?.time && task.meta.time < block.until)
      return "One of these tasks would finish after its due time.";
    if (task.booking?.more.length)
      return "Review the project’s multiple sessions in Tasks before replacing the schedule.";
    const prior = task.meta?.block;
    if (
      prior
        ? !blockEnded(prior, today, clock) ||
          !previous ||
          prior.day !== previous.day ||
          prior.from !== previous.from ||
          prior.until !== previous.until
        : !!previous
    )
      return "An existing time block changed. Review the reservation before moving it.";
    if (!valid(block)) return collision;
  }
  for (const task of cmd.tasks) if (task.block && (!task.planned || !valid(task.block))) return collision;
}
