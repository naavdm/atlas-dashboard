import { z } from "zod";
import { homeDeadlineSchema } from "./atlas-home";

const label = (limit: number) => z.string().trim().max(limit).regex(/^[^\x00-\x1f\x7f]*$/);
export const repositorySchema = z.string().trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/(?!\.{1,2}$)[a-zA-Z0-9._-]{1,100}$/);
const https = z.string().trim().max(512).refine(raw => {
  try {
    const url = new URL(raw);
    return /^https:\/\//i.test(raw) && !url.username && !url.password;
  } catch { return false; }
});
export const colors = ["ocean", "mint", "iris", "sunset", "rose"] as const;
export const projectSchema = z.object({
  name: label(48).min(1),
  color: z.enum(colors),
  cover: z.string().max(20480).regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/).nullable(),
  repository: z.union([z.literal(""), repositorySchema]),
  release: label(48),
  target: homeDeadlineSchema.shape.dueDate.nullable(),
  milestones: z.array(z.object({ title: label(96).min(1), done: z.boolean() }).strict()).max(32),
  links: z.array(z.object({ label: label(32).min(1), url: https }).strict()).max(6),
}).strict();
export const projectLimit = 100;
export const projectsSchema = z.array(projectSchema).max(projectLimit)
  .refine(rows => new Set(rows.map(p => p.name.toLowerCase())).size === rows.length);
const base = {
  expectedRevision: z.number().int().nonnegative(),
  requestId: z.string().uuid(),
};
export const projectCommand = z.discriminatedUnion("action", [
  z.object({ ...base, action: z.literal("saveProject"), previous: label(48).min(1).nullable(), project: projectSchema }).strict(),
  z.object({ ...base, action: z.literal("removeProject"), previous: label(48).min(1) }).strict(),
]);

export type Project = z.infer<typeof projectSchema>;
export type ProjectCommand = z.infer<typeof projectCommand>;
export type RepoSummary = { branch: string; pushed: string | null; release: string | null; prerelease: boolean };
