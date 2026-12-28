import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";

const { fitDay, missedWork, dayAvailability, dayConflict } = await moduleAt("src/lib/day-fit.ts");
const { createClock } = await moduleAt("src/lib/zoned.ts");
const { todoCommand } = await moduleAt("src/shared/todos.ts");
const utc = createClock("UTC");
const day = "2028-04-04";
const clock = (at, date = day) => Date.parse(date + "T" + at + ":00Z");
const now = clock("08:10");
const hours = {
  day,
  startHour: 9,
  endHour: 13,
  now,
  order: "priority",
  minutes: new Map(),
  skipped: new Set(),
  replace: new Set(),
};
const task = (id, estimate, extra = {}) => ({
  id,
  title: id,
  priority: "normal",
  project: "",
  dueDate: null,
  blocked: false,
  estimate,
  ...extra,
});
const time = (from, until, date = day) => ({ day: date, from, until });
const appointment = (from, until, title, extra = {}) => ({
  title,
  start: clock(from),
  end: clock(until),
  allDay: false,
  ...extra,
});
const source = {
  id: "internal",
  name: "Team",
  color: "mint",
  provider: "file",
  visible: true,
  importedAt: now,
  refreshed: now,
  events: [
    appointment("09:00", "10:00", "Review"),
    appointment("09:30", "10:30", "Sync", { tentative: true }),
    appointment("10:30", "12:45", "FYI", { free: true }),
  ],
};
const empty = { items: [] };
const calendar = { events: [] };
const local = { sources: [] };
const incoming = { items: [{ ...task("draft", 30), meta: { block: time("11:00", "11:30") } }] };
const slots = dayAvailability(
  day,
  incoming,
  calendar,
  [source, { ...source, visible: false, id: "hidden", events: [appointment("10:30", "12:45", "Private")] }],
  local,
  now,
  "auto",
  utc,
);
const state = (draft, id) => draft.rows.find((r) => r.task.id === id).state;
const nextDay = (delta) => new Date(Date.now() + delta * 86400000).toISOString().slice(0, 10);

test("missed plans, due dates and expired reservations are distinct from future or completed work", () => {
  assert.equal(missedWork({ meta: { planned: "2028-04-03" } }, day, "09:00"), true);
  assert.equal(missedWork({ dueDate: day, meta: { time: "09:30" } }, day, "09:00"), false);
  assert.equal(missedWork({ dueDate: day, meta: { time: "08:30" } }, day, "09:00"), true);
  assert.equal(missedWork({ meta: { block: time("08:00", "09:00") } }, day, "09:00"), true);
  assert.equal(
    missedWork({ completedAt: new Date().toISOString(), dueDate: "2020-01-01" }, day, "09:00"),
    false,
  );
});

test("calendar-aware placement excludes overlapping, hidden, free and tentative events correctly", () => {
  assert.equal(slots.count, 1);
  assert.equal(slots.hidden, 1);
  assert.deepEqual(slots.occupied, [
    [540, 630],
    [660, 690],
  ]);
  const rows = [
    task("small", 20),
    task("urgent", 60, { priority: "urgent" }),
    task("deadline", 45, { dueTime: "10:45", dueDate: day }),
    task("missing", 0),
    task("waiting", 10, { blocked: true }),
    task("reserved", 30, { block: time("12:00", "12:30", "2028-04-05") }),
  ];
  const draft = fitDay(rows, slots, hours, utc);
  assert.equal(draft.capacity, 120);
  assert.equal(draft.total, 80);
  assert.deepEqual(
    draft.slots.map((r) => [r.task.id, r.block]),
    [
      ["small", time("10:30", "10:50")],
      ["urgent", time("11:30", "12:30")],
    ],
  );
  assert.equal(state(draft, "deadline"), "deadline");
  assert.equal(state(draft, "waiting"), "blocked");
  assert.equal(state(draft, "reserved"), "reserved");
  assert.equal(state(draft, "missing"), "estimate");
  const short = fitDay(
    rows,
    slots,
    { ...hours, order: "short", limit: 30, minutes: new Map([["missing", 10]]) },
    utc,
  );
  assert.equal(short.total, 30);
  assert.equal(state(short, "urgent"), "budget");
  assert.equal(state(short, "missing"), "scheduled");
  assert.equal(rows[3].estimate, 0);
  assert.equal(
    state(fitDay(rows, slots, { ...hours, skipped: new Set(["urgent"]) }, utc), "urgent"),
    "omitted",
  );
});

