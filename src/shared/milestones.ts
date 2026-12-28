import { z } from "zod";
import type { Project } from "./projects";
import type { Todo, Todos } from "./todos";

const taskIds = z
  .array(z.string().uuid())
  .max(2000)
  .refine((ids) => new Set(ids).size === ids.length);
export const milestoneWork = z
  .object({
    mode: z.enum(["automatic", "review"]),
    ids: taskIds,
    // Losing a task is not evidence that the remaining scope was delivered.
    needsReview: z.literal(true).optional(),
  })
  .strict()
  .refine((w) => w.ids.length > 0 || w.needsReview === true);
export const milestoneChoice = z
  .object({
    index: z.number().int().min(0).max(31),
    title: z.string().min(1).max(96),
    mode: z.enum(["manual", "automatic", "review"]),
    ids: taskIds,
    signOff: z.boolean(),
  })
  .strict()
  .refine((c) => (c.mode === "manual") === (c.ids.length === 0) && (!c.signOff || c.mode === "review"));
export type MilestoneChoice = z.infer<typeof milestoneChoice>;
export type Milestone = Project["milestones"][number];

export function milestoneStatus(m: Milestone, tasks: ReadonlyMap<string, Todo>) {
  const ids = m.work?.ids ?? [];
  const completed = ids.filter((id) => tasks.get(id)?.completedAt).length;
  const ready = !!ids.length && completed === ids.length && !m.work?.needsReview;
  const state = m.work?.needsReview
    ? "Review links"
    : m.done
      ? "Complete"
      : ready
        ? "Ready for sign-off"
        : "In progress";
  return { completed, total: ids.length, ready, state };
}

// Membership or completion changes revoke a previous approval. There is no
// signed state separate from done that can silently come back when a task closes.
export function applyMilestoneChoice(
  p: Project,
  items: Todo[],
  choice: MilestoneChoice,
): Project | undefined {
  const { index, title, mode, ids, signOff } = choice;
  const m = p.milestones[index];
  if (!m || m.title !== title || p.archived) return;
  const next = { ...m };
  if (mode === "manual") {
    delete next.work;
  } else {
    const taken = new Set(p.milestones.flatMap((s, i) => (i === index ? [] : (s.work?.ids ?? []))));
    const tasks = new Map(items.map((t) => [t.id, t]));
    if (ids.some((id) => taken.has(id) || tasks.get(id)?.project !== p.name)) return;
    next.work = { mode, ids };
    const ready = milestoneStatus(next, tasks).ready;
    if (signOff && !ready) return;
    next.done = ready && (mode === "automatic" || signOff);
  }
  return { ...p, milestones: p.milestones.map((v, i) => (i === index ? next : v)) };
}

export function syncMilestones(data: Todos) {
  const projects = data.projects?.filter((p) => p.milestones.some((m) => m.work));
  if (!projects?.length) return;
  const tasks = new Map(data.items.map((t) => [t.id, t]));
  for (const p of projects)
    for (const m of p.milestones) {
      if (!m.work) continue;
      const kept = m.work.ids.filter((id) => tasks.get(id)?.project === p.name);
      if (kept.length !== m.work.ids.length) m.work = { ...m.work, ids: kept, needsReview: true };
      const { ready } = milestoneStatus(m, tasks);
      m.done = ready && (m.work.mode === "automatic" || m.done);
    }
}

// Full project forms may rename, reorder or remove milestones. Task membership
// and sign-off are edited only in the revision-checked milestone command.
export function retainedWork(previous: Project | undefined, next: Project, removedLinks = 0) {
  const key = (m: Milestone) => JSON.stringify([m.work, m.done]);
  const saved = (previous?.milestones ?? []).filter((m) => m.work).map(key);
  for (const m of next.milestones) {
    if (!m.work) continue;
    const found = saved.indexOf(key(m));
    if (found < 0) return false;
    saved.splice(found, 1);
  }
  // An older editor may silently strip new fields on an unrelated project save.
  return saved.length === removedLinks;
}

export function validMilestoneLinks(data: Pick<Todos, "projects" | "items">) {
  const tasks = new Map(data.items.map((t) => [t.id, t]));
  const used = new Set<string>();
  for (const p of data.projects ?? [])
    for (const m of p.milestones) {
      if (!m.work) continue;
      for (const id of m.work.ids) {
        if (used.has(id) || tasks.get(id)?.project !== p.name) return false;
        used.add(id);
      }
      const { ready } = milestoneStatus(m, tasks);
      if ((m.done && !ready) || (m.work.mode === "automatic" && m.done !== ready)) return false;
    }
  return true;
}
