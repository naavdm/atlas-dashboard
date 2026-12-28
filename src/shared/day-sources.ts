import type { Connection, Connections } from "./connections";
import { canFollow, connectionKey, priorKey } from "./task-link";
import { taskMeta, daySource, type DayPick, type DaySource, type Todo } from "./todos";

export type WorkChoice = { source: Connection; expected: DaySource };

// Use the same keys as Tasks > Connected, including old pre-identity links.
// A title is never an identifier. A duplicate in two feeds requires review
// rather than silently picking the first connection or creating two copies.
export function workChoices(data: Connections | undefined, tasks: Todo[]) {
  const claimed = new Set(tasks.flatMap((t) => (t.external ? [t.external.key] : [])));
  const options = new Map<string, WorkChoice>();
  const ambiguous = new Set<string>();
  let copied = 0;
  let unavailable = 0;
  for (const source of data?.sources ?? []) {
    if (!source.config.enabled) continue;
    for (const item of source.data?.items ?? []) {
      if (!["task", "issue", "review"].includes(item.kind) || item.state !== "open") continue;
      const key = connectionKey(source, item);
      if (claimed.has(key)) {
        copied++;
        continue;
      }
      if (!canFollow(source, item) || claimed.has(priorKey(source, item) ?? "")) {
        unavailable++;
        continue;
      }
      if (ambiguous.has(key)) continue;
      if (options.has(key)) {
        options.delete(key);
        ambiguous.add(key);
        continue;
      }
      const parsed = daySource.safeParse({
        sourceId: source.config.id,
        configRevision: source.configRevision,
        external: { key, kind: source.config.source },
        title: item.title,
        project: item.project,
        dueDate: item.due,
        time: item.due ? (item.time ?? null) : null,
        priority: item.priority ?? "normal",
        minutes: item.minutes ?? 0,
      });
      if (!parsed.success) {
        unavailable++;
        continue;
      }
      options.set(key, { source, expected: parsed.data });
    }
  }
  return { options, copied, unavailable: unavailable + ambiguous.size };
}

// Stale choices stay visible in a draft but never turn into different
// work after a refresh, a credential change or a project-list switch.
export function reviewedWork(options: Map<string, WorkChoice>, pick: Pick<DayPick, "expected">) {
  const actual = options.get(pick.expected.external.key)?.expected;
  const e = pick.expected;
  if (
    actual &&
    actual.sourceId === e.sourceId &&
    actual.configRevision === e.configRevision &&
    actual.external.kind === e.external.kind &&
    actual.title === e.title &&
    actual.project === e.project &&
    actual.dueDate === e.dueDate &&
    actual.time === e.time &&
    actual.priority === e.priority &&
    actual.minutes === e.minutes
  )
    return actual;
}

// A copy contains only the reviewed task fields. The source's project name is
// informational. The destination is chosen in Atlas and no fields auto-follow.
export function copiedWork(
  item: DaySource,
  id: string,
  day: string,
  project: string,
  at: string,
  goal?: string,
): Todo {
  return {
    id,
    title: item.title,
    external: item.external,
    dueDate: item.dueDate,
    project,
    createdAt: at,
    completedAt: null,
    meta: taskMeta.parse({
      planned: day,
      time: item.time,
      minutes: item.minutes,
      priority: item.priority,
      goal: goal ?? null,
    }),
  };
}

// A Todoist handoff must be traceable to one current, reviewed identity.
export function pinCopiedTodoist(row: Todo, snapshot: Connections) {
  if (row.external?.kind !== "todoist" || row.repeat) return;
  const matches = snapshot.sources.filter((s) => s.config.source === "todoist");
  if (matches.length !== 1) return;
  const source = matches[0];
  const rows = source.data?.items.filter((t) => connectionKey(source, t) === row.external!.key);
  if (
    !rows ||
    rows.length !== 1 ||
    !canFollow(source, rows[0]) ||
    !rows[0].todoistStamp ||
    !source.updated ||
    Date.now() - source.updated > 24 * 3600000 ||
    source.updated > Date.now() + 1000
  )
    return;
  row.todoistOrigin = { sourceId: source.config.id, ...rows[0].todoistStamp };
}