test("moving an expired reservation keeps its duration unless the user changes it", () => {
  const old = task("redo", 0, { block: time("10:00", "10:25", "2028-04-03") });
  const move = { ...hours, replace: new Set(["redo"]) };
  assert.equal(state(fitDay([old], slots, hours, utc), "redo"), "past");
  assert.equal(fitDay([old], slots, move, utc).total, 25);
  assert.equal(fitDay([old], slots, { ...move, minutes: new Map([["redo", 12]]) }, utc).total, 12);
  assert.equal(old.estimate, 0);
});

test("stale, unavailable or all-day busy calendars suppress suggestions and server acceptance", () => {
  const cmd = {
    day,
    schedule: { zone: "UTC", refresh: "auto", occupied: [], rows: [] },
    tasks: [{ planned: true, block: time("11:30", "12:00") }],
  };
  for (const feed of [
    { ...source, failed: true },
    { ...source, importedAt: now - 86400001 },
    {
      ...source,
      events: [{ start: clock("00:00"), end: clock("00:00") + 86400000, title: "Away", allDay: true }],
    },
  ]) {
    const availability = dayAvailability(day, empty, calendar, [feed], local, now, "auto", utc);
    assert.equal(fitDay([task("Choose", 10)], availability, hours, utc), null);
    assert.match(dayConflict(cmd, empty, calendar, [feed], local, now), /calendar coverage/);
  }
  const sources = {
    sources: [
      {
        config: { source: "googleCalendar", id: uuid(), label: "Personal", enabled: true, minutes: 30 },
        updated: now,
        data: { calendar: [], warnings: ["incomplete"] },
      },
    ],
  };
  assert.equal(
    fitDay([], dayAvailability(day, empty, calendar, [], sources, now, "auto", utc), hours, utc),
    null,
  );
  const closed = fitDay([task("today", 10)], slots, { ...hours, now: clock("13:00") }, utc);
  assert.equal(closed.capacity, 0);
  assert.equal(closed.total, 0);
});

test("per-request clocks avoid skipped or repeated hours and preserve other zones", () => {
  const europe = createClock("Europe/Amsterdam");
  for (const date of ["2028-03-26", "2028-10-29"]) {
    const at = Date.parse(date) - 86400000;
    const run = (zone) =>
      fitDay(
        [task("work", 60)],
        dayAvailability(date, empty, calendar, [], local, at, "auto", zone),
        { ...hours, day: date, now: at, startHour: 2, endHour: 6 },
        zone,
      );
    const draft = run(europe);
    assert.equal(draft.capacity, null);
    assert.deepEqual(draft.slots[0].block, time("03:00", "04:00", date));
    assert.deepEqual(run(utc).slots[0].block, time("02:00", "03:00", date));
  }
});

const plan = (date, fields = {}) => ({
  action: "planDay",
  day: date,
  project: "",
  createProject: false,
  target: null,
  priority: "normal",
  tasks: [],
  selected: [],
  ...fields,
});
const schedule = (fields = {}) => ({
  zone: "UTC",
  refresh: "auto",
  startHour: 9,
  endHour: 17,
  occupied: [],
  rows: [],
  ...fields,
});
const request = (expectedRevision, fields) => ({ expectedRevision, requestId: uuid(), ...fields });
function calendarEvent(date, from, until) {
  return {
    action: "events",
    data: {
      id: uuid(),
      title: "Interview",
      project: "",
      day: date,
      from,
      until,
      color: "mint",
      location: "",
      repeat: null,
      ends: null,
    },
  };
}

test("plain legacy day plans keep the same request shape and do not require calendars", async (t) => {
  const { send } = await isolated(t);
  const requestBody = request(0, plan(day, { tasks: [{ title: "Draft", dueDate: null, planned: true }] }));
  assert.deepEqual(todoCommand.parse(requestBody), requestBody);
  const saved = await send("todos", requestBody);
  assert.equal(saved.items[0].meta.minutes, 0);
  assert.equal(saved.items[0].meta.planned, day);
  await send(
    "todos",
    request(1, plan(day, { tasks: [{ title: "Next", dueDate: null, planned: false, minutes: 45 }] })),
  );
  assert.equal((await send("todos")).items[0].meta.minutes, 45);
});

