import { z } from "zod";
import { milestoneStatus } from "./milestones";
import type { Project } from "./projects";
import type { Todo } from "./todos";

const text = (size: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(size)
    .regex(/^[^\x00-\x1f\x7f]+$/);
const date = z.iso.date().nullable();
const counts = z
  .object({ done: z.number().int().nonnegative(), total: z.number().int().nonnegative() })
  .strict()
  .refine(({ done, total }) => done <= total);
export const accessKinds = ["read", "tasks", "progress", "both"] as const;
export type ProposalAccess = (typeof accessKinds)[number];

export const projectSnapshot = z
  .object({
    format: z.literal("atlas-project-v1"),
    channel: z.uuidv4(),
    access: z.enum(accessKinds),
    capturedAt: z.iso.datetime(),
    project: text(48),
    stage: z.enum(["planning", "active", "paused", "blocked", "released"]),
    target: date,
    percent: z.number().int().min(0).max(100).nullable(),
    tasks: counts,
    milestones: counts,
    milestonesDetail: z
      .array(
        z
          .object({
            title: text(96),
            date,
            done: z.boolean(),
            linked: z
              .object({
                tasks: counts,
                mode: z.enum(["automatic", "review"]),
                state: z.enum(["Complete", "Review links", "Ready for sign-off", "In progress"]),
              })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .max(32)
      .optional(),
    openTasks: z
      .array(
        z
          .object({ title: text(160), date, milestoneNumber: z.number().int().min(1).max(32).optional() })
          .strict(),
      )
      .max(100)
      .optional(),
  })
  .strict()
  .refine(
    (s) =>
      (!s.openTasks || s.openTasks.length <= s.tasks.total - s.tasks.done) &&
      !s.openTasks?.some((t) => t.milestoneNumber && !s.milestonesDetail?.[t.milestoneNumber - 1]?.linked) &&
      (!s.milestonesDetail ||
        (s.milestonesDetail.length === s.milestones.total &&
          s.milestonesDetail.filter((m) => m.done).length === s.milestones.done)),
  );
export type ProjectSnapshot = z.infer<typeof projectSnapshot>;

// Explicit projection. New project, task or connection fields are private by default.
export function makeSnapshot(
  p: Project,
  tasks: Todo[],
  percent: number | null,
  options: {
    channel: string;
    access: ProposalAccess;
    capturedAt: string;
    withTasks: boolean;
    withMilestones: boolean;
  },
) {
  const related = tasks.filter((t) => t.project === p.name);
  const open = related.filter((t) => !t.completedAt);
  const byId = new Map(related.map((t) => [t.id, t]));
  const numbers = new Map<string, number>();
  if (options.withMilestones)
    p.milestones.forEach((m, i) => m.work?.ids.forEach((id) => numbers.set(id, i + 1)));
  return projectSnapshot.parse({
    format: "atlas-project-v1",
    channel: options.channel,
    access: options.access,
    capturedAt: options.capturedAt,
    project: p.name,
    stage: p.tracking?.status ?? "active",
    target: p.target,
    percent,
    tasks: { total: related.length, done: related.length - open.length },
    milestones: { total: p.milestones.length, done: p.milestones.filter((m) => m.done).length },
    ...(options.withTasks
      ? {
          openTasks: open.slice(0, 100).map((t) => ({
            title: t.title,
            date: t.dueDate,
            ...(numbers.has(t.id) ? { milestoneNumber: numbers.get(t.id) } : {}),
          })),
        }
      : {}),
    ...(options.withMilestones
      ? {
          milestonesDetail: p.milestones.map((m) => {
            const base = { title: m.title, done: m.done, date: m.date ?? null };
            if (!m.work) return base;
            const { completed, total, state } = milestoneStatus(m, byId);
            return { ...base, linked: { tasks: { done: completed, total }, mode: m.work.mode, state } };
          }),
        }
      : {}),
  });
}
export const inboxName = (channel: string) => "mcp-" + channel;
export const proposalAccess = (access: ProposalAccess, kind: "tasks" | "progress") =>
  access === kind || access === "both";
