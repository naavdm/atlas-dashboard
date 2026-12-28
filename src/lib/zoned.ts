import { Temporal } from "@js-temporal/polyfill";

export const systemZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
export function validZone(input: string) {
  if (!input || input.length > 80 || !/^[-+a-zA-Z0-9._/]+$/.test(input) || /^[+-]/.test(input)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: input });
    return true;
  } catch {
    return false;
  }
}

export function createClock(preferred = "", iso = false) {
  const zone = preferred && validZone(preferred) ? preferred : systemZone();
  const local = zone === systemZone();
  const fmt = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(undefined, { timeZone: zone, ...options });
  const dayFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const minuteFormat = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const time = fmt({ hour: "2-digit", minute: "2-digit" });
  const stamp = fmt({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const pad = (n: number) => String(n).padStart(2, "0");
  // Dense local histories can hold thousands of timestamps. Avoid reformatting
  // them through Intl if this display and the system clock have the same zone.
  function day(at: string | number) {
    const d = new Date(at);
    if (!local) return dayFormat.format(d);
    return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
  }
  function minute(at: string | number) {
    const d = new Date(at);
    return local ? pad(d.getHours()) + ":" + pad(d.getMinutes()) : minuteFormat.format(d);
  }
  const input = (at: string | number) => day(at) + "T" + minute(at);
  const starts = new Map<string, number>();
  function first(date: string) {
    const existing = starts.get(date);
    if (existing !== undefined) return existing;
    const n = Temporal.PlainDate.from(date).toZonedDateTime(zone).epochMilliseconds;
    if (starts.size >= 128) starts.clear();
    starts.set(date, n);
    return n;
  }
  function bounds(date: string) {
    const next = new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10);
    return { start: first(date), end: first(next) };
  }
  // Keep the original instant when editing a different field during a
  // repeated hour. New entries use the earlier of two possible instants.
  const walls = new Map<string, { at: number; valid: boolean }>();
  function instant(wall: string, original?: string | null, strict = true) {
    if (original && input(original) === wall) return Date.parse(original);
    const known = walls.get(wall);
    if (known) return !strict || known.valid ? known.at : NaN;
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(wall)) return NaN;
    try {
      const local = Temporal.PlainDateTime.from(wall);
      const zoned = local.toZonedDateTime(zone);
      const at = zoned.epochMilliseconds;
      const valid = local.equals(zoned.toPlainDateTime());
      if (walls.size >= 1024) walls.clear();
      walls.set(wall, { at, valid });
      return valid || !strict ? at : NaN;
    } catch {
      return NaN;
    }
  }
  // New task bookings have no field for choosing between two occurrences
  // of the same hour. Reject both this ambiguity and a missing hour.
  function unique(wall: string) {
    const at = instant(wall);
    if (!Number.isFinite(at)) return NaN;
    const { start, end } = bounds(wall.slice(0, 10));
    if (end - start <= 86400000) return at;
    try {
      return Temporal.PlainDateTime.from(wall).toZonedDateTime(zone, { disambiguation: "reject" })
        .epochMilliseconds;
    } catch {
      return NaN;
    }
  }
  function floating(at: number) {
    const date = new Date(at);
    const wall = date.toISOString().slice(0, 16);
    return instant(wall, undefined, false) + date.getUTCSeconds() * 1000 + date.getUTCMilliseconds();
  }
  // Split a real event at offset transitions before drawing the wall-clock
  // timeline. Even 02:15 to 02:15 can reserve a full hour in autumn.
  function wallRanges(date: string, from: number, until: number) {
    const { start, end } = bounds(date);
    const ranges: { start: number; end: number }[] = [];
    const last = Math.min(end, until);
    let cursor = Math.max(start, from);
    if (cursor < last && end - start === 86400000) {
      return [{ start: Math.floor((cursor - start) / 60000), end: Math.ceil((last - start) / 60000) }];
    }
    while (cursor < last) {
      const current = Temporal.Instant.fromEpochMilliseconds(cursor).toZonedDateTimeISO(zone);
      const transition = current.getTimeZoneTransition("next")?.epochMilliseconds ?? Infinity;
      const next = Math.min(transition, last);
      if (next <= cursor) break;
      const lo = current.hour * 60 + current.minute;
      const hi = Math.ceil((next - cursor + current.second * 1000 + current.millisecond) / 60000);
      ranges.push({ start: lo, end: Math.min(1440, lo + hi) });
      cursor = next;
    }
    return ranges;
  }
  return { zone, iso, day, minute, input, instant, bounds, time, stamp, fmt, unique, floating, wallRanges };
}

// A document serves one workspace. Install its clock once at startup so a
// change in another tab cannot reinterpret a draft the owner is editing.
export let calendarClock = createClock();
export function startClock(choice: string, iso = false) {
  calendarClock = createClock(choice, iso);
  return calendarClock.zone;
}
