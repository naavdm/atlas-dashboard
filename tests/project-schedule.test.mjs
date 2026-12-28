import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { forecastInput, projectForecast } = await moduleAt("src/lib/project-forecast.ts");
const { scheduleOptions, reservationDraft, reservationConflict, resolveSelection, slotKey } = await moduleAt(
  "src/lib/project-schedule.ts",
);
const { blankProject } = await moduleAt("src/shared/tracking.ts");
const { taskBlocks, taskLists, futureReservation, onDay, workDate } = await moduleAt("src/lib/task-list.ts");
const { createClock } = await moduleAt("src/lib/zoned.ts");
const { agendaFor } = await moduleAt("src/lib/agenda.ts");
const { todoCommand, todosSchema } = await moduleAt("src/shared/todos.ts");
const { dayAvailability } = await moduleAt("src/lib/day-fit.ts");
const utc = createClock("UTC");
const now = Date.parse("2026-03-23T08:00:00Z");
const day = (i, at = now) => new Date(at + i * 86400000).toISOString().slice(0, 10);
const start = day(0);
const sources = { sources: [] };
const hours = { startHour: 9, endHour: 17, refresh: "auto" };
const task = (id, minutes, meta = {}) => ({
  id,
  title: "Test " + id,
  project: "Orbit",
  dueDate: null,
  completedAt: null,
  meta: { minutes, depends: [], ...meta },
});
const project = {
  ...blankProject("Orbit", "mint"),
  milestones: [{ title: "Ship", done: false, date: start, work: { mode: "automatic", ids: ["b"] } }],
};
const busy = { data: { title: "Local", day: start, from: "10:00", until: "11:00" } };
const block = (d, from, until) => ({ day: d, from, until });
const sample = [task("ignore", 30), task("a", 420), task("b", 60, { depends: ["a"] })];
const planner = { events: [busy], time: [] };
function data(items = sample) {
  return { items, revision: 0, projects: [project] };
}
function plan(
  items = sample,
  scenario = {},
  milestone = 0,
  buffer = 0,
  events = planner,
  cal = [],
  clock = utc,
  at = now,
) {
  const input = forecastInput(project, data(items), events, cal, sources, at, hours, clock);
  const options = scheduleOptions(input, scenario, milestone, buffer);
  const draft = reservationDraft(input, options);
  const cmd = {
    action: "bookForecast",
    project: "Orbit",
    options,
    blocks: draft.slots.map(({ id, block }) => ({ id, block })),
  };
  return { input, draft, cmd };
}
const conflict = (cmd, items = sample, p = planner, cal = [], at = now) =>
  reservationConflict(cmd, data(items), p, cal, sources, at);
