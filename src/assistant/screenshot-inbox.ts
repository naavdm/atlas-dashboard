import { randomUUID } from "node:crypto";
import { constants, watch, type FSWatcher } from "node:fs";
import { mkdir, open, opendir, realpath, type FileHandle } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { crc32, inflate, deflate } from "node:zlib";
import { promisify } from "node:util";
import { digest, LocalError } from "../files";
import { credentialText } from "../shared/credential-text";
import type { Slot } from "./screenshot-contract";
import type { Focus } from "./context";

const unpack = promisify(inflate),
  pack = promisify(deflate);
const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const maxFile = 2_500_000;
const prefix = Buffer.from("89504e470d0a1a0a", "hex");
function chunk(type: string, data: Buffer) {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}
// Static 8-bit RGB/RGBA screenshots only. Drop text, EXIF, profiles and
// ancillary chunks. Repack bounded scanlines so hidden payloads don't follow.
export async function screenPng(file: Buffer) {
  if (file.length > maxFile || !file.subarray(0, 8).equals(prefix)) throw Error();
  let offset = 8,
    header: Buffer | undefined,
    done = false,
    parts = 0;
  const compressed: Buffer[] = [];
  while (offset < file.length) {
    if (done || ++parts > 1024 || offset + 12 > file.length) throw Error();
    const end = offset + 8 + file.readUInt32BE(offset);
    if (end + 4 > file.length || crc32(file.subarray(offset + 4, end)) !== file.readUInt32BE(end))
      throw Error();
    const name = file.toString("latin1", offset + 4, offset + 8);
    const payload = file.subarray(offset + 8, end);
    if (!header) {
      if (name !== "IHDR" || payload.length !== 13) throw Error();
      header = payload;
    } else if (name === "IDAT") compressed.push(payload);
    else if (name === "IEND") {
      if (payload.length) throw Error();
      done = true;
    } else if (!/^[a-z][A-Za-z]{3}$/.test(name) || ["acTL", "fcTL", "fdAT", "tRNS"].includes(name))
      throw Error();
    offset = end + 4;
  }
  if (!header || !done || !compressed.length) throw Error();
  const w = header.readUInt32BE(0),
    h = header.readUInt32BE(4);
  if (
    !w ||
    !h ||
    w > 2400 ||
    h > 2400 ||
    header[8] !== 8 ||
    ![2, 6].includes(header[9]) ||
    header[10] ||
    header[11] ||
    header[12]
  )
    throw Error();
  const stride = 1 + w * (header[9] === 6 ? 4 : 3);
  const pixels = await unpack(Buffer.concat(compressed), { maxOutputLength: stride * h });
  if (pixels.length !== stride * h) throw Error();
  for (let i = 0; i < pixels.length; i += stride) if (pixels[i] > 4) throw Error();
  const png = Buffer.concat([
    prefix,
    chunk("IHDR", header),
    chunk("IDAT", await pack(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  if (png.length > maxFile) throw Error();
  return "data:image/png;base64," + png.toString("base64");
}

const accessible = (f: FileHandle) => "/proc/self/fd/" + f.fd;
async function directory(path: string) {
  const f = await open(path, flags | constants.O_DIRECTORY);
  try {
    const s = await f.stat({ bigint: true });
    if (!process.getuid || s.uid !== BigInt(process.getuid()) || (s.mode & 0o077n) !== 0n || !s.isDirectory())
      throw Error();
    return { f, identity: digest([s.dev, s.ino, s.birthtimeNs].map(String)) };
  } catch (e) {
    await f.close();
    throw e;
  }
}
async function stamp(f: FileHandle) {
  const s = await f.stat({ bigint: true });
  if (
    !s.isFile() ||
    !process.getuid ||
    s.uid !== BigInt(process.getuid()) ||
    s.nlink !== 1n ||
    (s.mode & 0o022n) !== 0n ||
    !s.size ||
    s.size > BigInt(maxFile)
  )
    throw Error();
  return digest([s.dev, s.ino, s.size, s.ctimeNs, s.mtimeNs].map(String));
}
type Listener = {
  watcher?: FSWatcher;
  failed?: boolean;
  timer?: NodeJS.Timeout;
  busy: boolean;
  again: boolean;
  closed: boolean;
};
type Candidate = { title: string; data: string; receipt: Slot["seen"][number] };
export type InboxGuard = (run: () => Promise<void>) => Promise<void>;
export class ScreenshotInbox {
  private live = new Map<string, Listener>();
  private idle?: NodeJS.Timeout;
  constructor(
    private home: string,
    private update: (folder: string) => Promise<void>,
  ) {}
  async openSlot(folder: string, create = false) {
    if (!isAbsolute(this.home) || (await realpath(this.home)) !== this.home) throw Error();
    const top = join(this.home, ".atlas-visuals");
    if (create)
      await mkdir(top, { mode: 0o700 }).catch((e) => {
        if (e.code !== "EEXIST") throw e;
      });
    const parent = await directory(top);
    try {
      const path = join(accessible(parent.f), folder);
      if (create) await mkdir(path, { mode: 0o700 });
      return await directory(path);
    } finally {
      await parent.f.close();
    }
  }
  async create(project: string): Promise<Slot> {
    const folder = randomUUID();
    try {
      const dir = await this.openSlot(folder, true);
      await dir.f.close();
      return { project, folder, identity: dir.identity, received: 0, seen: [] };
    } catch {
      throw new LocalError(
        409,
        "Cannot create a private folder. Check the owner and permissions of ~/.atlas-visuals.",
      );
    }
  }
  private stop(folder: string) {
    const current = this.live.get(folder);
    if (!current) return;
    current.closed = true;
    this.live.delete(folder);
    clearTimeout(current.timer);
    current.watcher?.close();
  }
  close() {
    clearTimeout(this.idle);
    for (const key of this.live.keys()) this.stop(key);
  }
  touch() {
    if (!this.live.size) return;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.close(), 45000);
    this.idle.unref();
  }
  observe(slots: Slot[], projects: Focus[]) {
    const active = new Set(
      slots.filter((s) => projects.some((p) => p.key === s.project && !p.parked)).map((s) => s.folder),
    );
    for (const key of this.live.keys()) if (!active.has(key)) this.stop(key);
    for (const key of active)
      if (!this.live.has(key)) {
        this.live.set(key, { busy: false, again: false, closed: false });
        this.request(key);
      }
    this.touch();
  }
  request(folder: string) {
    const entry = this.live.get(folder);
    if (!entry || entry.closed) return;
    if (entry.busy) {
      entry.again = true;
      return;
    }
    if (entry.timer) return;
    entry.timer = setTimeout(async () => {
      entry.timer = undefined;
      entry.busy = true;
      try {
        await this.update(folder);
      } catch {
        /* A workspace switch or recovery can interrupt an observation. */
      } finally {
        entry.busy = false;
        if (!entry.closed && entry.again) {
          entry.again = false;
          this.request(folder);
        }
      }
    }, 350);
    entry.timer.unref();
  }
  async scan(slot: Slot) {
    const listener = this.live.get(slot.folder);
    const added: Candidate[] = [];
    let issue: Slot["issue"];
    if (!listener) return { added, issue: "watch" as const };
    const dir = await this.openSlot(slot.folder);
    try {
      if (dir.identity !== slot.identity || listener.closed) throw Error();
      const path = accessible(dir.f);
      if (listener.failed && !slot.checking) issue = "watch";
      else if (!listener.watcher) {
        listener.failed = false;
        try {
          const watcher = watch(path, { persistent: false }, () => this.request(slot.folder));
          listener.watcher = watcher;
          watcher.on("error", () => {
            watcher.close();
            listener.failed = true;
            listener.watcher = undefined;
            this.request(slot.folder);
          });
        } catch {
          issue = "watch";
        }
      }
      const names: string[] = [];
      let count = 0;
      for await (const file of await opendir(path)) {
        if (++count > 40) return { added, issue: "count" as const };
        if (file.name.startsWith(".") || !file.name.toLowerCase().endsWith(".png")) continue;
        if (!file.isFile() || !validTitle(file.name)) {
          issue = "image";
          continue;
        }
        names.push(file.name);
      }
      if (names.length > 8) return { added, issue: "count" as const };
      for (const title of names.sort()) {
        if (listener.closed) throw Error();
        const name = digest(title),
          known = slot.seen.find((s) => s.name === name);
        try {
          const file = await open(join(path, title), flags);
          try {
            const current = await stamp(file);
            if (known?.stamp === current) continue;
            if (slot.received + added.length >= 32) {
              issue = "limit";
              break;
            }
            const buffer = Buffer.alloc(maxFile + 1);
            const n = await file.read(buffer, 0, buffer.length, 0);
            if (!n.bytesRead || n.bytesRead > maxFile || (await stamp(file)) !== current) throw Error();
            const data = await screenPng(buffer.subarray(0, n.bytesRead));
            const hash = digest(data);
            if (known?.hash === hash) {
              known.stamp = current;
              continue;
            }
            added.push({ title, data, receipt: { name, stamp: current, hash } });
          } finally {
            await file.close();
          }
        } catch {
          issue = "image";
        }
      }
      return { added, issue };
    } finally {
      await dir.f.close();
    }
  }
}
function validTitle(title: string) {
  return (
    title.length <= 100 &&
    title.trim() === title &&
    !credentialText(title) &&
    !/[\p{Cc}\p{Cf}\\<>\ufffd]/u.test(title)
  );
}
