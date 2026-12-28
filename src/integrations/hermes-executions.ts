import type { DatabaseSync } from "node:sqlite";
import type { Job, Observation } from "../shared/connections";

// Hermes stores execution outcome independently of output delivery.
// Select only the minimum fields from its optional profile-local ledger.
// https://github.com/NousResearch/hermes-agent/blob/main/cron/executions.py
export function executionNotice(value: unknown): Job["notice"] {
  switch (value) {
    case "delivery_failed":
      return "delivery-failed";
    case "delivery_queued":
      return "delivery-queued";
    case "blocked_config":
      return "configuration";
    case "cancelled":
    case "missed":
      return value;
    default:
      return undefined;
  }
}
function stamp(raw: unknown) {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(raw)) return;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) && ms > 0 && ms <= Date.now() + 60_000 ? new Date(ms).toISOString() : undefined;
}
export function readExecutions(db: DatabaseSync, jobs: Job[], hash: (raw: unknown) => string, warnings: string[]) {
  if (
    !db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type='table' AND name='executions' AND sql LIKE 'CREATE TABLE %'",
      )
      .get()
  )
    throw Error("No execution ledger");
  const delivery = db
    .prepare("PRAGMA table_info(executions)")
    .all()
    .some((c) => c.name === "delivery_outcome");
  const rows = db
    .prepare(
      "SELECT job_id,status,started_at,finished_at" +
        (delivery ? ",delivery_outcome" : "") +
        " FROM executions ORDER BY julianday(coalesce(finished_at, started_at)) DESC LIMIT 1001",
    )
    .all();
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const recent: Observation[] = [];
  const finished = new Set<string>();
  let limited = rows.length > 1000;
  for (const row of rows.slice(0, 1000)) {
    const j = byId.get(hash(row.job_id));
    if (!j) continue;
    const started = stamp(row.started_at);
    if (row.status === "running") {
      if (started && !row.finished_at && j.enabled && !j.runningSince &&
          (!j.last || started > j.last) && !finished.has(j.id)) {
        j.runningSince = started;
        j.status = "running";
      }
      continue;
    }
    const at = stamp(row.finished_at);
    if (!at) continue;
    let result: Observation["result"];
    let notice: Observation["notice"];
    switch (row.status) {
      case "completed":
        result = "success";
        if (row.delivery_outcome === "failed") notice = "delivery-failed";
        if (row.delivery_outcome === "queued") notice = "delivery-queued";
        break;
      case "failed":
        result = "failed";
        break;
      case "cancelled":
      case "missed":
        result = "skipped";
        notice = row.status;
        break;
      case "unknown":
        result = "unknown";
        break;
      default:
        continue;
    }
    const durationMs = started && started <= at ? Date.parse(at) - Date.parse(started) : undefined;
    if (result === "success" || result === "failed") finished.add(j.id);
    if (recent.length === 500) {
      limited = true;
      continue;
    }
    recent.push({ jobId: j.id, at, result, durationMs, notice });
  }
  if (limited) warnings.push("Hermes history is limited to 500 results from the latest 1,000 attempts.");
  return recent;
}
