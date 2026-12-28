import { agendaFor } from "../lib/agenda";
import { calendarClock } from "../lib/zoned";
import { nextDay } from "../lib/task-list";
import type { Todos } from "../shared/todos";
import type { Calendar } from "../shared/calendar";
import type { Connections } from "../shared/connections";
import type { Planner } from "../shared/planner";
import { portfolio } from "../shared/portfolio";
import { projectAction, workQueue } from "../shared/project-work";
import { reportRecency } from "../shared/tracking";
import { credentialText } from "../shared/credential-text";

export const safe = (s: string) =>
  credentialText(s) || /<(?:think|analysis|reasoning)\b/i.test(s) ? "[private content omitted]" : s;
export function briefing(
  todos: Todos,
  calendars: Calendar[],
  connections: Connections,
  now = Date.now(),
  planner?: Pick<Planner, "goals"> & Partial<Pick<Planner,"events">>,
  clock=calendarClock,
) {
  const today = clock.day(now);
  const open = todos.items.filter((t) => !t.completedAt);
  const focus = todos.topThree?.day === today ? todos.topThree.ids : [];
  const order = (due: string | null) => due || "9999";
  open.sort(
    (a, b) =>
      Number(focus.includes(b.id)) - Number(focus.includes(a.id)) ||
      order(a.dueDate).localeCompare(order(b.dueDate)),
  );
  const rows = portfolio(todos.projects ?? [], todos, today);
  const projects = rows
    .filter((r) => !r.p.archived)
    .map((row) => {
      const p = row.p;
      const queue = workQueue(row.tasks, todos.items, today);
      const action = projectAction(p, queue, rows);
      const tasks = queue.rows.filter((t) => !t.completedAt);
      const goals =
        planner?.goals
          .map((entry) => entry.data)
          .filter((g) => g.project === p.name && !g.archived)
          .slice(0, 5)
          .map((g) => ({ title: safe(g.title), due: g.due })) ?? [];
      const stage = p.tracking?.status ?? "active";
      const parked = stage === "paused" || stage === "released" || row.finished;
      const checkIn = p.id ? todos.checkIns?.find((r) => r.projectId === p.id) : undefined;
      const value = row.tracked.value;
      const blocked = safe(p.tracking?.blockers?.trim() || "");
      const report = todos.reports
        ?.filter((r) => r.state === "accepted" && r.project === p.name)
        .sort(reportRecency)
        .pop();
      const priority = p.priority ?? "normal";
      const next = queue.next;
      // A task already in progress can lead the queue ahead of a different
      // deadline today. Include waiting tasks and unfinished milestones too.
      const deadline = [
        ...tasks.flatMap((t) =>
          t.dueDate && t.dueDate <= today ? [{ date: t.dueDate, kind: "Task", title: safe(t.title) }] : [],
        ),
        ...p.milestones.flatMap((m) =>
          !m.done && m.date && m.date <= today
            ? [{ date: m.date, kind: "Milestone", title: safe(m.title) }]
            : [],
        ),
        ...(p.target && p.target <= today
          ? [{ date: p.target, kind: "Release", title: safe(p.release || p.name) }]
          : []),
      ].sort((a, b) => a.date.localeCompare(b.date))[0];
      const due = deadline?.date;
      const reason = parked
        ? stage === "paused"
          ? "Paused"
          : stage === "released"
            ? "Released"
            : "Complete"
        : blocked || stage === "blocked"
          ? "Blocked"
          : report?.blockers.length
            ? "Reported blocker"
            : due && due <= today
              ? due === today
                ? "Due today"
                : "Past due"
              : row.concerns.length
                ? row.concerns[0]
                : next && focus.includes(next.id)
                  ? "Today’s focus"
                  : priority === "urgent"
                    ? "Urgent"
                    : priority === "high"
                      ? "High priority"
                      : "";
      const score = parked
        ? -1
        : (blocked || stage === "blocked" ? 7 : 0) +
          (reason ? 8 : 0) +
          (report?.blockers.length ? 6 : 0) +
          (due && due <= today ? 4 : 0) +
          (next && focus.includes(next.id) ? 3 : 0) +
          { urgent: 3, high: 2, normal: 1, low: 0 }[priority];
      return {
        key: p.id ?? "name:" + p.name,
        name: p.name,
        ...(p.tracking?.description?.trim()
          ? { purpose: safe(p.tracking.description).slice(0, 480) } : {}),
        release: safe(p.release),
        target: p.target,
        deadline,
        reason,
        score,
        priority,
        stage,
        parked,
        blocked,
        value,
        goals,
        action: action && safe(action.label),
        concerns: row.concerns,
        last: checkIn && { at: checkIn.at, update: safe(checkIn.update), next: safe(checkIn.next) },
        report: report && {
          at: report.observedAt,
          by: safe(report.agent),
          summary: safe(report.summary),
          blockers: report.blockers.map(safe),
          evidence: report.evidence.map(safe),
          percent: report.approved,
        },
        milestones: p.milestones.map((m) => ({ title: safe(m.title), done: m.done })),
        // Creation, reopening and completion have real timestamps. The current
        // due date and priority don't establish when someone edited a task.
        taskActivity: row.tasks.flatMap((t) => {
          const at = Date.parse(t.completedAt || t.reopenedAt || t.createdAt);
          return Number.isFinite(at)
            ? [
                {
                  at,
                  kind: t.completedAt
                    ? ("completed" as const)
                    : t.reopenedAt
                      ? ("reopened" as const)
                      : ("added" as const),
                },
              ]
            : [];
        }),
        pending: tasks.length,
        tasks: tasks.slice(0, 5).map((t) => ({ title: safe(t.title), due: t.dueDate })),
      };
    })
    .sort((a, b) => b.score - a.score || order(a.target).localeCompare(order(b.target)));
  // Calendar owns recurrence, exceptions, free/visible flags and floating time.
  // Never send event locations, calendar names or series identifiers.
  const events = [today,nextDay(today)].flatMap((date)=>
    agendaFor(date,["events"],calendars,undefined,undefined,planner as Planner|undefined,now,connections,clock)
      .flatMap(row=>{
        if(row.event?.free||!row.time)return [];
        const start=row.event?.start??clock.instant(date+"T"+row.time);
        const end=row.event?.end??(row.end?clock.instant(date+"T"+row.end):start);
        if(!Number.isFinite(start)||!Number.isFinite(end)||start>=now+86400000||end<=now||
          (date!==today&&start<clock.bounds(date).start))return [];
        return [{title:safe(row.title),start,end,expanded:!!row.series||row.id.startsWith("cloud-")}];
      })
    ).sort((a,b)=>a.start-b.start).slice(0,4);
  const sources = connections.sources.filter((s) => s.config.enabled);
  const attention = sources.filter((s) => s.error).length;
  const agents = sources
    .flatMap((s) =>
      s.data?.agent
        ? [
            {
              name: safe(s.data.agent.name || s.config.label),
              state: safe(s.data.agent.status),
              seen: s.data.agent.at,
              active: s.data.agent.active,
            },
          ]
        : [],
    )
    .slice(0, 8);
  const usage = sources.flatMap(
    (s) =>
      s.data?.usage?.filter(
        (u) =>
          u.tokenState !== "missing" &&
          !u.conflict &&
          Date.parse(u.at) <= now &&
          Date.parse(u.at) >= now - 86400000,
      ) ?? [],
  );
  const usage24h = usage.reduce((sum, row) => sum + row.total, 0);
  return {
    at: now,
    today,
    agents,
    attention,
    usage24h,
    projects,
    events,
    revision: todos.revision,
    enabled: sources.length,
    usageSources: sources.filter((s) => s.data?.usage?.length || s.usageSummary).length,
    due: open.filter((t) => t.dueDate && t.dueDate <= today).length,
    first: open[0] && safe(open[0].title),
  };
}
export type Brief = ReturnType<typeof briefing>;
export type Focus = Brief["projects"][number];

