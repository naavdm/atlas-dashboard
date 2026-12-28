import { milestoneChoice, milestoneWork } from "./milestones";
import { checkInInput } from "./project-checkin";
import { z } from "zod";
import { releaseInput } from "./project-releases";
import { homeDeadlineSchema, workZone } from "./atlas-home";

import { trackingSchema, reportInput } from "./tracking";
import { canonicalRepository } from "./project-path";
import { gitlabPins } from "./gitlab";

const label = (limit: number) =>
  z
    .string()
    .trim()
    .max(limit)
    .regex(/^[^\x00-\x1f\x7f]*$/);
export const repositorySchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/(?!\.{1,2}$)[a-zA-Z0-9._-]{1,100}$/);
const https = z
  .string()
  .trim()
  .max(512)
  .refine((raw) => {
    try {
      const url = new URL(raw);
      return /^https:\/\//i.test(raw) && !url.username && !url.password;
    } catch {
      return false;
    }
  });
export const colors = ["ocean", "mint", "iris", "sunset", "rose"] as const;
export const priorities = ["urgent", "high", "normal", "low"] as const;
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const directory = z.object({ key: fingerprint, label: label(48).min(1) }).strict();
export type Directory = z.infer<typeof directory>;
export function projectRepositories(p: Pick<Project, "repository" | "repositories">) {
  const primary = p.repository && canonicalRepository("github.com/" + p.repository);
  return [...new Set([primary, ...(p.repositories ?? [])].filter(Boolean))];
}
export function defaultProjectColor(name: string) {
  const seed = [...name].reduce((n, c) => n + c.charCodeAt(0), 0);
  return colors[seed % colors.length];
}
export function pinnedProject(
  prefs: { pinProject?: string; pinProjectId?: string },
  project: Pick<Project, "name" | "id">,
) {
  return prefs.pinProjectId ? prefs.pinProjectId === project.id : prefs.pinProject === project.name;
}

export const clearProjectPin = { pinProject: undefined, pinProjectId: undefined };
// Long enough that an encoded identity cannot equal a legal project title.
export function projectTimeRoute({ id, name }: Pick<Project, "name" | "id">) {
  return id ? "saved-project:" + id : name;
}
export const projectRemovalNotice =
  "Removing this project deletes its links, milestones, check-ins, release log, reports, progress history, dependencies and AI project mappings. Tasks, notes, time and usage remain without this project. Filtered widgets pause until relinked. Archive instead to keep all links and history.";

export const projectSchema = z
  .object({
    // Older projects acquire a stable id on their next save. A name remains
    // the public link for existing dashboards, agent reports and task imports.
    id: z.string().uuid().optional(),
    category: label(48).optional(),
    priority: z.enum(priorities).optional(),
    archived: z.boolean().optional(),
    hourlyRate: z.number().finite().nonnegative().max(1_000_000).optional(),
    repositories: z
      .array(
        z
          .string()
          .max(512)
          .refine((s) => !!s && canonicalRepository(s) === s),
      )
      .max(16)
      .refine((rows) => new Set(rows).size === rows.length)
      .optional(),
    directories: z
      .array(directory)
      .max(16)
      .refine((rows) => new Set(rows.map((d) => d.key)).size === rows.length)
      .optional(),
    // Derived in the response. Incoming values are discarded on save.
    repoKeys: z.array(fingerprint).max(17).optional(),
    gitlabPins: gitlabPins.optional(),
    tracking: trackingSchema.optional(),
    name: label(48).min(1),
    color: z.enum(colors),
    cover: z
      .string()
      .max(20480)
      .regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/)
      .nullable(),
    repository: z.union([z.literal(""), repositorySchema]),
    release: label(48),
    target: homeDeadlineSchema.shape.dueDate.nullable(),
    milestones: z
      .array(
        z
          .object({
            title: label(96).min(1),
            done: z.boolean(),
            work: milestoneWork.optional(),
            weight: z.number().int().min(1).max(1000).optional(),
            date: homeDeadlineSchema.shape.dueDate.nullable().optional(),
          })
          .strict(),
      )
      .max(32),
    links: z.array(z.object({ label: label(32).min(1), url: https }).strict()).max(6),
  })
  .strict()
  .refine((p) => !p.gitlabPins || p.gitlabPins.every((pin) => p.repositories?.includes(pin.repository)));
export const projectLimit = 100;
export function validDependencies(rows: Project[]) {
  const edges = new Map(rows.map((p) => [p.name, p.tracking?.depends ?? []]));
  const done = new Set<string>(),
    path = new Set<string>();
  function visit(name: string): boolean {
    if (done.has(name)) return true;
    if (path.has(name)) return false;
    const next = edges.get(name);
    if (!next) return false;
    path.add(name);
    if (!next.every(visit)) return false;
    path.delete(name);
    done.add(name);
    return true;
  }
  return rows.every((p) => visit(p.name));
}
export const projectsSchema = z
  .array(projectSchema)
  .max(projectLimit)
  .refine((rows) => {
    const ids = rows.map((p) => p.id).filter(Boolean);
    return new Set(ids).size === ids.length;
  })
  .refine((rows) => new Set(rows.map((p) => p.name.toLowerCase())).size === rows.length)
  .refine(validDependencies);
const base = {
  expectedRevision: z.number().int().nonnegative(),
  requestId: z.string().uuid(),
};
const releaseBase={...base,projectName:label(48).min(1),projectId:z.string().uuid().optional()};
export const projectCommand = z.discriminatedUnion("action", [
  z.object({ ...releaseBase, action: z.literal("milestoneWork"), choice: milestoneChoice }).strict(),
  z.object({
    ...releaseBase,
    action: z.literal("checkIn"),
    entry: checkInInput,
    expectedProgress: z.number().int().min(0).max(100).nullable(),
  }).strict(),
  z.object({ ...releaseBase, action: z.literal("clearCheckIns") }).strict(),
  z.object({...releaseBase,action:z.literal("logRelease"),timeZone:workZone,entry:releaseInput}).strict(),
  z.object({...releaseBase,action:z.literal("editRelease"),timeZone:workZone,releaseId:z.string().uuid(),entry:releaseInput}).strict(),
  z.object({...releaseBase,action:z.literal("removeRelease"),releaseId:z.string().uuid()}).strict(),
  z.object({ ...base, action: z.literal("propose"), report: reportInput }).strict(),
  z
    .object({
      ...base,
      action: z.literal("review"),
      reportId: z.string().uuid(),
      approved: z.number().int().min(0).max(100).nullable(),
    })
    .strict(),
  z
    .object({
      ...base,
      action: z.literal("saveProject"),
      removedLinks: z.number().int().min(1).max(32).optional(),
      previous: label(48).min(1).nullable(),
      project: projectSchema,
    })
    .strict(),
  z.object({ ...base, action: z.literal("removeProject"), previous: label(48).min(1) }).strict(),
]);

export type Project = z.infer<typeof projectSchema>;
export type ProjectCommand = z.infer<typeof projectCommand>;
export type RepoSummary = {
  branch: string;
  pushed: string | null;
  release: string | null;
  prerelease: boolean;
};
