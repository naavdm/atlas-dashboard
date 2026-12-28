import { parentPort, workerData } from "node:worker_threads";
import ICAL from "ical.js";
import { dayMs, fileHorizon, type CalendarEvent } from "./shared/calendar";
import {
  clock,
  comparable,
  countBeforeWindow,
  duration,
  ending,
  eventSpan,
  instant,
  UnsupportedSeries,
  wall,
  type Component,
  type Span,
  type Time,
} from "./lib/ical-times";

const field = (item: Component | undefined, name: string) =>
  String(item?.getFirstPropertyValue(name) ?? "")
    .trim()
    .toUpperCase();
const masked = (item?: Component) => ["PRIVATE", "CONFIDENTIAL", "PERSONAL"].includes(field(item, "class"));

// Detached instances often omit classification or availability. Never expose
// details of a private series, including a moved occurrence or range.
function description(component: Component, master?: Component) {
  const hidden = masked(component) || masked(master);
  const event = new ICAL.Event(component, { exceptions: [] });
  const availability =
    component.hasProperty("transp") || component.hasProperty("x-microsoft-cdo-busystatus")
      ? component
      : master;
  const legacy = field(availability, "x-microsoft-cdo-busystatus");
  const transparent = field(availability, "transp");
  const free = transparent ? transparent === "TRANSPARENT" : legacy === "FREE";
  const tentative =
    (field(component, "status") || field(master, "status")) === "TENTATIVE" || legacy === "TENTATIVE";
  return {
    title: hidden ? "Private event" : (event.summary || "Busy").slice(0, 220),
    location: hidden ? "" : (event.location || "").slice(0, 180),
    ...(free ? { free: true as const } : tentative ? { tentative: true as const } : {}),
  };
}

type Change = {
  at: number;
  move?: { shift: number; span: Span; details: ReturnType<typeof description> };
};
type Overrides = { replaced: Set<number>; ranges: Change[] };

function changedInstances(components: Component[], masters: Map<string, Component>) {
  const byId = new Map<string, Overrides>();
  for (const component of components) {
    const original = component.getFirstPropertyValue("recurrence-id");
    if (!(original instanceof ICAL.Time)) continue;
    const uid = component.getFirstPropertyValue("uid");
    if (typeof uid !== "string" || !uid) throw new UnsupportedSeries();
    const property = component.getFirstProperty("recurrence-id");
    const zone = clock(original, property);
    const master = masters.get(uid);
    const base = master?.getFirstPropertyValue("dtstart");
    const baseZone =
      master && base instanceof ICAL.Time ? clock(base, master.getFirstProperty("dtstart")) : null;
    if (baseZone && !comparable(zone, baseZone)) throw new UnsupportedSeries();
    const at = instant(original, zone);
    const group = byId.get(uid) ?? { replaced: new Set<number>(), ranges: [] as Change[] };
    byId.set(uid, group);
    if (group.replaced.has(at)) throw new UnsupportedSeries();
    group.replaced.add(at);
    const range = property?.getParameter("range");
    if (!range) continue;
    if (
      String(range).toUpperCase() !== "THISANDFUTURE" ||
      baseZone !== zone ||
      component.hasProperty("rrule") ||
      component.hasProperty("rdate")
    )
      throw new UnsupportedSeries();
    const change: Change = { at };
    if (field(component, "status") !== "CANCELLED") {
      const first = component.getFirstPropertyValue("dtstart");
      if (!(first instanceof ICAL.Time) || clock(first, component.getFirstProperty("dtstart")) !== zone)
        throw new UnsupportedSeries();
      change.move = {
        shift: wall(first) - wall(original),
        span: eventSpan(component, first, zone),
        details: description(component, master),
      };
    }
    group.ranges.push(change);
  }
  for (const group of byId.values()) group.ranges.sort((a, b) => a.at - b.at);
  return byId;
}

// RFC 5545 §3.8.4.4. Subsequent is ordered by the original recurrence IDs,
// even when a prior change placed an occurrence on a different day.
function rangeAt(ranges: Change[], start: number) {
  let lo = 0,
    hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ranges[mid].at <= start) lo = mid + 1;
    else hi = mid;
  }
  return ranges[lo - 1];
}

