import { mergeLogs, manifest, type LogSnapshot, type UsageIndex } from "./usage-index";
import { CounterReview } from "./counter-review";
import { trackUsage } from "./wire";
import { localRecovery } from "./local-failure";
import { isDeepStrictEqual } from "node:util";
import { credentialText } from "../shared/credential-text";
import { metricSamples, metricSource } from "../shared/metric";
import { clearIntervalDetails, counterState, observe, savedCounters } from "../shared/token-intervals";
import { GoogleSignIn, googleAccess } from "./google";
import { googleSource, type GoogleRequest } from "../shared/google";
import { MicrosoftSignIn, microsoftAccess } from "./microsoft";
import type { MicrosoftRequest } from "../shared/microsoft";
import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { z } from "zod";
import { Queue, LocalError, writeJson, readJson } from "../files";
import {
  localTokenSources,
  maxConnections,
  connectionInfo,
  observation,
  type Observation,
  connectionPayload,
  supportsToken,
  needsToken,
  localSources,
  type Config,
  type ConnectCommand,
  type Connection,
  type Connections,
  type Payload,
} from "../shared/connections";
import { remote, SourceFailure, calendarDirectory } from "./remote";
import { gitlabIdentity } from "../shared/gitlab";
import { CalendarOffers, calendarIdentity, validCalendarId } from "./calendar-directory";
import { isCalendarSource, type CalendarChoicesRequest } from "../shared/calendar-choice";
import { feedUrl } from "../calendar-feed";
import { connectedTodoist, linkedTodoistTask, reviewTodoistTask } from "./todoist-review";
import type { TodoistReviewRequest } from "../shared/todoist-review";
import type { Todos } from "../shared/todos";

interface KeyStore {
  encrypt: (plain: string) => string;
  decrypt: (encrypted: string) => string;
}
let keys: KeyStore | undefined;
export function installKeyStore(vault: KeyStore) {
  keys = vault;
}
const entry = z
  .object({
    config: connectionInfo,
    gitlabIdentity: gitlabIdentity.optional(),
    // Per-target backoff survives relinking and app restarts. Store only
    // the bounded instant, never response details or token fingerprints.
    retryAt: z.number().int().positive().optional(),
    calendarId:z.string().optional(),
    counters: counterState.optional(),
    samples: metricSamples.optional(),
    observations: z.array(observation).max(500).optional(),
    secure: z.string().max(60000).optional(),
    auth: z.boolean(),
    renewing: z.boolean().optional(),
  })
  .strict().refine(({config,calendarId,gitlabIdentity}) => {
    if (gitlabIdentity && config.source !== "gitlab") return false;
    if(!isCalendarSource(config.source)||!config.target)return calendarId===undefined;
    return !!calendarId && validCalendarId(config.source,calendarId) &&
      calendarIdentity(config.source,calendarId)===config.target;
  });
const schema = z
  .object({
    version: z.literal(1),
    entries: z.array(entry).max(maxConnections),
    audit: z
      .array(
        z
          .object({
            at: z.number(),
            id: z.string().uuid(),
            source: z.string().max(30),
            action: z.enum(["connect", "edit", "remove"]),
          })
          .strict(),
      )
      .max(250),
  })
  .strict();
type Disk = z.infer<typeof schema>;
type Snapshot = Pick<Connection, "retryAt" | "checked" | "updated" | "error" | "data">;
const limit = 16000000;

// Parse through the very same schema used at runtime. Never decrypt a
// credential or start a reader when reviewing or restoring a local point.
export function recoveryConnections(bytes: Buffer, pause: boolean) {
  if (bytes.length > limit) throw Error();
  const data = schema.parse(JSON.parse(bytes.toString("utf8")));
  if (!pause) return bytes;
  for (const row of data.entries) {
    row.config.enabled = false;
    if (row.counters) {
      // The next check is a new baseline, not a measurement of the pause.
      row.counters.fresh = true;
      row.counters.high = [];
    }
  }
  const output = Buffer.from(JSON.stringify(data));
  if (output.length > limit) throw Error();
  return output;
}

