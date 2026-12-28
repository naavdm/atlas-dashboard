import { requestPage, requestScript } from "./host-pairing";
import { atlasHost } from "./atlas-host";
import { historyLimit } from "./assistant/history-file";
import { dailyPlan } from "./assistant/day";
import {BrowserBridge,listenBrowser} from "./assistant/browser-bridge";
import { startCompanion } from "./assistant/companion";
import { CodexRegistry } from "./assistant/codex-registry";
import { Journal } from "./assistant/journal";
import { briefing } from "./assistant/context";
import { providerConfig, loadProviderSetup } from "./assistant/providers";
import { fileURLToPath } from "node:url";
import { claudeSetup } from "./claude-setup";
export { parseSnapshot as parseWearable } from "./shared/wearables";
export { projectFolderPicker } from "./desktop-project";
export { desktopQuota } from "./desktop-quota";
import { previewSocket } from "./preview";
import { protectUpgrade, inspectUpgrade } from "./upgrade";
import { release } from "./shared/release";
import { inspectStorage } from "./storage";
import { assetFor, sendAsset, type Asset } from "./assets";
import { createServer, type IncomingMessage } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { claudeQuota, claudeContext } from "./claude-quota";
import { system } from "./monitor";
import { providers, type Source } from "./shared/connections";
import { Integrations } from "./integrations";
import { detectSources } from "./integrations/discovery";
import { localHintRequest } from "./shared/local-sources";
import { packSources } from "./integrations/wire";
export { installKeyStore } from "./integrations";
import { googleRequest } from "./shared/google";
import { microsoftRequest } from "./shared/microsoft";
import { calendarChoicesRequest } from "./shared/calendar-choice";
import { counterDatesRequest } from "./shared/counter-dates";
import { todoistReviewRequest, todoistReviewReply } from "./shared/todoist-review";
import { connectionCommand, guardedWatch } from "./shared/connections";
import { WorkspaceRecords } from "./records";
import { FileWatch, LocalError, syncDirectory, writeJson } from "./files";
import { Recovery } from "./recovery";
import { stageRecovery } from "./recovery-stage";
import { finishHome, pendingHome, startWorkspace, StartupProblem } from "./startup";
import { Workspaces } from "./workspaces";
import { workspaceCommand } from "./shared/workspaces";
import {
  identitySchema as identity,
  portableSchema,
  recoveryCommand,
  startupCommand,
  maxBackup,
  type Identity,
} from "./shared/recovery";
import { applySetupCommand, setupRequestBytes } from "./shared/setup-plan";
import { plannerCommand } from "./shared/planner";
import { quota } from "./quota";
import { projectCommand } from "./shared/projects";
import { checkGithub, GithubError } from "./github";
import { TodoError } from "./todos";
import { Calendars, CalendarError } from "./calendars";
import { calendarCommand, maxCalendarBytes } from "./shared/calendar";
import { todoCommand } from "./shared/todos";
import { HomeLayouts } from "./layouts";
import { DeadlineError, HomeDeadlines } from "./deadlines";
import { homeDeadlineCommandSchema } from "./shared/atlas-home";
import { exactFields, isSharedHome } from "./shared/atlas-home-preferences";
import { starterHome, starterIds, workspaceNameLimit } from "./shared/atlas-setup";

const desktop = !!process.versions.electron &&
  !(process.env.ELECTRON_RUN_AS_NODE === "1" && process.env.ATLAS_HOST === "1");
const host = await atlasHost();
const privateServer = host ?? await previewSocket();
const data = desktop ? process.env.ATLAS_DESKTOP_DATA! : (privateServer?.folder ?? process.cwd());
const preview = process.env.ATLAS_PREVIEW === "1";
const port = Number(process.env.ATLAS_PORT);
const address = privateServer?.address ?? "127.0.0.1:" + port;
const origin = (privateServer ? "https://" : "http://") + address;
const title = z
  .string()
  .trim()
  .min(1)
  .max(workspaceNameLimit)
  .regex(/^[^\x00-\x1f\x7f]+$/);
const setup = z.object({ name: title, starter: z.enum(starterIds), simple: z.boolean().optional(), firstDay: z.boolean().optional() }).strict();
// The desktop single-instance lock or the Linux launcher lock is held now.
try {
  await protectUpgrade(data);
} catch (error) {
  if (desktop) throw error;
  console.error((error as Error).message);
  process.exit(1);
}
const workspaces = new Workspaces(data);
const recovery = new Recovery(data);
const metadata = join(data, "workspace.json");
function stores(workspace: z.infer<typeof identity>) {
  const dir = join(data, workspace.id);
  const integrations = new Integrations(join(dir, "connections.json"));
  const watch = new FileWatch();
  const scheduleFile = join(dir, "calendars.json");
  const deadlineFile = join(dir, "deadlines.json");
  const layoutFile = join(dir, "layouts.json");
  const calendars = new Calendars(scheduleFile);
  const deadlines = new HomeDeadlines(deadlineFile);
  const layouts = new HomeLayouts(layoutFile, workspace.id);
  const records = new WorkspaceRecords(
    dir,
    () => integrations.get(),
    () => calendars.get(),
  );
  return {
    records,
    workspace,
    integrations,
    planner: records.planner,
    layouts,
    todos: records.todos,
    calendars,
    deadlines,
    // Preserve each store's public projection and its normal validation.
    watched: {
      calendars: (token: string) => watch.read(scheduleFile, token, () => calendars.get()),
      deadlines: (token: string) => watch.read(deadlineFile, token, () => deadlines.get()),
      "home-layouts": (token: string) => watch.read(layoutFile, token, () => layouts.get()),
    },
  };
}
async function openWorkspace(initial: Identity) {
  const current = stores(initial);
  await current.records.ready();
  if (!(await current.layouts.get()).revision) throw Error("Missing layout");
  await current.deadlines.get();
  // Validate the local planning stores before letting an empty editor replace
  // a damaged record. Optional connectors remain recoverable independently.
  await current.todos.get();
  await current.planner.get();
  return current;
}
let { active, problem } = await startWorkspace(data, openWorkspace);
let creating = false;
let browserBridge:BrowserBridge|undefined;
const { values: assistantProviders, issue: providerIssue } = await loadProviderSetup(data, preview);
const codexOwner = providerIssue === "absent" ? active?.workspace.id
  : !providerIssue ? assistantProviders.ATLAS_ASSISTANT_WORKSPACE : undefined;
