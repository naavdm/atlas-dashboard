import type { Calendar } from "@shared/calendar";
import type { Connections } from "@shared/connections";
import type { Planner } from "@shared/planner";
import { summarize } from "@shared/portfolio";
import { priorities, type Project } from "@shared/projects";
import { effectiveTime } from "@shared/time-ledger";
import type { DaySchedule, Todo, Todos, TaskBlock } from "@shared/todos";
import { shift } from "./dates";
import { dayAvailability } from "./day-fit";
import { taskBlocks } from "./task-list";
import { minuteNumber, wallTime } from "./time-slots";
import { calendarClock } from "./zoned";

export const forecastDays = 42;
type Hours = { startHour: number; endHour: number; refresh: DaySchedule["refresh"] };
type Window = { start: number; end: number; owner?: string };
type Reservation = { id: string; block: TaskBlock };
type Workday = {
  day: string;
  weekend: boolean;
  hours: number;
  slots: Window[];
  hold: boolean;
  clockChange: boolean;
};

// Build the calendar once per snapshot. Only retain durations and task IDs.
// Busy events and other projects win overlaps. A reservation for this project
// can only be used by its owner, even if the task needs less than the full block.
function freeWindows(from: number, until: number, busy: number[][], own: Reservation[]) {
  const slots: Window[] = [];
  if (until <= from) return slots;
  const minutes = new Int32Array(until - from);
  for (const [a, b] of busy)
    if (b > from && a < until) minutes.fill(-1, Math.max(0, Math.floor(a) - from), Math.ceil(b) - from);
  own.forEach(({ block }, i) => {
    const start = Math.max(from, minuteNumber(block.from)),
      end = Math.min(until, minuteNumber(block.until));
    for (let n = start - from; n < end - from; n++) minutes[n] = minutes[n] === 0 ? i + 1 : -1;
  });
  for (let i = 0; i < minutes.length; ) {
    const start = i,
      id = minutes[i++];
    while (i < minutes.length && minutes[i] === id) i++;
    if (id >= 0) slots.push({ start: from + start, end: from + i, owner: id ? own[id - 1].id : undefined });
  }
  return slots;
}