const preview = () => process.env.ATLAS_PREVIEW === "1";
function validate(config: Config, token?: string) {
  if (config.source === "site" || config.source === "kuma" || config.source === "metricApi") {
    try {
      feedUrl(config.target);
    } catch {
      throw new LocalError(400, "Enter a public HTTPS URL with no credentials, query, port or fragment.");
    }
  }
  if (preview() && (token || localSources.includes(config.source) || needsToken.includes(config.source)))
    throw new LocalError(403, "Private connections are disabled in this isolated preview.");
  if (!process.env.ATLAS_USER_HOME && localSources.includes(config.source) && config.source !== "ollama")
    throw new LocalError(403, "Use the Atlas desktop app or local launcher to connect local files.");
  if (config.source === "trello" && token && !/^[a-zA-Z0-9_-]{10,128}:[a-zA-Z0-9_-]{12,500}$/.test(token))
    throw new LocalError(400, "Check the Trello app key and read token.");
  if (token && !supportsToken.includes(config.source))
    throw new LocalError(400, "This source doesn’t accept a token.");
}
// Only inspect new user input. An old label must never prevent pausing or
// removing a reader. Don't open the OS vault to check a metadata change.
function validatePublicFields(config: Config, previous?: Config, token?: string) {
  if (token && /^https?:\/\//i.test(token)) {
    throw new LocalError(400, "Enter only the key or access token, without a URL.");
  }
  const credentials = !token ? [] : config.source === "trello" ? token.split(":") : [token];
  for (const field of ["label", "target", "dateField", "doneField"] as const) {
    const value = config[field];
    if (value && ((value !== previous?.[field] && credentialText(value)) || credentials.some((key) => value.includes(key)))) {
      throw new LocalError(400, "Keep credentials out of connection names, targets and property names. Use only the access field.");
    }
  }
  if (credentials.some((key) => config.gitlabTracking?.title?.includes(key))) {
    throw new LocalError(400, "Keep credentials out of the milestone filter.");
  }
}

