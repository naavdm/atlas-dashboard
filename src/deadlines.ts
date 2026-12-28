import { createHash, randomUUID } from "node:crypto";
import { readFile, open, rename, mkdir, stat, unlink } from "node:fs/promises";
import { dirname } from "node:path";

import { z } from "zod";
import {
  homeDeadlineSchema,
  homeDeadlinesSchema,
  type HomeDeadlineCommand,
  type HomeDeadlinesState,
} from "@shared/atlas-home";

export const savedSchema = homeDeadlinesSchema
  .extend({
    removed: z.array(homeDeadlineSchema).max(10000),
    audit: z
      .array(
        z.object({
          requestId: z.string().uuid(),
          hash: z.string(),
          actor: z.literal("owner"),
          action: z.enum(["create", "select", "remove"]),
          at: z.string().datetime(),
          id: z.string().uuid().nullable(),
        }),
      )
      .max(10000),
  })
  .superRefine((value, ctx) => {
    const ids = [...value.items, ...value.removed].map((item) => item.id);
    if (
      new Set(ids).size !== ids.length ||
      (value.selectedId && !value.items.some((item) => item.id === value.selectedId))
    )
      ctx.addIssue({ code: "custom", message: "Invalid saved deadline references" });
  });
export class DeadlineError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export class HomeDeadlines {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly path: string) {}
  private async read() {
    try {
      if ((await stat(this.path)).size > 8_000_000) throw new Error("Too large");
      return savedSchema.parse(JSON.parse(await readFile(this.path, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        return savedSchema.parse({
          version: 1,
          revision: 0,
          selectedId: null,
          items: [],
          removed: [],
          audit: [],
        });
      throw new DeadlineError(
        503,
        "Saved deadlines could not be read. Please try again; nothing was changed.",
      );
    }
  }
  async log() {
    const state = await this.read();
    const names = new Map(state.items.map((t) => [t.id, t.title]));
    return state.audit.slice(-500).map((e) => ({
      area: "calendar",
      action: { create: "Added deadline", select: "Selected deadline", remove: "Removed deadline" }[e.action],
      at: Date.parse(e.at),
      target: e.id ? names.get(e.id) : undefined,
    }));
  }
  async get(): Promise<HomeDeadlinesState> {
    return homeDeadlinesSchema.parse(await this.read());
  }
  command(command: HomeDeadlineCommand): Promise<HomeDeadlinesState> {
    const run = this.queue.then(async () => {
      const state = await this.read();
      const hash = createHash("sha256").update(JSON.stringify(command)).digest("hex");
      const previous = state.audit.find((row) => row.requestId === command.requestId);
      if (previous) {
        if (previous.hash !== hash)
          throw new DeadlineError(409, "This request was already used for a different change.");
        return homeDeadlinesSchema.parse(state);
      }
      if (state.revision !== command.expectedRevision)
        throw new DeadlineError(
          409,
          "Deadlines changed in another window. The list has refreshed; try again.",
        );
      if (state.audit.length >= 10000)
        throw new DeadlineError(
          409,
          "Deadline history is full. Your saved deadlines are safe; archive your data before starting a new workspace.",
        );
      if (command.action === "create") {
        if (state.items.length >= 100)
          throw new DeadlineError(409, "You can keep up to 100 deadlines. Remove one before adding another.");
        if ([...state.items, ...state.removed].some((row) => row.id === command.id))
          throw new DeadlineError(409, "That deadline already exists.");
        state.items.push({
          id: command.id,
          title: command.title,
          dueDate: command.dueDate,
          createdAt: new Date().toISOString(),
        });
        state.selectedId = command.id;
      } else if (command.action === "select") {
        if (command.id && !state.items.some((row) => row.id === command.id))
          throw new DeadlineError(404, "That deadline no longer exists.");
        state.selectedId = command.id;
      } else {
        const item = state.items.find((row) => row.id === command.id);
        if (!item) throw new DeadlineError(404, "That deadline no longer exists.");
        state.removed.push(item);
        state.items = state.items.filter((row) => row.id !== command.id);
        if (state.selectedId === command.id) state.selectedId = null;
      }
      state.revision++;
      state.audit.push({
        requestId: command.requestId,
        hash,
        actor: "owner",
        action: command.action,
        id: command.id,
        at: new Date().toISOString(),
      });
      savedSchema.parse(state);
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
      const temporary = `${this.path}.${randomUUID()}.tmp`;
      try {
        const file = await open(temporary, "wx", 0o600);
        try {
          await file.writeFile(JSON.stringify(state) + "\n");
          await file.sync();
        } finally {
          await file.close();
        }
        await rename(temporary, this.path);
      } finally {
        await unlink(temporary).catch(() => undefined);
      }
      return homeDeadlinesSchema.parse(state);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
