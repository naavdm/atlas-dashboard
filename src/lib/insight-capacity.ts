import type { Calendar } from "@shared/calendar";
import type { Connections } from "@shared/connections";
import type { Planner } from "@shared/planner";
import type { Todos, DaySchedule } from "@shared/todos";
import { effectiveTime } from "@shared/time-ledger";
import { counted } from "@shared/wording";
import { dayAvailability } from "./day-fit";
import { dayLabel, shift } from "./dates";
import { durationText, type Insight } from "./insight-data";
import { minuteNumber, wallTime } from "./time-slots";
import { calendarClock } from "./zoned";

type Hours = { startHour: number; endHour: number; refresh: DaySchedule["refresh"] };
type Work = { name: string; target: string; minutes: number; unknown: number; count: number };

// A portfolio has one calendar. Giving every project the same free hours
// separately would miss simultaneous deadlines. Sum known work through
// each target, counting each minute only once. Give the portfolio the
// benefit of freely rearranging its own reservations. If even that is
// insufficient the user has a useful warning, never a promise of delivery.
export function capacityInsight(
  today: string,
  todos: Todos,
  planner: Planner,
  calendars: Calendar[],
  sources: Connections,
  { startHour, endHour, refresh }: Hours,
  now: number,
  zone = calendarClock,
): Insight[] {
  if (endHour <= startHour || zone.day(now) !== today) return [];
  const end = shift(today, 6);
  const projects = new Map<string, Work>();
  for (const p of todos.projects ?? []) {
    if (
      !p.target ||
      p.archived ||
      p.target < today ||
      p.target > end ||
      p.tracking?.status === "released" ||
      p.tracking?.status === "paused"
    )
      continue;
    projects.set(p.name, { name: p.name, target: p.target, minutes: 0, unknown: 0, count: 0 });
  }
  if (!projects.size) return [];
  const active = new Map(
    todos.items.filter((t) => !t.completedAt && projects.has(t.project)).map((t) => [t.id, t]),
  );
  if (!active.size) return [];
  const logged = new Map<string, number>();
  for (const e of effectiveTime(planner.time, now)) {
    if (!e.taskId || !e.creditedMs || active.get(e.taskId)?.project !== e.project) continue;
    logged.set(e.taskId, (logged.get(e.taskId) ?? 0) + e.creditedMs);
  }
  for (const t of active.values()) {
    const owner = projects.get(t.project)!;
    const remaining = Math.ceil((t.meta?.minutes ?? 0) - (logged.get(t.id) ?? 0) / 60000);
    if (remaining > 0) {
      owner.minutes += remaining;
      owner.count++;
    } else owner.unknown++;
  }
  const work = [...projects.values()]
    .filter((p) => p.minutes)
    .sort(
      (a, b) => a.target.localeCompare(b.target) || b.minutes - a.minutes || a.name.localeCompare(b.name),
    );
  if (!work.length) return [];
  // All other scheduled tasks retain their exact reservations. Include
  // their split blocks. Unestimated tasks never manufacture demand.
  const other = {
    ...todos,
    items: todos.items.filter((t) => !t.completedAt && t.meta?.block && !active.has(t.id)),
  };
  const through = work[work.length - 1].target;
  const daily: Insight["rows"] = [];
  let room = 0,
    hidden = 0,
    visible = 0;
  for (let day = today; day <= through; day = shift(day, 1)) {
    const weekend = [0, 6].includes(new Date(day).getUTCDay());
    const cal = dayAvailability(day, other, planner, calendars, sources, now, refresh, zone);
    if (cal.warnings.length) return [];
    visible = cal.count;
    hidden = cal.hidden;
    if (!weekend) {
      const bounds = zone.bounds(day);
      if (bounds.end - bounds.start !== 86400000) return [];
      const from = Math.max(startHour * 60, day === today ? minuteNumber(zone.minute(now)) + 1 : 0);
      const until = endHour * 60;
      const taken = cal.occupied.reduce(
        (sum, [a, b]) => sum + Math.max(0, Math.min(until, b) - Math.max(from, a)),
        0,
      );
      const available = cal.holds.length ? 0 : Math.max(0, until - from - taken);
      room += available;
      daily.push({
        label: dayLabel(day, true),
        value: durationText(available),
        note: cal.holds.length ? "All-day hold" : "Available in work hours",
      });
    }
    if (!work.some((p) => p.target === day)) continue;
    const due = work.filter((p) => p.target <= day);
    const required = due.reduce((sum, p) => sum + p.minutes, 0);
    if (required - room < 15) continue;
    const missing = [...projects.values()].filter((p) => p.target <= day).reduce((n, p) => n + p.unknown, 0);
    const first = due[0],
      date = dayLabel(day, true);
    const span = durationText(required - room);
    return [
      {
        id: "capacity",
        topic: "Deadline pressure",
        area: "projects",
        current: true,
        message:
          (due.length === 1 ? first.name + " needs" : counted(due.length, "project") + " need") +
          " at least " +
          span +
          " more than the weekday time available through " +
          date +
          ".",
        detail: durationText(required) + " of work · " + durationText(room) + " available",
        how:
          "Compare open task estimates against one shared calendar from " +
          dayLabel(today, true) +
          " through " +
          date +
          ". Subtract credited time for each task. Count overlapping commitments once and keep other projects’ reservations. Allow this week’s targeted projects to rearrange their own blocks.",
        bars: [
          { label: "Estimated work left", value: durationText(required), n: required },
          { label: "Available time", value: durationText(room), n: room },
        ],
        rows: [
          ...due.map((p) => ({
            label: p.name,
            value: durationText(p.minutes),
            note: counted(p.count, "estimated task") + " · target " + dayLabel(p.target, true),
          })),
          ...daily,
        ],
        note:
          "Weekdays " +
          wallTime(startHour * 60) +
          "–" +
          wallTime(endHour * 60) +
          " · " +
          (visible ? counted(visible, "visible calendar") : "Local schedule") +
          (hidden ? " · " + counted(hidden, "hidden calendar") + " excluded" : "") +
          ". " +
          (missing ? counted(missing, "task") + " without a remaining estimate excluded. " : "") +
          "This is a best-case fit before buffers and dependencies. Review the project forecast to move work or adjust scope.",
        target: first.name,
        action: "Open " + first.name,
        companion: {
          area: "calendar",
          target: day,
          label: "Check the target day",
          how: "Review the calendar before moving a reservation.",
          action: "See calendar",
        },
      },
    ];
  }
  return [];
}
