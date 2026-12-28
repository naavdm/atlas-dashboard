import { unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { digest, FileWatch, LocalError, Queue, readJson, syncDirectory, writeJson } from "./files";
import { createSetupRecords } from "./setup-records";
import { gitlabRepository, verifiedGitlab } from "./shared/gitlab";
import type { ApplySetupCommand } from "./shared/setup-plan";
import { HomeTodos, storeSchema } from "./todos";
import { PlannerStore, plannerLimit, verifyLinks } from "./planner";
import { collections, plannerSchema, type Planner, type PlannerCommand } from "./shared/planner";
import type { Connections } from "./shared/connections";
import type { Calendar } from "./shared/calendar";
import { reservationConflict } from "./lib/project-schedule";
import { dayConflict } from "./lib/day-fit";
import type { TodoCommand } from "./shared/todos";
import { nameKey, type ImportEdit } from "./shared/tracker-copy";
import type { FocusEdit } from "./shared/project-focus";
import type { ProjectCommand } from "./shared/projects";

const tasksLimit = 40_000_000;
const maxJournal = tasksLimit + plannerLimit + 1024;
const pair = z.object({ todos: storeSchema, planner: plannerSchema }).strict();
// Check the exact serialized projection from the writer before applying
// this version's defaults. Conventional migrations can add fields or
// reorder keys without invalidating a completed older transaction.
const journal = z
  .object({
    version: z.literal(1),
    hash: z.string().length(64),
    next: z.unknown(),
  })
  .strict()
  .refine(({ hash, next }) => !!next && typeof next === "object" && hash === digest(next))
  .transform(({ next }) => next)
  .pipe(pair);
type Pair = z.infer<typeof pair>;

// Both files stay independently readable by existing installations. A rename or
// goal deletion can touch both, so serialize access and persist a complete redo
// record first. Recovery only ever writes these two fixed workspace paths.
export class WorkspaceRecords {
  private queue = new Queue();
  private pending = true;
  private taskFile: string;
  private planFile: string;
  private journalFile: string;
  private tasks: HomeTodos;
  private plans: PlannerStore;
  constructor(dir: string, private readonly connections: () => Promise<Connections>, calendars?: () => Promise<Calendar[]>) {
    this.taskFile = join(dir, "todos.json");
    this.planFile = join(dir, "planner.json");
    this.journalFile = join(dir, "linked-update.json");
    this.tasks = new HomeTodos(this.taskFile, connections, async (cmd, tasks) => {
      if (!calendars) throw new LocalError(409, "Unable to check calendars. Save without time blocks.");
      const [planner, feeds, sources] = await Promise.all([this.plans.get(), calendars(), connections()]);
      const conflict = cmd.action === "bookForecast"
        ? reservationConflict(cmd, tasks, planner, feeds, sources, Date.now())
        : dayConflict(cmd, tasks, planner, feeds, sources, Date.now());
      if (conflict) throw new LocalError(409, conflict);
    });
    this.plans = new PlannerStore(
      this.planFile,
      async () => (await this.tasks.get()).projects ?? [],
      () => this.tasks.get(),
    );
  }
  private async finish(next: Pair) {
    await writeJson(this.taskFile, next.todos, tasksLimit);
    await writeJson(this.planFile, next.planner, plannerLimit);
    // Persist both destinations before retiring the redo record.
    await syncDirectory(dirname(this.journalFile));
    await unlink(this.journalFile);
    await syncDirectory(dirname(this.journalFile));
    this.pending = false;
  }
  private async recover() {
    if (!this.pending) return;
    // Only absence means there is no transaction. A file containing
    // JSON null, an invalid hash or a malformed pair must stop all writes.
    const next = await readJson<Pair | undefined>(this.journalFile, journal, maxJournal, () => undefined);
    if (next === undefined) {
      this.pending = false;
      return;
    }
    const valid = (current: { revision: number }, next: { revision: number }) =>
      current.revision + 1 === next.revision ||
      (current.revision === next.revision && digest(current) === digest(next));
    if (!valid(await this.tasks.read(), next.todos) || !valid(await this.plans.get(), next.planner))
      throw new LocalError(
        503,
        "Interrupted linked update is inconsistent. Keep both data files and restore a verified backup.",
      );
    verifyLinks(next.planner);
    await this.finish(next);
  }
  private async commit(changes: Pair) {
    const next = pair.parse(changes);
    verifyLinks(next.planner);
    if (
      Buffer.byteLength(JSON.stringify(next.todos)) > tasksLimit ||
      Buffer.byteLength(JSON.stringify(next.planner)) > plannerLimit
    )
      throw new LocalError(413, "Linked records exceed the workspace limit. No changes were made.");
    this.pending = true;
    await writeJson(this.journalFile, { version: 1, next, hash: digest(next) }, maxJournal);
    await syncDirectory(dirname(this.journalFile));
    await this.finish(next);
  }
  private run<T>(fn: () => Promise<T>) {
    return this.queue.run(async () => {
      await this.recover();
      return fn();
    });
  }
  private readonly watch = new FileWatch();
  snapshot(kind: "planner" | "todos", known: string) {
    // Recovery must finish under the same queue as a write before checking
    // file identity, even when the previous snapshot is still in memory.
    return this.run(() =>
      this.watch.read(kind === "planner" ? this.planFile : this.taskFile, known, async () =>
        kind === "planner" ? this.plans.get() : this.tasks.get(),
      ),
    );
  }
  ready() {
    return this.queue.run(() => this.recover());
  }
  applySetup(cmd: ApplySetupCommand) {
    return this.run(async () => {
      const todos = await this.tasks.read(),
        planner = await this.plans.get();
      const hash = digest(cmd);
      const prior = todos.audit.find((row) => row.requestId === cmd.requestId);
      if (prior) {
        if (prior.hash !== hash || prior.action !== "setup")
          throw new LocalError(409, "This request has already been used.");
        return { applied: true };
      }
      if (
        todos.revision !== cmd.expectedTasks ||
        planner.revision !== cmd.expectedPlanner ||
        planner.audit.some((row) => row.requestId === cmd.requestId)
      )
        throw new LocalError(409, "Your workspace changed. Review the current plan again.");
      const link = cmd.projectLink;
      const pinned = link?.kind === "repository" && link.identity;
      const snapshot = pinned || cmd.fromTools ? await this.connections() : undefined;
      if (link?.kind === "repository" && link.identity) {
        const sources = snapshot!.sources;
        if (!sources.some(s => verifiedGitlab(s) === link.identity && gitlabRepository(s.config.target) === link.remote))
          throw new LocalError(409, "GitLab changed. Edit the project link and choose a current repository.");
      }
      createSetupRecords(cmd, todos, planner, hash, snapshot);
      await this.commit({ todos, planner });
      return { applied: true };
    });
  }
  refreshSource(id: string) {
    return this.run(() => this.tasks.refreshSource(id));
  }
  readonly todos = {
    get: () => this.run(() => this.tasks.get()),
    log: () => this.run(() => this.tasks.log()),
    focusRecorded: (cmd: FocusEdit) => this.run(() => this.tasks.focusRecorded(cmd)),
    command: (cmd: TodoCommand | ProjectCommand | FocusEdit | ImportEdit) =>
      this.run(async () => {
        if (
          cmd.action === "removeProject" ||
          (cmd.action === "saveProject" && cmd.previous && cmd.previous !== cmd.project.name)
        ) {
          return this.tasks.command(cmd, async (todos) => {
            const planner = await this.plans.get();
            if (cmd.action === "removeProject") detachProject(planner, cmd.previous);
            else renameLinks(planner, cmd.previous!, cmd.project.name);
            // Invalidate a draft that still references the old project, even
            // if the first such note or assignment hasn't been saved yet.
            planner.revision++;
            await this.commit({ todos, planner });
          });
        }
        if (cmd.action === "batch" && "toggleGoal" in cmd.patch) {
          const { toggleGoal, expectedPlanner } = cmd.patch;
          // Recheck the goal under the same queue, after request replay
          // and task revision checks. Only the task file needs a write.
          return this.tasks.command(cmd, async (todos) => {
            const planner = await this.plans.get();
            const goal = planner.goals.find((g) => g.data.id === toggleGoal);
            if (!goal || goal.data.archived || planner.revision !== expectedPlanner)
              throw new LocalError(
                409,
                "Your goals or planner changed. Review your task links and try again.",
              );
            await writeJson(this.taskFile, todos, tasksLimit);
          });
        }
        if ((cmd.action === "create" || cmd.action === "edit") && cmd.meta?.goal) {
          const id = cmd.meta.goal;
          if (!(await this.plans.get()).goals.some((g) => g.data.id === id))
            throw new LocalError(409, "The selected goal no longer exists. Clear it or choose another goal.");
        }
        if (cmd.action === "copyTracker") {
          return this.tasks.command(cmd, async (todos) => {
            const planner = await this.plans.get();
            const keys = new Set(cmd.copy.records.map(p => nameKey(p.name)));
            for (const key of collections)
              for (const {data} of planner[key])
                if ("project" in data && data.project && keys.has(nameKey(data.project)))
                  throw new LocalError(409,"A selected name is already in use by the planner. Review those links first.");
            await writeJson(this.taskFile,todos,tasksLimit);
          });
        }
        return this.tasks.command(cmd);
      }),
  };
  readonly planner = {
    get: () => this.run(() => this.plans.get()),
    command: (cmd: PlannerCommand) =>
      this.run(async () => {
        const c = cmd.change;
        if (
          c.action === "goals" &&
          !c.projectId &&
          c.data.source === "project" &&
          !(await this.tasks.get()).projects?.some((p) => p.name === c.data.project)
        )
          throw new LocalError(409, "The selected project is no longer available. Choose a saved project.");
        if (c.action === "remove" && c.collection === "goals") {
          return this.plans.command(cmd, async (planner) => {
            const todos = await this.tasks.read();
            const linked = todos.items.filter((t) => t.meta?.goal === c.id);
            if (!linked.length) return writeJson(this.planFile, planner, plannerLimit);
            for (const task of linked) task.meta!.goal = null;
            todos.revision++;
            await this.commit({ todos, planner });
          });
        }
        return this.plans.command(cmd);
      }),
  };
}

function renameLinks(planner: Planner, from: string, to: string) {
  for (const key of collections)
    for (const { data } of planner[key]) {
      if ("project" in data && data.project === from) data.project = to;
    }
}

// Run after the request replay and revision checks, before either file
// changes. An old request retried after name reuse cannot affect a new owner.
function detachProject(planner: Planner, name: string) {
  if (
    planner.goals.some(
      ({ data: g }) => ["project", "tasks", "milestones", "focus"].includes(g.source) && g.project === name,
    )
  )
    throw new LocalError(
      409,
      "Choose another source for goals tracking this project, including archived goals, or archive the project to preserve its history.",
    );
  // Only project mappings lose their purpose. Keep a session's independent
  // automation choice, and keep notes, time, charges and their original dates.
  planner.rules = planner.rules.filter(({ data }) => data.project !== name);
  planner.assignments = planner.assignments.filter(({ data }) => data.project !== name || !!data.jobId);
  // Pause project-scoped widgets in place. Clearing just the name would
  // reveal unrelated tasks and spending or invalidate a saved countdown.
  for (const { data: w } of planner.widgets) {
    if (w.project === name && !["manual", "metric", "routines"].includes(w.source)) w.awaitingProject = true;
  }
  renameLinks(planner, name, "");
}