test("one durable day plan joins existing picks, due-only tasks and new work without moving deadlines", async (t) => {
  const { send, restart } = await isolated(t);
  const date = nextDay(2),
    later = nextDay(5);
  const selected = uuid(),
    due = uuid();
  const add = (id, title, dueDate, meta) => ({
    action: "create",
    id,
    title,
    project: "Original",
    dueDate,
    meta,
  });
  await send(
    "todos",
    request(0, add(selected, "Fix", later, { minutes: 45, priority: "high", planned: nextDay(-1) })),
  );
  await send("todos", request(1, add(due, "Read", date, { minutes: 20, time: "13:00" })));
  const before = await send("todos");
  const cmd = request(
    2,
    plan(date, {
      selected: [selected],
      createProject: true,
      project: "New",
      target: later,
      tasks: [
        { title: "Ship", planned: true, minutes: 45, dueDate: later, block: time("10:00", "10:45", date) },
        { title: "Later", planned: false, dueDate: null, minutes: 90 },
      ],
      schedule: schedule({
        rows: [
          { id: selected, block: time("10:45", "11:15", date) },
          { id: due, block: time("11:15", "11:35", date) },
        ],
      }),
    }),
  );
  await send("planner", request(0, { change: calendarEvent(date, "09:00", "10:00") }));
  await send("todos", cmd, 409);
  assert.deepEqual(await send("todos"), before);
  cmd.schedule.occupied = [[540, 600]];
  const saved = await send("todos", cmd);
  const row = (title) => saved.items.find((t) => t.title === title);
  assert.equal(saved.revision, 3);
  assert.equal(saved.projects.length, 1);
  assert.equal(row("Fix").meta.planned, date);
  assert.equal(row("Fix").meta.minutes, 45);
  assert.equal(row("Fix").meta.priority, "high");
  assert.equal(row("Fix").dueDate, later);
  assert.equal(row("Fix").project, "Original");
  assert.equal(row("Fix").meta.block.from, "10:45");
  assert.equal(row("Read").meta.planned, undefined);
  assert.equal(row("Read").meta.time, "13:00");
  assert.equal(row("Ship").project, "New");
  assert.equal(row("Ship").meta.minutes, 45);
  assert.equal(row("Later").meta.planned, null);
  assert.equal(row("Later").meta.block, undefined);
  await send("planner", request(1, { change: calendarEvent(date, "10:00", "11:00") }));
  await restart();
  assert.deepEqual(await send("todos", cmd), saved);
  assert.equal((await send("activity")).filter((e) => e.action === "Saved day plan").length, 1);
});

test("conflicting, stale, blocked and invalid reservations never partially apply", async (t) => {
  const { send } = await isolated(t);
  const date = nextDay(3),
    taskid = uuid(),
    waiting = uuid(),
    blocked = uuid();
  const add = (id, meta) => ({ action: "create", id, title: "Review", project: "", dueDate: date, meta });
  await send("todos", request(0, add(taskid, { time: "11:00", minutes: 60 })));
  await send("todos", request(1, add(waiting, { depends: [taskid] })));
  await send("todos", request(2, add(blocked, { stage: "waiting" })));
  const before = await send("todos");
  const booking = (id, from = "09:00", until = "09:45") => ({ id, block: time(from, until, date) });
  const propose = (rows, rest = {}) => request(3, plan(date, { schedule: schedule({ rows, ...rest }) }));
  await send("todos", propose([booking(taskid), booking(taskid)]), 400);
  await send("todos", propose([booking(taskid, "10:45", "11:10")]), 409);
  await send("todos", propose([booking(taskid, "08:00", "08:45")]), 409);
  await send("todos", propose([booking(taskid, "09:12", "09:45")]), 409);
  await send("todos", propose([booking(taskid)], { zone: "Not/AZone" }), 409);
  await send("todos", propose([booking(taskid), booking(waiting, "10:00", "10:15")]), 409);
  await send("todos", propose([booking(blocked)]), 409);
  await send("todos", propose([booking(uuid())]), 409);
  await send("todos", { ...propose([booking(taskid)]), expectedRevision: 2 }, 409);
  const wrongDay = {
    title: "Other task",
    dueDate: null,
    planned: true,
    block: time("09:00", "09:30", nextDay(2)),
  };
  await send("todos", { ...propose([booking(taskid)]), tasks: [wrongDay] }, 400);
  const newTask = { ...wrongDay, block: time("09:30", "10:00", date) };
  await send("todos", { ...propose([booking(taskid)]), tasks: [newTask] }, 409);
  await send("todos", request(3, plan(date, { tasks: [newTask] })), 400);
  assert.deepEqual(await send("todos"), before);
  const applied = await send("todos", propose([booking(taskid)]));
  assert.equal(applied.items.find((t) => t.id === taskid).meta.block.until, "09:45");
  assert.equal(applied.items.find((t) => t.id === taskid).meta.planned, undefined);
});

