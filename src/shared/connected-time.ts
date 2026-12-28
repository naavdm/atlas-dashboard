import { z } from "zod";

export const clockifyRegion = z.enum(["api", "euc1", "use2", "euw2", "apse2"]);
export const clockifyRegions: Record<z.infer<typeof clockifyRegion>, string> = {
  api: "Global",
  euc1: "Europe · Germany",
  use2: "United States",
  euw2: "United Kingdom",
  apse2: "Australia",
};
export const clockifyId = z.string().regex(/^[a-f0-9]{24}$/);

// No descriptions, account IDs, paths, clients, tags, URLs or token fields.
const project = z
  .string()
  .max(120)
  .regex(/^[^\x00-\x1f\x7f]*$/);
const millis = z.number().int().positive().max(7_258_118_400_000);
const seconds = z
  .number()
  .finite()
  .min(0)
  .max(26 * 3600);
export const trackedTime = z
  .array(
    z
      .object({
        id: z.string().uuid(),
        project,
        from: millis,
        until: millis,
      })
      .strict()
      .refine((v) => v.until > v.from && v.until - v.from <= 86_400_000),
  )
  .max(500);
export const codingTime = z
  .array(
    z
      .object({
        day: z.iso.date(),
        seconds,
        projects: z.array(z.object({ name: project.min(1), seconds }).strict()).max(100),
      })
      .strict(),
  )
  .max(7);
export type TrackedTime = z.infer<typeof trackedTime>;
export type CodingTime = z.infer<typeof codingTime>;

// Account-local snapshots. They cannot represent work intervals or be imported
// into the project ledger. Keep Pulse as the provider's score, including zero.
export const rescueWindow = 14;
export const rescuePulse = z.number().min(0).max(100);
export const rescueDays = z
  .array(
    z.object({
      day: z.iso.date(),
      hours: z.number().min(0).max(26),
      pulse: rescuePulse.nullable(),
    }).strict(),
  )
  .max(rescueWindow);
export type RescueDays = z.infer<typeof rescueDays>;

export function timeLabel(seconds: number) {
  if (seconds > 0 && seconds < 60) return "<1 min";
  const minutes = Math.round(seconds / 60);
  if (minutes > 0 && minutes % 60 === 0) return minutes / 60 + "h";
  return minutes >= 60 ? Math.floor(minutes / 60) + "h " + (minutes % 60) + "m" : minutes + " min";
}
