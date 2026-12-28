import { z } from "zod";
import { homeDeadlineSchema } from "./atlas-home";
import { credentialText } from "./credential-text";
import { progressMethod, displayedProgress } from "./progress-history";
import { progress, trackingSchema, type Report } from "./tracking";
import type { Project } from "./projects";
import type { Todo, Todos } from "./todos";

const percent = z.number().int().min(0).max(100);
const id = z.string().uuid();
const privateText = (length: number) =>
  z
    .string()
    .trim()
    .max(length)
    .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]*$/u)
    .refine((text) => !credentialText(text));
const note = {
  update: privateText(800),
  next: privateText(160).refine((text) => !/[\r\n\t]/.test(text)),
};
export const checkInInput = z
  .object({
    ...note,
    createTask: z.boolean(),
    manual: percent.optional(),
    blockers: privateText(2000).optional(),
    decision: z.object({ reportId: id, approved: percent.nullable() }).strict().optional(),
  })
  .strict()
  .refine((row) => !row.createTask || !!row.next);
export type CheckInInput = z.infer<typeof checkInInput>;

// Only the latest entry per project retains identities for the next comparison.
// No task titles, proposal bodies, notes from other tools or file paths are copied.
const baseline = z
  .object({
    open: z.array(id).max(2000),
    done: z.array(id).max(2000),
    steps: z.array(z.object({ title: z.string().max(96), done: z.boolean() }).strict()).max(32),
  })
  .strict()
  .refine(
    ({ open, done }) =>
      open.length + done.length <= 2000 && new Set([...open, ...done]).size === open.length + done.length,
  );
const counts = z
  .object({ done: z.number().int().nonnegative(), total: z.number().int().min(0).max(2000) })
  .strict()
  .refine((v) => v.done <= v.total);
const checkIn = z
  .object({
    ...note,
    id,
    projectId: id,
    at: z.string().datetime(),
    taskId: id.optional(),
    value: percent.nullable(),
    method: progressMethod,
    target: homeDeadlineSchema.shape.dueDate.nullable(),
    tasks: counts,
    steps: counts,
    blocked: z.boolean(),
    baseline: baseline.optional(),
    decision: checkInInput.shape.decision,
  })
  .strict()
  .refine(
    ({ baseline, tasks, steps }) =>
      steps.total <= 32 &&
      (!baseline ||
        (tasks.done === baseline.done.length &&
          tasks.total === baseline.done.length + baseline.open.length &&
          steps.total === baseline.steps.length &&
          steps.done === baseline.steps.filter((step) => step.done).length)),
  );
export type CheckIn = z.infer<typeof checkIn>;
export const retainedCheckIns = 12;
export const checkInRecords = z
  .array(checkIn)
  .max(100 * retainedCheckIns)
  .refine((rows) => {
    const totals = new Map<string, number>();
    if (new Set(rows.map((r) => r.id)).size !== rows.length) return false;
    return rows.every((row) => {
      const n = (totals.get(row.projectId) ?? 0) + 1;
      totals.set(row.projectId, n);
      return n <= retainedCheckIns && !!row.baseline === (n === 1);
    });
  });

export function projectCheckIns(p: Project, data: Pick<Todos, "checkIns">) {
  return p.id ? (data.checkIns?.filter((r) => r.projectId === p.id) ?? []) : [];
}
export function checkInTask(title: string, project: string, id: string, at: string): Todo {
  return { id, title, project, createdAt: at, dueDate: null, completedAt: null };
}

// Client and server project the identical change, including the denominator
// of task-based progress. The server validates identity, revision and value.
export function previewCheckIn(
  p: Project,
  tasks: Todo[],
  reports: Report[],
  input: CheckInInput,
  at: string,
) {
  const tracking =
    input.manual !== undefined || input.blockers !== undefined
      ? {
          ...(p.tracking ?? trackingSchema.parse({})),
          ...(input.manual !== undefined ? { manual: input.manual } : {}),
          ...(input.blockers !== undefined ? { blockers: input.blockers } : {}),
        }
      : p.tracking;
  const decision = input.decision;
  const proposed = decision
    ? reports.map(
        (r): Report =>
          r.id === decision.reportId && r.project === p.name && r.state === "pending"
            ? {
                ...r,
                state: decision.approved === null ? "rejected" : "accepted",
                approved: decision.approved,
                reviewedAt: at,
              }
            : r,
      )
    : reports;
  const work = input.createTask ? [...tasks, checkInTask(input.next, p.name, "preview", at)] : tasks;
  const result = progress({ ...p, tracking }, work, proposed);
  return { tracking, proposed, result };
}

