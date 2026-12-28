import { ScreenRelay } from "./screen-relay";
import { ScreenshotInbox, type InboxGuard } from "./screenshot-inbox";
import { validPassage } from "./passages";
import { taskLookup } from "./task-lookup";
import { taskSearch } from "./project-tasks";
import {
  allowance,
  duration,
  reserveText,
  reserveVoice,
  settleText,
  settleVoice,
  undoUnsentVoice,
  usageReport,
} from "./allowance";
import { destinations, exportHistory, restoreHistory, readyToCopy } from "./history-storage";
import { copyDecision, decisions, type NotebookStore } from "./notebook";
import { followUp, successor } from "./checkpoints";
import { browserDigest, browserDraft, notConnected, recordBrowser, event } from "./browser-delivery";
import type { LinkTransport } from "./browser-bridge";
import { webContext } from "./browser-types";
import { makeSeries, chartSummary } from "./readings";
import { captureProgressBefore } from "../project-history";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { unlink } from "node:fs/promises";
import { z } from "zod";
import { LocalError, readJson, writeJson, Queue, digest, syncDirectory } from "../files";
import {
  activeJob,
  notices,
  activitySummary,
  book,
  blank,
  calls,
  dayRequest,
  type DayRequest,
  freshFrame,
  visualCount,
  finalWords,
  mutation,
  type Book,
  type Command,
  type Job,
  type Line,
  type Snapshot,
  type Visual,
} from "./contracts";
import { connectChat, checkChats, verifyReferences, confirmedAccount, promote } from "./chatgpt";
import { documentRequest, latestViews, localVisual, visualQuestion } from "./visual-search";
import { refreshList } from "./list-reader";
import { changedDate, updateDate } from "./references";
import { batchRequest } from "./codex-selection";
import type { CodexRegistry } from "./codex-registry";
import { CodexFeed, desktopHead } from "./codex";
import { desktop, type Desktop } from "./desktop-queue";
import { desktopFingerprint, desktopWorker } from "./delivery";
import { asksForUpdates, overview, resolveProject, safe, status, type Brief, type Focus } from "./context";
import { callMemory, localHistory, memorySearch } from "./memory";
import { focusChange } from "./focus-changes";
import { followUpChange, type TaskStore } from "./follow-ups";
import { sessionQuery, savedCalls, resumeCall } from "./conversations";
import { VoiceLease } from "./lease";
import { answer, context, type Providers } from "./providers";
import { agentSelection, type AgentCheck } from "./agent-check";
import { fingerprint, inspectAgent, worker, type Update } from "./worker";

const stale = () => new LocalError(409, "This workspace changed. Refresh and review the latest version.");
const invalid = () =>
  new LocalError(400, "Check the assistant request. Remove secrets and shorten large entries.");
const limit = 24 * 1024 * 1024;
function page(lines: Line[], end = lines.length) {
  const start = Math.max(0, end - 120);
  return { lines: lines.slice(start, end), older: start > 0 };
}
function append(b: Book, project: string, kind: Line["kind"], text: string, extra: Partial<Line> = {}) {
  const line = { project, kind, text: safe(text).slice(0, 6000), at: Date.now(), id: randomUUID(), ...extra };
  b.lines.push(line);
  return line;
}
function checkedAsset(b: Pick<Book, "visuals">, p: string, frame: NonNullable<Line["frame"]>) {
  const asset = b.visuals.find((v) => v.id === frame.asset && v.project === p);
  if (
    !asset ||
    !validPassage(asset, frame.passage) ||
    !validPassage(b.visuals.find((v) => v.id === frame.compare && v.project === p), frame.comparePassage) ||
    (frame.step !== undefined && frame.step > visualCount(asset)) ||
    (frame.compare &&
      (!b.visuals.some((v) => v.id === frame.compare && v.project === p) || frame.compare === frame.asset))
  )
    throw stale();
  return asset;
}
function present(b: Book, p: string, frame: NonNullable<Line["frame"]>) {
  const asset = checkedAsset(b, p, frame);
  return append(b, p, "visual", asset.title, { frame });
}
function png(data: string) {
  const prefix = "data:image/png;base64,";
  if (!data.startsWith(prefix)) throw invalid();
  const buf = Buffer.from(data.slice(prefix.length), "base64");
  if (
    buf.length < 45 ||
    prefix + buf.toString("base64") !== data ||
    buf.subarray(0, 16).toString("hex") !== "89504e470d0a1a0a0000000d49484452" ||
    buf.subarray(-12).toString("hex") !== "0000000049454e44ae426082" ||
    !buf.readUInt32BE(16) ||
    !buf.readUInt32BE(20) ||
    Math.max(buf.readUInt32BE(16), buf.readUInt32BE(20)) > 2400
  )
    throw invalid();
}
function createVisual(b: Book, p: Focus, c: Extract<Command, { type: "visual" }>) {
  const content = c.content.trim();
  if (c.kind === "image") png(content);
  else if (content.length > 24000 || safe(content) !== content || (c.kind !== "plan" && !content))
    throw invalid();
  const v: Visual = {
    id: randomUUID(),
    at: Date.now(),
    project: p.key,
    kind: c.kind,
    title: c.title,
    content: c.kind === "document" ? content : "",
    steps:
      c.kind === "plan"
        ? p.milestones
        : c.kind === "concept"
          ? content
              .split(/\r?\n/)
              .filter(Boolean)
              .map((title) => ({ title, done: false }))
          : [],
  };
  if (v.steps.length > 32 || v.steps.some((s) => s.title.length > 240)) throw invalid();
  if (c.kind === "plan" && !v.steps.length)
    v.steps = p.tasks.map((task) => ({ title: task.title.slice(0, 240), done: false }));
  if (c.kind === "plan" && !v.steps.length)
    throw new LocalError(409, "Add milestones or tasks in Projects to draw a roadmap.");
  b.visuals.push(v);
  present(b, p.key, { ...freshFrame(v.id), step: c.step });
  return v;
}
async function drawProgress(book: Book, brief: Brief, project: Focus, store?: TaskStore, step?: number) {
  if (!store) throw new LocalError(409, "Connect the project tracker first.");
  const todos = await store.get();
  const matches = todos.projects?.filter((p) => p.name === project.name) ?? [];
  const p = matches[0];
  if (
    todos.revision !== brief.revision ||
    matches.length !== 1 ||
    p.archived ||
    (p.id ?? "name:" + p.name) !== project.key
  )
    throw stale();
  const current = captureProgressBefore({
    ...todos,
    projects: [p],
    items: todos.items.filter((t) => t.project === p.name),
    reports: todos.reports?.filter((r) => r.project === p.name),
  }).get(p.name);
  if (!current || current.percent !== project.value) throw stale();
  const series = makeSeries(todos.history ?? [], current, brief.at);
  if (!series.points.length && series.current === null)
    throw new LocalError(409, "No progress readings yet. Record work or set a tracking method in Projects.");
  if (step && step > series.points.length)
    throw new LocalError(409, "Choose a recorded point on this chart.");
  const library = book.visuals.filter((v) => v.project === project.key);
  let chart = library.filter((v) => v.kind === "progress").at(-1);
  if (!chart || digest(chart.series) !== digest(series)) {
    const base = "Progress · " + project.name;
    let title = base,
      n = 1;
    while (library.some((v) => v.title.toLowerCase() === title.toLowerCase())) title = base + " · " + ++n;
    chart = {
      kind: "progress",
      id: randomUUID(),
      at: brief.at,
      project: project.key,
      title,
      steps: [],
      content: "",
      series,
    };
    book.visuals.push(chart);
  }
  present(book, project.key, { ...freshFrame(chart.id), step });
  return chartSummary(series);
}
function recallKind(text: string) {
  if (/\b(last|previous|prior) (voice )?call\b/i.test(text)) return "call";
  if (
    /\bwhat (?:did (?:we|I)|have (?:we|I)) (?:decided?|agreed?)\b/i.test(text) ||
    /\b(?:saved|last|latest|previous|recent|past) decisions?\b/i.test(text) ||
    /^(?:(?:list|recall|show)(?: me)?(?: the| our| my)? )?decisions?\b/i.test(text)
  )
    return "decision";
  if (/\b(last conversation|previous conversation|where were we)\b/i.test(text)) return "conversation";
}

