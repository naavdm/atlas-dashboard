import { parseLog, counter, projectKeys, fileKey, type UsageIndex, type LogScan } from "./usage-index";
import { readNumber } from "../shared/metric";
import { detailLimit, enrich, type Detail } from "./codex-breakdown";
import { inspectRollout } from "./codex-dates";
import type { UsageRow } from "../shared/usage-row";
import { counted } from "../shared/wording";
// Isolate synchronous SQLite reads and parsing from the desktop UI. No shell, SQL inputs,
// model calls or access to conversation fields in either database.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { pathToFileURL } from "node:url";
import type { DatabaseSync as Reader } from "node:sqlite";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { connectionPayload, usageRow, type Config, type Job, type Payload } from "../shared/connections";
import { readRecording } from "./recorded-api";
import { recordingFile } from "../shared/api-recording";
import { readApiUsage } from "./api-usage";
import { readCursor } from "./cursor";
import { readExecutions, executionNotice } from "./hermes-executions";
import { readOpenClaw } from "./openclaw";
import { localIssue, LocalReadIssue } from "./local-failure";
import { readAgent } from "./agent";
import { reportInput } from "../shared/tracking";

const { config, root, index }: { config: Config; root: string; index?: UsageIndex } = workerData;
const nextIndex: UsageIndex = {};
const clean = (v: unknown, n = 96) =>
  typeof v === "string"
    ? v
        .replace(/[\x00-\x1f\x7f]/g, " ")
        .trim()
        .slice(0, n)
    : "";
const folder = (v: unknown) => clean(typeof v === "string" ? v.split(/[\\/]/).filter(Boolean).at(-1) : "");
function stamp(value: unknown) {
  const n =
    typeof value === "string"
      ? Date.parse(value)
      : typeof value === "number"
        ? value < 1e11
          ? value * 1000
          : value
        : NaN;
  return Number.isFinite(n) && n > 0 && n < 8640000000000000 ? new Date(n).toISOString() : null;
}
const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1e16 ? v : null);
const hash = (v: unknown) => createHash("sha256").update(String(v)).digest("hex").slice(0, 20);
function object(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
const result: Payload = {
  summary: "",
  warnings: [],
  milestones: [],
  usage: [],
  reports: [],
  jobs: [],
  items: [],
};
let canonicalRoot: string | undefined;
async function safe(file: string, dir = false) {
  canonicalRoot ??= await realpath(root);
  const child = relative(canonicalRoot, await realpath(file));
  if (isAbsolute(child) || child.split(sep)[0] === "..") throw new LocalReadIssue("unsupportedPath");
  const info = await lstat(file);
  if (dir ? !info.isDirectory() : !info.isFile()) throw new LocalReadIssue("unsupportedPath");
  return info;
}
async function text(file: string, limit: number) {
  const s = await safe(file);
  if (s.size > limit) throw Error();
  const handle = await open(file, "r");
  try {
    const b = Buffer.alloc(s.size);
    let at = 0;
    while (at < b.length) {
      const { bytesRead } = await handle.read(b, at, b.length - at, at);
      if (!bytesRead) break;
      at += bytesRead;
    }
    return b.toString("utf8", 0, at);
  } finally {
    await handle.close();
  }
}
async function list(
  dir: string,
  test: (name: string) => boolean,
  dirs = false,
  budget?: { left: number; unreadable: number; denied: boolean },
) {
  await safe(dir, true);
  const items: { path: string; size: number; modified: number }[] = [];
  const selected: string[] = [];
  let seen = 0;
  for await (const entry of await opendir(dir)) {
    if (budget) {
      if (!budget.left) break;
      budget.left--;
    }
    if (++seen > 4000) {
      if (result.warnings.length < 6) result.warnings.push("Directory scan limited to 4,000 entries.");
      break;
    }
    if (!(dirs ? entry.isDirectory() : entry.isFile()) || !test(entry.name)) continue;
    selected.push(join(dir, entry.name));
  }
  // Validate a bounded group of metadata reads together. All contents are
  // still read serially, under the same per-source size and permission limits.
  for (let i = 0; i < selected.length; i += 16) {
    const group = await Promise.all(
      selected.slice(i, i + 16).map(async (path) => {
        try {
          const s = await safe(path, dirs);
          return { path, size: s.size, modified: s.mtimeMs };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
          if (budget) {
            budget.unreadable++;
            if (localIssue(error) === "access") budget.denied = true;
            return;
          }
          throw error;
        }
      }),
    );
    for (const item of group) if (item) items.push(item);
  }
  return items.sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path));
}
async function reports() {
  const files = await list(join(root, ".atlas-reports"), (n) => /\.json$/i.test(n));
  let ignored = 0,
    duplicates = 0;
  const known = new Set<string>();
  for (const f of files.slice(0, 100)) {
    try {
      const data = reportInput.parse(JSON.parse(await text(f.path, 64000)));
      if (Date.parse(data.observedAt) > Date.now() + 300000) throw Error();
      const key = JSON.stringify([data.project, data.agent, Date.parse(data.observedAt)]);
      if (known.has(key)) {
        duplicates++;
        continue;
      }
      known.add(key);
      result.reports.push(data);
    } catch {
      ignored++;
    }
  }
  if (duplicates) result.warnings.push(duplicates + " duplicate reports ignored.");
  if (ignored) result.warnings.push(ignored + " invalid or future-dated reports ignored.");
  if (files.length > 100) result.warnings.push("Showing the newest 100 files.");
  result.summary = counted(result.reports.length, "project report") + " available for review";
}
async function companions(file: string) {
  return Promise.all(
    ["-wal", "-shm", "-journal"].map(async (suffix) => {
      try {
        await safe(file + suffix);
        return true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw e;
      }
    }),
  );
}

