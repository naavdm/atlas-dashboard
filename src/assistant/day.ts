import type { Planner } from "../shared/planner";
import type { Todos } from "../shared/todos";
import type { Calendar } from "../shared/calendar";
import type { Connections } from "../shared/connections";
import { workQueue } from "../shared/project-work";
import { createClock, validZone } from "../lib/zoned";
import { dayAvailability, fitDay, pastDue, type FitTask } from "../lib/day-fit";
import { minuteNumber } from "../lib/time-slots";
import { agendaFor } from "../lib/agenda";
import { inMyDay } from "../lib/task-list";
import { briefing, safe } from "./context";
import { LocalError } from "../files";
import type { DayRequest } from "./contracts";

// Use the same calendar projection and task fitter as Plan my day. Only the
// bounded result can leave the host. Never return the raw agenda or its labels.
export function dailyPlan(
  q: DayRequest,
  todos: Todos,
  planner: Planner,
  calendars: Calendar[],
  sources: Connections,
  now = Date.now(),
) {
  if (!validZone(q.zone)) throw new LocalError(400, "Check the time zone on this device.");
  const clock = createClock(q.zone);
  const day = clock.day(now);
  const minute = clock.minute(now);
  const bounds = clock.bounds(day);
  const { projects } = briefing(todos, calendars, sources, now, planner, clock);
  const scope = projects.find((p) => p.key === q.project);
  if (q.project && (!scope || scope.parked || scope.name !== q.name))
    throw new LocalError(409, "Choose the current active project again.");
  const available = dayAvailability(day, todos, planner, calendars, sources, now, q.refresh, clock);
  const agenda = agendaFor(day, ["events", "tasks"], calendars, todos, [], planner, now, sources, clock);
  const label = (title: string) => safe(title).slice(0, 160);
  const schedule = agenda
    .flatMap((row) => {
      if (row.event?.free || !row.time || (row.kind === "tasks" && !row.scheduled)) return [];
      const start = row.event?.start ?? clock.instant(day + "T" + row.time);
      const end = row.event?.end ?? (row.end ? clock.instant(day + "T" + row.end) : undefined);
      if (!Number.isFinite(start) || (end !== undefined && end <= now) || (end === undefined && start < now))
        return [];
      const privateTask = row.task && scope && row.task.project !== scope.name;
      return [
        {
          from: row.time,
          until: row.end,
          ongoing: start <= now && end !== undefined && end > now,
          title: privateTask ? "Reserved task" : label(row.title),
          kind: row.scheduled ? "Task block" : row.event?.tentative ? "Tentative" : "Calendar",
        },
      ];
    })
    .sort((a, b) => a.from.localeCompare(b.from));
  const live = new Map(projects.filter((p) => !p.parked).map((p) => [p.name, p]));
  const focus = todos.topThree?.day === day ? todos.topThree.ids : [];
  const relevant = todos.items.filter(
    (t) =>
      !t.completedAt &&
      (!t.project || live.has(t.project)) &&
      (!scope || scope.name === t.project) &&
      (focus.includes(t.id) ||
        inMyDay(t, day) ||
        !!(t.dueDate && t.dueDate < day) ||
        t.meta?.stage === "doing"),
  );
  const queue = workQueue(relevant, todos.items, day);
  const candidates: FitTask[] = [];
  let blocked = 0,
    reserved = 0,
    missingEstimate = 0,
    missed = 0;
  for (const t of queue.rows) {
    const p = live.get(t.project);
    if (queue.blocked.has(t.id) || p?.blocked || p?.stage === "blocked" || p?.report?.blockers.length) {
      blocked++;
      continue;
    }
    if (t.meta?.block || (t.meta?.planned && t.meta.planned > day)) {
      reserved++;
      continue;
    }
    if (pastDue(t, day, minute)) {
      missed++;
      continue;
    }
    if (!t.meta?.minutes) {
      missingEstimate++;
      continue;
    }
    candidates.push({
      id: t.id,
      title: t.title,
      project: t.project,
      dueDate: t.dueDate,
      dueTime: t.meta.time,
      estimate: t.meta.minutes,
      blocked: false,
      priority: t.meta.priority ?? "normal",
    });
  }
  candidates.sort(
    (a, b) =>
      Number(focus.includes(b.id)) - Number(focus.includes(a.id)) ||
      (live.get(b.project)?.score ?? 0) - (live.get(a.project)?.score ?? 0),
  );
  const cutoff = q.minutes ? Math.min(q.endHour * 60, minuteNumber(minute) + q.minutes) : q.endHour * 60;
  const limited = q.minutes !== undefined;
  const reason = available.warnings.length
    ? "Check the visible calendars before relying on a time slot."
    : available.holds.length
      ? "An all-day calendar event reserves this day."
      : limited && bounds.end - bounds.start !== 86400000
        ? "Check the clock change before using a short time window."
        : cutoff <= Math.max(minuteNumber(minute), q.startHour * 60)
          ? "No work time remains in this window."
          : "";
  const fit = reason
    ? null
    : fitDay(
        candidates,
        available,
        {
          day,
          startHour: q.startHour,
          endHour: cutoff / 60,
          now,
          order: "priority",
          minutes: new Map(),
          skipped: new Set(),
          replace: new Set(),
        },
        clock,
      );
  const slot = fit?.slots[0];
  const selected = slot?.task;
  return {
    day,
    zone: q.zone,
    asOf: minute,
    startHour: q.startHour,
    endHour: q.endHour,
    minutes: q.minutes,
    project: scope ? label(scope.name) : undefined,
    calendar: {
      visible: available.count,
      hidden: available.hidden,
      warnings: available.warnings.length,
      oldest: available.oldest,
      holds: available.holds.length,
      allDay: available.allDay
        .filter((r) => !r.event?.free)
        .slice(0, 2)
        .map((r) => label(r.title)),
      next: schedule.slice(0, 3),
      more: Math.max(0, schedule.length - 3),
    },
    tasks: { considered: relevant.length, blocked, reserved, missingEstimate, missed },
    suggestion:
      selected && slot
        ? {
            title: label(selected.title),
            project: label(selected.project),
            from: slot.block.from,
            until: slot.block.until,
            minutes: slot.minutes,
            why:
              selected.dueDate === day
                ? "Due today"
                : focus.includes(selected.id)
                  ? "In your top three"
                  : "Planned or in progress",
          }
        : undefined,
    note:
      reason ||
      (!slot
        ? candidates.length
          ? "No eligible task fits before its deadline in this window."
          : missingEstimate
            ? "Add a duration to a task to check when it fits."
            : "No unreserved task with a usable estimate in today’s plan."
        : "Suggested time only. Nothing was booked."),
  };
}
export type DailyPlan = ReturnType<typeof dailyPlan>;
