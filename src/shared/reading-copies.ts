import type { Reading } from "./analytics";
import type { UsageRow } from "./connections";

const responseReaders = new Set(["openai", "anthropic", "gemini", "openrouterFile", "claude"]);
export const providerResponse = (source: string) => responseReaders.has(source);

// A retry may add previously absent cache or reasoning details. Accept a
// strictly richer set only if a single observed response contains it all.
// Combining arbitrary subsets could put cached input above the prompt size.
export function observedBreakdown(a: UsageRow, b: UsageRow) {
  if (a.id !== b.id || a.total !== b.total) return;
  let left = false, right = false;
  for (const key of ["input", "output", "cacheRead", "cacheWrite", "cacheWrite1h", "reasoning"] as const) {
    if (a[key] == null) right ||= b[key] != null;
    else if (b[key] == null) left = true;
    else if (a[key] !== b[key]) return;
  }
  if (left && right) return;
  const { input, output, cacheRead, cacheWrite, cacheWrite1h, reasoning } = right ? b : a;
  return { input, output, cacheRead, cacheWrite, reasoning, ...(cacheWrite1h != null && { cacheWrite1h }) };
}

// Keys come from the readers. The only cross-namespace alias allowed is
// the exact upstream response ID recorded in a provider's generation file.
export function responseKey(row: Reading) {
  return row.source === "openrouterFile" && row.upstream ? row.upstream : row.id;
}

const rank = (r: Reading) => (r.projectOverride ? 4 : r.rule ? 3 : r.assigned ? 2 : r.session ? 1 : 0);
const native = (r: Reading) => (r.source === "openrouterFile" ? 0 : r.source === "claude" ? 2 : 1);
const lexical = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);
function order(a: Reading, b: Reading) {
  return (
    rank(b) - rank(a) ||
    native(b) - native(a) ||
    lexical(b.at, a.at) ||
    b.total - a.total ||
    lexical(a.source, b.source) ||
    lexical(a.origin ?? "", b.origin ?? "") ||
    lexical(a.id, b.id)
  );
}

export function collapseCopies(group: Reading[]) {
  // Codex exposes cumulative thread snapshots. A stale copy must never win
  // solely because it has a rule, a path or a fuller token breakdown.
  let comparable = group;
  if (group.every((row) => row.source === "codex")) {
    let latest = group[0];
    for (const row of group)
      if (row.at > latest.at || (row.at === latest.at && row.total > latest.total)) latest = row;
    comparable = group.filter((r) => r.at === latest.at && r.total === latest.total);
  }
  comparable.sort(order);
  const primary: Reading = { ...comparable[0], copies: group.length };
  const claims = new Set<string>(),
    direct = new Set<string>(),
    paths = new Set<string>(),
    repos = new Set<string>();
  const billed = new Set<number>();
  for (const candidate of comparable) {
    if (candidate.total !== primary.total || candidate.conflict) primary.conflict = true;
    if (candidate !== comparable[0] && candidate.source === primary.source && providerResponse(candidate.source)) {
      const detail = observedBreakdown(primary, candidate);
      if (!detail || candidate.model !== primary.model || candidate.provider !== primary.provider) {
        primary.conflict = true;
      } else Object.assign(primary, detail);
    }
    if (candidate.cost !== null && candidate.kind === "billed") billed.add(candidate.cost);
    if (candidate.pathKeys?.length) {
      paths.add(candidate.pathKeys[0]);
      primary.pathKeys ??= candidate.pathKeys;
    }
    if (candidate.repoKey) {
      repos.add(candidate.repoKey);
      primary.repoKey ??= candidate.repoKey;
    }
    if (candidate.sourceProject && !folderSource(candidate.source)) direct.add(candidate.sourceProject);
    if (
      rank(candidate) === rank(primary) &&
      (candidate.projectOverride || candidate.rule) &&
      candidate.project
    )
      claims.add(candidate.project);
    if (
      primary.source === "codex" &&
      primary.input === null &&
      candidate.input !== null &&
      candidate.output !== null
    ) {
      primary.input = candidate.input;
      primary.output = candidate.output;
      primary.cacheRead = candidate.cacheRead;
      primary.cacheWrite = candidate.cacheWrite;
      primary.reasoning = candidate.reasoning;
    }
  }
  if (direct.size) primary.directProjects = [...direct].sort();
  if (claims.size > 1) primary.assignmentConflict = [...claims].sort();
  if (paths.size > 1 || repos.size > 1) {
    primary.conflict = true;
    delete primary.pathKeys;
    delete primary.repoKey;
  }
  if (billed.size > 1) {
    primary.conflict = true;
    primary.cost = null;
    primary.kind = "unknown";
  } else if (billed.size && primary.kind !== "billed") {
    const charge = comparable.find((r) => r.kind === "billed" && r.cost !== null)!;
    primary.kind = "billed";
    primary.cost = charge.cost;
    primary.chargeFrom = charge.label;
  }
  return primary;
}
export function folderSource(source: string) {
  return source === "codex" || source === "claude" || source === "hermes";
}
