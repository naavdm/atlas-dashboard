import type { Todos } from "@shared/todos";
import type { Planner } from "@shared/planner";
import type { Connections } from "@shared/connections";
import { counted } from "@shared/wording";
import { comparableProgress } from "@shared/progress-history";
import { operationNames } from "@shared/usage-groups";
import { workQueue } from "@shared/project-work";
import { goalMetrics, goalSources } from "./metrics";
import { dayLabel } from "../lib/dates";
import { calendarClock } from "../lib/zoned";
import { observedRuns } from "./operations";
import { amount, percent, shifted, type Insight, type Periods } from "../lib/insight-data";

export function runFacts(s: Periods, planner: Planner, connections?: Connections): Insight[] {
  const names = operationNames(planner, connections);
  const logs = [
    ...observedRuns(connections, names),
    ...planner.jobs.flatMap(({ data }) =>
      data.history.map((r) => ({ ...r, id: data.id, name: names.get(data.id) ?? data.title, source: "Manual" })),
    ),
  ].filter((r) => {
    const d = calendarClock.day(r.at);
    return d >= s.first && d <= s.last && (r.result === "success" || r.result === "failed");
  });
  if (logs.length < 5) return [];
  const sorted = logs.sort((a, b) => b.at.localeCompare(a.at));
  const failures = sorted.filter((r) => r.result === "failed");
  const jobs = new Map<string, number>();
  for (const row of failures) if (row.id) jobs.set(row.id, (jobs.get(row.id) ?? 0) + 1);
  const top = [...jobs].sort((a, b) => b[1] - a[1]);
  const lead =
    top[0]?.[1] >= 2 && top[0][1] !== top[1]?.[1] ? failures.find((r) => r.id === top[0][0]) : undefined;
  if (!lead && !failures.length && logs.length < 10) return [];
  const success = logs.length - failures.length;
  const rows = failures.length ? failures : logs;
  return [
    {
      id: "outcomes",
      area: "automations",
      topic: lead ? "Repeated failures" : "Run history",
      message: lead
        ? lead.name +
          " failed " +
          counted(top[0][1], "time") +
          " across " +
          counted(logs.filter((l) => l.id === lead.id).length, "observed run") +
          "."
        : success +
          " of " +
          logs.length +
          " recorded automation runs succeeded over " +
          s.days +
          " complete days.",
      detail: percent(success, logs.length) + " successful across " + counted(logs.length, "known result"),
      target: lead?.id,
      action: lead ? "Inspect this automation" : "Open automations",
      how: "Count successful and failed executions from active sources and your manual run log. Skip unobserved, running and unknown outcomes.",
      rows: rows.slice(0, 12).map((r) => ({
        label: r.name,
        value: r.result === "failed" ? "Failed" : "Succeeded",
        note: r.source + " · " + calendarClock.day(r.at) + " " + calendarClock.minute(r.at),
      })),
      note:
        "Showing " +
        (rows.length > 12 ? "the latest twelve " : "") +
        (failures.length ? "failed runs" : "successful runs") +
        ". A partial run log can miss executions. Delivery notices are separate from execution outcomes.",
    },
  ];
}

export function projectFacts(s: Periods, todos: Todos): Insight[] {
  // Compare saved measurements only when the denominator and tracking basis
  // are stable. Do not compare hybrid, manual or inferred project stages.
  const projects = new Map((todos.projects ?? []).filter((p) => !p.archived).map((p) => [p.name, p]));
  const grouped = new Map<string, NonNullable<Todos["history"]>>();
  for (const snap of todos.history ?? []) {
    if (!projects.has(snap.name) || calendarClock.day(snap.at) > s.last) continue;
    const series = grouped.get(snap.name) ?? [];
    series.push(snap);
    grouped.set(snap.name, series);
  }
  const highlights = [];
  for (const [name, series] of grouped) {
    series.sort((a, b) => b.at.localeCompare(a.at));
    const i = series.findIndex((pt) => calendarClock.day(pt.at) < s.first);
    if (i < 1) continue;
    const points = series.slice(0, i + 1);
    const basis = series[0].basis.match(/^\d+ \/ (\d[\d,\s.]* (?:tasks?|milestones?|points?))$/)?.[1];
    if (
      !basis ||
      points.some((item) =>
        !comparableProgress(item, series[0]) ||
        (item.calculation?.method ?? projects.get(name)?.tracking?.method) === "hybrid" ||
        item.basis.replace(/^\d+ \/ /, "") !== basis
      )
    )
      continue;
    const delta = series[0].percent! - series[i].percent!;
    if (Math.abs(delta) < 5) continue;
    highlights.push({ name, points, delta });
  }
  const candidate = highlights.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0];
  if (!candidate) return [];
  const { name, points, delta } = candidate;
  return [
    {
      id: "progress",
      area: "projects",
      topic: "Progress change",
      target: name,
      action: "Open project",
      message:
        name +
        " moved from " +
        points.at(-1)!.percent +
        "% to " +
        points[0].percent +
        "% in saved progress over " +
        s.days +
        " complete days.",
      detail: amount(Math.abs(delta)) + " percentage points " + (delta > 0 ? "up" : "down"),
      how: "Compare the last measurement before this period with the last one inside it. All intervening snapshots use the same unit and total.",
      rows:
        points.length <= 10 ? points.map(snapshot) : [...points.slice(0, 9), points.at(-1)!].map(snapshot),
      note:
        (points.length > 10 ? "Showing the nine latest measurements plus the baseline. " : "") +
        "This is a change in recorded scope completion. Task edits and replacements can move it in either direction.",
    },
  ];
}
function snapshot(s: NonNullable<Todos["history"]>[number]) {
  return {
    label: calendarClock.day(s.at),
    value: s.percent + "%",
    note: s.basis + " · " + calendarClock.minute(s.at),
  };
}

