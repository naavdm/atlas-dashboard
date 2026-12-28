import { z } from "zod";

// No account name, token, project ID, provider task ID, description or URL in
// the local pin. A copied task never gains a link by title or date matching.
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const todoistStamp = z
  .object({
    owner: hash,
    location: hash,
    fields: hash,
    version: hash,
    state: z.enum(["ready", "recurring", "shared", "children", "incomplete"]),
  })
  .strict();
export type TodoistStamp = z.infer<typeof todoistStamp>;
export const todoistOrigin = todoistStamp.extend({ sourceId: z.string().uuid() }).strict();

export const todoistReviewRequest = z
  .object({
    action: z.enum(["review", "check"]),
    task: z.string().uuid(),
    source: z.string().uuid(),
    connectionRevision: z.string().uuid().optional(),
    expectedRevision: z.number().int().nonnegative(),
  })
  .strict();
export type TodoistReviewRequest = z.infer<typeof todoistReviewRequest>;

export const todoistLink = z.string().regex(/^https:\/\/app\.todoist\.com\/app\/task\/[A-Za-z0-9]{1,64}$/);
export const todoistReviewReply = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("open"),
      checked: z.number().int().positive(),
      title: z.string().min(1).max(160),
      project: z.string().min(1).max(48),
      url: todoistLink,
    })
    .strict(),
  z
    .object({
      status: z.literal("completed"),
      checked: z.number().int().positive(),
      completedAt: z.string().datetime(),
    })
    .strict(),
  z
    .object({
      status: z.enum([
        "unverified",
        "changed",
        "moved",
        "account",
        "recurring",
        "shared",
        "children",
        "incomplete",
        "ambiguous",
        "historyOff",
      ]),
      checked: z.number().int().positive(),
    })
    .strict(),
]);
export type TodoistReviewReply = z.infer<typeof todoistReviewReply>;

export function mismatch(before: TodoistStamp, current: TodoistStamp | undefined, completed = false) {
  if (!current) return "incomplete";
  if (before.owner !== current.owner) return "account";
  if (before.location !== current.location) return "moved";
  if (current.state !== "ready") return current.state;
  if (before.state !== "ready") return before.state;
  if (before.fields !== current.fields || (!completed && before.version !== current.version))
    return "changed";
}