// No temporary copies of potentially private session databases. A closed
// WAL database has no journal or shared-memory file. Even opening it with
// SQLITE_OPEN_READONLY can create both files or fail on a read-only mount.
// Accept that snapshot only while its full file identity remains stable
// and no writer appears. Never ignore a live WAL. Keep all callers pure
// until after verification so a rejected read cannot leak partial results.
async function readDatabase<T>(file: string, read: (db: Reader) => T) {
  const { DatabaseSync } = await import("node:sqlite");
  await safe(file);
  const identity = async () => {
    const s = await lstat(file, { bigint: true });
    if (!s.isFile()) throw Error();
    return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":");
  };
  const initial = await identity();
  const [wal, shm, journal] = await companions(file);
  if (wal !== shm) throw new LocalReadIssue("changed");
  const locked = wal || journal;
  const db = new DatabaseSync(locked ? file : pathToFileURL(file).href + "?immutable=1", {
    readOnly: true,
    allowExtension: false,
  });
  let value: T;
  try {
    db.exec(
      "PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1000; PRAGMA temp_store=MEMORY; BEGIN;",
    );
    value = read(db);
  } finally {
    db.close();
  }
  if (!locked && ((await companions(file)).some(Boolean) || initial !== (await identity())))
    throw new LocalReadIssue("changed");
  return value;
}
// Only explicit inspections enter here. Ordinary sync, counter observations
// and breakdown-index hits never look up additional rollouts.
async function counterDates({ row, zone }: { row: UsageRow; zone: string }) {
  if (config.source !== "codex" || !["cli", "desktop"].includes(config.target)) throw Error();
  const dir = config.target === "cli"
    ? join(root, ".codex")
    : join(root, ".local", "share", "chatgpt-desktop-account");
  const snapshot = async () => {
    if ((await realpath(dir)) !== dir) throw Error();
    const files = await list(dir, (n) => /^state_\d+\.sqlite$/.test(n));
    if (files.length !== 1 || result.warnings.length) throw Error();
    const file = files[0].path;
    const identity = [];
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      try {
        const s = await lstat(file + suffix, { bigint: true });
        if (!s.isFile() || s.nlink !== 1n) throw Error();
        identity.push([suffix, s.dev, s.ino, s.size, s.ctimeNs, s.mtimeNs].join(":"));
      } catch (e) {
        if (!suffix || (e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    }
    return { file, identity: identity.join("|") };
  };
  const before = await snapshot();
  const selected = await readDatabase(before.file, (db) => {
    if (!db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='threads' AND sql LIKE 'CREATE TABLE %'").get())
      throw Error();
    // Recover one raw UUID only inside this worker. Bound the identity scan
    // just like the normal reader. Other rows' paths are never requested.
    const ids = db.prepare("SELECT CASE WHEN length(CAST(id AS BLOB)) <= 128 THEN id END AS id FROM threads LIMIT 3001").all();
    const matches = ids.filter((r) => typeof r.id === "string" && hash(r.id) === row.session);
    if (ids.length > 3000 || matches.length !== 1) throw Error();
    const id = matches[0].id as string;
    const fields = new Set(db.prepare("PRAGMA table_info(threads)").all().map((r) => r.name));
    const cols = [
      "tokens_used", "updated_at", "updated_at_ms", "created_at", "created_at_ms", "rollout_path",
      "cwd", "model_provider", "model", ...(config.pathMatching ? ["git_repo_root", "git_origin_url"] : []),
    ].filter((field) => fields.has(field));
    const values = db.prepare("SELECT " + cols.join(",") + " FROM threads WHERE id = ? COLLATE BINARY LIMIT 2").all(id);
    if (values.length !== 1) throw Error();
    const v = values[0];
    const keys = config.pathMatching ? projectKeys(v.cwd, v.git_repo_root, v.git_origin_url) : {};
    if (v.tokens_used !== row.total ||
      (stamp(v.updated_at_ms) ?? stamp(v.updated_at)) !== row.at ||
      (stamp(v.created_at_ms) ?? stamp(v.created_at) ?? undefined) !== row.startedAt ||
      (clean(v.model_provider, 100) || "Unreported") !== row.provider || clean(v.model, 100) !== row.model ||
      folder(v.cwd) !== row.project || keys.repoKey !== row.repoKey ||
      JSON.stringify(keys.pathKeys) !== JSON.stringify(row.pathKeys)) throw Error();
    return { id, file: v.rollout_path };
  });
  const reply = await inspectRollout(dir, selected.id, selected.file, row, zone);
  const after = await snapshot();
  if (before.file !== after.file || before.identity !== after.identity) throw Error();
  return reply;
}

async function database(dir: string, isCodex: boolean) {
  const details: Detail[] = [];
  let file = join(dir, "state.db");
  if (isCodex) {
    const files = await list(dir, (n) => /^state_\d+\.sqlite$/.test(n));
    if (!files.length) throw new LocalReadIssue("missing");
    file = files[0].path;
  }
  const rows = await readDatabase(file, (db) => {
    const table = isCodex ? "threads" : "sessions";
    if (
      !db
        .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name=? AND sql LIKE 'CREATE TABLE %'")
        .get(table)
    )
      throw new LocalReadIssue("format");
    const available = new Set(
      db
        .prepare("PRAGMA table_info(" + table + ")")
        .all()
        .map((row) => row.name),
    );
    const cols = isCodex
      ? [
          "id",
          "model_provider",
          "cwd",
          "model",
          "tokens_used",
          ...(config.breakdown ? ["rollout_path"] : []),
          "created_at",
          "created_at_ms",
          "updated_at",
          "updated_at_ms",
        ]
      : [
          "id",
          "model",
          "source",
          "started_at",
          "ended_at",
          "last_activity_at",
          "tool_call_count",
          "api_call_count",
          "input_tokens",
          "output_tokens",
          "cache_read_tokens",
          "cache_write_tokens",
          "reasoning_tokens",
          "billing_provider",
          "estimated_cost_usd",
          "actual_cost_usd",
          "cwd",
          "git_repo_root",
        ];
    if (config.pathMatching) {
      if (isCodex) cols.push("git_repo_root");
      cols.push("git_origin_url");
    }
    if (
      !["id", isCodex ? "tokens_used" : "input_tokens", isCodex ? "updated_at" : "started_at"].every((k) =>
        available.has(k),
      )
    )
      throw new LocalReadIssue("format");
    const fields = cols.filter((k) => available.has(k)).join(",");
    const ordering = isCodex
      ? available.has("updated_at_ms")
        ? "coalesce(updated_at_ms, updated_at * 1000)"
        : "updated_at"
      : available.has("last_activity_at") && available.has("ended_at")
        ? "coalesce(last_activity_at,ended_at,started_at)"
        : "started_at";
    const rows = db
      .prepare("SELECT " + fields + " FROM " + table + " ORDER BY " + ordering + " DESC LIMIT 3001")
      .all();
    return rows;
  });
  if (rows.length > 3000) result.warnings.push("Showing the latest 3,000 sessions.");
  let skipped = 0;
  const knownJobs = new Set(result.jobs.map((j) => j.id));
  for (const v of rows.slice(0, 3000)) {
    const at = isCodex
      ? (stamp(v.updated_at_ms) ?? stamp(v.updated_at))
      : (stamp(v.last_activity_at) ?? stamp(v.ended_at) ?? stamp(v.started_at));
    const input = counter(v.input_tokens),
      output = counter(v.output_tokens),
      cacheRead = counter(v.cache_read_tokens),
      cacheWrite = counter(v.cache_write_tokens);
    const cost = count(v.actual_cost_usd) ?? count(v.estimated_cost_usd);
    const total = isCodex
      ? counter(v.tokens_used)
      : (input ?? 0) + (output ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0);
    if (
      !v.id ||
      !at ||
      Date.parse(at) > Date.now() + 60000 ||
      total === null ||
      !Number.isSafeInteger(total) ||
      [v.input_tokens, v.output_tokens, v.cache_read_tokens, v.cache_write_tokens].some(
        (n) => n != null && counter(n) === null,
      ) ||
      (!isCodex &&
        input === null &&
        output === null &&
        cacheRead === null &&
        cacheWrite === null &&
        cost === null)
    ) {
      skipped++;
      continue;
    }
    const session = hash(!isCodex && config.target ? config.target + "\0" + v.id : v.id);
    const start = isCodex ? (stamp(v.created_at_ms) ?? stamp(v.created_at)) : stamp(v.started_at);
    const elapsed = start && start < at ? Math.floor((Date.parse(at) - Date.parse(start)) / 1000) : undefined;
    const match = !isCodex && typeof v.id === "string" && /^cron_(.+)_\d{8}_\d{6}$/.exec(v.id);
    const key = match ? hash(match[1]) : "";
    const jobId = knownJobs.has(key) ? config.id + ":" + key : undefined;
    const row = usageRow.safeParse({
      elapsed,
      jobId,
      startedAt: start && start <= at ? start : undefined,
      ...(match && { activity: "automation" }),
      id: (isCodex ? "codex:" : "hermes:") + session,
      session,
      at,
      provider: clean(isCodex ? v.model_provider : v.billing_provider, 100) || "Unreported",
      model: clean(v.model, 100),
      agent: isCodex
        ? "Codex"
        : clean(["Hermes", config.target, clean(v.source)].filter(Boolean).join(" · ")),
      // Enabling digest matches must not change existing Codex folder-name rules.
      project: isCodex ? folder(v.cwd) : folder(v.git_repo_root) || folder(v.cwd),
      ...(config.pathMatching && projectKeys(v.cwd, v.git_repo_root, v.git_origin_url)),
      total,
      ...(!isCodex &&
        (input === null || output === null) && { tokenState: total > 0 ? "partial" : "missing" }),
      input,
      output,
      cacheRead,
      cacheWrite,
      reasoning: counter(v.reasoning_tokens),
      calls: counter(v.api_call_count),
      tools: counter(v.tool_call_count),
      cost,
      kind: count(v.actual_cost_usd) !== null ? "billed" : cost !== null ? "estimate" : "unknown",
    });
    if (row.success) {
      result.usage.push(row.data);
      if (isCodex && config.breakdown && row.data.total > 0 && details.length < detailLimit) {
        details.push({ row: row.data, path: v.rollout_path, id: v.id });
      }
    } else skipped++;
  }
  if (skipped) result.warnings.push(skipped + " incomplete session counters omitted.");
  result.countersRead = true;
  if (rows.length > 3000 || skipped) result.countersPartial = true;
  if (details.length) {
    const coverage = await enrich(dir, details, index?.details);
    nextIndex.details = coverage.next;
    result.coverage = {
      files: details.length,
      reused: coverage.reused,
      duplicates: 0,
      skipped: details.length - coverage.next.size,
      partial: result.usage.some((r) => r.total > 0 && r.input === null),
    };
  }
}
async function hermes() {
  let dir = join(root, ".hermes");
  if (config.target) dir = join(dir, "profiles", config.target);
  let jobs = false,
    db = false;
  const issues = new Set<ReturnType<typeof localIssue>>();
  try {
    const entries = object(JSON.parse(await text(join(dir, "cron", "jobs.json"), 8 * 1024 * 1024))).jobs;
    if (!Array.isArray(entries)) throw new LocalReadIssue("format");
    const upper = Date.now() + 60_000;
    let future = false;
    const observed = (value: unknown) => {
      const time = stamp(value);
      if (time && Date.parse(time) > upper) {
        future = true;
        return null;
      }
      return time;
    };
    for (const entry of entries.slice(0, 2000)) {
      const v = object(entry);
      if (!v.id) continue;
      const outcome = clean(v.last_status).toLowerCase();
      const last = observed(v.last_run_at);
      // Hermes cron/jobs.py records a sticky failure timestamp separately
      // from last_status. Do not copy the adjacent detail or error text.
      const lastFailureAt = observed(object(v.last_failure).at);
      const status: Job["status"] =
        v.state === "running"
          ? "running"
          : ((
              {
                ok: "success",
                success: "success",
                failed: "failed",
                error: "failed",
                skipped: "skipped",
                cancelled: "skipped",
                missed: "skipped",
                running: "running",
                delivery_failed: "success",
                delivery_queued: "success",
              } as Record<string, Job["status"]>
            )[outcome] ?? "unknown");
      result.jobs.push({
        id: hash(v.id),
        name: clean(v.name, 120) || "Unnamed job",
        enabled:
          (v.enabled === undefined || !!v.enabled) &&
          v.state !== "paused" &&
          v.state !== "completed" &&
          !v.paused_at,
        last,
        lastFailureAt: lastFailureAt ?? undefined,
        next: stamp(v.next_run_at),
        status,
        schedule: clean(v.schedule_display, 140) || clean(object(v.schedule).display, 140),
        completed: v.state === "completed" ? true : undefined,
        notice: executionNotice(outcome),
      });
    }
    if (entries.length > 2000) result.warnings.push("Showing the first 2,000 jobs.");
    if (future) result.warnings.push("Ignored future Hermes execution timestamps.");
    jobs = true;
  } catch (error) {
    const issue = localIssue(error);
    issues.add(issue);
    result.warnings.push(issue === "access"
      ? "Couldn’t read the Hermes job list. Check read access to this profile’s cron folder."
      : "Couldn’t read the Hermes job list.");
  }
  try {
    const g = object(JSON.parse(await text(join(dir, "gateway_state.json"), 1024 * 1024)));
    if (typeof g.gateway_state === "string")
      result.agent = {
        status: clean(g.gateway_state, 60),
        at: stamp(g.updated_at),
        active: count(g.active_agents),
      };
  } catch (error) {
    issues.add(localIssue(error));
    result.warnings.push("Gateway status is unavailable.");
  }
  try {
    await database(dir, false);
    db = true;
  } catch (error) {
    const issue = localIssue(error);
    issues.add(issue);
    result.warnings.push(issue === "access"
      ? "Session usage is unavailable. Check read permissions for this profile’s state.db."
      : issue === "missing"
        ? "Session usage is unavailable. No state.db found for this Hermes profile."
        : "Session usage is unavailable. Check the Hermes version and database access.");
  }
  if (!db && !jobs && !result.agent) {
    const issue = (["access", "unsupportedPath", "changed", "format", "other", "missing"] as const)
      .find((kind) => issues.has(kind));
    throw new LocalReadIssue(issue ?? "other");
  }
  if (config.executionLog && jobs) {
    try {
      const jobsCopy = result.jobs.map((job) => ({ ...job }));
      result.runLog = await readDatabase(join(dir, "cron", "executions.db"), (db) =>
        readExecutions(db, jobsCopy, hash, result.warnings),
      );
      result.jobs = jobsCopy;
    } catch {
      result.warnings.push(
        "Execution history unavailable. Check this profile’s cron/executions.db or turn off the optional reader.",
      );
    }
  }
  result.summary = [
    jobs ? counted(result.jobs.length, "scheduled job") : "",
    db ? counted(result.usage.length, "session") : "",
    result.agent ? "Gateway record" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
type Transcript = {
  path: string;
  size: number;
  modified: number;
  subagent: boolean;
};

const logLimit = 32 * 1024 * 1024;
const readLimit = 128 * 1024 * 1024;
const newestLog = (a: Transcript, b: Transcript) =>
  b.modified - a.modified || a.path.localeCompare(b.path);

async function discoverLogs() {
  const base = join(root, ".claude", "projects");
  const dirs = await list(base, () => true, true);
  const budget = { left: 12000, unreadable: 0, denied: false };
  const files: Transcript[] = [];
  let capped = dirs.length > 1024;
  // A directory's mtime need not reflect recent appends to a transcript.
  // Rank files themselves across the whole bounded discovery set.
  for (const dir of dirs.slice(0, 1024)) {
    if (!budget.left) break;
    try {
      const logs = await list(dir.path, (n) => n.endsWith(".jsonl"), false, budget);
      if (logs.length > 300) capped = true;
      for (const log of logs.slice(0, 300)) files.push({ ...log, subagent: false });
    } catch (error) {
      budget.unreadable++;
      if (localIssue(error) === "access") budget.denied = true;
    }
  }
  if (config.subagents) {
    // Limit discovery to the siblings of recent, approved top-level logs.
    for (const file of files.sort(newestLog).slice(0, 300)) {
      if (!budget.left) break;
      const sessionDir = file.path.slice(0, -6);
      if (!/^[\w-]{1,128}$/.test(sessionDir.split(sep).at(-1) ?? "")) continue;
      try {
        await safe(sessionDir, true);
        const agents = await list(
          join(sessionDir, "subagents"),
          (n) => /^agent-[\w-]{1,128}\.jsonl$/.test(n),
          false,
          budget,
        );
        if (agents.length > 50) capped = true;
        for (const agent of agents.slice(0, 50)) files.push({ ...agent, subagent: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") budget.unreadable++;
        if (localIssue(error) === "access") budget.denied = true;
      }
    }
  }
  return {
    files: files.sort(newestLog).slice(0, 300),
    discoveryLimited: capped || !budget.left || !!result.warnings.length,
    fileLimited: files.length > 300,
    unreadable: budget.unreadable,
    denied: budget.denied,
  };
}

async function openedLog<T>(
  file: Transcript,
  inspect: (handle: Awaited<ReturnType<typeof open>>, key: string) => Promise<T>,
) {
  const meta = await safe(file.path);
  if (meta.nlink !== 1 || meta.size !== file.size || meta.mtimeMs !== file.modified) throw Error();
  const handle = await open(
    file.path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || meta.dev !== stat.dev || meta.ino !== stat.ino) throw Error();
    const tag = JSON.stringify([!!config.pathMatching, file.subagent]);
    const key = fileKey(file.path, stat, tag);
    if (key !== fileKey(file.path, meta, tag)) throw Error();
    const value = await inspect(handle, key);
    if (key !== fileKey(file.path, await handle.stat(), tag)) throw Error();
    return value;
  } finally {
    await handle.close();
  }
}

async function claude(): Promise<LogScan> {
  const discovered = await discoverLogs();
  const { files, fileLimited, discoveryLimited } = discovered;
  let unreadable = discovered.unreadable;
  let denied = discovered.denied;
  const approved: { file: Transcript; key: string; bytes: number }[] = [];
  let remaining = readLimit,
    large = 0,
    byteLimited = false;
  // Reopen every candidate even for a complete cache hit. Neither an old
  // manifest nor a digest proves that a source is still available.
  // Parallelize metadata checks only. Process the answers in newest-first
  // order, then read content serially under the aggregate byte limit.
  for (let i = 0; i < files.length; i += 8) {
    const group = await Promise.all(
      files.slice(i, i + 8).map(async (file) => {
        const bytes = Math.min(file.size, logLimit);
        const key =
          bytes > remaining ? undefined : await openedLog(file, async (_, key) => key).catch((error) => {
            if (localIssue(error) === "access") denied = true;
            return undefined;
          });
        return { file, bytes, key };
      }),
    );
    for (const { file, bytes, key } of group) {
      if (bytes > remaining) byteLimited = true;
      else if (!key) unreadable++;
      else {
        approved.push({ file, key, bytes });
        remaining -= bytes;
        if (bytes < file.size) large++;
      }
    }
  }
  const notes: string[] = [];
  if (discoveryLimited)
    notes.push(
      "Some folders or subagent logs may be missing. Discovery checks up to 1,024 projects, 12,000 nested entries, 4,000 entries per directory and 50 subagent logs per session.",
    );
  if (large)
    notes.push(
      counted(large, "large transcript") + " truncated to complete recent lines within the last 32 MiB each.",
    );
  let partial = fileLimited || byteLimited || !!notes.length;
  // Include order, scope, coverage and even later files beyond the row cap.
  // This allows exact reuse of a capped result without caching any extra rows.
  const scanKey = createHash("sha256")
    .update(
      JSON.stringify([!!config.pathMatching, !!config.subagents, partial, notes, approved.map((x) => x.key)]),
    )
    .digest("hex");
  if (!unreadable && scanKey === index?.scanKey)
    return { logs: [], partial, scanKey, reuseScan: true };

  let records = 0;
  const logs: LogScan["logs"] = [];
  for (const { file, key, bytes } of approved) {
    const count = index?.logs?.get(key);
    if (count !== undefined) {
      records += count;
      logs.push({ key });
    } else {
      try {
        const tail = await openedLog(file, async (handle, actual) => {
          if (key !== actual) throw Error();
          const buffer = Buffer.alloc(bytes);
          const start = file.size - bytes;
          let offset = 0;
          while (offset < bytes) {
            const read = await handle.read(buffer, offset, bytes - offset, start + offset);
            if (!read.bytesRead) throw Error();
            offset += read.bytesRead;
          }
          return buffer;
        });
        // Verify the stable byte range before decoding. A session can keep
        // appending after this check and the next scan will see those lines.
        const clipped = bytes < file.size;
        const first = clipped ? tail.indexOf(10) + 1 : 0;
        const text = clipped && !first ? "" : tail.toString("utf8", first);
        const counters = parseLog(text, file.subagent, !!config.pathMatching);
        records += counters.rows.length;
        logs.push({ key, counters });
      } catch (error) {
        unreadable++;
        if (localIssue(error) === "access") denied = true;
      }
    }
    if (records > 12000) {
      partial = true;
      break;
    }
  }
  if ((files.length || unreadable) && !logs.length) throw new LocalReadIssue(denied ? "access" : "other");
  if (unreadable)
    notes.push(denied
      ? "Some logs or folders were unavailable. Check read permissions under .claude/projects and refresh."
      : "Some logs or folders changed during the scan or could not be opened. Refresh to retry.");
  return { logs, notes, partial: partial || !!unreadable, scanKey: unreadable ? undefined : scanKey };
}
async function load() {
  switch (config.source) {
    case "metricFile": {
      const folder = join(root, ".atlas-metrics");
      await safe(folder, true);
      const raw = JSON.parse(await text(join(folder, config.target + ".json"), 512 * 1024));
      const metric = readNumber(raw, config.metricPath!);
      if (metric === undefined) throw Error();
      return connectionPayload.parse({ metric, summary: "Observed value · " + metric });
    }
    case "cursor": {
      const dir = join(root, ".atlas-usage");
      await safe(dir, true);
      return readCursor(await text(join(dir, "cursor.csv"), 8_000_000));
    }
    case "openai":
    case "anthropic":
    case "openrouterFile":
    case "gemini": {
      const dir = join(root, ".atlas-usage");
      await safe(dir, true);
      if (config.target === "recorder") {
        const source = config.source;
        const folder = join(dir, "recordings");
        await safe(folder, true);
        const snapshot = await readDatabase(join(folder, recordingFile(source)), db => readRecording(db,source));
        return connectionPayload.parse(snapshot);
      }
      const file = config.source === "openrouterFile" ? "openrouter" : config.source;
      return readApiUsage(config.source, await text(join(dir, file + ".json"), 8_000_000));
    }
    case "agentFeed": {
      const dir = join(root, ".atlas-agents");
      await safe(dir, true);
      return readAgent(config, JSON.parse(await text(join(dir, config.target + ".json"), 4_000_000)));
    }
    case "reports":
      await reports();
      break;
    case "openclaw": {
      const folder = join(root, ".openclaw", "state");
      await safe(folder, true);
      return readDatabase(join(folder, "openclaw.sqlite"), (db) => readOpenClaw(db, config));
    }
    case "hermes":
      await hermes();
      break;

    case "codex":
      await database(
        config.target === "cli"
          ? join(root, ".codex")
          : join(root, ".local", "share", "chatgpt-desktop-account"),
        true,
      );
      result.summary = counted(result.usage.length, "session") + " with total token counters";
      if (config.breakdown) {
        const matched = result.usage.filter((row) => row.input !== null).length;
        result.summary += " · " + matched + " with verified breakdowns";
        if (result.usage.some((row) => row.total > 0 && row.input === null)) {
          result.warnings.push(
            "Totals only for unmatched sessions. Detail checks cover the latest 128 nonempty sessions with compatible local counters.",
          );
        }
      }
      break;
    default:
      throw Error();
  }
  return connectionPayload.parse(result);
}
function readFailed(error: unknown) {
  parentPort?.postMessage({ error: true, issue: localIssue(error) });
}
if (workerData.counterDates)
  counterDates(workerData.counterDates).then(
    (reply) => parentPort?.postMessage(reply),
    () => parentPort?.postMessage(null),
  );
else if (config.source === "claude")
  claude().then(
    (scan) => parentPort?.postMessage({ scan }),
    readFailed,
  );
else
  load().then(
    (data) => {
      // Large database snapshots and exports are still read afresh. Hash
      // sanitized data here so an identical result need not cross the worker
      // boundary or be decoded again on the desktop and in every client.
      if (data.usage.length >= 64) {
        nextIndex.usageHash = createHash("sha256").update(JSON.stringify(data.usage)).digest("hex");
        if (nextIndex.usageHash === index?.usageHash) {
          parentPort?.postMessage({ same: true, index: nextIndex, data: { ...data, usage: [] } });
          return;
        }
      }
      const keep = nextIndex.details || nextIndex.usageHash;
      parentPort?.postMessage({ data, index: keep ? nextIndex : undefined });
    },
    readFailed,
  );
