import type { Connection } from "@shared/connections";
import type { Planner } from "@shared/planner";
import type { PortfolioRow } from "@shared/portfolio";
import { comparableProgress, matchesReading, type ProgressPoint } from "@shared/progress-history";
import { unfinishedIds, milestoneReview, workQueue } from "@shared/project-work";
import type { Todo, Todos } from "@shared/todos";
import type { Report } from "@shared/tracking";
import { counted } from "@shared/wording";
import { dayLabel, shift } from "./dates";
import { calendarClock } from "./zoned";

// Match the inbox by instant, including when a source uses a different offset.
// Preserve competing files until a reviewer actually queues a report.
export function incomingReports(sources: Connection[], reports: Report[] = []) {
  const identity = (r: Pick<Report, "project" | "agent" | "observedAt">) =>
    JSON.stringify([r.project, r.agent, Date.parse(r.observedAt)]);
  const known = new Set(reports.map(identity));
  return sources.flatMap((s) => s.data?.reports ?? []).filter((r) => !known.has(identity(r)));
}

export const signals = {
  overdue: "Overdue",
  blocked: "Blocked",
  soon: "Due soon",
  reports: "Reports",
  quiet: "Quiet",
  loss: "Slipping",
  gain: "Gaining",
};
export type Signal = keyof typeof signals;
export type Focus = Signal | "all";
export type Destination = "steps" | "reports" | "incoming" | "progress";
export type ReviewAction =
  | { kind: "task"; task?: Todo }
  | { kind: "open"; name: string; section?: Destination }
  | { kind: "edit" };
type Reason = {
  signal: Signal | "next";
  title: string;
  detail: string;
  label: string;
  action: ReviewAction;
  day?: string;
};
type Change = { delta: number; points: number[] } | { delta: null; why: string };

// History stores changes, newest first. Show the prior closing value, then
// the last known value on each of seven calendar days in the workspace.
function movement(
  { tracked }: PortfolioRow,
  history: ProgressPoint[],
  days: string[],
  boundary: number,
  end: number,
  clock: typeof calendarClock,
): Change {
  const latest = history[0];
  if (tracked.value === null) return { delta: null, why: "No reading yet" };
  if (!latest) return { delta: null, why: "No baseline yet" };
  if (
    !matchesReading(latest, tracked) ||
    (!latest.calculation && latest.basis !== tracked.basis) ||
    Date.parse(latest.at) >= end
  )
    return { delta: null, why: "Reading changed" };
  // Legacy task totals cannot identify replacements with the same task count.
  const close = new Map<string, number>();
  for (const [i, row] of history.entries()) {
    if (i > 0 && Date.parse(row.at) > Date.parse(history[i - 1].at))
      return { delta: null, why: "History out of order" };
    if (!row.calculation && row.basis !== "Manual estimate" && row.basis !== "Reviewed report")
      return { delta: null, why: "Scope unavailable" };
    if (i > 0 && !comparableProgress(row, history[i - 1]))
      return {
        delta: null,
        why: row.reconciled || row.percent === null ? "Evidence gap" : "Scope or method changed",
      };
    if (Date.parse(row.at) < boundary) {
      let value = row.percent!;
      return {
        delta: tracked.value - value,
        points: [value, ...days.map((day) => (value = close.get(day) ?? value))],
      };
    }
    const day = clock.day(row.at);
    if (!close.has(day)) close.set(day, row.percent!);
  }
  return { delta: null, why: "No opening reading" };
}

