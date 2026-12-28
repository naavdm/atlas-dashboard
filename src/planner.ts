import { digest, LocalError, Queue, readJson, writeJson } from "./files";
import { sessionKeyFor } from "./shared/session-link";
import { timeWasRemoved } from "./shared/time-ledger";
import { projectNames, type Todos } from "./shared/todos";
import type { Project } from "./shared/projects";
import {
  collections,
  ruleId,
  rateId,
  newPlanner,
  plannerSchema,
  type Planner,
  type PlannerCommand,
  type TimeLinksChange,
} from "./shared/planner";

export const plannerLimit = 24 * 1024 * 1024;
type RecordItem = {
  created: string;
  modified: string;
  data: Planner[(typeof collections)[number]][number]["data"];
};

export function verifyLinks(state: Planner) {
  function requireValid(valid: boolean) {
    if (!valid)
      throw new LocalError(
        400,
        "Check the linked goal, parent and routine. Circular goal links are not allowed.",
      );
  }
  for (const key of collections)
    requireValid(new Set(state[key].map((r) => r.data.id)).size === state[key].length);
  requireValid(
    new Set(state.assignments.map((a) => sessionKeyFor(a.data))).size === state.assignments.length,
  );
  if (
    new Set(state.allowances.map((r) => r.data.title.toLowerCase() + "|" + r.data.period)).size !==
    state.allowances.length
  )
    throw new LocalError(409, "This allowance already exists. Update its reading or use a different name.");
  if (new Set(state.widgets.map((w) => w.data.slot)).size !== state.widgets.length)
    throw new LocalError(409, "This widget slot is already occupied.");
  if (new Set(state.rules.map((r) => ruleId(r.data))).size !== state.rules.length)
    throw new LocalError(409, "This match already has a project rule. Edit the existing rule.");
  if (new Set(state.rates.map((r) => rateId(r.data))).size !== state.rates.length)
    throw new LocalError(409, "This model has a rate starting on that date. Edit the existing rate.");
  const parents = new Map(state.goals.map((g) => [g.data.id, g.data.parent]));
  const routines = new Set(state.routines.map((r) => r.data.id));
  for (const { data: g } of state.goals) {
    let next: string | null = g.id;
    const visited = new Set<string>();
    while (next) {
      requireValid(!visited.has(next) && parents.has(next));
      visited.add(next);
      next = parents.get(next) ?? null;
    }
    if (g.routine) requireValid(routines.has(g.routine));
  }
  for (const log of state.checks) requireValid(routines.has(log.id));
  for (const p of state.progress) requireValid(parents.has(p.id));
  for (const rows of [state.checks, state.progress])
    requireValid(new Set(rows.map((r) => r.id + r.day)).size === rows.length);
}

// This is one revision and one write regardless of batch size. Only the
// two link fields can change. IDs, precise blocks and import metadata stay put.
function linkTime(
  state: Planner,
  cmd: PlannerCommand,
  c: TimeLinksChange,
  todos: Todos | undefined,
  at: string,
) {
  const links = new Map(c.entries.map((entry) => [entry.id, entry.taskId]));
  if (links.size !== c.entries.length || (!c.project && !c.taskId))
    throw new LocalError(400, "Choose distinct entries and a destination.");
  if (c.undo) {
    // Bind the entire inverse to the immediately preceding successful command.
    // The audit stores its digest already, so no extra history or migration.
    const last = state.audit.at(-1);
    const original = {
      change: { ...c, undo: undefined },
      expectedRevision: cmd.expectedRevision - 1,
      requestId: last?.requestId,
    };
    if (!last || last.hash !== digest(original))
      throw new LocalError(409, "Time was updated again. Check the latest entries before making changes.");
  } else {
    if (!todos || todos.revision !== c.taskRevision)
      throw new LocalError(409, "Your tasks or projects changed. Review the destination again.");
    const activeTasks = new Map(todos.items.map((item) => [item.id, item]));
    if (c.entries.some((item) => item.taskId && activeTasks.has(item.taskId)))
      throw new LocalError(409, "One of these entries is already linked to a task.");
    const task = c.taskId && activeTasks.get(c.taskId);
    if ((c.taskId ? !task || task.project !== c.project : !projectNames(todos).includes(c.project)) ||
        todos.projects?.some((p) => p.archived && p.name === c.project))
      throw new LocalError(409, "Choose a current task or active project.");
  }
  const rows = state.time.filter(({ data }) => links.has(data.id));
  if (rows.length !== links.size || rows.some(({ data }) => {
    const before = links.get(data.id);
    return c.undo
      ? data.project !== c.project || data.taskId !== (c.taskId ?? before)
      : !!data.project || data.taskId !== before;
  })) throw new LocalError(409, "Some time entries changed. Review the selection again.");
  for (const row of rows) {
    const before = links.get(row.data.id);
    const task = c.undo ? before : c.taskId ?? before;
    row.data.project = c.undo ? "" : c.project;
    if (task) row.data.taskId = task;
    else delete row.data.taskId;
    row.modified = at;
  }
}