test("an expired block is replaced only after explicit matching approval", async (t) => {
  const { send } = await isolated(t);
  const past = nextDay(-1),
    date = nextDay(2),
    id = uuid(),
    previous = time("09:00", "10:00", past),
    block = time("09:00", "09:30", date);
  await send(
    "todos",
    request(0, {
      action: "create",
      id,
      title: "Carry over",
      project: "",
      dueDate: null,
      meta: { block: previous },
    }),
  );
  const command = (old) =>
    request(1, plan(date, { selected: [id], schedule: schedule({ rows: [{ id, block, previous: old }] }) }));
  await send("todos", command(), 409);
  await send("todos", command({ ...previous, until: "09:30" }), 409);
  const saved = await send("todos", command(previous));
  assert.deepEqual(saved.items[0].meta.block, block);
  assert.equal(saved.items[0].meta.planned, date);
  await send(
    "todos",
    request(
      2,
      plan(date, {
        schedule: schedule({
          occupied: [[540, 570]],
          rows: [{ id, block: time("10:30", "11:00", date), previous: block }],
        }),
      }),
    ),
    409,
  );
});

test("a removed project cannot capture an old approval when its name is reused", async (t) => {
  const { send } = await isolated(t);
  const { blankProject } = await moduleAt("src/shared/tracking.ts");
  const create = (revision) =>
    send(
      "projects",
      request(revision, { action: "saveProject", previous: null, project: blankProject("Orange", "mint") }),
    );
  const first = (await create(0)).projects[0];
  const cmd = plan(nextDay(2), {
    project: "Orange",
    projectId: first.id,
    tasks: [{ title: "Ship", planned: true, dueDate: null }],
  });
  await send("projects", request(1, { action: "removeProject", previous: "Orange" }));
  const next = await create(2);
  assert.notEqual(first.id, next.projects[0].id);
  await send("todos", request(3, cmd), 409);
  assert.deepEqual(await send("todos"), next);
  const saved = await send("todos", request(3, { ...cmd, projectId: next.projects[0].id }));
  assert.equal(saved.items[0].project, "Orange");
});

test("a full queue respects short deadlines and found gaps regardless of previously rejected tasks", () => {
  const tasks = Array.from({ length: 1998 }, (_, i) =>
    task("draft" + i, 15, { dueDate: day, dueTime: "10:42" }),
  );
  tasks.push(task("valid", 15, { dueDate: day, dueTime: "10:45" }));
  tasks.push(task("blocked", 30, { blocked: true, block: time("09:00", "10:00", "2028-04-03") }));
  const draft = fitDay(tasks, slots, hours, utc);
  assert.equal(draft.rows.length, 2000);
  assert.equal(draft.total, 15);
  assert.equal(draft.rows.filter((r) => r.state === "deadline").length, 1998);
  assert.deepEqual(draft.slots[0].block, time("10:30", "10:45"));
  assert.equal(state(draft, "blocked"), "blocked");
  assert.equal(draft.slots[0].task.id, "valid");
  assert.equal(tasks[0].estimate, 15);
});

test("capacity is advisory and never replaces an estimate, deadline or actual time entry", async (t) => {
  const { send } = await isolated(t);
  const date = nextDay(2);
  const items = Array.from({ length: 32 }, (_, i) => ({
    id: uuid(),
    title: "Build " + i,
    project: "",
    dueDate: null,
    meta: { minutes: 15 },
    completedAt: null,
    createdAt: "2025-01-02T03:04:05Z",
  }));
  const transferred = await send("task-transfer", request(0, { action: "transfer", items }));
  const ids = transferred.items.map((t) => t.id);
  const command = request(
    1,
    plan(date, {
      selected: ids,
      schedule: schedule({
        rows: [
          { id: ids[1], block: time("09:00", "09:20", date) },
          { id: ids[31], block: time("09:30", "09:40", date) },
        ],
      }),
    }),
  );
  const solved = await send("todos", command);
  assert.deepEqual(
    solved.items.map((t) => t.id),
    ids,
  );
  assert.equal(solved.items.filter((t) => t.meta?.planned === date).length, 32);
  assert.equal(solved.items.filter((t) => t.meta?.block).length, 2);
  assert(solved.items.every((t) => t.meta.minutes === 15 && t.dueDate === null));
  assert.equal((await send("planner")).time.length, 0);
});
