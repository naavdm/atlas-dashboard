import { z } from "zod";
import type { UsageRow } from "./connections";

const timestamp = z.number().int().positive().max(8.64e15);
const number = z.number().int().nonnegative().safe();
const session = z.string().regex(/^[0-9a-f]{20}$/);
export const intervalDetailLimit = 1024;
export const changesPerInterval = 128;
const sessionLimit = 3000;
const change = z.tuple([session, number.positive()]);
type Change = z.infer<typeof change>;

export const tokenWindow = z
  .object({
    since: timestamp,
    at: timestamp,
    tokens: number,
    changed: number,
    initial: number,
    lower: number,
    // These are a subset of tokens, never additional usage. No source
    // names, working directories, project labels or prompts are retained.
    increases: z.array(change).min(1).max(changesPerInterval).optional(),
    partial: z.literal(true).optional(),
  })
  .strict()
  .refine((r) => {
    if (r.since >= r.at) return false;
    const items = r.increases;
    if (!items) return true;
    if (items.length > r.changed || new Set(items.map(([key]) => key)).size !== items.length) return false;
    const sum = items.reduce((total, [, n]) => total + n, 0);
    return items.length === r.changed ? sum === r.tokens : sum <= r.tokens - (r.changed - items.length);
  });
export const intervalHistory = z
  .object({
    started: timestamp,
    checked: timestamp,
    windows: z.array(tokenWindow).max(500),
    partial: z.literal(true).optional(),
  })
  .strict()
  .refine((h) => {
    let count = 0,
      end = h.started;
    for (const w of h.windows) {
      count += w.increases?.length ?? 0;
      if (count > intervalDetailLimit || w.since < end) return false;
      end = w.at;
    }
    return end <= h.checked;
  });
export type TokenWindow = z.infer<typeof tokenWindow>;
export type IntervalHistory = z.infer<typeof intervalHistory>;
// The original pair remains valid. Extended baselines store the set of
// contributing counters and, for briefly missing sessions, the number of
// skipped reads. Neither values from individual components nor labels persist.
const baseline = z.tuple([session, number, number.max(7).optional(), number.max(3).optional()]);
type Baseline = z.infer<typeof baseline>;

export const counterState = z
  .object({
    history: intervalHistory,
    // Source identifiers are already hashed in the reader, before crossing the worker boundary.
    high: z.array(baseline).max(sessionLimit),
    fresh: z.boolean().optional(),
    // Set on the first successful read AFTER the additional opt-in. The
    // preceding interval can still contribute its existing aggregate.
    detailed: z.literal(true).optional(),
  })
  .strict();
export type CounterState = z.infer<typeof counterState>;

// Only disclose evidence of saved, currently comparable counters to setup.
// Missing sessions retained for recovery cannot establish a fresh baseline.
export const counterEvidence = z.object({
  checked: timestamp,
  sessions: z.int().positive().max(sessionLimit),
  detailed: z.boolean(),
  partial: z.boolean(),
  increased: z.boolean(),
}).strict();

export function savedCounters(state?: CounterState): z.infer<typeof counterEvidence> | undefined {
  if (!state || state.fresh) return;
  const sessions = state.high.reduce((count, item) => count + (item[3] ? 0 : 1), 0);
  if (!sessions) return;
  const { checked, windows, partial } = state.history;
  const latest = windows.at(-1);
  return {
    checked, sessions, detailed: !!state.detailed,
    partial: !!partial || (latest?.at === checked && !!latest.partial),
    increased: latest?.at === checked && latest.tokens > 0,
  };
}

export function clearIntervalDetails(state: CounterState) {
  delete state.detailed;
  state.high = state.high.filter((item) => !item[3]);
  for (const w of state.history.windows) delete w.increases;
}

// The newest observations take priority. Within a busy check retain the
// largest increases, breaking ties by hash so the result is deterministic.
function trimDetails(windows: TokenWindow[]) {
  let left = intervalDetailLimit;
  for (let i = windows.length - 1; i >= 0; i--) {
    const row = windows[i],
      items = row.increases;
    if (!items) continue;
    if (items.length > left) {
      const updated = { ...row };
      if (left) updated.increases = items.slice(0, left);
      else delete updated.increases;
      windows[i] = updated;
    }
    left = Math.max(0, left - items.length);
  }
}

