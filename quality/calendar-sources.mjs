import assert from "node:assert/strict";
let google = 0;
const when = new Date();
const date = (day) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(new Date(+when + day * 86400000));
globalThis.fetch = async (url, options) => {
  assert.equal(options.method, "GET");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers.Authorization, "Bearer QA_delegated");
  const { hostname, pathname } = new URL(url);
  if (hostname === "www.googleapis.com" && pathname.endsWith("/primary/events")) {
    if (++google === 2) return new Response(null, { status: 401 });
    return Response.json({
      items: [
        {
          id: "g1",
          status: "confirmed",
          summary: "Beta checkpoint",
          location: "Developer room",
          start: { date: date(0) },
          end: { date: date(1) },
        },
      ],
    });
  }
  if (hostname === "graph.microsoft.com" && pathname.endsWith("/me/calendar/calendarView")) {
    const time = (hours) => ({ dateTime: date(0) + "T" + hours + ":00:00.0000000", timeZone: "UTC" });
    return Response.json({
      value: [
        {
          id: "m1",
          subject: "Private agenda item",
          sensitivity: "confidential",
          isAllDay: false,
          start: time("10"),
          end: time("11"),
          location: { displayName: "Secret location" },
        },
      ],
    });
  }
  throw Error("Unexpected endpoint");
};
