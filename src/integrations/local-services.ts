import type { Job, Observation } from "../shared/connections";
import { digest } from "../files";
import { counted } from "../shared/wording";
import { SourceFailure, clean, item, list, object, type Context } from "./common";

function instant(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function result(value: unknown): Job["status"] {
  switch (value) {
    case "success":
      return "success";
    case "error":
    case "crashed":
      return "failed";
    case "running":
      return "running";
    // Waiting and canceled do not imply success, failure, or a skipped run.
    default:
      return "unknown";
  }
}
// n8n's workflow detail endpoint can disclose node configuration. Use the
// execution metadata endpoint only and never infer activation from past runs.
export async function n8n({ get, config, target, warnings }: Context) {
  const res = object(
    await get(
      "http://127.0.0.1:5678/api/v1/executions?workflowId=" + target + "&includeData=false&limit=100",
    ),
  );
  const rows = list(res.data);
  if (res.nextCursor || rows.length > 100)
    warnings.push("Showing the first 100 returned executions for this workflow.");
  const jobId = digest(["n8n", target]);
  const seen = new Set<string>();
  const runs: { at: string; status: Job["status"]; durationMs?: number; notice?: Job["notice"] }[] = [];
  let unstarted = 0;
  for (const row of rows.slice(0, 100)) {
    if (String(row.workflowId) !== target)
      throw new SourceFailure("Received results for another workflow. Check the n8n API version.");
    const id = clean(row.id, 100);
    if (!id) throw new SourceFailure("Missing n8n execution ID.");
    if (seen.has(id)) continue;
    seen.add(id);
    const at = instant(row.startedAt);
    if (!at) {
      unstarted++;
      continue;
    }
    const stop = instant(row.stoppedAt);
    const durationMs = stop ? Date.parse(stop) - Date.parse(at) : -1;
    runs.push({ at, status: result(row.status),
      durationMs: Number.isSafeInteger(durationMs) && durationMs >= 0 ? durationMs : undefined,
      notice: row.status === "crashed" ? "crash" : undefined });
  }
  if (unstarted) warnings.push("Executions without a valid start time are omitted.");
  runs.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const recent: Observation[] = [];
  for (const r of runs)
    if (r.status === "success" || r.status === "failed") recent.push({ jobId, at: r.at, result: r.status, durationMs: r.durationMs, notice: r.notice });
  const jobs: Job[] = runs.length
    ? [
        {
          id: jobId,
          name: "Workflow " + target,
          enabled: null,
          schedule: "Execution log",
          last: runs[0].at,
          status: runs[0].status,
          durationMs: runs[0].durationMs,
          notice: runs[0].notice,
          runningSince: runs[0].status === "running" ? runs[0].at : undefined,
          next: null,
        },
      ]
    : [];
  return {
    summary: runs.length
      ? counted(runs.length, "dated execution")
      : "No executions with a start time. Check the workflow ID and history.",
    jobs,
    recent: config.history ? recent : [],
    items: [],
  };
}

export async function homeAssistant({ get, target, warnings }: Context) {
  const res = object(await get("http://127.0.0.1:8123/api/states/" + target));
  if (res.entity_id !== target || typeof res.state !== "string" || !res.state.trim())
    throw new SourceFailure("Unexpected entity response. Check the entity ID.");
  const attrs = object(res.attributes ?? {});
  const name = clean(attrs.friendly_name, 120) || target;
  const state = clean(res.state, 96);
  const automation = target.startsWith("automation.");
  const unit = target.startsWith("sensor.") ? clean(attrs.unit_of_measurement, 24) : "";
  const detail = [state, unit].filter(Boolean).join(" ");
  const jobs: Job[] = automation
    ? [
        {
          id: digest(["homeassistant", target]),
          name,
          schedule: "Last trigger only",
          enabled: state === "on" ? true : state === "off" ? false : null,
          last: instant(attrs.last_triggered),
          status: "unknown",
          next: null,
        },
      ]
    : [];
  if (state === "unavailable" || state === "unknown")
    warnings.push("Home Assistant has no current reading for this entity.");
  return {
    summary: detail,
    jobs,
    items: [
      item("status", name, target, {
        detail,
        state: state === "unavailable" ? "failed" : "unknown",
      }),
    ],
  };
}
