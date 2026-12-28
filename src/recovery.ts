import { validMilestoneLinks } from "./shared/milestones";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { LocalError, readJson, syncDirectory, writeJson } from "./files";
import {
  identitySchema,
  pointSchema,
  type Identity,
  type Point,
  type Portable,
  type RecoverySources,
} from "./shared/recovery";
import { type Todos } from "./shared/todos";
import { verifyLinks, plannerLimit } from "./planner";
import { parseSavedLayouts } from "./layouts";
import { storeSchema as savedTodos } from "./todos";
import { savedSchema as savedDeadlines } from "./deadlines";
import { plannerSchema } from "./shared/planner";
import { recoveryConnections } from "./integrations";
import { recoveryCalendars } from "./calendars";
import { stageRecovery, type RecoveryStage } from "./recovery-stage";

import { storageFiles as stores } from "./shared/storage";
const manifest = z
  .object({
    version: z.literal(1),
    workspace: identitySchema,
    point: pointSchema,
    files: z
      .array(z.object({ name: z.enum(stores), hash: z.string().regex(/^[a-f0-9]{64}$/) }).strict())
      .min(1)
      .max(stores.length),
  })
  .strict();
type Manifest = z.infer<typeof manifest>;
const hash = (raw: Buffer) => createHash("sha256").update(raw).digest("hex");
async function file(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > 1024 * 1024 * 128) throw new LocalError(400, "Unexpected recovery file.");
  return readFile(path);
}
const invalid = () =>
  new LocalError(400, "This recovery point is incomplete or damaged. No data was changed.");