export function goalFacts(today: string, planner: Planner, todos: Todos): Insight[] {
  const candidates = planner.goals
    .filter((x) => !x.data.archived && (!x.data.start || x.data.start <= today))
    .map(({ data: g }) => ({ g, m: goalMetrics(g, planner, todos, today) }))
    .filter(({ m }) => m.available && m.percent >= 60 && !m.reached && m.value > 0)
    .sort((a, b) => b.m.percent - a.m.percent);
  const close = candidates[0];
  if (!close) return [];
  const { m, g } = close;
  const difference = g.target - m.value;
  return [
    {
      id: "target",
      area: "goals",
      topic: "Within reach",
      current: true,
      target: g.id,
      action: "Check this goal",
      message:
        (difference < 0.01 ? "Under 0.01" : amount(difference)) +
        " " +
        g.unit +
        " left for “" +
        g.title +
        "”.",
      detail: m.percent + "% · " + goalSources[g.source],
      how: "Subtract the latest measured value from the target of an active goal. This goal has at least 60% progress and is still open.",
      rows: [
        { label: "Measured", value: amount(m.value) + " " + g.unit },
        { label: "Target", value: amount(g.target) + " " + g.unit },
        ...(g.due ? [{ label: "Due", value: g.due }] : []),
      ],
      note: "Based on the current goal definition. The source and history are available in Goals.",
    },
  ];
}

export function nearTerm(today: string, todos: Todos): Insight[] {
  const open = todos.items.filter((t) => !t.completedAt);
  const { blocked } = workQueue(open, open, today);
  const next = shifted(today, 6);
  const due = open.filter((t) => t.dueDate && t.dueDate >= today && t.dueDate <= next);
  const priority = due.filter((t) => blocked.has(t.id));
  const facts: Insight[] = [];
  if (priority.length) {
    const first = priority.sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))[0];
    facts.push({
      id: "blocked",
      area: "tasks",
      topic: "Blocked deadlines",
      current: true,
      message:
        priority.length +
        " of " +
        due.length +
        " tasks due in the next seven days " +
        (priority.length === 1 ? "is" : "are") +
        " waiting or blocked.",
      detail: "First due " + first.dueDate,
      how:
        "Count open local tasks due from today through " +
        next +
        " that are waiting or have an unresolved dependency.",
      rows: priority
        .slice(0, 12)
        .map((t) => ({ label: t.title, value: t.dueDate!, note: t.project || undefined })),
      note: priority.length > 12 ? "Showing the first twelve by deadline." : undefined,
      action: "Check first task",
      target: first.id,
    });
  }
  const dates = new Map<string, number>();
  for (const t of due) dates.set(t.dueDate!, 1 + (dates.get(t.dueDate!) ?? 0));
  const [biggest, runnerUp] = [...dates].sort((a, b) => b[1] - a[1]);
  if (biggest && biggest[1] >= 3 && biggest[1] >= due.length / 2 && biggest[1] !== runnerUp?.[1]) {
    facts.push({
      id: "deadlines",
      area: "calendar",
      topic: "Deadline cluster",
      current: true,
      message:
        biggest[1] +
        " of your " +
        due.length +
        " tasks due in the next seven days share one deadline, " +
        dayLabel(biggest[0], true) +
        ".",
      detail: percent(biggest[1], due.length) + " due on one day",
      how:
        "Compare due dates for open local tasks from today through " +
        next +
        ". Planned dates and work blocks do not change these counts.",
      target: biggest[0],
      action: "See this day",
      rows: [...dates].sort().map(([day, n]) => ({ label: day, value: counted(n, "task") })),
    });
  }
  return facts;
}
