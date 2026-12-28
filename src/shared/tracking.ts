import { counted } from "./wording";
import {
  componentPercent,
  displayedProgress,
  progressMean,
  progressMethod,
  type ProgressPart,
} from "./progress-history";
import { z } from "zod";
import type { Connections } from "./connections";
import type { Project } from "./projects";
import type { Todo } from "./todos";
import { homeDeadlineSchema } from "./atlas-home";
import { gitlabIdentity, gitlabPin, gitlabRepository, verifiedGitlab } from "./gitlab";
export { displayedProgress, historyItem } from "./progress-history";

export const strategies = {
  auto: "Automatic",
  tasks: "Completed tasks",
  milestones: "Milestones",
  weighted: "Weighted milestones",
  // Keep the original saved method for repository milestones.
  github: "Repository milestone",
  manual: "Manual",
  agent: "Approved report",
  hybrid: "Hybrid",
};
export const projectStages = {
  planning: "Planning",
  active: "In progress",
  paused: "Paused",
  blocked: "Blocked",
  released: "Released",
};
const percentage = z.number().int().min(0).max(100);
const date = homeDeadlineSchema.shape.dueDate;
export const milestoneProof = z
  .object({
    // Older projects retain a local snapshot until the owner selects the
    // identified milestone. A number and path alone are not a durable link.
    identity: z.string().regex(/^[0-9a-f]{24}$/).optional(),
    repository: z.string().max(256),
    gitlab: z.object({
      project: gitlabIdentity,
      reader: z.string().uuid(),
      group: z.boolean(),
      paused: z.literal(true).optional(),
    }).strict().optional(),
    number: z.number().int().positive(),
    title: z.string().trim().min(1).max(120),
    closed: z.number().int().nonnegative().max(100_000_000),
    open: z.number().int().nonnegative().max(100_000_000),
    recorded: z.string().datetime(),
  })
  .strict()
  .refine((m) => m.gitlab
    ? !!m.identity && !!gitlabRepository(m.repository) && m.closed + m.open > 0 && m.closed + m.open <= 500
    : m.repository.length <= 140 && !/^gitlab:/i.test(m.repository));
export type MilestoneProof = z.infer<typeof milestoneProof>;
export const milestoneKey = (row: Pick<MilestoneProof, "repository" | "number" | "identity" | "gitlab">) =>
  (row.gitlab ? "gitlab:" + row.gitlab.reader + ":" + row.gitlab.project + ":" : "") +
  row.repository.toLowerCase() + "#" + row.number + (row.identity ? "." + row.identity : "");

export function matchesMilestone(p: Project, m: MilestoneProof) {
  if (!m.gitlab) return p.repository.toLowerCase() === m.repository.toLowerCase();
  const name = gitlabRepository(m.repository);
  return !!name && !!p.repositories?.includes(name) && gitlabPin(p, name) === m.gitlab.project;
}

// Two connections can point at one repository. Resolve by the observation
// time, never list order. Keep a newer local snapshot when editing offline.
export function connectedMilestones(sources: Connections["sources"], saved?: MilestoneProof) {
  const rows = new Map<string, MilestoneProof>();
  if (saved) rows.set(milestoneKey(saved), saved);
  for (const source of sources) {
    const { config, error, auth, data } = source;
    if (!config.enabled || error || auth === "needed") continue;
    const lab = config.source === "gitlab" && config.gitlabTracking?.milestones && verifiedGitlab(source);
    if (!lab && config.source !== "github") continue;
    for (const row of data?.milestones ?? []) {
      if (!row.identity || row.repository.toLowerCase() !== config.target.toLowerCase()) continue;
      if (row.gitlab
        ? !lab || row.gitlab.project !== lab || row.gitlab.reader !== config.id || row.gitlab.paused
        : config.source !== "github") continue;
      const key = milestoneKey(row);
      const current = rows.get(key);
      if (!current || Date.parse(row.recorded) > Date.parse(current.recorded)) rows.set(key, row);
    }
  }
  return rows;
}

export const components = ["tasks", "weighted", "agent", "github", "manual"] as const;
export type Component = (typeof components)[number];
export const defaultComponents: Component[] = ["tasks", "weighted", "agent"];
export const trackingSchema = z
  .object({
    github: milestoneProof.optional(),
    hybrid: z
      .array(z.enum(components))
      .min(1)
      .max(5)
      .refine((a) => a.length === new Set(a).size)
      .optional(),
    method: progressMethod.default("auto"),
    manual: percentage.default(0),
    description: z.string().trim().max(2500).default(""),
    blockers: z.string().trim().max(2000).default(""),
    depends: z
      .array(z.string().trim().min(1).max(48))
      .max(24)
      .refine((a) => a.length === new Set(a).size)
      .optional(),
    status: z.enum(["planning", "active", "paused", "blocked", "released"]).default("active"),
    start: date.nullable().default(null),
    budget: z.number().min(0).max(10_000_000).optional(),
    hours: z.number().min(0).max(1_000_000).optional(),
  })
  .strict();
