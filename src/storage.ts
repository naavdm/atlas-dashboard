import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { storageFiles, type StorageStatus } from "./shared/storage";

// Only inspect paths chosen by Atlas. Do not follow files, disclose absolute
// locations, enumerate a home directory or change an owner's permissions.
async function describe(path: string, directory = false) {
  try {
    const entry = await lstat(path);
    if (directory ? !entry.isDirectory() : !entry.isFile()) return { bytes: 0, access: "review" as const };
    const bytes = directory ? 0 : entry.size;
    if (process.platform === "win32") return { bytes, access: "system" as const };
    const expected = directory ? 0o700 : 0o600;
    const restricted = process.getuid?.() === entry.uid && (entry.mode & 0o777) === expected;
    return { bytes, access: restricted ? ("private" as const) : ("review" as const) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    return { bytes: 0, access: "unavailable" as const };
  }
}
export async function inspectStorage(root: string, id: string, desktop: boolean): Promise<StorageStatus> {
  const dir = join(root, id);
  const location =
    process.env.ATLAS_PREVIEW === "1"
      ? "preview"
      : !desktop
        ? "linux"
        : process.platform === "win32"
          ? "windows"
          : "desktop";
  const parent = await describe(root, true);
  const folder = await describe(dir, true);
  const access =
    !parent || !folder ? "unavailable" : parent.access === "private" ? folder.access : parent.access;
  const files: StorageStatus["files"] = [];
  if ((await lstat(dir).catch(() => null))?.isDirectory())
    for (const name of storageFiles) {
      const value = await describe(join(dir, name + ".json"));
      if (value) files.push({ name, ...value });
    }
  return { location, access, files };
}
