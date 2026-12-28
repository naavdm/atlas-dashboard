import { explainAgent, type AgentStatus } from "./agent-check";
import { z } from "zod";
import { digest } from "../files";
import { bounded, type Target } from "./providers";
import { safe } from "./context";
import { publicResult } from "./checkpoints";
import { activeJob, type Job } from "./contracts";

export function fingerprint(target: Target, prompt: string, minutes: number) {
  return digest([target, prompt, minutes]);
}
export type Update = (patch: Partial<Job>, event?: string) => Promise<void>;
const runId = z.string().regex(/^run_[\w-]{1,160}$/);
const receipt = z.object({
  request_id: z.uuid(),
  session_id: z.string(),
  runtime_session_id: z
    .string()
    .regex(/^[\w-]{1,160}$/)
    .optional(),
  run_id: runId.optional(),
  status: z.enum([
    "queued",
    "running",
    "stopping",
    "waiting_for_approval",
    "completed",
    "cancelled",
    "failed",
    "rejected",
  ]),
  output: z.string().optional(),
  output_truncated: z.boolean().optional(),
});
function transport(target: Target, token: string, send: typeof fetch, signal?: AbortSignal) {
  return (path: string, data?: object, timeout = 10000) =>
    send("http://127.0.0.1:" + target.port + path, {
      method: data ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: data && JSON.stringify(data),
      redirect: "error",
      signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]),
    });
}

type Request = ReturnType<typeof transport>;

async function readAgent(request: Request, path: string) {
  const res = await request(path);
  if (res.status === 401 || res.status === 403) {
    void res.body?.cancel().catch(() => {});
    throw new AccessDenied();
  }
  return bounded(res);
}
class AccessDenied extends Error {}

async function identity(request: Request, target: Target) {
  const h = await readAgent(request, "/health");
  if (h?.profileId !== target.profileId) return "identity";
  if (h.sessionAwareRuns !== true || h.submissionReconciliation !== true) return "receipts";
}

// The same checks run again before each submission. A previous check never
// grants approval or provides a destination for another request.
async function inspect(
  request: Request,
  target: Target,
  current?: () => Promise<void>,
): Promise<AgentStatus> {
  try {
    const issue = await identity(request, target);
    if (issue) return { state: issue };
    await current?.();
    const p = await readAgent(request, "/v1/capabilities");
    const g = p?.goalRuns;
    if (
      p?.cooperativeStop !== true ||
      g?.hardDeadline !== true ||
      g.projectBoundSubmission !== true ||
      !Number.isSafeInteger(g.maxRunMinutes) ||
      g.maxRunMinutes < 1
    )
      return { state: "controls" };
    if (!Array.isArray(g.targets)) return { state: "target" };
    const matches = g.targets.filter(
      (t: unknown) =>
        typeof t === "object" && t !== null && "sessionId" in t && t.sessionId === target.session,
    );
    if (matches.length !== 1 || matches[0].projectRoot !== target.root) return { state: "target" };
    return { state: "matched", maxMinutes: Math.min(360, g.maxRunMinutes) };
  } catch (e) {
    return { state: e instanceof AccessDenied ? "access" : "unavailable" };
  }
}

export function inspectAgent(
  target: Target,
  token: string,
  send: typeof fetch,
  current: () => Promise<void>,
) {
  return inspect(transport(target, token, send, AbortSignal.timeout(8000)), target, current);
}

