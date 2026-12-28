import { calendarClock } from "./zoned";
export function shift(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
}
// Constructing locale formatters per cell is costly on dense calendars.
const shortDay = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const longDay = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
export function dayLabel(date: string, year = false) {
  if (calendarClock.iso) return year ? date : date.slice(5);
  return (year ? longDay : shortDay).format(Date.parse(date));
}
