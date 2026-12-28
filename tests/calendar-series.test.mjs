import test from "node:test";
import assert from "node:assert/strict";
import { expandCalendar } from "../dist/calendar-worker.mjs";
import { moduleAt } from "./modules.mjs";

const { startClock, agendaFor, bookedSlots, findSlots, calendarCoverage } =
  await moduleAt("tests/calendar-context.ts");
startClock("Europe/Amsterdam");

const march = Date.parse("2026-03-26T01:00Z");
const october = Date.parse("2026-10-23T01:00Z");
const embedded = [
  "BEGIN:VTIMEZONE",
  "TZID:Europe/Amsterdam",
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:+0100",
  "TZOFFSETTO:+0200",
  "TZNAME:CEST",
  "DTSTART:19700329T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0200",
  "TZOFFSETTO:+0100",
  "TZNAME:CET",
  "DTSTART:19701025T030000",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
];
function expand(events, withZone = false, now = march) {
  const text = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Synthetic//EN",
    ...(withZone ? embedded : []),
    ...events.flatMap((lines) => [
      "BEGIN:VEVENT",
      "UID:series",
      "DTSTAMP:20251218T170000Z",
      ...lines,
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ].join("\r\n");
  return expandCalendar(text, now);
}
const series = [
  "DTSTART;TZID=Europe/Amsterdam:20260327T090000",
  "DTEND;TZID=Europe/Amsterdam:20260327T093000",
  "RRULE:FREQ=DAILY;COUNT=4",
];
const until = [...series.slice(0, 2), "RRULE:FREQ=DAILY;UNTIL=20260329T070000Z"];
const moved = [
  "RECURRENCE-ID;RANGE=THISANDFUTURE;TZID=Europe/Amsterdam:20260328T090000",
  "DTSTART;TZID=Europe/Amsterdam:20260328T170000",
  "DURATION:PT30M",
];
const stamp = (event) => new Date(event.start).toISOString().slice(5, 16);
const minutes = (event) => (event.end - event.start) / 60000;

function available(events, day, from, until) {
  const source = {
    id: "team",
    name: "Team",
    provider: "file",
    visible: true,
    importedAt: march,
    checked: march,
    refreshed: march,
    events,
  };
  const hidden = {
    ...source,
    id: "hidden",
    visible: false,
    failed: true,
    events: [{ title: "Hidden", start: Date.parse(day), end: Date.parse(day) + 86400000, allDay: true }],
  };
  const feeds = [source, hidden];
  const rows = agendaFor(day, ["events"], feeds);
  assert.deepEqual(calendarCoverage(day, feeds, [], march), []);
  return findSlots(day, bookedSlots(rows), 30, from, until, march).map((slot) => slot.from);
}

test("UTC bounds and exclusions protect exactly the occupied slots, with or without embedded zones", () => {
  for (const zone of [false, true]) {
    const rows = expand([[...until, "EXDATE:20260328T080000Z"]], zone);
    assert.deepEqual(rows.map(stamp), ["03-27T08:00", "03-29T07:00"]);
    assert.deepEqual(available(rows, "2026-03-28", 9, 10), ["09:00", "09:30"]);
    assert.deepEqual(available(rows, "2026-03-29", 9, 10), ["09:30"]);
  }
  const windows = until.map((line) => line.replace("Europe/Amsterdam", "W. Europe Standard Time"));
  assert.deepEqual(expand([windows]).map(stamp), ["03-27T08:00", "03-28T08:00", "03-29T07:00"]);
  const pacific = expand([
    ["DTSTART;TZID=America/Los_Angeles:20260327T090000", "RRULE:FREQ=DAILY;UNTIL=20260329T155959Z"],
  ]);
  assert.deepEqual(pacific.map(stamp), ["03-27T16:00", "03-28T16:00"]);
});

test("elapsed hours, nominal days and recurring explicit ends differ across clock changes", () => {
  for (const zone of [false, true]) {
    const twoHours = expand([["DTSTART;TZID=Europe/Amsterdam:20260329T013000", "DURATION:PT2H"]], zone);
    assert.deepEqual(twoHours.map(minutes), [120]);
    assert.deepEqual(available(twoHours, "2026-03-29", 3, 5), ["04:30"]);
    const fallback = expand(
      [["DTSTART;TZID=Europe/Amsterdam:20261025T013000", "DURATION:PT2H"]],
      zone,
      october,
    );
    assert.deepEqual(fallback.map(minutes), [120]);
    const durations = ["P1D", "PT24H", "P1DT2H"].map((duration) =>
      minutes(expand([["DTSTART;TZID=Europe/Amsterdam:20260328T090000", "DURATION:" + duration]], zone)[0]),
    );
    assert.deepEqual(durations, [23 * 60, 24 * 60, 25 * 60]);
    const explicit = expand(
      [
        [
          "DTSTART;TZID=Europe/Amsterdam:20260329T013000",
          "DTEND;TZID=Europe/Amsterdam:20260329T033000",
          "RRULE:FREQ=DAILY;COUNT=2",
        ],
      ],
      zone,
    );
    assert.deepEqual(explicit.map(minutes), [60, 60]);
    const utcEnd = expand([[series[0], "DTEND:20260327T083000Z", series[2]]], zone);
    assert.deepEqual(utcEnd.map(minutes), [30, 30, 30, 30]);
  }
});

test("omit generated gap times without consuming COUNT and use the earlier repeated hour", () => {
  for (const zone of [false, true]) {
    const spring = expand(
      [["DTSTART;TZID=Europe/Amsterdam:20260328T023000", "RRULE:FREQ=DAILY;COUNT=2"]],
      zone,
    );
    assert.deepEqual(spring.map(stamp), ["03-28T01:30", "03-30T00:30"]);
    const explicit = expand([["DTSTART;TZID=Europe/Amsterdam:20260329T023000"]], zone);
    assert.deepEqual(explicit.map(stamp), ["03-29T01:30"]);
    const first = expand(
      [["DTSTART;TZID=Europe/Amsterdam:20260329T023000", "RRULE:FREQ=DAILY;COUNT=2"]],
      zone,
    );
    assert.deepEqual(first.map(stamp), ["03-29T01:30", "03-30T00:30"]);
    const fall = expand(
      [["DTSTART;TZID=Europe/Amsterdam:20261024T023000", "RRULE:FREQ=DAILY;COUNT=3"]],
      zone,
      october,
    );
    assert.deepEqual(fall.map(stamp), ["10-24T00:30", "10-25T00:30", "10-26T01:30"]);
  }
});

test("a gap before the snapshot window does not shorten a counted series", () => {
  for (const zone of [false, true]) {
    const past = expand(
      [["DTSTART;TZID=Europe/Amsterdam:20260327T023000", "RRULE:FREQ=DAILY;COUNT=7"]],
      zone,
      Date.parse("2026-04-05T00:00Z"),
    );
    assert.deepEqual(past.map(stamp), ["04-03T00:30"]);
  }
});

test("specific period lengths, duplicate starts and multiple exclusions form one occurrence set", () => {
  const rows = expand([
    [
      ...series,
      "EXDATE:20260327T080000Z,20260330T070000Z",
      "RDATE:20260328T080000Z,20260329T070000Z,20260330T070000Z",
      "RDATE;VALUE=PERIOD:20260328T080000Z/PT90M,20260331T070000Z/20260331T074500Z",
    ],
  ]);
  assert.deepEqual(rows.map(stamp), ["03-28T08:00", "03-29T07:00", "03-31T07:00"]);
  assert.deepEqual(rows.map(minutes), [90, 30, 45]);
  assert.deepEqual(available(rows, "2026-03-28", 9, 11), ["10:30"]);
});

test("a future range keeps local time through DST, moves subsequent bookings and protects private details", () => {
  for (const zone of [false, true]) {
    const rows = expand(
      [
        [...moved, "SUMMARY:Exception", "LOCATION:Office"],
        [...series, "CLASS:PRIVATE", "STATUS:TENTATIVE"],
      ],
      zone,
    );
    assert.deepEqual(rows.map(stamp), ["03-27T08:00", "03-28T16:00", "03-29T15:00", "03-30T15:00"]);
    assert.ok(
      rows.every((event) => event.tentative && event.title === "Private event" && event.location === ""),
    );
    assert.deepEqual(available(rows, "2026-03-30", 17, 18), ["17:30"]);
    assert.deepEqual(available(rows, "2026-03-30", 9, 10), ["09:00", "09:30"]);
    const free = expand([series, [...moved, "TRANSP:TRANSPARENT"]], zone);
    assert.deepEqual(available(free, "2026-03-30", 17, 18), ["17:00", "17:30"]);
  }
});

test("future ranges respect new durations, independent exceptions and later series cancellation", () => {
  const rows = expand([
    [...series.slice(0, 2), "RRULE:FREQ=DAILY;COUNT=8"],
    [...moved.slice(0, 2), "DURATION:PT1H"],
    ["RECURRENCE-ID:20260329T070000Z", "DTSTART:20260329T190000Z", "DURATION:PT15M"],
    ["RECURRENCE-ID;RANGE=THISANDFUTURE;TZID=Europe/Amsterdam:20260331T090000", "STATUS:CANCELLED"],
  ]);
  assert.deepEqual(rows.map(stamp), ["03-27T08:00", "03-28T16:00", "03-29T19:00", "03-30T15:00"]);
  assert.deepEqual(rows.map(minutes), [30, 60, 15, 60]);
});

test("a shift back into the import window keeps occurrences with later original IDs", () => {
  const rows = expand([
    ["DTSTART:20260430T100000Z", "RRULE:FREQ=DAILY;COUNT=4"],
    ["RECURRENCE-ID;RANGE=THISANDFUTURE:20260430T100000Z", "DTSTART:20260426T100000Z", "DURATION:PT30M"],
  ]);
  assert.deepEqual(rows.map(stamp), ["04-26T10:00", "04-27T10:00", "04-28T10:00", "04-29T10:00"]);
});

test("archive filtering retains long events and dates on the edge of the source window", () => {
  const first = "DTSTART;TZID=America/Los_Angeles:20260301T090000";
  assert.equal(expand([[first, "DTEND;TZID=America/Los_Angeles:20260328T100000"]]).length, 1);
  assert.equal(expand([[first, "DURATION:P4W"]]).length, 1);
  assert.equal(expand([[first, "DURATION:P1W"]]).length, 0);
  const edge = expand([["DTSTART;TZID=Pacific/Auckland:20260430T120000", "DURATION:PT1H"]]);
  assert.deepEqual(edge.map(stamp), ["04-30T00:00"]);
  const dates = expand([
    ["DTSTART;VALUE=DATE:20260326", "RRULE:FREQ=DAILY;UNTIL=20260329", "EXDATE;VALUE=DATE:20260328"],
  ]);
  assert.deepEqual(dates.map(stamp), ["03-26T00:00", "03-27T00:00", "03-29T00:00"]);
  assert.ok(dates.every((event) => event.allDay && minutes(event) === 1440));
});

test("ambiguous changes are rejected as a unit rather than silently dropping a booking", () => {
  assert.throws(() => expand([series, moved, moved]));
  assert.throws(() => expand([series, [...series, "CLASS:PRIVATE"], moved]));
  assert.throws(() => expand([[...series, "EXDATE:20260328T090000"]]));
  assert.throws(() => expand([[...series, "RDATE;VALUE=DATE:20260328"]]));
  assert.throws(() => expand([["DTSTART;VALUE=DATE:20260328", "DURATION:PT1H"]]));
  assert.throws(() => expand([[series[0], "RRULE:FREQ=DAILY;UNTIL=20260329T090000"]]));
  assert.throws(() => expand([series, [moved[0], "DTSTART:20260328T160000Z"]]));
  assert.throws(() => expand([series, [...moved, "RRULE:FREQ=WEEKLY"]]));
  assert.throws(() => expand([[...series, "DURATION:PT2H"]]));
});