// Validate each hashed payload using the live storage contracts, even for
// Verify. A checksum alone cannot tell whether an older optional store opens.
function checkedFile(
  name: (typeof stores)[number],
  bytes: Buffer,
  original: string,
  next: string,
  sources: RecoverySources,
) {
  switch (name) {
    case "layouts": {
      if (bytes.length > 500000) throw invalid();
      const layout = parseSavedLayouts(bytes.toString("utf8"), original);
      if (!layout.revision) throw invalid();
      const data = Buffer.from(JSON.stringify({ ...layout, companyId: next }));
      if (data.length > 500000) throw invalid();
      return data;
    }
    case "planner":
      if (bytes.length > plannerLimit) throw invalid();
      plannerSchema.parse(JSON.parse(bytes.toString("utf8")));
      break;
    case "todos":
      if (bytes.length > 40_000_000) throw invalid();
      savedTodos.parse(JSON.parse(bytes.toString("utf8")));
      break;
    case "deadlines":
      if (bytes.length > 8_000_000) throw invalid();
      savedDeadlines.parse(JSON.parse(bytes.toString("utf8")));
      break;
    case "connections":
    case "calendars":
      try {
        return name === "connections"
          ? recoveryConnections(bytes, sources === "paused")
          : recoveryCalendars(bytes, sources === "paused");
      } catch {
        throw new LocalError(
          422,
          "File checksums matched, but saved " +
            (name === "connections" ? "connections" : "calendars") +
            " cannot be opened. Restore without saved sources to recover the rest.",
        );
      }
  }
  return bytes;
}
function verifyTasks(todos: Todos) {
  if (!validMilestoneLinks(todos))
    throw new LocalError(400, "Check milestone links and approvals in this archive.");
  // Task grouping can use a free-text label. Historical percentages and
  // accepted agent proofs require an actual project at import time.
  const projects = new Set(todos.projects?.map((p) => p.name));
  const ids = new Set(todos.projects?.map((p) => p.id));
  if (todos.checkIns?.some((r) => !ids.has(r.projectId) || Date.parse(r.at) > Date.now() + 60_000))
    throw new LocalError(400, "Check the projects and dates in the project check-ins.");
  if (todos.releases?.some((r) => !ids.has(r.projectId) || Date.parse(r.recorded.at) > Date.now() + 60_000))
    throw new LocalError(400, "Check the projects and snapshot dates in the release log.");
  if (
    todos.reports?.some((r) => !projects.has(r.project)) ||
    todos.history?.some((h) => !projects.has(h.name))
  )
    throw new LocalError(400, "Progress in this archive refers to an unavailable project.");
  if (todos.reports && new Set(todos.reports.map((r) => r.id)).size !== todos.reports.length)
    throw new LocalError(400, "A project report is repeated in this archive.");
  const map = new Map(todos.items.map((t) => [t.id, t.meta?.depends ?? []]));
  const done = new Set<string>(),
    seen = new Set<string>();
  const check = (id: string) => {
    if (done.has(id)) return;
    if (!map.has(id) || seen.has(id)) throw new LocalError(400, "Broken task dependency in backup.");
    seen.add(id);
    for (const child of map.get(id)!) check(child);
    seen.delete(id);
    done.add(id);
  };
  for (const key of map.keys()) check(key);
  const external = todos.items.flatMap((t) => (t.external ? [t.external.kind + ":" + t.external.key] : []));
  if (new Set(external).size !== external.length)
    throw new LocalError(400, "The file contains duplicate connected tasks.");
}
export class Recovery {
  private root: string;
  constructor(private data: string) {
    this.root = join(data, "recovery");
  }
  private async storage() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    if (!(await lstat(this.root)).isDirectory())
      throw new LocalError(503, "The recovery folder is unavailable.");
  }
  private async read(id: string) {
    const folder = join(this.root, id);
    if (!(await lstat(folder)).isDirectory()) throw invalid();
    const meta = await readJson<Manifest>(join(folder, "manifest.json"), manifest, 10000, () => {
      throw invalid();
    });
    if (
      meta.point.id !== id ||
      meta.point.name !== meta.workspace.name ||
      !meta.files.some((f) => f.name === "layouts") ||
      new Set(meta.files.map((f) => f.name)).size !== meta.files.length
    )
      throw invalid();
    return meta;
  }
  async list(family: string) {
    await this.storage();
    const points: Point[] = [];
    let damaged = 0;
    for (const folder of await readdir(this.root, { withFileTypes: true })) {
      if (!folder.isDirectory() || !z.string().uuid().safeParse(folder.name).success) continue;
      try {
        const { point, workspace } = await this.read(folder.name);
        if ((workspace.family ?? workspace.id) === family) points.push(point);
      } catch {
        damaged++;
      }
    }
    return { points: points.sort((a, b) => b.at.localeCompare(a.at)), damaged };
  }
  async make(workspace: Identity, label: string) {
    await this.storage();
    const base = join(this.data, workspace.id);
    const id = randomUUID(),
      temp = join(this.root, ".pending-" + id);
    return stageRecovery(async (stage) => {
      await stage.create(temp);
      const files: Manifest["files"] = [];
      let size = 0;
      for (const name of stores) {
        const filename = name + ".json";
        let bytes: Buffer;
        try {
          bytes = await file(join(base, filename));
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "ENOENT" && name !== "layouts") continue;
          throw e;
        }
        size += bytes.length;
        await writeFile(join(temp, filename), bytes, { flag: "wx", flush: true, mode: 0o600 });
        const checksum = hash(bytes);
        if (hash(await file(join(temp, filename))) !== checksum) throw invalid();
        files.push({ name, hash: checksum });
      }
      const point = { id, at: new Date().toISOString(), name: workspace.name, size, label };
      await writeJson(
        join(temp, "manifest.json"),
        manifest.parse({ workspace, point, version: 1, files }),
        10000,
      );
      await syncDirectory(temp);
      await rename(temp, join(this.root, id));
      stage.published();
      await syncDirectory(this.root);
      await syncDirectory(this.data);
      return point;
    });
  }
  async check(id: string, family: string, stage?: RecoveryStage, sources: RecoverySources = "paused") {
    try {
      await this.storage();
      const info = await this.read(id);
      if ((info.workspace.family ?? info.workspace.id) !== family) throw invalid();
      const next = { ...info.workspace, id: randomUUID(), family };
      const dest = join(this.data, next.id);
      if (stage) await stage.create(dest);
      let total = 0,
        excluded = false;
      for (const row of info.files) {
        const optional = row.name === "connections" || row.name === "calendars";
        if (optional && stage && sources === "exclude") {
          // No bytes from omitted stores are read, copied or trusted. Every
          // retained file still requires its own hash and schema check.
          excluded = true;
          continue;
        }
        const path = row.name + ".json";
        const bytes = await file(join(this.root, id, path));
        if (hash(bytes) !== row.hash) throw invalid();
        total += bytes.length;
        const copy = checkedFile(row.name, bytes, info.workspace.id, next.id, sources);
        if (stage) await writeFile(join(dest, path), copy, { flag: "wx", flush: true, mode: 0o600 });
      }
      if (!excluded && total !== info.point.size) throw invalid();
      if (stage) {
        await syncDirectory(dest);
        await syncDirectory(this.data);
      }
      return { workspace: next, original: info.workspace.id, point: info.point };
    } catch (e) {
      if (e instanceof LocalError && (e.status === 503 || e.status === 422)) throw e;
      if ((e as NodeJS.ErrnoException).code === "ENOSPC")
        throw new LocalError(503, "Free up space to restore your backup.");
      throw invalid();
    }
  }
  async prepare(archive: Portable, stage: RecoveryStage) {
    verifyLinks(archive.planner);
    verifyTasks(archive.todos);
    const goals = new Set(archive.planner.goals.map(({ data }) => data.id));
    if (archive.todos.items.some((t) => t.meta?.goal && !goals.has(t.meta.goal)))
      throw new LocalError(400, "A task in this archive refers to an unavailable goal.");
    if (
      archive.planner.goals.some(
        ({ data: g }) => g.source === "project" && !archive.todos.projects?.some((p) => p.name === g.project),
      )
    )
      throw new LocalError(400, "A goal in this archive refers to an unavailable project.");
    const ids = new Set(archive.deadlines.items.map((t) => t.id));
    if (
      ids.size !== archive.deadlines.items.length ||
      (archive.deadlines.selectedId && !ids.has(archive.deadlines.selectedId))
    )
      throw new LocalError(400, "Check the deadline selection in this backup.");
    const id = randomUUID(),
      at = new Date().toISOString();
    const workspace = identitySchema.parse({
      name: archive.name,
      id,
      issuePrefix: "LOCAL",
      createdAt: at,
      actor: "owner",
      action: "workspace.created",
    });
    const dir = join(this.data, id);
    await stage.create(dir);
    await writeJson(
      join(dir, "layouts.json"),
      {
        version: 1,
        companyId: id,
        revision: 1,
        preferences: archive.home,
        audit: [{ actor: "owner", action: "home.layouts.updated", revision: 1, at }],
      },
      500000,
    );
    // Portable transfers never include connections. Keep GitLab evidence as
    // history only until a reader and its milestone are explicitly selected.
    const projects = archive.todos.projects?.map((project) => {
      const proof = project.tracking?.github;
      if (!proof?.gitlab) return project;
      return {
        ...project,
        tracking: { ...project.tracking, github: { ...proof, gitlab: { ...proof.gitlab, paused: true } } },
      };
    });
    await writeJson(join(dir, "todos.json"), { ...archive.todos, projects, version: 1, audit: [] }, 40000000);
    await writeJson(join(dir, "planner.json"), archive.planner, plannerLimit);
    await writeJson(join(dir, "deadlines.json"), { ...archive.deadlines, removed: [], audit: [] }, 8000000);
    await syncDirectory(dir);
    await syncDirectory(this.data);
    return workspace;
  }
}
