import { windowsProxy } from "./windows-proxy";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { lstat, mkdir, readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP, type Socket } from "node:net";
import { resolve } from "node:path";
import { promisify } from "node:util";

import { grant, pairing, type Device, type Config } from "./host-pairing";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const exec = promisify(execFile);

// The only supported proxy here is the system tailscaled daemon. Never trust
// the headers of an arbitrary loopback client. Check the client half of the
// established socket once per connection. Fail closed if /proc is restricted.
const trusted = new WeakMap<Socket, Promise<boolean>>();
function systemProxy(socket: Socket) {
  if (socket.remoteAddress !== "127.0.0.1" || socket.localAddress !== "127.0.0.1") return false;
  if (process.platform === "win32") {
    if (!trusted.has(socket)) trusted.set(socket, windowsProxy(socket.remotePort!, socket.localPort!));
    return trusted.get(socket)!;
  }
  const port = (n: number) => "0100007F:" + n.toString(16).padStart(4, "0").toUpperCase();
  const client = port(socket.remotePort!), server = port(socket.localPort!);
  if (!trusted.has(socket)) trusted.set(socket, readFile("/proc/net/tcp", "utf8").then(table =>
    table.split("\n").some(row => {
      const fields = row.trim().split(/\s+/);
      return fields[1] === client && fields[2] === server && fields[3] === "01" && fields[7] === "0";
    })));
  return trusted.get(socket)!;
}

export async function atlasHost() {
  if (process.env.ATLAS_HOST !== "1") return;
  if (!["linux", "win32"].includes(process.platform) ||
      (process.versions.electron && process.env.ELECTRON_RUN_AS_NODE !== "1") || process.env.ATLAS_PREVIEW ||
      process.env.ATLAS_PREVIEW_HOST || process.env.ATLAS_USER_HOME || !process.env.HOME || resolve(process.env.HOME) !== process.cwd())
    throw Error("Run Atlas Host from its own private profile.");
  process.umask(0o077);
  const folder = resolve("shared-workspace");
  const file = resolve("devices.json");
  async function check(path: string, dir = true) {
    const s = await lstat(path);
    if (!(dir ? s.isDirectory() : s.isFile()) || (process.getuid && (s.uid !== process.getuid() || (s.mode & 0o077))))
      throw Error("Atlas Host requires an owner-only folder and device list.");
  }
  await check(".");
  await check(file, false);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await check(folder);
  async function load(): Promise<Config> {
    await check(file, false);
    const c = JSON.parse(await readFile(file, "utf8"));
    if (!/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net:[1-9]\d{3,4}$/.test(c.address) ||
        Number(c.address.split(":")[1]) > 65535 || !/^[a-f0-9]{64}$/.test(c.owner) ||
        !Array.isArray(c.devices) || !c.devices.every((d: Device) => d && typeof d.id === "string" && d.id && typeof d.name === "string"))
      throw Error("Invalid Atlas Host configuration.");
    return c;
  }
  const { address, owner, devices } = await load();
  const hostId = devices[0]?.id;
  if (!hostId) throw Error("Atlas Host needs a registered host device.");
  const known = new Map<string, { until: number; id: Promise<Device> }>();
  async function identify(ip: string) {
    const { stdout } = await exec(process.env.ATLAS_TAILSCALE_BIN || "tailscale", ["whois", "--json", ip], { timeout: 3500, windowsHide: true });
    const peer = JSON.parse(stdout);
    // Peer profiles omit MachineAuthorized. Approval is bound to the pinned StableID.
    if (!peer.Node.StableID || peer.Node.MachineAuthorized === false || digest(peer.UserProfile.LoginName) !== owner) throw Error();
    const name = String(peer.Node.Name || "").split(".")[0];
    if (typeof peer.Node.StableID !== "string") throw Error();
    return { id:peer.Node.StableID as string, name:/^[a-z0-9-]{1,63}$/i.test(name) ? name : "Tailscale device" };
  }
  const seen = new Map<string, number>();
  let version = randomUUID();
  const watchers = new Set<() => void>();
  return {
    address, folder, pairing:pairing((c,d)=>grant(file,c,d), Date.now, hostId),
    async authorize(req: IncomingMessage) {
      const h = req.headers, login = h["tailscale-user-login"], ip = h["x-forwarded-for"];
      if (h.host !== address || h["x-forwarded-host"] !== address || h["x-forwarded-proto"] !== "https" ||
          req.headersDistinct.host?.length !== 1 || h["content-encoding"] || h.upgrade ||
          typeof login !== "string" || digest(login) !== owner || typeof ip !== "string" || !isIP(ip) ||
          !(await systemProxy(req.socket))) return;
      const now = Date.now();
      // Never use the brief asset cache for writes or pairing decisions.
      const fresh = req.method !== "GET" || req.url?.startsWith("/api/host/");
      if (fresh || (known.get(ip)?.until ?? 0) <= now) {
        for (const [k,v] of known) if (v.until <= now) known.delete(k);
        known.set(ip, { until: now + 15000, id: identify(ip) });
      }
      const peer = await known.get(ip)!.id, id = peer.id;
      // Read the current grant after identity verification, which can take seconds.
      const config = await load();
      if (config.owner !== owner || config.address !== address) return;
      const device = config.devices[0]?.id === hostId && config.devices.find(d => d.id === id);
      if (!device) return {peer,config};
      seen.set(id, now);
      return { peer,config,access:{ device: device.name, devices: config.devices.map(d => ({
        name: d.name, current: d.id === id, lastSeen: seen.get(d.id) ?? null,
      })) } };
    },
    changed() {
      version = randomUUID();
      for (const wake of watchers) wake();
    },
    // One opaque change token. On restart a fresh token forces a re-read.
    async wait(since: string, res: ServerResponse) {
      if (since === version && watchers.size < 96 && !res.destroyed) {
        await new Promise<void>(done => {
          const timer = setTimeout(finish, 15000);
          function finish() {
            clearTimeout(timer);
            watchers.delete(finish);
            res.off("close", finish);
            done();
          }
          watchers.add(finish);
          res.once("close", finish);
        });
      }
      return version;
    },
  };
}