const codexRegistry = process.platform === "linux" && !preview && !desktop && !privateServer &&
    process.env.ATLAS_USER_HOME && codexOwner
  ? await CodexRegistry.load(data, codexOwner, process.env.ATLAS_CODEX_LINKS === "1" && codexOwner === active?.workspace.id)
  : undefined;
const journals = new Map<string, Journal>();
function assistant(current: ReturnType<typeof stores>) {
  const id = current.workspace.id;
  let journal = journals.get(id);
  if (!journal) {
    const records=async()=>{
        const owner = active;
        if (!owner || owner.workspace.id !== id) throw new LocalError(409, "Switch back to this workspace.");
        const [todos, calendar, integrations, planner] = await Promise.all([
          owner.todos.get(),
          owner.calendars.get(),
          owner.integrations.get(),
          owner.planner.get(),
        ]);
        if (owner !== active) throw new LocalError(409, "Workspace changed.");
        return {todos,calendar,integrations,planner};
    };
    journal = new Journal(
      join(data, id),
      async () => {
        const {todos,calendar,integrations,planner}=await records();
        return briefing(todos, calendar, integrations, Date.now(), planner);
      },
      providerConfig(id, preview, assistantProviders, undefined, providerIssue),
    );
    if (!desktop && !privateServer && !preview && process.env.ATLAS_USER_HOME) {
      journal.enableScreenshots(async (run) => {
        if (exclusive || problem || active?.workspace.id !== id) return;
        writing++;
        try { await run(); } finally { writing--; }
      });
    }
    if (codexRegistry?.workspace === id) journal.attachCodex(codexRegistry);
    journal.readPlan = async (request)=>{
      const {todos,calendar,integrations,planner}=await records();
      return dailyPlan(request,todos,planner,calendar,integrations);
    };
    journal.notebook = () => {
      if (!active || active.workspace.id !== id) throw new LocalError(409, "Switch back to this workspace.");
      return active.planner;
    };
    journal.tasks = () => {
      if (!active || active.workspace.id !== id) throw new LocalError(409, "Switch back to this workspace.");
      return active.todos;
    };
    journals.set(id, journal);
  }
  journal.bridge=browserBridge?.workspace===id?browserBridge:undefined;
  return journal;
}
// A broken journal must not block opening other Dashboard tools.
if (active && !preview) void assistant(active).lease.recover().catch(() => {});
// Software-only cache warming for the explicitly authorized, currently active workspace.
if (!preview && (assistantProviders.ATLAS_ASSISTANT_CODEX || assistantProviders.ATLAS_ASSISTANT_CHATGPT==="catalog" ||
  codexRegistry?.enabled || codexRegistry?.info([]).count)) {
  const update = () => {
    if(active && (active.workspace.id===assistantProviders.ATLAS_ASSISTANT_WORKSPACE || active.workspace.id===codexRegistry?.workspace))
      void Promise.allSettled([assistant(active).refreshCodex(), assistant(active).refreshChats()]);
  };
  update();
  setInterval(update, 2 * 60 * 60 * 1000).unref();
}

function json(status: number, body: unknown) {
  return { status, body: JSON.stringify(body), type: "application/json; charset=utf-8" };
}
class RequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
async function body(req: IncomingMessage | Request, limit: number): Promise<unknown> {
  const contentType = req instanceof Request ? req.headers.get("content-type") : req.headers["content-type"];
  if (contentType?.split(";")[0].trim() !== "application/json") throw new RequestError(415, "Expected JSON.");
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
  try {
    return JSON.parse(Buffer.concat(parts).toString());
  } catch {
    throw new RequestError(400, "Invalid JSON.");
  }
}
// Snapshots see a consistent set of stores. Old tabs address the prior workspace ID
// after a restore and cannot overwrite the restored copy.
let writing = 0,
  exclusive = false;
