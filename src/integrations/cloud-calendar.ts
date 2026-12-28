import { calendarIdentity, validCalendarId, graphPage, googlePage } from "./calendar-directory";
import { findIana } from "windows-iana";
import { cloudHorizon, type CalendarEvent } from "../shared/calendar";
import { counted } from "../shared/wording";
import { clean, list, object, maybe, SourceFailure, type Context, type Obj } from "./common";

const day = 86400000;
const time = (value: Obj) => {
  const raw = clean(value.dateTime, 64);
  const suffix = /(?:Z|[+-]\d\d:\d\d)$/.test(raw) ? "" : value.timeZone === "UTC" ? "Z" : null;
  if (suffix === null || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return NaN;
  if (!Number.isFinite(dateField(raw.slice(0, 10)))) return NaN;
  return Date.parse(raw + suffix);
};
function dateField(v: unknown) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return NaN;
  const ms = Date.parse(v);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === v ? ms : NaN;
}
function graphDay(value: Obj, zone: string) {
  const ms = time(value);
  // Calendar dates use UTC midnight in Atlas. Graph can also return the
  // UTC instant corresponding to midnight in the original event's zone.
  if (!Number.isFinite(ms) || ms % day === 0) return ms;
  if (!zone || ms % 60_000 !== 0) return NaN;
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: findIana(zone)[0] ?? zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const p = Object.fromEntries(fmt.formatToParts(ms).map((v) => [v.type, v.value]));
    return p.hour === "00" && p.minute === "00" ? dateField(p.year + "-" + p.month + "-" + p.day) : NaN;
  } catch {
    return NaN;
  }
}
function googleResponse(e: Obj) {
  // Google can return other attendees when a meeting has a single guest.
  // Never apply another participant’s response to the selected calendar.
  if (!Array.isArray(e.attendees)) return;
  return e.attendees.find((a) => a?.self === true)?.responseStatus;
}
function excluded(e: Obj, ms: boolean) {
  return (
    e.isCancelled === true ||
    e.status === "cancelled" ||
    (ms ? maybe(e.responseStatus).response : googleResponse(e)) === "declined"
  );
}
export function eventFrom(e: Obj, ms: boolean): CalendarEvent | null {
  if (excluded(e, ms)) return null;
  const a = maybe(e.start),
    b = maybe(e.end);
  const allDay = ms ? e.isAllDay === true : !!a.date;
  const zone = ms ? clean(e.originalStartTimeZone) : "";
  const point = (v: Obj) => (!allDay ? time(v) : ms ? graphDay(v, zone) : dateField(v.date));
  const start = point(a),
    end = point(b);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || (allDay && end === start))
    return null;
  const visibility = clean(ms ? e.sensitivity : e.visibility).toLowerCase();
  const masked = visibility === "private" || visibility === "confidential" || visibility === "personal";
  const free = ms ? e.showAs === "free" : e.transparency === "transparent";
  const tentative = ms
    ? e.showAs === "tentative" || maybe(e.responseStatus).response === "tentativelyAccepted"
    : e.status === "tentative" || googleResponse(e) === "tentative";
  return {
    start,
    end,
    allDay,
    ...(free ? { free: true } : tentative ? { tentative: true } : {}),
    title: masked ? "Private event" : clean(ms ? e.subject : e.summary, 220) || "Busy",
    location: masked ? "" : clean(ms ? maybe(e.location).displayName : e.location, 180),
  };
}

export async function cloudCalendar({ get, config, warnings, calendarId }: Context) {
  const microsoft = config.source === "outlook";
  const provider = microsoft ? "outlook" : "googleCalendar";
  if (config.target || calendarId) {
    if (
      !calendarId ||
      !validCalendarId(provider, calendarId) ||
      config.target !== calendarIdentity(provider, calendarId)
    )
      throw new SourceFailure("Calendar selection unavailable. Reconnect this calendar.");
  }
  const id = calendarId ? encodeURIComponent(calendarId) : "";
  const first = new URL(
    microsoft
      ? "https://graph.microsoft.com/v1.0/me/" + (id ? "calendars/" + id : "calendar") + "/calendarView"
      : "https://www.googleapis.com/calendar/v3/calendars/" + (id || "primary") + "/events",
  );
  const window = cloudHorizon(Date.now());
  const from = new Date(window.start).toISOString(),
    until = new Date(window.end).toISOString();
  first.search = new URLSearchParams(
    microsoft
      ? {
          startDateTime: from,
          endDateTime: until,
          $top: "500",
          $select:
            "id,subject,sensitivity,location,start,end,isAllDay,isCancelled,originalStartTimeZone,showAs,responseStatus",
        }
      : {
          timeMin: from,
          timeMax: until,
          maxResults: "500",
          timeZone: "UTC",
          singleEvents: "true",
          showDeleted: "false",
          orderBy: "startTime",
          maxAttendees: "1",
          fields:
            "nextPageToken,items(id,status,summary,visibility,location,start,end,transparency,attendees(self,responseStatus))",
        },
  ).toString();
  const calendar: CalendarEvent[] = [];
  const observed = new Set<string>();
  const pages = new Set<string>();
  let next = first.href,
    unreadable = 0;
  while (next && pages.size < 6 && calendar.length < 2000) {
    if (pages.has(next)) throw new SourceFailure("Calendar pagination repeated. Refresh to retry.");
    pages.add(next);
    const payload = object(await get(next));
    const entries = list(microsoft ? payload.value : payload.items);
    for (const entry of entries) {
      if (excluded(entry, microsoft)) continue;
      if (typeof entry.id !== "string" || !entry.id) {
        unreadable++;
        continue;
      }
      if (observed.has(entry.id)) continue;
      const event = eventFrom(entry, microsoft);
      if (!event) {
        unreadable++;
        continue;
      }
      if (calendar.length === 2000) {
        warnings.push("Showing the first 2,000 events.");
        break;
      }
      observed.add(entry.id);
      calendar.push(event);
    }
    next = "";
    if (microsoft && payload["@odata.nextLink"]) next = graphPage(payload["@odata.nextLink"], first);
    else if (!microsoft && payload.nextPageToken) next = googlePage(payload.nextPageToken, first);
  }
  if (next) warnings.push("This calendar has more events than Atlas can show in one refresh.");
  if (unreadable) {
    if (!calendar.length)
      throw new SourceFailure(
        "The calendar returned events without usable IDs or dates. Last successful events are kept until restart.",
      );
    warnings.push(counted(unreadable, "event") + " omitted because the ID or dates could not be read.");
  }
  calendar.sort((a, b) => a.start - b.start);
  return {
    summary:
      counted(calendar.length, "event") + (calendarId ? " · Selected calendar" : " · Primary calendar"),
    calendar,
    items: [],
  };
}
