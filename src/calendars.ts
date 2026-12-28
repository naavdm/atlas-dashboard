import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { Worker } from "node:worker_threads";
import { z } from "zod";
import {
  calendarLimit,
  calendarFailures,
  calendarSchema,
  maxCalendarBytes,
  refreshMs,
  type CalendarCommand,
  type CalendarEvent,
  type CalendarFailure,
} from "./shared/calendar";
import { credentialText } from "./shared/credential-text";
import { downloadFeed, feedUrl, FeedFailure } from "./calendar-feed";

export class CalendarError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly reason?: CalendarFailure,
    readonly retryAt?: number,
  ) {
    super(message);
  }
}
function subscriptionError(reason: CalendarFailure, retryAt?: number) {
  const wait = retryAt ? " Try again after " + new Date(retryAt).toUTCString() + "." : "";
  return new CalendarError(retryAt ? 429 : 422, calendarFailures[reason] + wait, reason, retryAt);
}
const entry = calendarSchema.extend({ source: z.string().max(maxCalendarBytes) });
const store = z.object({
  version: z.literal(1),
  calendars: z.array(entry).max(calendarLimit),
  audit: z
    .array(
      z.object({
        actor: z.literal("owner"),
        id: z.string().uuid(),
        action: z.enum(["add", "remove", "edit", "refresh", "replace"]),
        at: z.number(),
        failed: z.literal(true).optional(),
      }),
    )
    .max(100),
});
type Store = z.infer<typeof store>;

export function recoveryCalendars(bytes: Buffer, pause: boolean) {
  const data = store.parse(JSON.parse(bytes.toString("utf8")));
  if (!pause) return bytes;
  // Imported files can expand locally. Hide subscriptions so the normal
  // calendar refresher cannot contact an old endpoint without a new choice.
  for (const row of data.calendars) if (row.provider !== "file") row.visible = false;
  return Buffer.from(JSON.stringify(data));
}

// Keep large or pathological recurrence rules off the desktop's main thread.
function parse(text: string, now: number) {
  if (Buffer.byteLength(text) > maxCalendarBytes)
    throw new CalendarError(413, "Calendars must be 2 MB or smaller.", "large");
  return new Promise<CalendarEvent[]>((resolve, reject) => {
    const worker = new Worker(new URL("./calendar-worker.mjs", import.meta.url), {
      execArgv: [],
      workerData: { text, now },
      resourceLimits: { maxOldGenerationSizeMb: 96 },
      env: {},
    });
    const fail = () => reject(new CalendarError(400, calendarFailures.format, "format"));
    const timer = setTimeout(() => {
      fail();
      void worker.terminate();
    }, 5000);
    worker.once("message", (result) => {
      if (Array.isArray(result)) return resolve(result);
      if (result === "unsupported-series")
        return reject(new CalendarError(400, calendarFailures.series, "series"));
      fail();
    });
    worker.once("error", fail);
    worker.once("exit", () => {
      clearTimeout(timer);
      fail();
    });
  });
}