let companion: Awaited<ReturnType<typeof startCompanion>> | undefined;
const prefix = "/api/workspace/atlas/owner/";
type Active = NonNullable<typeof active>;
async function checkWorkspace(row: Active) {
  if (!(await row.layouts.get()).revision) throw new RequestError(400, "Missing layout.");
  await row.todos.get();
  await row.deadlines.get();
  await row.planner.get();
  await row.calendars.get();
  await row.integrations.get();
}
async function recover(req: IncomingMessage | Request, current: Active) {
  const family = current.workspace.family ?? current.workspace.id;
  if (req.method !== "POST") return json(200, await recovery.list(family));
  const command = recoveryCommand.safeParse(await body(req, maxBackup));
  if (!command.success) throw new RequestError(400, "Invalid or incompatible backup. No changes were made.");
  const c = command.data;
  if (c.action === "rename") {
    await workspaces.unique(current.workspace, c.name);
    const changed = { ...current.workspace, name: c.name };
    await writeJson(metadata, changed, 4096);
    current.workspace = changed;
    return json(200, { name: changed.name });
  }
  if (c.action === "check") return json(200, (await recovery.check(c.id, family)).point);
  if (c.action === "snapshot") {
    await checkWorkspace(current);
    return json(200, await recovery.make(current.workspace, c.label));
  }
  return stageRecovery(async (stage) => {
    const publish =
      c.action === "import" && c.keepBoth
        ? await workspaces.addition(current.workspace, c.archive.name)
        : null;
    let workspace: Identity, from: string | undefined;
    if (c.action === "restore") {
      const result = await recovery.check(c.id, family, stage, c.sources);
      workspace = await workspaces.restoredIdentity(result.workspace, current.workspace);
      from = result.original;
    } else {
      if (!publish) await workspaces.unique(current.workspace, c.archive.name);
      const restored = await recovery.prepare(c.archive, stage);
      workspace = publish ? restored : { ...restored, family };
    }
    const next = stores(workspace);
    await checkWorkspace(next);
    const point = await recovery.make(
      current.workspace,
      c.action === "restore" ? "Before restore" : "Before import",
    );
    if (publish) {
      await publish(workspace);
      stage.published();
    } else await workspaces.beforeRestore(current.workspace);
    // The only change to the original workspace is this atomic pointer swap.
    await writeJson(metadata, workspace, 4096);
    stage.published();
    current.integrations.cancelSignIns();
    journals.get(current.workspace.id)?.stopPresentation();
    companion?.registry.resetSessions();
    browserBridge?.disconnect();
    active = next;
    return json(200, { id: workspace.id, point, from });
  });
}
async function startup(req: IncomingMessage | Request) {
  const issue = problem;
  if (!issue) throw new RequestError(409, "The workspace is open. Reload Atlas.");
  if (req.method !== "POST") return json(200, await issue.info(recovery));
  const parsed = startupCommand.safeParse(await body(req, maxBackup));
  if (!parsed.success) throw new RequestError(400, "Check the recovery selection.");
  const command = parsed.data;
  if (command.challenge !== issue.challenge)
    throw new RequestError(409, "Atlas restarted. Reload the page before restoring.");
  if (command.action === "retry") {
    const state = await startWorkspace(data, openWorkspace);
    if (issue.opening && (state.problem || !state.active))
      throw new RequestError(503, "Home is still unavailable. Check disk space and folder access, then try again.");
    if (state.problem || !state.active)
      throw new RequestError(
        409,
        "Atlas still cannot open the saved workspace. Check the files and restart, or restore a backup.",
      );
    active = state.active;
    problem = null;
    return json(200, { id: active.workspace.id });
  }
  if (issue.opening) throw new RequestError(409, "Finish opening Home before restoring another workspace.");
  await issue.changed();
  return stageRecovery(async (stage) => {
    let identity: Identity;
    if (command.action === "restore") {
      if (!issue.family)
        throw new RequestError(400, "An encrypted archive is required without the original workspace index.");
      identity = (await recovery.check(command.id, issue.family, stage, command.sources)).workspace;
    } else {
      identity = { ...(await recovery.prepare(command.archive, stage)), family: issue.family };
    }
    identity = await workspaces.restoredIdentity(identity, issue.identity);
    const recovered = stores(identity);
    await checkWorkspace(recovered);
    await issue.preserve();
    if (issue.identity) await workspaces.beforeRestore(issue.identity);
    await issue.changed();
    await writeJson(metadata, identity, 4096);
    stage.published();
    active = recovered;
    problem = null;
    return json(200, { id: identity.id });
  });
}

