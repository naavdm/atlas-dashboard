import type { DatabaseSync } from "node:sqlite";
import { digest } from "../files";
import { counted } from "../shared/wording";
import {
  connectionPayload,
  type Config,
  type Job,
  type Observation,
  type UsageRow,
} from "../shared/connections";
import { clean } from "./common";
import { LocalReadIssue } from "./local-failure";

type Row = Record<string, unknown>;
function instant(ms: unknown) {
  return typeof ms === "number" && Number.isSafeInteger(ms) && ms > 0 && ms < 8640000000000000
    ? new Date(ms).toISOString()
    : null;
}
function result(v: unknown): Observation["result"] {
  return v === "ok" ? "success" : v === "error" ? "failed" : v === "skipped" ? "skipped" : "unknown";
}
const key = (row: Row) => digest([row.store_key, row.job_id]).slice(0, 32);
function schedule(row: Row) {
  if (row.schedule_kind === "every" && typeof row.every_ms === "number" && row.every_ms > 0) {
    const value = row.every_ms;
    const [unit, scale] =
      value % 3600000 === 0 ? ["h", 3600000] : value % 60000 === 0 ? ["min", 60000] : ["s", 1000];
    return "Every " + value / scale + " " + unit;
  }
  if (row.schedule_kind === "at") return "One time";
  if (row.schedule_kind === "cron")
    return clean([row.schedule_expr, row.schedule_tz].filter(Boolean).join(" "), 140) || "Cron";
  return "Schedule unavailable";
}

// Current OpenClaw state store only. Do not fall back to migrated JSON copies,
// read job payloads, or select free-text session content, output or errors.
export function readOpenClaw(db: DatabaseSync, config: Config) {
  for (const name of ["cron_jobs", "cron_run_logs"]) {
    if (
      !db
        .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name=? AND sql LIKE 'CREATE TABLE %'")
        .get(name)
    )
      throw new LocalReadIssue("format");
  }
  const schedules = db
    .prepare(
      `SELECT store_key,job_id,substr(name,1,120) AS name,enabled,
    substr(agent_id,1,96) AS agent_id,schedule_kind,substr(schedule_expr,1,100) AS schedule_expr,
    substr(schedule_tz,1,36) AS schedule_tz,every_ms,next_run_at_ms,running_at_ms,last_run_at_ms,last_run_status
    FROM cron_jobs ORDER BY updated_at DESC LIMIT 2001`,
    )
    .all();
  const events = db
    .prepare(
      `SELECT store_key,job_id,seq,ts,status,session_id,run_at_ms,duration_ms,
    substr(model,1,100) AS model,substr(provider,1,100) AS provider,total_tokens
    FROM cron_run_logs ORDER BY ts DESC,seq DESC LIMIT 3001`,
    )
    .all();
  const warnings: string[] = [];
  const upper = Date.now() + 60_000;
  let invalidTime = false;
  function observed(ms: unknown) {
    if (ms == null) return null;
    const time = instant(ms);
    if (time && Date.parse(time) <= upper) return time;
    invalidTime = true;
    return null;
  }
  if (schedules.length > 2000) warnings.push("Showing the 2,000 most recently updated jobs.");
  if (events.length > 3000) warnings.push("Usage covers the 3,000 latest runs.");
  const jobs: Job[] = [],
    agents = new Map<string, string>();
  for (const row of schedules.slice(0, 2000)) {
    const id = key(row);
    const last = observed(row.last_run_at_ms);
    const started = observed(row.running_at_ms);
    // A previous start marker is not evidence of another active run.
    const runningSince = started && (!last || started > last) ? started : undefined;
    agents.set(id, clean(row.agent_id, 96));
    jobs.push({
      id,
      name: clean(row.name, 120) || "Untitled automation",
      enabled: row.enabled === 1 ? true : row.enabled === 0 ? false : null,
      agent: agents.get(id) || undefined,
      runningSince,
      schedule: schedule(row),
      last,
      next: instant(row.next_run_at_ms),
      status: runningSince ? "running" :
        (row.last_run_at_ms != null && !last) ? "unknown" : result(row.last_run_status),
    });
  }
  const jobMap = new Map(jobs.map((j) => [j.id,j]));
  const usage: UsageRow[] = [],
    recent: Observation[] = [];
  const eventCount = Math.min(3000, events.length);
  let partial = events.length > eventCount;
  let noStart = false;
  for (const row of events.slice(0, 3000)) {
    const at = observed(row.run_at_ms ?? row.ts);
    if (!at) {
      partial = true;
      continue;
    }
    const id = key(row),
      status = result(row.status);
    const durationMs = typeof row.duration_ms === "number" && Number.isSafeInteger(row.duration_ms) && row.duration_ms >= 0
      ? row.duration_ms : undefined;
    const job = jobMap.get(id);
    // The local job and run tables may be observed between writes. Require
    // an actual run timestamp to compare starts. A log write timestamp on
    // its own cannot displace a reported in-flight run.
    if (job && row.run_at_ms != null && status !== "unknown" &&
        (!job.last || at >= job.last) && (!job.runningSince || at >= job.runningSince)) {
      if (at !== job.last || status === "failed" || job.status === "running" || job.status === "unknown") {
        job.last = at;
        job.status = status;
        job.runningSince = undefined;
      }
      if (job.status === status) job.durationMs = durationMs;
    }
    if (config.history && recent.length < 500 && status !== "unknown") {
      // Log timestamps are useful for usage, but adding both the log write
      // and the schedule's previous run as attempts inflates reliability.
      if (job?.last && row.run_at_ms == null) noStart = true;
      else recent.push({ jobId: id, at, result: status, durationMs });
    }
    const total = row.total_tokens;
    if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0) {
      // A deliberately skipped run did not execute. An attempted run with
      // no counter leaves an unknown amount of usage.
      if (status !== "skipped") partial = true;
      continue;
    }
    const elapsed = durationMs === undefined ? undefined : Math.round(durationMs / 1000);
    usage.push({
      id: "openclaw:" + digest([id, row.seq, row.ts]).slice(0, 40),
      at,
      elapsed,
      activity: "automation",
      provider: clean(row.provider, 100) || "OpenClaw",
      model: clean(row.model, 100),
      agent: agents.get(id) || "OpenClaw",
      session: row.session_id ? digest([row.store_key, row.session_id]).slice(0, 20) : "",
      jobId: agents.has(id) ? config.id + ":" + id : undefined,
      project: "",
      total,
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
      reasoning: null,
      cost: null,
      kind: "unknown",
      tools: null,
      calls: null,
    });
  }
  if (invalidTime) warnings.push("Ignored invalid or future OpenClaw run timestamps.");
  if (noStart) warnings.push("Some OpenClaw logs lacked comparable start times and were excluded from run history.");
  if (partial && events.length <= eventCount)
    warnings.push("Some OpenClaw runs have no usable timestamp or token count.");
  return connectionPayload.parse({
    jobs,
    usage,
    ...(partial && { countersPartial: true }),
    warnings,
    recent,
    summary:
      counted(jobs.length, "automation") +
      " · " +
      usage.length +
      " of " +
      counted(eventCount, "run") +
      " with token totals",
  });
}