export type Tracking = z.infer<typeof trackingSchema>;
export const reportInput = z
  .object({
    project: z.string().trim().min(1).max(48),
    agent: z.string().trim().min(1).max(96),
    observedAt: z.string().datetime({ offset: true }),
    percent: percentage,
    summary: z.string().trim().min(1).max(600),
    evidence: z.array(z.string().trim().min(1).max(400)).min(1).max(12),
    blockers: z.array(z.string().trim().min(1).max(160)).max(12).default([]),
  })
  .strict();
export const reportSchema = reportInput
  .extend({
    id: z.string().uuid(),
    state: z.enum(["pending", "accepted", "rejected"]),
    reviewedAt: z.string().datetime().nullable(),
    approved: percentage.nullable(),
  })
  .strict();
export type Report = z.infer<typeof reportSchema>;

// Reviewing older evidence later does not make it the current observation.
// The reviewer decides between reports for the same observation time.
export function reportRecency(a: Report, b: Report) {
  return (
    Date.parse(a.observedAt) - Date.parse(b.observedAt) ||
    Date.parse(a.reviewedAt ?? a.observedAt) - Date.parse(b.reviewedAt ?? b.observedAt) ||
    a.id.localeCompare(b.id)
  );
}
export function blankProject(name: string, color: Project["color"]): Project {
  return { name, color, repository: "", cover: null, target: null, release: "", milestones: [], links: [] };
}
export function finishedProject(p: Project, value: number | null) {
  return p.tracking?.status === "released" || value === 100;
}

// No implicit zero for missing data. Give every included metric equal weight in hybrid mode.
export function progress(p: Project, tasks: Todo[], reports: Report[] = []) {
  const method = p.tracking?.method ?? "auto";
  const hybrid = method === "hybrid" ? (p.tracking?.hybrid ?? defaultComponents) : [];
  // When weighted delivery already covers a task, only independent tasks
  // earn separate credit. Other tracking methods still see the full list.
  const linked = hybrid.includes("weighted") && hybrid.includes("tasks")
    ? new Set(p.milestones.flatMap(m => m.work?.ids ?? [])) : undefined;
  const independent = linked?.size ? tasks.filter(t => !linked.has(t.id)) : tasks;
  const n = independent.length, excluded = tasks.length - n;
  const done = independent.filter((t) => t.completedAt).length;
  const steps = p.milestones,
    checked = steps.filter((s) => s.done).length;
  const weight = steps.reduce((s, m) => s + (m.weight ?? 1), 0);
  const completed = steps.reduce((s, m) => s + (m.done ? (m.weight ?? 1) : 0), 0);
  const latest = reports
    .filter((r) => r.project === p.name && r.state === "accepted")
    .sort((a, b) => reportRecency(b, a))[0];
  const proof = p.tracking?.github;
  const git = proof && !proof.gitlab?.paused && matchesMilestone(p, proof) ? proof : undefined;
  const total = git ? git.open + git.closed : 0;
  const inputs: Record<ProgressPart["source"], ProgressPart> = {
    github: {
      source: "github",
      provider: proof?.gitlab ? "gitlab" : "github",
      number: proof?.number,
      done: git?.closed ?? 0,
      total,
      paused: proof?.gitlab?.paused,
    },
    tasks: { source: "tasks", done, total: n, ...(excluded ? { excluded } : {}) },
    milestones: { source: "milestones", done: checked, total: steps.length },
    weighted: { source: "weighted", done: completed, total: weight },
    manual: { source: "manual", value: p.tracking?.manual ?? 0 },
    agent: {
      source: "agent",
      report: latest?.approved != null
        ? { id: latest.id, proposed: latest.percent, approved: latest.approved, observedAt: latest.observedAt }
        : null,
    },
  };
  const names = {
    github: git
      ? git.closed + " / " + counted(total, git.gitlab ? "visible GitLab issue" : "GitHub item")
      : proof?.gitlab ? "Waiting for verified GitLab issues" : "No milestone snapshot",
    tasks: done + " / " + counted(n, excluded ? "independent task" : "task"),
    milestones: checked + " / " + counted(steps.length, "milestone"),
    weighted: completed + " / " + counted(weight, "point"),
    manual: "Manual estimate",
    agent: latest?.approved != null ? "Reviewed report" : "Awaiting report",
  };
  const source = method === "auto" ? (steps.length ? "milestones" : "tasks") : method;
  const sources = source === "hybrid" ? hybrid : [source];
  const parts = sources.map((key) => inputs[key]);
  const included = sources.filter((k) => componentPercent(inputs[k]) !== null);
  const raw = progressMean(parts);
  const value = raw === null ? null : displayedProgress(raw);
  const basis =
    source === "hybrid" ? included.map((k) => names[k]).join(" · ") || "Waiting for data" : names[source];
  return {
    method,
    value,
    basis,
    latest,
    parts,
    missing: sources.filter((k) => !(k === "tasks" && excluded) && componentPercent(inputs[k]) === null).map((k) => strategies[k]),
    usesReport: included.includes("agent"),
    components: included.map((k) => ({ name: names[k], value: displayedProgress(componentPercent(inputs[k])!) })),
  };
}
