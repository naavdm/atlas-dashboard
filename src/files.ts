import { randomUUID, createHash } from "node:crypto";
import { open, readFile, rename, stat, unlink } from "node:fs/promises";
import type { ZodType } from "zod";

export class LocalError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Process-local stamps for stores that publish by renaming a new file.
// A token identifies this exact file on this open of the workspace. It
// never survives a server restart, restore or switch back to another store.
export class FileWatch {
  private readonly origin = randomUUID();
  private async identify(file: string) {
    try {
      const info = await stat(file, { bigint: true });
      if (!info.isFile()) throw new Error("Invalid store");
      return digest([
        this.origin,
        file,
        String(info.dev),
        String(info.ino),
        String(info.ctimeNs),
        String(info.mtimeNs),
        String(info.size),
      ]);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return digest([this.origin, file, "empty"]);
      throw new LocalError(503, "Unable to check saved data. Check your workspace or restore a backup.");
    }
  }
  async read<T>(file: string, known: string, load: () => Promise<T>) {
    const stamp = await this.identify(file);
    if (stamp === known) return { stamp, unchanged: true as const };
    const snapshot = await load();
    // If a concurrent rename occurred, the read remains a valid snapshot
    // but no later request may reuse it without a fresh check.
    return { snapshot, stamp: stamp === (await this.identify(file)) ? stamp : "" };
  }
}

// On Linux, syncing a file alone does not publish the directory entry
// durably. Linked transactions need a barrier between each rename phase.
// Some virtual or network filesystems cannot sync directories. Keep their
// existing file-flush and atomic rename behavior, without masking I/O errors.
export async function syncDirectory(dir: string) {
  if (process.platform !== "linux") return;
  try {
    const handle = await open(dir, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EINVAL" || code === "ENOTSUP" || code === "EOPNOTSUPP" || code === "ENOSYS") return;
    throw new LocalError(
      503,
      "Unable to confirm storage. Check disk space and reload before making further changes.",
    );
  }
}

export class Queue {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(action: () => Promise<T>) {
    const result = this.tail.then(action);
    this.tail = result.catch(() => undefined);
    return result;
  }
}

export async function readJson<T>(
  file: string,
  schema: ZodType<T>,
  limit: number,
  empty: () => T,
): Promise<T> {
  try {
    if ((await stat(file)).size > limit) throw Error();
    return schema.parse(JSON.parse(await readFile(file, "utf8")));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return empty();
    throw new LocalError(503, "Unable to read saved data. Check your workspace or restore a backup.");
  }
}

export async function writeJson(file: string, data: unknown, limit: number) {
  const serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized) > limit)
    throw new LocalError(413, "Storage limit reached. Back up your work before removing old items.");
  const tmp = file + "." + randomUUID() + ".tmp";
  const stream = await open(tmp, "wx", 0o600);
  try {
    try {
      await stream.writeFile(serialized);
      await stream.sync();
    } finally {
      await stream.close();
    }
    await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
}
