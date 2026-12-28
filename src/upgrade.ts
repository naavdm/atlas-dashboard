import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { syncDirectory, writeJson } from "./files";
import { release } from "./shared/release";
import { storageFiles, type StorageStatus } from "./shared/storage";

// No store is opened, normalized, refreshed or repaired until these bytes
// have been flushed, checked and published. Preserve even malformed input.
// Assistant data, provider setup, local device state, temp files, permissions
// and earlier backups have independent lifetimes. Never copy them here.
const shelf = "upgrade-saves";
const stateFile = "atlas-release.json";
const stores = new Set([...storageFiles.map((name) => name + ".json"), "linked-update.json"]);
const workspace = /^(?:\.first-home-)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const digest = (raw: Buffer) => createHash("sha256").update(raw).digest("hex");
const versions = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})(?:-(beta|rc)\.(\d{1,5}))?$/;
const format = z
  .object({
    format: z.literal(1),
    version: z.string().regex(versions),
    receipt: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
  })
  .strict();
const sha = z.string().regex(/^[0-9a-f]{64}$/);
const files = z
  .array(z.object({ file: z.string().max(110), bytes: z.number().int().nonnegative(), sha256: sha }).strict())
  .max(8192);
const receiptSchema = z
  .object({
    format: z.literal(1),
    version: z.literal(release),
    captured: z.string().datetime(),
    files,
  })
  .strict();
