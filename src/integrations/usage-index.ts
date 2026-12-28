// Process-memory-only file index. Keys include file identity and both change times.
// No path, prompt, message, original id, tool output or credential enters an index.
import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { connectionPayload, usageRow, type UsageRow, type Payload } from "../shared/connections";
import { counted } from "../shared/wording";
import { observedBreakdown } from "../shared/reading-copies";
import { z } from "zod";
import { projectAncestors, canonicalRepository } from "../shared/project-path";

const digest = (v: string) => createHash("sha256").update(v).digest("hex");
import { cacheCreation, counter } from "../shared/usage-row";
export { cacheCreation, counter } from "../shared/usage-row";

export function projectKeys(cwd: unknown, root: unknown, remote: unknown) {
  const keys = projectAncestors(cwd);
  const paths = keys.length ? keys : projectAncestors(root);
  const repo = canonicalRepository(remote);
  return {
    ...(paths.length && { pathKeys: paths.map(digest) }),
    ...(repo && { repoKey: digest(repo) }),
  };
}

export function fileKey(path: string, stat: Stats, tag: string) {
  return digest(JSON.stringify([path, stat.dev, stat.ino, stat.ctimeMs, stat.mtimeMs, stat.size, tag]));
}

export type LogCounters = {
  rows: UsageRow[];
  skipped: number;
  duplicates: number;
  partial: boolean;
};
export type UsageIndex = {
  scanKey?: string;
  logs?: Map<string, number>;
  usageHash?: string;
  details?: Map<string, Pick<UsageRow, "input" | "output" | "cacheRead" | "cacheWrite" | "reasoning">>;
};

const key = (v: unknown) => {
  if (typeof v !== "string" || !v || v.length > 256) throw Error();
  return digest(v).slice(0, 20);
};
const optional = (n: unknown) => {
  if (n == null) return null;
  const count = counter(n);
  if (count === null) throw Error();
  return count;
};
const clean = (value: unknown, size: number) =>
  typeof value === "string"
    ? value
        .replace(/[\x00-\x1f\x7f]/g, " ")
        .trim()
        .slice(0, size)
    : "";

// Transcript forks, tool blocks and subagent copies can carry the same
// message id. Count the largest measured counter once, independent of file
// order. Never let a copied transcript claim an ambiguous project or session.
// Keep this pure so removing one file recovers the surviving file's evidence.
function combine(a: UsageRow, b: UsageRow): UsageRow {
  const best = a.total > b.total || (a.total === b.total && a.at <= b.at) ? a : b;
  const row = { ...best };
  if (a.total === b.total) {
    // A retry can carry detail absent in the first transcript. Previously
    // contradictory component splits stay unknown, even with a third copy.
    const detail = a.input !== null && b.input !== null && observedBreakdown(a, b);
    if (detail) Object.assign(row, detail);
    else if (
      a.input !== b.input ||
      a.output !== b.output ||
      a.cacheRead !== b.cacheRead ||
      a.cacheWrite !== b.cacheWrite
    ) {
      row.input = row.output = row.cacheRead = row.cacheWrite = null;
      delete row.cacheWrite1h;
    } else if (a.cacheWrite1h !== b.cacheWrite1h) delete row.cacheWrite1h;
  }
  if (a.session !== b.session) row.session = "";
  if (a.model !== b.model) row.model = "";
  if (
    a.conflict ||
    b.conflict ||
    !row.session ||
    a.model !== b.model ||
    a.project !== b.project ||
    a.pathKeys?.[0] !== b.pathKeys?.[0]
  ) {
    row.conflict = true;
    row.project = "";
    delete row.pathKeys;
  }
  if (!row.conflict && (a.activity || b.activity)) {
    row.activity = "subagent";
    row.agent = "Claude Code · Subagent";
  } else {
    row.agent = "Claude Code";
    delete row.activity;
  }
  return row;
}

const observation = z.iso.datetime({ offset: true });
export function parseLog(text: string, subagent: boolean, match: boolean): LogCounters {
  const rows = new Map<string, UsageRow>();
  const pathCache = new Map<string, ReturnType<typeof projectKeys>>();
  let skipped = 0,
    duplicates = 0,
    partial = false;
  // Read backwards so an exceptionally long transcript can't evict its newest
  // entries or produce an unbounded line array. No transcript leaves this worker.
  for (let end = text.length; end > 0;) {
    const start = text.lastIndexOf("\n", end - 1) + 1;
    const line = text.slice(start, end).trim();
    end = start - 1;
    if (!line) continue;
    try {
      const entry = JSON.parse(line);
      const msg = entry?.message;
      if (entry?.type !== "assistant" || msg?.role !== "assistant" || msg.model === "<synthetic>") continue;
      const u = msg.usage;
      const at =
        typeof entry.timestamp === "string" &&
        entry.timestamp.length <= 64 &&
        observation.safeParse(entry.timestamp).success
          ? Date.parse(entry.timestamp)
          : NaN;
      const input = counter(u?.input_tokens),
        output = counter(u?.output_tokens);
      const cacheRead = optional(u?.cache_read_input_tokens),
        cacheWrite = optional(u?.cache_creation_input_tokens);
      if (!Number.isFinite(at) || at < 0 || at > Date.now() + 60000 || input === null || output === null)
        throw Error();
      const total = input + output + (cacheRead ?? 0) + (cacheWrite ?? 0);
      if (!Number.isSafeInteger(total)) throw Error();
      const id = "claude:" + key(msg.id);
      const cwd =
        typeof entry.cwd === "string" &&
        entry.cwd.length <= 4096 &&
        /^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(entry.cwd)
          ? entry.cwd
          : "";
      if (match && cwd && !pathCache.has(cwd) && pathCache.size < 1000)
        pathCache.set(cwd, projectKeys(cwd, null, null));
      const row: UsageRow = {
        id,
        session: key(entry.sessionId),
        at: new Date(at).toISOString(),
        provider: "Anthropic",
        model: clean(msg.model, 100),
        agent: subagent ? "Claude Code · Subagent" : "Claude Code",
        ...(subagent && { activity: "subagent" as const }),
        project: clean(cwd.split(/[\\/]/).filter(Boolean).at(-1), 96),
        ...(match && cwd && (pathCache.get(cwd) ?? projectKeys(cwd, null, null))),
        ...cacheCreation(u.cache_creation, cacheWrite),
        total,
        input,
        output,
        cacheRead,
        cacheWrite,
        reasoning: null,
        cost: null,
        kind: "unknown",
        tools: null,
        calls: 1,
      };
      const previous = rows.get(id);
      if (previous) duplicates++;
      rows.set(id, previous ? combine(previous, row) : row);
      if (rows.size > 10000) {
        partial = true;
        break;
      }
    } catch {
      skipped++;
    }
  }
  return { rows: [...rows.values()], skipped, duplicates, partial };
}