export function forecastInput(
  p: Project,
  data: Todos,
  planner: Planner,
  calendars: Calendar[],
  sources: Connections,
  now: number,
  { startHour, endHour, refresh }: Hours,
  zone = calendarClock,
) {
  const today = zone.day(now);
  const own = data.items.filter((t) => t.project === p.name);
  const tasks = new Map(data.items.map((t) => [t.id, t]));
  const others = {
    ...data,
    items: data.items.filter((t) => t.project !== p.name && !t.completedAt && t.meta?.block),
  };
  const reservations = new Map<string, Reservation[]>();
  for (const t of own) {
    if (t.completedAt) continue;
    for (const block of taskBlocks(t)) {
      const list = reservations.get(block.day) ?? [];
      list.push({ id: t.id, block });
      reservations.set(block.day, list);
    }
  }
  const days: Workday[] = [];
  let cutoff = "",
    feeds = 0,
    hidden = 0;
  if (endHour <= startHour) cutoff = "Check your work hours in Settings";
  for (let i = 0; i < forecastDays && !cutoff; i++) {
    const day = shift(today, i);
    const cal = dayAvailability(day, others, planner, calendars, sources, now, refresh, zone);
    feeds = cal.count;
    hidden = cal.hidden;
    if (cal.warnings.length) {
      cutoff = cal.warnings[0].why;
      break;
    }
    const from = Math.max(startHour * 60, i === 0 ? minuteNumber(zone.minute(now)) + 1 : 0);
    const until = endHour * 60;
    const bounds = zone.bounds(day);
    const clockChange = bounds.end - bounds.start !== 86400000;
    const hold = !!cal.holds.length;
    days.push({
      day,
      weekend: [0, 6].includes(new Date(day).getUTCDay()),
      hours: Math.max(0, until - from),
      slots: hold || clockChange ? [] : freeWindows(from, until, cal.occupied, reservations.get(day) ?? []),
      hold,
      clockChange,
    });
  }

  const logged = new Map<string, number>();
  for (const entry of effectiveTime(planner.time, now)) {
    if (entry.taskId && entry.project === p.name && entry.creditedMs)
      logged.set(entry.taskId, (logged.get(entry.taskId) ?? 0) + entry.creditedMs / 60000);
  }
  const ratios: number[] = [];
  const since = shift(today, -27);
  for (const t of own) {
    if (
      !t.meta?.minutes ||
      !t.completedAt ||
      Date.parse(t.completedAt) > now ||
      zone.day(t.completedAt) < since
    )
      continue;
    const actual = logged.get(t.id);
    if (actual) ratios.push(actual / t.meta.minutes);
  }
  ratios.sort((a, b) => a - b);
  const middle = Math.floor(ratios.length / 2);
  const pace = ratios.length >= 3 ? (ratios[middle] + ratios[Math.floor((ratios.length - 1) / 2)]) / 2 : null;
  const depends = p.tracking?.depends ?? [];
  const portfolio = depends.length ? summarize(data.projects ?? [], data) : null;
  const hold =
    p.archived || p.tracking?.status === "released"
      ? "Project closed"
      : p.tracking?.status === "paused"
        ? "Project paused"
        : p.tracking?.status === "blocked" || p.tracking?.blockers
          ? "Project blocked"
          : depends.some((name) => !portfolio?.get(name)?.finished)
            ? "Waiting for another project"
            : "";
  const milestones = p.milestones
    .filter((m) => !m.done)
    .map((m) => {
      const ids = m.work?.ids ?? [];
      const status =
        m.work?.needsReview || ids.some((id) => tasks.get(id)?.project !== p.name)
          ? "Review links"
          : !ids.length
            ? "Link tasks"
            : ids.every((id) => tasks.get(id)?.completedAt)
              ? "Ready for sign-off"
              : "";
      return {
        title: m.title,
        date: m.date,
        review: m.work?.mode === "review",
        status,
        ids: ids.filter((id) => !tasks.get(id)?.completedAt),
      };
    });
  const order = scheduleOrder(own, tasks, milestones);
  const start = p.tracking?.start && p.tracking.start > today ? p.tracking.start : today;
  return {
    today,
    project: p.name,
    revision: data.revision,
    zone: zone.zone,
    refresh,
    start,
    target: p.target,
    days,
    cutoff,
    feeds,
    hidden,
    logged,
    pace,
    samples: ratios.length,
    hold,
    milestones,
    order,
    tasks,
    startHour,
    endHour,
  };
}

function scheduleOrder(
  own: Todo[],
  tasks: Map<string, Todo>,
  milestones: { ids: string[]; date?: string | null }[],
) {
  const targets = new Map(milestones.flatMap((m) => m.ids.map((id) => [id, m.date] as const)));
  const due = (t: Todo) => [targets.get(t.id) ?? "z", t.dueDate ?? "z"].sort()[0];
  const open = [...own]
    .filter((t) => !t.completedAt)
    .sort(
      (a, b) =>
        due(a).localeCompare(due(b)) ||
        (a.meta?.time ?? "z").localeCompare(b.meta?.time ?? "z") ||
        priorities.indexOf(a.meta?.priority ?? "normal") - priorities.indexOf(b.meta?.priority ?? "normal"),
    );
  // Move prerequisites before their earliest dependent. A cycle or missing
  // prerequisite will still fail the readiness check during allocation.
  const seen = new Set<string>(),
    order: Todo[] = [];
  for (const t of open) {
    const stack = [{ task: t, emit: false }];
    while (stack.length) {
      const { task, emit } = stack.pop()!;
      if (emit) {
        order.push(task);
        continue;
      }
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      stack.push({ task, emit: true });
      for (const id of task.meta?.depends ?? []) {
        const dep = tasks.get(id);
        if (dep?.project === t.project && !dep.completedAt) stack.push({ task: dep, emit: false });
      }
    }
  }
  return order;
}