function basis(entry: UsageRow) {
  // A Codex rollout may gain a breakdown but its total always comes from
  // tokens_used. Hermes adds nullable cache fields to input and output.
  if (!entry.id?.startsWith("hermes:")) return 0;
  return 4 + Number(entry.cacheRead != null) + 2 * Number(entry.cacheWrite != null);
}

// Never infer per-hour rates from a lifetime counter. A source may disappear,
// reappear with old rows, reset, change order or lack a trusted start time.
// Only count increases from known baselines and genuinely new sessions.
export function observe(
  previous: CounterState | undefined,
  at: number,
  rows: UsageRow[],
  options: { details?: boolean; partial?: boolean } = {},
): CounterState {
  const since = previous?.history.checked;
  if (since !== undefined && at <= since) return previous!;
  const prior = new Map<string, Baseline>();
  for (const item of previous?.high ?? []) prior.set(item[0], item);
  const fresh = !previous || previous.fresh;
  const point: TokenWindow = { since: since ?? at, at, tokens: 0, changed: 0, initial: 0, lower: 0 };
  const retain = !fresh && previous?.detailed && options.details;
  const changes: Change[] = [];
  const next: Baseline[] = [];
  const usable = new Map<string, UsageRow | null>();
  let partial = !!options.partial || rows.length > sessionLimit;
  for (const entry of rows.slice(0, sessionLimit)) {
    const { session: key, total } = entry;
    if (!/^[0-9a-f]{20}$/.test(key) || entry.tokenState || !Number.isSafeInteger(total) || total < 0) {
      usable.set(key, null);
      partial = true;
      continue;
    }
    // Never choose an arbitrary baseline among conflicting copies.
    const copy = usable.get(key);
    if (copy === undefined) usable.set(key, entry);
    else if (
      !copy ||
      total !== copy.total ||
      entry.startedAt !== copy.startedAt ||
      basis(entry) !== basis(copy)
    ) {
      usable.set(key, null);
      partial = true;
    }
  }
  for (const [key, entry] of usable) {
    if (!entry) continue;
    const { total } = entry;
    const priorRow = prior.get(key);
    const fields = basis(entry);
    const same = priorRow && fields === (priorRow[2] ?? 0);
    const before = same && !priorRow[3] ? priorRow[1] : undefined;
    const started = Date.parse(entry.startedAt ?? "");
    const isNew = !priorRow && !!since && started > since && started <= at;
    const delta = before === undefined ? (isNew ? total : 0) : Math.max(total - before, 0);
    if (before === undefined && !isNew) point.initial++;
    if (before !== undefined && total < before) point.lower++;
    if (delta > 0) {
      if (!Number.isSafeInteger(point.tokens + delta)) throw Error("Counter exceeds safe precision.");
      point.tokens += delta;
      point.changed++;
      if (retain) changes.push([key, delta]);
    }
    const high = same ? Math.max(total, priorRow[1]) : total;
    next.push(fields ? [key, high, fields] : [key, high]);
    prior.delete(key);
  }
  if (partial || previous?.history.partial) point.partial = true;
  for (const [key, high, fields = 0, missed = 0] of prior.values()) {
    if (!missed) point.partial = true;
    // A reappearing session always starts a new baseline. A short-lived
    // high-water mark prevents a reset during a gap from replaying growth.
    if (options.details && missed < 3 && next.length < sessionLimit)
      next.push([key, high, fields, missed + 1]);
  }
  if (changes.length)
    point.increases = changes
      .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))
      .slice(0, changesPerInterval);
  const active = !fresh && (point.tokens > 0 || point.initial > 0 || point.lower > 0);
  const old = previous?.history.windows ?? [];
  const windows = active ? [...old, point].slice(-500) : old;
  if (changes.length) trimDetails(windows);
  const result: CounterState = {
    history: { started: previous?.history.started ?? at, checked: at, windows },
    high: next,
  };
  if (partial) result.history.partial = true;
  if (options.details) result.detailed = true;
  return result;
}
