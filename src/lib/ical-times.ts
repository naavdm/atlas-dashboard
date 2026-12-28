// Wall-clock arithmetic belongs to the event's calendar, never the server's
// local time zone. See RFC 5545 §§3.3.5, 3.3.6, 3.3.10 and 3.8.5.3.
import ICAL from "ical.js";
import { Temporal } from "@js-temporal/polyfill";
import { findIana } from "windows-iana";

export type Component = InstanceType<typeof ICAL.Component>;
export type Time = InstanceType<typeof ICAL.Time>;
type Property = InstanceType<typeof ICAL.Property>;
type Duration = InstanceType<typeof ICAL.Duration>;
export type Span = { days: number; ms: number };
export class UnsupportedSeries extends Error {}

export function wall(t: Time) {
  return Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
}

export function clock(t: Time, property: Property | null): string {
  if (t.isDate) return "date";
  if (t.zone.tzid !== "floating") return t.zone.tzid;
  const tz = property?.getParameter("tzid");
  return typeof tz === "string" ? (findIana(tz)[0] ?? tz) : "floating";
}

// Two absolute clocks can be compared by instant. An unzoned local time
// or a calendar date has no safe conversion to an absolute recurrence ID.
export function comparable(a: string, b: string) {
  return (a === "date") === (b === "date") && (a === "floating") === (b === "floating");
}

// A repeated local time denotes its first occurrence. A time inside a gap
// uses the pre-transition offset, except in an RRULE where it must be skipped.
export function instant(t: Time, zone: string, generated = false) {
  if (t.isDate || zone === "UTC" || zone === "floating") return wall(t);
  if (t.zone.tzid !== "floating") {
    // Honour the supplied VTIMEZONE, including custom Windows/export zones.
    // ical.js uses the new offset inside a transition's ambiguous interval.
    const offset = t.utcOffset();
    const before = t.clone().adjust(-1, 0, 0, 0).utcOffset();
    const delta = offset - before;
    if (delta && t.clone().adjust(0, 0, 0, -Math.abs(delta)).utcOffset() === before) {
      if (generated && delta > 0) return NaN;
      return wall(t) - before * 1000;
    }
    return wall(t) - offset * 1000;
  }
  // Many exported calendars give an IANA or Windows name without VTIMEZONE.
  const converted = Temporal.ZonedDateTime.from({
    timeZone: zone,
    year: t.year,
    month: t.month,
    day: t.day,
    hour: t.hour,
    minute: t.minute,
    second: t.second,
  });
  if (
    generated &&
    (converted.day !== t.day ||
      converted.hour !== t.hour ||
      converted.minute !== t.minute ||
      converted.second !== t.second)
  )
    return NaN;
  return converted.epochMilliseconds;
}

// A historical occurrence still consumes COUNT unless its local time did
// not exist. Reuse an offset only after an exact wall-clock round trip.
// The choice of offset in a fold is irrelevant for this existence check.
export function countBeforeWindow(first: Time, zone: string) {
  if (first.isDate || zone === "UTC" || zone === "floating") return () => true;
  if (first.zone.tzid !== "floating") return (t: Time) => Number.isFinite(instant(t, zone, true));
  const options = { dateStyle: "medium", timeStyle: "medium", hourCycle: "h23" } as const;
  const utc = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
  const local = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: zone });
  let offset = 0;
  return (t: Time, nominal: number) => {
    if (local.format(nominal - offset) === utc.format(nominal)) return true;
    const start = instant(t, zone, true);
    if (!Number.isFinite(start)) return false;
    offset = nominal - start;
    return true;
  };
}

export function duration(value: Duration): Span {
  if (value.isNegative) throw new UnsupportedSeries();
  return {
    days: value.weeks * 7 + value.days,
    ms: (value.hours * 3600 + value.minutes * 60 + value.seconds) * 1000,
  };
}

export function eventSpan(component: Component, first: Time, zone: string): Span {
  const end = component.getFirstPropertyValue("dtend");
  const specified = component.getFirstPropertyValue("duration");
  if (end instanceof ICAL.Time) {
    const other = clock(end, component.getFirstProperty("dtend"));
    if (specified || !comparable(zone, other)) throw new UnsupportedSeries();
    const ms = instant(end, other) - instant(first, zone);
    if (ms < 0) throw new UnsupportedSeries();
    // An explicit DTEND fixes the elapsed length for the entire recurrence.
    return { days: 0, ms };
  }
  if (specified instanceof ICAL.Duration) {
    const span = duration(specified);
    if (first.isDate && span.ms) throw new UnsupportedSeries();
    return span;
  }
  return { days: first.isDate ? 1 : 0, ms: 0 };
}

// Calendar weeks and days advance the local date. Hours, minutes and seconds
// are elapsed time, so P1D and PT24H can end at different instants.
export function ending(t: Time, zone: string, start: number, span: Span) {
  const base = span.days ? instant(t.clone().adjust(span.days, 0, 0, 0), zone) : start;
  return base + span.ms;
}
