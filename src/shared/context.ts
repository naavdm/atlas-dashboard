import { z } from "zod";

export const contextReading = z
  .object({
    at: z.number().int().positive(),
    used: z.number().min(0).max(100),
    capacity: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
export const contextStatus = z.union([
  z.object({ status: z.enum(["waiting", "off", "unavailable"]) }).strict(),
  contextReading.extend({ status: z.literal("ready") }),
]);
