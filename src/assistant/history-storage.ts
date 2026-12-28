import { randomUUID } from "node:crypto";
import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { LocalError, readJson, digest, syncDirectory } from "../files";
import type { Todos } from "../shared/todos";
import { activeJob, book, type Book } from "./contracts";
import {
  counts,
  eligible,
  historyFile,
  historyLimit,
  type Destinations,
  type HistoryFile,
} from "./history-file";
const version = z.int().nonnegative();
const invalid = () => new LocalError(400, "Check the history file, private content and image references.");
const stale = () =>
  new LocalError(409, "The workspace changed. Review the current history and projects before trying again.");
const smaller = () => new LocalError(413, "History exceeds 64 MB. Back up one project at a time.");
const backup = z.strictObject({ revision: version, project: z.string().max(64).nullable() });
const restore = z.strictObject({
  revision: version,
  id: z.uuid(),
  workspace: z.uuid(),
  confirm: z.literal("restore"),
  history: historyFile,
});
export type RestoreRequest = z.infer<typeof restore>;

export function destinations(b: Book, todos: Todos, call: string): Destinations {
  const used = new Set([...b.lines, ...b.visuals].map((x) => x.project));
  const names = new Map((todos.projects ?? []).map((p) => [p.id ?? "name:" + p.name, p.name]));
  const ids = new Set(["", ...names.keys(), ...used]);
  return {
    revision: b.revision,
    busy: !!call || b.jobs.some(activeJob),
    sharing: b.settings.share,
    targets: [...ids].map((project) => ({
      project,
      name: names.get(project) ?? null,
      used: used.has(project),
    })),
  };
}
export function readyToCopy(d: Destinations, revision: number, restoring: boolean) {
  if (d.revision !== revision) throw stale();
  if (d.busy) throw new LocalError(409, "End the call and settle open agent work first.");
  if (restoring && d.sharing)
    throw new LocalError(409, "Switch off model context sharing and save before restoring private history.");
}
function path(dir: string, id: string) {
  return join(dir, "assistant-" + id + ".png.json");
}
export async function exportHistory(
  input: unknown,
  b: Book,
  d: Destinations,
  dir: string,
  png: (data: string) => void,
) {
  const request = backup.safeParse(input);
  if (!request.success) throw invalid();
  readyToCopy(d, request.data.revision, false);
  const scope = request.data.project;
  const topics = d.targets
    .filter((t) => t.used && (scope === null || t.project === scope))
    .map(({ project, name }) => ({ project, name }));
  if (!topics.length) throw new LocalError(409, "No saved history here yet.");
  const lines = b.lines.filter((l) => scope === null || scope === l.project),
    visuals = b.visuals.filter((v) => scope === null || scope === v.project);
  const result: HistoryFile = {
    format: "atlas-history/1",
    saved: Date.now(),
    topics,
    lines,
    visuals,
    images: [],
  };
  let size = Buffer.byteLength(JSON.stringify(result));
  for (const asset of visuals) {
    if (asset.kind !== "image") continue;
    const data = await readJson(path(dir, asset.id), z.string(), 3600000, () => "");
    if (!data)
      throw new LocalError(409, "An original image is missing. Check the visual library before exporting.");
    png(data);
    size += data.length + 96;
    if (size > historyLimit - 2048) throw smaller();
    result.images.push({ id: asset.id, data });
  }
  if (!historyFile.safeParse(result).success) throw invalid();
  return result;
}
type Context = {
  dir: string;
  workspace: string;
  check: () => Promise<Destinations>;
  save: () => Promise<void>;
  read: () => Promise<Book>;
  png: (data: string) => void;
};
// Preserve each journal's existing speech order even across clock adjustments.
function merge<T extends { at: number }>(current: T[], incoming: T[]) {
  const result: T[] = [];
  let i = 0;
  for (const entry of incoming) {
    while (i < current.length && current[i].at <= entry.at) result.push(current[i++]);
    result.push(entry);
  }
  return result.concat(current.slice(i));
}
export async function restoreHistory(input: unknown, b: Book, host: Context) {
  const parsed = restore.safeParse(input);
  if (!parsed.success) throw invalid();
  const { history: h, id, workspace, revision } = parsed.data;
  if (workspace !== host.workspace) throw stale();
  const hash = digest(["history-restore", workspace, revision, h]);
  const receipt = b.receipts.find((r) => r.id === id);
  if (receipt) {
    if (receipt.hash !== hash) throw stale();
    return { id, replay: true, counts: counts(h) };
  }
  const verify = async () => {
    const d = await host.check();
    readyToCopy(d, revision, true);
    for (const t of h.topics) if (eligible(t, d.targets)) throw stale();
  };
  await verify();
  const lineIds = new Set(b.lines.map((l) => l.id)),
    visualIds = new Set(b.visuals.map((v) => v.id));
  if (h.lines.some((l) => lineIds.has(l.id)) || h.visuals.some((v) => visualIds.has(v.id))) throw stale();
  for (const picture of h.images) host.png(picture.data);
  // Restore into unused project histories. New private image paths cannot
  // clobber old files or inherit their access. Decisions keep their line IDs.
  const ids = new Map(h.images.map((i) => [i.id, randomUUID()]));
  const map = (k: string) => ids.get(k) ?? k;
  const candidate: Book = {
    ...b,
    lines: merge(
      b.lines,
      h.lines.map((l) => {
        if (!l.frame) return l;
        const f = l.frame;
        return {
          ...l,
          frame: { ...f, asset: map(f.asset), ...(f.compare ? { compare: map(f.compare) } : {}) },
        };
      }),
    ),
    visuals: merge(
      b.visuals,
      h.visuals.map((v) => ({ ...v, id: map(v.id) })),
    ),
    receipts: [...b.receipts, { id, hash, at: Date.now() }].slice(-2000),
  };
  if (!book.safeParse(candidate).success || Buffer.byteLength(JSON.stringify(candidate)) > 24 * 1024 * 1024)
    throw new LocalError(413, "This selection exceeds the available journal space.");
  const added: string[] = [];
  let publishing = false;
  try {
    for (const { id: old, data } of h.images) {
      const next = map(old);
      const stream = await open(path(host.dir, next), "wx", 0o600);
      added.push(next);
      try {
        await stream.writeFile(JSON.stringify(data));
        await stream.sync();
      } finally {
        await stream.close();
      }
    }
    if (added.length) await syncDirectory(host.dir);
    await verify();
    Object.assign(b, candidate);
    publishing = true;
    await host.save();
  } catch (error) {
    // If the directory sync failed after a successful journal rename, those
    // pictures are already live. Only roll back a confirmed unpublished batch.
    const current = publishing ? await host.read() : undefined;
    const live = new Set(current?.visuals.map((v) => v.id));
    for (const asset of added) if (!live.has(asset)) await unlink(path(host.dir, asset));
    if (error instanceof LocalError) throw error;
    throw new LocalError(
      503,
      "Couldn’t confirm the restore. Check disk space and saved history before retrying.",
    );
  }
  return { id, replay: false, counts: counts(h) };
}
