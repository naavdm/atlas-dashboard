import { createServer, type IncomingMessage } from "node:http";
import { readFile, mkdir, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { claudeQuota } from "./claude-quota";
import { quota } from "./quota";
import { projectCommand } from "./shared/projects";
import { checkGithub, GithubError } from "./github";
import { HomeTodos, TodoError } from "./todos";
import { todoCommand } from "./shared/todos";
import { HomeLayouts } from "./layouts";
import { DeadlineError, HomeDeadlines } from "./deadlines";
import { homeDeadlineCommandSchema } from "./shared/atlas-home";
import { exactFields, isSharedHome } from "./shared/atlas-home-preferences";
import { starterHome, starterIds, workspaceNameLimit } from "./shared/atlas-setup";

const desktop = !!process.versions.electron;
const data = desktop ? process.env.ATLAS_DESKTOP_DATA! : process.cwd();
const port = Number(process.env.ATLAS_PORT);
const address = "127.0.0.1:" + port;
const origin = "http://" + address;
const title = z.string().trim().min(1).max(workspaceNameLimit).regex(/^[^\x00-\x1f\x7f]+$/);
const setup = z.object({ name: title, starter: z.enum(starterIds) }).strict();
const identity = z.object({
  name: title, id: z.string().uuid(), issuePrefix: z.literal("LOCAL"),
  createdAt: z.string().datetime(), actor: z.literal("owner"), action: z.literal("workspace.created"),
}).strict();
const metadata = join(data, "workspace.json");
function stores(workspace: z.infer<typeof identity>) {
  const dir = join(data, workspace.id);
  return {
    workspace,
    layouts: new HomeLayouts(join(dir, "layouts.json"), workspace.id),
    todos: new HomeTodos(join(dir, "todos.json")),
    deadlines: new HomeDeadlines(join(dir, "deadlines.json")),
  };
}
async function load() {
  try {
    const current = stores(identity.parse(JSON.parse(await readFile(metadata, "utf8"))));
    if (!(await current.layouts.get()).revision) throw Error("Missing layout");
    await current.deadlines.get();
    return current;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw Error("Cannot read saved workspace. Check the data folder before restarting.");
  }
}
let active = await load();
let creating = false;

function json(status: number, body: unknown) {
  return { status, body: JSON.stringify(body), type: "application/json; charset=utf-8" };
}
class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function body(req: IncomingMessage | Request, limit: number): Promise<unknown> {
  const contentType = req instanceof Request ? req.headers.get("content-type") : req.headers["content-type"];
  if (contentType?.split(";")[0].trim() !== "application/json")
    throw new RequestError(415, "Expected JSON.");
  const parts: Buffer[] = [];
  let size = 0;
  const stream = req instanceof Request ? req.body : req.iterator({ destroyOnReturn: false });
  if (!stream) throw new RequestError(400, "Missing JSON.");
  for await (const part of stream) {
    size += part.length;
    if (size > limit) {
      if (!(req instanceof Request)) req.resume();
      throw new RequestError(413, "Request too large.");
    }
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts).toString()); }
  catch { throw new RequestError(400, "Invalid JSON."); }
}
async function api(req: IncomingMessage | Request, path: string) {
  const post = req.method === "POST";
  if (path === "/api/companies" && !post)
    return json(200, active ? [{
      ...active.workspace,
      quotaSources: { codex: !!process.env.ATLAS_CODEX_BIN, claude: process.env.ATLAS_CLAUDE === "1" },
    }] : []);
  if (path === "/api/workspace/setup" && post) {
    const input = setup.safeParse(await body(req, 2048));
    if (!input.success) throw new RequestError(400, "Check the workspace name and starter.");
    if (active || creating) throw new RequestError(409, "A workspace already exists.");
    creating = true;
    try {
      const current = stores({
        name: input.data.name, id: randomUUID(), issuePrefix: "LOCAL",
        createdAt: new Date().toISOString(), actor: "owner", action: "workspace.created",
      });
      // Publish the identity last. An interrupted setup never replaces an existing workspace.
      await mkdir(join(data, current.workspace.id), {mode: 0o700});
      await current.layouts.update(0, starterHome(input.data.starter));
      const temp = metadata + "." + randomUUID();
      await writeFile(temp, JSON.stringify(current.workspace), {flag: "wx", mode: 0o600, flush: true});
      await rename(temp, metadata);
      active = current;
      return json(201, {companyId: current.workspace.id, issuePrefix: current.workspace.issuePrefix});
    } finally { creating = false; }
  }
  const prefix = "/api/workspace/atlas/owner/";
  if (active && path === prefix + "home-layouts/" + active.workspace.id) {
    if (!post) return json(200, await active.layouts.get());
    const cmd = await body(req, 420000);
    if (!exactFields(cmd, ["expectedRevision", "preferences"]) ||
        typeof cmd.expectedRevision !== "number" || !Number.isSafeInteger(cmd.expectedRevision) ||
        cmd.expectedRevision < 0 || !isSharedHome(cmd.preferences))
      throw new RequestError(400, "Check the layout settings.");
    const result = await active.layouts.update(cmd.expectedRevision, cmd.preferences);
    return json(result.status, result.data);
  }
  if (active && !post && path === prefix + "claude-quota/" + active.workspace.id)
    return json(200, await claudeQuota(desktop ? process.env.ATLAS_SNAPSHOT_DIR! : data));
  if (active && !post && path === prefix + "quota/" + active.workspace.id)
    return json(200, await quota());
  if (active && post && path === prefix + "projects/" + active.workspace.id) {
    const cmd = projectCommand.safeParse(await body(req, 65536));
    if (!cmd.success) throw new RequestError(400, "Check the project details, milestones and links.");
    return json(200, await active.todos.command(cmd.data));
  }
  if (active && post && path === prefix + "github/" + active.workspace.id)
    return json(200, await checkGithub(await body(req, 1024)));
  if (active && path === prefix + "todos/" + active.workspace.id) {
    if (!post) return json(200, await active.todos.get());
    const cmd = todoCommand.safeParse(await body(req, 4096));
    if (!cmd.success) throw new RequestError(400, "Check the task name, project and due date.");
    return json(200, await active.todos.command(cmd.data));
  }
  if (active && path === prefix + "deadlines/" + active.workspace.id) {
    if (!post) return json(200, await active.deadlines.get());
    const cmd = homeDeadlineCommandSchema.safeParse(await body(req, 4096));
    if (!cmd.success) throw new RequestError(400, "Check the deadline name and date.");
    return json(200, await active.deadlines.command(cmd.data));
  }
  throw new RequestError(404, "Unknown operation.");
}

