import assert from "node:assert/strict";
const team = "team+events#42@group.v.calendar.google.com";
const googleList = "https://www.googleapis.com/auth/calendar.calendarlist.readonly";
const googleRead = "https://www.googleapis.com/auth/calendar.events.readonly";
const outlookId = "AAeK_+QB-/42==";
const today = Date.now();
const date = (n) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(today + n * 86400000);
globalThis.fetch = async (raw, options) => {
  const u = new URL(raw);
  assert.equal(options.redirect, "error");
  if (u.host === "oauth2.googleapis.com") {
    assert.equal(u.pathname, "/token");
    assert.equal(options.method, "POST");
    const fields = new URLSearchParams(options.body);
    assert.equal(fields.get("code"), "test-only-approve");
    return Response.json({
      access_token: "fixture-directory",
      refresh_token: "fixture-renew",
      scope: googleList + " " + googleRead,
      expires_in: 3600,
      token_type: "Bearer",
    });
  }
  assert.equal(options.method, "GET");
  const auth = options.headers.Authorization;
  if (u.host === "www.googleapis.com") {
    if (u.pathname === "/calendar/v3/users/me/calendarList") {
      if (auth === "Bearer fixture-denied")
        return Response.json({ error: "unfiltered-remote-error" }, { status: 403 });
      assert.equal(auth, "Bearer fixture-directory");
      const items = Array.from({ length: 10 }, (_, i) => ({
        id: "calendar-" + i + "@group.calendar.google.com",
        accessRole: "reader",
        summary: i === 9 ? "LongText".repeat(12) : "Calendar " + (i + 1),
      }));
      items.unshift(
        { id: team, accessRole: "owner", summary: "Team sprints" },
        { id: "primary@example.test", primary: true, accessRole: "owner", summary: "Default account" },
      );
      return Response.json({ items });
    }
    const selected = u.pathname === "/calendar/v3/calendars/" + encodeURIComponent(team) + "/events";
    if (selected) assert.equal(auth, "Bearer fixture-directory");
    else {
      assert.equal(u.pathname, "/calendar/v3/calendars/primary/events");
      assert.equal(auth, "Bearer fixture-primary");
    }
    const event = {
      id: "event",
      start: { date: date(0) },
      end: { date: date(1) },
      summary: selected ? "Team release" : "Deployment window",
    };
    assert.equal(u.searchParams.get("maxAttendees"), "1");
    return Response.json({
      items: [
        event,
        {
          ...event,
          id: "decline",
          summary: "Missing RSVP filter",
          attendees: [{ self: true, responseStatus: "declined" }],
        },
      ],
    });
  }
  assert.equal(u.host, "graph.microsoft.com");
  assert.equal(auth, "Bearer fixture-outlook");
  if (u.pathname === "/v1.0/me/calendars") {
    return Response.json({
      value: [
        { id: "primary", name: "Default Outlook", isDefaultCalendar: true },
        { id: outlookId, name: "Workshop", isDefaultCalendar: false },
      ],
    });
  }
  assert.equal(u.pathname, "/v1.0/me/calendars/" + encodeURIComponent(outlookId) + "/calendarView");
  return Response.json({
    value: [
      {
        id: "event",
        subject: "Private workshop",
        isAllDay: true,
        start: { dateTime: date(0) + "T00:00:00Z" },
        end: { dateTime: date(1) + "T00:00:00Z" },
      },
    ],
  });
};
