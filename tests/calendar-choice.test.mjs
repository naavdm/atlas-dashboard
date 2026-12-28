import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";

const { calendarIdentity, CalendarOffers, graphPage, listCalendarNames } = await moduleAt(
  "src/integrations/calendar-directory.ts",
);
const { cloudCalendar } = await moduleAt("src/integrations/cloud-calendar.ts");
const { agendaFor } = await moduleAt("src/studio/agenda.ts");
const { bookedSlots } = await moduleAt("src/studio/time-slots.ts");
const { connectionCommand } = await moduleAt("src/shared/connections.ts");

const google = "googleCalendar",
  outlook = "outlook";
const token = "QA-synthetic-access";
const googleId = "team+events#42@group.v.calendar.google.com";
const graphId = "AAeK_+QB-/42==";
const graphRoot = "https://graph.microsoft.com/v1.0/me/calendars";
const event = {
  id: "e",
  summary: "Standup",
  subject: "Standup",
  start: { dateTime: "2026-04-04T10:00:00Z" },
  end: { dateTime: "2026-04-04T10:30:00Z" },
};
function config(source = google, label = "Public label") {
  return { id: randomUUID(), source, enabled: true, minutes: 0, target: "", label };
}
const connect = (cfg, calendar) => ({ action: "connect", config: cfg, token, calendar });
const forbidden = /QA-synthetic-access|team\+events|AAeK_|unselected|private-title|not-visible/;
const googleRows = [
  { id: "personal@example.test", primary: true, accessRole: "owner", summary: "Main account" },
  { id: googleId, summary: "Team", summaryOverride: "QA Team", accessRole: "reader" },
  { id: googleId.toLowerCase(), summary: "Duplicate", accessRole: "reader" },
  { id: "extra@group.calendar.google.com", summary: "unselected", accessRole: "writer" },
  { id: "hidden@example.test", hidden: true, accessRole: "owner", summary: "not-visible" },
  { id: "removed@example.test", deleted: true, accessRole: "owner", summary: "not-visible" },
  { id: "restricted@example.test", accessRole: "freeBusyReader", summary: "not-visible" },
];
function synthetic(t, reply) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (raw, options) => {
    const u = new URL(raw);
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer " + token);
    calls.push(u);
    const data = reply(u, calls.length);
    return data instanceof Response ? data : Response.json(data);
  });
  return calls;
}
test("Google primary and selected calendars ignore declined invitations and preserve tentative conflicts without reading guest identities", async () => {
  for (const id of [undefined, googleId]) {
    const warnings = [];
    const data = await cloudCalendar({
      config: { source: google, target: id ? calendarIdentity(google, id) : "" },
      calendarId: id,
      warnings,
      get: async (raw) => {
        const url = new URL(raw);
        assert.equal(
          url.pathname,
          "/calendar/v3/calendars/" + (id ? encodeURIComponent(id) : "primary") + "/events",
        );
        assert.equal(url.searchParams.get("maxAttendees"), "1");
        const fields = url.searchParams.get("fields");
        assert.match(fields, /attendees\(self,responseStatus\)/);
        assert.doesNotMatch(fields, /email|displayName|description/);
        return {
          items: [
            { ...event, id: "declined", attendees: [{ self: true, responseStatus: "declined" }] },
            {
              ...event,
              id: "hold",
              attendees: [
                { self: false, responseStatus: "declined" },
                { self: true, responseStatus: "tentative" },
              ],
            },
            {
              ...event,
              id: "free",
              transparency: "transparent",
              attendees: [{ self: false, responseStatus: "declined" }],
            },
            { ...event, id: "unrelated", attendees: [{ responseStatus: "declined" }] },
          ],
        };
      },
    });
    assert.deepEqual(warnings, []);
    assert.equal(data.calendar.length, 3);
    const source = {
      config: { id: "synthetic", source: google, enabled: true, label: "Review", calendarColor: "amber" },
      data,
    };
    const agenda = () =>
      agendaFor("2026-04-04", ["events"], [], undefined, undefined, undefined, undefined, {
        sources: [source],
      });
    assert.equal(agenda().length, 3);
    assert(agenda().every((row) => row.color === "amber" && row.label.startsWith("Review")));
    const slots = bookedSlots(agenda());
    assert.equal(slots.length, 2);
    assert(slots.some((s) => s.title.includes("tentative")));
    source.config.calendarVisible = false;
    assert.deepEqual(agenda(), []);
    source.config.calendarVisible = true;
    source.config.enabled = false;
    assert.deepEqual(agenda(), []);
  }
});

