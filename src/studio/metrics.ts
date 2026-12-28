import { dailyTime } from "@shared/time-ledger";
import { calendarClock } from "../lib/zoned";
import type { Planner, Routine, Goal } from "@shared/planner";
import type { Todo, Todos } from "@shared/todos";
import { displayedProgress, progress } from "@shared/tracking";
import { comparableProgress, matchesReading, type ProgressPoint } from "@shared/progress-history";
import { routineHistory } from "@shared/routine-plan";

export function dateKey(at: string | number) {
  return calendarClock.day(at);
}
export const goalSources = {
  manual: "Manual measurements",
  linked: "Tasks assigned to this goal",
  tasks: "Completed tasks",
  milestones: "Completed milestones",
  project: "Project progress",
  habit: "Routine completions",
  focus: "Time logged in hours",
  linkedTime: "Time assigned to this goal",
  subgoals: "Average progress of subgoals",
};

// Keep short sessions visible. Rounding decimal hours to two places can
// otherwise show both "1 / 1" and "0 hours to go" for an unfinished goal.
const shortNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const tinyNumber = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
export const goalNumber = (n: number) =>
  n && Math.abs(n) < 0.01 ? tinyNumber.format(n) : shortNumber.format(n);
const clockGoal = (g: Goal) => g.source === "focus" || g.source === "linkedTime";
export function goalAmount(g: Goal, value: number) {
  if (clockGoal(g)) return hoursLabel(value);
  const singular = value === 1 && g.source !== "manual" && ["tasks", "milestones", "checks"].includes(g.unit);
  const unit = singular ? g.unit.slice(0, -1) : g.unit;
  return goalNumber(value) + (unit === "%" ? "" : " ") + unit;
}
function hoursLabel(value: number) {
  const seconds = Math.floor(Math.abs(value) * 3600 + 1e-8);
  if (!seconds) return value ? "<1s" : "0m";
  const h = Math.floor(seconds / 3600),
    m = Math.floor((seconds % 3600) / 60),
    s = seconds % 60;
  return (
    (value < 0 ? "−" : "") + [h && goalNumber(h) + "h", m && m + "m", s && s + "s"].filter(Boolean).join(" ")
  );
}
export const goalPair = (g: Goal, value: number) =>
  (clockGoal(g) ? goalAmount(g, value) : goalNumber(value)) + " / " + goalAmount(g, g.target);

function inWindow(g: Goal, day: string, today: string) {
  return day <= today && (!g.start || day >= g.start);
}

export function goalTaskDay(g: Goal, task: Todo, today: string, linked = task.meta?.goal === g.id) {
  if (
    !task.completedAt ||
    !(g.source === "linked" ? linked : g.source === "tasks" && (!g.project || task.project === g.project))
  )
    return null;
  const day = dateKey(task.completedAt);
  return inWindow(g, day, today) ? day : null;
}

// A snapshot is immutable. Reuse its lookup tables across the Goals grid,
// Home and reminders, and release them when React Query drops the old data.
function byId<T>(key: (r: T) => string | null) {
  const cache = new WeakMap<T[], Map<string, T[]>>();
  return (rows: T[], id: string | null) => {
    let index = cache.get(rows);
    if (!index) {
      index = new Map<string, T[]>();
      for (const row of rows) {
        const k = key(row);
        if (!k) continue;
        const list = index.get(k);
        if (list) list.push(row);
        else index.set(k, [row]);
      }
      cache.set(rows, index);
    }
    return (id && index.get(id)) || [];
  };
}
const childrenOf = byId((r: Planner["goals"][number]) => r.data.parent);
const measurements = byId((r: Planner["progress"][number]) => r.id);
const checkIns = byId((r: Planner["checks"][number]) => r.id);

