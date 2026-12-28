import type { Connection } from "./connections";
import { connectionHealth, currentReading } from "./connection-health";

// A successful session import alone cannot confirm that observation state
// was saved. Check the persisted baseline against the very same read.
export function codexTracking(row: Connection, now: number, refresh: string) {
  const { config, counterBaseline: saved } = row;
  if (config.source !== "codex" || !config.intervals || !config.enabled) return;
  const health = connectionHealth(row, now, refresh);
  const scope = config.intervalDetails ? "Session breakdowns" : "Total changes";
  if (!currentReading(row, now, refresh) || !row.data?.countersRead || !row.checked || row.checked > now + 60000)
    return { ready: false, title: scope + " · Check needed", note: "Check this reader again to confirm tracking." };
  if (!saved || saved.checked !== row.checked || (config.intervalDetails && !saved.detailed))
    return { ready: false, title: "Waiting for a baseline", note: "Check again once this location has usable Codex session counters." };
  const title = saved.increased ? "Token increase recorded" : "Baseline saved";
  const next = health.minutes
    ? "Atlas compares counts about every " + health.minutes + " minutes while visible."
    : "After using Codex, check again here or use Check counters in AI Usage.";
  const detail = config.intervalDetails
    ? "Session changes use your current project links."
    : "Only total changes are tracked.";
  return {
    ready: true,
    title: title + (saved.partial ? " · Partial coverage" : ""),
    note: saved.sessions.toLocaleString() + (saved.sessions === 1 ? " session. " : " sessions. ") + next + " " + detail,
  };
}
