import type { HealthLog } from "./health-history";
import { displayValue, metrics, type Metric } from "./wearables";

// Only compare observations that are present at matching positions in both
// complete windows. A missing day is neither a zero nor a measurement.
export function personalFacts(log: HealthLog, today: string, days: number, source: string, imperial = false) {
  if (!Number.isInteger(days) || days < 7 || days > 90) return [];
  const keys: Metric[] = [
    "sleepMinutes",
    "steps",
    "bodyBattery",
    "stress",
    "restingHeartRate",
    "distanceMeters",
  ];
  const end = Date.parse(today);
  const values = new Map(log.map((row) => [row.day, row.values]));
  const key = (offset: number) => new Date(end - offset * 86400000).toISOString().slice(0, 10);
  const dates = Array.from({ length: days }, (_, i) => [key(i + 1), key(i + days + 1)] as const);
  const minimum = Math.ceil(days * 0.7);
  return keys.flatMap((id) => {
    const rows: {label:string;value:string;note:string}[]=[];
    let count = 0,
      current = 0,
      previous = 0;
    for (const [a, b] of dates) {
      const recent = values.get(a)?.[id];
      const prior = values.get(b)?.[id];
      if (recent === undefined || prior === undefined || !Number.isFinite(recent) || !Number.isFinite(prior))
        continue;
      rows.push({label:a,value:displayValue(id,recent,imperial),note:b+" · "+displayValue(id,prior,imperial)});
      count++;
      current += recent;
      previous += prior;
    }
    if (count < minimum) return [];
    const recent = displayValue(id, current / count, imperial);
    const earlier = displayValue(id, previous / count, imperial);
    const topic = metrics[id][0];
    const label = (value: string) => (id === "steps" ? value + " steps" : value);
    const message =
      recent === earlier
        ? topic + " averaged " + label(recent) + " in both " + days + "-day periods."
        : topic +
          " averaged " +
          label(recent) +
          " over the last " +
          days +
          " days, compared with " +
          label(earlier) +
          " before.";
    return [
      {
        area: "personal" as const,
        id:"personal-"+id.toLowerCase(),
        changed:recent!==earlier,
        topic,
        rows,
        how:"Compare the averages on the same positions in each complete period. Both dates need a reading and at least 70% of pairs must be available.",
        note:"Only the active log on this device is used. Missing readings do not count as zero.",
        action:"Open Personal",
        message,
        detail:
          source +
          " · " +
          count +
          " of " +
          days +
          " matched days per period · " +
          key(days) +
          " through " +
          key(1) +
          " compared with " +
          key(2 * days) +
          " through " +
          key(days + 1) +
          ". Today is excluded.",
      },
    ];
  });
}
