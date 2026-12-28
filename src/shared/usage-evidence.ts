import type { Metric, Reading } from "./analytics";
import type { Connections } from "./connections";
import { providerResponse } from "./reading-copies";

// These are minimum disclosure rules for comparing recorded totals. A day
// without a measurement never enters an average as a manufactured zero.
export const measuredDaysNeeded = (days: number) => Math.ceil((days * 7) / 10);

export function limitedUsageSources(connections?: Connections) {
  const limited = new Set<string>();
  for (const { config, auth, data, error } of connections?.sources ?? []) {
    if (!config.enabled) continue;
    const c = data?.coverage;
    // Codex has a separate flag for a truncated counter scan. Its optional
    // detailed transcripts can lack component counts despite an intact total.
    if (
      auth === "needed" ||
      error ||
      data?.countersPartial ||
      c?.conflicts ||
      (config.source !== "codex" && (c?.partial || c?.skipped))
    )
      limited.add(config.id);
  }
  return limited;
}

export const sourceId = (row: Reading) => row.origin ?? row.source;
type Sources = Set<string> | Map<string, Set<string>>;
export function sameSources(a: Sources, b: Sources) {
  if (a.size !== b.size) return false;
  for (const id of a.keys()) if (!b.has(id)) return false;
  return true;
}

// Lifetime counters can move between periods when a session continues.
// Provider responses, manual entries and short, bounded spans are dated.
export function datedCounter(row: Reading) {
  if (!row.session || row.source === "local" || row.source === "openclaw" || providerResponse(row.source))
    return true;
  if (!row.startedAt) return false;
  const span = Date.parse(row.at) - Date.parse(row.startedAt);
  return span >= 0 && span <= 3_600_000;
}

// Different monetary bases intentionally omit each other's amounts. A
// subscription line does not imply a token observation. A missing component
// on a usage record, on the other hand, cannot be treated as zero.
export function missingMetric(row: Reading, metric: Metric | "cost") {
  if (metric === "billed" || metric === "expenses" || metric === "subscription") return false;
  if (
    row.tokenState === "missing" &&
    row.cost !== null &&
    (row.kind === "subscription" || (row.source === "local" && !row.calls && !row.tools))
  )
    return false;
  if (metric === "estimate") return row.kind === "unknown";
  return true;
}
