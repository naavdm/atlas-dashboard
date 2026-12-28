import { dayLabel } from "./dates";
import type { Planner } from "@shared/planner";
import type { Calendar } from "@shared/calendar";
import { calendarSources, type Connections } from "@shared/connections";
import { agendaFor } from "./agenda";
import { calendarCoverage } from "./calendar-coverage";
import { bookedSlots, wallTime, minuteNumber } from "./time-slots";
import { shifted, percent, minutesText, type Insight } from "./insight-data";

export function calendarFacts(
  today: string,
  planner: Planner,
  feeds: Calendar[],
  sources: Connections,
  { startHour, endHour, refresh }: { startHour: number; endHour: number; refresh: string },
  now: number,
): Insight[] {
  if (
    endHour <= startHour ||
    (!planner.events.length &&
      !feeds.some((c) => c.visible) &&
      !sources.sources.some(
        (s) =>
          s.config.enabled && s.config.calendarVisible !== false && calendarSources.includes(s.config.source),
      ))
  )
    return [];
  const occupied = [];
  const from = startHour * 60,
    until = endHour * 60;
  // Include only timed bookings with explicit duration. A work slot finder
  // may hold space for an untimed end, which is not measured calendar load.
  let saw = 0;
  for (let n = 1; n <= 7; n++) {
    const day = shifted(today, n);
    if (calendarCoverage(day, feeds, sources.sources, now, refresh).length) return [];
    const rows = agendaFor(day, ["events"], feeds, undefined, undefined, planner, undefined, sources);
    const appointments = rows.filter(
      (r) =>
        r.time &&
        !r.event?.free &&
        (r.event ? r.event.end > r.event.start : !!r.end && minuteNumber(r.end) > minuteNumber(r.time)),
    );
    saw += appointments.length;
    let minutes = 0,
      right = from;
    for (const slot of bookedSlots(appointments)) {
      const start = Math.max(slot.start, right),
        end = Math.min(slot.end, until);
      if (end > start) {
        minutes += end - start;
        right = end;
      }
    }
    occupied.push({ day, minutes });
  }
  if (saw < 3 || occupied.filter((d) => d.minutes > 0).length < 2) return [];
  const booked = occupied.reduce((n, r) => n + r.minutes, 0);
  const peak = Math.max(...occupied.map((r) => r.minutes));
  const tops = occupied.filter((r) => r.minutes === peak);
  if (booked < 90) return [];
  const hours = wallTime(from) + " – " + wallTime(until);
  return [
    {
      id: "bookings",
      area: "calendar",
      topic: "The week ahead",
      current: true,
      message:
        tops.length === 1
          ? "Timed events take up " +
            percent(peak, until - from) +
            " of " +
            hours +
            " on " +
            dayLabel(tops[0].day, true) +
            "."
          : "You have " +
            minutesText(booked) +
            " in timed events during your daily planning hours over the next seven days.",
      detail: minutesText(booked) + " scheduled over seven days",
      how:
        "Count occupied clock minutes between " +
        hours +
        " for each of the next seven dates, starting tomorrow. Overlapping appointments count once, including tentative events.",
      rows: occupied.map((r) => ({
        label: r.day,
        value: minutesText(r.minutes),
        note: percent(r.minutes, until - from) + " of planning hours",
      })),
      note: "Includes visible calendars. Hidden sources, free events, all-day items, tasks and reminders without an end time are excluded. This measures planned time, independent of actual attendance.",
      action: "Open busiest day",
      target: tops[0].day,
    },
  ];
}