export class PlannerStore {
  private queue = new Queue();
  constructor(
    private file: string,
    private projects?: () => Promise<Project[]>,
    private todos?: () => Promise<Todos>,
  ) {}
  get() {
    return readJson(this.file, plannerSchema, plannerLimit, newPlanner);
  }
  command(cmd: PlannerCommand, commit?: (next: Planner) => Promise<void>) {
    return this.queue.run(async () => {
      const state = await this.get();
      const hash = digest(cmd);
      const prior = state.audit.find((e) => e.requestId === cmd.requestId);
      if (prior) {
        if (prior.hash !== hash) throw new LocalError(409, "This request was already used.");
        return state;
      }
      if (state.revision !== cmd.expectedRevision)
        throw new LocalError(
          409,
          "Another window updated this workspace. Check the latest values before trying again.",
        );
      const at = new Date().toISOString();
      let c = cmd.change;
      if (c.action === "time" && c.createOnly) {
        const id = c.data.id;
        if (state.time.some((row) => row.data.id === id) || timeWasRemoved(state, id))
          throw new LocalError(409, "This time entry was already saved or removed. Check the ledger.");
      }
      if (c.action === "assignments" && c.projectId !== undefined) {
        const { projectId, data } = c;
        const active = (await this.projects?.())?.some((p) =>
          !p.archived && (p.id ?? null) === projectId && p.name === data.project);
        if (!active) throw new LocalError(409, "This project changed. Choose an active project again.");
      } else if ("projectId" in c && c.projectId) {
        // Resolve inside the workspace queue, after request replay. A rename
        // while a record or timer is open must not create an orphan.
        const projectId = c.projectId;
        const project = (await this.projects?.())?.find((p) => p.id === projectId)?.name;
        if (!project)
          throw new LocalError(409, "This project was removed. Review the project before saving.");
        if (c.action === "time") c = { ...c, data: { ...c.data, project } };
        else if (c.data.project !== project)
          throw new LocalError(409, "The project changed. Review the current project selection.");
      }
      const id = c.action === "timeLinks" ? c.entries[0].id : "id" in c ? c.id : c.data.id;
      const kind =
        c.action === "remove"
          ? c.collection
          : c.action === "forgetAssignments"
            ? "assignments"
            : c.action === "usageImport"
              ? "usage"
              : c.action === "timeImport" || c.action === "timeLinks"
                ? "time"
                : c.action;
      const missing = () => {
        throw new LocalError(404, "That record is no longer available.");
      };
      let action: Planner["audit"][number]["action"] = "updated";
      if (
        (c.action === "usage" && Date.parse(c.data.at) > Date.now()) ||
        (c.action === "usageImport" && c.entries.some((e) => Date.parse(e.at) > Date.now()))
      )
        throw new LocalError(400, "Usage can only be recorded up to the current time.");
      if (c.action === "allowances" && c.data.points.some((p) => p.at > Date.now()))
        throw new LocalError(400, "Readings cannot be in the future. Check the time on this device.");
      if (
        c.action === "time" &&
        (Date.parse(c.data.at) > Date.now() || (c.data.blocks?.at(-1)?.until ?? 0) > Date.now())
      )
        throw new LocalError(400, "Only finished work can be logged. Check the date and end time.");
      if (c.action === "timeLinks") {
        linkTime(state, cmd, c, c.undo ? undefined : await this.todos?.(), at);
      } else if (c.action === "forgetAssignments") {
        // Anchor to a visible record. A stale list or origin mix-up must
        // never erase another connection's assignments or a manual link.
        const { origin, source, count } = c;
        const matches = state.assignments.filter(
          ({ data }) => data.source === source && data.origin === origin,
        );
        if (source === "local" || matches.length !== count || !matches.some(({ data }) => data.id === id))
          throw new LocalError(409, "These session links changed. Review them before removing.");
        const removed = new Set(matches);
        state.assignments = state.assignments.filter((item) => !removed.has(item));
        action = "removed";
      } else if (c.action === "timeImport") {
        if (c.projectChecks) {
          // Resolve the complete preview in one read while the workspace is
          // locked. A previously unmatched label becoming a real project also
          // changes the import and must be reviewed.
          const names = new Set(c.entries.map((entry) => entry.project));
          const checks = new Map(c.projectChecks.map((p) => [p.name, p]));
          const current = (await this.projects?.())?.filter((p) => names.has(p.name));
          if (
            !current ||
            checks.size !== c.projectChecks.length ||
            current.length !== checks.size ||
            current.some((p) => {
              const reviewed = checks.get(p.name);
              return !reviewed || reviewed.id !== p.id || reviewed.archived !== !!p.archived;
            })
          )
            throw new LocalError(409, "Project links changed. Choose Change columns, then review the entries again.");
        }
        const prior = new Set(state.time.map((row) => row.data.id));
        if (
          c.entries.some((r) => prior.has(r.id)) ||
          new Set(c.entries.map((r) => r.id)).size !== c.entries.length
        )
          throw new LocalError(409, "Some time entries already exist. Review the file again.");
        if (
          c.entries.some((r) => Date.parse(r.at) > Date.now() || (r.blocks?.at(-1)?.until ?? 0) > Date.now())
        )
          throw new LocalError(400, "Import completed work only.");
        state.time.unshift(...c.entries.map((data) => ({ created: at, modified: at, data })));
        action = "created";
      } else if (c.action === "usageImport") {
        const prior = new Set(state.usage.map((row) => row.data.id));
        if (
          c.entries.some((r) => prior.has(r.id)) ||
          new Set(c.entries.map((r) => r.id)).size !== c.entries.length
        )
          throw new LocalError(409, "The import includes duplicate IDs. Check the entries and retry.");
        state.usage.unshift(...c.entries.map((data) => ({ created: at, modified: at, data })));
        action = "created";
      } else if (c.action === "check" || c.action === "progress") {
        const rows = c.action === "check" ? state.checks : state.progress;
        const index = rows.findIndex((x) => x.id === id && x.day === c.day);
        if (
          c.action === "check" &&
          !state.routines.some((r) => r.data.id === id && (index >= 0 || r.data.start <= c.day))
        )
          throw new LocalError(400, "Choose a date on or after the routine start.");
        if (
          c.action === "progress" &&
          !state.goals.some((g) => g.data.id === id && g.data.source === "manual")
        )
          throw new LocalError(400, "Only manual goals accept measurements.");
        if (index >= 0) rows.splice(index, 1);
        if (c.action === "check" && c.result !== null)
          state.checks.push({ id, day: c.day, result: c.result });
        else if (c.action === "progress" && c.value !== null)
          state.progress.push({ id, day: c.day, value: c.value });
        else action = "removed";
      } else if (c.action === "remove") {
        const rows = state[c.collection];
        const index = rows.findIndex((r) => r.data.id === id);
        if (index < 0) return missing();
        if (c.collection === "routines") {
          if (state.goals.some((g) => g.data.routine === id))
            throw new LocalError(409, "Unlink this routine from its goals first.");
          state.checks = state.checks.filter((row) => row.id !== id);
        }
        if (c.collection === "goals") {
          state.progress = state.progress.filter((row) => row.id !== id);
          for (const row of state.goals) if (row.data.parent === id) row.data.parent = null;
        }
        rows.splice(index, 1);
        action = "removed";
      } else {
        const rows: RecordItem[] = state[c.action];
        const index = rows.findIndex((r) => r.data.id === id);
        const row = { created: index < 0 ? at : rows[index].created, modified: at, data: c.data };
        if (index < 0) {
          rows.unshift(row);
          action = "created";
        } else rows[index] = row;
      }
      state.revision++;
      state.audit = state.audit.slice(-1499);
      state.audit.push({ at, kind, action, id, actor: "owner", hash, requestId: cmd.requestId });
      const result = plannerSchema.safeParse(state);
      if (!result.success)
        throw new LocalError(409, "Collection full. Back up your work before removing old items.");
      verifyLinks(result.data);
      if (commit) await commit(result.data);
      else await writeJson(this.file, result.data, plannerLimit);
      return result.data;
    });
  }
}
