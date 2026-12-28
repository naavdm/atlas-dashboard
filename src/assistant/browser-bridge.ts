import { createServer, type Socket } from "node:net";
import { once } from "node:events";
import { chmod, lstat, realpath } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { offer, observed, type Offer, type Observation, type BrowserChat } from "./browser-types";
import { removeStale } from "./companion";
import type { Job } from "./contracts";
import { LocalError } from "../files";

const fail = () =>
  new LocalError(409, "Cannot confirm this ChatGPT conversation. Check the browser link and original chat.");
const message = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("register"), list: z.array(offer).max(64) }),
  z.strictObject({ type: z.literal("hint"), grant: z.uuid() }),
  z.strictObject({ type: z.literal("result"), id: z.uuid(), result: observed.optional() }),
]);
const hello = z.strictObject({ type: z.literal("browser"), extension: z.string().regex(/^[a-p]{32}$/) });
type Pending = { grant: string; finish: (o?: Observation) => void };
export interface LinkTransport {
  list: () => Offer[];
  matches: (link: Offer) => boolean;
  scope: (links: BrowserChat[]) => void;
  request: (link: BrowserChat, open: boolean, approved?: Job) => Promise<Observation>;
}
// Chrome native messaging frames on a dedicated Linux socket. No HTTP, TCP or URL endpoints.
export class BrowserBridge implements LinkTransport {
  private peer?: Socket;
  private grants: Offer[] = [];
  private allowed = new Set<string>();
  private requests = new Map<string, Pending>();
  private signals = new Map<string, NodeJS.Timeout>();
  constructor(
    readonly workspace: string,
    private extension: string,
    private active: () => boolean,
    private changed: (grant?: string) => Promise<void>,
  ) {}
  list() {
    return this.grants.slice();
  }
  matches(l: Offer) {
    return (
      this.active() &&
      this.grants.some(
        (g) => g.thread === l.thread && g.grant === l.grant && g.title === l.title && (!l.write || g.write),
      )
    );
  }
  private notify(grant?: string) {
    const key = grant ?? "";
    if (this.signals.has(key)) return;
    this.signals.set(
      key,
      setTimeout(
        () => {
          this.signals.delete(key);
          if (this.active() && (!grant || this.allowed.has(grant))) void this.changed(grant).catch(() => {});
        },
        grant ? 360 : 25,
      ).unref(),
    );
  }
  private send(payload: object) {
    if (!this.peer || this.peer.destroyed || this.peer.writableLength > 262144 || !this.active())
      throw fail();
    const data = Buffer.from(JSON.stringify(payload)),
      len = Buffer.alloc(4);
    len.writeUInt32LE(data.length);
    this.peer.write(Buffer.concat([len, data]));
  }
  scope(links: BrowserChat[]) {
    const next = new Set(links.filter((l) => this.matches(l)).map((l) => l.grant));
    if (this.allowed.size === next.size && [...next].every((g) => this.allowed.has(g))) return;
    this.allowed = next;
    if (this.peer && this.active()) {
      try {
        this.send({ type: "attached", grants: [...this.allowed] });
      } catch {
        this.disconnect();
      }
    }
  }
  request(link: BrowserChat, open: boolean, approved?: Job) {
    return new Promise<Observation>((resolve, reject) => {
      if (
        !this.matches(link) ||
        !this.allowed.has(link.grant) ||
        this.requests.size >= 12 ||
        (approved && (!link.write || approved.browser?.grant !== link.grant || approved.status !== "sending"))
      )
        throw fail();
      const id = randomUUID();
      const finish = (o?: Observation) => {
        clearTimeout(timer);
        this.requests.delete(id);
        if (!o || !this.matches(link) || !this.allowed.has(link.grant)) reject(fail());
        else resolve(o);
      };
      const timer = setTimeout(() => finish(), 17400).unref();
      this.requests.set(id, { grant: link.grant, finish });
      try {
        this.send({
          type: "request",
          grant: link.grant,
          open,
          id,
          ...(approved ? { prompt: approved.prompt, base: approved.browser!.base, job: approved.id } : {}),
        });
      } catch {
        finish();
      }
    });
  }
  disconnect() {
    const peer = this.peer;
    this.peer = undefined;
    peer?.destroy();
    this.grants = [];
    this.allowed.clear();
    for (const entry of this.requests.values()) entry.finish();
    for (const timer of this.signals.values()) clearTimeout(timer);
    this.signals.clear();
  }
  accept(socket: Socket) {
    let pending: Buffer = Buffer.alloc(0);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      if (this.peer === socket) this.disconnect();
    });
    socket.setTimeout(5000, () => socket.destroy());
    socket.on("data", (part: Buffer) => {
      try {
        if (!this.active() || socket.destroyed) throw fail();
        pending = Buffer.concat([pending, part]);
        if (pending.length > 262144) throw fail();
        while (pending.length >= 4) {
          const size = pending.readUInt32LE(0);
          if (!size || size > 100000) throw fail();
          if (pending.length < size + 4) break;
          const frame = JSON.parse(pending.toString("utf8", 4, 4 + size));
          pending = pending.subarray(size + 4);
          if (this.peer !== socket) {
            if (this.peer || hello.parse(frame).extension !== this.extension) throw fail();
            socket.setTimeout(0);
            this.peer = socket;
            this.send({ type: "welcome", workspace: this.workspace });
            continue;
          }
          const m = message.parse(frame);
          if (m.type === "register") {
            if (
              new Set(m.list.map((g) => g.grant)).size !== m.list.length ||
              new Set(m.list.map((g) => g.thread)).size !== m.list.length
            )
              throw fail();
            this.grants = m.list;
            this.allowed = new Set(m.list.filter((g) => this.allowed.has(g.grant)).map((g) => g.grant));
            for (const entry of this.requests.values()) if (!this.allowed.has(entry.grant)) entry.finish();
            this.notify();
          } else if (m.type === "hint") {
            if (this.allowed.has(m.grant)) this.notify(m.grant);
          } else this.requests.get(m.id)?.finish(m.result);
        }
      } catch {
        socket.destroy();
      }
    });
  }
}
export async function listenBrowser(root: string, bridge: BrowserBridge) {
  const socket = join(root, "atlas-chatgpt.sock"),
    dir = await lstat(root);
  if (
    process.platform !== "linux" ||
    !dir.isDirectory() ||
    (await realpath(root)) !== root ||
    dir.uid !== process.getuid?.() ||
    (dir.mode & 0o077) !== 0 ||
    Buffer.byteLength(socket) > 103
  )
    throw fail();
  await removeStale(socket);
  const server = createServer((s) => bridge.accept(s));
  server.listen(socket);
  try {
    await once(server, "listening");
    await chmod(socket, 0o600);
  } catch (e) {
    server.close();
    throw e;
  }
  server.on("error", () => {
    bridge.disconnect();
    server.close();
  });
  return server;
}
