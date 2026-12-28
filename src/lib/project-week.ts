import type { Todos } from "@shared/todos";
import { shift } from "./dates";
import type { DailyCredit } from "./review-time";
import { weeklyReview } from "./weekly-review";
import { calendarClock } from "./zoned";

export const timeBuckets = {
  estimated: "Estimated tasks",
  outside: "Outside the plan",
  unestimated: "Planned without estimates",
  unlinked: "No linked task",
  noPlan: "No saved plan",
} as const;
type Bucket = keyof typeof timeBuckets;
type Credit = { day: string; record: DailyCredit; bucket: Bucket };
type Day = ReturnType<typeof weeklyReview>["days"][number];
type ProjectRow = NonNullable<Day["plan"]>["rows"][number] & { day: string; other: number };

function summarize(days: { saved: boolean; entries: Credit[]; rows: ProjectRow[]; moved: boolean }[]) {
  const entries = days.flatMap((d) => d.entries).sort((a, b) => b.record.creditedMs - a.record.creditedMs);
  const buckets: Record<Bucket, number> = {
    estimated: 0,
    outside: 0,
    unestimated: 0,
    unlinked: 0,
    noPlan: 0,
  };
  let logged = 0;
  for (const { record, bucket } of entries) {
    buckets[bucket] += record.creditedMs;
    logged += record.creditedMs;
  }
  const rows = days
    .flatMap((d) => d.rows)
    .sort(
      (a, b) =>
        Math.max(0, b.ms - b.estimate) - Math.max(0, a.ms - a.estimate) ||
        b.ms - a.ms ||
        b.day.localeCompare(a.day),
    );
  const overruns = rows.filter((r) => r.ms > r.estimate);
  return {
    entries,
    buckets,
    logged,
    rows,
    coverage: days.filter((d) => d.saved).length,
    moved: days.some((d) => d.moved),
    planned: rows.reduce((sum, r) => sum + r.estimate, 0),
    matched: rows.reduce((sum, r) => sum + r.ms, 0),
    overruns: overruns.length,
    over: overruns.reduce((sum, r) => sum + r.ms - r.estimate, 0),
  };
}

// A saved plan has task IDs, not historic projects. Compare those IDs exactly
// as Insights does. For the ledger, always use the project on the entry itself.
export function projectWeek(
  daily: DailyCredit[],
  todos: Pick<Todos, "items" | "originalDays">,
  project: string,
  last: string,
  clock = calendarClock,
) {
  const week = weeklyReview(daily, todos, last, clock);
  const previousFirst = shift(week.first, -7);
  const previousLast = shift(week.first, -1);
  const { start } = clock.bounds(previousFirst);
  const end = clock.bounds(last).end;
  const boundary = clock.bounds(week.first).start;
  const byDay = new Map<string, DailyCredit[]>();
  let previous = 0;
  for (const record of daily) {
    if (record.project !== project || !record.creditedMs) continue;
    const at = Date.parse(record.at);
    if (!(at >= start && at < end)) continue;
    if (at < boundary) {
      previous += record.creditedMs;
      continue;
    }
    const day = clock.day(at);
    const logs = byDay.get(day) ?? [];
    logs.push(record);
    byDay.set(day, logs);
  }
  const days = week.days.map(({ day, plan }) => {
    const estimates = new Map(plan?.rows.map((r) => [r.id, r]));
    const unestimated = new Set(plan?.withoutEstimate.map((r) => r.id));
    const credits = new Map<string, number>();
    let moved = false;
    const entries: Credit[] = (byDay.get(day) ?? []).map((record) => {
      const id = record.taskId;
      let bucket: Bucket = "unlinked";
      if (!plan) bucket = "noPlan";
      else if (id) {
        const row = estimates.get(id);
        if (row) {
          bucket = "estimated";
          credits.set(id, (credits.get(id) ?? 0) + record.creditedMs);
          if (row.project !== project) moved = true;
        } else if (unestimated.has(id)) bucket = "unestimated";
        else if (plan.outsideTasks.has(id)) bucket = "outside";
      }
      return { day, record, bucket };
    });
    const rows = (plan?.rows ?? [])
      .filter((r) => r.project === project)
      .map((r) => {
        const other = r.ms - (credits.get(r.id) ?? 0);
        if (other) moved = true;
        return { ...r, day, other };
      });
    const info = { saved: !!plan, entries, rows, moved };
    return { day, saved: info.saved, ...summarize([info]) };
  });
  const result = summarize(days);
  return { first: week.first, last, days, previousFirst, previousLast, previous, ...result };
}
export type ProjectWeek = ReturnType<typeof projectWeek>;
