import { calendarClock } from "../lib/zoned";
import { maxCalendarBytes } from "@shared/calendar";
import { agendaLabels, type AgendaRow } from "./agenda";
const encoder = new TextEncoder();
const text = (value: string) =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n?|\n/g, "\\n")
    .replace(/[;,]/g, (t) => "\\" + t)
    .replace(/[\x00-\x1f\x7f]/g, " ");

// RFC 5545 counts octets and includes continuation whitespace in each line.
function fold(value: string) {
  let bytes = 0,
    output = "";
  for (const char of value) {
    const cp = char.codePointAt(0)!;
    const length = cp >= 65536 ? 4 : cp >= 2048 ? 3 : cp >= 128 ? 2 : 1;
    if (bytes + length > 75) {
      output += "\r\n ";
      bytes = 1;
    }
    output += char;
    bytes += length;
  }
  return output;
}
export async function exportCalendar(
  workspace: string,
  entries: { day: string; row: AgendaRow }[],
  location: boolean,
  floating = false,
) {
  if (!entries.length || entries.length > 2000) throw Error("Select between one and 2,000 scheduled items.");
  const stamp = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Atlas Dashboard//Planner//EN",
    "CALSCALE:GREGORIAN",
  ];
  for (let offset = 0; offset < entries.length; offset += 100) {
    const events = await Promise.all(
      entries.slice(offset, offset + 100).map(async ({ day, row }) => {
        if (row.event) throw Error("Imported events cannot be re-exported.");
        const date = day.replaceAll("-", "");
        const dateTime = (time: string) => {
          if (floating) return date + "T" + time.replace(":", "") + "00";
          const at = calendarClock.unique(day + "T" + time);
          if (!Number.isFinite(at))
            throw Error(
              "Check " +
                day +
                " at " +
                time +
                ". This time is skipped or repeated in " +
                calendarClock.zone +
                ". You can export local clock times instead.",
            );
          return new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, "");
        };
        const identity = JSON.stringify([workspace, row.kind, row.id, day]);
        const uid = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(identity))),
          (b) => b.toString(16).padStart(2, "0"),
        ).join("");
        return [
          "BEGIN:VEVENT",
          "UID:" + uid + "@atlas.local",
          "DTSTAMP:" + stamp,
          row.time ? "DTSTART:" + dateTime(row.time) : "DTSTART;VALUE=DATE:" + date,
          ...(row.time && row.end ? ["DTEND:" + dateTime(row.end)] : []),
          "SUMMARY:" + text(row.title),
          "DESCRIPTION:" + text(row.label),
          "CATEGORIES:" + text(agendaLabels[row.kind]),
          ...(location && row.location ? ["LOCATION:" + text(row.location)] : []),
          "END:VEVENT",
        ];
      }),
    );
    for (const group of events) lines.push(...group);
  }
  lines.push("END:VCALENDAR");
  const content = lines.map(fold).join("\r\n") + "\r\n";
  if (encoder.encode(content).length > maxCalendarBytes)
    throw Error("Calendar larger than 2 MB. Select fewer layers or dates.");
  return content;
}
