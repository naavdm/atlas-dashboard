import type { Reading } from "./analytics";
import type { Connection } from "./connections";
import { intervalBreakdown } from "./interval-breakdown";
import type { Planner } from "./planner";
import { quotaGapLimit } from "./quota-history";
import type { QuotaPoint } from "./quota-pace";

export function quotaChange(a: QuotaPoint, b: QuotaPoint) {
  if (a.at >= b.at || a.minutes !== b.minutes) return "Different windows";
  if (a.reset && a.reset <= b.at && b.reset && b.reset > b.at) return "Reset boundary";
  if (b.at - a.at > quotaGapLimit(a.minutes)) return "Gap in readings";
  if (!a.reset || !b.reset) return "Reset time unknown";
  if (a.reset !== b.reset) return "Reset time changed";
  if (b.used < a.used) return "Reading corrected";
  return undefined;
}

export function latestDrop(rows: QuotaPoint[]) {
  for (let i = rows.length - 1; i > 0; i--) {
    if (rows[i].used > rows[i - 1].used && !quotaChange(rows[i - 1], rows[i])) return i;
  }
  return -1;
}

type Activity = {
  session: string;
  project: string;
  model: string;
  agent: string;
  automation: string;
  tokens?: bigint;
};

function context(row?: Reading): Activity {
  return {
    session: row?.session || "",
    project: row?.projectCandidates || row?.assignmentConflict?.length ? "" : row?.project || "",
    model: row?.model || "",
    agent: row?.agent || "",
    automation: row?.job || (row?.activity === "automation" ? "Unlinked automation" : ""),
  };
}

// Only compare records from one explicitly scoped reader. The quota account
// cannot be inferred from that connection, a model name or an API provider.
export function quotaActivity(
  reader: Connection,
  rows: Reading[],
  assignments: Planner["assignments"],
  start: number,
  end: number,
) {
  const { source, id, enabled } = reader.config;
  const items = new Map<string, Activity>();
  const warnings: string[] = [];
  let tokens: bigint | undefined;
  if (!enabled || (source !== "codex" && source !== "claude") || !(start < end))
    return { items: [], tokens, warnings };
  const relevant = rows.filter((r) => r.origin === id && r.source === source);
  const claude = source === "claude";
  const coverage = reader.data?.coverage;
  if (reader.error || reader.auth === "needed" || reader.data?.countersPartial ||
      coverage?.skipped || coverage?.partial || coverage?.conflicts)
    warnings.push("This reader has incomplete or outdated records.");
  let omitted = false;
  for (const row of relevant) {
    // Half-open on the left so a response on a boundary appears exactly once.
    const at = Date.parse(row.at);
    if (!(at > start && at <= end)) continue;
    if (row.conflict) {
      omitted = true;
      continue;
    }
    const item = context(row);
    if (!claude) {
      // A thread's last update is useful context. Its cumulative total is
      // never an interval measurement, even when it has a start timestamp.
      if (row.session) items.set(row.session, item);
      continue;
    }
    const key = JSON.stringify([row.session || row.id, item.project, item.model, item.agent, row.jobId, item.automation]);
    const entry = items.get(key) ?? item;
    if (row.tokenState || !Number.isSafeInteger(row.total) || row.total < 0) omitted = true;
    else {
      entry.tokens = (entry.tokens ?? 0n) + BigInt(row.total);
      tokens = (tokens ?? 0n) + BigInt(row.total);
    }
    items.set(key, entry);
  }
  if (omitted) warnings.push("Conflicting or incomplete token counts were excluded.");
  if (!claude && reader.config.intervals && reader.intervals) {
    const { windows, partial } = reader.intervals;
    const inside = windows.filter((w) => w.since >= start && w.at <= end);
    const crossing = windows.some((w) => w.since < end && w.at > start && (w.since < start || w.at > end));
    if (crossing) warnings.push("Excluded checks that straddle the selected times.");
    if (partial || inside.some((w) => w.partial || w.lower || w.initial))
      warnings.push("Some counters were missing, new or lower than before.");
    const points = reader.config.intervalDetails ? inside : inside.map((w) => ({ ...w, increases: undefined }));
    const detail = intervalBreakdown(points, source, relevant, assignments, id);
    if (detail.tokens > 0n) tokens = detail.tokens;
    for (const session of detail.sessions) {
      const row = session.latest;
      const item = context(row?.conflict || session.match === "Needs review" ? undefined : row);
      items.set(session.session, { ...item, session: session.session, project: session.project, tokens: session.tokens });
    }
    if (detail.unattributed > 0n)
      warnings.push(detail.unattributed.toLocaleString() + " tokens have no saved session breakdown.");
  }
  const sorted = [...items.values()].sort((a, b) => {
    const left = a.tokens ?? -1n, right = b.tokens ?? -1n;
    return left === right ? 0 : left > right ? -1 : 1;
  });
  return { items: sorted, tokens, warnings };
}

// A five-minute quota segment is often shorter than a session reader's
// refresh cadence. Widen only along continuous observations on the chart.
export function nearbyReadings(rows: QuotaPoint[], index: number) {
  let first = index - 1, last = index;
  if (!rows[first] || !rows[last] || quotaChange(rows[first], rows[last])) return;
  const margin = 30 * 60_000;
  const min = rows[first].at - margin, max = rows[last].at + margin;
  while (first > 0 && rows[first - 1].at >= min && !quotaChange(rows[first - 1], rows[first])) first--;
  while (last + 1 < rows.length && rows[last + 1].at <= max && !quotaChange(rows[last], rows[last + 1])) last++;
  if (first < index - 1 || last > index) return { start: rows[first].at, end: rows[last].at };
}
