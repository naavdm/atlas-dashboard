import type { Planner } from "@shared/planner";
import type { Todos } from "@shared/todos";
import type { Reading } from "@shared/analytics";
import { dailyTime } from "@shared/time-ledger";
import { shift as shifted, dayLabel } from "./dates";
import { calendarClock } from "./zoned";

export const workTopics = {
  tasks: "Tasks",
  time: "Time",
  usage: "AI usage",
  goals: "Goals",
  routines: "Routines",
  projects: "Projects",
  calendar: "Calendar",
  automations: "Automations",
};
export type Area = keyof typeof workTopics | "personal";
export type Pair = { label: string; value: string; note?: string };
export type Insight = {
  // A fixed rule ID, never a project, session, source or personal label.
  id: string;
  area: Area;
  topic: string;
  message: string;
  detail: string;
  how: string;
  rows: Pair[];
  bars?: {label:string;value:string;n:number}[];
  note?: string;
  target?: string;
  action?: string;
  current?: boolean;
  companion?: { label: string; how: string; action: string; area: Area; target?: string };
};
export type Period = {
  day: string;
  minutes: number;
  tasks: number;
  checks: number;
  tokens: number;
  partial: number;
  records: number;
};
export { shifted };
export const amount = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format;
export function percent(part: number, whole: number) {
  const n = Math.round((100 * part) / whole);
  if (n === 100 && part < whole) return ">99%";
  if (n === 0 && part > 0) return "<1%";
  return n + "%";
}
export function durationText(n: number) {
  const m = Math.round(n);
  return m < 60 ? minutesText(n) : amount(Math.floor(m / 60)) + "h" + (m % 60 ? " " + (m % 60) + "m" : "");
}
export const minutesText = (n: number) => (n > 0 && n < 1 ? "<1 min" : amount(Math.round(n)) + " min");
export function windowOf(last: string, days: number) {
  return Array.from({ length: days }, (_, i): Period => ({
    day: shifted(last, i - days + 1),
    minutes: 0,
    tasks: 0,
    checks: 0,
    tokens: 0,
    partial: 0,
    records: 0,
  }));
}
export function periods(
  last: string,
  days: number,
  todos: Todos,
  planner: Planner,
  usage: Reading[],
  now = Date.now(),
) {
  const all = windowOf(last, days * 2);
  const recent = all.slice(days),
    prior = all.slice(0, days);
  const first = recent[0].day;
  const byDay = new Map(all.map((d) => [d.day, d]));
  const today = windowOf(shifted(last, 1), 1)[0];
  byDay.set(today.day, today);
  const completed = [];
  for (const task of todos.items) {
    if (!task.completedAt || Date.parse(task.completedAt) > now) continue;
    const d = byDay.get(calendarClock.day(task.completedAt));
    if (!d) continue;
    d.tasks++;
    if (d.day >= first && d !== today) completed.push({ task, day: d.day, at: task.completedAt });
  }
  const timed = [];
  for (const item of dailyTime(planner.time, calendarClock, now)) {
    const d = byDay.get(calendarClock.day(item.at));
    if (!d) continue;
    d.minutes += item.creditedMs / 60000;
    if (d.day >= first && d !== today) timed.push({ item, day: d.day });
  }
  for (const c of planner.checks) {
    const d = byDay.get(c.day);
    if (d && c.result === "done") d.checks++;
  }
  const used: Reading[] = [],
    previous: Reading[] = [];
  for (const r of usage) {
    const d = byDay.get(r.day);
    if (!d) continue;
    if (d !== today) (r.day >= first ? used : previous).push(r);
    // Flat subscriptions and charge-only reports cannot stand in for a zero reading.
    if (r.tokenState === "missing") continue;
    d.tokens += r.total;
    d.records++;
    if (r.tokenState === "partial") d.partial++;
  }
  const totals = (rows: Period[]) =>
    rows.reduce(
      (t, d) => ({
        taskCount: t.taskCount + d.tasks,
        minutes: t.minutes + d.minutes,
        checks: t.checks + d.checks,
        tokens: t.tokens + d.tokens,
        tokenRecords: t.tokenRecords + d.records,
        partial: t.partial + d.partial,
      }),
      { taskCount: 0, minutes: 0, checks: 0, tokens: 0, tokenRecords: 0, partial: 0 },
    );
  return {
    first,
    last,
    days,
    today,
    prior,
    recent,
    completed,
    timed,
    used,
    previous,
    then: totals(prior),
    ...totals(recent),
  };
}
export type Periods = ReturnType<typeof periods>;

// Avoid unstable selection on ties and tiny denominators. Missing labels
// still contribute to the denominator. The caller chooses their eligible subset.
export function leader(values: Map<string, number>, total: number, minimumShare = 0.25) {
  const ranked = [...values]
    .filter((r) => !!r[0] && r[1] > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const top = ranked[0];
  if (!top || !total || top[1] === ranked[1]?.[1] || top[1] < total * minimumShare) return;
  return { label: top[0], value: top[1], ranked };
}
export function addFor(map: Map<string, number>, label: string, n: number) {
  if (label) map.set(label, (map.get(label) ?? 0) + n);
}
export function dailyRows(s: Periods, field: "tasks" | "checks" | "minutes" | "tokens") {
  const show = (d: Period) =>
    field === "minutes"
      ? minutesText(d.minutes)
      : field === "tokens" && !d.records
        ? "No reading"
        : amount(d[field]);
  return s.recent
    .map((d, i) => ({
      label: dayLabel(d.day, true),
      value: show(d),
      note: dayLabel(s.prior[i].day, true) + " · " + show(s.prior[i]),
    }))
    .reverse();
}

export function observedOn(s: Periods, key: "tasks" | "checks" | "minutes") {
  const minimum = Math.max(2, Math.ceil(s.days * 0.22));
  const recent = s.recent.filter((d) => d[key] > 0).length;
  const prior = s.prior.filter((d) => d[key] > 0).length;
  return { recent, prior, minimum, enough: Math.min(recent, prior) >= minimum };
}