export function recordCheckIn(
  p: Project & { id: string },
  data: Todos,
  input: CheckInInput,
  at: string,
  entryId: string,
  taskId?: string,
) {
  const tasks = data.items.filter((t) => t.project === p.name);
  const open: string[] = [],
    done: string[] = [];
  for (const t of tasks) (t.completedAt ? done : open).push(t.id);
  const steps = p.milestones.map(({ title, done }) => ({ title, done }));
  const current = progress(p, tasks, data.reports);
  const entry: CheckIn = {
    id: entryId,
    projectId: p.id,
    at,
    update: input.update,
    next: input.next,
    taskId,
    decision: input.decision,
    method: current.method,
    value: current.value,
    target: p.target,
    blocked: p.tracking?.status === "blocked" || !!p.tracking?.blockers,
    tasks: { total: tasks.length, done: done.length },
    steps: { total: steps.length, done: steps.filter((m) => m.done).length },
    baseline: { open, done, steps },
  };
  let kept = 1;
  data.checkIns = [
    entry,
    ...(data.checkIns ?? []).flatMap((r) => {
      if (r.projectId !== p.id) return [r];
      if (kept++ >= retainedCheckIns) return [];
      return [{ ...r, baseline: undefined }];
    }),
  ];
}

// Compare membership by ID, never by title or date. A completed task moved
// in from another project must not look like a new accomplishment.
export function checkInChanges(previous: CheckIn | undefined, tasks: Todo[], p: Project) {
  const base = previous?.baseline;
  if (!base) return;
  const open = new Set(base.open),
    done = new Set(base.done);
  const completed: Todo[] = [],
    added: Todo[] = [],
    reopened: Todo[] = [];
  for (const t of tasks) {
    const wasOpen = open.delete(t.id),
      wasDone = done.delete(t.id);
    if (wasOpen && t.completedAt) completed.push(t);
    if (wasDone && !t.completedAt) reopened.push(t);
    if (!wasOpen && !wasDone) added.push(t);
  }
  // Match identical duplicate milestones first so reordering alone is silent.
  const remaining = base.steps.slice();
  const changed = p.milestones.filter((m) => {
    const same = remaining.findIndex((old) => old.title === m.title && old.done === m.done);
    if (same < 0) return true;
    remaining.splice(same, 1);
    return false;
  });
  const steps = changed.map((m) => {
    const i = remaining.findIndex((old) => old.title === m.title);
    if (i >= 0) remaining.splice(i, 1);
    return {
      title: m.title,
      action: i < 0 ? "Added milestone" : m.done ? "Met milestone" : "Reopened milestone",
    };
  });
  return {
    completed,
    added,
    reopened,
    removed: open.size + done.size,
    steps,
    removedSteps: remaining.length,
  };
}

// An agent estimate and tracked work can cover different scopes. Present
// arithmetic comparisons without claiming to verify natural-language evidence.
export function workReadings(p: Project, tasks: Todo[]) {
  const steps = p.milestones;
  const parts = progress(p, tasks).parts;
  const rows = [
    { label: "Tasks", done: tasks.filter((t) => t.completedAt).length, total: tasks.length },
    { label: "Milestones", done: steps.filter((m) => m.done).length, total: steps.length },
  ];
  if (steps.some((m) => (m.weight ?? 1) !== 1))
    rows.push({
      label: "Weighted points",
      done: steps.reduce((n, m) => n + (m.done ? (m.weight ?? 1) : 0), 0),
      total: steps.reduce((n, m) => n + (m.weight ?? 1), 0),
    });
  for (const part of parts)
    if (part.source === "github" && !part.paused)
      rows.push({
        label: part.provider === "gitlab" ? "GitLab issues" : "GitHub items",
        done: part.done,
        total: part.total,
      });
  return rows
    .filter((r) => r.total)
    .map((r) => ({ ...r, value: displayedProgress((100 * r.done) / r.total) }));
}
