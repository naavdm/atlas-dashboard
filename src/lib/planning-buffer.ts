import type { Todos } from "@shared/todos";
import type { Planner } from "@shared/planner";
import { dailyTime } from "@shared/time-ledger";
import { shift } from "./dates";
import { calendarClock } from "./zoned";
import { weeklyReview } from "./weekly-review";

export const minimumBufferDays = 3;

// The same split, overlap-resolved, ID-linked credits as Weekly review.
// Zero outside work is evidence only when the day actually has linked logs.
export function bufferHistory(
  todos: Pick<Todos, "items" | "originalDays">,
  records: Planner["time"],
  today: string,
  clock = calendarClock,
) {
  const first = shift(today, -14);
  const recent = todos.originalDays?.some((plan) => plan.day >= first && plan.day < today);
  const daily = recent && records.length ? dailyTime(records, clock) : [];
  const days = [8, 1].flatMap((offset) => {
    const last = shift(today, -offset);
    if (!daily.length || !todos.originalDays?.some((p) => p.day >= shift(last, -6) && p.day <= last))
      return Array.from({ length: 7 }, (_, i) => ({ day: shift(last, i - 6), outside: null }));
    return weeklyReview(daily, todos, last, clock).days.map(({ day, plan }) => ({
      day,
      outside: plan && plan.tracked + plan.unestimated + plan.outside > 0 ? plan.outside : null,
    }));
  });
  const samples = days.flatMap((d) => (d.outside === null ? [] : [d.outside])).sort((a, b) => a - b);
  const count = samples.length;
  const median =
    count < minimumBufferDays
      ? null
      : (samples[Math.floor((count - 1) / 2)] + samples[Math.floor(count / 2)]) / 2;
  const suggested = median === null ? null : Math.round(median / 300000) * 5;
  return { days, count, suggested };
}
