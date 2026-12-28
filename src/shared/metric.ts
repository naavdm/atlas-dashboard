import { z } from "zod";

export const metricSource = (name: string) => name === "metricFile" || name === "metricApi";
export const metricNumber = z.number().finite().min(0).max(Number.MAX_SAFE_INTEGER);
export const metricSamples = z
  .array(z.object({ value: metricNumber, at: z.number().int().positive().max(8640000000000000) }).strict())
  .max(500);
export const metricPath = z
  .string()
  .trim()
  .min(1)
  .max(144)
  .refine((raw) => {
    const parts = raw.split(".");
    return (
      parts.length <= 12 &&
      parts.every(
        (k) =>
          /^(?:[a-zA-Z_][a-zA-Z0-9_-]{0,47}|0|[1-9][0-9]{0,5})$/.test(k) &&
          !["constructor", "prototype", "__proto__"].includes(k),
      )
    );
  });
export function readNumber(raw: unknown, path: string) {
  let node = raw;
  for (const key of metricPath.parse(path).split(".")) {
    if (
      typeof node !== "object" ||
      node === null ||
      !Object.hasOwn(node, key) ||
      (Array.isArray(node) && !/^[0-9]+$/.test(key))
    )
      return;
    node = (node as Record<string, unknown>)[key];
  }
  const parsed = metricNumber.safeParse(node);
  if (parsed.success) return parsed.data;
}
// A metric can be a cumulative count. Keep the final observation per day,
// including a real zero. Never sum polls or backfill gaps.
export function metricDays(
  history: z.infer<typeof metricSamples>,
  first: string,
  today: string,
  dayKey: (at: number) => string,
) {
  const last = new Map<string, { at: number; value: number }>();
  for (const sample of history) {
    const day = dayKey(sample.at);
    if (day >= first && day <= today && (last.get(day)?.at ?? 0) < sample.at) last.set(day, sample);
  }
  return [...last].map(([day, { value }]) => ({ day, value })).sort((a, b) => a.day.localeCompare(b.day));
}
