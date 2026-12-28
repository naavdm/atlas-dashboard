import { z } from "zod";
import type { Book } from "./contracts";

const count = z.int().nonnegative();
const dayKey = z.iso.date();
const daily = z.strictObject({
  day: dayKey,
  starts: count,
  closed: count,
  seconds: count,
  held: count,
  requests: count,
  replies: count,
  counted: count,
  tokens: count,
});
export const meter = z.strictObject({
  days: z
    .array(daily)
    .max(30)
    .refine((rows) => new Set(rows.map((r) => r.day)).size === rows.length),
  // A crash between saving the journal and clearing the call must not count it twice.
  // This is the local request id. Provider identifiers stay out of the meter.
  settled: z.strictObject({ id: z.uuid(), start: z.number() }).optional(),
  // Only one voice lease can be open at a time. Never store a provider id here.
  reservation: z.strictObject({ id: z.uuid(), day: dayKey, seconds: z.int().min(1).max(3600) }).optional(),
});
export type Daily = z.infer<typeof daily>;
const pad = (n: number) => String(n).padStart(2, "0");
// Always use the Dashboard host's calendar, including for paired clients.
export function hostDay(at: number) {
  const d = new Date(at);
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
}
const empty = (day: string): Daily => ({
  day,
  starts: 0,
  closed: 0,
  seconds: 0,
  held: 0,
  requests: 0,
  replies: 0,
  counted: 0,
  tokens: 0,
});
function row(b: Book, day: string) {
  const log = (b.meter ??= { days: [] });
  const saved = log.days.find((r) => r.day === day);
  if (saved) return saved;
  const current = empty(day);
  log.days = [current, ...log.days].slice(0, 30);
  return current;
}
export function allowance(b: Book, at = Date.now()) {
  const day = hostDay(at);
  const r = b.meter?.days.find((r) => r.day === day) ?? empty(day);
  return {
    day,
    voiceSecondsLeft:
      b.settings.dailyVoice === undefined
        ? null
        : Math.max(0, b.settings.dailyVoice * 60 - r.held - r.seconds),
    textLeft: b.settings.dailyText === undefined ? null : Math.max(0, b.settings.dailyText - r.requests),
  };
}
export type Allowance = ReturnType<typeof allowance>;
export function usageReport(b: Book, at = Date.now()) {
  const available = allowance(b, at);
  const from = new Date(at);
  from.setDate(from.getDate() - 29);
  const since = hostDay(from.getTime());
  const days = (b.meter?.days ?? [])
    .filter((r) => r.day >= since && r.day <= available.day)
    .sort((a, b) => b.day.localeCompare(a.day));
  return {
    available,
    since,
    days,
    voice: b.settings.dailyVoice,
    text: b.settings.dailyText,
    lifetime: b.usage,
  };
}
export type UsageReport = ReturnType<typeof usageReport>;
export function reserveVoice(b: Book, id: string, at: number) {
  const { day, voiceSecondsLeft } = allowance(b, at);
  const seconds = Math.min(b.settings.minutes * 60, voiceSecondsLeft ?? Infinity);
  if (!seconds) return 0;
  const r = row(b, day);
  r.starts++;
  r.held += seconds;
  b.meter!.reservation = { day, id, seconds };
  return seconds;
}
export function undoUnsentVoice(b: Book, id: string) {
  const hold = b.meter?.reservation;
  if (!hold || hold.id !== id) return false;
  const record = row(b, hold.day);
  record.held = Math.max(0, record.held - hold.seconds);
  record.starts = Math.max(0, record.starts - 1);
  delete b.meter!.reservation;
  if (!record.starts && !record.requests) b.meter!.days = b.meter!.days.filter((d) => d !== record);
  return true;
}
export function settleVoice(b: Book, id: string, start: number, seconds: number) {
  const hold = b.meter?.reservation;
  const matched = hold?.id === id;
  if (!matched && b.meter?.settled?.id === id && b.meter.settled.start === start) return false;
  const record = row(b, matched ? hold.day : hostDay(start));
  if (matched) {
    record.held = Math.max(0, record.held - hold.seconds);
    delete b.meter!.reservation;
  } else record.starts++;
  record.seconds += seconds;
  record.closed++;
  b.usage.calls++;
  b.usage.seconds += seconds;
  b.meter!.settled = { id, start };
  return true;
}
export function reserveText(b: Book, at: number) {
  const { day, textLeft } = allowance(b, at);
  if (textLeft === 0) return;
  row(b, day).requests++;
  return day;
}
export function settleText(b: Book, day: string, tokens: number | undefined) {
  const record = row(b, day);
  record.replies++;
  b.usage.turns++;
  if (tokens !== undefined) {
    record.counted++;
    record.tokens += tokens;
    b.usage.tokens += tokens;
  }
}
export function duration(seconds: number) {
  return [
    seconds >= 60 ? Math.floor(seconds / 60) + " min" : "",
    seconds % 60 || !seconds ? (seconds % 60) + " sec" : "",
  ]
    .filter(Boolean)
    .join(" ");
}
export function remaining(a: Allowance) {
  return [
    a.voiceSecondsLeft === null ? "" : duration(a.voiceSecondsLeft) + " of voice",
    a.textLeft === null ? "" : a.textLeft + " model request" + (a.textLeft === 1 ? "" : "s"),
  ]
    .filter(Boolean)
    .join(" and ");
}
