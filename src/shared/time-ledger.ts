import type { Planner, Item, TimeBlock } from "./planner";

type Time = Item<"time">;
type Ledger = Planner["time"];
type Clock = { day: (at: number) => string; bounds: (day: string) => { end: number } };
type Credit = TimeBlock & { offset: number };
type Resolved = Time & { creditedMs: number; overlapMs: number; future: boolean };
type Result = {
  entries: Resolved[];
  blocks: Credit[][];
  clock?: Clock;
  daily?: Resolved[];
  computed: number;
  recheck: number;
};

const sourceOrder = { manual: 0, timer: 1, focus: 2 };
const cache = new WeakMap<Ledger, Result>();
const millis = (blocks: TimeBlock[]) => blocks.reduce((sum, b) => sum + (b.until - b.from), 0);
const rounded = (elapsed: number) => Math.round(elapsed / 60000);

// A suspended tab may retry a completed session after someone deleted it.
// The bounded activity history protects recent deletions without changing
// the saved workspace format. Older deletions rely on the local receipt.
export function timeWasRemoved(ledger: Pick<Planner, "audit">, id: string) {
  return ledger.audit.some((e) => e.kind === "time" && e.id === id && e.action === "removed");
}

// Only stored entries use their original blocks. Reports carry exact elapsed
// time, even where an old whole-minute field cannot represent a short sample.
export function elapsedMs(entry: Time) {
  if ("creditedMs" in entry && typeof entry.creditedMs === "number") return entry.creditedMs;
  return entry.blocks ? millis(entry.blocks) : (entry.durationMs ?? entry.minutes * 60000);
}
export function elapsedMinutes(entries: Time[]) {
  return entries.reduce((sum, r) => sum + elapsedMs(r), 0) / 60000;
}

// Reconcile spans globally, before filtering by project, category or date.
// Only unambiguous intervals compete for time. Floating durations have an
// ordering timestamp but no defensible start or finish. Rounding boundaries
// use the cumulative duration, so 60 one-second rows are one minute in total.
// Billing and value always use exact credited milliseconds.
function resolve(records: Ledger, now: number): Result {
  const prior = cache.get(records);
  if (prior && now >= prior.computed && now < prior.recheck) return prior;
  const spans: Array<TimeBlock & { i: number }> = [];
  const blocks: Credit[][] = [];
  let recheck = Infinity;
  const entries: Resolved[] = records.map(({ data }, i) => {
    const stamp = Date.parse(data.at);
    const ends = Math.max(stamp, data.blocks?.at(-1)?.until ?? 0);
    const future = ends > now;
    if (future) recheck = Math.min(recheck, ends);
    else if (data.blocks) {
      blocks[i] = [];
      for (const b of data.blocks) spans.push({ ...b, i });
    } else spans.push({ from: stamp, until: stamp + elapsedMs(data), i });
    return { ...data, minutes: 0, creditedMs: 0, overlapMs: 0, future };
  });
  spans.sort(
    (a, b) =>
      a.from - b.from ||
      sourceOrder[entries[a.i].kind] - sourceOrder[entries[b.i].kind] ||
      entries[a.i].id.localeCompare(entries[b.i].id),
  );
  let cursor = 0,
    elapsed = 0;
  for (const { from, until, i } of spans) {
    const entry = entries[i];
    const start = entry.blocks ? Math.min(until, Math.max(cursor, from)) : from;
    entry.overlapMs += start - from;
    if (start === until) continue;
    if (entry.blocks) {
      blocks[i].push({ from: start, until, offset: elapsed });
      cursor = until;
    }
    const length = until - start;
    entry.creditedMs += length;
    entry.minutes += rounded(elapsed + length) - rounded(elapsed);
    elapsed += length;
  }
  const result = { entries, blocks, computed: now, recheck };
  cache.set(records, result);
  return result;
}

// One entry per original record, including zero when entirely overlapped.
// For editing and exporting always use the source record.
export function effectiveTime(records: Ledger, now = Date.now()) {
  return resolve(records, now).entries;
}

export function dailyTime(records: Ledger, clock: Clock, now = Date.now()) {
  const result = resolve(records, now);
  if (result.daily && result.clock === clock) return result.daily;
  const daily: Resolved[] = [];
  result.entries.forEach((entry, i) => {
    if (!entry.creditedMs) return;
    const spans = result.blocks[i];
    if (!spans?.length) {
      daily.push(entry);
      return;
    }
    const first = spans[0].from;
    if (clock.day(first) === clock.day(spans[spans.length - 1].until - 1)) {
      daily.push(
        clock.day(first) === clock.day(Date.parse(entry.at))
          ? entry
          : { ...entry, at: new Date(first).toISOString() },
      );
      return;
    }
    const days = new Map<string, Resolved>();
    for (const b of spans) {
      let start = b.from;
      while (start < b.until) {
        const day = clock.day(start);
        const until = Math.min(clock.bounds(day).end, b.until);
        if (!Number.isFinite(until) || until <= start) throw Error("Invalid calendar boundary");
        const group = days.get(day) ?? {
          ...entry,
          at: new Date(start).toISOString(),
          minutes: 0,
          creditedMs: 0,
          overlapMs: 0,
        };
        const offset = b.offset + start - b.from;
        group.creditedMs += until - start;
        group.minutes += rounded(offset + until - start) - rounded(offset);
        days.set(day, group);
        start = until;
      }
    }
    daily.push(...days.values());
  });
  result.clock = clock;
  result.daily = daily;
  return daily;
}

// Never invent missing intervals for paused legacy timers. If a hardware
// clock jumps backwards, fall back to a duration instead of unsafe blocks.
export function appendBlock(blocks: TimeBlock[] | undefined, from: number, until: number) {
  if (!blocks || !Number.isSafeInteger(from) || !Number.isSafeInteger(until) || until < from) return;
  if (from === until) return blocks;
  const last = blocks.at(-1);
  if (last && last.until > from) return;
  if (last && last.until === from) return [...blocks.slice(0, -1), { from: last.from, until }];
  if (blocks.length >= 128) return;
  return [...blocks, { from, until }];
}

export function timerBlocks(blocks: TimeBlock[] | undefined, elapsed: number) {
  return blocks?.length && millis(blocks) === elapsed ? blocks : undefined;
}

// Current project rates value confirmed manual and stopwatch entries only.
// They are neither historical invoices nor the cost of a running agent.
export function timeValue(rows: Time[], rates: Map<string, number>) {
  let confirmed = 0,
    focus = 0,
    rated = 0,
    value = 0;
  for (const r of rows) {
    const ms = elapsedMs(r);
    if (r.kind === "focus") {
      focus += ms;
      continue;
    }
    confirmed += ms;
    const rate = rates.get(r.project);
    if (rate === undefined) continue;
    rated += ms;
    value += ms * rate;
  }
  return { confirmed: confirmed / 60000, focus: focus / 60000, rated: rated / 60000, value: value / 3600000 };
}