export function expandCalendar(text: string, now: number) {
  text = text.trim();
  if (!/^BEGIN:VCALENDAR\r?\n/i.test(text) || !/\nEND:VCALENDAR$/i.test(text))
    throw Error("Invalid calendar");
  const root = new ICAL.Component(ICAL.parse(text));
  if (root.name !== "vcalendar" || field(root, "method") === "CANCEL") throw Error("Unsupported calendar");
  const events: CalendarEvent[] = [];
  const { start: earliest, end: horizon } = fileHorizon(now);
  const components = root.getAllSubcomponents("vevent");
  const masters = new Map<string, Component>();
  for (const c of components) {
    const uid = c.getFirstPropertyValue("uid");
    if (!c.hasProperty("recurrence-id") && typeof uid === "string" && uid) {
      if (masters.has(uid)) throw new UnsupportedSeries();
      masters.set(uid, c);
    }
  }
  const overrides = changedInstances(components, masters);
  let iterations = 0;
  function step() {
    if (++iterations > 100000) throw Error("Too many occurrences");
  }

  for (const component of components) {
    if (field(component, "status") === "CANCELLED") continue;
    const first = component.getFirstPropertyValue("dtstart");
    if (!(first instanceof ICAL.Time)) throw Error("Missing start");
    const rule = component.getFirstPropertyValue("rrule");
    const dates = component.getAllProperties("rdate");
    // Full exports often include years of past meetings. Avoid resolving a
    // time zone for each single event wholly beyond even a two-day margin.
    // Detached instances have already replaced their originals by ID.
    if (!rule && !dates.length) {
      const start = wall(first);
      const end = component.getFirstPropertyValue("dtend");
      const size = component.getFirstPropertyValue("duration");
      const last =
        end instanceof ICAL.Time
          ? wall(end)
          : size instanceof ICAL.Duration
            ? start + size.toSeconds() * 1000
            : start + dayMs;
      if (start >= horizon + 2 * dayMs || Math.max(start, last) < earliest - 2 * dayMs) {
        step();
        continue;
      }
    }
    const uid = component.getFirstPropertyValue("uid");
    const exception = component.hasProperty("recurrence-id");
    const changes = !exception && typeof uid === "string" ? overrides.get(uid) : undefined;
    const master = exception && typeof uid === "string" ? masters.get(uid) : undefined;
    const details = description(component, master);
    const zone = clock(first, component.getFirstProperty("dtstart"));
    const span = eventSpan(component, first, zone);
    const omitted = new Set(changes?.replaced);
    for (const p of component.getAllProperties("exdate")) {
      for (const time of p.getValues()) {
        step();
        if (!(time instanceof ICAL.Time)) throw new UnsupportedSeries();
        const source = clock(time, p);
        if (!comparable(zone, source)) throw new UnsupportedSeries();
        omitted.add(instant(time, source));
      }
    }

    function include(time: Time, source: string, start: number, length = span) {
      if (omitted.has(start)) return;
      omitted.add(start);
      const change = changes && rangeAt(changes.ranges, start);
      if (change && !change.move) return;
      if (change?.move) {
        if (source !== zone) throw new UnsupportedSeries();
        time = time.clone().adjust(0, 0, 0, change.move.shift / 1000);
        start = instant(time, zone);
        length = change.move.span;
      }
      const end = ending(time, source, start, length);
      if (!Number.isFinite(end) || end < start) throw new UnsupportedSeries();
      if (end < earliest || start >= horizon) return;
      if (events.length >= 2000) throw Error("Too many events");
      events.push({
        ...(change?.move?.details ?? details),
        start,
        end,
        allDay: time.isDate,
        ...(source === "floating" ? { floating: true as const } : {}),
      });
    }

    // RDATE can supply an explicit duration for a single occurrence. Union
    // dates by instant, with EXDATE taking precedence over both inputs.
    dates.sort((a, b) => Number(b.type === "period") - Number(a.type === "period"));
    for (const p of dates) {
      for (const value of p.getValues()) {
        step();
        const period = value instanceof ICAL.Period ? value : null;
        const t = period ? period.start : value;
        if (!(t instanceof ICAL.Time)) throw new UnsupportedSeries();
        const source = clock(t, p);
        if (!comparable(zone, source)) throw new UnsupportedSeries();
        const start = instant(t, source);
        const length = !period
          ? span
          : period.duration
            ? duration(period.duration)
            : { days: 0, ms: instant(period.end, clock(period.end, p)) - start };
        include(t, source, start, length);
      }
    }

    if (!rule) {
      step();
      include(first, zone, instant(first, zone));
      continue;
    }
    if (!(rule instanceof ICAL.Recur) || component.getAllProperties("rrule").length !== 1)
      throw new UnsupportedSeries();
    // ical.js generates wall times. It cannot compare UTC UNTIL / EXDATE to
    // an unregistered TZID. Apply the bounds after resolving each instant.
    const unbounded = rule.clone();
    unbounded.until = null;
    unbounded.count = null;
    const iterator = unbounded.iterator(first);
    const endZone = rule.until && clock(rule.until, null);
    if (endZone && !comparable(zone, endZone)) throw new UnsupportedSeries();
    const until = rule.until && endZone ? instant(rule.until, endZone) : Infinity;
    const initial = wall(first);
    let counts: ReturnType<typeof countBeforeWindow> | undefined;
    let limit = rule.count ?? Infinity;
    let lower = earliest - span.days * dayMs - span.ms;
    let upper = horizon;
    for (const { move } of changes?.ranges ?? []) {
      if (!move) continue;
      lower = Math.min(lower, earliest - move.shift - move.span.days * dayMs - move.span.ms);
      upper = Math.max(upper, horizon - move.shift);
    }
    while (limit > 0) {
      const time = iterator.next();
      if (!time) break;
      step();
      const nominal = wall(time);
      if (nominal > Math.min(upper, until) + 2 * dayMs) break;
      if (nominal < lower - 2 * dayMs) {
        if (limit !== Infinity) {
          counts ??= countBeforeWindow(first, zone);
          if (nominal === initial || counts(time, nominal)) limit--;
        }
        continue;
      }
      const start = instant(time, zone, nominal !== initial);
      if (!Number.isFinite(start)) continue; // RRULE gaps never consume COUNT.
      if (start > until) break;
      limit--;
      include(time, zone, start);
    }
  }
  return events.sort((a, b) => a.start - b.start);
}

if (parentPort) {
  try {
    parentPort.postMessage(expandCalendar(workerData.text, workerData.now));
  } catch (error) {
    parentPort.postMessage(error instanceof UnsupportedSeries ? "unsupported-series" : null);
  }
}