test("Google calendar choice stays bound to its connection and grant, supports simultaneous calendars, reconnects and stays out of portable exports", async (t) => {
  const { root, send, companyId, restart } = await isolated(t);
  const primary = config(google, "Primary"),
    team = config();
  const calls = synthetic(t, (u) => {
    assert.equal(u.origin, "https://www.googleapis.com");
    if (u.pathname === "/calendar/v3/users/me/calendarList") {
      assert.equal(u.searchParams.get("minAccessRole"), "reader");
      if (!u.searchParams.get("pageToken"))
        return { items: googleRows.slice(0, 2), nextPageToken: "ab+c&key=value" };
      assert.equal(u.searchParams.get("pageToken"), "ab+c&key=value");
      assert.equal(u.searchParams.has("key"), false);
      return { items: googleRows.slice(2) };
    }
    assert(
      [
        "/calendar/v3/calendars/primary/events",
        "/calendar/v3/calendars/" + encodeURIComponent(googleId) + "/events",
      ].includes(u.pathname),
    );
    return { items: [{ ...event, summary: "private-title", visibility: "private" }] };
  });
  await send("connections", connect(primary));
  const cmd = { source: google, connection: team.id, token };
  const picks = await send("calendar-choices", cmd);
  assert.deepEqual(
    picks.entries.map((e) => e.name),
    ["QA Team", "unselected"],
  );
  assert(!picks.partial);
  assert.doesNotMatch(JSON.stringify(picks), /QA-synthetic-access|team\+events|not-visible/);
  const select = { choice: picks.entries[0].choice };
  await send("connections", connect(config(), select), 409);
  await send("connections", { ...connect(team, select), token: "different-token" }, 409);
  await send("connections", connect({ ...team, source: outlook }, select), 409);
  await send("connections", connect({ ...team, target: calendarIdentity(google, googleId) }), 400);
  const current = (await send("connections", connect(team, select))).sources;
  assert.equal(current.length, 2);
  assert.deepEqual(
    current.map((s) => s.error),
    [null, null],
  );
  assert.equal(current[1].config.target, calendarIdentity(google, googleId));
  assert.equal(current[1].data.calendar[0].title, "Private event");
  assert.doesNotMatch(JSON.stringify(current), forbidden);
  const disk = async () => readFile(join(root, companyId, "connections.json"), "utf8");
  assert(!(await disk()).includes(select.choice));
  assert.doesNotMatch(await disk(), /unselected|QA-synthetic-access|private-title|not-visible/);
  assert.doesNotMatch(JSON.stringify(await send("portable")), forbidden);
  await send("calendar-choices", cmd, 409);
  const duplicate = await send("calendar-choices", { ...cmd, connection: randomUUID() });
  assert.equal(duplicate.entries[0].connected, true);
  await send("connections", connect(config(), { googleId: googleId.toLowerCase() }), 409);
  await send("connections", connect(config()), 409);
  await send("connections", { action: "edit", config: { ...current[1].config, target: "" } }, 409);
  await send(
    "connections",
    connect(current[1].config, { googleId: "another@group.calendar.google.com" }),
    400,
  );
  const before = calls.length;
  const edited = { ...current[1].config, label: "Renamed", calendarColor: "rose" };
  await send("connections", { action: "edit", config: edited });
  const hidden = await send("connections", { action: "calendarVisibility", id: team.id, visible: false });
  assert.equal(hidden.sources[1].config.calendarVisible, false);
  assert.equal(hidden.sources[1].config.label, "Renamed");
  assert.equal(hidden.sources[1].config.calendarColor, "rose");
  assert.equal(calls.length, before);
  await restart();
  const sources = (await send("connections")).sources;
  assert.equal(sources[1].auth, "needed");
  assert.equal(sources[1].config.calendarVisible, false);
  assert(!sources[1].data);
  await send("connections", connect(sources[1].config));
  assert.equal(calls.at(-1).pathname, "/calendar/v3/calendars/" + encodeURIComponent(googleId) + "/events");
  await send("connections", { action: "remove", id: team.id });
  assert(!(await disk()).includes(googleId));
  await send("connections", connect(team, select), 409);
});

