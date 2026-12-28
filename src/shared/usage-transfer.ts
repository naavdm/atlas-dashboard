import type { Planner } from "./planner";

export const usageFileBytes = 1_000_000;
export const usageFileEntries = 500;

// Produce complete importable files even for wide Unicode labels. Store the
// ranges only so an open dialog does not duplicate the whole usage ledger.
export function usageBatches(rows: Planner["usage"]) {
  const encoder = new TextEncoder();
  const ranges: { start: number; end: number }[] = [];
  let start = 0,
    bytes = 2;
  for (const [i, row] of rows.entries()) {
    const size = encoder.encode(JSON.stringify(row.data)).length;
    if (i - start >= usageFileEntries || bytes + size + (i > start ? 1 : 0) > usageFileBytes) {
      ranges.push({ start, end: i });
      start = i;
      bytes = 2;
    }
    bytes += size + (i > start ? 1 : 0);
  }
  if (rows.length > start) ranges.push({ start, end: rows.length });
  return ranges;
}
export function batchContents(rows: Planner["usage"], range: { start: number; end: number }) {
  return JSON.stringify(rows.slice(range.start, range.end).map((row) => row.data));
}
