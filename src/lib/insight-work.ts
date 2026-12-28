import type { Planner } from "@shared/planner";
import type { Todos } from "@shared/todos";
import { projectTimeRoute } from "@shared/projects";
import { counted } from "@shared/wording";
import { effectiveTime } from "@shared/time-ledger";
import { dayLabel } from "./dates";
import { calendarClock } from "./zoned";
import {
  addFor,
  amount,
  dailyRows,
  durationText,
  leader,
  minutesText,
  observedOn,
  percent,
  type Insight,
  type Periods,
} from "./insight-data";

export function workFacts(s: Periods, planner: Planner, todos: Todos) {
  const facts: Insight[] = [];
  const span = s.days + " complete days";
  const taskDays = observedOn(s, "tasks");
  const { minimum } = taskDays;
  if (
    taskDays.enough &&
    s.then.taskCount >= 4 &&
    s.taskCount >= 3 &&
    Math.abs(s.taskCount - s.then.taskCount) >= Math.max(2, s.then.taskCount * 0.1)
  ) {
    const diff = s.taskCount - s.then.taskCount;
    facts.push({
      id: "done",
      area: "tasks",
      topic: "Task completions",
      message:
        "You checked off " +
        counted(s.taskCount, "task") +
        " in " +
        span +
        ", " +
        amount(Math.abs(diff)) +
        (diff > 0 ? " more" : " fewer") +
        " than in the previous " +
        s.days +
        ".",
      detail: amount(s.then.taskCount) + " → " + amount(s.taskCount) + " completed",
      how:
        "Count each saved task completion on its local calendar day. Both periods have recorded completions on at least " +
        minimum +
        " dates.",
      note: "Days without entries have zero recorded completions. Reopened and removed tasks can change the totals.",
      bars: [
        {label:"Previous period",value:counted(s.then.taskCount,"task"),n:s.then.taskCount},
        {label:"Selected period",value:counted(s.taskCount,"task"),n:s.taskCount},
      ],
      rows: dailyRows(s, "tasks"),
    });
  }
  if (s.taskCount >= 8) {
    const hours = new Map<string, number>(),
      active = new Map<string, Set<string>>();
    for (const { at, day } of s.completed) {
      const h = calendarClock.minute(at).slice(0, 2);
      addFor(hours, h, 1);
      const dates = active.get(h) ?? new Set<string>();
      dates.add(day);
      active.set(h, dates);
    }
    const peak = leader(hours, s.taskCount);
    if (peak && peak.value >= 4 && hours.size > 1 && active.get(peak.label)!.size >= 3) {
      const label = (h: string) => h + ":00 – " + h + ":59";
      facts.push({
        id: "hour",
        area: "tasks",
        topic: "A busy hour",
        message:
          peak.value +
          " of " +
          s.taskCount +
          " tasks were checked off between " +
          peak.label +
          ":00 and " +
          peak.label +
          ":59, across " +
          counted(active.get(peak.label)!.size, "day") +
          ".",
        detail: percent(peak.value, s.taskCount) + " of recorded completions",
        how:
          "Group each saved completion by local hour across " +
          span +
          ". This hour leads outright on the combined count.",
        rows: peak.ranked.map(([h, n]) => ({
          label: label(h),
          value: counted(n, "task"),
          note: counted(active.get(h)!.size, "date"),
        })),
        note: "Completion timestamps can reflect batch edits. They do not measure how long work took.",
      });
    }
  }
  const timeDays = observedOn(s, "minutes");
  if (s.minutes >= 45 && timeDays.recent >= 2) {
    const projects = new Map<string, number>();
    for (const { item } of s.timed) addFor(projects, item.project, item.creditedMs);
    const top = leader(projects, s.minutes * 60000, 0.35);
    if (top && top.value >= 30 * 60000) {
      const shown = top.ranked.map(([label, ms]) => ({ label, value: durationText(ms / 60000) }));
      const other = s.timed.reduce((v, t) => v + (t.item.project ? 0 : t.item.creditedMs), 0);
      if (other > 0) shown.push({ label: "Without a project", value: durationText(other / 60000) });
      const p = todos.projects?.find((p) => p.name === top.label);
      facts.push({
        id: "invested",
        area: "time",
        topic: "Project time",
        message:
          top.label +
          " accounted for " +
          percent(top.value, Math.round(s.minutes * 60000)) +
          " of your logged time over " +
          span +
          ".",
        detail: durationText(top.value / 60000) + " of " + durationText(s.minutes),
        how: "Divide this project’s credited time by all logged time, including unassigned work and focus timers. Dated intervals are split at midnight and overlaps count once.",
        rows: shown,
        note: "Duration-only records have no boundaries to compare. Minutes are rounded for display. Agent runtimes are excluded.",
        target: p ? projectTimeRoute(p) : top.label.includes(":") ? undefined : top.label,
      });
    }
  }
  if (
    timeDays.enough &&
    Math.min(s.minutes, s.then.minutes) >= 60 &&
    Math.abs(s.minutes - s.then.minutes) >= Math.max(30, s.then.minutes * 0.15)
  ) {
    facts.push({
      id: "period-time",
      area: "time",
      topic: "Logged time",
      message:
        "You logged " +
        durationText(Math.abs(s.minutes - s.then.minutes)) +
        (s.minutes > s.then.minutes ? " more" : " less") +
        " than in the previous " +
        s.days +
        " days.",
      detail: durationText(s.then.minutes) + " → " + durationText(s.minutes),
      how:
        "Compare credited time across equal periods. Each has entries on at least " +
        minimum +
        " days. Minutes are rounded after totaling the actual durations.",
      bars: [
        {label:"Previous period",value:durationText(s.then.minutes),n:s.then.minutes},
        {label:"Selected period",value:durationText(s.minutes),n:s.minutes},
      ],
      rows: dailyRows(s, "minutes"),
      note: "Includes logged focus sessions. Missing logs can change the comparison.",
    });
  }
  // Evaluate complete sessions here. Daily splits are used only for the time totals above.
  const sessions = effectiveTime(planner.time)
    .filter((t) => {
      if (t.kind !== "focus" || !t.creditedMs) return false;
      const first = t.blocks?.[0]?.from ?? t.at,
        last = t.blocks?.length ? t.blocks.at(-1)!.until - 1 : t.at;
      return calendarClock.day(first) >= s.first && calendarClock.day(last) <= s.last;
    })
    .sort((a, b) => b.creditedMs - a.creditedMs);
  const day = (t: (typeof sessions)[number]) => calendarClock.day(t.blocks?.[0]?.from ?? t.at);
  if (
    sessions.length >= 3 &&
    sessions[0].creditedMs >= 10 * 60000 &&
    sessions[0].creditedMs - sessions[1].creditedMs >= 60000 &&
    new Set(sessions.map(day)).size >= 2
  ) {
    const best = sessions[0];
    facts.push({
      id: "focus",
      area: "time",
      topic: "Longest focus session",
      message:
        "Your longest logged focus session started on " +
        dayLabel(day(best), true) +
        " and lasted " +
        durationText(best.creditedMs / 60000) +
        ".",
      detail: counted(sessions.length, "focus session") + " · " + span,
      how: "Compare credited time for focus sessions wholly inside this period. Overlapping recorded intervals count once. Sessions with only a duration use their saved date.",
      rows: sessions.slice(0, 10).map((t) => ({
        label: dayLabel(day(t), true),
        value: minutesText(t.creditedMs / 60000),
        note: t.project || undefined,
      })),
      note:
        (sessions.length > 10 ? "Showing the ten longest sessions. " : "") +
        "Timer activity is a measure of recorded time only.",
    });
  }
  const dates = new Map<string, number>();
  for (const entry of planner.checks)
    if (entry.result === "done" && entry.day < s.first) addFor(dates, entry.day, 1);
  const ranking = [...dates].sort((a, b) => b[1] - a[1]);
  const peak = [...s.recent].sort((a, b) => b.checks - a.checks);
  const checks = observedOn(s, "checks");
  if (dates.size >= 7 && peak[0].checks > ranking[0][1] && peak[0].checks >= 3) {
    facts.push({
      id: "best-day",
      area: "routines",
      topic: "A new daily high",
      message:
        counted(peak[0].checks, "routine check-in") +
        " on " +
        dayLabel(peak[0].day, true) +
        " beat the earlier best of " +
        ranking[0][1] +
        ".",
      detail: counted(dates.size, "earlier date") + " with check-ins",
      how: "Compare the highest daily count in this period with the best day in the entire retained history before it. Only Done counts.",
      rows: [
        { label: peak[0].day, value: counted(peak[0].checks, "check-in"), note: "This period" },
        ...ranking
          .slice(0, 5)
          .map(([label, n]) => ({ label, value: counted(n, "check-in"), note: "Earlier high" })),
      ],
      note: "Oldest retained results may be incomplete. The number of routines can change over time.",
    });
  } else if (
    checks.recent >= Math.ceil(s.days * 0.6) &&
    checks.enough &&
    Math.abs(checks.recent - checks.prior) >= 2
  ) {
    facts.push({
      id: "regularity",
      area: "routines",
      topic: "Routine rhythm",
      message:
        "You checked in on " +
        checks.recent +
        " of " +
        s.days +
        " days, compared with " +
        checks.prior +
        " in the previous period.",
      detail: counted(s.checks, "check-in") + " on " + counted(checks.recent, "day"),
      how: "Count the dates with at least one completed routine in each period. Skips are excluded. This measures active dates, independently of your schedule.",
      rows: dailyRows(s, "checks"),
    });
  }
  return facts;
}

