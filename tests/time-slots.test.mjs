import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";
const { bookedSlots, overlaps, findSlots, fits } = await moduleAt("src/studio/time-slots.ts");
const { agendaFor } = await moduleAt("src/studio/agenda.ts");
const { taskFile, parseTaskFile } = await moduleAt("src/shared/task-file.ts");
const { taskMeta, taskBlock } = await moduleAt("src/shared/todos.ts");
const { inMyDay } = await moduleAt("src/lib/task-list.ts");
const day = "2027-01-05";
const block = { day, from: "09:00", until: "10:00" };
test("gaps skip overlapping events and respect exact boundaries, estimates, time ranges and task identity", () => {
  const busy = bookedSlots(
    [
      { kind: "events", time: "09:00", end: "10:00", id: "a" },
      { kind: "events", time: "09:30", end: "10:15", id: "b" },
      { kind: "events", time: "12:00", id: "c" },
      { kind: "tasks", scheduled: true, time: "10:30", end: "11:00", task: { id: "t" } },
      { kind: "tasks", time: "11:30" },
      { kind: "events", title: "Holiday" },
    ],
    "t",
  );
  assert.equal(busy.length, 3);
  assert.equal(busy[2].end, 735);
  assert.equal(overlaps(busy, 600, 630).length, 1);
  assert.equal(overlaps(busy, 615, 720).length, 0);
  const openings = findSlots(day, busy, 45, 9, 17, Date.parse("2026-01-01"));
  assert.equal(openings[0].from, "10:15");
  assert.ok(openings.some((o) => o.from === "12:15"));
  assert.deepEqual(findSlots(day, busy, 45, 9, 10, Date.parse("2026-01-01")), []);
  assert.deepEqual(findSlots(day, busy, 60, 9, 17, Date.parse("2028-01-01")), []);
  assert.equal(fits(block), true);
  assert.equal(fits({ ...block, from: "10:00" }), false);
  assert.equal(taskBlock.safeParse({ ...block, until: "24:00" }).success, false);
});
test("visible free events do not obstruct work and tentative events are named", () => {
  const from = Date.parse(day + "T09:00:00Z");
  const events = [
    { title: "Focus", start: from, end: from + 1800000, free: true },
    { title: "Invite", start: from + 1800000, end: from + 3600000, tentative: true },
  ];
  const rows = agendaFor(day, ["events"], [{ visible: true, id: "c", name: "Team", color: "blue", events }]);
  assert.equal(rows.length, 2);
  assert.match(rows[0].label, /Free/);
  assert.equal(bookedSlots(rows).length, 1);
  assert.equal(bookedSlots(rows)[0].title, "Invite (tentative)");
});
test("an appointment stays separate from a due date and is planned only once per day", () => {
  const task = {
    id: "t",
    title: "Demo",
    completedAt: null,
    dueDate: "2027-01-08",
    meta: { time: "16:00", block, planned: "2027-01-06" },
  };
  const on = (d) => agendaFor(d, ["tasks"], [], { items: [task] });
  assert.equal(inMyDay(task, day), true);
  assert.equal(on(day)[0].time, "09:00");
  assert.equal(on(day)[0].end, "10:00");
  assert.equal(on("2027-01-06")[0].label, "Planned");
  assert.equal(on("2027-01-08")[0].label, "Due");
  assert.equal(on("2027-01-08")[0].time, "16:00");
  task.dueDate = task.meta.planned = day;
  assert.equal(on(day).length, 1);
  assert.match(on(day)[0].label, /Scheduled · Due 16:00/);
  task.completedAt = "2027-01-05T10:00:00Z";
  assert.equal(on(day).length, 0);
});
test("blocks survive task transfers and recovery, recurring work only schedules the current occurrence", async (t) => {
  const { send, restart } = await isolated(t);
  const id = uuid(),
    meta = taskMeta.parse({ planned: day, block });
  await send("todos", {
    action: "create",
    title: "Daily",
    project: "",
    id,
    dueDate: day,
    requestId: uuid(),
    expectedRevision: 0,
    repeat: { unit: "day", every: 1 },
    meta,
  });
  await restart();
  const before = await send("todos");
  for (const format of ["csv", "json"])
    assert.deepEqual(parseTaskFile(taskFile(before.items, format), []).items[0].meta.block, block);
  const after = await send("todos", {
    action: "complete",
    id,
    done: true,
    expectedRevision: 1,
    requestId: uuid(),
  });
  assert.equal(after.items.find((t) => !t.completedAt).meta.block, null);
  assert.equal(after.items.find((t) => !!t.completedAt).meta.block.from, "09:00");
});
