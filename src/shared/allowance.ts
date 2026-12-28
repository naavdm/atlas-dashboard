import { z } from "zod";
import { credentialText } from "./credential-text";

// A percentage recorded by the owner from a tool's own display. Kept apart
// from charges, subscription payments, automatic readings and token counts.
export const allowancePeriods = {
  hours5: "5 hours",
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
  other: "Other",
};
const windows = { hours5: 300, day: 1440, week: 10080, month: 31 * 1440, other: 0 };
const at = z.number().int().min(1).max(8_640_000_000_000_000);
const reading = z.object({ at, remaining: z.number().min(0).max(100), reset: at.optional() }).strict();
export const allowanceLimit = 250;
export const allowance = z
  .object({
    id: z.string().uuid(),
    title: z
      .string()
      .trim()
      .min(1)
      .max(48)
      .refine((v) => !/[\x00-\x1f\x7f]/.test(v) && !credentialText(v)),
    period: z.enum(["hours5", "day", "week", "month", "other"]),
    keep: z.boolean(),
    points: z.array(reading).min(1).max(allowanceLimit),
  })
  .strict()
  .refine((v) => {
    if (!v.keep && v.points.length !== 1) return false;
    return v.points.every((p, i) => (i === 0 || p.at > v.points[i - 1].at) && validReset(v.period, p));
  });
export type Allowance = z.infer<typeof allowance>;
export type Entry = z.infer<typeof reading>;
export function validReset(period: keyof typeof allowancePeriods, p: Entry): boolean {
  // Calendar periods may span a time change. "Other" can be up to a year.
  const minutes = period === "other" ? 366 * 1440 : windows[period] + (period === "hours5" ? 0 : 120);
  return p.reset === undefined || (p.at < p.reset && p.reset - p.at <= minutes * 60_000);
}
export function allowanceSeries(v: Allowance, now: number) {
  const history = v.points.filter((p) => p.at <= now);
  const last = history.at(-1),
    expired = !!(last?.reset && last.reset <= now);
  const rows = history.map((p) => ({
    at: p.at,
    minutes: windows[v.period],
    used: 100 - p.remaining,
    reset: p.reset,
  }));
  return { history, rows, last, expired };
}
export function withEntry(previous: Entry[], next: Entry, keep: boolean, replace?: number) {
  const items = keep ? previous.filter((p) => p.at !== replace) : [];
  return [...items, next].sort((a, b) => a.at - b.at).slice(-allowanceLimit);
}
