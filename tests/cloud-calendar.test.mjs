import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { eventFrom, cloudCalendar } = await moduleAt("src/integrations/cloud-calendar.ts");
const { agendaFor } = await moduleAt("src/studio/agenda.ts");
const timed = {
  id: "e1",
  summary: "Check the preview",
  start: { dateTime: "2026-02-26T14:00:00+02:00" },
  end: { dateTime: "2026-02-26T17:00:00+02:00" },
};
const allDay = { id: "d1", summary: "All day", start: { date: "2026-02-25" }, end: { date: "2026-02-27" } };
const daily = (dateTime) => ({ timeZone: "UTC", dateTime });
test("Outlook UTC responses retain source all-day dates after a daylight change", () => {
  const event = eventFrom(
    {
      isAllDay: true,
      subject: "Travel",
      originalStartTimeZone: "W. Europe Standard Time",
      start: daily("2026-03-28T23:00:00.0000000"),
      end: daily("2026-03-29T22:00:00.0000000"),
    },
    true,
  );
  assert.equal(event.start, Date.parse("2026-03-29"));
  assert.equal(event.end - event.start, 86400000);
  assert.equal(eventFrom({ ...timed, isAllDay: true, originalStartTimeZone: "unsupported" }, true), null);
  assert.equal(
    eventFrom({ start: daily("2026-03-01T04:30:00"), end: daily("2026-03-01T05:30:00") }, true).start,
    Date.parse("2026-03-01T04:30:00Z"),
  );
  assert.equal(eventFrom({ ...allDay, start: { date: "2026-02-30" } }, false), null);
});
test("Google primary calendar expands recurring events, deduplicates pages, removes private fields and honors the exclusive end date", async () => {
  const requests = [];
  const data = await cloudCalendar({
    warnings: [],
    config: { source: "googleCalendar" },
    get: async (u) => {
      const url = new URL(u);
      requests.push(url);
      if (requests.length === 1)
        return { items: [allDay, { id: "c", status: "cancelled" }, timed], nextPageToken: "ab+c&key=value" };
      return {
        items: [
          timed,
          {
            ...timed,
            id: "e2",
            visibility: "private",
            summary: "sensitive",
            location: "sensitive",
            attendees: ["sensitive"],
            description: "sensitive",
          },
        ],
      };
    },
  });
  const first = requests[0];
  assert.equal(first.host, "www.googleapis.com");
  assert.equal(first.pathname, "/calendar/v3/calendars/primary/events");
  assert.equal(first.searchParams.get("singleEvents"), "true");
  assert(!first.searchParams.get("fields").includes("description"));
  assert.equal(requests[1].searchParams.get("pageToken"), "ab+c&key=value");
  assert.equal(requests[1].searchParams.has("key"), false);
  assert.equal(data.calendar.length, 3);
  assert.equal(data.calendar[1].start, Date.parse("2026-02-26T12:00Z"));
  assert.equal(data.calendar[2].title, "Private event");
  assert.doesNotMatch(JSON.stringify(data), /sensitive/);
  const source = { config: { id: "q", enabled: true, source: "googleCalendar", label: "Team" }, data };
  const agenda = (day, layers = ["events"]) =>
    agendaFor(day, layers, [], undefined, undefined, undefined, undefined, { sources: [source] });
  assert.equal(agenda("2026-02-25").length, 1);
  assert.equal(agenda("2026-02-26").filter((e) => e.event.allDay).length, 1);
  assert(!agenda("2026-02-27").some((e) => e.event.allDay));
  assert.equal(agenda("2026-02-26", []).length, 0);
  source.config.enabled = false;
  assert.equal(agenda("2026-02-26").length, 0);
});
test("Microsoft Graph uses a bounded primary calendar view and rejects an unexpected pagination host or path", async () => {
  const config = { source: "outlook" };
  const calls = [];
  const res = await cloudCalendar({
    config,
    warnings: [],
    get: async (u) => {
      calls.push(u);
      const event = {
        id: "1",
        subject: "private title",
        location: { displayName: "private location" },
        sensitivity: "confidential",
        start: daily("2026-04-04T08:30:00"),
        end: daily("2026-04-04T09:30:00"),
      };
      return calls.length === 1
        ? {
            value: [event],
            ["@odata.nextLink"]: "https://graph.microsoft.com/v1.0/me/calendar/calendarView?$skiptoken=abc",
          }
        : { value: [event, { id: "2", isCancelled: true }] };
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[0]).searchParams.get("$select").includes("body"), false);
  assert.equal(res.calendar.length, 1);
  assert.equal(res.calendar[0].title, "Private event");
  assert.doesNotMatch(JSON.stringify(res), /private title|private location/);
  for (const target of [
    "https://example.org/v1.0/me/calendar/calendarView",
    "https://graph.microsoft.com/v1.0/me/messages",
  ]) {
    let n = 0;
    await assert.rejects(
      cloudCalendar({
        config,
        warnings: [],
        get: async () => {
          n++;
          return { value: [], ["@odata.nextLink"]: target };
        },
      }),
      /pagination/,
    );
    assert.equal(n, 1);
  }
  await assert.rejects(
    cloudCalendar({ config, warnings: [], get: async () => ({ value: [{ id: "bad" }] }) }),
    /dates/,
  );
});

test("Only provider-declared free events release a time slot and declined meetings on both providers are omitted", async () => {
  for (const ms of [false, true]) {
    const source = ms ? "outlook" : "googleCalendar";
    const seen = [];
    const result = await cloudCalendar({
      config: { source },
      warnings: [],
      get: async (raw) => {
        seen.push(new URL(raw));
        return ms
          ? {
              value: [
                { ...timed, id: "a", subject: "Available", showAs: "free" },
                {
                  ...timed,
                  id: "b",
                  subject: "Tentative",
                  showAs: "tentative",
                  sensitivity: "private",
                  location: { displayName: "secret" },
                },
                { ...timed, id: "c", subject: "Excluded", responseStatus: { response: "declined" } },
                { ...timed, id: "d", subject: "Blocked", showAs: "workingElsewhere" },
              ],
            }
          : {
              items: [
                { ...timed, id: "a", summary: "Available", transparency: "transparent", status: "tentative" },
                {
                  ...timed,
                  id: "b",
                  summary: "Tentative",
                  status: "tentative",
                  visibility: "private",
                  location: "secret",
                },
                { ...timed, id: "c", summary: "Excluded", status: "cancelled" },
                { ...timed, id: "d", summary: "Blocked", transparency: "opaque" },
                {
                  ...timed,
                  id: "e",
                  summary: "Excluded",
                  attendees: [{ self: true, responseStatus: "declined" }],
                },
              ],
            };
      },
    });
    const fields = seen[0].searchParams.get(ms ? "$select" : "fields");
    if (!ms) {
      assert.equal(seen[0].searchParams.get("maxAttendees"), "1");
      assert(fields.includes("attendees(self,responseStatus)"));
    }
    const projection = ms ? fields : fields.replace("attendees(self,responseStatus)", "");
    assert.doesNotMatch(projection, /attendees|body|description|email|displayName|organizer/);
    assert(fields.includes(ms ? "showAs" : "transparency"));
    assert.deepEqual(
      result.calendar.map((e) => [e.title, !!e.free, !!e.tentative]),
      [
        ["Available", true, false],
        ["Private event", false, true],
        ["Blocked", false, false],
      ],
    );
    assert.doesNotMatch(JSON.stringify(result), /Tentative|secret|Excluded/);
  }
  assert.equal(
    eventFrom({ ...timed, responseStatus: { response: "tentativelyAccepted" } }, true).tentative,
    true,
  );
  assert.equal(eventFrom({ ...timed, start: { dateTime: "2026-02-31T12:00Z" } }, false), null);
  const empty = await cloudCalendar({
    config: { source: "outlook" },
    warnings: [],
    get: async () => ({ value: [{ ...timed, responseStatus: { response: "declined" } }] }),
  });
  assert.deepEqual(empty.calendar, []);
});
