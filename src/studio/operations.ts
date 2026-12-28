import type { Report } from "@shared/tracking";
import { providers, jobSources } from "@shared/connections";
import { currentReading } from "@shared/connection-health";
import type { Connections, Connection, Job, Observation } from "@shared/connections";
import type { Planner, Item } from "@shared/planner";
import type { Reading } from "@shared/analytics";
import { operationNames } from "@shared/usage-groups";

export const outcomes = {
  success: "Succeeded",
  failed: "Failed",
  skipped: "Skipped",
  running: "Running",
  unknown: "No result",
};
export const notices = {
  "delivery-failed": "Delivery failed after execution",
  "delivery-queued": "Delivery pending",
  configuration: "Blocked by source configuration",
  crash: "Execution crashed",
  cancelled: "Cancelled by source",
  missed: "Scheduled run missed",
};
export type TrackedJob = Job & {
  source: string;
  sourceId?: string;
  unavailable?: boolean;
  provider?: string;
  history?: Observation[];
  ledger?: boolean;
  previousNotice?: Job["notice"];
  limitedUsage?: boolean;
  record?: Item<"jobs">;
};
export function actionable(j: TrackedJob) {
  return j.enabled !== false && !j.unavailable && !j.completed && (j.status === "failed" ||
    j.notice === "delivery-failed" || j.notice === "configuration" || j.notice === "missed");
}
export function jobTimestamp(j: TrackedJob) {
  return j.status === "running" ? j.runningSince : j.last;
}

