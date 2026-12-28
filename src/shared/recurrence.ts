import { z } from "zod";

const every = z.number().int().min(1).max(99);
export const repeatSchema = z.discriminatedUnion("unit", [
  z.object({ unit: z.literal("day"), every }).strict(),
  z
    .object({
      unit: z.literal("week"),
      every,
      weekdays: z
        .array(z.number().int().min(0).max(6))
        .min(1)
        .max(7)
        .refine((days) => new Set(days).size === days.length),
    })
    .strict(),
  z.object({ unit: z.literal("month"), every, day: z.number().int().min(1).max(31) }).strict(),
]);
export type Repeat = z.infer<typeof repeatSchema>;
export const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dayMs = 86400000;
export const weekday = (date: string) => (new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7;

// Use UTC only for arithmetic on local calendar dates. Skip missed slots without
// changing the original cadence, even across daylight saving and shorter months.
export function nextOccurrence(due: string, today: string, rule: Repeat): string | null {
  if (!Number.isInteger(rule.every) || rule.every < 1 || rule.every > 99) return null;
  const start = Date.parse(due);
  const after = Math.max(start, Date.parse(today));
  let next: number;
  if (rule.unit === "day") {
    const period = rule.every * dayMs;
    next = start + (Math.floor((after - start) / period) + 1) * period;
  } else if (rule.unit === "week") {
    const monday = start - weekday(due) * dayMs;
    const period = rule.every * 7 * dayMs;
    const week = monday + Math.floor((after - monday) / period) * period;
    next = Math.min(
      ...rule.weekdays.map((day) => {
        const slot = week + day * dayMs;
        return slot > after ? slot : slot + period;
      }),
    );
  } else {
    const monthIndex = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
    const first = monthIndex(new Date(start));
    const elapsed = monthIndex(new Date(after)) - first;
    const slot = (month: number) => {
      const year = Math.floor(month / 12);
      const last = new Date(Date.UTC(year, (month % 12) + 1, 0)).getUTCDate();
      return Date.UTC(year, month % 12, Math.min(rule.day, last));
    };
    const month = first + Math.floor(elapsed / rule.every) * rule.every;
    next = slot(month);
    if (next <= after) next = slot(month + rule.every);
  }
  const iso = new Date(next).toISOString().slice(0, 10);
  return iso <= "2199-12-31" ? iso : null;
}

export function repeatLabel(rule: Repeat) {
  if (rule.unit === "week" && rule.every === 1 && rule.weekdays.join() === "0,1,2,3,4") return "Weekdays";
  const period =
    rule.every === 1
      ? { day: "Daily", week: "Weekly", month: "Monthly" }[rule.unit]
      : `Every ${rule.every} ${rule.unit}s`;
  if (rule.unit === "week") return period + " · " + rule.weekdays.map((i) => dayNames[i]).join(", ");
  if (rule.unit === "month") return period + " · Day " + rule.day;
  return period;
}
export function scheduled(start: string, day: string, rule: Repeat | null) {
  if (day < start) return false;
  if (!rule) return day === start;
  const delta = (Date.parse(day) - Date.parse(start)) / 86400000;
  if (rule.unit === "day") return delta % rule.every === 0;
  if (rule.unit === "week")
    return (
      Math.floor((delta + weekday(start)) / 7) % rule.every === 0 && rule.weekdays.includes(weekday(day))
    );
  const month = (s: string) => +s.slice(0, 4) * 12 + +s.slice(5, 7);
  const last = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7), 0)).getUTCDate();
  return (month(day) - month(start)) % rule.every === 0 && +day.slice(-2) === Math.min(rule.day, last);
}