export function nextStep(p: Focus) {
  if (p.parked)
    return p.stage === "paused"
      ? "Paused. Resume in Projects before planning more work."
      : "Complete. Review follow-up work when needed.";
  if (p.blocked) return "Resolve the blocker — " + p.blocked;
  const blocker = p.report?.blockers[0];
  return blocker
    ? "Check whether this still blocks work — " + blocker
    : p.action ||
        p.last?.next ||
        p.tasks[0]?.title ||
        p.milestones.find((m) => !m.done)?.title ||
        "Review progress and set the next milestone";
}
export function status(p: Focus) {
  const r = p.report;
  return (
    p.name +
    " · " +
    (p.value == null ? "" : p.value + "% · ") +
    p.milestones.filter((m) => m.done).length +
    " of " +
    p.milestones.length +
    " milestones complete, " +
    p.pending +
    " open tasks." +
    (p.goals.length ? "\nGoal — " + p.goals[0].title : "") +
    (p.last?.update ? "\nCheck-in · " + p.last.at.slice(0, 10) + " — " + p.last.update : "") +
    (r ? "\n" + r.by + " · " + r.at.slice(0, 10) + " — " + r.summary : "\nNo approved agent update yet.") +
    "\nSuggested next step — " +
    nextStep(p)
  );
}
export function overview(b: Brief, expanded = true) {
  const event = b.events.find((e)=>expanded||!e.expanded),
    top = b.projects.find((p) => !p.parked);
  return (
    (b.due ? b.due + " tasks due or overdue. " : "No tasks due today. ") +
    (event
      ? "On the calendar — " + event.title + " · " + new Date(event.start).toLocaleString() + ". "
      : "") +
    (b.attention ? b.attention + " connections need attention. " : "") +
    (top
      ? "\n" + (top.reason ? top.reason + " · " : "") + status(top)
      : b.first
        ? "Start with " + b.first
        : "Create a project in Projects to start tracking work.")
  );
}
export const asksForUpdates = (text: string) =>
  /\b(codex|status|brief|progress|updates?|changed|latest (?:saved )?(?:result|reply|answer|work)|what[’']?s new|what is new)\b/i.test(
    text,
  );

export function resolveProject(b: Brief, text: string, key: string) {
  const normal = (s: string) =>
    " " +
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim() +
    " ";
  const hits = b.projects.filter((p) => normal(p.name).trim() && normal(text).includes(normal(p.name)));
  const best = hits.filter(
    (p) => !hits.some((q) => normal(q.name) !== normal(p.name) && normal(q.name).includes(normal(p.name))),
  );
  if (best.length > 1) return null;
  return best[0] ?? b.projects.find((p) => p.key === key);
}
