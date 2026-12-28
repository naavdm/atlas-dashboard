import type { Reading } from "./analytics";
import type { Planner } from "./planner";
import type { TokenWindow } from "./token-intervals";
import { withinObservation, type Range, type QuietHours } from "./usage-period";

type Clock = Parameters<typeof withinObservation>[1];
export type Span = { start: number; end: number };
export function observationSpan(clock: Clock, from: string, to: string): Span | null {
  const start = clock.instant(from),
    end = clock.instant(to);
  return Number.isFinite(start) && Number.isFinite(end) && start < end ? { start, end } : null;
}

// A preset covering the previous evening through this morning. If viewed
// before dawn only completed observations through the current instant qualify.
export function overnightSpan(clock: Clock, now: number, hours?: QuietHours | null) {
  const today = clock.day(now);
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  const { from, to } = hours && hours.from > hours.to ? hours : { from: "22:00", to: "06:00" };
  const bounds = observationSpan(clock, yesterday + "T" + from, today + "T" + to);
  return bounds ? { ...bounds, end: Math.min(now, bounds.end) } : null;
}

// A whole check may fall on a boundary but never split a delta across it.
// A null span is invalid and must not silently expand to all history.
export function selectIntervals(
  windows: TokenWindow[],
  clock: Clock,
  span?: Span | null,
  dates?: Range,
  hours?: QuietHours,
) {
  let crossing = 0;
  const points = windows.filter((row) => {
    if (span === null) return false;
    if (span) {
      if (row.at <= span.start || row.since >= span.end) return false;
      if (row.since < span.start || row.at > span.end) {
        crossing++;
        return false;
      }
    }
    return (!dates && !hours) || withinObservation(row, clock, dates, hours);
  });
  return { points, crossing, excluded: windows.length - points.length };
}

export type SessionIncrease = {
  session: string;
  tokens: bigint;
  checks: number;
  project: string;
  match: string;
  latest?: Reading;
};
type ProjectIncrease = { project: string; tokens: bigint; sessions: SessionIncrease[] };

// Use the same reconciled, *unfiltered* session records as AI Usage. Dates,
// amounts and estimates in those lifetime records never enter the calculation.
// A manual link can still resolve a session that has left the reader's window.
export function intervalBreakdown(
  points: TokenWindow[],
  source: string,
  rows: Reading[],
  assignments: Planner["assignments"],
  origin: string,
) {
  let tokens = 0n,
    retained = 0n;
  const sessions = new Map<string, SessionIncrease>();
  for (const point of points) {
    tokens += BigInt(point.tokens);
    for (const [session, delta] of point.increases ?? []) {
      const row = sessions.get(session) ?? {
        session,
        tokens: 0n,
        checks: 0,
        project: "",
        match: "No current match",
      };
      row.tokens += BigInt(delta);
      retained += BigInt(delta);
      row.checks++;
      sessions.set(session, row);
    }
  }
  if (sessions.size) {
    for (const r of rows) {
      if (r.source !== source || !r.origin || r.origin !== origin) continue;
      const row = sessions.get(r.session);
      if (!row) continue;
      // Both supported readers expose one consolidated lifetime row per
      // session. Multiple independent rows cannot identify which one grew.
      if (row.latest) {
        row.project = "";
        row.match = "Needs review";
        continue;
      }
      row.latest = r;
      if (
        r.assignmentConflict?.length ||
        (r.conflict && !r.rule && !r.projectOverride) ||
        (r.projectCandidates?.length ?? 0) > 1
      ) {
        row.match = "Needs review";
      } else if (r.project && !r.projectCandidates) {
        row.project = r.project;
        row.match = r.projectOverride ? "Session assignment" : r.rule ? "Saved rule" : "Current match";
      } else row.match = "Unassigned";
    }
    for (const { data } of assignments) {
      if (!origin || data.origin !== origin || data.source !== source || !data.project) continue;
      const row = sessions.get(data.session);
      if (!row) continue;
      row.project = data.project;
      row.match = "Session assignment";
    }
  }
  const projects = new Map<string, ProjectIncrease>();
  const largest = (a: { tokens: bigint }, b: { tokens: bigint }) =>
    a.tokens === b.tokens ? 0 : a.tokens > b.tokens ? -1 : 1;
  const ordered = [...sessions.values()].sort((a, b) => largest(a, b) || a.session.localeCompare(b.session));
  for (const row of ordered) {
    const group: ProjectIncrease = projects.get(row.project) ?? {
      project: row.project,
      tokens: 0n,
      sessions: [],
    };
    group.tokens += row.tokens;
    group.sessions.push(row);
    projects.set(row.project, group);
  }
  return {
    tokens,
    retained,
    unattributed: tokens - retained,
    projects: [...projects.values()].sort((a, b) => largest(a, b) || a.project.localeCompare(b.project)),
    sessions: ordered,
  };
}
