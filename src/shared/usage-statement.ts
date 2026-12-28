import { dimension, metricValue, usageCaptions, type Reading, type Metric } from "./analytics";
import { activityTrend, type Window } from "./usage-period";
import { datedCounter, sourceId } from "./usage-evidence";
import { identified, missingKey } from "./usage-groups";
import { originCaption } from "./usage-origin";
import { dailyTime } from "./time-ledger";
import type { Planner } from "./planner";

export const statementFields = [
  "project",
  "model",
  "provider",
  "agent",
  "job",
  "session",
  "label",
  "activity",
  "repository",
] as const;
export type StatementField = (typeof statementFields)[number];
type Amount = { count: number; reported: number; value: number; partial: boolean };
export type StatementLine = {
  key: string;
  label: string;
  current: Amount;
  prior: Amount;
  delta: number | null;
  share: number | null;
};
function zero(): Amount {
  return { count: 0, reported: 0, value: 0, partial: false };
}

// Include missing and ambiguous groups in the same partition. Every source
// record belongs to exactly one line, even when it lacks this measurement.
// Never assign a zero to an unseen contributor in the comparison period.
export function usageStatement(
  rows: Reading[],
  previous: Reading[],
  field: StatementField,
  metric: Metric,
  range: Window,
  limited: ReadonlySet<string>,
  names: ReadonlyMap<string, string>,
  cell?: number,
  unavailable = false,
) {
  const trend = activityTrend(rows, previous, metric, range, limited, cell);
  const reason = unavailable ? ("limited" as const) : trend.reason;
  const labels =
    field === "label" ? null : usageCaptions(previous.length ? rows.concat(previous) : rows, field);
  const groups = new Map<string, StatementLine>();
  function add(row: Reading, side: "current" | "prior") {
    const key = dimension(row, field);
    let line = groups.get(key);
    if (!line) {
      const label =
        field === "label"
          ? originCaption(names, key)
          : field === "job" && key === missingKey
            ? "No automation link"
            : labels!.get(key)!;
      line = { key, label, current: zero(), prior: zero(), delta: null, share: null };
      groups.set(key, line);
    }
    const group = line[side];
    group.count++;
    const amount = metricValue(row, metric);
    if (amount !== null) {
      group.reported++;
      group.value += amount;
      if (metric === "total" && row.tokenState === "partial") group.partial = true;
    }
  }
  for (const row of rows) add(row, "current");
  for (const row of previous) add(row, "prior");
  const lines = [...groups.values()];
  for (const line of lines) {
    const c = line.current,
      p = line.prior;
    if (!reason && c.reported && p.reported) line.delta = c.value - p.value;
    if (c.reported && trend.now.value > 0) line.share = c.value / trend.now.value;
  }
  lines.sort(
    (a, b) =>
      b.current.value - a.current.value ||
      b.current.reported - a.current.reported ||
      b.prior.value - a.prior.value ||
      a.label.localeCompare(b.label) ||
      a.key.localeCompare(b.key),
  );
  return { lines, trend, reason };
}

export function evidenceSummary(rows: Reading[], limited: ReadonlySet<string>) {
  let unknownProject = 0,
    ambiguous = 0,
    corrected = 0,
    conflicts = 0,
    spanning = 0,
    unpriced = 0,
    missing = 0;
  let estimatesFromRates = 0;
  const sources = new Set<string>(),
    rates = new Map<string, number>(),
    days = new Set<string>();
  for (const row of rows) {
    days.add(row.day);
    sources.add(sourceId(row));
    if (row.tokenState === "missing") missing++;
    else if (row.equivalent === undefined) unpriced++;
    if (row.rateId) estimatesFromRates++;
    if (row.equivalentRateId) rates.set(row.equivalentRateId, (rates.get(row.equivalentRateId) ?? 0) + 1);
    if (row.conflict) conflicts++;
    if (row.projectCandidates || row.assignmentConflict?.length) ambiguous++;
    if (!identified(dimension(row, "project"))) unknownProject++;
    if (row.assigned || row.projectOverride) corrected++;
    if (!datedCounter(row)) spanning++;
  }
  return {
    unknownProject,
    ambiguous,
    corrected,
    conflicts,
    spanning,
    unpriced,
    missing,
    estimatesFromRates,
    rates,
    days: days.size,
    limited: [...sources].filter((k) => limited.has(k)).length,
    sources: sources.size,
  };
}

// Project and date are the sole common dimensions. A human log has no model,
// provider or AI session identity. Credit overlaps before filtering projects.
export function recordedWork(
  time: Planner["time"],
  clock: Parameters<typeof dailyTime>[1],
  range: Window,
  project?: string,
  now = Date.now(),
) {
  const work = new Map<string, number>();
  if (!range.valid || (project && project !== missingKey && !identified(project))) return work;
  for (const entry of dailyTime(time, clock, now)) {
    if (project && (entry.project || missingKey) !== project) continue;
    const day = clock.day(Date.parse(entry.at));
    if (day < range.first || day > range.last) continue;
    const key = entry.project || missingKey;
    work.set(key, (work.get(key) ?? 0) + entry.creditedMs);
  }
  return work;
}