async function api(req: IncomingMessage | Request, path: string) {
  const post = req.method === "POST";
  if (post) {
    // Older tabs can have the right revision yet drop fields their schemas
    // don't recognize. Never use 409 here. Some clients retry conflicts.
    const build = req instanceof Request ? req.headers.get("x-atlas-client") : req.headers["x-atlas-client"];
    if (build !== release) throw new RequestError(412, "Atlas was updated. Copy unsaved edits, reload and try again.");
  }
  if (path === "/api/workspace/startup") {
    if (exclusive || writing) throw new RequestError(409, "A recovery is in progress. Try again.");
    exclusive = true;
    try {
      return await startup(req);
    } finally {
      exclusive = false;
    }
  }
  if (problem) {
    const error = "Atlas could not open this workspace. The original files have been retained.";
    return json(503, { error, code: "startup-recovery" });
  }
  const current = active;
  const recoveryPath = current && path === prefix + "recovery/" + current.workspace.id;
  const portablePath = current && !post && path === prefix + "portable/" + current.workspace.id;
  const catalog = current && path === prefix + "workspaces/" + current.workspace.id;
  if (catalog && current && !post) return json(200, await workspaces.list(current.workspace));
  // A list only reads immutable, atomically published manifests. In
  // particular, a Settings list refresh after taking a setup snapshot must
  // never race the record save for the workspace write lock.
  if (current && recoveryPath && !post) return recover(req, current);
  if (current && post && (recoveryPath || catalog) && journals.get(current.workspace.id)?.lease.state)
    throw new RequestError(409, "End your Atlas call before switching or restoring workspaces.");
  if (current && (recoveryPath || portablePath || catalog)) {
    if (exclusive || writing)
      throw new RequestError(409, "Wait for the current update to finish and try again.");
    exclusive = true;
    try {
      await current.records.ready();
      if (recoveryPath) return await recover(req, current);
      if (catalog) {
        const command = workspaceCommand.safeParse(await body(req, 4096));
        if (!command.success) throw new RequestError(400, "Check the workspace settings.");
        const chosen = await workspaces.prepare(current.workspace, command.data);
        if (!chosen) return json(200, { id: current.workspace.id });
        const next = stores(chosen);
        await checkWorkspace(next);
        await writeJson(metadata, chosen, 4096);
        current.integrations.cancelSignIns();
        journals.get(current.workspace.id)?.stopPresentation();
        companion?.registry.resetSessions();
        browserBridge?.disconnect();
        active = next;
        return json(200, { id: chosen.id });
      }
      const home = (await current.layouts.get()).preferences;
      return json(
        200,
        portableSchema.parse({
          name: current.workspace.name,
          version: 1,
          format: "atlas-workspace",
          saved: new Date().toISOString(),
          home,
          todos: await current.todos.get(),
          planner: await current.planner.get(),
          deadlines: await current.deadlines.get(),
        }),
      );
    } finally {
      exclusive = false;
    }
  }
  if (post && exclusive) throw new RequestError(409, "Backup in progress. Try this change again.");
  if (post) writing++;
  try {
    return await workspaceApi(req, path);
  } finally {
    if (post) writing--;
  }
}
async function workspaceApi(req: IncomingMessage | Request, path: string) {
  const post = req.method === "POST";
  if (path === "/api/companies" && !post)
    return json(
      200,
      active
        ? [
            {
              ...active.workspace,
              ...(preview ? { preview: true } : {}),
              quotaSources: {
                codex: !preview && !!process.env.ATLAS_CODEX_BIN,
                claude: !preview && process.env.ATLAS_CLAUDE === "1",
              },
            },
          ]
        : [],
    );
  if ((path === "/api/workspace/setup" || path === "/api/workspace/setup-import") && post) {
    const importing = path.endsWith("-import");
    if (importing && preview) throw new RequestError(403, "Open a backup in a local installation.");
    if (active || creating) throw new RequestError(409, "A workspace already exists.");
    creating = true;
    try {
      return await stageRecovery(async (stage) => {
        let current: Active;
        if (importing) {
          const input = portableSchema.safeParse(await body(req, maxBackup));
          if (!input.success) throw new RequestError(400, "Check the backup format.");
          current = stores(await recovery.prepare(input.data, stage));
          await checkWorkspace(current);
        } else {
          const input = setup.safeParse(await body(req, 2048));
          if (!input.success) throw new RequestError(400, "Check the workspace name and starter.");
          current = stores({
            name: input.data.name,
            id: randomUUID(),
            issuePrefix: "LOCAL",
            createdAt: new Date().toISOString(),
            actor: "owner",
            action: "workspace.created",
          });
          const initial = pendingHome(data, current.workspace.id);
          await stage.create(initial);
          const layouts = new HomeLayouts(join(initial, "layouts.json"), current.workspace.id);
          await layouts.update(0, starterHome(input.data.starter, input.data.simple, input.data.firstDay));
          await syncDirectory(initial);
          await syncDirectory(data);
        }
        // Publish last, after all stores have been checked. The same guard
        // serializes setup and migration from another installation.
        await writeJson(metadata, current.workspace, 4096);
        stage.published();
        try {
          if (importing) await syncDirectory(data);
          else await finishHome(data, current.workspace, true);
        } catch {
          // A committed identity blocks another setup request, including in
          // this process. Retry can finish the interrupted first launch.
          problem = new StartupProblem(data, Buffer.from(JSON.stringify(current.workspace)), current.workspace, !importing);
          return json(503, { code: "startup-recovery", error: "Couldn’t finish opening Home. Check free space and reload to retry." });
        }
        active = current;
        return json(201, { companyId: current.workspace.id, issuePrefix: current.workspace.issuePrefix });
      });
    } finally {
      creating = false;
    }
  }
  if (active && path.startsWith(prefix + "assistant/")) {
    const owner = active;
    const base = prefix + "assistant/" + owner.workspace.id;
    if (path !== base && !path.startsWith(base + "/")) throw new RequestError(409, "Switch back to this workspace.");
    const service = assistant(owner);
    const tail = path.slice(base.length);
    let result: unknown;
    if(!post&&tail==="/browser")result={offers:service.bridge?.list()??[]};
    else if(post&&tail==="/browser/read")result=await service.requestBrowser(await body(req,512));
    else if (tail === "/devices") {
      const registry = companion?.registry;
      if (!registry || !companion?.server.listening || registry.workspace !== owner.workspace.id) {
        if(post) throw new RequestError(403, "Private device access is disabled.");
        return json(200, { origin: "", devices: [] });
      }
      result = post ? await registry.manage(await body(req, 2048)) : registry.list();
    }
    else if (post && tail === "/screen") result = await service.presentScreen(await body(req, 2048));
    else if (!post && tail === "/usage") result = await service.usageReport();
    else if (!tail) result = post ? await service.change(await body(req, 3_600_000)) : await service.snapshot();
    else if (post && tail === "/agent/check") result = await service.checkAgent(await body(req, 512));
    else if (post && tail === "/project-tasks") result = await service.projectTasks(await body(req, 2048), "host");
    else if(post && tail==="/day") result=await service.day(await body(req,1024),"host");
    else if (post && tail === "/codex/links") result = await service.setupCodex(await body(req, 1024 * 1024));
    else if (post && tail === "/codex") result = await service.updates(await body(req, 500));
    else if (!post && tail === "/history/targets")
      result = { ...await service.historyOperation("targets"), displayName: owner.workspace.name };
    else if (post && tail === "/history/export") result = await service.historyOperation("export", await body(req, 512));
    else if (post && tail === "/history/restore") result = await service.historyOperation("restore", await body(req, historyLimit));
    else if (post && tail === "/history/notebook") result = await service.decisionPage(await body(req, 1024));
    else if (post && tail === "/history/calls") result = await service.sessions(await body(req, 2048));
    else if (post && tail === "/history/search") result = await service.find(await body(req, 2048));
    else if (post && tail === "/call") result = await service.call(await body(req, 20_000));
    else if (!post && tail.startsWith("/history/")) result = await service.history(tail.slice(9));
    else if (!post && tail.startsWith("/image/")) result = await service.image(tail.slice(7));
    else if (!post && /^\/wait\/\d{1,12}(?:\/\d{1,15}(?:\/(?:first|idle|[a-f0-9-]{36}))?)?$/.test(tail)) {
      const [revision, version] = tail.slice(6).split("/").map(Number);
      result = await service.wait(revision, version, tail.slice(6).split("/")[2]);
    }
    else throw new RequestError(400, "Unknown assistant command.");
    if (active !== owner) throw new RequestError(409, "Workspace changed.");
    return json(200, result);
  }
  if (active && !post && path === prefix + "storage/" + active.workspace.id)
    return json(200, { ...(await inspectStorage(data, active.workspace.id, desktop)), upgrade: await inspectUpgrade(data) });
  if (active && !post && path === prefix + "system/" + active.workspace.id)
    return json(200, await system(data));
  if (active && !post && path === prefix + "activity/" + active.workspace.id) {
    const events = await Promise.all([
      active.layouts.log(),
      active.todos.log(),
      active.calendars.log(),
      active.deadlines.log(),
    ]);
    const links = (await active.integrations.log()).map((e) => ({
      area: "integrations",
      at: e.at,
      action: { connect: "Connected", edit: "Updated", remove: "Disconnected" }[e.action],
      target: providers[e.source as Source],
    }));
    return json(
      200,
      [
        { area: "home", at: Date.parse(active.workspace.createdAt), action: "Created workspace" },
        ...events.flat(),
        ...links,
      ]
        .filter((e) => Number.isFinite(e.at))
        .sort((a, b) => b.at - a.at)
        .slice(0, 3000),
    );
  }
  if (active && post && path === prefix + "detect-sources/" + active.workspace.id) {
    const home = process.env.ATLAS_USER_HOME;
    if (preview || !home) throw new RequestError(403, "Use your local Atlas install to check tool folders.");
    if (!localHintRequest.safeParse(await body(req, 256)).success)
      throw new RequestError(400, "Check the local detection request.");
    return json(200, await detectSources(home));
  }
  if (active && !post && path === prefix + "connection-version/" + active.workspace.id)
    return json(200, { version: active.integrations.version });
  if (active && post && path === prefix + "google-sign-in/" + active.workspace.id) {
    const cmd = googleRequest.safeParse(await body(req, 2048));
    if (!cmd.success) throw new RequestError(400, "Check the Google Desktop client file or sign-in request.");
    return json(200, await active.integrations.authorizeGoogle(cmd.data));
  }
  if (active && post && path === prefix + "microsoft-sign-in/" + active.workspace.id) {
    const cmd = microsoftRequest.safeParse(await body(req, 2048));
    if (!cmd.success) throw new RequestError(400, "Check the Microsoft application ID or sign-in request.");
    return json(200, await active.integrations.authorize(cmd.data));
  }
  if (active && post && path === prefix + "calendar-choices/" + active.workspace.id) {
    if (preview) throw new RequestError(403, "Calendar accounts are disabled in this isolated preview.");
    const cmd = calendarChoicesRequest.safeParse(await body(req, 10000));
    if (!cmd.success) throw new RequestError(400, "Choose a calendar provider and one sign-in method.");
    return json(200, await active.integrations.calendarChoices(cmd.data));
  }
  if (active && post && path === prefix + "codex-counter-dates/" + active.workspace.id) {
    if (preview) throw new RequestError(403, "Counter dates require a local installation.");
    const owner = active;
    const cmd = counterDatesRequest.safeParse(await body(req, 2048));
    if (!cmd.success) throw new RequestError(400, "Choose one current Codex record.");
    const result = await owner.integrations.counterReview.inspect(cmd.data, () =>
      Promise.all([owner.planner.get(), owner.todos.get()]),
    );
    if (owner !== active) throw new RequestError(409, "Switch back to the original workspace.");
    return json(200, result);
  }
  if (active && post && path === prefix + "todoist-review/" + active.workspace.id) {
    if (preview) throw new RequestError(403, "Account review is disabled in this isolated preview.");
    const cmd = todoistReviewRequest.safeParse(await body(req, 1024));
    if (!cmd.success) throw new RequestError(400, "Review one linked Todoist task at a time.");
    const owner = active;
    const result = await owner.integrations.reviewTodoist(cmd.data, owner.todos.get);
    if (owner !== active) throw new RequestError(409, "Switch back to the original workspace.");
    return json(200, todoistReviewReply.parse(result));
  }
  if (active && path === prefix + "connections/" + active.workspace.id) {
    const watch = req instanceof Request ? req.headers.get("x-atlas-watch") : req.headers["x-atlas-watch"];
    if (!post) return json(200, packSources(await active.integrations.get(), watch));
    const cmd = connectionCommand.safeParse(await body(req, 12000));
    if (!cmd.success) throw new RequestError(400, "Check the source, address and connection settings.");
    if (
      typeof watch === "string" &&
      watch.startsWith(guardedWatch) &&
      cmd.data.expectedRevision === undefined
    )
      throw new RequestError(409, "Reload the connection before making changes.");
    const owner = active;
    let removedGitlab = false;
    const results = await owner.integrations.command(cmd.data, (source) => {
      removedGitlab = source === "gitlab";
    });
    if (owner !== active) throw new RequestError(409, "Switch back to the original workspace.");
    const id =
      cmd.data.action === "refresh" || cmd.data.action === "calendarVisibility"
        ? cmd.data.id
        : cmd.data.action !== "remove"
          ? cmd.data.config.id
          : null;
    const source = results.sources.find((s) => s.config.id === id);
    if (cmd.data.action === "remove" && removedGitlab) {
      await owner.records.refreshSource(cmd.data.id);
    } else if (
      source &&
      (cmd.data.action !== "refresh" ||
        !cmd.data.expectedRevision ||
        cmd.data.expectedRevision === source.configRevision) &&
      (source.config.source === "gitlab" ||
        (source.data &&
          !source.error &&
          (source.data.milestones.length ||
            source.data.items.some((r) => ["issue", "task", "review"].includes(r.kind)))))
    )
      await owner.records.refreshSource(source.config.id);
    return json(200, packSources(results, watch));
  }
  if (active && !post) {
    const stamp = req instanceof Request ? req.headers.get("x-atlas-watch") : req.headers["x-atlas-watch"];
    if (typeof stamp === "string") {
      for (const kind of ["planner", "todos"] as const) {
        if (path === prefix + kind + "/" + active.workspace.id)
          return json(200, await active.records.snapshot(kind, stamp));
      }
      for (const [kind, read] of Object.entries(active.watched)) {
        if (path === prefix + kind + "/" + active.workspace.id) return json(200, await read(stamp));
      }
    }
  }
  if (active && post && path === prefix + "apply-setup/" + active.workspace.id) {
    const command = applySetupCommand.safeParse(await body(req, setupRequestBytes));
    if (!command.success) throw new RequestError(400, "Review the proposed items and their linked dates.");
    return json(200, await active.records.applySetup(command.data));
  }
  if (active && path === prefix + "planner/" + active.workspace.id) {
    if (!post) return json(200, await active.planner.get());
    const cmd = plannerCommand.safeParse(await body(req, 1_400_000));
    if (!cmd.success) throw new RequestError(400, "Check your entries, dates and links.");
    return json(200, await active.planner.command(cmd.data));
  }
  if (active && path === prefix + "home-layouts/" + active.workspace.id) {
    if (!post) return json(200, await active.layouts.get());
    const cmd = await body(req, 420000);
    if (
      !exactFields(cmd, ["expectedRevision", "preferences"]) ||
      typeof cmd.expectedRevision !== "number" ||
      !Number.isSafeInteger(cmd.expectedRevision) ||
      cmd.expectedRevision < 0 ||
      !isSharedHome(cmd.preferences)
    )
      throw new RequestError(400, "Check the layout settings.");
    const result = await active.layouts.update(cmd.expectedRevision, cmd.preferences);
    return json(result.status, result.data);
  }
  if (active && !post && path === prefix + "claude-context/" + active.workspace.id)
    return json(
      200,
      preview ? { status: "off" } : await claudeContext(desktop ? process.env.ATLAS_SNAPSHOT_DIR! : data),
    );
  if (active && post && path === prefix + "claude-setup/" + active.workspace.id) {
    const home = process.env.ATLAS_USER_HOME;
    if (preview || !home) throw new RequestError(403, "Use your local Atlas install to prepare Claude Code.");
    if (!z.object({ action: z.literal("prepare") }).strict().safeParse(await body(req, 256)).success)
      throw new RequestError(400, "Check the Claude Code setup request.");
    try {
      const helper = fileURLToPath(new URL("../claude-statusline.mjs", import.meta.url));
      return json(200, await claudeSetup(home, helper, desktop));
    } catch {
      throw new RequestError(422, "Check the bundled Claude Code helper and its installation path.");
    }
  }
  if (active && !post && path === prefix + "claude-quota/" + active.workspace.id)
    return json(
      200,
      preview ? { status: "off" } : await claudeQuota(desktop ? process.env.ATLAS_SNAPSHOT_DIR! : data),
    );
  if (active && !post && path === prefix + "quota/" + active.workspace.id)
    return json(200, preview ? { status: "off" } : await quota());
  if (active && post && path === prefix + "projects/" + active.workspace.id) {
    const cmd = projectCommand.safeParse(await body(req, 196608));
    if (!cmd.success) throw new RequestError(400, "Check the project details, milestones and links.");
    return json(200, await active.todos.command(cmd.data));
  }
  if (active && post && path === prefix + "github/" + active.workspace.id)
    return json(200, await checkGithub(await body(req, 1024)));
  if (active && path === prefix + "calendars/" + active.workspace.id) {
    if (!post) return json(200, await active.calendars.get());
    const cmd = calendarCommand.safeParse(await body(req, maxCalendarBytes * 2 + 4096));
    if (!cmd.success) throw new RequestError(400, "Check the calendar name, color and source.");
    if (
      preview &&
      (cmd.data.action === "refresh" ||
        ((cmd.data.action === "add" || cmd.data.action === "replace") && cmd.data.provider !== "file"))
    )
      throw new RequestError(403, "Calendar subscriptions are private. Use a test ICS file in this preview.");
    return json(200, await active.calendars.command(cmd.data));
  }
  if (active && post && path === prefix + "task-transfer/" + active.workspace.id) {
    const cmd = todoCommand.safeParse(await body(req, 24_000_000));
    if (!cmd.success || cmd.data.action !== "transfer")
      throw new RequestError(400, "Check the imported tasks and file size.");
    return json(200, await active.todos.command(cmd.data));
  }
  if (active && path === prefix + "todos/" + active.workspace.id) {
    if (!post) return json(200, await active.todos.get());
    const cmd = todoCommand.safeParse(await body(req, 700000));
    if (!cmd.success || cmd.data.action === "transfer")
      throw new RequestError(400, "Check the task name, project, due date and repeat schedule.");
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
const assets = new Map<string, Asset>();
if (!preview) {
  for (const helper of ["atlas-mcp.mjs", "atlas-usage.mjs"])
    assets.set("/" + helper, await assetFor(helper, "text/plain; charset=utf-8", false));
}
for (const [file, type] of Object.entries({
  "index.html": "text/html; charset=utf-8",
  "app.js": "text/javascript",
  "app.css": "text/css",
  "guides.json": "application/json; charset=utf-8",
  "atlas/home-twin-confident-breath-v1.png": "image/png",
  "atlas/home-twin-confident-breath-v1.webm": "video/webm",
  "atlas/home-twin-casual-breath-v1.png": "image/png",
  "atlas/home-twin-casual-breath-v1.webm": "video/webm",
  "atlas/home-twin-arms-crossed-breath-v1.png": "image/png",
  "atlas/home-twin-arms-crossed-breath-v1.webm": "video/webm",
  "atlas/horizon.svg": "image/svg+xml",
  "atlas/launch.js": "text/javascript",
  "atlas/launch.css": "text/css",
  "atlas/brand/atlas-wordmark.svg": "image/svg+xml",
  "atlas/icon.svg": "image/svg+xml",
  "fonts/inter/Inter-Regular-latin-v1.woff2": "font/woff2",
  "fonts/inter/Inter-Medium-latin-v1.woff2": "font/woff2",
  "fonts/inter/Inter-SemiBold-latin-v1.woff2": "font/woff2",
  "fonts/rajdhani/Rajdhani-SemiBold-latin-v1.woff2": "font/woff2",
  "fonts/inter/Inter-Regular.woff2": "font/woff2",
  "fonts/inter/Inter-Medium.woff2": "font/woff2",
  "fonts/inter/Inter-SemiBold.woff2": "font/woff2",
  "fonts/rajdhani/Rajdhani-SemiBold.ttf": "font/ttf",
})) {
  assets.set("/" + file, await assetFor(file, type, !desktop));
}
declare const __ATLAS_MODULES__: { shared: string; workspace: string };
const modules = __ATLAS_MODULES__;
for (const [file, name] of Object.entries(modules)) {
  assets.set("/" + name, await assetFor(file + ".js", "text/javascript", !desktop));
}
// Deliver the wordmark and recovery controls with the initial document. They
// must survive a lost network after navigation, even before React is ready.
// Only this fixed, normalized script from the installed application is trusted.
const startScript = assets.get("/atlas/launch.js")!.bytes.toString().replace(/\r\n?/g, "\n");
const startStyle = assets.get("/atlas/launch.css")!.bytes.toString();
const startLogo = assets.get("/atlas/brand/atlas-wordmark.svg")!.bytes.toString("base64");
if (/<\/script/i.test(startScript) || /<\/style/i.test(startStyle)) throw Error("Check startup assets");
const launchHash = createHash("sha256").update(startScript).digest("base64");
if (!desktop) {
  const page = assets.get("/index.html")!;
  page.bytes = Buffer.from(
    page.bytes
      .toString()
      .replace('<html lang="en"', host ? '<html lang="en" data-atlas-host="true"' : preview ? '<html lang="en" data-atlas-preview="true"' : '<html lang="en"')
      .replace(
        /"(\/(?:app\.(?:js|css)|atlas\/(?:icon\.svg)))"/g,
        (_, name) => '"' + name + "?v=" + assets.get(name)!.version + '"',
      ),
  );
}
// First run needs only the shared UI and setup. A configured workspace
// requests the dashboard module concurrently with the small entry point.
const index = assets.get("/index.html")!;
function indexFor(workspace: boolean) {
  const preload = (file: string) => '<link rel="modulepreload" href="/' + file + '" />';
  // Only the landing page is guaranteed to use these two fonts. Home may
  // use the owner's alternative theme or custom typography on this device.
  const extras = workspace
    ? preload(modules.workspace)
    : ["Medium", "SemiBold"]
        .map(
          (w) =>
            '<link rel="preload" as="font" type="font/woff2" crossorigin href="/fonts/inter/Inter-' +
            w +
            '-latin-v1.woff2" />',
        )
        .join("") + '<link rel="preload" as="image" href="/atlas/horizon.svg" />';
  const html = index.bytes
    .toString()
    .replace('src="/atlas/brand/atlas-wordmark.svg"', 'src="data:image/svg+xml;base64,' + startLogo + '"')
    .replace("<!-- launch-styles -->", () => "<style>" + startStyle + "</style>")
    .replace("<!-- launch-script -->", () => "<script>" + startScript + "</script>")
    .replace("</head>", (host ? '<link rel="manifest" href="/atlas.webmanifest"><meta name="theme-color" content="#04111c">' : "") + preload(modules.shared) + extras + "</head>");
  return Buffer.from(html);
}
const setupHtml = indexFor(false),
  homeHtml = indexFor(true);
const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    (host ? "manifest-src 'self'; " : "") + "default-src 'none'; script-src 'self' 'sha256-" +
    launchHash +
    "'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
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
    if (page || path === "/index.html")
      return { status: 200, type: index.type, body: active || problem ? homeHtml : setupHtml };
    const asset = assets.get(path);
    if (asset) return { status: 200, type: asset.type, body: asset.bytes };
    if (navigation && path.startsWith("/LOCAL/")) return { status: 302, type: "text/plain", body: "" };
    throw new RequestError(404, "Not found.");
  } catch (error) {
    if (
      error instanceof LocalError ||
      error instanceof RequestError ||
      error instanceof DeadlineError ||
      error instanceof TodoError ||
      error instanceof GithubError ||
      error instanceof CalendarError
    )
      return json(error.status, { error: error.message });
    return json(503, { error: "Could not read or save your workspace. Check available disk space." });
  }
}

