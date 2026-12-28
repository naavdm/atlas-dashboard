import assert from "node:assert/strict";
import test from "node:test";
import { expandCalendar } from "../dist/calendar-worker.mjs";
import { moduleAt } from "./modules.mjs";

const { agendaFor, agendaTime, scheduled } = await moduleAt("src/studio/agenda.ts");
const { exportCalendar } = await moduleAt("src/studio/ical.ts");
const day = "2026-03-26";
test("calendar dates honor weekday, month end and alternating intervals", () => {
  assert.equal(scheduled("2026-01-31", "2026-02-28", { unit: "month", day: 31, every: 1 }), true);
  assert.equal(scheduled("2026-03-23", "2026-03-30", { unit: "week", weekdays: [0, 2], every: 2 }), false);
  assert.equal(scheduled("2026-03-23", "2026-04-08", { unit: "week", weekdays: [0, 2], every: 2 }), true);
  const rows = agendaFor(day, ["projects", "tasks"], [], {
    projects: [
      { name: "Studio~2", target: day, release: "Beta", milestones: [{ title: "Ready", date: day }] },
    ],
    items: [{ id: "old", completedAt: "2026-03-23T12:15:00Z", dueDate: day, title: "Done" }],
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].project, "Studio~2");
});
test("local ICS export round-trips text and dates with stable IDs and sensitive fields excluded", async () => {
  const title = "Café, 東京; \\ " + "🌎".repeat(34);
  const exported = [
    {
      day,
      row: {
        id: "private",
        title,
        kind: "events",
        label: "Team",
        location: "Hidden",
        time: "12:00",
        end: "13:00",
      },
    },
    { day, row: { id: "id", title: "Handoff", kind: "deadlines", label: "QA\r\nBEGIN:VEVENT" } },
  ];
  const content = await exportCalendar("private-workspace", exported, false);
  assert(!content.includes("private"));
  assert(!content.includes("Hidden"));
  assert.equal(content.split("\r\nBEGIN:VEVENT").length, 3);
  assert(content.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  const rows = expandCalendar(content, Date.parse(day));
  assert.equal(rows.length, 2);
  assert(rows.some((r) => r.title === title && r.end - r.start === 3600000));
  assert(rows.some((r) => r.title === "Handoff" && r.allDay));
  const extra = await exportCalendar("private-workspace", exported, true);
  assert(extra.includes("LOCATION:Hidden"));
  assert.deepEqual(content.match(/UID:.+/g), extra.match(/UID:.+/g));
  await assert.rejects(exportCalendar("private", [{ day, row: { event: {} } }], false), /Imported/);
});

test("skip and move isolated recurring dates without changing the source schedule or losing other dates", async () => {
  const { plannerChange } = await moduleAt("src/shared/planner.ts");
  const value = {
    day: "2026-03-29",
    title: "Special team call",
    from: "14:30",
    until: "15:00",
    location: "Room 2",
  };
  const e = {
    id: crypto.randomUUID(),
    title: "Standup",
    color: "mint",
    from: "09:00",
    until: "09:15",
    day,
    ends: "2026-03-30",
    repeat: { unit: "day", every: 1 },
    project: "Core",
    location: "",
    exceptions: [
      { on: day, value: null },
      { on: "2026-03-28", value },
    ],
  };
  const command = { action: "events", data: e };
  assert(plannerChange.safeParse(command).success);
  const on = (d) => agendaFor(d, ["events"], [], undefined, undefined, { events: [{ data: e }] });
  assert.equal(on(day).length, 0);
  assert.equal(on("2026-03-28").length, 0);
  assert.equal(on("2026-03-27").length, 1);
  const rows = on(value.day);
  assert.equal(rows.length, 2);
  assert.equal(new Set(rows.map((r) => r.id)).size, 2);
  assert.equal(rows[1].on, "2026-03-28");
  assert.equal(rows[1].title, value.title);
  assert.equal(rows[1].series, e.id);
  for (const exceptions of [
    [...e.exceptions, { on: day, value }],
    [{ on: "2026-03-31", value }],
    [{ on: day, value: { ...value, until: "12:00" } }],
  ]) {
    assert(!plannerChange.safeParse({ ...command, data: { ...e, exceptions } }).success);
  }
  assert(!plannerChange.safeParse({ ...command, data: { ...e, repeat: null } }).success);
  const body = await exportCalendar(
    "test",
    rows.map((row) => ({ day: value.day, row })),
    true,
  );
  assert.equal(expandCalendar(body, Date.parse(day)).length, 2);
});

test("untimed tasks, goals and reminders do not appear as all-day events", () => {
  for (const kind of ["goals", "tasks", "routines", "projects", "deadlines", "connected"]) {
    assert.equal(agendaTime({ kind }), "Anytime");
    assert.equal(agendaTime({ kind, time: "09:00" }), "09:00");
  }
  assert.equal(agendaTime({ kind: "events" }), "All day");
});