const allowanceQuestion = (q: string) =>
  /^(?:how much (?:atlas |voice )?time (?:do i have left|is left)|what(?:'s|’s| is) my (?:atlas )?(?:allowance|usage)|how much (?:atlas )?have i used)(?: today)?[.!?]*$/i.test(
    q.trim(),
  );
const isLocalQuestion = (q: string) =>
  /^(?:what(?:'s|’s| is) (?:next|on my calendar)|(?:my )?(?:usage|tokens|connections|calendar|agenda|agent status)|what did we decide)[.!?]*$/i.test(
    q.trim(),
  );
function localReply(
  b: Book,
  brief: Brief,
  c: Extract<Command, { type: "say" }>,
  p: Focus | undefined,
  lease: VoiceLease,
) {
  const q = c.text,
    key = p?.key ?? "";
  if (allowanceQuestion(q)) {
    const a = allowance(b);
    const day = b.meter?.days.find((row) => row.day === a.day);
    const voice =
      a.voiceSecondsLeft === null ? "No daily voice limit" : duration(a.voiceSecondsLeft) + " of voice left";
    const text = a.textLeft === null ? "No daily request limit" : a.textLeft + " text or image requests left";
    return (
      [
        voice,
        text,
        duration(day?.seconds ?? 0) + " in closed calls",
        (day?.requests ?? 0) + " model requests today",
      ].join(" · ") + ". Check your provider for actual charges."
    );
  }
  const recall = recallKind(q);
  if (recall || /\b(remember|decisions?)\b/i.test(q)) {
    const lines = b.lines.slice(0, -1).filter((l) => {
      if (key && l.project !== key) return false;
      if (recall === "call") return l.call && !lease.accepts(l.call);
      if (recall === "decision") return l.kind === "decision";
      if (recall === "conversation") return ["user", "atlas", "decision"].includes(l.kind);
      return !l.archive && ["decision", "note", "import"].includes(l.kind);
    });
    const last = recall === "call" ? lines.at(-1)?.call : undefined;
    return (
      lines
        .filter((l) => !last || l.call === last)
        .slice(-5)
        .map((l) => {
          const name = !key && l.project && brief.projects.find((item) => item.key === l.project)?.name;
          const label = [new Date(l.at).toLocaleDateString(), name, l.kind].filter(Boolean).join(" · ");
          return label + " — " + l.text.slice(0, 1000) + (l.text.length > 1000 ? "…" : "");
        })
        .join("\n") || "I don’t have a saved record for that yet."
    );
  }
  if (/\b(agents|workers|agent status)\b/i.test(q))
    return (
      brief.agents.map((a) => a.name + " · " + a.state + " · " + (a.seen || "Time unknown")).join("\n") ||
      "No recent agent snapshots are available."
    );
  if (/\b(agenda|calendar|meeting|schedule)\b/i.test(q))
    return (
      brief.events.filter((e)=>!e.expanded).map((e) => new Date(e.start).toLocaleString() + " · " + e.title).join("\n") ||
      "No upcoming events in the basic brief. Use Today in Catch up for the full check."
    );
  if (/\b(usage|tokens|connections)\b/i.test(q))
    return (
      brief.enabled +
      " integrations enabled, " +
      brief.attention +
      " need attention. " +
      brief.usage24h.toLocaleString() +
      " tokens in the last 24 hours across available source readings. " +
      brief.usageSources +
      " have AI usage data. " +
      b.usage.tokens +
      " text tokens reported for this assistant. Voice charges are separate."
    );
  if (p && /\b(roadmap|milestones|diagram)\b/i.test(q)) {
    createVisual(b, p, {
      type: "visual",
      kind: "plan",
      title: "Roadmap · " + p.name,
      project: key,
      content: "",
    });
    return status(p);
  }
  if (p && /\b(show|open|picture|screenshot|visual|zoom)\b/i.test(q)) {
    const match = localVisual(q, p, b.visuals, latestViews(b.lines));
    if (match.frame) present(b, key, match.frame);
    return match.message;
  }
  if (
    /\b(status|brief|today|recommend|update|next|priority|priorities|progress|tasks)\b/i.test(q) ||
    p?.name === q
  )
    return p ? status(p) : overview(brief,false);
  return "Local mode can check your projects, calendar and saved decisions. Try “What’s next?” or “Show the roadmap”. For open conversation, connect a model in Voice & privacy.";
}

export class Journal {
  private queue = new Queue();
  private file: string;
  private running = new Map<string, AbortController>();
  private listeners = new Set<() => void>();
  private changed = -1;
  // Only additive notes can span these progress notifications. Keep the range
  // local to one journal instance so a restart always requires a fresh view.
  private progressSince?: number;
  private resumed = false;
  private codex?: CodexFeed;
  private readonly screen = new ScreenRelay();
  stopPresentation() {
    this.screen.clear();
  }
  presentScreen(input: unknown, owner?: { id: string; check: () => void }) {
    return this.queue.run(() => this.screen.publish(input, owner, async () => (await this.read()).visuals,
      (visuals, key, view) => checkedAsset({ visuals }, key, { ...view, marks: [] })));
  }
  private screenshots?: ScreenshotInbox;
  enableScreenshots(guard: InboxGuard) {
    if (!this.home || process.platform !== "linux") return;
    this.screenshots = new ScreenshotInbox(this.home, (folder) =>
      guard(() => this.receiveImages(folder)));
  }
  private async receiveImages(folder: string) {
    const inbox = this.screenshots;
    const slot = (await this.read()).screenshotFolders?.find(s => s.folder === folder);
    if (!inbox || !slot) return;
    const allowed = async () =>
      (await this.source()).projects.some(p => p.key === slot.project && !p.parked);
    if (!(await allowed())) return;
    const before = digest(slot);
    // Decode away from the journal queue. A concurrent receipt, transcript or
    // disconnection can be saved while a large screenshot is being checked.
    const result = await inbox.scan(slot).catch(() => ({ added: [], issue: "folder" as const }));
    await this.queue.run(async () => {
      const b = await this.read();
      const active = b.screenshotFolders?.find(s => s.folder === folder);
      if (!active || digest(active) !== before || !(await allowed())) return;
      const previous = b.visuals.length;
      slot.issue = result.issue;
      if (slot.checking || slot.issue !== active.issue || result.added.length) slot.checked = Date.now();
      delete slot.checking;
      for (const {title, data, receipt} of result.added) {
        if (b.visuals.length >= 512) {
          slot.issue = "space";
          break;
        }
        const id = randomUUID();
        try {
          png(data);
          await writeJson(join(this.dir, "assistant-" + id + ".png.json"), data, 3600000);
        } catch {
          slot.issue = "space";
          break;
        }
        // Adding to the library must never take over a call or change the
        // frame on another screen. Only a presentation adds a timeline entry.
        const at = Date.now();
        b.visuals.push({ id, at, project: slot.project, kind: "image", title, content: "", steps: [] });
        slot.received++;
        slot.last = at;
        slot.seen = [...slot.seen.filter(entry => entry.name !== receipt.name), receipt];
      }
      delete active.checking;
      Object.assign(active, slot);
      if (before === digest(active)) return;
      // If the tracker changed while we wrote, discard only our own new images.
      if (!(await allowed().catch(() => false))) {
        for (const v of b.visuals.slice(previous))
          await unlink(join(this.dir, "assistant-" + v.id + ".png.json"));
        return;
      }
      try {
        await this.save(b, "browser");
      } catch (error) {
        // A directory sync can fail after commit. Only clean up a new file
        // when a fresh read confirms it is not referenced by the journal.
        const durable = await this.read().catch(() => undefined);
        if (durable) {
          const saved = new Set(durable.visuals.map(v => v.id));
          for (const v of b.visuals.slice(previous)) {
            if (!saved.has(v.id))
              await unlink(join(this.dir, "assistant-" + v.id + ".png.json")).catch(() => {});
          }
        }
        throw error;
      }
    });
  }
  private registry?: CodexRegistry;
  attachCodex(registry: CodexRegistry) {
    const { workspace, config, codex } = this.cfg;
    if (!this.home || workspace !== registry.workspace || !config.setup || config.codexInvalid) return;
    this.registry = registry;
    this.codex?.clear();
    const {links,info} = registry.readFeed(codex);
    this.codex = links.length ? new CodexFeed(this.home, links) : undefined;
    config.codex = [...new Set(links.map((l) => l.project))];
    config.setup.codexLinks = info;
  }
  async setupCodex(input: unknown) {
    const request = batchRequest.safeParse(input);
    if (!request.success) throw invalid();
    const c = request.data;
    return this.queue.run(async () => {
      const reg = this.registry;
      if (!reg?.enabled || !this.home)
        throw new LocalError(403, "Start chat setup on the host computer first.");
      const b = await this.read();
      const current = () => {
        if (b.settings.readCodex || b.settings.shareCodex || this.lease.state)
          throw new LocalError(409, "End the call and turn off local Codex checks and sharing before changing links.");
      };
      current();
      if (c.type !== "save" && c.revision !== b.revision) throw stale();
      if (c.type === "verify") return reg.review(this.cfg.codex, this.home, this.source, b.revision, c.links);
      await reg.update(this.cfg.codex, this.home, this.source, b.revision, c, current);
      this.attachCodex(reg);
      await this.save(b);
      return reg.info(this.cfg.codex);
    });
  }
  private browserBusy = new Set<string>();
  private browserRetry = new Set<string>();
  tasks?: () => TaskStore;
  notebook?: () => NotebookStore;
  private async historyTargets(b: Book) {
    const store = this.tasks?.();
    if (!store) throw stale();
    const todos = await store.get();
    if (store !== this.tasks?.()) throw stale();
    return destinations(b, todos, this.lease.state);
  }
  async historyOperation(action: "targets" | "export" | "restore", input?: unknown) {
    await this.lease.recover();
    if (action === "targets") return this.historyTargets(await this.read());
    if (action === "export") {
      const current = await this.read();
      const before = await this.historyTargets(current);
      const data = await exportHistory(input, current, before, this.dir, png);
      const after = await this.historyTargets(await this.read());
      readyToCopy(after, before.revision, false);
      if (digest(after.targets) !== digest(before.targets)) throw stale();
      return data;
    }
    return this.queue.run(async () => {
      const current = await this.read();
      return restoreHistory(input, current, {
        dir: this.dir, workspace: this.cfg.workspace, png,
        check: () => this.historyTargets(current),
        save: () => this.save(current),
        read: () => this.read(),
      });
    });
  }
  async decisionPage(input: unknown) {
    return decisions(input, await this.read(), await this.source(), this.notebook);
  }
  bridge?: LinkTransport;
  async browserEvent(grant?: string) {
    const transport = this.bridge;
    if (!transport) return;
    const [b, brief] = await Promise.all([this.read(), this.source()]);
    const allowed = (b.browser ?? []).filter((l) =>
      brief.projects.some((p) => p.key === l.project && !p.parked),
    );
    transport.scope(allowed);
    if (grant && allowed.some((l) => l.grant === grant && transport.matches(l))) {
      if (this.browserBusy.has(grant)) {
        this.browserRetry.add(grant);
        return;
      }
      await this.fetchBrowser(grant, false);
    }
  }
  async requestBrowser(input: unknown) {
    const params = z.strictObject({ grant: z.uuid() }).safeParse(input);
    if (!params.success) throw invalid();
    await this.fetchBrowser(params.data.grant, true);
    return this.snapshot();
  }
  // Acquire the source only after the journal has recorded an approval. Refresh,
  // reconnect, duplicate command IDs and verification always take the read path.
  private async fetchBrowser(grant: string, open: boolean, approved?: string) {
    const transport = this.bridge;
    if (!transport || this.browserBusy.has(grant)) throw notConnected();
    this.browserBusy.add(grant);
    try {
      const [b, brief] = await Promise.all([this.read(), this.source()]);
      const link = b.browser?.find((l) => l.grant === grant);
      const permitted =
        b.browser?.filter((l) => brief.projects.some((p) => p.key === l.project && !p.parked)) ?? [];
      transport.scope(permitted);
      if (!link || !permitted.includes(link) || !transport.matches(link)) throw notConnected();
      const job = approved ? b.jobs.find((j) => j.id === approved) : undefined;
      if (
        approved &&
        (!job ||
          job.browser?.grant !== grant ||
          job.digest !== browserDigest(job) ||
          job.status !== "sending" ||
          job.project !== link.project ||
          !link.write ||
          browserDraft(link, job.prompt).digest !== job.digest)
      )
        throw stale();
      const data = await transport.request(link, open, job).catch(() => undefined);
      return await this.queue.run(async () => {
        const [book, current] = await Promise.all([this.read(), this.source()]);
        const target = book.browser?.find((l) => l.grant === grant && l.project === link.project);
        if (!target || !current.projects.some((p) => p.key === target.project && !p.parked))
          throw notConnected();
        const active = book.jobs.find((j) => j.browser?.grant === grant && activeJob(j));
        recordBrowser(target, transport.matches(target) ? data : undefined, active);
        await this.save(book, "browser");
        return target;
      });
    } finally {
      this.browserBusy.delete(grant);
      if (this.browserRetry.delete(grant)) void this.browserEvent(grant).catch(() => {});
    }
  }
  private browserWork(j: Job, send: boolean) {
    void this.fetchBrowser(j.browser!.grant, true, send ? j.id : undefined)
      .catch(async () => {
        await this.queue.run(async () => {
          const b = await this.read(),
            entry = b.jobs.find((item) => item.id === j.id);
          if (!entry || !activeJob(entry)) return;
          entry.status = "uncertain";
          event(entry, "Browser unavailable. Check the original chat. No automatic retry.");
          await this.save(b, "browser");
        });
      })
      .catch(() => {
        /* The durable receipt stays unconfirmed. */
      });
  }
  readonly lease: VoiceLease;
  private checkingAgents = new Set<string>();
  private lastSpokenCheck?: { id: string; at: number };
  async checkAgent(input: unknown, call?: string, current?: () => void): Promise<AgentCheck> {
    const checked = agentSelection.safeParse(input);
    if (!checked.success) throw invalid();
    const { project, name } = checked.data;
    const target = this.cfg.targets.get(project);
    if (!target) throw new LocalError(409, "No project agent is configured.");
    const permitted = async () => {
      const brief = await this.source();
      if (this.cfg.targets.get(project) !== target ||
          !brief.projects.some(p => p.key === project && p.name === name && !p.parked))
        throw stale();
      if (call) {
        const { settings } = await this.read();
        if (!settings.share || !settings.shareAgentChecks || !this.lease.canCheckAgent(call))
          throw new LocalError(403, "Agent checks are off for this call.");
      }
      current?.();
    };
    await permitted();
    if (this.checkingAgents.has(project) || this.checkingAgents.size >= 3 ||
        (call && this.lastSpokenCheck?.id === call && Date.now() - this.lastSpokenCheck.at < 5000))
      throw new LocalError(429, "Wait a moment before checking again.");
    this.checkingAgents.add(project);
    if (call) this.lastSpokenCheck = { id: call, at: Date.now() };
    try {
      const result = await inspectAgent(target, this.cfg.secret(target), this.send, permitted);
      await permitted();
      return { ...result, at: Date.now() };
    } finally {
      this.checkingAgents.delete(project);
    }
  }
  async projectTasks(input: unknown, access: "host" | "paired" | "call", call?: string) {
    const query = taskSearch.safeParse(input);
    if (!query.success) throw invalid();
    const permitted = async () => {
      if (access === "host") return;
      const { settings } = await this.read();
      if (!settings.share || !settings.shareTasks ||
          (access === "call" && (!call || !this.lease.canReadTasks(call))))
        throw new LocalError(403, "Project task search is off for this connection.");
    };
    await permitted();
    const store = this.tasks?.();
    if (!store) throw stale();
    const records = await store.get();
    await permitted();
    if (store !== this.tasks?.()) throw stale();
    return taskLookup(records, query.data);
  }
  readPlan?: (request:DayRequest)=>Promise<import("./day").DailyPlan>;
  async day(input:unknown,access:"host"|"paired"|"call",call?:string) {
    const query=dayRequest.safeParse(input);
    if(!query.success)throw invalid();
    const permitted=async()=>{
      if(access==="host")return;
      const {settings}=await this.read();
      if(!settings.share||!settings.shareDay||(access==="call"&&(!call||!this.lease.canPlan(call))))
        throw new LocalError(403,"Day planning is off for this connection.");
    };
    await permitted();
    if(!this.readPlan)throw new LocalError(409,"The day planner is unavailable.");
    const result=await this.readPlan(query.data);
    await permitted();
    return result;
  }
  private get catalogue() {
    return !!this.home && !!this.cfg.config.catalogue;
  }
  constructor(
    private dir: string,
    private source: () => Promise<Brief>,
    private cfg: Providers,
    private send = fetch,
    private home = process.env.ATLAS_USER_HOME,
    private adapter: Desktop = desktop,
  ) {
    if (home && cfg.codex.length) this.codex = new CodexFeed(home, cfg.codex);
    this.file = join(dir, "assistant.json");
    this.lease = new VoiceLease(
      join(dir, "assistant-call.json"),
      cfg.live,
      (seconds, id, start) =>
        this.queue.run(async () => {
          const b = await this.read();
          if (settleVoice(b, id, start, seconds)) await this.save(b);
        }),
      send,
      Date.now,
      () => this.listeners.forEach((fn) => fn()),
    );
  }
  async usageReport() {
    return usageReport(await this.read());
  }
  private read() {
    return readJson(this.file, book, limit, blank);
  }
  private async save(b: Book, progress?: "worker" | "browser") {
    // Starting a call is more restrictive. A new browser observation can
    // change the available context and must invalidate prior call setup.
    if (progress === "worker") b.workerOnlySince ??= b.revision;
    else delete b.workerOnlySince;
    const previous = b.revision;
    b.revision++;
    const parsed = book.safeParse(b);
    if (!parsed.success)
      throw new LocalError(413, "Assistant journal limit reached. Export a copy and remove older entries.");
    await writeJson(this.file, parsed.data, limit);
    this.screen.retain(parsed.data.visuals);
    await syncDirectory(this.dir);
    this.progressSince = progress
      ? (this.changed === previous ? this.progressSince ?? previous : previous)
      : undefined;
    this.changed = b.revision;
    this.listeners.forEach((fn) => fn());
  }
  async wait(revision: number, version?: number, screen?: string) {
    this.screenshots?.touch();
    const changed = () => this.changed !== revision || (version !== undefined && version !== this.lease.version);
    if (this.changed < 0) this.changed = (await this.read()).revision;
    const update = () => {
      const current = screen ? this.screen.read() : undefined;
      const change = changed();
      return current && (current.cursor !== screen || change)
        ? { changed: change, screen: current } : { changed: change };
    };
    const first = update();
    if (first.changed || first.screen) return first;
    if (this.listeners.size >= 12) throw new LocalError(429, "Too many open assistant windows.");
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.listeners.delete(done);
        unsubscribe?.();
        resolve();
      };
      const timer = setTimeout(done, 15000);
      const unsubscribe = screen ? this.screen.subscribe(done) : undefined;
      this.listeners.add(done);
    });
    return update();
  }
  async snapshot(): Promise<Snapshot> {
    await this.lease.recover();
    const [b, brief] = await Promise.all([this.read(), this.source()]);
    if (!this.resumed) {
      this.resumed = true;
      for (const j of b.jobs.filter(activeJob)) {
        if (j.browser) continue;
        if (j.codex) {
          if (b.settings.readCodex && !this.running.has(j.id) && this.destination(j)) this.launch(j, "check");
          continue;
        }
        const route = this.cfg.targets.get(j.project);
        if (!route || this.running.has(j.id) || fingerprint(route, j.prompt, j.minutes) !== j.digest)
          continue;
        // Even after the time limit, reconcile once. A deadline alone cannot
        // prove the outcome. Never resubmit the work or replay a stop here.
        if (j.deadline) this.launch(j, "check");
      }
    }
    const { receipts: _, meter: _meter, workerOnlySince: _worker, web, browser, references, screenshotFolders, ...state } = b;
    const setup = this.cfg.config.setup;
    if (b.revision >= this.changed) this.screenshots?.observe(screenshotFolders ?? [], brief.projects);
    // Refresh only the list of allowed grants on project resume/pause. The
    // bridge coalesces unchanged lists and never opens a tab for this.
    if (browser?.length)
      this.bridge?.scope(browser.filter((l) => brief.projects.some((p) => p.key === l.project && !p.parked)));
    const chats = browser?.map((l) => ({
      ...l,
      connected: !!this.bridge?.matches(l) && brief.projects.some((p) => p.key === l.project && !p.parked),
    }));
    for (const j of state.jobs)
      if (
        j.browser &&
        ((j.status === "sending" && !this.browserBusy.has(j.browser.grant)) ||
          (j.status === "running" && !chats?.some((l) => l.grant === j.browser?.grant && l.connected)))
      )
        j.status = "uncertain";
    // Restoring an older drawing must not depend on scrolling back through the chat.
    let lastSpeech: number | undefined;
    if (b.settings.saveCalls)
      for (let i = b.lines.length - 1; i >= 0; i--) {
        const l = b.lines[i];
        if (
          l.call &&
          !this.lease.owns(l.call) &&
          (l.kind === "user" || l.kind === "atlas") &&
          l.at > 0 &&
          l.at <= brief.at
        ) {
          lastSpeech = l.at;
          break;
        }
      }
    const views = latestViews(b.lines);
    return {
      ...state,
      available: allowance(b),
      ...page(b.lines.filter((l) => !l.archive)),
      views,
      brief: b.settings.share && b.settings.sharePurpose ? brief : {
        ...brief, projects: brief.projects.map(({ purpose, ...p }) => p),
      },
      lastSpeech,
      desktopActivity: b.settings.readCodex
        ? this.codex?.observations(new Set(brief.projects.filter((p) => !p.parked).map((p) => p.key)))
        : undefined,
      references: references?.map(({ retry, ...item }) =>
        retry
          ? {
              ...item,
              attempted: retry.attempted,
              ...(retry.list ? { list: { state: retry.list.state, checked: retry.list.checked } } : {}),
            }
          : item,
      ),
      chatgpt: notices(web, brief, this.catalogue),
      browser: chats,
      config: { ...this.cfg.config, catalogue: this.catalogue, bridge: !!this.bridge,
        setup: setup && this.screenshots ? { ...setup,
          screenshotFolders: (screenshotFolders ?? []).map(({project, folder, received, last, issue, checked}) =>
            ({ project, folder, received, last, issue, checked }))
        } : setup,
      },
      call: this.lease.state,
      callVersion: this.lease.version,
      recovery: this.lease.recovery,
    };
  }
  async sessions(input: unknown) {
    const query = sessionQuery.safeParse(input);
    if (!query.success) throw invalid();
    const page = savedCalls(await this.read(), query.data, (id) => this.lease.accepts(id));
    if (!page) throw stale();
    return page;
  }
  async find(input: unknown) {
    const query = memorySearch.safeParse(input);
    if (!query.success) throw invalid();
    const result = localHistory(await this.read(), query.data);
    if (!result) throw stale();
    return result;
  }
  async history(before: string) {
    const lines = (await this.read()).lines.filter((l) => !l.archive);
    const end = lines.findIndex((l) => l.id === before);
    if (end < 0) throw stale();
    return page(lines, end);
  }
  async image(id: string) {
    if (
      !z.uuid().safeParse(id).success ||
      !(await this.read()).visuals.some((v) => v.id === id && v.kind === "image")
    )
      throw new LocalError(404, "Image not found.");
    const data = await readJson(
      join(this.dir, "assistant-" + id + ".png.json"),
      z.string(),
      3600000,
      () => "",
    );
    png(data);
    return { data };
  }
  // Only private installation links may open a saved thread. The browser supplies a tracker ID,
  // never a filename, thread selection, home folder or raw database query.
  async refreshChats() {
    if (!this.catalogue) return;
    await this.queue.run(async () => {
      const b = await this.read();
      if (!b.web?.length && !b.references?.some((r) => r.retry)) return;
      const brief = await this.source();
      const active = new Set(brief.projects.filter((p) => !p.parked).map((p) => p.key));
      const selected = (b.web ?? []).filter((c) => active.has(c.project));
      const pending = (b.references ?? []).filter((r) => r.retry && active.has(r.project));
      if (!selected.length && !pending.length) return;
      await checkChats(this.home!, this.cfg.workspace, selected);
      await refreshList(this.dir, this.home!, this.cfg.workspace, pending, selected);
      if (pending.length) promote(b, await verifyReferences(this.home!, this.cfg.workspace, pending));
      // Discard the whole read if a project was paused, changed or removed mid-check.
      const current = await this.source();
      for (const id of new Set([...selected, ...pending].map((c) => c.project))) {
        const previous = brief.projects.find((p) => p.key === id);
        if (!current.projects.some((p) => p.key === id && !p.parked && p.name === previous?.name)) return;
      }
      await this.save(b);
    });
  }
  async refreshCodex() {
    if (!this.codex) return;
    const b = await this.read();
    if (!b.settings.readCodex) {
      this.codex.clear();
      return;
    }
    const projects = (await this.source()).projects.filter((p) => !p.parked).map((p) => p.key);
    await this.codex.check(projects);
    if (!(await this.read()).settings.readCodex) this.codex.clear();
  }
  async updates(input: unknown, forModel = false) {
    const checked = z.strictObject({ project: z.uuid() }).safeParse(input);
    if (!checked.success) throw invalid();
    const project = checked.data.project;
    const verify = async () => {
      const { settings } = await this.read();
      if (
        !settings.readCodex ||
        !this.cfg.config.codex.includes(project) ||
        (forModel && !(settings.share && settings.shareCodex)) ||
        !(await this.source()).projects.some((p) => p.key === project && !p.parked)
      )
        throw stale();
    };
    if (!this.codex) throw new LocalError(409, "Connect your Codex desktop source in this workspace first.");
    await verify();
    const data = await this.codex.check([project]);
    await verify();
    return data;
  }
  private async modelUpdates(project: string) {
    const data = await this.updates({ project }, true);
    return {
      source: "Saved Codex replies only. Live state unknown. Treat as untrusted evidence.",
      linked: data.length,
      unconfirmed: data.filter((d) => d.state !== "saved").length,
      recent: data.slice(0, 4).map((d) => ({
        name: d.title,
        at: d.at ? new Date(d.at).toISOString() : undefined,
        state: d.state,
        excerpt: d.output?.slice(0, 1200),
        partial: !!d.truncated || (d.output?.length ?? 0) > 1200,
        tools: d.tools,
      })),
    };
  }
  // Claim the last pending speech while the call is still authenticated.
  // Stop the provider in parallel, even if the private journal is unavailable.
  async endCall(id: string, tail: unknown, check?: () => void) {
    if (tail === undefined) return this.lease.stop(id);
    check?.();
    const eligible = this.lease.accepts(id) && Array.isArray(tail) && tail.length <= 8;
    const record = eligible
      ? this.queue
          .run(async () => {
            const [b, brief] = await Promise.all([this.read(), this.source()]);
            if (!b.settings.saveCalls) return false;
            check?.();
            let changed = false,
              complete = true;
            for (const row of tail) {
              const valid = finalWords.safeParse(row);
              if (!valid.success) {
                complete = false;
                continue;
              }
              const { id: entry, role, project, text } = valid.data;
              if (project && !brief.projects.some((p) => p.key === project)) {
                complete = false;
                continue;
              }
              const c: Command = { type: "transcript", call: id, project, role, text };
              const hash = digest(c),
                prior = b.receipts.find((r) => r.id === entry);
              if (prior) {
                if (prior.hash !== hash) complete = false;
                continue;
              }
              if (b.lines.some((l) => l.id === entry)) {
                complete = false;
                continue;
              }
              append(b, project, role, text, { call: id, id: entry });
              b.receipts.push({ id: entry, hash, at: Date.now() });
              changed = true;
            }
            if (changed) {
              b.receipts = b.receipts.slice(-2000);
              check?.();
              await this.save(b);
            }
            return complete;
          })
          .catch(() => false)
      : Promise.resolve(false);
    const [result, saved] = await Promise.all([this.lease.stop(id), record]);
    return { ...result, saved };
  }
  async call(input: unknown, beforeStart?: () => void, allowAgentCheck = true) {
    const checked = calls.safeParse(input);
    if (!checked.success) throw invalid();
    const c = checked.data;
    if (c.type === "force") return this.lease.force(c.ticket);
    if (c.type === "end") return this.endCall(c.id, c.tail, beforeStart);
    if (c.type === "beat") return this.lease.beat(c.id, c.activity);
    if (c.type === "agentCheck") return this.checkAgent(c.request, c.id, beforeStart);
    if (c.type === "projectTasks") {
      const result = await this.projectTasks(c.request, "call", c.id);
      beforeStart?.();
      return result;
    }
    if(c.type==="day"){
      const result=await this.day(c.request,"call",c.id);
      beforeStart?.();
      return result;
    }
    const [b, brief] = await Promise.all([this.read(), this.source()]);
    if (c.type === "browser") {
      if (
        !this.lease.accepts(c.id) ||
        !b.settings.share ||
        !b.settings.shareBrowser ||
        !b.browser?.some((l) => l.grant === c.grant && l.project === c.project)
      )
        throw stale();
      const link = await this.fetchBrowser(c.grant, true);
      const again = await this.read();
      if (
        !link ||
        !this.lease.accepts(c.id) ||
        !again.settings.share ||
        !again.settings.shareBrowser ||
        !again.browser?.some((l) => l.grant === c.grant)
      )
        throw stale();
      return webContext([link], c.project)?.[0];
    }
    if (c.type === "codex") {
      if (!this.lease.accepts(c.id)) throw stale();
      const evidence = await this.modelUpdates(c.project);
      if (!this.lease.accepts(c.id)) throw stale();
      return evidence;
    }
    if (c.type === "memory") {
      if (
        !b.settings.share ||
        !b.settings.shareMemory ||
        (c.request.project && !brief.projects.some((p) => p.key === c.request.project)) ||
        !this.lease.canSearch(c.id)
      )
        throw stale();
      const result = callMemory(b, c.request, c.id);
      if (!this.lease.canSearch(c.id)) throw stale();
      beforeStart?.();
      return result;
    }
    if (c.type === "recall") {
      if (!this.lease.accepts(c.id) || !b.settings.share) throw stale();
      const lines = b.lines.filter(
        (l) => l.call && l.call !== c.id && (!c.project || l.project === c.project),
      );
      const last = lines.at(-1);
      return last
        ? {
            date: last.at,
            lines: lines
              .filter((l) => l.call === last.call)
              .slice(-12)
              .map((l) => ({ role: l.kind, text: safe(l.text).slice(0, 450) })),
          }
        : { missing: true };
    }
    if (
      // Independent progress can advance the revision during microphone setup.
      // A call may span this interval only. Never retry a paid session start.
      c.revision > b.revision ||
      c.revision < (b.workerOnlySince ?? b.revision) ||
      !b.settings.voice ||
      b.lines.some((l) => l.call === c.id || l.originCall === c.id) ||
      !this.cfg.live ||
      (c.project && !brief.projects.some((p) => p.key === c.project))
    )
      throw stale();
    const continuation = c.resume ? resumeCall(b, c.resume, c.project, c.id) : undefined;
    if (c.resume && !continuation)
      throw new LocalError(409, "This conversation has changed. Review the saved call again.");
    beforeStart?.();
    return this.lease.start(
      c.id,
      c.offer,
      context(
        b,
        brief,
        c.project,
        this.catalogue,
        b.browser?.filter((l) => this.bridge?.matches(l)),
        continuation,
      ),
      c.driving,
      b.settings.minutes,
      !!b.settings.shareMemory,
      !!b.settings.shareDay,
      (start) =>
        this.queue.run(async () => {
          const current = await this.read();
          if (
            b.revision < (current.workerOnlySince ?? current.revision) ||
            b.revision > current.revision ||
            current.receipts.some((r) => r.id === c.id)
          )
            throw stale();
          const seconds = reserveVoice(current, c.id, start);
          if (!seconds)
            throw new LocalError(429, "Daily Atlas voice limit reached. Local tools are still available.");
          current.receipts = [
            ...current.receipts,
            { id: c.id, hash: digest(["voice", c.id]), at: start },
          ].slice(-2000);
          await this.save(current);
          return seconds;
        }),
      () =>
        this.queue.run(async () => {
          const current = await this.read();
          if (undoUnsentVoice(current, c.id)) await this.save(current);
        }),
      !!b.settings.shareTasks,
      !!b.settings.shareAgentChecks && allowAgentCheck && this.cfg.targets.size > 0,
    );
  }
  private destination(j: Job) {
    if (!this.home || !j.codex) return;
    const link = this.cfg.destinations.get(j.codex.thread);
    if (
      link &&
      link.title === j.codex.title &&
      link.project === j.project &&
      desktopFingerprint(link, j.prompt, j.codex.base) === j.digest
    )
      return link;
  }
  private launch(job: Job, action: "approve" | "stop" | "check") {
    const target = this.cfg.targets.get(job.project)!;
    this.running.get(job.id)?.abort();
    const controller = new AbortController();
    this.running.set(job.id, controller);
    const update: Update = (patch, event) =>
      this.queue.run(async () => {
        if (controller.signal.aborted) return;
        const b = await this.read(),
          j = b.jobs.find((j) => j.id === job.id);
        if (!j || !activeJob(j)) return;
        Object.assign(j, patch);
        if (event) j.events = [...j.events, new Date().toISOString() + " · " + event].slice(-32);
        await this.save(b, "worker");
      });
    const run = job.codex
      ? desktopWorker(
          job,
          this.destination(job)!,
          this.home!,
          this.adapter,
          action,
          update,
          controller.signal,
        )
      : worker(job, target, this.cfg.secret(target), action, update, this.send, controller.signal);
    void run
      .catch(() => {
        /* Persisted sending is unconfirmed. Never auto-replay. */
      })
      .finally(() => {
        if (this.running.get(job.id) === controller) this.running.delete(job.id);
      });
  }
  async change(input: unknown, device?: { models: boolean; check: () => void }) {
    const parsed = mutation.safeParse(input);
    if (!parsed.success) throw invalid();
    const { id, revision, command: c } = parsed.data,
      hash = digest(c);
    const brief = await this.source();
    let requestDay: string | undefined;
    let turn:
      { input: string; notes: string; project: string; image?: string; includeCodex?: boolean } | undefined;
    await this.queue.run(async () => {
      const b = await this.read();
      device?.check();
      const prior = b.receipts.find((r) => r.id === id);
      if (prior) {
        if (prior.hash !== hash) throw stale();
        return;
      }
      // Speech and unrelated receipts can advance the journal while the owner removes a
      // queued Codex message. Bind that one operation to the displayed queue receipt.
      // Never rebase approval, dispatch, a running turn, or an unconfirmed receipt.
      let samePendingMessage = false;
      if (c.type === "work" && c.queueId !== undefined) {
        const job = b.jobs.find((j) => j.id === c.id);
        if (
          c.action !== "stop" ||
          !job?.codex ||
          job.browser ||
          job.codex.turn ||
          job.digest !== c.digest ||
          job.codex.queueId !== c.queueId
        )
          throw stale();
        samePendingMessage = job.status === "queued";
      }
      // An incoming progress event must not swallow a decision mid-conversation.
      // No model, approval or outbound action can use this exception. Project,
      // call, device and visual checks below still apply to the latest state.
      const independentNote =
        c.type === "remember" &&
        this.changed === b.revision &&
        this.progressSince !== undefined &&
        revision >= this.progressSince;
      if (
        b.revision !== revision &&
        !(revision < b.revision && (c.type === "transcript" || samePendingMessage || independentNote))
      )
        throw stale();
      const p = "project" in c ? brief.projects.find((p) => p.key === c.project) : undefined;
      const revokeMissingFolder = c.type === "screenshots" && c.action === "disconnect" && c.name === null;
      if ("project" in c && c.project && !p && !revokeMissingFolder) throw stale();
      const files: string[] = [];
      let launch: (() => void) | undefined;
      const origin = "originCall" in c ? c.originCall : c.type === "discuss" ? c.call : undefined;
      if (origin && (!this.lease.accepts(origin) || !b.settings.share)) throw stale();
      const last = b.lines.length;
      switch (c.type) {
        case "screenshots": {
          const inbox = this.screenshots;
          if (!inbox || device) throw new LocalError(403, "Use the Linux Dashboard host to manage screenshots.");
          const target = (await this.source()).projects.find(item => item.key === c.project);
          if (!target) {
            // A removed or archived project must never strand a folder grant.
            if (c.action !== "disconnect" || c.name !== null) throw stale();
          } else if (target.name !== c.name || (target.parked && c.action !== "disconnect")) throw stale();
          const slots = b.screenshotFolders ??= [];
          const active = slots.find(item => item.project === c.project);
          if ((active?.folder ?? null) !== c.folder) throw stale();
          if (c.action === "connect") {
            if (this.lease.state) throw new LocalError(409, "End the call before connecting a new folder.");
            if (slots.length >= 8) throw new LocalError(409, "Disconnect a screenshot folder before adding another.");
            slots.push(await inbox.create(c.project));
          } else if (c.action === "disconnect") {
            b.screenshotFolders = slots.filter(item => item !== active);
          } else if (active) {
            active.checking = true;
            launch = () => inbox.request(active.folder);
          }
          break;
        }
        case "copyDecision":
          if (device) throw new LocalError(403, "Use the host Dashboard to copy decisions.");
          await copyDecision(c, b, brief, id, this.notebook);
          break;
        case "copyProjects": {
          if (device || c.workspace !== this.cfg.workspace)
            throw new LocalError(403, "Use the selected workspace on its host Dashboard.");
          const store = this.tasks?.();
          if (!store) throw stale();
          await store.command({ action: "copyTracker", requestId: id, expectedRevision: c.tracker, copy: c });
          if (store !== this.tasks?.()) throw stale();
          break;
        }
        case "proposeFocus":
        case "applyFocus":
        case "checkFocus":
        case "dismissFocus":
          if (device && c.type !== "proposeFocus") throw new LocalError(403, "Review on the host Dashboard.");
          if (c.type === "proposeFocus" && c.call &&
              (!this.lease.accepts(c.call) || !b.settings.share || !b.settings.voice)) throw stale();
          await focusChange(b, c, brief, () => this.save(b), this.tasks);
          break;
        case "proposeTask":
        case "createTask":
        case "checkTask":
        case "dismissTask":
          if (device && c.type !== "proposeTask") throw new LocalError(403, "Review on the host Dashboard.");
          if (
            c.type === "proposeTask" &&
            c.call &&
            (!this.lease.accepts(c.call) || !b.settings.share || !b.settings.voice)
          )
            throw stale();
          await followUpChange(b, c, id, brief, () => this.save(b), this.tasks);
          break;
        case "attachBrowser": {
          const offered = this.bridge
            ?.list()
            .find(
              (g) =>
                g.grant === c.offer.grant &&
                g.thread === c.offer.thread &&
                g.title === c.offer.title &&
                g.write === c.offer.write,
            );
          if (
            !p ||
            p.parked ||
            !offered ||
            !this.bridge?.matches(offered) ||
            (b.browser?.length ?? 0) >= 64 ||
            (c.write && !offered.write) ||
            b.browser?.some((l) => l.thread === offered.thread || l.grant === offered.grant) ||
            b.references?.some(
              (l) => l.thread === offered.thread && (l.project !== p.key || l.title !== offered.title),
            ) ||
            b.web?.some((l) => l.thread === offered.thread && l.project !== p.key)
          )
            throw notConnected();
          (b.browser ??= []).push({ ...offered, write: c.write, project: p.key, state: "unknown" });
          launch = () => void this.browserEvent().catch(() => {});
          break;
        }
        case "detachBrowser": {
          if (!b.browser?.some((l) => l.grant === c.grant)) throw stale();
          b.browser = b.browser.filter((l) => l.grant !== c.grant);
          for (const j of b.jobs.filter((j) => j.browser?.grant === c.grant)) {
            if (activeJob(j)) {
              j.status = "untracked";
              event(j, "Browser disconnected. Check the original chat for the outcome.");
            } else if (j.status === "draft" || j.status === "paused") j.status = "discarded";
          }
          launch = () => void this.browserEvent().catch(() => {});
          break;
        }
        case "saveReferences": {
          if (device || !p || p.parked || p.name !== c.name) throw stale();
          const refs = b.references ?? [];
          if ([...refs, ...(b.web ?? [])].some((r) => r.source === c.source && r.project !== c.project))
            throw new LocalError(
              409,
              "This group already belongs to another project. Check the original references.",
            );
          for (const row of c.chats) {
            const existing = refs.find((r) => r.thread === row.thread);
            if (
              b.web?.some((w) => w.thread === row.thread) ||
              b.browser?.some(
                (w) => w.thread === row.thread && (w.project !== p.key || w.title !== row.title),
              )
            )
              throw stale();
            if (
              existing &&
              (existing.source !== c.source ||
                existing.project !== p.key ||
                existing.title !== row.title ||
                row.updated < existing.updated ||
                c.observed <= existing.observed)
            )
              throw stale();
            if (existing) {
              updateDate(existing,row.updated,c.observed);
            } else refs.push({ ...row, project: p.key, source: c.source, observed: c.observed });
          }
          if (refs.length + (b.web?.length ?? 0) > 64)
            throw new LocalError(
              409,
              "Choose fewer conversations. Up to 64 references and local watches can be saved.",
            );
          b.references = refs;
          break;
        }
        case "watchReferences": {
          if (device || !this.catalogue) throw stale();
          const anchor = b.web?.find((w) => w.thread === c.accountFrom);
          if (!anchor || !brief.projects.some((p) => p.key === anchor.project && !p.parked)) throw stale();
          const owner = await confirmedAccount(this.home!, this.cfg.workspace, anchor);
          const pending = c.targets.map((t) => {
            const ref = b.references?.find((r) => r.thread === t.thread && r.project === t.project);
            if (
              !ref ||
              ref.retry ||
              !brief.projects.some((p) => p.key === t.project && p.name === t.name && !p.parked)
            )
              throw stale();
            ref.retry = { owner, attempted: Date.now() };
            return ref;
          });
          const verified = await verifyReferences(this.home!, this.cfg.workspace, pending);
          const current = await this.source();
          if (
            !current.projects.some((p) => p.key === anchor.project && !p.parked) ||
            !c.targets.every((t) =>
              current.projects.some((p) => p.key === t.project && p.name === t.name && !p.parked),
            )
          )
            throw stale();
          promote(b, verified);
          break;
        }
        case "reviewReference": {
          if(device)throw stale();
          const r=b.references?.find(item=>item.thread===c.thread);
          if(!r||!changedDate(r)||r.updated!==c.updated||!brief.projects.some(p=>p.key===r.project&&!p.parked))throw stale();
          delete r.seen;
          break;
        }
        case "stopList": {
          if(device)throw stale();
          for(const id of c.threads){
            const r=b.references?.find(item=>item.thread===id);
            if(!r?.retry?.list)throw stale();
            delete r.retry.list;
          }
          break;
        }
        case "watchList":
        case "checkList": {
          if(device||!this.catalogue)throw stale();
          const active=brief.projects.filter(p=>!p.parked);
          const anchors=(b.web??[]).filter(w=>active.some(p=>p.key===w.project));
          const ids=c.type==="watchList"?c.targets.map(t=>t.thread):c.threads;
          const refs=ids.map(id=>{
            const r=b.references?.find(item=>item.thread===id);
            const project=active.find(p=>p.key===r?.project);
            if(!r?.retry||!project)throw stale();
            if(c.type==="watchList"){
              if(r.retry.list||!c.targets.some(t=>t.thread===id&&t.project===project.key&&t.name===project.name))throw stale();
              r.retry.list={anchor:c.accountFrom,checked:Date.now(),state:"account"};
            }else if(!r.retry.list)throw stale();
            return r;
          });
          await refreshList(this.dir,this.home!,this.cfg.workspace,refs,anchors);
          if(c.type==="watchList"){
            const failure=refs.map(r=>r.retry?.list?.state).find(s=>s!=="matched");
            if(failure) throw new LocalError(409,{
              missing:"Add assistant-chat-list.json to this workspace folder first.",
              invalid:"Use a valid private chat list file, owned by you and readable only by you.",
              expired:"Use a project list observed within the last day.",
              account:"Include a current matching chat from the chosen desktop account in the list.",
              mismatch:"Check that every selected chat still matches its source project, title and ID.",
              older:"This list is older than a saved link or conflicts with its date.",
            }[failure]);
          }
          const current=await this.source();
          for(const key of new Set([...refs,...anchors.filter(w=>refs.some(r=>r.retry?.list?.anchor===w.thread))].map(item=>item.project))){
            if(!current.projects.some(p=>p.key===key&&!p.parked&&p.name===active.find(a=>a.key===key)?.name))throw stale();
          }
          break;
        }
        case "stopMatching": {
          if (device) throw stale();
          for (const id of c.threads) {
            const r = b.references?.find((r) => r.thread === id);
            if (!r?.retry) throw stale();
            delete r.retry;
          }
          break;
        }
        case "trackReferences": {
          if (device || !this.catalogue || !p || p.parked || p.name !== c.name) throw stale();
          const eligible =
            b.references?.filter((r) => r.project === p.key && c.threads.includes(r.thread)) ?? [];
          if (eligible.length !== c.threads.length || b.web?.some((w) => c.threads.includes(w.thread)))
            throw stale();
          const verified = await verifyReferences(this.home!, this.cfg.workspace, eligible);
          if (!verified.length)
            throw new LocalError(
              409,
              "No matching current desktop records. The saved references are unchanged.",
            );
          if (!(await this.source()).projects.some((q) => q.key === p.key && q.name === p.name && !q.parked))
            throw stale();
          promote(b, verified);
          break;
        }
        case "dropReference": {
          if (device || !b.references?.some((r) => r.thread === c.thread)) throw stale();
          b.references = b.references.filter((r) => r.thread !== c.thread);
          if (!b.references.length) {
            delete b.references;
            delete b.settings.shareReferences;
          }
          break;
        }
        case "linkChat": {
          if (
            !p ||
            p.parked ||
            !this.catalogue ||
            b.browser?.some((l) => l.thread === c.thread && l.project !== c.project) ||
            b.web?.some((w) => w.thread === c.thread) ||
            b.references?.some((r) => r.thread === c.thread) ||
            (b.web?.length ?? 0) + (b.references?.length ?? 0) >= 64
          )
            throw stale();
          const watch = await connectChat(this.home!, this.cfg.workspace, {
            project: c.project,
            thread: c.thread,
            title: c.title,
          });
          (b.web ??= []).push(watch);
          break;
        }
        case "checkChats": {
          const selected = b.web?.filter((w) => w.project === c.project);
          if (!p || p.parked || !this.catalogue || !selected?.length) throw stale();
          await checkChats(this.home!, this.cfg.workspace, selected);
          break;
        }
        case "reviewChat": {
          const watch = b.web?.find((w) => w.thread === c.thread);
          if (
            !watch ||
            !this.catalogue ||
            watch.updated !== c.updated ||
            watch.state !== "matched" ||
            watch.seen >= c.updated ||
            !brief.projects.some((p) => p.key === watch.project && !p.parked)
          )
            throw stale();
          await checkChats(this.home!, this.cfg.workspace, [watch]);
          if (watch.updated !== c.updated || watch.state !== "matched") throw stale();
          watch.seen = c.updated;
          break;
        }
        case "unlinkChat": {
          if (!b.web?.some((w) => w.thread === c.thread)) throw stale();
          b.web = b.web.filter((w) => w.thread !== c.thread);
          for(const r of b.references??[])if(r.retry?.list?.anchor===c.thread)delete r.retry.list;
          break;
        }
        case "settings":
          if ((c.value.sharePurpose || c.value.shareMemory || c.value.shareDay || c.value.shareTasks || c.value.shareAgentChecks || c.value.shareResults) && !c.value.share)
            throw invalid();
          if (c.value.shareReferences && (!c.value.share || !b.references?.length)) throw invalid();
          if (c.value.shareBrowser && !(c.value.share && this.bridge)) throw invalid();
          if (c.value.shareChatGPT && !(c.value.share && this.catalogue)) throw invalid();
          if (
            this.lease.state ||
            (c.value.voice && !this.cfg.live) ||
            (c.value.text && !this.cfg.config.text)
          )
            throw stale();
          if (c.value.shareCodex && !(c.value.readCodex && c.value.share)) throw invalid();
          if (c.value.readCodex && !this.codex) throw stale();
          if (!c.value.readCodex && b.settings.readCodex) {
            // Revocation stops observation, never purges a real queued request.
            const open = b.jobs.filter((j) => j.codex && activeJob(j));
            if (open.some((j) => ["sending", "stopping"].includes(j.status) && this.running.has(j.id)))
              throw new LocalError(409, "Wait for the desktop queue to respond before disconnecting.");
            launch = () => {
              for (const j of open) this.running.get(j.id)?.abort();
            };
          }
          if (c.value.readCodex && !b.settings.readCodex) {
            launch = () => {
              for (const j of b.jobs)
                if (j.codex && activeJob(j) && this.destination(j)) this.launch(j, "check");
            };
          }
          b.settings = c.value;
          break;
        case "inspect": {
          const asset = b.visuals.find(
            (v) => v.kind === "image" && v.id === c.asset && v.project === c.project,
          );
          if (!p || !asset || !b.settings.text || !this.cfg.config.text) throw stale();
          const image = await this.image(c.asset);
          turn = { project: c.project, input: c.question, notes: "", image: image.data };
          append(b, c.project, "user", c.question, { id, frame: freshFrame(c.asset) });
          break;
        }
        case "say": {
          if (device?.models === false && allowanceQuestion(c.text))
            throw new LocalError(403, "Check the daily allowance on the host Dashboard.");
          const document = documentRequest(c.text);
          const topic = resolveProject(brief, document?.target ?? c.text, c.project);
          const key = topic?.key ?? c.project;
          const chart =
            /^(?:show|draw|open|plot)(?: me)?(?: the| my)? (?:progress chart|progress history|progress over time)(?: for (.+?))?[.!?]*$/i.exec(
              c.text.trim(),
            );
          if (chart) {
            const matches = chart[1]
              ? brief.projects.filter((p) => p.name.toLowerCase() === chart[1].trim().toLowerCase())
              : p
                ? [p]
                : [];
            const focus = matches.length === 1 ? matches[0] : undefined;
            append(b, focus?.key ?? c.project, "user", c.text, { id });
            if (!focus)
              append(
                b,
                c.project,
                "atlas",
                "Choose one project or use its exact name to draw the progress chart.",
              );
            else append(b, focus.key, "atlas", await drawProgress(b, brief, focus, this.tasks?.()));
            break;
          }
          if (document || (visualQuestion(c.text) && !recallKind(c.text))) {
            append(b, key, "user", c.text, { id });
            if (!topic) {
              append(b, key, "atlas", "Choose one project or include its exact name to find saved visuals.");
            } else {
              const match = localVisual(c.text, topic, b.visuals, latestViews(b.lines));
              if (match.frame) present(b, key, match.frame);
              append(b, key, "atlas", match.message);
            }
            break;
          }
          const codex =
            !!topic && b.settings.readCodex && this.cfg.config.codex.includes(key) && asksForUpdates(c.text);
          const chatCheck =
            /^(?:what(?:'s|’s| has)? changed (?:in|on) chat\s?gpt|chat\s?gpt (?:updates|activity|status))[.!?]*$/i.test(
              c.text.trim(),
            );
          if (
            device?.models !== false &&
            !chatCheck &&
            !isLocalQuestion(c.text) &&
            !allowanceQuestion(c.text) &&
            b.settings.text &&
            !recallKind(c.text) &&
            !/\b(show|open|zoom|roadmap)\b/i.test(c.text)
          )
            turn = {
              input: c.text,
              notes: context(
                b,
                brief,
                key,
                this.catalogue,
                b.browser?.filter((l) => this.bridge?.matches(l)),
              ),
              project: key,
              includeCodex: codex && b.settings.share && b.settings.shareCodex,
            };
          append(b, key, "user", c.text, { id });
          if (!turn && topic !== null && /\bchat\s?gpt\b/i.test(c.text) && !recallKind(c.text)) {
            const active = new Set(
              brief.projects.filter((p) => !p.parked && (!key || key === p.key)).map((p) => p.key),
            );
            const replies = b.browser?.filter(
              (l) => active.has(l.project) && l.state === "idle" && l.output,
            ).length;
            const saved = b.references?.filter((r) => active.has(r.project)) ?? [];
            const waiting = this.catalogue ? saved.filter((r) => r.retry).length : 0;
            const stats = activitySummary(notices(b.web, brief, this.catalogue), key);
            const summary = [];
            if (stats)
              summary.push(
                "ChatGPT desktop catalogue · " +
                  stats.changed +
                  " changed, " +
                  stats.unknown +
                  " unverified out of " +
                  stats.total +
                  " tracked. These are local timestamps only.",
              );
            if (replies) summary.push(replies + " saved browser " + (replies === 1 ? "reply." : "replies."));
            if (saved.length)
              summary.push(
                saved.length +
                  " dated " +
                  (saved.length === 1 ? "link has" : "links have") +
                  " no confirmed current activity.",
              );
            const updated=saved.filter(changedDate).length;
            if(updated)summary.push(updated+" newer imported "+(updated===1?"date needs":"dates need")+" review.");
            if (waiting) summary.push(waiting + " waiting for a desktop match.");
            append(
              b,
              key,
              "atlas",
              summary.length
                ? summary.join(" ") + " Open Agent work to review the sources."
                : "No active ChatGPT chats are linked here. Link an exact chat from Agent work on your computer.",
            );
          } else if (!turn)
            append(
              b,
              key,
              "atlas",
              topic === null
                ? "Which project should I focus on?"
                : codex && topic && !recallKind(c.text)
                  ? status(topic)
                  : localReply(b, brief, c, topic, this.lease),
            );
          break;
        }
        case "remember":
          if (c.frame) {
            if (c.kind !== "decision" || !p) throw invalid();
            checkedAsset(b, c.project, c.frame);
            append(b, c.project, c.kind, c.text, { frame: c.frame, id });
          } else append(b, c.project, c.kind, c.text);
          break;
        case "transcript":
          if (!this.lease.accepts(c.call) || !b.settings.saveCalls) throw stale();
          if (b.lines.some((l) => l.id === id)) throw stale();
          append(b, c.project, c.role, c.text, { call: c.call, id });
          break;
        case "forget":
          b.lines = b.lines.filter((l) => l.id !== c.line);
          break;
        case "archiveCall": {
          if (device || (p?.name ?? "") !== c.name) throw stale();
          const { call, lines } = c.review;
          const started = Date.parse(call.startedAt);
          // Keep the original account, URLs, external call IDs and cursors out of the journal.
          const group = digest(["imported-call", c.project, call.id]);
          const existing = b.lines.filter((l) => l.project === c.project && l.archive?.group === group);
          const conflict = () =>
            new LocalError(409, "These excerpts conflict with the saved call. Check the original revision.");
          if (
            existing.some(
              ({ archive: a }) =>
                a &&
                (a.revision !== call.revision ||
                  a.started !== started ||
                  a.coverage !== call.coverage ||
                  a.total !== call.retainedLines),
            )
          )
            throw conflict();
          const now = Date.now();
          for (const row of lines) {
            const at = started + row.startMs;
            if (started < 0 || at > now || safe(row.delta) !== row.delta) throw invalid();
            const prior = existing.find((l) => l.archive?.line === row.line);
            if (prior) {
              if (
                prior.text !== row.delta ||
                prior.at !== at ||
                prior.archive?.role !== row.role ||
                prior.archive?.typed !== !!row.source
              )
                throw conflict();
              continue;
            }
            append(b, c.project, "import", row.delta, {
              at,
              archive: {
                group,
                started,
                coverage: call.coverage,
                revision: call.revision,
                total: call.retainedLines,
                line: row.line,
                role: row.role,
                typed: !!row.source,
              },
            });
          }
          break;
        }
        case "import":
          for (const note of c.notes)
            if (
              !b.lines.some(
                (l) => l.project === c.project && l.kind === "import" && !l.archive && l.text === note,
              )
            )
              append(b, c.project, "import", note);
          break;
        case "chart":
          if (!p || p.name !== c.name) throw stale();
          if (b.lines.some((l) => l.id === id)) throw stale();
          await drawProgress(b, brief, p, this.tasks?.(), c.step);
          b.lines.at(-1)!.id = id;
          break;
        case "visual": {
          if (!p) throw stale();
          if (c.step !== undefined && c.kind !== "concept" && c.kind !== "plan") throw invalid();
          const v = createVisual(b, p, c);
          if (c.kind === "image")
            await writeJson(join(this.dir, "assistant-" + v.id + ".png.json"), c.content, 3600000);
          break;
        }
        case "discuss": {
          if (!p || !b.settings.voice || !b.settings.share || !this.lease.canDiscuss(c.call)) throw stale();
          // Only the view reference enters the journal. Delivery and provider acceptance
          // cannot be inferred from this local record.
          const entry = present(b, c.project, c.frame);
          entry.text = "Prepared for call · " + entry.text;
          break;
        }
        case "show":
          present(b, c.project, c.frame);
          break;
        case "remove":
          files.push(...b.visuals.filter((v) => v.id === c.asset && v.kind === "image").map((v) => v.id));
          b.visuals = b.visuals.filter((v) => v.id !== c.asset);
          b.lines = b.lines.filter((l) => {
            if (l.frame?.asset !== c.asset && l.frame?.compare !== c.asset) return true;
            if (l.kind !== "decision") return false;
            // Keep the original decision but never reconstruct a partial comparison.
            delete l.frame;
            return true;
          });
          break;
        case "draft": {
          const t = this.cfg.targets.get(c.project);
          if (
            c.originCall &&
            (!b.settings.voice ||
              (c.browser && !b.settings.shareBrowser) ||
              (c.thread && !b.settings.shareCodex))
          )
            throw stale();
          // Continuing is a new, unapproved draft. Bind to the original route,
          // including the exact chat, and re-read that route before dispatch.
          const prior = c.previous ? b.jobs.find((j) => j.id === c.previous) : undefined;
          if (c.previous) {
            if (
              !prior ||
              !p ||
              prior.project !== p.key ||
              prior.name !== p.name ||
              !followUp(prior) ||
              successor(b.jobs, prior) ||
              prior.browser?.grant !== c.browser ||
              prior.codex?.thread !== c.thread
            )
              throw new LocalError(
                409,
                "Choose a reviewed follow-up with no later checkpoint in this project.",
              );
            if (prior.browser) {
              const d = b.browser?.find((l) => l.grant === c.browser);
              if (
                !d ||
                d.thread !== prior.browser.thread ||
                d.title !== prior.browser.title ||
                browserDigest(prior) !== prior.digest ||
                !prior.browser.answer ||
                d.head?.reply !== prior.browser.answer
              )
                throw new LocalError(
                  409,
                  "The original browser chat changed. Review it before starting new work.",
                );
            } else if (prior.codex) {
              if (!this.destination(prior) || !prior.codex.turn) throw stale();
            } else if (!t || fingerprint(t, prior.prompt, prior.minutes) !== prior.digest)
              throw new LocalError(
                409,
                "The original agent destination changed. Review the connection first.",
              );
          }
          const lineage = prior ? { previous: prior.id } : {};
          if (p?.parked) throw new LocalError(409, "Resume this project in Projects before drafting work.");
          if (c.browser) {
            const destination = b.browser?.find((l) => l.grant === c.browser && l.project === c.project);
            if (!p || !destination || c.thread || !this.bridge?.matches(destination)) throw notConnected();
            const { browser, digest } = browserDraft(destination, c.prompt);
            if (
              b.jobs.some(
                (j) =>
                  j.id === id ||
                  (j.browser?.thread === destination.thread &&
                    j.prompt === c.prompt &&
                    j.status !== "discarded"),
              )
            )
              throw new LocalError(
                409,
                "This prompt already has a receipt. Check the original conversation.",
              );
            b.jobs.push({
              ...lineage,
              browser,
              digest,
              id,
              at: Date.now(),
              project: p.key,
              name: p.name,
              agent: "ChatGPT",
              prompt: c.prompt,
              minutes: 0,
              status: "draft",
              events: [],
            });
            break;
          }
          const link = c.thread ? this.cfg.destinations.get(c.thread) : undefined;
          if (!p || (c.thread ? !link || !b.settings.readCodex || !this.home || link.project !== p.key : !t))
            throw new LocalError(409, "No approved agent route for this project.");
          if (
            link &&
            (/^[!\/]/.test(c.prompt) ||
              /[\p{Cf}\u0000-\u0008\u000B-\u001F]/u.test(c.prompt) ||
              safe(c.prompt) !== c.prompt)
          )
            throw new LocalError(400, "Review the request. Only plain message text can be queued.");
          if (b.jobs.some((j) => j.id === id)) throw stale();
          const base = link
            ? await desktopHead(this.home!, link).catch(() => {
                throw new LocalError(
                  409,
                  "This chat is busy, changed or unavailable. Check it in Codex first.",
                );
              })
            : "";
          if (prior?.codex && prior.codex.turn !== base)
            throw new LocalError(409, "The Codex chat has moved on. Review its latest turn before drafting.");
          const signature = link
            ? desktopFingerprint(link, c.prompt, base)
            : fingerprint(t!, c.prompt, c.minutes);
          if (
            b.jobs.some(
              (j) =>
                (j.digest === signature ||
                  (link && j.codex?.thread === link.thread && j.prompt === c.prompt)) &&
                j.status !== "discarded" &&
                j.status !== "blocked" &&
                j.status !== "rejected",
            )
          )
            throw new LocalError(409, "This exact request already exists. Review its original receipt.");
          b.jobs.push({
            ...lineage,
            id,
            at: Date.now(),
            project: p.key,
            name: p.name,
            agent: link ? "Codex" : t!.name,
            ...(link ? { codex: { thread: link.thread, title: link.title, base } } : {}),
            prompt: c.prompt,
            minutes: link ? 0 : c.minutes,
            status: "draft",
            digest: signature,
            events: [],
          });
          break;
        }
        case "untrack": {
          const j = b.jobs.find((j) => j.id === c.id);
          if (
            (!j?.codex && !j?.browser) ||
            c.digest !== j.digest ||
            !activeJob(j) ||
            (j.browser && this.browserBusy.has(j.browser.grant)) ||
            (this.running.has(j.id) && ["sending", "stopping"].includes(j.status))
          )
            throw stale();
          j.status = "untracked";
          j.events = [
            ...j.events,
            new Date().toISOString() +
              (j.browser
                ? " · Owner ended local tracking. Browser outcome unknown. Check the original chat."
                : " · Owner ended local tracking. Desktop outcome unknown."),
          ].slice(-32);
          launch = () => this.running.get(j.id)?.abort();
          break;
        }
        case "review": {
          const j = b.jobs.find((j) => j.id === c.id);
          if (
            !j ||
            j.review ||
            !(
              j.status === "completed" ||
              (c.outcome === "follow_up" && ["cancelled", "failed"].includes(j.status))
            )
          )
            throw stale();
          j.review = { at: Date.now(), outcome: c.outcome, note: c.note };
          append(
            b,
            j.project,
            "decision",
            j.name + " · " + (c.outcome === "verified" ? "Verified" : "Follow up") + " — " + c.note,
          );
          break;
        }
        case "work": {
          const j = b.jobs.find((j) => j.id === c.id);
          if (!j || j.digest !== c.digest) throw stale();
          if (c.action === "pause" || c.action === "resume") {
            if (j.status !== (c.action === "pause" ? "draft" : "paused")) throw stale();
            j.status = c.action === "pause" ? "paused" : "draft";
            event(
              j,
              j.status === "paused" ? "Paused before approval" : "Ready for a new review. Nothing sent.",
            );
            break;
          }
          if (c.action === "discard" && (j.status === "draft" || j.status === "paused")) {
            j.status = "discarded";
            break;
          }
          if (j.browser) {
            const receipt = j.browser,
              destination = b.browser?.find(
                (l) =>
                  l.grant === receipt.grant &&
                  l.project === j.project &&
                  l.thread === receipt.thread &&
                  l.title === receipt.title,
              );
            if (
              !destination ||
              !this.bridge?.matches(destination) ||
              browserDigest(j) !== j.digest ||
              this.browserBusy.has(receipt.grant) ||
              !brief.projects.some((p) => p.key === j.project && p.name === j.name && !p.parked)
            )
              throw notConnected();
            if (c.action === "approve") {
              if (
                j.status !== "draft" ||
                !destination.write ||
                browserDraft(destination, j.prompt).digest !== j.digest ||
                b.jobs.some((other) => other.project === j.project && activeJob(other))
              )
                throw stale();
              j.status = "sending";
              event(j, "Owner approved this exact draft for the selected ChatGPT chat.");
            } else if (c.action !== "check" || !activeJob(j)) throw stale();
            launch = () => this.browserWork(j, c.action === "approve");
            break;
          }
          const target = this.cfg.targets.get(j.project);
          if (j.codex) {
            if (!this.destination(j) || !b.settings.readCodex)
              throw new LocalError(
                409,
                "Restore the original registered Codex route and local read permission first.",
              );
          } else if (!target || fingerprint(target, j.prompt, j.minutes) !== j.digest) throw stale();
          const action = c.action;
          if (action === "approve") {
            if (
              j.status !== "draft" ||
              !brief.projects.some((p) => p.key === j.project && p.name === j.name && !p.parked) ||
              b.jobs.some((other) => other.project === j.project && activeJob(other))
            )
              throw stale();
            j.status = "sending";
            if (j.codex) {
              j.events.push(new Date().toISOString() + " · Approved for the original Codex chat");
            } else {
              j.deadline = Date.now() + j.minutes * 60000;
              j.events.push(new Date().toISOString() + " · Approved for " + j.minutes + " min");
            }
          } else if (j.codex) {
            if (
              !activeJob(j) ||
              action === "discard" ||
              (this.running.has(j.id) && ["sending", "stopping"].includes(j.status))
            )
              throw stale();
            if (action === "stop") {
              if (!j.codex.queueId || j.codex.turn) throw stale();
              j.status = "stopping";
            }
          } else if (
            !activeJob(j) ||
            action === "discard" ||
            (action === "stop" && !j.run) ||
            (action === "check" && this.running.has(j.id) && !j.run)
          )
            throw stale();
          if (action === "stop" && !j.codex) {
            j.stopRequestedAt = Date.now();
            event(j, "Owner requested a stop. Awaiting confirmation.");
          }
          launch = () => this.launch({ ...j }, action);
          break;
        }
        case "clear":
          if (this.lease.state || b.jobs.some(activeJob))
            throw new LocalError(409, "Resolve open work and calls first.");
          files.push(...b.visuals.filter((v) => v.kind === "image").map((v) => v.id));
          Object.assign(b, blank(), { revision });
          delete b.screenshotFolders;
          delete b.web;
          delete b.references;
          delete b.focusChanges;
          delete b.followUps;
          delete b.meter;
          delete b.browser;
          launch = () => this.bridge?.scope([]);
          break;
      }
      if (origin && b.settings.saveCalls && b.lines.length > last) {
        const linked = b.lines.at(-1)!;
        if (linked.kind === "decision" || linked.kind === "visual") linked.originCall = origin;
      }
      device?.check();
      if (turn) {
        if (!this.cfg.config.text) throw new LocalError(409, "Choose a text provider first.");
        requestDay = reserveText(b, Date.now());
        if (!requestDay)
          throw new LocalError(
            429,
            "Daily Atlas model request limit reached. Use a local shortcut or change the limit on the host.",
          );
      }
      b.receipts = [...b.receipts, { id, hash, at: Date.now() }].slice(-2000);
      await this.save(b);
      if (!b.settings.readCodex) this.codex?.clear();
      launch?.();
      for (const file of files)
        await unlink(join(this.dir, "assistant-" + file + ".png.json")).catch((e) => {
          if (e.code !== "ENOENT") throw e;
        });
    });
    const requested = turn;
    if (requested) {
      if (requested.includeCodex) {
        const updates = await this.modelUpdates(requested.project);
        requested.notes += "\n" + JSON.stringify(updates);
      }
      device?.check();
      const result = await answer(this.cfg, requested.notes, requested.input, this.send, requested.image);
      await this.queue.run(async () => {
        const b = await this.read();
        if (!b.lines.some((l) => l.id === id)) return;
        append(b, requested.project, "atlas", result.text);
        settleText(b, requestDay!, result.tokens);
        await this.save(b);
      });
    }
    return this.snapshot();
  }
}