// Electron intercepts this origin internally. Desktop mode never binds a TCP port.
export async function desktopRequest(req: Request) {
  const url = new URL(req.url);
  if (!desktop || url.origin !== "https://atlas.invalid") return new Response(null, { status: 403 });
  const result = await route(req, url.pathname, req.mode === "navigate");
  if (result.status === 302) return Response.redirect(url.origin + "/LOCAL/workspace/home");
  return new Response(typeof result.body === "string" ? result.body : new Uint8Array(result.body), {
    status: result.status,
    headers: { ...headers, "Content-Type": result.type },
  });
}

if (!desktop) {
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    const site = req.headers["sec-fetch-site"];
    const navigation = req.headers["sec-fetch-mode"] === "navigate";
    const verified = await host?.authorize(req).catch(() => undefined);
    const access = verified?.access;
    const invalid =
      req.headers.host !== address ||
      (req.headers.origin !== undefined && req.headers.origin !== origin) ||
      (req.method === "POST" && req.headers.origin !== origin) ||
      (site && site !== "none" && site !== "same-origin" && !navigation);
    const path = req.url?.split("?")[0] ?? "";
    if (host && verified && !invalid) {
      const { peer, config } = verified;
      const api = "/api/host/";
      const send = (status: number, body: unknown, type = "application/json") => {
        res.writeHead(status, {...headers,"Content-Type":type});
        res.end(typeof body === "string" ? body : JSON.stringify(body));
      };
      if (req.method === "GET") {
        if (path === api+"discovery") return send(200,host.pairing.status(config,peer));
        if (path === api+"requests") {
          const requests=host.pairing.inbox(config,peer);
          return requests ? send(200,{requests}) : send(403,{error:"Only the host can approve devices."});
        }
        if (path === api+"pairing.js") return send(200,requestScript,"text/javascript");
        if (!access && navigation) return send(403,requestPage,"text/html; charset=utf-8");
      }
      if (req.method === "POST" && path.startsWith(api) && req.headers["x-atlas-pair"]==="1" &&
          (!site || site==="same-origin" || site==="none")) {
        const action=path.slice(api.length);
        const status=host.pairing.action(config,peer,action);
        if (status!==200) return send(status,{error:"Could not change device access."});
        return send(200,action.startsWith("requests/") ? {ok:true} : host.pairing.status(config,peer));
      }
    }
    const forbidden = invalid || (host ? !access : privateServer && "accepts" in privateServer ? !privateServer.accepts(req) : req.socket.remoteAddress !== "127.0.0.1");
    const file = !forbidden && req.method === "GET" && path !== "/index.html" && assets.get(path);
    if (file) {
      sendAsset(req, res, file, headers);
      return;
    }
    if (host && forbidden && navigation) {
      res.writeHead(403, { ...headers, "Content-Type": "text/html; charset=utf-8" });
      res.end('<html lang="en"><title>Atlas Host</title><body style="color:#cee6f3;background:#04101a;font:17px system-ui;margin:16vh auto;max-width:30rem;padding:2rem"><h1>Atlas Host</h1><p>This device has no access. Check your Tailscale account and ask the host owner to approve this computer.</p><a style="color:#43dbe7" href="/">Try again</a></body></html>');
      return;
    }
    // A long poll may span revocation. Check membership again before
    // returning even the workspace identifier or approval badge.
    if (host && !forbidden && verified && req.method === "GET" && path === "/api/host/changes") {
      const version = await host.wait(new URLSearchParams(req.url?.split("?")[1]).get("since") ?? "", res);
      if (res.destroyed) return;
      const current = await host.authorize(req).catch(() => undefined);
      const allowed = current?.access && current.peer.id === verified.peer.id;
      res.writeHead(allowed ? 200 : 403, {...headers,"Content-Type":"application/json"});
      res.end(JSON.stringify(allowed ? {version, workspace:active?.workspace.id ?? null,
        pending:host.pairing.inbox(current.config,current.peer)?.length} : {error:"Device not approved."}));
      return;
    }
    const result = forbidden
      ? json(403, { error: host ? "Device not approved." : "Open Atlas from this computer." })
      : host && req.method === "GET" && path === "/api/host/devices"
        ? json(200, access)
      : host && req.method === "GET" && path === "/atlas.webmanifest"
        ? { status: 200, type: "application/manifest+json", body: JSON.stringify({
            name: "Atlas Host", short_name: "Atlas", start_url: "/", scope: "/", display: "standalone",
            background_color: "#04111c", theme_color: "#04111c",
            icons: [{ src: "/atlas/icon.svg", sizes: "any", type: "image/svg+xml" }],
          }) }
      : await route(req, path, navigation);
    if (host && req.method === "POST" && result.status >= 200 && result.status < 300 &&
        (path.startsWith("/api/workspace/setup") || path === "/api/workspace/startup" ||
         (path.startsWith(prefix) && /^(todos|projects|task-transfer|planner|calendars|deadlines|home-layouts|connections|workspaces|apply-setup|recovery)\//.test(path.slice(prefix.length)))))
      host.changed();
    if (res.destroyed) return;
    if (result.status === 302) res.setHeader("Location", "/LOCAL/workspace/home");
    res.writeHead(result.status, {
      ...headers,
      "Content-Type": result.type,
      "Content-Length": Buffer.byteLength(result.body),
    });
    res.end(result.body);
  });
  server.once("error", () => {
    console.error("Atlas could not start. Check the port and try again.");
    process.exitCode = 1;
  });
  const ready = async () => {
    if(!preview&&!privateServer&&process.env.ATLAS_CHATGPT_BROWSER==="1"){
     const workspace=assistantProviders.ATLAS_ASSISTANT_WORKSPACE,extension=assistantProviders.ATLAS_ASSISTANT_BROWSER_ID;
     try{
      if(!workspace||!extension||!z.uuid().safeParse(workspace).success||!/^[a-p]{32}$/.test(extension))throw Error();
      const bridge=new BrowserBridge(workspace,extension,()=>active?.workspace.id===workspace&&!problem,async grant=>{
        if(!active||active.workspace.id!==workspace||exclusive)return;
        writing++;
        try{await assistant(active).browserEvent(grant);}finally{writing--;}
      });
      const socket=await listenBrowser(data,bridge);
      browserBridge=bridge;
      socket.once("close",()=>{bridge.disconnect();if(browserBridge===bridge)browserBridge=undefined;});
     }catch{console.error("ChatGPT browser access is off. Check the browser ID, owner workspace and private folder.");}
    }
    if (!preview && !privateServer && process.env.ATLAS_COMPANION === "1") {
      try {
        companion = await startCompanion(data, assistantProviders, {
          current: () => active && !problem && active.workspace.id === assistantProviders.ATLAS_ASSISTANT_WORKSPACE
            ? {workspace:active.workspace.id, journal:assistant(active)} : undefined,
          read: body,
          write: async (run) => {
            if (exclusive) throw new LocalError(409, "Wait for the current update to finish.");
            writing++;
            try { return await run(); } finally { writing--; }
          },
        });
      } catch {
        console.error("Private device access is off. Check the owner, workspace, private folder and companion settings.");
      }
    }
    const bound = server.address();
    if (host && bound && typeof bound !== "string") {
      console.log("Atlas Host ready on " + bound.port);
      if (process.send) {
        process.on("disconnect", () => { server.close(); server.closeAllConnections(); });
        process.send({ port: bound.port });
      }
    }
    else console.log("Atlas is ready at " + origin);
  };
  if (privateServer && "socket" in privateServer) server.listen(privateServer.socket, ready);
  else server.listen(port, "127.0.0.1", ready);
}
