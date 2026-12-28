import { randomUUID } from "node:crypto";
import { lstat, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LocalError, syncDirectory } from "./files";
import { HomeLayouts } from "./layouts";
import { identitySchema, type Identity, type StartupInfo } from "./shared/recovery";
import type { Recovery } from "./recovery";

// A damaged pointer or an interrupted linked edit must never turn an existing
// installation into a fresh setup. Never infer the active owner from a directory.
type Index = Buffer | null;
export async function readIndex(root: string): Promise<Index> {
  const file = join(root, "workspace.json");
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 65536) throw Error();
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new LocalError(503, "Check access to the saved workspace folder.");
  }
}
// A first run has no earlier workspace to return to if it loses power.
// Keep the new, empty starter out of the workspace namespace until an
// authoritative identity exists. Never discover an owner from a directory.
export function pendingHome(root: string, id: string) {
  return join(root, ".first-home-" + id);
}

class OpeningBlocked extends Error {}
export async function finishHome(root: string, owner: Identity, activating = false) {
  const { id } = owner;
  const dir = join(root, id);
  const existing = await lstat(dir).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (existing) {
    if (activating || !existing.isDirectory()) throw Error("Invalid workspace folder");
    return;
  }
  // Recover only the starter named by the already validated active index.
  // Never move another workspace, an import, or an unexpected file.
  const path = pendingHome(root, id);
  if (!(await lstat(path)).isDirectory()) throw Error("Missing first Home");
  const names = await readdir(path, { withFileTypes: true });
  if (names.length !== 1 || names[0].name !== "layouts.json" || !names[0].isFile())
    throw Error("Unexpected first Home data");
  const first = await new HomeLayouts(join(path, "layouts.json"), id).get();
  if (first.revision !== 1) throw Error("Invalid initial layout");
  try {
    await syncDirectory(root);
    await rename(path, dir);
    await syncDirectory(root);
  } catch {
    throw new OpeningBlocked();
  }
}

async function hasWorkspaces(root: string) {
  const files = await readdir(root, { withFileTypes: true });
  return files.some(
    (f) =>
      f.name === "workspaces.json" ||
      f.name === "recovery" ||
      (f.isDirectory() && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(f.name)),
  );
}
export class StartupProblem {
  readonly challenge = randomUUID();
  constructor(
    private readonly root: string,
    private readonly index: Index | undefined,
    readonly identity?: Identity,
    readonly opening = false,
  ) {}
  get family() {
    return this.identity?.family ?? this.identity?.id;
  }
  async info(recovery: Recovery): Promise<StartupInfo> {
    if (this.opening) return { state: "opening", challenge: this.challenge, points: [], damaged: 0 };
    const list = this.family
      ? await recovery.list(this.family).catch(() => ({ points: [], damaged: 1 }))
      : { points: [], damaged: 0 };
    return {
      challenge: this.challenge,
      state: this.index === undefined ? "locked" : this.identity ? "records" : "index",
      ...list,
    };
  }
  async changed() {
    if (this.index === undefined)
      throw new LocalError(503, "The workspace folder is locked. Check access and try again.");
    const current = await readIndex(this.root);
    if (this.index ? !current || !current.equals(this.index) : current !== null)
      throw new LocalError(409, "The workspace index changed. Check again before restoring.");
  }
  async preserve() {
    await this.changed();
    // Leave every original store, including any interrupted-update journal,
    // where it was. Preserve even a malformed index as opaque bytes.
    if (this.index)
      await writeFile(join(this.root, "workspace-before-recovery-" + randomUUID() + ".saved"), this.index, {
        mode: 0o600,
        flag: "wx",
        flush: true,
      });
  }
}
export async function startWorkspace<T>(root: string, load: (workspace: Identity) => Promise<T>) {
  let index: Index | undefined;
  let workspace: Identity | undefined;
  try {
    index = await readIndex(root);
    if (!index) {
      if (!(await hasWorkspaces(root))) return { active: null, problem: null };
    } else {
      workspace = identitySchema.parse(JSON.parse(index.toString("utf8")));
      await finishHome(root, workspace);
      return { active: await load(workspace), problem: null };
    }
  } catch (error) {
    // Do not leak local filenames, record contents or parse failures to the UI.
    if (error instanceof OpeningBlocked)
      return { active: null, problem: new StartupProblem(root, index, workspace, true) };
  }
  return { active: null, problem: new StartupProblem(root, index, workspace) };
}