// Keep execution history transient. Hermes records a separate status write
// in jobs.json, with no stable execution ID for joining it to the ledger.
// Update the displayed result only where the time and outcome support it.
function latestResult(job: Job, ledger?: Observation[]) {
  if (job.status === "running") return { ...job, previousNotice: job.notice, notice: undefined };
  const recent = ledger?.find((row) => row.notice !== "missed") ?? ledger?.[0];
  if (!recent) return job;
  const written = job.last ? Date.parse(job.last) : -Infinity;
  const finished = Date.parse(recent.at);
  if (finished < written) return job;
  const newer = !job.last || (recent.durationMs !== undefined && finished - recent.durationMs > written);
  const failure = recent.result === "failed";
  if (!newer && !failure && job.notice === "configuration") return job;
  if (!newer && !failure && job.status !== "unknown" && recent.result !== job.status) return job;
  // A missed slot is a scheduling event, not an execution which clears a
  // previous failure. Leave those markers in the timeline.
  if (job.last && (recent.notice === "missed" || (!newer && recent.result === "unknown"))) return job;
  const notice = newer || recent.notice === "delivery-failed" ? recent.notice :
    failure && job.notice !== "configuration" ? undefined : job.notice ?? recent.notice;
  return {
    ...job,
    previousNotice: job.notice !== notice ? job.notice : undefined,
    lastFailureAt: job.status === "failed" && job.last &&
      (!job.lastFailureAt || written > Date.parse(job.lastFailureAt)) ? job.last : job.lastFailureAt,
    status: recent.result, last: recent.at, durationMs: recent.durationMs,
    notice,
  };
}
function historyGroups(source: Connection) {
  // A Hermes ledger timestamps completed executions, while the schedule
  // records a separate write-back time. Never count both as independent runs.
  const groups = new Map<string, Observation[]>();
  const ledger = new Set(source.data?.runLog?.map((row) => row.jobId));
  for (const row of source.data?.runLog ?? []) {
    const list = groups.get(row.jobId) ?? [];
    list.push(row);
    groups.set(row.jobId, list);
  }
  for (const obs of source.observations ?? []) {
    if (ledger.has(obs.jobId)) continue;
    const list = groups.get(obs.jobId) ?? [];
    list.push(obs);
    groups.set(obs.jobId, list);
  }
  for (const list of groups.values()) list.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return { groups, ledger };
}
export function observedRuns(sources: Connections | undefined, names = operationNames(undefined, sources)) {
  return (sources?.sources ?? []).flatMap((s) => {
    if (!s.config.enabled || !jobSources.includes(s.config.source)) return [];
    const jobs = new Map(s.data?.jobs.map((j) => [j.id, j]));
    const runs = new Map<string, {
      id?: string;
      name: string;
      at: string;
      result: Job["status"];
      source: string;
      notice?: Job["notice"];
    }>();
    const { groups, ledger } = historyGroups(s);
    for (const list of groups.values())
      for (const obs of list)
        runs.set(obs.jobId + "/" + obs.at, {
          id: jobs.has(obs.jobId) ? s.config.id + ":" + obs.jobId : undefined,
          name: names.get(s.config.id + ":" + obs.jobId) ?? "Previous automation",
          at: obs.at,
          result: obs.result,
          source: s.config.label,
          notice: obs.notice,
        });
    for (const j of jobs.values())
      if (j.last && j.status !== "running" && !ledger.has(j.id))
        runs.set(j.id + "/" + j.last, {
          id: s.config.id + ":" + j.id,
          name: names.get(s.config.id + ":" + j.id) ?? j.name, at: j.last, result: j.status, source: s.config.label, notice: j.notice,
        });
    return [...runs.values()];
  });
}
export function getJobs(plan?: Planner, sources?: Connections, now = Date.now(), refresh = "auto") {
  const jobs: TrackedJob[] = (sources?.sources ?? []).flatMap((s) => {
    if (!s.config.enabled || !jobSources.includes(s.config.source)) return [];
    const { groups, ledger } = historyGroups(s);
    const unavailable = !currentReading(s, now, refresh);
    return (
      s.data?.jobs.map((j) => ({
        ...latestResult(j, ledger.has(j.id) ? groups.get(j.id) : undefined),
        id: s.config.id + ":" + j.id,
        source: s.config.label,
        sourceId: s.config.id,
        // A cached result is useful history. Its prior activation state and
        // next run are unsafe to count as a current, confirmed schedule.
        unavailable,
        enabled: unavailable ? null : j.enabled,
        next: unavailable || j.enabled !== true || !j.next || Date.parse(j.next) < now ? null : j.next,
        ...(unavailable && j.status === "running" ? { status: "unknown" as const, runningSince: undefined } : {}),
        provider: s.config.source === "agentFeed" ? "Local agent" : providers[s.config.source],
        history: s.config.history || s.data?.runLog ? (groups.get(j.id) ?? []) : undefined,
        ledger: ledger.has(j.id),
        limitedUsage: !!s.data?.countersPartial || (s.config.source === "hermes" && !s.data?.countersRead),
      })) ?? []
    );
  });
  for (const { data: r } of plan?.jobs ?? []) {
    const recent = r.history.reduce<typeof r.history[number] | undefined>(
      (latest, row) => !latest || Date.parse(row.at) > Date.parse(latest.at) ? row : latest, undefined,
    );
    jobs.push({
      id: r.id,
      name: r.title,
      enabled: r.enabled,
      schedule: r.schedule,
      last: recent?.at ?? null,
      durationMs: recent?.durationMs,
      next: r.enabled && r.next && Date.parse(r.next) >= now ? r.next : null,
      status: recent?.result ?? "unknown",
      source: r.agent || "Manual",
      agent: r.agent,
      record: r,
    });
  }
  const names = operationNames(plan, sources);
  for (const job of jobs) job.name = names.get(job.id) ?? job.name;
  return jobs.sort(
    (a, b) =>
      Number(actionable(b)) - Number(actionable(a)) ||
      Number(b.enabled) - Number(a.enabled) ||
      (Date.parse(a.next ?? "") || Infinity) - (Date.parse(b.next ?? "") || Infinity) ||
      a.name.localeCompare(b.name),
  );
}
export type Run = Pick<Observation,"at"|"result"|"durationMs"|"notice"> & { note?: string };
export function runStats(j: TrackedJob) {
  const history: Run[] = j.record
    ? [...j.record.history].sort((a,b) => Date.parse(b.at) - Date.parse(a.at))
    : j.history ?? [];
  const completed = history.filter((h) => h.result === "success" || h.result === "failed");
  const successes = completed.filter((h) => h.result === "success");
  const failed = completed.length - successes.length;
  const measured = completed.flatMap((h) => h.durationMs === undefined ? [] : [h.durationMs]);
  const average = measured.length ? Math.round(measured.reduce((a,b) => a+b, 0) / measured.length) : undefined;
  const lastSuccess = j.status === "success" && j.last && (!j.ledger || history[0]?.result !== "success")
    ? j.last : successes[0]?.at;
  const lastFailure = [j.lastFailureAt, completed.find((h) => h.result === "failed")?.at,
    j.status === "failed" && (!j.ledger || history[0]?.result !== "failed") ? j.last : undefined]
    .filter((at): at is string => !!at).sort((a,b) => Date.parse(b) - Date.parse(a))[0];
  return { history, total: completed.length, passed: successes.length, failed, lastSuccess, lastFailure, average,
    measured: measured.length,
    rate: completed.length ? Math.round(1000 * successes.length / completed.length) / 10 : undefined };
}
export function duration(ms: number) {
  if (ms < 1000) return ms + " ms";
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds/3600);
  const minutes = Math.floor(seconds/60) % 60;
  return [hours ? hours + "h" : "", minutes ? minutes + "m" : "", seconds % 60 ? seconds % 60 + "s" : ""]
    .filter(Boolean).join(" ");
}

