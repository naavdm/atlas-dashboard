import { metricValue, type Metric, type Reading } from "./analytics";
import { datedCounter, measuredDaysNeeded, missingMetric, sameSources, sourceId } from "./usage-evidence";

export type UsagePeriod =
  "today" | "yesterday" | "week" | "lastWeek" | "7" | "30" | "90" | "month" | "all" | "custom";
export type Range = { first: string; last: string };
export type QuietHours = { from: string; to: string };
export type Window = Range & { previous?: Range; align?: boolean; valid: boolean };

const dayMs = 86400000;
const utc = (day: string) => Date.parse(day + "T00:00:00Z");
const shift = (day: string, n: number) => new Date(utc(day) + n * dayMs).toISOString().slice(0, 10);
const valid = (day: string) =>
  /^[1-9]\d{3}-\d\d-\d\d$/.test(day) && Number.isFinite(utc(day)) && shift(day, 0) === day;
export function usageWindow(
  period: UsagePeriod,
  today: string,
  weekStart: "mon" | "sun",
  custom: Range,
): Window {
  if (period === "all") return { first: "", last: today, valid: true };
  const day = (new Date(utc(today)).getUTCDay() + (weekStart === "mon" ? 6 : 0)) % 7;
  let first = today,
    last = today;
  switch (period) {
    case "today":
      break;
    case "yesterday":
      first = last = shift(today, -1);
      break;
    case "week":
      first = shift(today, -day);
      break;
    case "lastWeek":
      first = shift(today, -day - 7);
      last = shift(today, -day - 1);
      break;
    case "month":
      first = today.slice(0, 8) + "01";
      break;
    case "custom": {
      ({ first, last } = custom);
      if (!valid(first) || !valid(last) || first > last || last > today) return { first, last, valid: false };
      break;
    }
    default:
      first = shift(today, 1 - Number(period));
  }
  const length = (utc(last) - utc(first)) / dayMs + 1;
  let previous: Range;
  if (period === "week") {
    previous = { first: shift(first, -7), last: shift(last, -7) };
  } else if (period === "month") {
    const end = shift(first, -1);
    const start = end.slice(0, 8) + "01";
    // Avoid comparing a partial month against an arbitrarily longer or
    // shorter span if the previous month had fewer days.
    if (shift(start, length - 1) > end) return { first, last, valid: true };
    previous = { first: start, last: shift(start, length - 1) };
  } else previous = { first: shift(first, -length), last: shift(last, -length) };
  return { first, last, previous, valid: true, align: last === today };
}

export const inPeriod = (r: Reading, range: Range, cutoff?: number) =>
  r.day >= range.first &&
  r.day <= range.last &&
  (cutoff === undefined || r.day !== range.last || r.hour * 60 + (r.minute ?? 0) <= cutoff);
export function quietReading(row: Reading, { from, to }: QuietHours) {
  const hhmm = String(row.hour).padStart(2, "0") + ":" + String(row.minute ?? 0).padStart(2, "0");
  return from < to ? hhmm >= from && hhmm < to : from > to && (hhmm >= from || hhmm < to);
}

export type Bucket = {
  key: string;
  count: number;
  reported: number;
  partial?: boolean;
  value: number;
  first: string;
  last: string;
};
export function usageSeries(rows: Reading[], metric: Metric) {
  const groups = new Map<string, Bucket>();
  const days = new Set(rows.map((r) => r.day));
  const size = days.size <= 90 ? 10 : new Set([...days].map((day) => day.slice(0, 7))).size <= 90 ? 7 : 4;
  for (const row of rows) {
    const key = row.day.slice(0, size);
    const item: Bucket = groups.get(key) ?? { key, count: 0, reported: 0, value: 0, first: row.day, last: row.day };
    item.count++;
    if (item.first > row.day) item.first = row.day;
    if (item.last < row.day) item.last = row.day;
    const value = metricValue(row, metric);
    if (value !== null) {
      item.value += value;
      item.reported++;
      if (metric === "total" && row.tokenState === "partial") item.partial = true;
    }
    groups.set(key, item);
  }
  return [...groups.values()].filter((g) => g.reported > 0).sort((a, b) => a.key.localeCompare(b.key));
}
// Count local calendar dates rather than dividing elapsed hours, which
// changes across daylight saving. A weekday/hour drill selects one weekday.
function eligibleDays(range?: Range, cell?: number) {
  if (!range?.first) return undefined;
  const start = utc(range.first), end = utc(range.last);
  const days = (end - start) / dayMs + 1;
  if (cell === undefined) return days;
  const offset = (Math.floor(cell / 24) - new Date(start).getUTCDay() + 8) % 7;
  return Math.max(0, Math.ceil((days - offset) / 7));
}

