import { z } from "zod";
export const activitySchema = z
  .array(
    z
      .object({
        at: z.number(),
        area: z.string(),
        action: z.string(),
        target: z.string().optional(),
        ref: z.string().optional(),
      })
      .strict(),
  )
  .max(3000);
export type EventLine = z.infer<typeof activitySchema>[number];