export function usageByJob(records: Reading[]) {
  const map = new Map<string, Reading[]>();
  for (const r of records) {
    if (!r.jobId) continue;
    const list = map.get(r.jobId) ?? [];
    list.push(r);
    map.set(r.jobId, list);
  }
  return map;
}

export type AgentRecord = {
  name: string;
  profile?: Item<"agents">;
  records: Reading[];
  reports: Report[];
  jobs: TrackedJob[];
  links: Connection[];
  projects: string[];
  tokens: number;
  tokenCount: number;
  last: number;
  reasons: number;
};

// A profile joins only exact agent labels. Never infer an identity from a
// folder name, a model name or an unrelated profile on the same connection.
export function agentDirectory(
  plan: Planner | undefined, sources: Connections | undefined, readings: Reading[], reports: Report[],
  now = Date.now(), refresh = "auto",
) {
  type Group = AgentRecord & { jobIds: Set<string>; sourceIds: Set<string>; projectNames: Set<string> };
  const names = new Map<string,Group>();
  const bySource = new Map(sources?.sources.map((s) => [s.config.id, s]));
  const jobs = getJobs(plan, sources, now, refresh);
  const known = new Map(jobs.map((j) => [j.id,j]));
  function group(name: string) {
    const found = names.get(name);
    if (found) return found;
    const item: Group = {
      name, jobIds:new Set(),sourceIds:new Set(),projectNames:new Set(), records:[],reports:[],jobs:[],links:[], projects:[],
      tokens:0, tokenCount:0, last:0, reasons:0,
    };
    names.set(name,item);
    return item;
  }
  for (const {data: p} of plan?.agents ?? []) {
    const item = group(p.title);
    item.profile = p;
    if (p.project) item.projectNames.add(p.project);
  }
  for (const s of bySource.values()) {
    if (!s.config.enabled) continue;
    if (s.data?.agent?.name) group(s.data.agent.name).sourceIds.add(s.config.id);
  }
  for (const s of jobs) if (s.agent) group(s.agent).jobIds.add(s.id);
  for (const r of readings) {
    if (!r.agent) continue;
    const item = group(r.agent);
    item.records.push(r);
    item.last = Math.max(item.last, Date.parse(r.at));
    if (r.tokenState !== "missing") {
      item.tokens += r.total;
      item.tokenCount++;
    }
    if (r.project) item.projectNames.add(r.project);
    if (r.origin) item.sourceIds.add(r.origin);
    if (r.jobId) item.jobIds.add(r.jobId);
  }
  for (const r of reports) {
    const item = group(r.agent);
    item.reports.push(r);
    item.last = Math.max(item.last, Date.parse(r.observedAt));
    item.projectNames.add(r.project);
  }
  const directory: AgentRecord[] = [];
  for (const {jobIds,sourceIds,projectNames,...item} of names.values()) {
    for (const id of jobIds) {
      const job = known.get(id);
      if (!job) continue;
      item.jobs.push(job);
      if (job.sourceId) sourceIds.add(job.sourceId);
      if (job.record?.project) projectNames.add(job.record.project);
      const observed = jobTimestamp(job);
      if (observed) item.last = Math.max(item.last, Date.parse(observed));
      if (actionable(job)) item.reasons++;
    }
    for (const id of sourceIds) {
      const link = bySource.get(id);
      if (link) {
        item.links.push(link);
        if (!currentReading(link, now, refresh)) item.reasons++;
      }
    }
    item.projects = [...projectNames];
    directory.push(item);
  }
  return directory;
}