type ComparisonIssue = "empty" | "dates" | "sparse" | "limited" | "sources" | "uneven" | "partial" | "session";
export function activityTrend(
  current: Reading[],
  previous: Reading[],
  metric: Metric,
  range?: Window,
  limited?: ReadonlySet<string>,
  cell?: number,
) {
  let incomplete = false, cumulative = false, unavailable = false;
  function total(rows: Reading[], dates?: Range) {
    let value = 0, reported = 0, partial = false;
    const days = new Set<string>(), sources = new Map<string, Set<string>>();
    for (const row of rows) {
      const amount = metricValue(row, metric);
      if (amount === null) {
        if (missingMetric(row, metric)) incomplete = true;
        continue;
      }
      const id = sourceId(row);
      let observed = sources.get(id);
      if (!observed) sources.set(id, (observed = new Set()));
      observed.add(row.day);
      if (limited?.has(id)) unavailable = true;
      if (row.conflict) incomplete = true;
      if (metric === "total" && row.tokenState === "partial") partial = true;
      if (!cumulative && !datedCounter(row)) cumulative = true;
      days.add(row.day);
      reported++;
      value += amount;
    }
    const expected = eligibleDays(dates, cell);
    return { sources, stats: { days: days.size, expected, reported, value, count: rows.length, partial } };
  }
  const { stats: now, sources } = total(current, range);
  const { stats: prior, sources: before } = total(previous, range?.previous);
  // Preserve the recorded totals even when a percentage would be misleading.
  function blocked(): ComparisonIssue | undefined {
    if (!now.reported || !prior.reported || (range && !range.previous)) return "empty";
    if (now.expected !== prior.expected) return "dates";
    const days = now.expected ?? Math.max(now.days, prior.days);
    if (Math.min(now.days, prior.days) < measuredDaysNeeded(days)) return "sparse";
    if (unavailable) return "limited";
    if (!sameSources(sources, before)) return "sources";
    // A dense second connection must not conceal a reader with just a
    // handful of days on one side. Intermittent sources can still match.
    if (sources.size > 1) {
      for (const [id, dates] of sources) {
        const a = dates.size, b = before.get(id)!.size;
        if (Math.min(a, b) < measuredDaysNeeded(Math.max(a, b))) return "uneven";
      }
    }
    if (now.partial || prior.partial || incomplete) return "partial";
    if (cumulative) return "session";
    if (!Number.isFinite(now.value - prior.value)) return "partial";
    return undefined;
  }
  const reason = blocked();
  const difference = reason ? null : now.value - prior.value;
  const change = difference !== null && prior.value > 0 ? (difference / prior.value) * 100 : null;
  return { now, prior, difference, reason, percent: change !== null && Number.isFinite(change) ? change : null };
}

type IntervalClock = {
  day: (at: number) => string;
  minute: (at: number) => string;
  instant: (wall: string) => number;
};

// Counters represent a whole interval. A split proportional to the time spent
// on each side of a boundary would fabricate measurements. Keep only complete
// observation intervals inside a single requested window.
export function withinObservation(
  { since, at }: { since: number; at: number },
  clock: IntervalClock,
  range?: Range,
  hours?: QuietHours,
) {
  if (!Number.isSafeInteger(since) || !Number.isSafeInteger(at) || since >= at) return false;
  const startDay = clock.day(since);
  if (range && (startDay < range.first || clock.day(at - 1) > range.last)) return false;
  if (!hours) return true;
  const { from, to } = hours;
  if (from === to) return false;
  const overnight = from > to;
  const opening = overnight && clock.minute(since) < to ? shift(startDay, -1) : startDay;
  const closing = overnight ? shift(opening, 1) : opening;
  const first = clock.instant(opening + "T" + from);
  const last = clock.instant(closing + "T" + to);
  // A non-existent local boundary during a DST change is not measurable.
  return Number.isFinite(first) && Number.isFinite(last) && since >= first && at <= last;
}
