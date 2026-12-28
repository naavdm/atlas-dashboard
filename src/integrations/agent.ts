import { counted } from "../shared/wording";
// A file is an untrusted snapshot. Accept data only. There are deliberately no
// paths, URLs, prompts, executable fields or mutation instructions in this format.
import { createHash } from "node:crypto";
import { z } from "zod";
import { connectionPayload, externalItem, job, usageRow, type Config } from "../shared/connections";
import { reportInput } from "../shared/tracking";

const key = z.string().regex(/^[A-Za-z0-9_.-]{1,70}$/);
const instant = z
  .string()
  .datetime({ offset: true })
  .refine((t) => Date.parse(t) <= Date.now() + 60_000);
const label = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .regex(/^[^\x00-\x1f\x7f]+$/);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const counter = count.nullable().default(null);
const sample = z
  .object({
    id: key,
    at: instant,
    provider: label(100),
    model: label(100).optional(),
    job: key.optional(),
    session: key.optional(),
    project: label(96).optional(),
    total: count,
    input: counter,
    output: counter,
    cacheRead: counter,
    cacheWrite: counter,
    reasoning: counter,
    calls: counter,
    tools: counter,
    elapsed: count.optional(),
    usd: z.number().min(0).max(1e9).optional(),
    basis: z.enum(["billed", "estimate"]).optional(),
  })
  .strict()
  .refine(
    (s) =>
      (s.usd === undefined) === (s.basis === undefined) &&
      [s.input, s.output, s.cacheRead, s.cacheWrite, s.reasoning].every(
        (value) => value === null || value <= s.total,
      ),
  );
const suggested = externalItem
  .pick({ title: true, priority: true })
  .extend({
    id: key,
    project: externalItem.shape.project.default(""),
    due: externalItem.shape.due.default(null),
    detail: externalItem.shape.detail.default(""),
  })
  .strict();
const schedule = job
  .omit({ agent: true, completed: true, runningSince: true, notice: true })
  .extend({ id: key, name: label(120), last: instant.nullable() })
  .refine((j) => !!j.last || j.status === "unknown" || j.status === "running");
export const agentFile = z
  .object({
    version: z.literal(1),
    agent: label(96),
    mcpContext: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    at: instant,
    status: label(60),
    active: count.nullable().default(null),
    tasks: z.array(suggested).max(500).default([]),
    jobs: z.array(schedule).max(500).default([]),
    usage: z.array(sample).max(5000).default([]),
    reports: z
      .array(reportInput.omit({ agent: true }).extend({ observedAt: instant }))
      .max(100)
      .default([]),
  })
  .strict();

export function readAgent(config: Config, input: unknown) {
  const f = agentFile.parse(input);
  const scope = (id: string) =>
    createHash("sha256")
      .update(config.target + "\0" + id)
      .digest("hex")
      .slice(0, 24);
  for (const rows of [f.tasks, f.jobs, f.usage]) {
    if (new Set(rows.map((r) => r.id)).size !== rows.length) throw Error();
  }
  const known = new Set(f.jobs.map((j) => j.id));
  const usage = f.usage.map(({ job, usd, basis, session, ...row }) => {
    if (job && !known.has(job)) throw Error();
    return usageRow.parse({
      ...row,
      id: "agentFeed:" + scope(row.id),
      session: session ? scope(session) : "",
      agent: f.agent,
      at: new Date(row.at).toISOString(),
      model: row.model ?? "",
      project: row.project ?? "",
      jobId: job ? config.id + ":" + scope(job) : undefined,
      cost: usd ?? null,
      kind: basis ?? "unknown",
    });
  });
  const warnings = ["Self-reported snapshot. Avoid adding another source for the same usage."];
  if (Date.now() - Date.parse(f.at) > 86400000) warnings.push("The agent’s snapshot is over a day old.");
  return connectionPayload.parse({
    summary:
      f.agent +
      " · " +
      counted(f.jobs.length, "job") +
      " · " +
      counted(usage.length, "record") +
      " · " +
      counted(f.tasks.length, "suggested task"),
    warnings,
    agent: { name: f.agent, status: f.status, at: f.at, active: f.active },
    usage,
    jobs: f.jobs.map((j) => ({
      ...j,
      id: scope(j.id),
      agent: f.agent,
      last: j.last ? new Date(j.last).toISOString() : null,
    })),
    reports: f.reports.map((r) => ({ ...r, agent: f.agent })),
    items: f.tasks.map(({ id, ...item }) => ({
      ...item,
      // The same file can be reused by a different agent. An earlier
      // task ID alone is insufficient to authorize future field updates.
      key: scope(id) + "." + scope([f.agent, f.mcpContext ?? "", id].join("\0")),
      url: null,
      kind: "task",
      state: "open",
    })),
  });
}