export type ForecastInput = ReturnType<typeof forecastInput>;
export type Scenario = {
  start?: string;
  target?: string;
  weekends?: boolean;
  limit?: number;
  pace?: boolean;
  remaining?: ReadonlyMap<string, number>;
  dates?: ReadonlyMap<number, string>;
  buffer?: number;
  // Reservation mode only uses free slots for tasks without a booking.
  reserve?: boolean;
  milestone?: number | null;
};

export function projectForecast(input: ForecastInput, scenario: Scenario = {}) {
  const { today, hold, tasks } = input;
  const start = scenario.start || input.start;
  const target = scenario.target || input.target;
  const through = input.days.at(-1)?.day;
  const ratio = scenario.pace && input.pace ? input.pace : 1;
  const stages = input.milestones.map((m, i) => ({ ...m, date: scenario.dates?.get(i) ?? m.date }));
  let order = scenario.dates?.size ? scheduleOrder(input.order, tasks, stages) : input.order;
  if (scenario.milestone != null) {
    const keep = new Set(stages[scenario.milestone]?.ids ?? []);
    for (const id of keep) {
      for (const dep of tasks.get(id)?.meta?.depends ?? []) keep.add(dep);
    }
    order = order.filter(t => keep.has(t.id));
  }
  const rows = order.map((task) => {
    const actual = input.logged.get(task.id) ?? 0;
    const estimate = task.meta?.minutes ?? 0;
    const guess = scenario.remaining?.get(task.id);
    const remaining = guess ?? (estimate > actual ? Math.ceil(estimate * ratio - actual) : 0);
    const reason = remaining > 0 ? "" : estimate ? "Estimate used up" : "Needs estimate";
    const deps = (task.meta?.depends ?? []).filter((id) => !tasks.get(id)?.completedAt);
    const block = task.meta?.block;
    const earliest = block?.day ?? task.meta?.planned ?? today;
    return {
      task,
      actual,
      estimate,
      reason,
      deps,
      earliest,
      lastBlock: taskBlocks(task).at(-1),
      slots: [] as TaskBlock[],
      remaining: Math.max(0, remaining),
      left: Math.max(0, remaining),
      blocked: task.meta?.stage === "waiting" || deps.some((id) => tasks.get(id)?.project !== task.project),
      finish: "",
      late: false,
    };
  });
  const byId = new Map(rows.map((row) => [row.task.id, row]));
  for (const row of rows)
    if (
      row.deps.some((id) => {
        const dep = byId.get(id);
        return !dep || dep.blocked || dep.reason;
      })
    )
      row.blocked = true;

  const days = input.days.map(({ day, slots, hours, weekend, hold: allDay, clockChange }) => {
    const enabled = day >= start && (!weekend || scenario.weekends === true);
    const free = slots.reduce((n, slot) => n + (slot.owner ? 0 : slot.end - slot.start), 0);
    const allowance = Math.min(scenario.limit || 1440, Math.max(0, free - (scenario.buffer ?? 0)));
    let room = allowance,
      flexible = 0,
      reserved = 0,
      used = 0;
    if (enabled)
      for (const slot of slots) {
        let cursor = slot.start;
        // Hold existing reservations at their exact minutes. For new
        // sessions, offer readable start times and stop before midnight.
        if (scenario.reserve && !slot.owner) cursor = Math.ceil(cursor / 5) * 5;
        const limit = slot.owner ? slot.end : Math.min(slot.end, cursor + room, scenario.reserve ? 1439 : 1440);
        // The limit counts actual flexible work. An unused morning gap
        // must not exhaust the budget before a prerequisite finishes.
        if (!slot.owner) flexible += Math.max(0, slot.end - cursor);
        if (hold || limit <= cursor) continue;
        const assign = (row: (typeof rows)[number]) => {
          if (!row.left || row.blocked || row.earliest > day || row.deps.some((id) => !byId.get(id)?.finish))
            return;
          const block = row.lastBlock;
          if (!slot.owner && block && (scenario.reserve || block.day > day ||
              (block.day === day && cursor < minuteNumber(block.from)))) return;
          const spend = Math.min(row.left, limit - cursor);
          if (!slot.owner && scenario.reserve) {
            if (spend < Math.min(15, row.left)) return;
            row.slots.push({ day, from: wallTime(cursor), until: wallTime(cursor + spend) });
          }
          cursor += spend;
          used += spend;
          row.left -= spend;
          if (slot.owner) reserved += spend;
          else room -= spend;
          if (!row.left) {
            row.finish = day;
            const due = row.task.dueDate;
            row.late =
              !!due &&
              (day > due ||
                (day === due && !!row.task.meta?.time && cursor > minuteNumber(row.task.meta.time)));
          }
        };
        if (slot.owner) {
          const row = byId.get(slot.owner);
          if (row) assign(row);
        } else
          for (const row of rows) {
            assign(row);
            if (cursor === limit) break;
          }
      }
    const capacity = reserved + Math.min(flexible, allowance);
    return { day, enabled, capacity, used, hours, allDay, clockChange };
  });
  // When the whole deadline is covered but even the known work cannot
  // finish in the window, a missing finish date must not suppress the alert.
  const missesDate = (due: string | null | undefined, finish: string, unfinished: boolean) =>
    !!due && (due < today || (finish ? finish > due : !!through && due <= through && unfinished));
  for (const row of rows)
    row.late ||= missesDate(row.task.dueDate, row.finish, !hold && !row.blocked && !!row.left);
  const remaining = rows.reduce((n, r) => n + r.remaining, 0);
  const missing = rows.filter((r) => r.reason).length;
  const blocked = rows.filter((r) => r.blocked).length;
  const last = (work: typeof rows) =>
    work.length && work.every((r) => r.finish)
      ? work.reduce((d, r) => (r.finish > d ? r.finish : d), "")
      : "";
  const milestones = stages.map((m) => {
    const linked = m.ids.flatMap((id) => byId.get(id) ?? []);
    const finish = m.status ? "" : last(linked);
    const status =
      m.status ||
      hold ||
      (linked.some((r) => r.reason)
        ? "Needs estimates"
        : linked.some((r) => r.blocked)
          ? "Blocked"
          : finish
            ? ""
            : "Outside forecast");
    const late = missesDate(
      m.date,
      finish,
      !hold && !m.status && linked.some((r) => !r.blocked && r.left > 0),
    );
    return { ...m, status, finish, late, remaining: linked.reduce((n, r) => n + r.remaining, 0) };
  });
  const unknown = milestones.filter((m) => m.status === "Link tasks" || m.status === "Review links").length;
  const reviews = milestones.filter((m) => m.review).length;
  const finish = unknown ? "" : last(rows);
  const covered = !!through && (!target || target <= through);
  const capacity = days.reduce((n, d) => (!target || d.day <= target ? n + d.capacity : n), 0);
  const short = covered && !!target && remaining > capacity;
  const late = missesDate(target, last(rows), !hold && rows.some((r) => !r.blocked && r.left > 0));
  const lateDays =
    target && finish && target >= today
      ? days.filter(
          (d, i) => d.day > target && d.day <= finish && (scenario.weekends || !input.days[i].weekend),
        ).length
      : 0;
  const taskRisks = rows.filter((r) => r.late).length;
  const risk = short || late || taskRisks > 0 || milestones.some((m) => m.late);
  function outlook() {
    if (hold) return hold;
    if (!through) return "Calendar unavailable";
    if (!rows.length && !unknown) return reviews ? "Awaiting sign-off" : "No open tasks";
    if (risk) return "Delivery at risk";
    if (missing || unknown) return "Incomplete scope";
    if (blocked) return "Work blocked";
    if (!finish) return "Outside forecast";
    if (!target) return "No target set";
    return reviews ? "Sign-off required" : "Within capacity";
  }
  const status = outlook();
  return {
    start,
    target,
    remaining,
    missing,
    blocked,
    unknown,
    days,
    capacity,
    covered,
    short,
    late,
    lateDays,
    risk,
    status,
    taskRisks,
    finish,
    rows,
    milestones,
    through,
    reviews,
  };
}
export type Forecast = ReturnType<typeof projectForecast>;
