import { z } from "zod";
import { homeDeadlineSchema } from "./atlas-home";
import { credentialText } from "./credential-text";
import { progress, strategies, type Report } from "./tracking";
import type { Todo } from "./todos";
import type { Project } from "./projects";

// Releases are private owner records. They never imply a remote deployment,
// a change of project stage or a reset of tasks or progress.
export const releaseLimit = 500;
const day = homeDeadlineSchema.shape.dueDate;
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]*$/u)
    .refine((s) => !credentialText(s));
const input = z
  .object({
    title: text(72).refine((v) => !!v && !/[\r\n\t]/.test(v)),
    day,
    notes: text(1800),
  })
  .strict();
const counts = (max: number) =>
  z
    .object({
      done: z.number().int().min(0).max(max),
      total: z.number().int().min(0).max(max),
    })
    .strict()
    .refine((c) => c.done <= c.total);
const id = z.string().uuid();
const whole = z.number().int().min(0).max(100);
const evidence = z
  .object({
    at: z.string().datetime(),
    target: day.nullable(),
    percent: whole.nullable(),
    method: z.enum(Object.keys(strategies) as (keyof typeof strategies)[]),
    basis: text(180),
    tasks: counts(2000),
    milestones: counts(32),
    points: counts(32000),
    missing: z.array(text(40)).max(5),
    reportAt: z.string().datetime({ offset: true }).optional(),
    repositoryAt: z.string().datetime().optional(),
  })
  .strict()
  .refine((e) => e.points.total >= e.milestones.total && e.points.done >= e.milestones.done);
const record = input.extend({ id, projectId: id, recorded: evidence }).strict();
export const releaseKey = (title: string) => title.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
export const releaseRecords = z
  .array(record)
  .max(releaseLimit)
  .refine(
    (rows) =>
      new Set(rows.map((r) => r.id)).size === rows.length &&
      new Set(rows.map((r) => r.projectId + "/" + releaseKey(r.title))).size === rows.length,
  );
export const releaseInput = input;
export type ReleaseRecord = z.infer<typeof record>;
export type ReleaseInput = z.infer<typeof input>;
export type ReleaseEvidence = z.infer<typeof evidence>;

export function captureRelease(
  p: Project,
  items: Todo[],
  reports: Report[] | undefined,
  at: string,
): ReleaseEvidence {
  const tasks = items.filter((t) => t.project === p.name);
  const state = progress(p, tasks, reports);
  const github =
    state.method === "github" || (state.method === "hybrid" && p.tracking?.hybrid?.includes("github"));
  return {
    at,
    target: p.target,
    percent: state.value,
    method: state.method,
    basis: state.basis,
    tasks: { total: tasks.length, done: tasks.filter((t) => !!t.completedAt).length },
    milestones: { total: p.milestones.length, done: p.milestones.filter((m) => m.done).length },
    points: p.milestones.reduce(
      (v, m) => ({ total: v.total + (m.weight ?? 1), done: v.done + (m.done ? (m.weight ?? 1) : 0) }),
      { done: 0, total: 0 },
    ),
    missing: state.missing,
    reportAt: state.usesReport ? state.latest?.observedAt : undefined,
    repositoryAt: github ? p.tracking?.github?.recorded : undefined,
  };
}
export function localReleases(project: Project, records?: ReleaseRecord[]) {
  if (!project.id) return [];
  return (records ?? [])
    .filter((r) => r.projectId === project.id)
    .sort(
      (a, b) =>
        b.day.localeCompare(a.day) ||
        Date.parse(b.recorded.at) - Date.parse(a.recorded.at) ||
        b.id.localeCompare(a.id),
    );
}