type Inventory = Awaited<ReturnType<typeof inventory>>;
type Receipt = z.infer<typeof receiptSchema>;
function newer(saved: string) {
  function parts(value: string) {
    const [, a, b, c, phase, n] = versions.exec(value)!;
    return [+a, +b, +c, phase === "beta" ? 0 : phase === "rc" ? 1 : 2, Number(n ?? 0)];
  }
  const current = parts(release);
  return (
    (parts(saved)
      .map((part, i) => part - current[i])
      .find((v) => v !== 0) ?? 0) > 0
  );
}
async function inspect(file: string) {
  try {
    return await lstat(file, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}
function check(condition: unknown): asserts condition {
  if (!condition) throw Error("Unable to verify the upgrade copy.");
}
async function folder(dir: string) {
  const stat = await inspect(dir);
  check(
    stat?.isDirectory() &&
      (process.platform === "win32" ||
        (Number(stat.uid) === process.getuid?.() && (Number(stat.mode) & 0o077) === 0)),
  );
}
async function safeRead(file: string, limit: number, expected?: string) {
  const before = await inspect(file);
  check(before && before.isFile() && before.size <= limit);
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat({ bigint: true });
    check(
      info.isFile() &&
        info.ino === before.ino &&
        info.dev === before.dev &&
        info.size === before.size &&
        (!expected || expected === signature(info)),
    );
    const bytes = await handle.readFile();
    check(bytes.length === Number(info.size));
    return bytes;
  } finally {
    await handle.close();
  }
}
function signature(info: { ino: bigint; dev: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }) {
  return [info.ino, info.dev, info.size, info.mtimeNs, info.ctimeNs].join(":");
}
async function inventory(root: string, strict = false) {
  const rows: { file: string; bytes: number; stamp: string }[] = [];
  async function add(file: string) {
    const value = await inspect(join(root, file));
    check(value && value.isFile() && value.size <= 96 * 1024 * 1024 && rows.length < 8192);
    rows.push({ file, bytes: Number(value.size), stamp: signature(value) });
  }
  for (const name of (await readdir(root)).sort()) {
    if (name === "workspace.json" || name === "workspaces.json") await add(name);
    else if (workspace.test(name)) {
      const dir = join(root, name);
      check((await inspect(dir))?.isDirectory());
      for (const file of (await readdir(dir)).sort()) {
        if (stores.has(file)) await add(name + "/" + file);
        else if (strict) throw Error("Unexpected saved file.");
      }
    } else if (strict) throw Error("Unexpected saved directory.");
  }
  return rows;
}
// Verify by walking our own allowlist. Text in a manifest never becomes a path.
async function enumerated(root: string, rows: Inventory, copyTo?: string) {
  const list: Receipt["files"] = [];
  const outputs = new Set<string>();
  for (const { file, bytes, stamp } of rows) {
    const raw = await safeRead(join(root, file), bytes, stamp);
    if (copyTo) {
      if (file.includes("/")) {
        const directory = join(copyTo, file.split("/")[0]);
        if (!outputs.has(directory)) {
          await mkdir(directory, { mode: 0o700 });
          outputs.add(directory);
        }
      }
      await writeFile(join(copyTo, file), raw, { mode: 0o600, flag: "wx", flush: true });
    }
    list.push({ file, bytes, sha256: digest(raw) });
  }
  for (const path of outputs) await syncDirectory(path);
  if (copyTo) await syncDirectory(copyTo);
  return list;
}
const manifestLimit = 3 * 1024 * 1024;
async function checked(dir: string, expected?: string) {
  await folder(dir);
  const bytes = await safeRead(join(dir, "manifest.json"), manifestLimit);
  const receipt = digest(bytes);
  if (expected) check(receipt === expected);
  const meta = receiptSchema.parse(JSON.parse(bytes.toString("utf8")));
  const profile = join(dir, "profile");
  await folder(profile);
  const observed = await enumerated(profile, await inventory(profile, true));
  check(observed.length > 0 && JSON.stringify(observed) === JSON.stringify(meta.files));
  return { meta, receipt };
}
async function readState(root: string) {
  const file = join(root, stateFile);
  if (!(await inspect(file))) return;
  return format.parse(JSON.parse((await safeRead(file, 4096)).toString("utf8")));
}
async function publish(root: string, rows: Inventory) {
  const parent = join(root, shelf);
  if (!(await inspect(parent))) await mkdir(parent, { mode: 0o700 });
  await folder(parent);
  const destination = join(parent, release);
  let hash: string;
  if (await inspect(destination)) {
    // Power loss between the two publications. Only reuse a fully checked,
    // identical byte set. Never replace or merge an existing save point.
    const { meta, receipt } = await checked(destination);
    check(JSON.stringify(meta.files) === JSON.stringify(await enumerated(root, rows)));
    hash = receipt;
  } else {
    const wanted = rows.reduce((n, r) => n + r.bytes + 8192, manifestLimit);
    const space = await statfs(root).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOSYS" && e.code !== "ENOTSUP") throw e;
    });
    if (space && space.bsize > 0) check(space.bavail * space.bsize >= wanted);
    const stage = await mkdtemp(join(parent, ".preparing-"));
    try {
      const copy = join(stage, "profile");
      await mkdir(copy, { mode: 0o700 });
      const saved = await enumerated(root, rows, copy);
      const manifest = receiptSchema.parse({
        format: 1,
        version: release,
        captured: new Date().toISOString(),
        files: saved,
      });
      await writeJson(join(stage, "manifest.json"), manifest, manifestLimit);
      await syncDirectory(stage);
      hash = digest(Buffer.from(JSON.stringify(manifest)));
      await checked(stage, hash);
      check(JSON.stringify(await inventory(root)) === JSON.stringify(rows));
      await rename(stage, destination);
    } finally {
      // Only our unpublished staging directory. Never prune published points.
      await rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  }
  await syncDirectory(parent);
  await syncDirectory(root);
  return hash;
}
export class UpgradeBlocked extends Error {
  code = "ATLAS_UPGRADE";
  constructor() {
    super(
      "Atlas paused before opening your data. Close other copies, check free space, folder access and the installed version, then start again. Keep your original folder and upgrade-saves. See the recovery guide.",
    );
  }
}
// Invoked under the launcher's exclusive profile lock before startWorkspace,
// including startup recovery and replay of an interrupted cross-store edit.
export async function protectUpgrade(root: string) {
  try {
    const saved = await readState(root);
    if (saved?.version === release) return;
    if (saved && newer(saved.version)) throw Error("Newer profile");
    const rows = await inventory(root);
    const receipt = rows.length ? await publish(root, rows) : null;
    if (receipt) check(JSON.stringify(await inventory(root)) === JSON.stringify(rows));
    await writeJson(join(root, stateFile), { format: 1, version: release, receipt }, 4096);
    await syncDirectory(root);
  } catch {
    throw new UpgradeBlocked();
  }
}
// A separate on-demand check. No full rescan on normal startup or polling.
export async function inspectUpgrade(root: string): Promise<StorageStatus["upgrade"]> {
  try {
    const state = await readState(root);
    check(state && state.version === release);
    if (!state.receipt) return { version: release, status: "fresh" };
    const parent = join(root, shelf);
    await folder(parent);
    const { meta } = await checked(join(parent, release), state.receipt);
    return {
      version: release,
      status: "verified",
      captured: meta.captured,
      files: meta.files.length,
      bytes: meta.files.reduce((sum, row) => sum + row.bytes, 0),
    };
  } catch {
    return { version: release, status: "unavailable" };
  }
}