export type LogScan = {
  logs: { key: string; counters?: LogCounters }[];
  partial: boolean;
  notes?: string[];
  scanKey?: string;
  reuseScan?: boolean;
};
export type LogSnapshot = {
  entries: Map<string, LogCounters>;
  payload: Payload;
  complete: boolean;
  scanKey?: string;
};

// Worker receives only a manifest of validated, reusable counter groups.
export function manifest(snapshot?: LogSnapshot) {
  return snapshot && new Map([...snapshot.entries].map(([key, v]) => [key, v.rows.length]));
}

function indexedRefresh(previous: Payload, reused: number) {
  const coverage = previous.coverage!;
  return coverage.reused === reused ? previous : { ...previous, coverage: { ...coverage, reused } };
}

export function mergeLogs(scan: LogScan, previous?: LogSnapshot): LogSnapshot {
  const { logs } = scan;
  let { partial } = scan;
  if (scan.reuseScan) {
    if (!previous?.scanKey || previous.scanKey !== scan.scanKey || logs.length) throw Error();
    const reused = previous.payload.coverage!.files;
    return { ...previous, payload: indexedRefresh(previous.payload, reused) };
  }
  if (!partial && !scan.notes?.length && previous?.complete && logs.length === previous.entries.size) {
    const keys = [...previous.entries.keys()];
    if (logs.every((log, i) => !log.counters && log.key === keys[i])) {
      // The exact same approved files, in the same order, are still readable.
      return { ...previous, scanKey: scan.scanKey, payload: indexedRefresh(previous.payload, logs.length) };
    }
  }
  let reused = 0,
    skipped = 0,
    duplicates = 0,
    cached = 0;
  const rows = new Map<string, UsageRow>();
  const entries = new Map<string, LogCounters>();
  for (const log of logs) {
    const counters = log.counters ?? previous?.entries.get(log.key);
    if (!counters) throw Error();
    if (!log.counters) reused++;
    // A malformed or future-dated line can later become valid. Do not retain it.
    if (!counters.skipped && !counters.partial && cached + counters.rows.length <= 10000) {
      entries.set(log.key, counters);
      cached += counters.rows.length;
    }
    partial ||= counters.partial;
    skipped += counters.skipped;
    duplicates += counters.duplicates;
    for (const row of counters.rows) {
      const prior = rows.get(row.id);
      if (prior) duplicates++;
      rows.set(row.id, prior ? combine(prior, row) : row);
    }
  }
  partial ||= rows.size > 10000;
  const warnings: string[] = [...(scan.notes ?? [])];
  if (partial)
    warnings.push(
      "Partial scan. Only recent readable logs are included, up to 300 files, 128 MiB total, 32 MiB each and 10,000 responses.",
    );
  if (skipped) warnings.push(skipped + " incomplete entries omitted.");
  const usage = [...rows.values()]
    .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
    .slice(0, 10000);
  const conflicts = usage.filter((r) => r.conflict).length;
  if (conflicts)
    warnings.push(
      counted(conflicts, "response") +
        " with conflicting copies counted once. Automatic project matching withheld.",
    );
  if (usage.some((r) => r.input === null))
    warnings.push("Some copies disagree on the token breakdown. Only their measured total is shown.");
  // A prepend can move all 10,000 rows. Keep a validated reading only
  // when its entire content still matches, regardless of array position.
  // Newly combined copies or corrections must pass the same row schema.
  let payload = connectionPayload.parse({
    usage: previous ? [] : usage,
    warnings,
    summary: counted(usage.length, "recorded response"),
    coverage: { files: logs.length, reused, skipped, duplicates, ...(conflicts && { conflicts }), partial },
  });
  if (previous) {
    const before = previous.payload.usage;
    const saved = new Map(before.map(row => [row.id, row]));
    payload.usage = usage.map(row => {
      const known = saved.get(row.id);
      return known && isDeepStrictEqual(known, row) ? known : usageRow.parse(row);
    });
    if (before.length === payload.usage.length && before.every((row, i) => row === payload.usage[i])) {
      payload.usage = before;
      if (isDeepStrictEqual(previous.payload, payload)) payload = previous.payload;
    }
  }
  // A capped scan can still be reused in full when all its inputs match.
  // Never reuse skipped entries. A future date may become valid with time.
  return {
    entries,
    payload,
    complete: !partial && !skipped && entries.size === logs.length,
    scanKey: skipped ? undefined : scan.scanKey,
  };
}