test("selected milestone includes prerequisites, splits around events and protects daily buffer", () => {
  const { cmd, draft } = plan(sample, {}, 0, 30);
  assert.deepEqual(cmd.blocks, [
    { id: "a", block: block(start, "09:00", "10:00") },
    { id: "a", block: block(start, "11:00", "16:30") },
    { id: "a", block: block(day(1), "09:00", "09:30") },
    { id: "b", block: block(day(1), "09:30", "10:30") },
  ]);
  assert.equal(conflict(cmd), undefined);
  assert.ok(draft.forecast.risk);
  assert.equal(draft.forecast.milestones[0].finish, day(1));
  assert.equal(draft.forecast.rows.length, 2);
});
test("cannot select a dependent without all sessions of a prerequisite", () => {
  const { draft, cmd } = plan();
  const missing = { ...cmd, blocks: cmd.blocks.slice(1) };
  assert.match(conflict(missing), /prerequisite/);
  const resolved = resolveSelection(draft, new Set(missing.blocks.map(slotKey)));
  assert.ok(resolved.unavailable.has("b"));
  assert.deepEqual(
    resolved.picked.map((s) => s.id),
    ["a"],
  );
});
test("a stale appointment, forgery, duplicate, hidden outage or elapsed window cannot be committed", () => {
  const { cmd } = plan();
  assert.match(conflict(cmd, sample, { events: [], time: [] }), /changed/);
  assert.match(conflict({ ...cmd, blocks: [cmd.blocks[0], cmd.blocks[0]] }), /changed/);
  assert.match(conflict({ ...cmd, blocks: [{ id: "b", block: block(start, "10:00", "11:00") }] }), /changed/);
  assert.match(
    conflict(cmd, sample, planner, [
      { provider: "file", visible: true, refreshed: now, events: [], failed: true },
    ]),
    /calendars/,
  );
  assert.match(conflict(cmd, sample, planner, [], now + 3600000), /changed/);
  assert.match(conflict({ ...cmd, options: { ...cmd.options, zone: "missing" } }), /time zone/);
});
test("clock changes, planned starts, caps and weekends shape the reservation", () => {
  const at = Date.parse("2026-03-29T04:30:00Z"),
    ams = createClock("Europe/Amsterdam");
  const { cmd } = plan([task("one", 120)], { weekends: true, limit: 60 }, null, 0, planner, [], ams, at);
  assert.deepEqual(
    cmd.blocks.map((s) => s.block.day),
    ["2026-03-30", "2026-03-31"],
  );
  assert.deepEqual(
    plan([task("x", 20, { planned: day(5) })], {}, null).cmd.blocks[0].block,
    block(day(7), "09:00", "09:20"),
  );
});
test("already reserved work, missing estimates, blocked tasks and tiny gaps are protected", () => {
  const other = { ...task("o", 90, { block: block(start, "09:05", "10:00") }), project: "Other" };
  const { cmd } = plan(
    [
      other,
      task("held", 60, { block: block(start, "11:00", "11:45") }),
      task("x", 0),
      task("y", 20, { stage: "waiting" }),
      task("ok", 30),
    ],
    {},
    null,
  );
  assert.deepEqual(cmd.blocks, [{ id: "ok", block: block(start, "11:45", "12:15") }]);
});
test("partial reservations stay visible on every day without duplicating tasks, calendar events or occupied time", () => {
  const slots = [
    block(start, "09:00", "10:00"),
    block(start, "12:00", "13:30"),
    block(day(1), "10:00", "11:00"),
  ];
  const t = {
    ...task("u", 210, { block: slots[0] }),
    booking: { plan: uuid(), at: new Date(now).toISOString(), more: slots.slice(1) },
  };
  const d = data([t]);
  assert.equal(taskLists([t], null, start).day.length, 1);
  assert.ok(onDay(t, day(1)));
  assert.equal(workDate(t, start), day(1));
  assert.equal(futureReservation(t, start), day(1));
  assert.equal(agendaFor(start, ["tasks"], [], d, [], planner, undefined, sources, utc).length, 2);
  assert.deepEqual(dayAvailability(start, d, planner, [], sources, now, "auto", utc).occupied, [
    [540, 660],
    [720, 810],
  ]);
  const other = forecastInput({ name: "New", milestones: [] }, d, planner, [], sources, now, hours, utc);
  assert.equal(projectForecast(other).days[0].capacity, 270);
  const own = plan([t], {}, null).draft;
  assert.equal(own.forecast.rows[0].finish, day(1));
  assert.equal(own.forecast.finish, ""); // A separate milestone still needs links.
  assert.equal(own.slots.length, 0);
});
test("a held prerequisite unlocks a dependent only after its last credited reservation", () => {
  const a = {
    ...task("a", 120, { block: block(start, "11:00", "12:00") }),
    booking: { more: [block(day(1), "10:00", "11:00")] },
  };
  const { cmd } = plan([a, task("b", 60, { depends: ["a"] })]);
  assert.deepEqual(cmd.blocks, [{ id: "b", block: block(day(1), "11:00", "12:00") }]);
});
test("automatic reservations have a bounded batch size, late changes are detected without leaking event content", () => {
  const items = Array.from({ length: 500 }, (_, i) => task(String(i), 15));
  const { draft, cmd } = plan(items, {}, null);
  assert.equal(draft.slots.length, 256);
  assert.equal(draft.truncated, 244);
  assert.doesNotMatch(JSON.stringify(cmd), /Local|Test /);
  assert.equal(conflict(cmd, items), undefined);
});
const rev = (expectedRevision) => ({ expectedRevision, requestId: uuid() });
async function setup(t) {
  const api = await isolated(t);
  const { send } = api;
  const workday = day(2, Date.now());
  const p = blankProject("Orbit", "mint");
  await send("projects", { ...rev(0), action: "saveProject", project: p, previous: null });
  const add = async (n, minutes) =>
    send("todos", {
      action: "create",
      ...rev(n),
      id: uuid(),
      project: p.name,
      title: "Task " + n,
      dueDate: workday,
      meta: { minutes, planned: workday },
    });
  await add(1, 150);
  const data = await add(2, 60);
  const input = forecastInput(p, data, await send("planner"), [], sources, Date.now(), hours, utc);
  const options = scheduleOptions(input, { weekends: true, limit: 90 }, null, 0);
  const draft = reservationDraft(input, options);
  const cmd = {
    action: "bookForecast",
    ...rev(3),
    project: p.name,
    options,
    blocks: draft.slots.map(({ id, block }) => ({ id, block })),
  };
  return { ...api, cmd, workday };
}
test("a real save is atomic, retry-safe, and undo after restart retains later edits and manual rescheduling", async (t) => {
  const { cmd, send, restart } = await setup(t);
  assert.ok(todoCommand.safeParse(cmd).success);
  const saved = await send("todos", cmd);
  assert.equal(saved.revision, 4);
  assert.equal(saved.items.flatMap(taskBlocks).length, cmd.blocks.length);
  assert.deepEqual(await send("todos", cmd), saved);
  await send("todos", { ...cmd, ...rev(3) }, 409);
  await restart();
  assert.deepEqual(await send("todos"), saved);
  const [one, two] = saved.items;
  const edit = (r, row, meta) =>
    send("todos", {
      ...rev(r),
      action: "edit",
      id: row.id,
      title: "Edited",
      dueDate: row.dueDate,
      project: row.project,
      meta,
    });
  const manual = block(day(8, Date.now()), "08:00", "09:00");
  await edit(4, one, { ...one.meta, block: manual });
  await edit(5, two, { ...two.meta, priority: "high" });
  const undo = { action: "undoForecast", ...rev(6), project: "Orbit", plan: cmd.requestId };
  const after = await send("todos", undo);
  assert.deepEqual(after.items[0].meta.block, manual);
  assert.equal(after.items[1].meta.block, undefined);
  assert.equal(after.items[1].meta.priority, "high");
  assert.equal(after.items[1].title, "Edited");
  assert.equal(after.items[1].meta.planned, two.dueDate);
  assert.deepEqual(await send("todos", undo), after);
  await send("todos", { ...undo, ...rev(7) }, 409);
});
test("new events during review reject the entire batch with no partial reservations", async (t) => {
  const { cmd, send, workday } = await setup(t);
  const before = await send("todos");
  const change = {
    action: "events",
    data: {
      id: uuid(),
      title: "Local meeting",
      project: "",
      day: workday,
      from: "09:00",
      until: "10:00",
      color: "mint",
      location: "",
      repeat: null,
      ends: null,
    },
  };
  await send("planner", { ...rev(0), change });
  await send("todos", cmd, 409);
  assert.deepEqual(await send("todos"), before);
});
test("malformed series cannot be smuggled into tasks via imports or direct edits", async (t) => {
  const { cmd, send } = await setup(t);
  const saved = await send("todos", cmd);
  const altered = structuredClone(saved);
  altered.items[0].booking.more.push(altered.items[0].meta.block);
  assert.ok(!todosSchema.safeParse(altered).success);
  await send(
    "todos",
    {
      ...rev(4),
      action: "create",
      project: "",
      title: "Extra",
      dueDate: null,
      id: uuid(),
      booking: altered.items[0].booking,
    },
    400,
  );
});
