import { Temporal } from "@js-temporal/polyfill";
import type { createClock } from "../lib/zoned";

// A manual start can be entered twice on a fall-back day. Use the actual zone
// transitions, including half-hour shifts, and retain any measured seconds.
export function repeatedMinute(wall: string, clock: ReturnType<typeof createClock>, original?: number) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(wall)) return;
  try {
    const { start, end } = clock.bounds(wall.slice(0, 10));
    if (end - start <= 86400000) return;
    const local = Temporal.PlainDateTime.from(wall);
    const first = local.toZonedDateTime(clock.zone, { disambiguation: "earlier" });
    const last = local.toZonedDateTime(clock.zone, { disambiguation: "later" });
    if (first.equals(last) || !local.equals(first.toPlainDateTime()) || !local.equals(last.toPlainDateTime()))
      return;
    return [first, last].map((instant, i) => {
      const start = instant.epochMilliseconds;
      return {
        at: original !== undefined && original >= start && original < start + 60000 ? original : start,
        label: i ? "Second" : "First",
        offset: "UTC" + instant.offset,
      };
    });
  } catch {
    // Incomplete or invalid input is rejected by the normal date/time checks.
    return;
  }
}
