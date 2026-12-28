import { LocalError } from "../files";
import { createClock, validZone } from "../lib/zoned";
import { workQueue, projectTaskGroups } from "../shared/project-work";
import { summarize } from "../shared/portfolio";
import type { Todo, Todos } from "../shared/todos";
import { reportRecency } from "../shared/tracking";
import { taskText, type TaskPage, type TaskRow, type TaskSearch } from "./project-tasks";

const pageSize = 4;
const normalized = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
const planned = (t: Todo) => t.meta?.block?.day ?? t.meta?.planned ?? null;
export function taskLookup(data: Todos, q: TaskSearch, at = Date.now()): TaskPage {
  if (!validZone(q.zone)) throw new LocalError(400, "Check the device time zone.");
  if (q.revision !== undefined && q.revision !== data.revision)
    throw new LocalError(409, "The tracker changed. Search again from the first page.");
  const byName = summarize(data.projects ?? [], data),
    project = byName.get(q.name);
  if (
    !project ||
    project.p.id !== q.project ||
    project.p.archived ||
    project.p.tracking?.status === "paused" ||
    project.finished ||
    (data.projects ?? []).filter((p) => p.name.toLowerCase() === q.name.toLowerCase()).length !== 1
  )
    throw new LocalError(409, "Choose one current, active project and check its name.");
  const day = createClock(q.zone).day(at);
  const queue = workQueue(project.tasks, data.items, day);
  const groups = projectTaskGroups(queue, day);
  const byId = new Map(data.items.map((t) => [t.id, t]));
  const position = new Map(queue.rows.map((t, i) => [t.id, i]));
  const tracking = project.p.tracking;
  const report = (data.reports ?? [])
    .filter((r) => r.project === q.name && r.state === "accepted")
    .sort(reportRecency)
    .at(-1);
  const caution =
    tracking?.status === "blocked" || tracking?.blockers?.trim()
      ? "Review the project blocker before starting."
      : tracking?.depends?.some((n) => !byName.get(n)?.finished)
        ? "Another project is still required. Check its status first."
        : report?.blockers.length
          ? "The latest approved report mentions blockers. Confirm they are cleared first."
          : "";
  const words = normalized(q.query).split(" ").filter(Boolean);
  const matches = groups[q.group].filter((t) => {
    const title = taskText(t.title);
    return !words.length || (title === t.title && words.every((w) => normalized(title).includes(w)));
  });
  const start = (q.page - 1) * pageSize;
  const describe = (t: Todo): TaskRow => {
    const direct = (t.meta?.depends ?? []).map((id) => byId.get(id)).filter((d) => !d?.completedAt);
    const waiting = t.meta?.stage === "waiting" && !t.completedAt;
    const result: TaskRow = {
      id: t.id,
      title: taskText(t.title),
      due: t.dueDate,
      minutes: t.meta?.minutes || null,
      planned: planned(t),
      priority: t.meta?.priority ?? "normal",
      completed: t.completedAt,
      state: t.completedAt
        ? "Completed"
        : waiting
          ? "Waiting"
          : direct.length
            ? "Blocked"
            : t.meta?.stage === "doing"
              ? "In progress"
              : "Open",
      late: !!(!t.completedAt && t.dueDate && t.dueDate < day),
      waiting,
      unresolved: t.completedAt ? 0 : direct.length,
      outside: 0,
      missing: 0,
      direct: [],
      path: [],
      uncertain: false,
    };
    if (t.completedAt) return result;
    result.direct = direct
      .filter((d): d is Todo => !!d && d.project === q.name)
      .slice(0, 3)
      .map((d) => taskText(d.title));
    // Walk only unfinished prerequisites of this task inside this project.
    // Deduplicate shared branches. Use queue rank for ties, never input order.
    const seen = new Set([t.id]),
      outside = new Set<string>(),
      missing = new Set<string>();
    const parent = new Map<string, string>();
    const visit = [t],
      available: Todo[] = [];
    for (const node of visit) {
      let hasOpen = false;
      for (const id of node.meta?.depends ?? []) {
        const d = byId.get(id);
        if (d?.completedAt) continue;
        hasOpen = true;
        if (!d) {
          missing.add(id);
          continue;
        }
        if (d.project !== q.name) {
          outside.add(id);
          continue;
        }
        if (seen.has(id)) continue;
        seen.add(id);
        parent.set(id, node.id);
        visit.push(d);
      }
      if (!hasOpen && node !== t && !queue.blocked.has(node.id) && taskText(node.title) === node.title)
        available.push(node);
    }
    result.outside = outside.size;
    result.missing = missing.size;
    const next = available.sort((a, b) => position.get(a.id)! - position.get(b.id)!)[0];
    result.uncertain = !!direct.length && !next;
    if (next) {
      const path: string[] = [];
      let id = next.id;
      while (id !== t.id) {
        path.push(taskText(byId.get(id)!.title));
        id = parent.get(id)!;
      }
      path.reverse();
      result.path = path.length > 4 ? [...path.slice(0, 2), "…", path.at(-1)!] : path;
      result.first = { id: next.id, title: next.title, planned: planned(next) };
    }
    return result;
  };
  return {
    name: q.name,
    zone: q.zone,
    today: day,
    at,
    revision: data.revision,
    caution,
    counts: {
      all: groups.all.length,
      blocked: groups.blocked.length,
      open: groups.open.length,
      doing: groups.doing.length,
      overdue: groups.overdue.length,
      done: groups.done.length,
    },
    page: q.page,
    group: q.group,
    total: matches.length,
    more: start + pageSize < matches.length,
    rows: matches.slice(start, start + pageSize).map(describe),
  };
}