// Date conversion in particular is expensive for a non-system time zone.
// Group a saved completion or credited interval once, then apply each goal's
// date window at read time. dailyTime supplies a fresh array on rollover.
function dailyTotals<T>(
  read: (row: T) => { at: string; amount: number; project: string; goal?: string | null } | null,
) {
  type Days = Map<string, number>;
  const cache = new WeakMap<T[], { clock: typeof calendarClock; totals: Map<string, Days> }>();
  return (rows: T[], g: Goal) => {
    let index = cache.get(rows);
    if (index?.clock !== calendarClock) {
      const totals = new Map<string, Days>();
      function add(key: string, day: string, amount: number) {
        let days = totals.get(key);
        if (!days) {
          days = new Map<string, number>();
          totals.set(key, days);
        }
        days.set(day, (days.get(day) ?? 0) + amount);
      }
      for (const row of rows) {
        const item = read(row);
        if (!item) continue;
        const day = dateKey(item.at);
        add("", day, item.amount);
        if (item.project) add("p:" + item.project, day, item.amount);
        if (item.goal) add("g:" + item.goal, day, item.amount);
      }
      index = { clock: calendarClock, totals };
      cache.set(rows, index);
    }
    const key =
      g.source === "linked" || g.source === "linkedTime" ? "g:" + g.id : g.project ? "p:" + g.project : "";
    return index.totals.get(key) ?? [];
  };
}
const taskTotals = dailyTotals((t: Todo) =>
  t.completedAt ? { at: t.completedAt, amount: 1, project: t.project, goal: t.meta?.goal } : null,
);
const timeTotals = dailyTotals((e: ReturnType<typeof dailyTime>[number]) => ({
  at: e.at,
  amount: e.creditedMs,
  project: e.project,
  goal: e.goalId,
}));

// Parent percentages combine ratios, never sums in incompatible units.
// A parent has no synthetic past. The graph records only dated source evidence.
function subgoalValue(
  goal: Goal,
  planner: Planner,
  todos: Todos | undefined,
  today: string,
  ancestors: Set<string>,
): number | null {
  if (ancestors.has(goal.id)) return null;
  const children = childrenOf(planner.goals, goal.id);
  if (!children.length) return null;
  ancestors.add(goal.id);
  let percent = 0;
  for (const { data: c } of children) {
    if (c.source === "subgoals") {
      const sub = subgoalValue(c, planner, todos, today, ancestors);
      if (sub === null) return null;
      percent += sub;
    } else {
      const stats = goalMetrics(c, planner, todos, today);
      if (!stats.available) return null;
      percent += Math.min(1, stats.value / c.target) * 100;
    }
  }
  ancestors.delete(goal.id);
  return percent / children.length;
}