// Only explicit assets can be read. The data directory is never a static root.
const assets = new Map<string, { bytes: Buffer; type: string }>();
for (const [file, type] of Object.entries({
  "index.html": "text/html; charset=utf-8", "app.js": "text/javascript", "app.css": "text/css",
  "atlas/horizon.svg": "image/svg+xml",
  "atlas/launch.js": "text/javascript", "atlas/launch.css": "text/css",
  "atlas/brand/atlas-wordmark.svg": "image/svg+xml", "atlas/icon.svg": "image/svg+xml",
  "fonts/rajdhani/Rajdhani-SemiBold.ttf": "font/ttf",
})) {
  const bytes = await readFile(new URL("./web/" + file, import.meta.url));
  assets.set("/" + file, { bytes, type });
}
const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};

async function route(req: IncomingMessage | Request, path: string, navigation: boolean) {
  try {
    if (req.method !== "GET" && req.method !== "POST") throw new RequestError(405, "Unsupported method.");
    if (path.startsWith("/api/")) return await api(req, path);
    if (req.method !== "GET") throw new RequestError(405, "Unsupported method.");
    const page = path === "/" || path === "/LOCAL/workspace/home";
    const asset = assets.get(page ? "/index.html" : path);
    if (asset) return { status: 200, type: asset.type, body: asset.bytes };
    if (navigation && path.startsWith("/LOCAL/"))
      return { status: 302, type: "text/plain", body: "" };
    throw new RequestError(404, "Not found.");
  } catch (error) {
    if (error instanceof RequestError || error instanceof DeadlineError || error instanceof TodoError || error instanceof GithubError)
      return json(error.status, {error: error.message});
    return json(503, {error: "Could not read or save your workspace. Check available disk space."});
  }
}

// Electron intercepts this origin internally. Desktop mode never binds a TCP port.
export async function desktopRequest(req: Request) {
  const url = new URL(req.url);
  if (!desktop || url.origin !== "https://atlas.invalid") return new Response(null, {status: 403});
  const result = await route(req, url.pathname, req.mode === "navigate");
  if (result.status === 302) return Response.redirect(url.origin + "/LOCAL/workspace/home");
  return new Response(typeof result.body === "string" ? result.body : new Uint8Array(result.body),
    {status: result.status, headers: {...headers, "Content-Type": result.type}});
}

if (!desktop) {
  const server = createServer({requestTimeout: 15000, headersTimeout: 10000}, async (req, res) => {
    const site = req.headers["sec-fetch-site"];
    const navigation = req.headers["sec-fetch-mode"] === "navigate";
    const forbidden = req.socket.remoteAddress !== "127.0.0.1" || req.headers.host !== address ||
      (req.headers.origin !== undefined && req.headers.origin !== origin) ||
      (req.method === "POST" && req.headers.origin !== origin) ||
      (site && site !== "none" && site !== "same-origin" && !navigation);
    const result = forbidden ? json(403, {error: "Open Atlas from this computer."})
      : await route(req, req.url?.split("?")[0] ?? "", navigation);
    if (result.status === 302) res.setHeader("Location", "/LOCAL/workspace/home");
    res.writeHead(result.status, {...headers, "Content-Type": result.type, "Content-Length": Buffer.byteLength(result.body)});
    res.end(result.body);
  });
  server.once("error", () => { console.error("Atlas could not start. Check the port and try again."); process.exitCode = 1; });
  server.listen(port, "127.0.0.1", () => console.log("Atlas is ready at " + origin));
}