export class Calendars {
  private queue: Promise<unknown> = Promise.resolve();
  // Persist retry times only for accepted subscriptions. Suppress repeated
  // submissions of rejected/removed links in this running service without
  // writing them to disk or replacing a working calendar's details.
  private waits = new Map<string, number>();
  private waitFor(source: string, retryAt?: number) {
    const key = createHash("sha256").update(source).digest("hex");
    const now = Date.now();
    for (const [hash, at] of this.waits) if (at <= now) this.waits.delete(hash);
    if (retryAt && retryAt > now) {
      this.waits.set(key, Math.max(retryAt, this.waits.get(key) ?? 0));
      if (this.waits.size > 32) this.waits.delete(this.waits.keys().next().value!);
    }
    return this.waits.get(key);
  }
  constructor(
    private file: string,
    private download = downloadFeed,
  ) {}
  private async read(): Promise<Store> {
    try {
      const data = store.parse(JSON.parse(await readFile(this.file, "utf8")));
      // Older versions only recorded the true import in the bounded audit.
      // An unknown import time is safer than trusting the last expansion.
      for (const row of data.calendars) {
        if (row.provider === "file" && row.importedAt === undefined) {
          row.importedAt =
            [...data.audit]
              .reverse()
              .find((e) => e.id === row.id && (e.action === "add" || e.action === "replace"))?.at ?? null;
        }
      }
      return data;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, calendars: [], audit: [] };
      throw new CalendarError(503, "Couldn’t read saved calendars. Check your workspace folder.");
    }
  }
  // Subscription URLs and original file contents never go back to the renderer.
  private view(data: Store) {
    return data.calendars.map((c) => calendarSchema.parse(c));
  }
  async log() {
    return (await this.read()).audit.map((e) => ({
      area: "calendar",
      action: {
        add: "Added calendar",
        edit: "Edited calendar",
        remove: "Removed calendar",
        refresh: e.failed ? "Calendar refresh delayed" : "Refreshed calendar",
        replace: "Updated calendar source",
      }[e.action],
      at: e.at,
    }));
  }
  async get() {
    return this.view(await this.read());
  }
  private async load(source: string, file: boolean, now: number) {
    if (file) return parse(source, now);
    const waiting = this.waitFor(source);
    if (waiting) throw subscriptionError("limited", waiting);
    let text: string;
    try {
      text = await this.download(source);
    } catch (error) {
      if (!(error instanceof FeedFailure)) throw subscriptionError("offline");
      if (error.retryAt) this.waitFor(source, error.retryAt);
      throw subscriptionError(error.reason, error.retryAt);
    }
    return parse(text, now);
  }
  command(cmd: CalendarCommand) {
    const run = this.queue.then(async () => {
      const data = await this.read();
      const now = Date.now();
      const id = cmd.action === "add" ? randomUUID() : cmd.id;
      const current = data.calendars.find((c) => c.id === id);
      if (current?.retryAt) this.waitFor(current.source, current.retryAt);
      if (cmd.action !== "add") {
        if (cmd.action === "refresh" && !cmd.force && cmd.expectedRevision !== undefined &&
            (!current || (current.revision ?? 0) !== cmd.expectedRevision))
          return this.view(data);
        if (!current) throw new CalendarError(404, "Calendar removed. Reload to see the current list.");
        if (
          cmd.expectedRevision !== undefined &&
          cmd.expectedRevision !== (current.revision ?? 0)
        )
          throw new CalendarError(
            409,
            "This calendar changed in another window. Reload and review it before saving.",
          );
      }
      if (
        "name" in cmd && cmd.name !== current?.name &&
        (credentialText(cmd.name) || /(?:https?|webcal):\/\//i.test(cmd.name))
      ) throw new CalendarError(400, "Use a short calendar name without a link or sign-in details.");
      if (cmd.action === "add" || cmd.action === "replace") {
        if (cmd.action === "add" && data.calendars.length >= calendarLimit)
          throw new CalendarError(409, "Remove a calendar before adding another.");
        if (cmd.action === "replace" && current?.provider !== cmd.provider)
          throw new CalendarError(409, "Update this calendar with the same type of source.");
        const file = cmd.provider === "file";
        let source = cmd.source;
        if (!file) {
          try {
            source = feedUrl(source).href;
          } catch {
            throw new CalendarError(400, "Use an HTTPS or webcal subscription link.");
          }
          if (current?.source === source) {
            const waiting = this.waitFor(source);
            if (waiting) throw subscriptionError(current.failure ?? "limited", waiting);
            throw new CalendarError(409, "This link is already in use. Refresh the calendar or enter a new link.");
          }
        }
        if (data.calendars.some((c) => c.id !== id && c.source === source))
          throw new CalendarError(409, "This calendar is already connected.");
        const events = await this.load(source, file, now);
        // Download and parse fully before replacing a usable snapshot. Neither
        // source text nor its previous value is returned in a calendar view.
        const entry = {
          id,
          name: cmd.name,
          color: cmd.color,
          provider: cmd.provider,
          source,
          visible: current?.visible ?? true,
          ...(file ? { importedAt: now } : {}),
          revision: current ? (current.revision ?? 0) + 1 : 0,
          checked: now,
          refreshed: now,
          failed: false,
          events,
        };
        if (current) {
          Object.assign(current, entry);
          delete current.failure;
          delete current.retryAt;
        } else data.calendars.push(entry);
      } else if (current) {
        if (cmd.action === "remove") data.calendars = data.calendars.filter((c) => c !== current);
        if (cmd.action === "edit")
          Object.assign(current, {
            name: cmd.name,
            color: cmd.color,
            visible: cmd.visible,
            revision: (current.revision ?? 0) + 1,
          });
        if (cmd.action === "refresh") {
          const file = current.provider === "file";
          // A manual refresh or another open window cannot override a provider's wait.
          if ((current.retryAt ?? 0) > now) return this.view(data);
          if (!cmd.force && (!current.visible || now - current.checked < (file ? 86400000 : refreshMs)))
            return this.view(data);
          try {
            current.events = await this.load(current.source, file, now);
            current.refreshed = now;
            current.failed = false;
            delete current.failure;
            delete current.retryAt;
          } catch (error) {
            current.failed = true;
            if (error instanceof CalendarError && error.reason) current.failure = error.reason;
            else delete current.failure;
            if (error instanceof CalendarError && error.retryAt) current.retryAt = error.retryAt;
            else delete current.retryAt;
          }
          current.checked = now;
        }
      }
      data.audit = data.audit.slice(-99);
      data.audit.push({
        actor: "owner", action: cmd.action, id, at: now,
        ...(cmd.action === "refresh" && current?.failed ? { failed: true as const } : {}),
      });
      const tmp = this.file + "." + randomUUID() + ".tmp";
      try {
        await writeFile(tmp, JSON.stringify(store.parse(data)), { mode: 0o600, flag: "wx", flush: true });
        await rename(tmp, this.file);
      } finally {
        await unlink(tmp).catch(() => {});
      }
      return this.view(data);
    });
    this.queue = run.catch(() => {});
    return run;
  }
}