test("Explicit Google calendar IDs are event-only. A malformed ID, query or login address never becomes a path", async (t) => {
  const { send } = await isolated(t);
  const cfg = config();
  const calls = synthetic(t, () => ({ items: [] }));
  for (const value of [
    "primary",
    "example@example.test",
    "../",
    "group@group.calendar.google.com/events",
    "https://example.test/secret.ics",
    "q@example.test?token=x",
    "a%@group.calendar.google.com",
    "../a@group.calendar.google.com",
  ])
    await send("connections", connect(cfg, { googleId: value }), 400);
  await send("connections", connect(config(outlook), { googleId }), 400);
  await send("connections", connect(config("todoist"), { googleId }), 400);
  assert(!connectionCommand.safeParse(connect({ ...config("todoist"), calendarVisible: false })).success);
  assert(!connectionCommand.safeParse(connect(cfg, { googleId, choice: randomUUID() })).success);
  assert.equal(calls.length, 0);
  const source = (await send("connections", connect(cfg, { googleId }))).sources[0];
  assert.equal(source.error, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, "/calendar/v3/calendars/" + encodeURIComponent(googleId) + "/events");
  assert.doesNotMatch(JSON.stringify(source), forbidden);
});

test("Outlook list and calendar pagination follow only the original Graph endpoint with the exact selected opaque ID", async (t) => {
  const { send } = await isolated(t);
  const cfg = config(outlook);
  const suffix = "/" + encodeURIComponent(graphId) + "/calendarView";
  const calls = synthetic(t, (url) => {
    assert.equal(url.origin, "https://graph.microsoft.com");
    if (url.pathname === "/v1.0/me/calendars") {
      if (!url.searchParams.has("$skiptoken"))
        return {
          value: [{ id: "primary", name: "Default", isDefaultCalendar: true }],
          ["@odata.nextLink"]: graphRoot + "?$skiptoken=more",
        };
      return {
        value: [
          { id: graphId, name: "Team", isDefaultCalendar: false },
          { id: "../bad", name: "Invalid", isDefaultCalendar: false },
          { id: "unsigned", name: "Unknown" },
        ],
      };
    }
    assert.equal(url.pathname, "/v1.0/me/calendars" + suffix);
    if (url.searchParams.has("$skiptoken")) return { value: [event, { ...event, id: "next" }] };
    return { value: [event], ["@odata.nextLink"]: graphRoot + suffix + "?$skiptoken=next" };
  });
  const result = await send("calendar-choices", { source: outlook, connection: cfg.id, token });
  assert(result.partial);
  assert.deepEqual(
    result.entries.map((e) => e.name),
    ["Team"],
  );
  assert.doesNotMatch(JSON.stringify(result), forbidden);
  const saved = (await send("connections", connect(cfg, { choice: result.entries[0].choice }))).sources[0];
  assert(!saved.error);
  assert.equal(calls.length, 4);
  assert.equal(saved.data.calendar.length, 2);
  assert.doesNotMatch(JSON.stringify(saved), forbidden);
  const first = new URL(graphRoot + suffix);
  for (const link of [
    "https://other.invalid/" + first.pathname,
    "https://user@graph.microsoft.com" + first.pathname,
    first.href + "#fragment",
    first.href + "?$expand=calendarPermissions",
    first.href + "?$SeLeCt=id,body,attendees",
    first.href + "?access_token=invalid",
    first.href.replace("AAeK", "aaek"),
    graphRoot + "/other/calendarView",
    graphRoot,
    graphRoot + "/../messages",
    "not-a-url",
  ])
    assert.throws(() => graphPage(link, first), /pagination/);
  assert.equal(
    graphPage(first.href.replace("/calendarView", "/calendarview") + "?$skiptoken=n", first),
    first.href + "?$skiptoken=n",
  );
  for (const calendarId of [undefined, graphId + "A", "../secret", ""])
    await assert.rejects(
      cloudCalendar({ config: saved.config, calendarId, warnings: [], get: () => assert.fail() }),
      /selection unavailable/,
    );
});

