import test from "node:test";
import assert from "node:assert/strict";
import { expandCalendar } from "../dist/calendar-worker.mjs";
import { moduleAt } from "./modules.mjs";
const { startClock, agendaFor, bookedSlots, fits, findSlots, exportCalendar, calendarCoverage } =
  await moduleAt("tests/calendar-context.ts");
const date = "2026-03-26",
  now = Date.parse(date);
const items = [
  {
    day: date,
    row: { id: "a", title: "Coaching", kind: "events", label: "Team", time: "09:00", end: "10:00" },
  },
];
const agenda = (d, events) => agendaFor(d, ["events"], [{ id: "cal", name: "Team", visible: true, events }]);
test("exported appointments survive a server in another zone, with local clock export by choice", async () => {
  startClock("America/New_York");
  const fixed = await exportCalendar("team", items, false);
  const local = await exportCalendar("team", items, false, true);
  assert.match(fixed, /DTSTART:20260326T130000Z/);
  assert.match(local, /DTSTART:20260326T090000\r/);
  const zoned = expandCalendar(fixed, now),
    floating = expandCalendar(local, now);
  assert.equal(floating[0].floating, true);
  for (const events of [zoned, floating]) {
    const rows = agenda(date, events);
    assert.equal(rows[0].time, "09:00");
    assert.equal(rows[0].end, "10:00");
    assert.deepEqual(findSlots(date, bookedSlots(rows), 60, 9, 10, now), []);
  }
  startClock("Asia/Tokyo");
  assert.equal(agenda(date, zoned)[0].time, "22:00");
  assert.equal(agenda(date, floating)[0].time, "09:00");
});
test("daylight saving transitions reserve both portions and avoid suggesting ambiguous or nonexistent times", async () => {
  startClock("Europe/Amsterdam");
  const day = "2026-10-25";
  const [row] = agenda(day, [
    { start: Date.parse(day + "T00:15:00Z"), end: Date.parse(day + "T01:15:00Z"), title: "Crossing" },
  ]);
  const busy = bookedSlots([row]);
  assert.deepEqual(
    busy.map((b) => [b.start, b.end]),
    [
      [120, 135],
      [135, 180],
    ],
  );
  assert.deepEqual(findSlots(day, busy, 30, 2, 3, now), []);
  assert.deepEqual(findSlots(day, [], 30, 2, 3, now), []);
  assert.equal(fits({ day, from: "01:45", until: "03:15" }), false);
  assert.equal(fits({ day, from: "02:30", until: "02:55" }), false);
  assert.equal(fits({ day, from: "03:00", until: "03:20" }), true);
  assert.equal(fits({ day: "2026-03-29", from: "01:45", until: "03:15" }), false);
  assert.deepEqual(findSlots("2026-03-29", [], 20, 2, 3, now), []);
  await assert.rejects(
    exportCalendar("test", [{ day, row: { ...items[0].row, time: "02:00", end: "02:30" } }], false),
    /repeated/,
  );
  const d = "2026-12-01",
    raw = agenda(d, [
      { start: Date.parse(d + "T16:01:47Z"), end: Date.parse(d + "T16:30:01Z"), title: "Late" },
    ]);
  assert.deepEqual(
    bookedSlots(raw).map((b) => [b.start, b.end]),
    [[17 * 60 + 1, 17 * 60 + 31]],
  );
  startClock("Australia/Lord_Howe");
  assert.equal(fits({ day: "2026-04-05", from: "01:35", until: "01:45" }), false);
});
test("a full covered day needs a successful, fresh, complete source and respects visibility", () => {
  startClock("Europe/Amsterdam");
  const feed = { name: "Export", provider: "file", visible: true, importedAt: now, refreshed: now, id: "f" };
  const s = {
    config: { id: "s", enabled: true, source: "outlook", label: "Work", minutes: 15 },
    auth: "ready",
    data: { warnings: [], calendar: [] },
    updated: now,
  };
  assert.deepEqual(calendarCoverage(date, [feed], [s], now), []);
  const weekOld = { ...feed, importedAt: now - 7 * 86400000 };
  assert.deepEqual(calendarCoverage(date, [weekOld], [], now), [
    { id: "f", name: "Export", why: "older file snapshot", at: weekOld.importedAt },
  ]);
  assert.equal(
    calendarCoverage(date, [{ ...feed, importedAt: null }], [], now)[0].why,
    "file import date unknown",
  );
  assert.equal(calendarCoverage("2026-06-02", [feed], [s], now).length, 2);
  assert.equal(calendarCoverage("2026-03-18", [], [s], now)[0].why, "outside the synced dates");
  assert.equal(
    calendarCoverage(date, [{ ...feed, failed: true }], [{ ...s, error: "offline" }], now).length,
    2,
  );
  assert.equal(calendarCoverage(date, [feed], [s], now + 90000000, "manual").length, 2);
  assert.equal(
    calendarCoverage(date, [], [{ ...s, data: { warnings: ["truncated"], calendar: [] } }], now)[0].why,
    "partial results",
  );
  assert.deepEqual(
    calendarCoverage(
      "2026-06-02",
      [{ ...feed, visible: false }],
      [{ ...s, config: { ...s.config, calendarVisible: false } }],
      now,
    ),
    [],
  );
});
