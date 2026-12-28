import { csvRecords } from "./csv";
import { day, timeEntry, type Item } from "./planner";

type Time = Item<"time">;
type Clock = {
  day: (at: number) => string;
  instant: (wall: string) => number;
  unique: (wall: string) => number;
};
export const columns = {
  title: "Activity",
  project: "Project",
  category: "Category",
  date: "Start date",
  start: "Start time",
  endDate: "End date",
  end: "End time",
  duration: "Duration",
} as const;
type Key = keyof typeof columns;
export type TimeColumns = Record<Key, number>;
export type TimeTable = { headers: string[]; rows: string[][]; mapping: TimeColumns };
export type TimeUnit = "minutes" | "seconds" | "hours";
export type DateOrder = "iso" | "dmy" | "mdy";
const common: Record<Key, string[]> = {
  title: ["activity", "description", "task", "title", "name", "summary"],
  project: ["project", "projectname"],
  category: ["category", "tag", "tags", "client"],
  date: ["startdate", "date", "day"],
  start: ["starttime", "start", "startedat", "from"],
  endDate: ["enddate", "stopdate"],
  end: ["endtime", "end", "stop", "endedat", "until"],
  duration: ["minutes", "duration", "durationhmmss", "durationhhmmss", "durationdecimal", "hours", "seconds"],
};
const normalize = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
export function readTimeTable(text: string): TimeTable {
  const [headers, ...rows] = csvRecords(text.replace(/^\uFEFF/, ""), 64, 500);
  if (!headers?.length || !rows.length || headers.some((v) => !v.trim() || v.length > 150))
    throw Error("Choose a comma-separated file with headings and up to 500 time entries.");
  const values = headers.map(normalize);
  const mapping = {} as TimeColumns;
  for (const key of Object.keys(columns) as Key[]) {
    const index = common[key].map((name) => values.indexOf(name)).find((i) => i >= 0);
    mapping[key] = index ?? -1;
  }
  return { headers, rows, mapping };
}
function date(value: string, order: DateOrder) {
  const m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(value);
  let normalized = value;
  if (m && order !== "iso") {
    const [month, d] = order === "dmy" ? [m[2], m[1]] : [m[1], m[2]];
    normalized = m[3] + "-" + month.padStart(2, "0") + "-" + d.padStart(2, "0");
  }
  if (!day.safeParse(normalized).success) throw Error("Check the date format.");
  return normalized;
}
function instant(raw: string, dateField: string, clock: Clock, order: DateOrder, field: "start" | "end") {
  const iso = /^(\d{4}-\d\d-\d\d)[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?)(Z|[+-]\d\d:\d\d)?$/.exec(raw);
  if (iso?.[3]) {
    date(iso[1], order);
    const value = Date.parse(raw.replace(" ", "T"));
    if (!Number.isFinite(value)) throw Error("Check the timestamp.");
    return value;
  }
  const time = /^(\d{1,2}):(\d\d)(?::(\d\d)(?:\.(\d{1,3}))?)?(?:\s*([ap]m))?$/i.exec(iso?.[2] ?? raw);
  if (!time || +(time[3] ?? 0) > 59 || (time[5] && (+time[1] < 1 || +time[1] > 12)))
    throw Error("Check the clock time.");
  const hours = time[5] ? (+time[1] % 12) + (time[5].toLowerCase() === "pm" ? 12 : 0) : +time[1];
  const wall = date(iso?.[1] ?? dateField, order) + "T" + String(hours).padStart(2, "0") + ":" + time[2];
  // Resolve only a unique instant before computing duration or duplicate identity.
  // An unqualified repeated hour could otherwise erase a distinct interval.
  const value = clock.unique(wall);
  if (!Number.isFinite(value)) {
    if (Number.isFinite(clock.instant(wall)))
      throw Error(
        "This local " + field + " time occurs twice. Use an ISO timestamp with a UTC offset or log this interval by hand.",
      );
    throw Error("This time is unavailable in your workspace time zone.");
  }
  return value + +(time[3] ?? 0) * 1000 + +(time[4] ?? "").padEnd(3, "0");
}
function milliseconds(raw: string, unit: TimeUnit) {
  const parts = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(raw);
  if (parts) return (+parts[1] * 3600 + +parts[2] * 60 + +(parts[3] ?? 0)) * 1000;
  if (!/^\d{1,8}(?:\.\d{1,8})?$/.test(raw)) throw Error("Use a duration such as 0:25:00 or a number.");
  return Math.round(+raw * { minutes: 60000, seconds: 1000, hours: 3600000 }[unit]);
}

