import { z } from "zod";
import { credentialText } from "./credential-text";
import { projectLimit } from "./projects";
import { homeDeadlineSchema } from "./atlas-home";

const code = z.string().regex(/^[a-zA-Z0-9_-]{1,90}$/);
const clean = (n: number) =>
  z
    .string()
    .trim()
    .max(n)
    .refine(
      (t) =>
        !credentialText(t) &&
        !/<\/?(?:think|analysis|reasoning)\b/i.test(t) &&
        !/[\p{Cf}\uD800-\uDFFF\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(t),
    );
const title = (n: number) => clean(n).refine((t) => !!t && !/[\t\r\n]/.test(t));
const due = z.union([z.literal(""), homeDeadlineSchema.shape.dueDate]);
const weight = z.int().min(1).max(100);
const priority = z.enum(["Low", "Normal", "High"]);
const task = z.strictObject({
  id: code,
  title: title(160),
  milestone: code,
  criteria: clean(1800),
  state: z.enum(["To do", "In progress", "Done", "Blocked"]),
  due,
  priority,
  dependencies: z.array(code).max(24),
  weight,
  gate: z.int().min(0).max(99).nullable(),
  completedAt: z.iso.datetime().nullable(),
});
const milestone = z.strictObject({ id: code, title: title(96), criteria: clean(1800), weight });
const coordination = z.strictObject({
  visibility: z.literal("owner"),
  focus: z.enum(["main", "side"]),
  lifecycle: z.enum(["active", "paused", "parked"]),
  tracked: z.boolean(),
});
const fields = z.strictObject({
  id: code,
  name: title(48),
  description: clean(600),
  goal: clean(1800),
  version: z.int().nonnegative(),
  due,
  priority,
  status: z.enum(["Planned", "Active", "Blocked", "Completed", "Archived"]),
  coordination: coordination.optional(),
});
type Input = z.infer<typeof fields>;
export const nameKey = (name: string) => name.normalize("NFKC").trim().toLowerCase();
export function standing(p: Input) {
  const c = p.coordination;
  const priority = c ? (c.focus === "main" ? "high" : "low") : nativePriority(p.priority);
  const archived = p.status === "Archived";
  const stage =
    p.status === "Completed"
      ? "released"
      : archived || (c && (c.lifecycle !== "active" || !c.tracked))
        ? "paused"
        : p.status === "Blocked"
          ? "blocked"
          : p.status === "Planned"
            ? "planning"
            : "active";
  const active = !archived && stage !== "paused" && stage !== "released";
  return { stage, priority, archived, active } as const;
}
export function nativePriority(value: Input["priority"]) {
  return value === "High" ? "high" : value === "Low" ? "low" : "normal";
}
export function taskNotes(t: z.infer<typeof task>) {
  return [
    t.criteria,
    t.gate === null ? "" : "Original tracker gate at " + t.gate + "% (reference only).",
    "Original task weight " + t.weight + ".",
  ]
    .filter(Boolean)
    .join("\n");
}
export function planNotes(p: Input & { milestones: z.infer<typeof milestone>[] }) {
  return [
    p.goal,
    p.description,
    ...p.milestones.filter((m) => m.criteria).map((m) => m.title + " — " + m.criteria),
  ]
    .filter(Boolean)
    .join("\n\n");
}
function distinct(rows: { id: string }[]) {
  return new Set(rows.map((r) => r.id)).size === rows.length;
}
function validTasks(rows: z.infer<typeof task>[], ms: { id: string }[]) {
  if (!distinct(rows) || !distinct(ms)) return false;
  const byId = new Map(rows.map((t) => [t.id, t]));
  const seen = new Set<string>(),
    path = new Set<string>();
  const visit = (t: z.infer<typeof task>): boolean => {
    if (seen.has(t.id)) return true;
    if (
      path.has(t.id) ||
      !ms.some((m) => m.id === t.milestone) ||
      !!t.completedAt !== (t.state === "Done") ||
      (t.completedAt && Date.parse(t.completedAt) > Date.now()) ||
      new Set(t.dependencies).size !== t.dependencies.length
    )
      return false;
    path.add(t.id);
    for (const dep of t.dependencies) {
      const row = byId.get(dep);
      if (!row || (t.completedAt && !row.completedAt) || !visit(row)) return false;
    }
    path.delete(t.id);
    seen.add(t.id);
    return true;
  };
  return rows.every(visit);
}
const tasks = z.array(task).max(500);
const raw = fields
  .extend({ milestones: z.array(milestone).max(32), tasks })
  .refine((p) => validTasks(p.tasks, p.milestones));
const choice = fields
  .extend({ milestones: z.array(milestone.extend({ done: z.boolean() })).max(32), tasks })
  .refine(
    (p) =>
      validTasks(p.tasks, p.milestones) &&
      planNotes(p).length <= 2500 &&
      (!p.tasks.length ||
        (standing(p).active && p.milestones.every((m) => m.done === milestoneDone(p.tasks, m.id)))),
  );
function milestoneDone(rows: z.infer<typeof task>[], id: string) {
  const group = rows.filter((t) => t.milestone === id);
  return group.length > 0 && group.every((t) => t.completedAt !== null);
}
const source = { company: z.uuid().toLowerCase(), workspace: z.uuid() };
const envelope = z.strictObject({
  ...source,
  format: z.literal("atlas-projects/1"),
  records: z.array(z.unknown()).min(1).max(500),
});
export const copyProjects = z.strictObject({
  ...source,
  type: z.literal("copyProjects"),
  tracker: z.int().nonnegative(),
  records: z
    .array(choice)
    .min(1)
    .max(projectLimit)
    .refine((rows) => distinct(rows) && new Set(rows.map((p) => nameKey(p.name))).size === rows.length),
});
export type ProjectCopy = z.infer<typeof copyProjects>;
export type ImportEdit = {
  action: "copyTracker";
  expectedRevision: number;
  requestId: string;
  copy: ProjectCopy;
};
export function reviewFile(value: unknown, workspace: string) {
  const file = envelope.safeParse(value);
  if (!file.success) throw Error("Choose an Atlas project review file created with atlas-projects.py.");
  if (file.data.workspace !== workspace)
    throw Error("This file is for a different workspace. Check the destination before exporting.");
  const records: ProjectCopy["records"] = [];
  const skipped: string[] = [];
  file.data.records.forEach((v, i) => {
    const parsed = raw.safeParse(v);
    const label = "Record " + (i + 1);
    if (!parsed.success) {
      const field = String(parsed.error.issues[0]?.path[0] ?? "task dependencies");
      skipped.push(
        label +
          " · check " +
          (["name", "goal", "description", "tasks", "milestones", "task dependencies"].includes(field)
            ? field
            : "format or privacy"),
      );
      return;
    }
    const p = parsed.data;
    if (planNotes(p).length > 2500) {
      skipped.push(label + " · project notes exceed 2,500 characters");
      return;
    }
    records.push({
      ...p,
      milestones: p.milestones.map((m) => ({ ...m, done: milestoneDone(p.tasks, m.id) })),
    });
  });
  if (!distinct(records)) throw Error("Duplicate source projects. Use a single tracker backup.");
  return { company: file.data.company, records, skipped };
}
