import { lstat, mkdir, readdir, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { LocalError, syncDirectory } from "./files";
import { storageFiles } from "./shared/storage";

const known = new Set([...storageFiles, "manifest"].map((name) => name + ".json"));

// Only a freshly created directory from this operation is eligible for
// rollback. Never enumerate or delete old workspaces, successful snapshots,
// other processes' staging folders or unexpected contents.
export class RecoveryStage {
  private folder?: { path: string; dev: number; ino: number };
  async create(path: string) {
    if (this.folder) throw Error("A recovery operation is already in progress.");
    await mkdir(path, { mode: 0o700 });
    const { dev, ino } = await lstat(path);
    this.folder = { path, dev, ino };
  }
  published() {
    this.folder = undefined;
  }
  async rollback() {
    if (!this.folder) return;
    const { path, dev, ino } = this.folder;
    try {
      const current = await lstat(path);
      if (!current.isDirectory() || dev !== current.dev || ino !== current.ino) throw Error();
      const names = await readdir(path, { withFileTypes: true });
      if (names.some((n) => !n.isFile() || !known.has(n.name))) throw Error();
      for (const n of names) await unlink(join(path, n.name));
      await rmdir(path);
      await syncDirectory(join(path, ".."));
    } catch {
      throw new LocalError(
        503,
        "Couldn’t remove a partial copy. Check free space and review the private data folder before trying again.",
      );
    }
  }
}

export async function stageRecovery<T>(operation: (stage: RecoveryStage) => Promise<T>): Promise<T> {
  const stage = new RecoveryStage();
  try {
    return await operation(stage);
  } catch (error) {
    await stage.rollback();
    throw error;
  }
}
