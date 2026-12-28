import { createServer, type IncomingMessage } from "node:http";
import { createConnection } from "node:net";
import { once } from "node:events";
import { chmod, lstat, readFile, realpath, unlink } from "node:fs/promises";
import { join } from "node:path";
import { companionConfig } from "./device-host";
export { companionConfig } from "./device-host";
import { LocalError } from "../files";
import { calls, mutation, type Snapshot } from "./contracts";
import { DeviceRegistry, type BrowserAccess } from "./devices";
import type { Journal } from "./journal";

type Owner = { journal: Journal; workspace: string };
type Runtime = {
  current: () => Owner | undefined;
  read: (req: IncomingMessage, limit: number) => Promise<unknown>;
  write: <T>(fn: () => Promise<T>) => Promise<T>;
};
const refuse = () => new LocalError(403, "This action is unavailable on this device.");
const invalid = () => new LocalError(400, "Check the assistant request.");
const unavailable = () => new LocalError(401, "Reconnect from the approved device.");
const html =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#071724"><title>Atlas · Private assistant</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/companion.css"><script type="module" src="/companion.mjs"></script></head><body><div id="root"></div></body></html>';
const policy = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(),geolocation=(),microphone=(self),payment=()",
};
function allowed(req: IncomingMessage, host: string, login: string) {
  const h = req.headers;
  // Serve uses Host: localhost for Unix upstreams. Its reverse proxy
  // replaces X-Forwarded-Host with the original authority. Never use a
  // forwarded value alone, accept a chain or infer the external origin.
  const forward = h["x-forwarded-host"], scheme = h["x-forwarded-proto"];
  const authority =
    (h.host === host && forward === undefined && scheme === undefined) ||
    ((h.host === "localhost" || h.host === host) && forward === host && scheme === "https");
  const post = req.method === "POST";
  return (
    !req.socket.remoteAddress &&
    authority &&
    req.headersDistinct.host?.length === 1 &&
    h["tailscale-user-login"] === login &&
    (post || req.method === "GET") &&
    ((h.origin === undefined && !post) || h.origin === "https://" + host) &&
    (!h["sec-fetch-site"] ||
      h["sec-fetch-site"] === "same-origin" ||
      (!post && h["sec-fetch-mode"] === "navigate")) &&
    !h["content-encoding"] &&
    !h.upgrade
  );
}
function snapshot(s: Snapshot, a: BrowserAccess, registry: DeviceRegistry, service: Journal): Snapshot {
  const recovery = a.models && s.recovery &&
    service.lease.recoverableBy(registry.callFor(a.id), s.recovery.ticket) ? s.recovery : undefined;
  return {
    ...s,
    recovery,
    available: a.models ? s.available : undefined,
    brief: { ...s.brief, events: s.brief.events.filter((e) => !e.expanded) },
    settings: {
      ...s.settings,
      shareDay: a.models && s.settings.shareDay,
      shareTasks: a.models && s.settings.shareTasks,
      shareAgentChecks: a.models && a.work && s.settings.shareAgentChecks,
      dailyText: undefined,
      dailyVoice: undefined,
      widget: false,
      profile: "",
      text: a.models && s.settings.text,
      voice: a.models && s.settings.voice,
    },
    config: {
      ...s.config,
      setup: undefined,
      voice: a.models && s.config.voice,
      text: a.models ? s.config.text : "",
      queueWarning: "",
    },
  };
}
// This endpoint is deliberately separate from the Dashboard router. New Dashboard
// routes and new assistant command types never inherit access by default.
export async function deviceAction(
  registry: DeviceRegistry,
  service: Journal,
  access: BrowserAccess,
  post: boolean,
  path: string,
  value: unknown,
) {
  const a = access;
  a.check();
  if (!post) {
    if (path === "") return snapshot(await service.snapshot(), a, registry, service);
    if (/^\/wait\/\d{1,12}(?:\/\d{1,15}(?:\/(?:first|idle|[a-f0-9-]{36}))?)?$/.test(path)) {
      const [revision, version] = path.slice(6).split("/").map(Number);
      return service.wait(revision, version, path.slice(6).split("/")[2]);
    }
    if (/^\/history\/[0-9a-f-]{36}$/.test(path)) return service.history(path.slice(9));
    if (/^\/image\/[0-9a-f-]{36}$/.test(path)) return service.image(path.slice(7));
    throw refuse();
  }
  if (path === "/screen") return service.presentScreen(value, a);
  if (path === "/project-tasks") {
    if (!a.models) throw refuse();
    const result = await service.projectTasks(value, "paired");
    a.check();
    return result;
  }
  if(path==="/day"){
    if(!a.models)throw refuse();
    const result=await service.day(value,"paired");
    a.check();
    return result;
  }
  if (path === "/history/calls") return service.sessions(value);
  if (path === "/history/search") return service.find(value);
  if (path === "/browser/read") return snapshot(await service.requestBrowser(value), a, registry, service);
  if (path === "/codex") return service.updates(value);
  if (path === "/call") {
    if (!a.models) throw refuse();
    const c = calls.safeParse(value);
    if (!c.success) throw invalid();
    const call = c.data;
    if (call.type === "force") {
      const id = registry.callFor(a.id);
      if (!id || !service.lease.owns(id)) throw refuse();
      const done = await service.lease.force(call.ticket, id);
      if (done.ended) registry.releaseCall(id);
      return done;
    }
    if (call.type === "start") {
      if (service.lease.state) throw new LocalError(409, "End the existing call before starting another.");
      let registered = false;
      try {
        const result = await service.call(call, () => {
          if (service.lease.state)
            throw new LocalError(409, "End the existing call before starting another.");
          registry.registerCall(call.id, a, () => service.lease.stop(call.id));
          registered = true;
        }, a.work);
        a.check();
        return result;
      } catch (e) {
        if (registered && !service.lease.state) registry.releaseCall(call.id);
        throw e;
      }
    }
    if (!registry.owns(call.id, a.id) || (call.type === "agentCheck" && !a.work)) throw refuse();
    if (call.type === "end") {
      const done = await service.endCall(call.id, call.tail, a.check);
      if (done.ended) registry.releaseCall(call.id);
      return done;
    }
    return service.call(call, a.check);
  }
  if (path !== "") throw refuse();
  const m = mutation.safeParse(value);
  if (!m.success) throw invalid();
  const c = m.data.command;
  if ("originCall" in c && c.originCall && (!a.models || !registry.owns(c.originCall, a.id))) throw refuse();
  switch (c.type) {
    case "say":
    case "remember":
    case "show":
    case "chart":
    case "visual":
    case "draft":
      break;
    case "proposeFocus":
    case "proposeTask":
      if (c.call && (!a.models || !registry.owns(c.call, a.id))) throw refuse();
      break;
    case "work":
    case "review":
    case "untrack":
      if (!a.work) throw refuse();
      break;
    case "inspect":
      if (!a.models) throw refuse();
      break;
    case "discuss":
    case "transcript":
      if (!a.models || !registry.owns(c.call, a.id)) throw refuse();
      break;
    default:
      throw refuse();
  }
  return snapshot(await service.change(m.data, a), a, registry, service);
}
export async function removeStale(socket: string) {
  const stat = await lstat(socket).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  if (!stat) return;
  if (!stat.isSocket() || stat.uid !== process.getuid?.()) throw refuse();
  // The launcher already holds the data-directory lock. Only reclaim a dead
  // socket at this one reserved path, never unlink another running listener.
  const probe = createConnection(socket);
  try {
    await once(probe, "connect");
    throw refuse();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ECONNREFUSED") throw e;
  } finally {
    probe.destroy();
  }
  const check = await lstat(socket);
  if (!check.isSocket() || check.ino !== stat.ino || check.dev !== stat.dev) throw refuse();
  await unlink(socket);
}
export async function startCompanion(root: string, env: NodeJS.ProcessEnv, runtime: Runtime) {
  const { host, login, workspace } = companionConfig(env);
  const socket = join(root, "atlas-assistant.sock");
  const dir = await lstat(root);
  if (
    process.platform !== "linux" ||
    !dir.isDirectory() ||
    (await realpath(root)) !== root ||
    dir.uid !== process.getuid?.() ||
    (dir.mode & 0o077) !== 0 ||
    Buffer.byteLength(socket) > 103
  )
    throw refuse();
  const registry = new DeviceRegistry(root, "https://" + host, workspace, login);
  await registry.load();
  const [script, styles] = await Promise.all(
    ["mjs", "css"].map((ext) => readFile(new URL("./companion." + ext, import.meta.url))),
  );
  const base = "/api/workspace/atlas/owner/assistant/" + workspace;
  async function handle(req: IncomingMessage, path: string) {
    const owner = runtime.current();
    if (!owner || owner.workspace !== workspace) throw unavailable();
    const post = req.method === "POST";
    if (post && (path === "/device/challenge" || path === "/device/prove")) {
      const value = await runtime.read(req, 1024);
      if (runtime.current()?.journal !== owner.journal) throw unavailable();
      return path === "/device/challenge" ? registry.challenge(value) : registry.prove(value);
    }
    const access = registry.access(req.headers.authorization);
    if (post && path === "/device/revoke") {
      await registry.manage({ type: "revoke", id: access.id });
      return { revoked: true };
    }
    if (path !== base && !path.startsWith(base + "/")) throw refuse();
    const tail = path.slice(base.length);
    const request = async () => {
      const value = post ? await runtime.read(req, tail === "" ? 3600000 : 20000) : undefined;
      access.check();
      if (runtime.current()?.journal !== owner.journal) throw unavailable();
      const result = await deviceAction(registry, owner.journal, access, post, tail, value);
      access.check();
      if (runtime.current()?.journal !== owner.journal) throw unavailable();
      return result;
    };
    return post ? runtime.write(request) : request();
  }
  const server = createServer(
    { requestTimeout: 15000, headersTimeout: 10000, maxHeaderSize: 16000 },
    async (req, res) => {
      const send = (status: number, result: unknown, mime?: string) => {
        const body = mime ? (result as Buffer | string) : JSON.stringify(result);
        res.writeHead(status, {
          ...policy,
          "Content-Type": mime ?? "application/json; charset=utf-8",
          "Content-Length": Buffer.byteLength(body),
        });
        res.end(body);
      };
      try {
        if (!allowed(req, host, login)) throw req.headers.authorization ? unavailable() : refuse();
        const path = req.url || "";
        if (req.method === "GET") {
          if (path === "/") return send(200, html, "text/html; charset=utf-8");
          if (path === "/companion.mjs") return send(200, script, "text/javascript; charset=utf-8");
          if (path === "/companion.css") return send(200, styles, "text/css; charset=utf-8");
        }
        if (!/^\/[A-Za-z0-9/\-]+$/.test(path)) throw refuse();
        return send(200, await handle(req, path));
      } catch (e) {
        if (!res.headersSent && !res.destroyed) {
          if (e instanceof LocalError) send(e.status, { error: e.message });
          else send(400, { error: "The device request could not be completed." });
        }
      }
    },
  );
  await removeStale(socket);
  server.listen(socket);
  try {
    await once(server, "listening");
    await chmod(socket, 0o600);
  } catch (e) {
    server.close();
    throw e;
  }
  server.on("error", () => {
    registry.resetSessions();
    server.close();
  });
  return { registry, server };
}
