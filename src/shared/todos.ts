import { z } from "zod";
import { projectsSchema } from "./projects";
import { homeDeadlineSchema } from "./atlas-home";

const text = (length: number) => z.string().trim().max(length).regex(/^[^\x00-\x1f\x7f]*$/);
const fields = {
  title: text(160).min(1),
  project: text(48),
  dueDate: homeDeadlineSchema.shape.dueDate.nullable(),
};
const id = z.string().uuid();
const revision = z.number().int().nonnegative();
export const todoLimit = 2000;
const task = z.object({
  id, ...fields, createdAt: z.string().datetime(), completedAt: z.string().datetime().nullable(),
}).strict();
export const todosSchema = z.object({
  revision,
  projects: projectsSchema.optional(),
  items: z.array(task).max(todoLimit).refine(rows => new Set(rows.map(t => t.id)).size === rows.length),
});
const base = { id, expectedRevision: revision, requestId: id };
export const todoCommand = z.discriminatedUnion("action", [
  z.object({ ...base, action: z.literal("create"), ...fields }).strict(),
  z.object({ ...base, action: z.literal("edit"), ...fields }).strict(),
  z.object({ ...base, action: z.literal("complete"), done: z.boolean() }).strict(),
  z.object({ ...base, action: z.literal("remove") }).strict(),
]);
export type Todo = z.infer<typeof task>;
export type Todos = z.infer<typeof todosSchema>;
export type TodoCommand = z.infer<typeof todoCommand>;