// The adapter speaks the project-bound Runs protocol. Do not silently downgrade to a generic chat endpoint.
export async function worker(
  job: Job,
  target: Target,
  token: string,
  action: "approve" | "check" | "stop",
  update: Update,
  send = fetch,
  signal?: AbortSignal,
) {
  if (job.digest !== fingerprint(target, job.prompt, job.minutes) || target.project !== job.project)
    throw Error("Changed destination");
  const request = transport(target, token, send, signal);
  const verify = async () => {
    if (await identity(request, target)) throw Error();
  };
  let reason = "Could not verify project, agent and time limit.";
  let attempted = action !== "approve";
  let run = job.run;
  let runtimeSession = job.session === target.session ? undefined : job.session;
  let finished = false;
  let observed: z.infer<typeof receipt>["status"] | undefined;
  const check = async (duringStream = false) => {
    await verify();
    const r = receipt.parse(await bounded(await request("/workspace/submissions/" + job.id), 256000));
    if (
      r.request_id !== job.id ||
      r.session_id !== target.session ||
      (run && run !== r.run_id) ||
      (runtimeSession && r.runtime_session_id && runtimeSession !== r.runtime_session_id) ||
      (!r.run_id && r.status !== "rejected")
    )
      throw Error();
    const unchanged =
      observed === r.status && (!r.runtime_session_id || r.runtime_session_id === runtimeSession);
    run = r.run_id;
    runtimeSession ??= r.runtime_session_id;
    observed = r.status;
    if (duringStream && unchanged) return finished;
    finished = !activeJob({ ...job, status: r.status });
    await update(
      {
        run,
        status: r.status,
        session: runtimeSession ?? r.session_id,
        ...(finished && r.output ? { output: publicResult(r.output, r.output_truncated) } : {}),
      },
      "Receipt · " + r.status.replaceAll("_", " "),
    );
    return finished;
  };
  try {
    if (action === "approve") {
      const ready = await inspect(request, target);
      if (ready.state !== "matched") {
        reason = explainAgent(ready);
        throw Error();
      }
      if (ready.maxMinutes < job.minutes) {
        reason = "The time limit exceeds the agent maximum of " + ready.maxMinutes + " min.";
        throw Error();
      }
      if (!job.deadline || job.deadline <= Date.now()) throw Error();
      attempted = true;
      const response = await request("/v1/runs", {
        request_id: job.id,
        session_id: target.session,
        project_root: target.root,
        input: job.prompt,
        deadline_at: new Date(job.deadline).toISOString(),
      });
      await response.body?.cancel();
      if (!response.ok) throw Error();
    }
    if (action === "stop") {
      // A stale local run ID must never stop another session. Confirm the
      // request, run and runtime identity again immediately before the stop.
      await check();
      if (finished) return;
      const response = await request("/v1/runs/" + runId.parse(run) + "/stop", {});
      await response.body?.cancel();
      if (!response.ok) throw Error();
      await update({ status: "stopping" }, "Stop acknowledged. Waiting for the final receipt.");
    }
    if (await check()) return;
    if (!run || !job.deadline || job.deadline <= Date.now()) throw Error();
    const response = await request(
      "/v1/runs/" + run + "/events",
      undefined,
      Math.max(1000, job.deadline - Date.now() + 5000),
    );
    if (
      !response.ok ||
      !response.body ||
      !response.headers.get("content-type")?.startsWith("text/event-stream")
    ) {
      await response.body?.cancel();
      throw Error();
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = "",
      count = 0,
      firstFrame = true,
      transitions = 0;
    try {
      stream: for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending = (pending + value).replaceAll("\r\n", "\n");
        if (pending.length > 256000) throw Error();
        let boundary;
        while ((boundary = pending.indexOf("\n\n")) !== -1) {
          const chunk = pending
            .slice(0, boundary)
            .split("\n")
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trim())
            .join("\n");
          pending = pending.slice(boundary + 2);
          // The supervisor has no replay. Reconcile on the first frame (even
          // a heartbeat) to cover a change before subscription. Later reads
          // are triggered by transitions, never by a repeating timer.
          const reconcile = firstFrame;
          firstFrame = false;
          if (!chunk) {
            if (reconcile && (await check(true))) return;
            continue;
          }
          if (chunk === "[DONE]") break stream;
          const e = JSON.parse(chunk);
          if (e.run_id !== run) throw Error();
          if (/^run\.(completed|failed|cancelled|rejected)$/.test(e.event)) break stream;
          const tool = e.event === "tool.started" || e.event === "tool.completed";
          if (tool && /^[\w-]{1,60}$/.test(e.tool) && count++ < 200)
            await update(
              {},
              safe(e.tool) +
                " " +
                (e.event === "tool.started" ? "started" : e.error ? "failed" : "completed"),
            );
          // Events signal a possible transition only. The session-bound
          // receipt decides the state. Never forward a permission payload.
          if (
            reconcile ||
            (e.event === "approval.request" && observed !== "waiting_for_approval") ||
            ((tool || e.event === "run.started") &&
              (observed === "waiting_for_approval" || observed === "queued"))
          ) {
            if (++transitions > 100) throw Error();
            if (await check(true)) return;
          }
        }
      }
    } finally {
      void reader.cancel().catch(() => {});
    }
    if (!(await check())) await update({ status: "uncertain" }, "Stream ended before final confirmation");
  } catch {
    if (signal?.aborted) return;
    if (attempted) {
      try {
        if (await check()) return;
      } catch {
        /* Never replay a possibly accepted request. */
      }
    }
    await update(
      { status: attempted ? "uncertain" : "blocked" },
      attempted ? "Check the original session before taking further action" : reason + " Nothing sent.",
    );
  }
}