// A young workspace can have meaningful activity before there is enough
// history for comparisons. Never mix today into the closed comparison window.
export function firstDayFacts(s: Periods, todos: Todos) {
  const { day, minutes, tasks, checks, records, partial, tokens } = s.today;
  const facts: Insight[] = [];
  if (tasks) {
    const due = todos.items.filter((t) => !t.completedAt && t.dueDate === day).length;
    const past = todos.items.filter((t) => !t.completedAt && t.dueDate && t.dueDate < day).length;
    const left = due
      ? counted(due, "task") + " still due today."
      : past
        ? counted(past, "overdue task") + " still open."
        : "Nothing else is due today.";
    facts.push({
      id: "today-tasks",
      current: true,
      area: "tasks",
      topic: "Today so far",
      message: "You finished " + counted(tasks, "task") + " today. " + left,
      detail: day + " · Local tasks",
      how: "Count local task completions dated today, then check due dates on open tasks. Reopening a task removes its completion.",
      rows: [
        { label: "Completed today", value: amount(tasks) },
        { label: "Still due today", value: amount(due) },
        { label: "Overdue", value: amount(past) },
      ],
      note: "A task can be finished today regardless of when it was due. Connected task feeds are separate.",
      action: "Review tasks",
    });
  }
  if (minutes > 0) {
    const dates = s.recent.slice(-6).filter((d) => d.minutes > 0);
    const total = dates.reduce((m, d) => m + d.minutes, minutes);
    facts.push({
      id: "today-time",
      current: true,
      area: "time",
      topic: "Time so far",
      message:
        "You logged " +
        durationText(minutes) +
        " today." +
        (dates.length ? " That brings the last seven days to " + durationText(total) + "." : ""),
      detail: counted(1 + dates.length, "day") + " with logged time in the past seven",
      how: "Add finished entries in the time ledger by local day, counting overlapping timed periods only once. This seven-day snapshot includes today.",
      rows: [
        { label: day + " · Today", value: durationText(minutes) },
        ...dates.reverse().map((d) => ({ label: d.day, value: durationText(d.minutes) })),
      ],
      note: "Dates without entries are omitted. Running timers count once you save them.",
      action: "See time entries",
    });
  }
  if (checks) {
    const dates = s.recent.slice(-6).filter((d) => d.checks > 0);
    facts.push({
      id: "today-checks",
      current: true,
      area: "routines",
      topic: "Daily check-ins",
      message: "You checked off " + counted(checks, "routine") + " today.",
      detail: "Check-ins on " + (1 + dates.length) + " of the last seven days",
      how: "Count completed routine check-ins on each date, including today. Skipped dates don't count.",
      rows: [
        { label: day + " · Today", value: amount(checks) },
        ...dates.reverse().map((d) => ({ label: d.day, value: amount(d.checks) })),
      ],
      action: "Review routines",
    });
  }
  if (records && tokens > 0) {
    facts.push({
      id: "today-tokens",
      current: true,
      area: "usage",
      topic: "Tokens recorded today",
      message:
        "Atlas recorded " +
        (partial ? "at least " : "") +
        counted(tokens, "token") +
        " on entries dated today.",
      detail: counted(records, "entry", "entries") + " with measured tokens",
      how: "Sum measured token counts on local and connected records dated today. Exclude fee-only records and count matching copies once.",
      rows: [
        { label: day + " · Records", value: amount(records) },
        { label: "With incomplete counts", value: amount(partial) },
      ],
      note: "Session totals can include earlier work and move to another date on refresh. Subscription balances are tracked separately.",
      action: "Review AI usage",
    });
  }
  return facts;
}
