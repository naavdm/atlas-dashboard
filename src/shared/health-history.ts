import { z } from "zod";
import { metrics, metricIds, localDay, type Metric, type Readings } from "./wearables";
import { day } from "./planner";

export function validMeasurement(id: Metric, value: number) {
  const [, unit, max] = metrics[id];
  return (
    Number.isFinite(value) &&
    value >= 0 &&
    value <= max &&
    (value > 0 ||
      (!["bpm", "ms", "br/min", "ml/kg/min"].includes(unit) && id !== "oxygen" && id !== "stepGoal"))
  );
}
const daily = z
  .object({
    day,
    values: z
      .partialRecord(z.enum(metricIds), z.number().finite())
      .refine(
        (values) =>
          !!Object.keys(values).length &&
          metricIds.every((id) => values[id] === undefined || validMeasurement(id, values[id]!)),
      ),
  })
  .strict();
export const daysSchema = z
  .array(daily)
  .max(366)
  .refine((rows) => rows.every((r, i) => !i || rows[i - 1].day < r.day));
export type HealthLog = z.infer<typeof daysSchema>;
export function recordDays(before: HealthLog, updates: HealthLog) {
  const next = new Map(before.map((row) => [row.day, row.values]));
  for (const row of updates) next.set(row.day, { ...next.get(row.day), ...row.values });
  return [...next.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-366)
    .map(([day, values]) => ({ day, values }));
}
export function archiveReadings(previous: HealthLog, rows: Readings) {
  const changes: HealthLog = [];
  for (const id of metricIds) {
    const row = rows[id];
    if (row && day.safeParse(row.day).success && validMeasurement(id, row.value))
      changes.push({ day: row.day, values: { [id]: row.value } });
  }
  return recordDays(previous, changes);
}
export function latestReadings(log: HealthLog) {
  const rows: Readings = {};
  for (const { day, values } of log)
    for (const id of metricIds) if (values[id] !== undefined) rows[id] = { day, value: values[id]! };
  return rows;
}
export function historyCSV(log: HealthLog) {
  const keys = metricIds.filter((k) => log.some((row) => row.values[k] !== undefined));
  return [["date", ...keys], ...log.map((r) => [r.day, ...keys.map((k) => r.values[k] ?? "")])]
    .map((r) => r.join(","))
    .join("\r\n");
}
export function parseDailyLog(text: string, today = localDay()) {
  const lines = text
    .replace(/^\ufeff/, "")
    .trim()
    .split(/\r?\n/);
  if (lines.length < 2 || lines.length > 367) throw Error("Choose a daily CSV with 1 to 366 rows.");
  const [date, ...keys] = lines[0].split(",").map((s) => s.trim());
  if (
    date !== "date" ||
    !keys.length ||
    keys.length !== new Set(keys).size ||
    keys.some((k) => !Object.hasOwn(metrics, k))
  )
    throw Error("Use date followed by each metric ID once. Check column names in the guide.");
  const seen = new Set<string>();
  const entries: HealthLog = [];
  for (const [i, line] of lines.slice(1).entries()) {
    const [when, ...values] = line.split(",").map((v) => v.trim());
    if (!day.safeParse(when).success || when > today || seen.has(when) || values.length !== keys.length)
      throw Error("Check the date, duplicates and column count on line " + (i + 2) + ".");
    const entry: HealthLog[number] = { day: when, values: {} };
    values.forEach((v, j) => {
      if (!v) return;
      const key = keys[j] as Metric;
      if (!/^\d+(?:\.\d+)?$/.test(v) || !validMeasurement(key, Number(v)))
        throw Error("Invalid " + metrics[key][0] + " on line " + (i + 2) + ".");
      entry.values[key] = Number(v);
    });
    if (!Object.keys(entry.values).length) throw Error("No values on line " + (i + 2) + ".");
    seen.add(when);
    entries.push(entry);
  }
  return recordDays([], entries);
}
