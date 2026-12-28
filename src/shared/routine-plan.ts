import type { Planner, Routine } from "./planner";
import { scheduled, nextOccurrence, weekday } from "./recurrence";

const dayMs = 86400000;
export const weekStart = (day: string) => shiftDay(day, -weekday(day));
const shiftDay = (d: string, n: number) => new Date(Date.parse(d) + n * dayMs).toISOString().slice(0, 10);
type Check = Planner["checks"][number];
const byRoutine = new WeakMap<Planner["checks"], Map<string, Map<string, Check["result"]>>>();
// Planner data is immutable in the UI. Index checks once per fresh snapshot.
function history(checks: Planner["checks"], id: string) {
  let index = byRoutine.get(checks);
  if (!index) {
    index = new Map();
    for (const c of checks) {
      let row = index.get(c.id);
      if (!row) {
        row = new Map();
        index.set(c.id, row);
      }
      row.set(c.day, c.result);
    }
    byRoutine.set(checks, index);
  }
  return index.get(id) ?? new Map<string, Check["result"]>();
}

// A weekly target is tied to a Monday–Sunday week on every device.
// Per-device calendar preferences only change how the calendar is drawn.
function targetCount(r: Routine, map: ReturnType<typeof history>, date: string) {
  const start = weekStart(date);
  let count = 0;
  for (let i = 0; i < 7; i++) {
    const day = shiftDay(start, i);
    if (day > date) break;
    if (day >= r.start && map.get(day) === "done") count++;
  }
  return count;
}
export function routineDue(r: Routine, checks: Planner["checks"], date: string) {
  if (r.archived || !scheduled(r.start, date, r.schedule)) return false;
  if (!r.weeklyTarget) return true;
  const map = history(checks, r.id);
  return map.has(date) || targetCount(r, map, date) < r.weeklyTarget;
}

function dateSlots(r: Routine, map: ReturnType<typeof history>, today: string, last: string, met: boolean) {
  return Array.from({ length: 28 }, (_, i) => {
    const date = shiftDay(last, i - 27);
    const state =
      map.get(date) ??
      (!scheduled(r.start, date, r.schedule)
        ? "off"
        : r.archived
          ? "unrecorded"
          : r.weeklyTarget && (date !== today || met)
            ? "optional"
            : date === today
              ? "today"
              : "missed");
    return { date, state };
  });
}

// Keep the current streak and target independent of browsing earlier dates.
// The first stored check can predate today's schedule after a schedule edit.
export function routineWindow(r: Routine, checks: Planner["checks"], today: string, through: string) {
  const map = history(checks, r.id);
  let first = r.start < today ? r.start : today;
  for (const date of map.keys()) if (date < first) first = date;
  const valid =
    through >= first &&
    through <= today &&
    Number.isFinite(Date.parse(through)) &&
    shiftDay(through, 0) === through;
  const last = valid ? through : today;
  const met = !!r.weeklyTarget && targetCount(r, map, today) >= r.weeklyTarget;
  const slots = dateSlots(r, map, today, last, met);
  const start = slots[0].date;
  const next = shiftDay(last, 28);
  return {
    first,
    start,
    last,
    valid,
    previous: start > first ? shiftDay(start, -1) : null,
    next: last === today ? null : next < today ? next : today,
    slots,
    done: slots.filter((d) => d.state === "done").length,
    skipped: slots.filter((d) => d.state === "skip").length,
  };
}

export function routineHistory(r: Routine, checks: Planner["checks"], today: string) {
  const map = history(checks, r.id);
  const recent = shiftDay(today, -27);
  const target = r.weeklyTarget;
  const monday = weekStart(today);
  const weekly = target ? targetCount(r, map, today) : null;
  const dates = [...map.keys()]
    .filter((d) => d >= r.start && d <= today && scheduled(r.start, d, r.schedule))
    .sort();
  let streak = 0,
    best = 0,
    done = 0,
    skips = 0;
  let previous = "";
  const byWeek = new Map<string, number>();
  for (const date of dates) {
    if (!target && previous && nextOccurrence(previous, previous, r.schedule) !== date) streak = 0;
    previous = date;
    if (map.get(date) === "done") {
      if (date >= recent) done++;
      if (target) {
        const week = weekStart(date);
        byWeek.set(week, (byWeek.get(week) ?? 0) + 1);
      } else best = Math.max(best, ++streak);
    } else if (date >= recent) skips++;
  }
  const met = !!target && weekly !== null && weekly >= target;
  const weeks: { start: string; count: number; complete: boolean; partial: boolean; current: boolean }[] = [];
  if (target) {
    previous = "";
    for (const [week, count] of byWeek) {
      if (count < target) continue;
      if (previous && shiftDay(previous, 7) !== week) streak = 0;
      previous = week;
      best = Math.max(best, ++streak);
    }
    if (previous && shiftDay(previous, 7) < monday) streak = 0;
    for (let i = 4; i >= 0; i--) {
      const start = shiftDay(monday, -7 * i);
      if (shiftDay(start, 6) < r.start || today < r.start) continue;
      const count = byWeek.get(start) ?? 0;
      weeks.push({ start, count, complete: count >= target, partial: start < r.start, current: i === 0 });
    }
  } else if (previous) {
    const following = nextOccurrence(previous, previous, r.schedule);
    if (following && following < today) streak = 0;
  }
  const slots = dateSlots(r, map, today, today, met);
  const missed = slots.filter((d) => d.state === "missed").length;
  const upcoming =
    today < r.start
      ? scheduled(r.start, r.start, r.schedule)
        ? r.start
        : nextOccurrence(r.start, r.start, r.schedule)
      : met
        ? shiftDay(monday, 7)
        : nextOccurrence(r.start, today, r.schedule);
  return {
    streak,
    best,
    done,
    skips,
    missed,
    rate: !target && done + missed ? Math.round((100 * done) / (done + missed)) : null,
    slots,
    today: map.get(today),
    due: routineDue(r, checks, today),
    next: !r.archived && upcoming && upcoming <= "2199-12-31" ? upcoming : null,
    weekly,
    met,
    weeks,
  };
}