// UUIDv8 from normalized content, independent of file name and row order.
// An edited entry retains its original id to prevent an accidental re-import.
async function identity(data: unknown) {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(data))),
  );
  digest[6] = (digest[6] & 15) | 128;
  digest[8] = (digest[8] & 63) | 128;
  const hex = Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export async function decodeTime(
  table: TimeTable,
  clock: Clock,
  existing: Set<string>,
  unit: TimeUnit,
  order: DateOrder,
  now = Date.now(),
) {
  const { headers, mapping: m } = table;
  const assigned = Object.values(m).filter((i) => i >= 0);
  if (new Set(assigned).size !== assigned.length) throw Error("Assign each column only once.");
  if (m.title < 0 || (m.date < 0 && m.start < 0) || (m.duration < 0 && (m.start < 0 || m.end < 0)))
    throw Error("Choose an activity and date or timestamp. Include duration or both start and end times.");
  if (!crypto.subtle) throw Error("Use localhost or HTTPS for duplicate detection.");
  const seen = new Set(existing);
  const entries: Time[] = [];
  let duplicates = 0;
  for (const [index, row] of table.rows.entries()) {
    const value = (key: Key) => (row[m[key]] ?? "").trim();
    try {
      if (row.length !== headers.length) throw Error("Column count differs from the headings.");
      const title = value("title"),
        project = value("project"),
        category = value("category") || undefined;
      if (!title) throw Error("Enter an activity.");
      const start = value("start"),
        raw = value("date");
      const from = start ? instant(start, raw, clock, order, "start") : undefined;
      const d = from !== undefined ? clock.day(from) : date(raw, order);
      if (d > clock.day(now)) throw Error("Choose completed work.");
      const stamp = from ?? Math.min(now, clock.instant(d + "T12:00"));
      if (!Number.isFinite(stamp)) throw Error("Choose a day in this time zone.");
      // Explicit durations can exclude breaks. Infer a single continuous block
      // only if both clocks agree with that duration or no end was supplied.
      const end =
        from !== undefined && value("end")
          ? instant(value("end"), value("endDate") || d, clock, order, "end")
          : undefined;
      if (end !== undefined && (end > now || end <= stamp))
        throw Error("Choose an end after the start and before now.");
      const elapsed = value("duration")
        ? milliseconds(value("duration"), unit)
        : end !== undefined
          ? end - stamp
          : 0;
      if (!elapsed || elapsed > 86400000) throw Error("Choose a duration above zero and up to 24 hours.");
      if (from !== undefined && from + elapsed > now) throw Error("This interval has not finished.");
      if (end !== undefined && elapsed > end - stamp + 1000)
        throw Error("Duration exceeds the start and end interval.");
      const blocks =
        from !== undefined && (end === undefined || end - stamp === elapsed)
          ? [{ from, until: from + elapsed }]
          : undefined;
      const id = await identity(["atlas-time-v1", title, project, category, from ?? d, elapsed]);
      const parsed = timeEntry.safeParse({
        id,
        at: new Date(stamp).toISOString(),
        title,
        project,
        category,
        blocks,
        ...(!blocks && elapsed % 60000 !== 0 ? { durationMs: elapsed } : {}),
        minutes: Math.max(1, Math.round(elapsed / 60000)),
        kind: "manual",
        imported: true,
      });
      if (!parsed.success)
        throw Error(
          "Check the activity, dates and labels. Project and category may have up to 48 characters.",
        );
      if (seen.has(id)) duplicates++;
      else {
        seen.add(id);
        entries.push(parsed.data);
      }
    } catch (e) {
      throw Error("CSV row " + (index + 2) + ". " + (e instanceof Error ? e.message : "Check this row."));
    }
  }
  return { entries, duplicates };
}