export function reviewPortfolio(
  rows: PortfolioRow[],
  data: Todos,
  today: string,
  planner?: Pick<Planner, "time" | "notes">,
  incoming: { project: string }[] = [],
  clock = calendarClock,
) {
  const first = shift(today, -6);
  const days = Array.from({ length: 7 }, (_, i) => shift(first, i));
  const boundary = clock.bounds(first).start;
  const end = clock.bounds(today).end;
  const soon = shift(today, 6);
  const histories = new Map<string, ProgressPoint[]>();
  const received = new Map<string, number>();
  const events = new Map<string, { at: number; kind: string }>();
  const record = (name: string, stamp: string | number | undefined, kind: string) => {
    if (!name || !stamp) return;
    const at = typeof stamp === "number" ? stamp : Date.parse(stamp);
    if (at < end && at > (events.get(name)?.at ?? -Infinity)) events.set(name, { at, kind });
  };
  const stored = new Set(data.projects?.map((project) => project.name));
  const names = new Map(rows.map((r) => [r.p.name, r.p]));
  const ids = new Map(rows.map((r) => [r.p.id, r.p.name]));
  const unfinished = unfinishedIds(data.items);
  const tasks = new Map(data.items.map((t) => [t.id, t]));
  for (const entry of data.history ?? []) {
    const list = histories.get(entry.name) ?? [];
    list.push(entry);
    histories.set(entry.name, list);
    if (!entry.reconciled) record(entry.name, entry.at, "Progress recorded");
  }
  for (const r of incoming) received.set(r.project, (received.get(r.project) ?? 0) + 1);
  for (const r of data.reports ?? [])
    if (r.state === "accepted") record(r.project, r.reviewedAt ?? r.observedAt, "Report approved");
  for (const r of data.checkIns ?? []) record(ids.get(r.projectId) ?? "", r.at, "Project check-in");
  for (const r of data.releases ?? []) record(ids.get(r.projectId) ?? "", r.recorded.at, "Release logged");
  for (const n of planner?.notes ?? []) record(n.data.project, n.modified, "Note edited");
  for (const t of planner?.time ?? [])
    record(t.data.project, t.data.blocks?.at(-1)?.until ?? t.data.at, "Time logged");
  const result = new Map<string, ProjectReview>();
  for (const row of rows) {
    const { p, finished, pending, waiting, risks } = row;
    if (p.archived) continue;
    const work = workQueue(row.tasks, data.items, today, unfinished);
    const change = movement(row, histories.get(p.name) ?? [], days, boundary, end, clock);
    const reasons: Reason[] = [];
    const edit = { kind: "edit" } as const;
    const open = (section?: Destination): ReviewAction => ({ kind: "open", name: p.name, section });
    const dated = (
      day: string | null | undefined,
      title: string,
      what: string,
      label: string,
      action: ReviewAction,
    ) => {
      if (!day || day > soon) return;
      reasons.push({
        signal: day < today ? "overdue" : "soon",
        day,
        title,
        detail:
          what +
          (day === today ? " due today" : (day < today ? " overdue since " : " due ") + dayLabel(day, true)),
        label,
        action,
      });
    };
    const status = p.tracking?.status;
    const released = status === "released";
    if (!released && (status === "blocked" || p.tracking?.blockers))
      reasons.push({
        signal: "blocked",
        title: p.tracking?.blockers || "Project marked as blocked",
        detail: "Project blocker",
        label: "Edit blocker",
        action: edit,
      });
    for (const dep of waiting) {
      const other = names.get(dep);
      const conflict = risks.includes(dep);
      reasons.push({
        signal: "blocked",
        title: "Waiting on " + dep,
        detail: conflict
          ? "Target " +
            dayLabel(other!.target!, true) +
            " falls after " +
            (p.tracking?.start ? "start " : "target ") +
            dayLabel((p.tracking?.start ?? p.target)!, true)
          : other
            ? "Unfinished prerequisite"
            : "Dependency missing",
        label: other ? "Open prerequisite" : "Edit links",
        action: other ? { kind: "open", name: dep } : edit,
      });
    }
    if (!finished) dated(p.target, p.release || p.name, "Project target", "Edit target", edit);
    if (!released)
      for (const m of p.milestones)
        if (!m.done) dated(m.date, m.title, "Milestone", "Milestones", open("steps"));
    for (const t of work.rows) {
      record(p.name, t.createdAt, "Task added");
      record(p.name, t.reopenedAt, "Task reopened");
      if (t.completedAt) {
        record(p.name, t.completedAt, "Task completed");
        continue;
      }
      const action = { kind: "task", task: t } as const;
      const waitingOn = t.meta?.depends.find((id) => unfinished.has(id));
      if (work.blocked.has(t.id)) {
        const before = waitingOn && tasks.get(waitingOn);
        reasons.push({
          signal: "blocked",
          title: t.title,
          detail: before ? "Waiting on " + before.title : "Task marked as waiting",
          label: before ? "Open prerequisite" : "Edit task",
          action: before ? { kind: "task", task: before } : action,
        });
      }
      dated(t.dueDate, t.title, "Task", "Edit task", action);
    }
    if (pending)
      reasons.push({
        signal: "reports",
        title: counted(pending, "report") + " awaiting approval",
        detail: "Progress stays unchanged until approval",
        label: "Review reports",
        action: open("reports"),
      });
    const files = received.get(p.name);
    const saved = stored.has(p.name);
    if (files)
      reasons.push({
        signal: "reports",
        title: counted(files, "incoming report"),
        detail: saved ? "Read-only · add to the review queue" : "Save this project to queue reports",
        label: saved ? "View inbox" : "Save project",
        action: saved ? open("incoming") : edit,
      });
    record(p.name, p.tracking?.github?.recorded, "Repository update");
    const last = events.get(p.name);
    const lastDay = last && clock.day(last.at);
    if (
      planner &&
      lastDay &&
      lastDay < first &&
      !finished &&
      status !== "paused" &&
      (!p.tracking?.start || p.tracking.start <= today)
    ) {
      const age = Math.round((Date.parse(today) - Date.parse(lastDay)) / 86400000);
      reasons.push({
        signal: "quiet",
        title: "No recorded activity in " + age + " days",
        detail: last!.kind + " · " + dayLabel(lastDay, true),
        label: "Review progress",
        action: open("progress"),
      });
    }
    if (change.delta !== null && change.delta !== 0)
      reasons.push({
        signal: change.delta > 0 ? "gain" : "loss",
        title: change.points[0] + "% to " + row.tracked.value + "% over 7 days",
        detail: row.tracked.basis,
        label: "View history",
        action: open("progress"),
      });
    reasons.sort((a, b) => rank[a.signal] - rank[b.signal] || (a.day ?? "").localeCompare(b.day ?? ""));
    const next = work.next;
    const planReady =
      !finished &&
      !waiting.length &&
      !p.tracking?.blockers &&
      status !== "blocked" &&
      status !== "paused" &&
      (!p.tracking?.start || p.tracking.start <= today);
    // Keep scheduled tasks, time blocks and dependencies intact. Only the local
    // planning field of a currently open, unscheduled task can be set here.
    const ready = new Set(
      planReady
        ? work.rows
            .filter((t) => !t.completedAt && !work.blocked.has(t.id) && !t.meta?.planned && !t.meta?.block)
            .map((t) => t.id)
        : [],
    );

    const decision = !released && milestoneReview(p, work);
    if (decision)
      reasons.push({
        signal: "next",
        title: decision,
        detail: "Milestone review",
        label: "Milestones",
        action: open("steps"),
      });
    if (planReady && !reasons.some((r) => r.action.kind === "task" && r.action.task === next)) {
      if (next)
        reasons.push({
          signal: "next",
          title: next.title,
          detail: "Next available task",
          label: "Open task",
          action: { kind: "task", task: next },
        });
      else if (!work.blocked.size && !reasons.length) {
        const step = p.milestones.find((m) => !m.done);
        reasons.push({
          signal: "next",
          title: step?.title ?? "Plan the next task",
          detail: step ? "Open milestone" : "No open tasks",
          label: step ? "Milestones" : "Add task",
          action: step ? open("steps") : { kind: "task" },
        });
      }
    }
    if (!reasons.length)
      reasons.push({
        signal: "next",
        title: finished
          ? "Review completed work"
          : status === "paused"
            ? "Review paused project"
            : "Starts " + dayLabel(p.tracking!.start!, true),
        detail: row.tracked.basis,
        label: finished ? "Review progress" : "Edit project",
        action: finished ? open("progress") : edit,
      });
    result.set(p.name, { row, reasons, change, lastDay, ready });
  }
  return result;
}

const rank = { overdue: 0, blocked: 1, reports: 2, soon: 3, loss: 4, quiet: 5, next: 6, gain: 7 };
export type ProjectReview = {
  ready: Set<string>;
  row: PortfolioRow;
  reasons: Reason[];
  change: Change;
  lastDay?: string;
};
export function lead(review: ProjectReview, focus: Focus) {
  return review.reasons.find((r) => r.signal === focus) ?? review.reasons[0];
}
export function reviewOrder(a: ProjectReview, b: ProjectReview, focus: Focus) {
  const l = lead(a, focus),
    r = lead(b, focus);
  return (
    rank[l.signal] - rank[r.signal] ||
    (l.day ?? "").localeCompare(r.day ?? "") ||
    (l.signal === "quiet" ? (a.lastDay ?? "").localeCompare(b.lastDay ?? "") : 0) ||
    (l.signal === "gain" || l.signal === "loss"
      ? Math.abs(b.change.delta!) - Math.abs(a.change.delta!)
      : 0) ||
    a.row.p.name.localeCompare(b.row.p.name)
  );
}
