import type { AgendaRow } from "./agenda";
import { calendarClock } from "./zoned";
import type { TaskBlock } from "@shared/todos";

export const minuteNumber = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
export const wallTime = (minute: number) =>
  String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
export type BusySegment = { id: string; title: string; start: number; end: number };
export function bookedSlots(rows: AgendaRow[], omitTask?: string, zone = calendarClock) {
  const blocks: BusySegment[] = [];
  for (const row of rows) {
    if (row.kind !== "events" && !row.scheduled) continue;
    if (omitTask && row.task?.id === omitTask) continue;
    if (row.event?.free || !row.time) continue; // Date-only reminders are displayed separately.
    const title = row.title + (row.event?.tentative ? " (tentative)" : "");
    if (row.calendarDay && row.event && row.event.end > row.event.start) {
      // Preserve exact instants including a repeated local hour and seconds.
      const ranges = zone.wallRanges(row.calendarDay, row.event.start, row.event.end);
      if (ranges.length) {
        for (const range of ranges) blocks.push({ id: row.id, title, ...range });
        continue;
      }
    }
    const start = minuteNumber(row.time);
    let end = row.end ? minuteNumber(row.end) : start;
    if (end <= start) end = Math.min(start + 15, 1440);
    blocks.push({ id: row.id, title, start, end });
  }
  return blocks.sort((a, b) => a.start - b.start || a.end - b.end);
}
export function fits(block: TaskBlock, zone = calendarClock) {
  const { day, from, until } = block;
  const start = zone.unique(day + "T" + from),
    end = zone.unique(day + "T" + until);
  return (
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start < end &&
    from < until &&
    end - start === (minuteNumber(until) - minuteNumber(from)) * 60000
  );
}
export function overlaps(blocks: BusySegment[], from: number, to: number) {
  return blocks.filter((b) => b.start < to && b.end > from);
}
export function findSlots(
  day: string,
  blocks: BusySegment[],
  duration: number,
  startHour: number,
  endHour: number,
  now: number,
  zone = calendarClock,
  limit = 4,
) {
  const available: TaskBlock[] = [];
  if (!Number.isInteger(duration) || duration < 1 || duration > 1439 || day < zone.day(now)) return available;
  const earliest = day === zone.day(now) ? minuteNumber(zone.minute(now)) + 1 : 0;
  let start = Math.ceil(Math.max(earliest, startHour * 60) / 15) * 15;
  const last = Math.min(1439, endHour * 60);
  // Suggest distinct windows before filling the remaining choices in the first gap.
  const spares: TaskBlock[] = [];
  let first = true;
  const busy = [...blocks].sort((a, b) => a.start - b.start);
  let index = 0;
  while (start + duration <= last && available.length < limit) {
    while (index < busy.length && busy[index].end <= start) index++;
    const next = busy[index];
    if (next && next.start < start + duration) {
      first = true;
      start = Math.ceil(next.end / 15) * 15;
      continue;
    }
    const block = { day, from: wallTime(start), until: wallTime(start + duration) };
    if (fits(block, zone)) {
      (first ? available : spares).push(block);
      first = false;
      start += Math.ceil(duration / 15) * 15;
    } else start += 15;
  }
  return [...available, ...spares].slice(0, limit).sort((a, b) => a.from.localeCompare(b.from));
}
