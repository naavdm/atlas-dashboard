import { createHash, randomUUID } from "node:crypto";
import { open, readFile, rename, stat, unlink } from "node:fs/promises";
import { z } from "zod";
import { projectLimit, type ProjectCommand } from "./shared/projects";
import { todosSchema, todoLimit, type TodoCommand, type Todos } from "./shared/todos";

const storeSchema = todosSchema.extend({
  version: z.literal(1),
  audit: z.array(z.object({
    requestId: z.string().uuid(), hash: z.string(), actor: z.literal("owner"),
    action: z.enum(["create", "edit", "complete", "remove", "saveProject", "removeProject"]),
    id: z.string().uuid().nullable(), at: z.string().datetime(),
  }).strict()).max(500),
}).strict();

export class TodoError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export class HomeTodos {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly file: string) {}

  private async read(): Promise<z.infer<typeof storeSchema>> {
    try {
      if ((await stat(this.file)).size > 8_000_000) throw Error();
      return storeSchema.parse(JSON.parse(await readFile(this.file, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        return { version: 1, revision: 0, items: [], audit: [] };
      throw new TodoError(503, "Unable to read projects and to-dos. No changes were made.");
    }
  }

  async get(): Promise<Todos> { return todosSchema.parse(await this.read()); }

  command(cmd: TodoCommand | ProjectCommand): Promise<Todos> {
    // The launcher locks the workspace. Serialize concurrent tab writes here.
    const run = this.queue.then(async () => {
      const state = await this.read();
      const hash = createHash("sha256").update(JSON.stringify(cmd)).digest("hex");
      const prior = state.audit.find(row => row.requestId === cmd.requestId);
      if (prior) {
        if (prior.hash !== hash) throw new TodoError(409, "That request ID has already been used.");
        return todosSchema.parse(state);
      }
      if (cmd.expectedRevision !== state.revision)
        throw new TodoError(409, "Projects or tasks changed in another window. Check the latest list and try again.");
      const at = new Date().toISOString();
      const task = "id" in cmd ? state.items.find(t => t.id === cmd.id) : undefined;
      const canonical = (name: string) => state.projects?.find(p => p.name.toLowerCase() === name.toLowerCase())?.name
        ?? state.items.find(t => t.project.toLowerCase() === name.toLowerCase())?.project;
      if (cmd.action === "saveProject" || cmd.action === "removeProject") {
        // A task group can be promoted to a project without importing or duplicating tasks.
        const old = cmd.previous;
        if (old !== null && canonical(old) !== old) throw new TodoError(404, "Project no longer exists.");
        const projects = state.projects ?? [];
        const index = projects.findIndex(p => p.name === old);
        if (cmd.action === "removeProject") {
          if (index >= 0) projects.splice(index, 1);
          for (const t of state.items) if (t.project === old) t.project = "";
        } else {
          const existing = canonical(cmd.project.name);
          if (existing && existing !== old) throw new TodoError(409, "That project already exists. Open its card to edit it.");
          if (index >= 0) projects[index] = cmd.project;
          else {
            if (projects.length >= projectLimit) throw new TodoError(409, "The project library is full.");
            projects.unshift(cmd.project);
          }
          for (const t of state.items) if (t.project === old) t.project = cmd.project.name;
        }
        state.projects = projects;
      } else if (cmd.action === "create" || cmd.action === "edit") {
        const project = canonical(cmd.project) ?? cmd.project;
        const fields = { title: cmd.title, project, dueDate: cmd.dueDate };
        if (cmd.action === "create") {
          if (task) throw new TodoError(409, "This to-do already exists.");
          if (state.items.length >= todoLimit) throw new TodoError(409, "Remove an old to-do before adding another.");
          state.items.unshift({ ...fields, id: cmd.id, createdAt: at, completedAt: null });
        } else {
          if (!task) throw new TodoError(404, "This to-do was removed.");
          Object.assign(task, fields);
        }
      } else {
        if (!task) throw new TodoError(404, "This to-do was removed.");
        if (cmd.action === "complete") task.completedAt = cmd.done ? task.completedAt ?? at : null;
        else state.items = state.items.filter(row => row.id !== cmd.id);
      }
      state.revision++;
      state.audit = state.audit.slice(-499);
      state.audit.push({ requestId: cmd.requestId, hash, actor: "owner", action: cmd.action, id: "id" in cmd ? cmd.id : null, at });
      const tmp = this.file + "." + randomUUID() + ".tmp";
      const stream = await open(tmp, "wx", 0o600);
      try {
        try {
          await stream.writeFile(JSON.stringify(storeSchema.parse(state)));
          await stream.sync();
        } finally { await stream.close(); }
        await rename(tmp, this.file);
      } finally { await unlink(tmp).catch(() => undefined); }
      return todosSchema.parse(state);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
