import { Temporal } from "@js-temporal/polyfill";
import { clean, due, maybe, type Obj } from "./common";

export function workLabels(raw: unknown) {
  if (!Array.isArray(raw)) return;
  const labels = new Set<string>();
  for (const entry of raw) {
    const text = typeof entry === "string" ? entry : typeof entry?.name === "string" ? entry.name : "";
    const name = clean(text, 33);
    if (name && name.length <= 32 && !name.includes(",")) labels.add(name);
    if (labels.size === 12) break;
  }
  return labels.size ? [...labels] : undefined;
}
export function todoistFields(task: Obj, zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const schedule = maybe(task.due);
  const date = clean(schedule.date, 64);
  let day = due(date);
  let time: string | undefined;
  if (day && date.includes("T")) {
    try {
      // Floating times are wall times. Absolute instants use the same local
      // clock as the installation, including transitions across midnight.
      const floating = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(?:\.\d+)?)?$/.test(date);
      const local = floating
        ? Temporal.PlainDateTime.from(date)
        : Temporal.Instant.from(date).toZonedDateTimeISO(zone);
      day = due(local.toPlainDate().toString());
      if (day) time = local.toPlainTime().toString({ smallestUnit: "minute" });
    } catch {
      /* Preserve valid date-only information from older API revisions. */
    }
  }
  const estimate = maybe(task.duration);
  const value = typeof estimate.amount === "number" && estimate.unit === "minute" ? estimate.amount : 0;
  // A duration in days is not an estimate of working minutes.
  const minutes = Number.isInteger(value) && value > 0 && value <= 10080 ? value : undefined;
  return { tags: workLabels(task.labels), time, due: day, minutes };
}
