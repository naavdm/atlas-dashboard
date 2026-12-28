import { z } from "zod";
const at = z.string().datetime({ offset: true });

const deadlineDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value && value >= '2000-01-01' && value <= '2199-12-31';
}, 'Choose a valid date');
export const homeDeadlineSchema = z.object({ id: z.string().uuid(), title: z.string().trim().min(1).max(120), dueDate: deadlineDate, createdAt: at });
export const homeDeadlinesSchema = z.object({ version: z.literal(1), revision: z.number().int().nonnegative(), selectedId: z.string().uuid().nullable(), items: z.array(homeDeadlineSchema).max(100) });
const deadlineCommandBase = { requestId: z.string().uuid(), expectedRevision: z.number().int().nonnegative() };
export const homeDeadlineCommandSchema = z.discriminatedUnion('action', [
  z.object({ ...deadlineCommandBase, action: z.literal('create'), id: z.string().uuid(), title: z.string().trim().min(1).max(120), dueDate: deadlineDate }).strict(),
  z.object({ ...deadlineCommandBase, action: z.literal('select'), id: z.string().uuid().nullable() }).strict(),
  z.object({ ...deadlineCommandBase, action: z.literal('remove'), id: z.string().uuid() }).strict(),
]);
export type HomeDeadline = z.infer<typeof homeDeadlineSchema>;
export type HomeDeadlinesState = z.infer<typeof homeDeadlinesSchema>;
export type HomeDeadlineCommand = z.infer<typeof homeDeadlineCommandSchema>;

export const workZone = z
  .string()
  .max(100)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  });
