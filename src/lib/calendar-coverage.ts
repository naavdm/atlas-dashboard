import { calendarClock } from "./zoned";
import { refreshMs, dayMs, fileHorizon, cloudHorizon, type Calendar } from "@shared/calendar";
import { calendarSources, type Connection } from "@shared/connections";
import { calendarNeedsCheck, connectionHealth } from "@shared/connection-health";

// A missing event is not evidence that a time is free. Check complete local
// days, including nominal UTC calendar dates used for all-day events.
export function calendarCoverage(
  day: string,
  feeds: Calendar[],
  sources: Connection[],
  now: number,
  refresh = "auto",
  zone = calendarClock,
) {
  const bounds = zone.bounds(day);
  const utc = Date.parse(day);
  const first = Math.min(bounds.start, utc),
    last = Math.max(bounds.end, utc + dayMs);
  const covered = (range: { start: number; end: number }) => first >= range.start && last <= range.end;
  const warnings: { id: string; name: string; why: string; at: number | null }[] = [];
  for (const c of feeds) {
    if (!c.visible) continue;
    const maxAge = c.provider === "file" ? dayMs : refreshMs * (refresh === "slow" ? 10 : 2);
    const received = c.provider === "file" ? (c.importedAt ?? null) : c.refreshed;
    const why =
      c.failed || c.refreshed > now + 60_000 || (received !== null && received > now + 60_000)
        ? "refresh failed or clock changed"
        : !covered(fileHorizon(c.refreshed))
          ? "outside the imported dates"
          : received === null
            ? "file import date unknown"
            : now - received > maxAge
              ? c.provider === "file"
                ? "older file snapshot"
                : "refresh overdue"
              : "";
    if (why) warnings.push({ id: c.id, name: c.name, why, at: received });
  }
  for (const s of sources) {
    if (!s.config.enabled || s.config.calendarVisible === false || !calendarSources.includes(s.config.source))
      continue;
    const status = connectionHealth(s, now, refresh);
    const why = status.needsAction
      ? status.label.toLowerCase()
      : !s.updated || !s.data?.calendar
        ? "no event list"
        : !covered(cloudHorizon(s.updated))
          ? "outside the synced dates"
          : s.data.warnings.length
            ? "partial results"
            : calendarNeedsCheck(s.updated, now, status.minutes)
              ? "check the last refresh"
              : "";
    if (why) warnings.push({ id: s.config.id, name: s.config.label, why, at: s.updated });
  }
  return warnings;
}