export function goalMetrics(
  goal: Goal,
  planner: Planner,
  todos: Todos | undefined,
  today: string,
  historyOnly = false,
) {
  let available = true;
  const cumulative = new Map<string, number>();
  let composite = 0;
  let projectValue: number | undefined, paceFrom: string | undefined;
  let separateReadings = false, currentReading = true;
  const hours = clockGoal(goal);
  const add = (date: string, count: number) => {
    if (inWindow(goal, date, today)) cumulative.set(date, (cumulative.get(date) ?? 0) + count);
  };
  const relevant = (name: string) => !goal.project || goal.project === name;
  if (goal.source === "manual") {
    for (const entry of measurements(planner.progress, goal.id))
      if (entry.day <= today) cumulative.set(entry.day, entry.value);
    available = cumulative.size > 0;
  } else if (goal.source === "tasks" || goal.source === "linked") {
    available = !!todos;
    if (todos) for (const [day, n] of taskTotals(todos.items, goal)) add(day, n);
  } else if (goal.source === "habit") {
    for (const check of checkIns(planner.checks, goal.routine))
      if (check.result === "done") add(check.day, 1);
  } else if (hours) {
    for (const [day, n] of timeTotals(dailyTime(planner.time, calendarClock), goal)) add(day, n);
  } else if (goal.source === "subgoals") {
    const current = historyOnly ? null : subgoalValue(goal, planner, todos, today, new Set());
    available = current !== null;
    // Recomputing a parent today does not mean it reached its target today.
    // Fabricating a new daily point would retrigger a reminder every morning.
    composite = current ?? 0;
  } else if (goal.source === "project") {
    // Keep the last reading per day. Missing evidence is different from zero.
    const project = todos?.projects?.find((p) => p.name === goal.project);
    const points = (todos?.history ?? [])
      .filter((h) => h.name === goal.project && dateKey(h.at) <= today)
      .reverse();
    let last: number | null = null;
    let previous: ProgressPoint | undefined;
    for (const entry of points) {
      last = entry.percent;
      const day = dateKey(entry.at);
      if (previous && !comparableProgress(previous, entry)) {
        paceFrom = day;
        if (last !== null && !entry.reconciled && cumulative.size > 0) separateReadings = true;
      }
      previous = entry;
      if (entry.reconciled) continue;
      if (last === null) cumulative.delete(day);
      else cumulative.set(day, last);
    }
    const live =
      !historyOnly && project && todos
        ? progress(
            project,
            todos.items.filter((t) => t.project === project.name),
            todos.reports,
          )
        : undefined;
    const current = historyOnly ? last : live?.value ?? null;
    available = current !== null;
    // Display the live value independently of the timeline. A missing
    // history point is not evidence that the project changed today.
    projectValue = current ?? undefined;
    currentReading = !!previous && (live ? matchesReading(previous, live) : !previous.reconciled);
  } else if (goal.source === "milestones") {
    const rows = todos?.projects?.filter((p) => relevant(p.name)) ?? [];
    available = !!todos;
    if (available)
      cumulative.set(
        today,
        rows.reduce((n, p) => n + p.milestones.filter((m) => m.done).length, 0),
      );
  }
  let value = composite,
    elapsedMs = 0;
  const series = [...cumulative]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, n]) => {
      if (hours) {
        elapsedMs += n;
        value = elapsedMs / 3600000;
      } else value = goal.source === "manual" || goal.source === "project" ? n : value + n;
      return { day, value };
    });
  if (projectValue !== undefined) value = projectValue;
  const percent = available ? displayedProgress((100 * value) / goal.target) : 0;
  const reached = available && value >= goal.target;
  const late = !!goal.due && goal.due < today && !reached;
  const days = goal.due ? Math.floor((Date.parse(goal.due) - Date.parse(today)) / 86400000) + 1 : null;
  const needed = available && days && days > 0 && !reached ? (goal.target - value) / days : null;
  const continuous = paceFrom ? series.filter((row) => row.day >= paceFrom!) : series;
  const pace = goalPace(goal, available && currentReading ? continuous : [], today);
  return { value, series, percent, reached, late, needed, available, separateReadings, ...pace };
}

// Use a recorded baseline and the net change. Sparse or stale readings
// cannot establish a plausible trend. Undated milestone totals have no pace.
export function goalPace(goal: Goal, series: { day: string; value: number }[], today: string) {
  const noPace = { forecast: null, weekly: null, perWeek: null, span: null };
  const through = Date.parse(today);
  const recent = series.filter((p) => Date.parse(p.day) >= through - 28 * 86400000);
  const first = recent[0],
    last = series.at(-1),
    manual = goal.source === "manual" || goal.source === "project";
  if (!last || !first || goal.source === "milestones" || goal.source === "subgoals") return noPace;
  const before = series.filter((d) => Date.parse(d.day) <= through - 7 * 86400000).at(-1);
  const weekly = manual && !before ? null : last.value - (before?.value ?? 0);
  const span = (through - Date.parse(first.day)) / 86400000;
  if (span < 7 || recent.length < 3 || (manual && through - Date.parse(last.day) > 7 * 86400000))
    return { ...noPace, weekly };
  const delta = last.value - first.value;
  const perWeek = (delta * 7) / span;
  const daysLeft = delta > 0 ? Math.ceil(((goal.target - last.value) * span) / delta) : null;
  const forecast =
    daysLeft && daysLeft > 0 && daysLeft <= 3660
      ? new Date(through + daysLeft * 86400000).toISOString().slice(0, 10)
      : null;
  return { weekly, perWeek, forecast, span };
}

export function routineStats(r: Routine, planner: Planner, today: string) {
  return routineHistory(r, planner.checks, today);
}

// Use the same calendar days and net elapsed time as Time. An interval
// attached to both a goal and a routine never implies a routine check.
export function routineTime(id: string, time: Planner["time"], first: string, last: string) {
  if (!time.some((t) => t.data.routineId === id)) return null;
  let credited = 0;
  for (const row of dailyTime(time, calendarClock)) {
    if (row.routineId !== id) continue;
    const day = dateKey(row.at);
    if (day >= first && day <= last) credited += row.creditedMs;
  }
  return credited ? hoursLabel(credited / 3600000) : null;
}