test("Provider directory is bounded, rejects bad continuations and cancels in-flight offers on workspace shutdown", async (t) => {
  let pages = 0;
  const result = await listCalendarNames(google, async () => {
    pages++;
    return {
      items: Array.from({ length: 100 }, (_, i) => ({
        id: pages + "-" + i + "@example.test",
        summary: "Calendar " + i,
        accessRole: "reader",
      })),
      nextPageToken: "more-" + pages,
    };
  });
  assert.equal(pages, 3);
  assert.equal(result.rows.length, 250);
  assert(result.partial);
  await assert.rejects(
    listCalendarNames(google, async () => ({ items: [], nextPageToken: {} })),
    /pagination/,
  );
  await assert.rejects(
    listCalendarNames(google, async () => ({ items: [], nextPageToken: "same" })),
    /repeated/,
  );
  await assert.rejects(
    listCalendarNames(outlook, async () => ({ value: [], ["@odata.nextLink"]: "https://other.invalid/me" })),
    /pagination/,
  );
  const offers = new CalendarOffers(),
    cmd = { source: google, connection: randomUUID(), token };
  const data = { rows: [{ name: "Team", id: googleId }], partial: false };
  const first = await offers.list(cmd, new Set(), async () => data);
  assert.equal(offers.resolve(cmd, first.entries[0].choice), googleId);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  now += 9 * 60_000;
  assert.throws(() => offers.resolve(cmd, first.entries[0].choice), /expired/);
  let done;
  const listing = offers.list(cmd, new Set(), () => new Promise((r) => (done = r)));
  await assert.rejects(
    offers.list(cmd, new Set(), async () => data),
    /already running/,
  );
  offers.clear();
  done(data);
  await assert.rejects(listing, /canceled/);
});

test("No calendar discovery in preview or without an authenticated workspace, no private diagnostics on denial", async (t) => {
  const { send } = await isolated(t);
  const cfg = config(google),
    cmd = { source: google, connection: cfg.id, token };
  const calls = synthetic(t, () => Response.json({ error: "private-title" }, { status: 403 }));
  await send("calendar-choices", { ...cmd, source: "googleDrive" }, 400);
  await send("calendar-choices", { ...cmd, token: "" }, 400);
  await send("calendar-choices", { ...cmd, grant: randomUUID() }, 400);
  await send("calendar-choices", { ...cmd, calendarId: googleId }, 400);
  await send("/api/workspace/atlas/owner/calendar-choices/" + randomUUID(), cmd, 404);
  assert.equal(calls.length, 0);
  const error = await send("calendar-choices", cmd, 400);
  assert.doesNotMatch(JSON.stringify(error), forbidden);
  assert.equal(calls.length, 1);
  const old = process.env.ATLAS_PREVIEW;
  try {
    process.env.ATLAS_PREVIEW = "1";
    await send("calendar-choices", cmd, 403);
    await send("connections", connect(cfg, { googleId }), 403);
    assert.equal(calls.length, 1);
  } finally {
    if (old === undefined) delete process.env.ATLAS_PREVIEW;
    else process.env.ATLAS_PREVIEW = old;
  }
});

test("Calendar list throttling respects the provider cooldown even in another dialog", async (t) => {
  const { send } = await isolated(t);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const calls = synthetic(t, (_, n) =>
    n === 1
      ? Response.json({ error: "private-title" }, { status: 429, headers: { "Retry-After": "30" } })
      : { items: [] },
  );
  const cmd = () => ({ source: google, connection: randomUUID(), token });
  assert.doesNotMatch(JSON.stringify(await send("calendar-choices", cmd(), 429)), forbidden);
  await send("calendar-choices", cmd(), 429);
  assert.equal(calls.length, 1);
  now += 31000;
  assert.deepEqual((await send("calendar-choices", cmd())).entries, []);
  assert.equal(calls.length, 2);
});