const errors: Partial<Record<Config["source"], string>> = {
  codex: "No readable Codex session database found. Open Codex or try the other session location.",
  openclaw:
    "Check the local OpenClaw installation. A readable .openclaw/state/openclaw.sqlite database with job and run tables is required.",
  hermes: "No readable Hermes data found. Check the profile name and local file access.",
  metricFile: "Check the name, numeric field and .atlas-metrics file. Use a regular JSON file up to 512 KB.",
  cursor:
    "Check .atlas-usage/cursor.csv. Use one user’s usage export with dated token rows, up to 10,000 rows and 8 MB.",
  openai: "Check .atlas-usage/openai.json for complete, dated Responses or Chat Completions usage.",
  openrouterFile:
    "Check .atlas-usage/openrouter.json for complete, dated /generation records with native input and output tokens.",
  anthropic: "Check .atlas-usage/anthropic.json. Wrap each Message in an object with at and response fields.",
  gemini:
    "Check .atlas-usage/gemini.json for a responseId, createTime and usageMetadata or supply at alongside response.",
  agentFeed:
    "Check the file in .atlas-agents, its fields and dates. Only complete v1 snapshots up to 4 MB are accepted.",
  reports: "Create .atlas-reports in your home folder and save a project report there.",
  claude: "Couldn’t read recent Claude Code logs. Check access to the projects folder or retry when updates finish.",
};
// Tied to the live snapshot only. Never persisted, included in backups or sent to clients.
// Dropping or changing a connection releases its per-file counter index.
const usageIndexes = new WeakMap<Payload, UsageIndex>();
const logIndexes = new WeakMap<Payload, LogSnapshot>();
async function scan(config: Config, token?: string, previous?: Payload | null, calendarId?:string,
  gitlabProject?: string, lifetime?: AbortSignal): Promise<Payload> {
  validate(config, token);
  if (!errors[config.source]) return remote(config, token, calendarId, gitlabProject, lifetime);
  return new Promise<Payload>((resolve, reject) => {
    const logs = previous ? logIndexes.get(previous) : undefined;
    const index: UsageIndex | undefined = logs
      ? { logs: manifest(logs), scanKey: logs.scanKey }
      : previous ? usageIndexes.get(previous) : undefined;
    const worker = new Worker(new URL("./local-worker.mjs", import.meta.url), {
      execArgv: [],
      workerData: { root: process.env.ATLAS_USER_HOME, config, index },
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 224 },
    });
    const fail = () => reject(new SourceFailure(errors[config.source]));
    const timer = setTimeout(() => {
      reject(new SourceFailure("Read timed out. Refresh to retry."));
      void worker.terminate();
    }, 12000);
    worker.once("message", (reply) => {
      if (reply.error) {
        reject(new SourceFailure(localRecovery(config, reply.issue) ?? errors[config.source]));
        return;
      }
      if (config.source === "claude" && reply.scan) {
        try {
          const snapshot = mergeLogs(reply.scan, logs);
          trackUsage(previous, snapshot.payload);
          logIndexes.set(snapshot.payload, snapshot);
          resolve(snapshot.payload);
        } catch {
          fail();
        }
        return;
      }
      const payload = connectionPayload.safeParse(reply.data);
      if (!payload.success) return fail();
      if (config.source === "agentFeed" && previous?.agent?.at && payload.data.agent?.at &&
          payload.data.agent.name === previous.agent.name &&
          Date.parse(payload.data.agent.at) < Date.parse(previous.agent.at)) {
        reject(new SourceFailure("This agent snapshot predates the last one. Publish a newer snapshot and refresh."));
        return;
      }
      let data = payload.data;
      if (reply.same) {
        // Only a freshly read, fully validated worker result may reuse rows.
        // Keep recording observations and interval boundaries on every hit.
        if (!previous || !index?.usageHash || reply.index?.usageHash !== index.usageHash || data.usage.length)
          return fail();
        data.usage = previous.usage;
        if (isDeepStrictEqual(previous, data)) data = previous;
      }
      trackUsage(previous, data);
      if (reply.index) usageIndexes.set(data, reply.index);
      resolve(data);
    });
    worker.once("error", fail);
    worker.once("exit", () => {
      clearTimeout(timer);
      fail();
    });
  });
}
function notFound(): never {
  throw new LocalError(404, "Connection removed. Reload the page.");
}
function auth(secure?: string) {
  if (secure && keys)
    try {
      return keys.decrypt(secure);
    } catch {
      /* Ask the owner for a new key. */
    }
}
export class Integrations {
  private revision = randomUUID();
  get version() {
    return this.revision;
  }
  private queue = new Queue();
  // Random, process-local generations are independent of credentials and
  // readings. They survive polling and token rotation but invalidate old
  // editors on a rebind (even with identical settings), removal or restart.
  private configRevisions = new Map<string, string>();
  private starting = new Set<{ id: string }>();
  private configRevision(id: string) {
    let revision = this.configRevisions.get(id);
    if (!revision) {
      revision = randomUUID();
      this.configRevisions.set(id, revision);
    }
    return revision;
  }
  private requireRevision(entry: Pick<Connection, "config"> | undefined, expected: string | null | undefined) {
    if (expected !== undefined && expected !== (entry ? this.configRevision(entry.config.id) : null))
      throw new LocalError(409, "This connection changed. Close settings and review it again.");
  }
  private configChanged(id: string) {
    this.counterReview.cancel();
    this.revision = randomUUID();
    this.configRevisions.delete(id);
    for (const signIn of this.starting) if (signIn.id === id) this.starting.delete(signIn);
    this.signIn.clear(id);
    this.google.clear(id);
    this.calendarOffers.clear(id);
  }
  private sessions = new Map<string, string>();
  private cache = new Map<string, Snapshot>();
  private pending = new Map<string, { task: Promise<void>; controller: AbortController }>();
  readonly counterReview = new CounterReview(() => this.get(), (id) => this.pending.has(id));
  private retireRead(id: string) {
    const active = this.pending.get(id);
    if (!active) return;
    // Drop ownership before aborting. Even a late response from a transport
    // that ignores cancellation cannot commit or authorize another page.
    this.pending.delete(id);
    active.controller.abort();
  }
  private locked = new Set<string>();
  private signIn = new MicrosoftSignIn();
  private google = new GoogleSignIn();
  private todoistSession = Symbol();
  private reviewingTodoist = false;
  private nextTodoistReview = 0;
  async reviewTodoist(cmd: TodoistReviewRequest, currentTasks: () => Promise<Todos>) {
    if (preview()) throw new LocalError(403, "Account review is disabled in this isolated preview.");
    if (this.reviewingTodoist || Date.now() < this.nextTodoistReview)
      throw new LocalError(429, "Wait a moment before checking Todoist again.");
    const session = this.todoistSession;
    this.reviewingTodoist = true;
    try {
      const current = await currentTasks();
      linkedTodoistTask(cmd,current);
      const source = connectedTodoist(await this.get(),cmd.source);
      if (cmd.connectionRevision && source.configRevision !== cmd.connectionRevision)
        throw new LocalError(409, "The Todoist connection changed. Review the current source first.");
      if (cmd.action === "check" && !source.config.reviewClosed)
        throw new LocalError(409,"Enable Check recent completions in Todoist settings before checking history.");
      // Reuse the approved GET-only reader and its normal cooldowns. Do not
      // run the local follow handler or update any task during a review.
      const requestedAt = Date.now();
      await this.refresh(cmd.source,true,session,cmd.connectionRevision);
      const task = linkedTodoistTask(cmd,await currentTasks());
      const refreshed = connectedTodoist(await this.get(),cmd.source);
      if (session !== this.todoistSession || preview())
        throw new LocalError(409,"The Todoist connection changed. Review the current source first.");
      return reviewTodoistTask(task,refreshed,requestedAt);
    } finally {
      this.nextTodoistReview = Date.now() + 1000;
      this.reviewingTodoist = false;
    }
  }
  private calendarOffers = new CalendarOffers();
  async calendarChoices(cmd:CalendarChoicesRequest) {
    if (preview()) throw new LocalError(403, "Calendar accounts are disabled in this isolated preview.");
    let access=cmd.token;
    if(cmd.grant){
      const authorization=cmd.source==="googleCalendar"?this.google:this.signIn;
      // This is a short-lived sign-in initiated for this new connection only.
      // Do not renew a stored account or reveal credentials to the client.
      const pair=JSON.parse(authorization.credential(cmd.grant,cmd.source,cmd.connection));
      if(cmd.source==="googleCalendar"&&!pair.calendarList)
        throw new LocalError(403,"Choose calendar list access before starting Google sign-in.");
      if(pair.expires<=Date.now())throw new LocalError(409,"Sign-in expired. Start again.");
      access=pair.access;
    }
    if(!access)throw new LocalError(400,"Sign in or provide a calendar access token.");
    const entries=(await this.read()).entries;
    if(entries.some(s=>s.config.id===cmd.connection))throw new LocalError(409,"Add another calendar as a new connection.");
    const linked=new Set(entries.filter(s=>s.config.source===cmd.source).map(s=>s.config.target));
    return this.calendarOffers.list(cmd,linked,()=>calendarDirectory(cmd.source,access));
  }
  cancelSignIns() {
    this.counterReview.cancel();
    this.todoistSession = Symbol();
    this.starting.clear();
    this.signIn.clear();
    this.google.clear();
    this.calendarOffers.clear();
  }
  // Never hold the write queue during sign-in. In particular Microsoft can
  // finish creating a device flow after the old connection was removed.
  private async startSignIn<T extends { state: string; flow?: string }>(
    cmd: Extract<GoogleRequest | MicrosoftRequest, { action: "start" }>,
    begin: () => Promise<T>,
    cancel: (flow: string) => Promise<unknown>,
  ) {
    const marker = { id: cmd.connection };
    try {
      const { task } = await this.queue.run(async () => {
        const row = (await this.read()).entries.find((e) => e.config.id === cmd.connection);
        this.requireRevision(row, cmd.expectedRevision);
        if (row && row.config.source !== cmd.source)
          throw new LocalError(409, "Check the selected account provider.");
        this.starting.add(marker);
        return { task: begin() };
      });
      const reply = await task;
      if (!this.starting.has(marker)) {
        if (reply.flow) await cancel(reply.flow);
        throw new LocalError(409, "This connection changed. Start sign-in again.");
      }
      return reply;
    } finally {
      this.starting.delete(marker);
    }
  }
  authorizeGoogle(cmd: GoogleRequest) {
    if (preview()) throw new LocalError(403, "Account sign-in is disabled in this isolated preview.");
    if (cmd.action === "start")
      return this.startSignIn(cmd, () => this.google.request(cmd),
        (flow) => this.google.request({ action: "cancel", flow }));
    return this.google.request(cmd);
  }
  authorize(cmd: MicrosoftRequest) {
    if (preview()) throw new LocalError(403, "Account sign-in is disabled in this isolated preview.");
    if (cmd.action === "start")
      return this.startSignIn(cmd, () => this.signIn.request(cmd),
        (flow) => this.signIn.request({ action: "cancel", flow }));
    return this.signIn.request(cmd);
  }
  constructor(private file: string) {}
  private read() {
    return readJson<Disk>(this.file, schema, limit, () => ({ version: 1, entries: [], audit: [] }));
  }
  private connection({
    config,
    retryAt,
    samples,
    counters,
    observations,
    secure,
    renewing,
    auth: required,
  }: Disk["entries"][number]): Connection {
    return {
      config,
      configRevision: this.configRevision(config.id),
      samples,
      intervals: counters?.history,
      counterBaseline: config.enabled && config.source === "codex" && config.intervals && !preview()
        ? savedCounters(counters) : undefined,
      observations,
      renewing,
      auth: !required
        ? "none"
        : this.sessions.has(config.id)
          ? "session"
          : secure && keys && !this.locked.has(config.id)
            ? "stored"
            : "needed",
      checked: null,
      updated: null,
      error: null,
      data: null,
      ...(retryAt && retryAt > Date.now()
        ? { retryAt, error: "Waiting for the provider before checking this connection." }
        : {}),
      ...this.cache.get(config.id),
    };
  }
  async get(): Promise<Connections> {
    return this.queue.run(async () => {
      const disk = await this.read();
      return {
        version: this.revision,
        preview: preview(),
        homeAvailable: !!process.env.ATLAS_USER_HOME && !preview(),
        secureStorage: !!keys && !preview(),
        sources: disk.entries.map((e) => this.connection(e)),
      };
    });
  }
  async log() {
    return (await this.read()).audit;
  }
  // Keep only observed outcomes. Some adapters supply recent runs in addition to the latest result.
  private async sample(id: string, task: Promise<void>, snapshot: Snapshot) {
    await this.queue.run(async () => {
      if (this.pending.get(id)?.task !== task) return;
      const disk = await this.read();
      const entry = disk.entries.find((r) => r.config.id === id);
      if (!entry) return;
      let changed = false;
      if (entry.config.intervals && !snapshot.error && snapshot.data?.countersRead && snapshot.checked) {
        entry.counters = observe(entry.counters, snapshot.checked, snapshot.data.usage, {
          details: entry.config.intervalDetails,
          partial: snapshot.data.countersPartial,
        });
        changed = true;
      }
      if (!entry.config.history) {
        if (changed) await writeJson(this.file, schema.parse(disk), limit);
        return;
      }
      if (metricSource(entry.config.source)) {
        if (snapshot.error || snapshot.data?.metric === undefined || !snapshot.updated) return;
        entry.samples = [
          ...(entry.samples ?? []),
          { at: snapshot.updated, value: snapshot.data.metric },
        ].slice(-500);
        await writeJson(this.file, schema.parse(disk), limit);
        return;
      }
      const previous = entry.observations ?? [];
      let observations: Observation[] = [];
      if (entry.config.source === "site") {
        const state = !snapshot.error && snapshot.data?.items[0]?.state;
        observations = [
          {
            jobId: "",
            at: new Date(snapshot.checked!).toISOString(),
            result: state === "passed" ? "success" : state === "failed" ? "failed" : "unknown",
          },
        ];
      } else if (!snapshot.error) {
        observations.push(...(snapshot.data?.recent ?? []));
        for (const j of snapshot.data?.jobs ?? []) {
          if (!j.last || j.status === "running" || j.status === "unknown") continue;
          observations.push({ jobId: j.id, at: j.last, result: j.status, durationMs: j.durationMs, notice: j.notice });
        }
      }
      if (!observations.length && !changed) return;
      const unique = new Map([...previous, ...observations].map((x) => [x.jobId + "/" + x.at, x]));
      entry.observations = [...unique.values()]
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .slice(0, 500);
      if (changed || JSON.stringify(previous) !== JSON.stringify(entry.observations))
        await writeJson(this.file, schema.parse(disk), limit);
    });
  }
  // Keep reads out of the config write queue. A removed, paused or reconnected source
  // can never deliver an older in-flight response into the new configuration.
  private async refresh(id: string, force: boolean, todoistSession?: symbol, expectedRevision?: string) {
    // Install the promise under the same queue as edit/pause/disconnect, then
    // release that queue before waiting for the provider.
    const work = await this.queue.run(async () => {
      const row = (await this.read()).entries.find((c) => c.config.id === id);
      // Stale scheduled reads quietly pick up the current list. They must
      // never cause a request against a newly connected account.
      if (!force && expectedRevision && (!row || this.configRevision(id) !== expectedRevision)) return;
      this.requireRevision(row, expectedRevision);
      if (!row) notFound();
      const { config } = row;
      if (todoistSession && (todoistSession !== this.todoistSession || config.source !== "todoist"))
        throw new LocalError(409, "The Todoist connection changed. Check the original account.");
      if (!config.enabled) return;
      const existing = this.pending.get(id);
      if (existing && todoistSession)
        throw new LocalError(409, "A Todoist refresh is running. Check again when it finishes.");
      if (existing) return { task: existing.task };
      const cached = this.cache.get(id);
      if (Math.max(row.retryAt ?? 0, cached?.retryAt ?? 0) > Date.now()) return;
      const checked = cached?.checked;
      if (!force && (!config.minutes || (checked && Date.now() - checked < config.minutes * 60000))) return;
      if (!todoistSession && force && checked && Date.now() - checked < 1000 && this.cache.get(id)?.error === null) return;
      validate(config);
      const token = this.locked.has(id) ? undefined : (this.sessions.get(id) ?? auth(row.secure));
      if (row.auth && !token) {
        this.locked.add(id);
        this.revision = randomUUID();
        this.cache.set(id, {
          error: row.renewing ? "Sign in again to continue." : "Reconnect with a token to continue.",
          data: null,
          checked: Date.now(),
          updated: null,
        });
        return;
      }
      let rejected = false;
      const controller = new AbortController();
      const inspect = (access?: string, previous?: Payload | null) =>
        scan(config, access, previous, row.calendarId, row.gitlabIdentity, controller.signal);
      const request = async () => {
        if (!row.renewing || !token)
          return inspect(token, this.cache.get(id)?.data);
        let rotated = false;
        const exchange = googleSource(config.source) ? googleAccess : microsoftAccess;
        const credential = (force = false) =>
          exchange(
            config.source,
            token,
            (next) =>
              this.queue.run(async () => {
                rotated = true;
                if (this.pending.get(id)?.task !== task)
                  throw new SourceFailure("The connection changed during renewal.");
                if (!row.secure) {
                  this.sessions.set(id, next);
                  return;
                }
                try {
                  if (!keys) throw Error();
                  const disk = await this.read();
                  const saved = disk.entries.find((e) => e.config.id === id);
                  if (!saved || !saved.renewing || saved.secure !== row.secure) throw Error();
                  saved.secure = keys.encrypt(next);
                  await writeJson(this.file, schema.parse(disk), limit);
                } catch {
                  throw new SourceFailure("Unlock the operating system vault or reconnect to continue.");
                }
              }),
            force,
            controller.signal,
          );
        const access = await credential();
        if (this.pending.get(id)?.task !== task) throw new SourceFailure("Connection changed.");
        try {
          return await inspect(access);
        } catch (error) {
          // Access can be revoked early. Try an unexpired pair once before
          // asking the user to sign in again. Never retry a fresh grant.
          if (
            rotated ||
            !(error instanceof SourceFailure) ||
            !error.credentialsRejected ||
            this.pending.get(id)?.task !== task
          )
            throw error;
          const next = await credential(true);
          if (this.pending.get(id)?.task !== task) throw new SourceFailure("Connection changed.");
          return inspect(next);
        }
      };
      const task: Promise<void> = request()
        .then<Snapshot, Snapshot>(
          (data) => ({
            error: null,
            checked: Date.now(),
            updated: Date.now(),
            data,
          }),
          (error) => {
            rejected = !!token && error instanceof SourceFailure && error.credentialsRejected;
            return {
              updated: null,
              data: null,
              ...this.cache.get(id),
              retryAt: error instanceof SourceFailure ? error.retryAt : undefined,
              checked: Date.now(),
              error:
                error instanceof SourceFailure
                  ? error.message
                  : "Couldn’t load the source. Check the settings and try again.",
            };
          },
        )
        .then(async (snapshot) => {
          if (config.history || config.intervals)
            try {
              await this.sample(id, task, snapshot);
            } catch {
              snapshot.error = snapshot.error ?? "Source refreshed, but the history could not be saved.";
            }
          const clearCredential = rejected && !!row.secure;
          // A reader follows the reviewed GitLab object across refreshes and
          // credential rotations. A different project requires a new reader.
          const pin = !snapshot.error && config.gitlabTracking && !row.gitlabIdentity
            ? snapshot.data?.gitlabIdentity : undefined;
          if (clearCredential || pin || row.retryAt !== snapshot.retryAt)
            try {
              await this.queue.run(async () => {
                if (this.pending.get(id)?.task !== task) return;
                const disk = await this.read();
                const saved = disk.entries.find((e) => e.config.id === id);
                if (!saved) return;
                if (pin) saved.gitlabIdentity = pin;
                if (clearCredential && saved.auth) delete saved.secure;
                if (snapshot.retryAt) saved.retryAt = snapshot.retryAt;
                else delete saved.retryAt;
                await writeJson(this.file, schema.parse(disk), limit);
              });
            } catch {
              if (pin) {
                snapshot.data = null;
                snapshot.updated = null;
                snapshot.error = "Unable to keep this GitLab project identity. Check workspace access.";
              } else snapshot.error = clearCredential
                ? "Access denied. Could not clear the rejected credential from disk. Reconnect in Integrations."
                : "Could not save the provider’s retry time. Check workspace access.";
            }
          if (this.pending.get(id)?.task === task) {
            if (snapshot.data) delete snapshot.data.recent;
            if (rejected) {
              this.locked.add(id);
              this.sessions.delete(id);
            }
            this.cache.set(id, snapshot);
            this.revision = randomUUID();
          }
        })
        .finally(() => {
          if (this.pending.get(id)?.task === task) this.pending.delete(id);
        });
      this.pending.set(id, { task, controller });
      return { task };
    });
    await work?.task;
  }
  async command(cmd: ConnectCommand, removed?: (source: Config["source"]) => void) {
    if (cmd.action === "refresh") {
      await this.refresh(cmd.id, cmd.force, undefined, cmd.expectedRevision);
      const current = await this.get();
      if (cmd.force) this.requireRevision(current.sources.find((s) => s.config.id === cmd.id), cmd.expectedRevision);
      return current;
    }
    if (cmd.action === "calendarVisibility") {
      // Apply one display choice to the latest settings. This action never
      // changes credentials, interrupts a refresh or contacts a provider.
      await this.queue.run(async () => {
        const disk = await this.read();
        const entry = disk.entries.find(e => e.config.id === cmd.id);
        this.requireRevision(entry, cmd.expectedRevision);
        if (!entry || !isCalendarSource(entry.config.source)) notFound();
        validate(entry.config);
        if ((entry.config.calendarVisible !== false) === cmd.visible) return;
        entry.config.calendarVisible = cmd.visible;
        disk.audit.push({at: Date.now(), id: cmd.id, source: entry.config.source, action: "edit"});
        disk.audit = disk.audit.slice(-250);
        await writeJson(this.file, schema.parse(disk), limit);
        this.configChanged(cmd.id);
      });
      return this.get();
    }
    const id = cmd.action === "remove" ? cmd.id : cmd.config.id;
    let recheck = false;
    let savedRevision: string | undefined;
    await this.queue.run(async () => {
      const disk = await this.read();
      const entry = disk.entries.find((c) => c.config.id === id);
      this.requireRevision(entry, cmd.expectedRevision);
      let token: string | undefined;
      if (cmd.action === "remove") {
        if (!entry) notFound();
        disk.entries = disk.entries.filter((e) => e.config.id !== id);
      } else {
        let config = cmd.config;
        validate(config, cmd.action === "connect" ? cmd.token : undefined);
        validatePublicFields(config, entry?.config, cmd.action === "connect" ? cmd.token : undefined);
        if (cmd.action === "edit" && entry && isDeepStrictEqual(entry.config, config)) {
          savedRevision = this.configRevision(id);
          return;
        }
        let calendarId=entry?.calendarId;
        if(cmd.action==="connect"&&cmd.calendar) {
          const source=config.source;
          if(!isCalendarSource(source)||entry||config.target)
            throw new LocalError(400,"Choose another calendar as a new connection.");
          if("googleId" in cmd.calendar){
            if(source!=="googleCalendar")throw new LocalError(400,"Check the calendar provider.");
            calendarId=cmd.calendar.googleId;
          }else calendarId=this.calendarOffers.resolve(
            {source,connection:id,grant:cmd.grant,token:cmd.token},cmd.calendar.choice);
          config={...config,target:calendarIdentity(source,calendarId)};
        } else if (isCalendarSource(config.source)&&config.target&&!entry) {
          throw new LocalError(400,"Choose a calendar from the account or enter its calendar ID.");
        }
        if (
          entry &&
          (entry.config.source !== config.source ||
            entry.config.target !== config.target ||
            entry.config.metricPath !== config.metricPath ||
            (entry.config.clockifyRegion ?? "api") !== (config.clockifyRegion ?? "api") ||
            (entry.config.paperclipPort ?? 3100) !== (config.paperclipPort ?? 3100))
        )
          throw new LocalError(409, "Connect a different target separately.");
        if (
          disk.entries.some(
            (r) =>
              r.config.id !== id &&
              r.config.source === config.source &&
              (r.config.target === config.target ||
                (!entry && config.source === "gitlab" && r.config.target.toLowerCase() === config.target.toLowerCase())) &&
              r.config.metricPath === config.metricPath,
          )
        )
          throw new LocalError(409, "That source is already connected. Open its settings.");
        if (entry && !config.history) {
          delete entry.observations;
          delete entry.samples;
        }
        if (entry && !config.intervals) delete entry.counters;
        if (entry?.counters && !config.intervalDetails) clearIntervalDetails(entry.counters);
        if (entry?.counters && (!config.enabled || cmd.action === "connect")) {
          entry.counters.fresh = true;
          entry.counters.high = [];
        }
        if (cmd.action === "edit") {
          if (!entry) notFound();
          recheck =
            !isDeepStrictEqual(entry.config.gitlabTracking, config.gitlabTracking) ||
            !!entry.config.executionLog !== !!config.executionLog ||
            !!entry.config.reviewClosed !== !!config.reviewClosed ||
            !!entry.config.breakdown !== !!config.breakdown ||
            !!entry.config.pathMatching !== !!config.pathMatching ||
            !!entry.config.subagents !== !!config.subagents ||
            (!entry.config.intervals && !!config.intervals) ||
            (!entry.config.intervalDetails && !!config.intervalDetails) ||
            (!entry.config.enabled && config.enabled) ||
            (!entry.config.history &&
              !!config.history &&
              (config.source === "openclaw" || config.source === "n8n" || metricSource(config.source))) ||
            !!config.paperclipCost !== !!entry.config.paperclipCost ||
            config.dateField !== entry.config.dateField ||
            config.doneField !== entry.config.doneField;
          entry.config = config;
        } else {
          if (cmd.grant && cmd.token) throw new LocalError(400, "Choose one sign-in method.");
          const approval = googleSource(config.source) ? this.google : this.signIn;
          token = cmd.grant ? approval.credential(cmd.grant, config.source, id) : cmd.token;
          if (cmd.grant && token && config.source === "googleCalendar" &&
              JSON.parse(token).calendarList && !(cmd.calendar && "choice" in cmd.calendar))
            throw new LocalError(400,"Use calendar list access only to select another calendar.");
          if (needsToken.includes(config.source) && !token)
            throw new LocalError(400, "Enter the provider token.");
          if (disk.entries.length >= maxConnections && !entry)
            throw new LocalError(409, "Remove a connection before adding another.");
          let secure: string | undefined;
          if (cmd.remember) {
            if (localTokenSources.includes(config.source))
              throw new LocalError(400, "Loopback service tokens are session-only.");
            if (!keys || !token)
              throw new LocalError(400, "Secure storage is unavailable. Use a session token.");
            try {
              secure = keys.encrypt(token);
            } catch {
              throw new LocalError(503, "Unlock secure storage, or choose session only.");
            }
          }
          const retryAt = entry ? Math.max(entry.retryAt ?? 0, this.cache.get(id)?.retryAt ?? 0) : 0;
          const next = {
            config,
            calendarId,
            auth: !!token,
            secure,
            renewing: cmd.grant ? true : undefined,
            retryAt: retryAt > Date.now() ? retryAt : undefined,
          };
          if (entry) Object.assign(entry, next);
          else disk.entries.push(next);
        }
      }
      disk.audit.push({
        at: Date.now(),
        id,
        source: cmd.action === "remove" ? entry!.config.source : cmd.config.source,
        action: cmd.action,
      });
      disk.audit = disk.audit.slice(-250);
      await writeJson(this.file, schema.parse(disk), limit);
      this.configChanged(id);
      if (cmd.action !== "remove") savedRevision = this.configRevision(id);
      else removed?.(entry!.config.source);
      if ((cmd.action === "remove" ? entry!.config.source : cmd.config.source) === "todoist")
        this.todoistSession = Symbol();
      // A label, color or cadence change does not replace a delegated
      // account. Let its in-flight token rotation finish, even if the
      // provider has already invalidated the previous refresh token.
      if (cmd.action !== "edit" || !entry?.renewing || !cmd.config.enabled || recheck)
        this.retireRead(id);
      if (cmd.action !== "edit") {
        this.locked.delete(id);
        this.cache.delete(id);
        this.sessions.delete(id);
        if (token && cmd.action === "connect" && !cmd.remember) this.sessions.set(id, token);
      } else if (!cmd.config.enabled || recheck) {
        const previous = this.cache.get(id);
        if (previous?.retryAt && previous.retryAt > Date.now())
          this.cache.set(id, { ...previous, updated: null, data: null });
        else this.cache.delete(id);
      }
    });
    if (cmd.action !== "remove" && cmd.config.enabled && (cmd.action === "connect" || recheck || cmd.verify))
      await this.refresh(id, true, undefined, savedRevision);
    const current = await this.get();
    if (cmd.expectedRevision !== undefined && savedRevision)
      this.requireRevision(current.sources.find((s) => s.config.id === id), savedRevision);
    return current;
  }
}
