import { test } from "node:test";
import { randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";
import { build } from "esbuild";

test("task metadata, dependencies, batches and next occurrence persist without losing quick edits", async (t) => {
  const { send, restart } = await isolated(t);
  const a = uuid(),
    b = uuid();
  const task = { project: "Alpha", dueDate: "2027-01-03", title: "Review" };
  const put = (expectedRevision, change, status) =>
    send("todos", { requestId: uuid(), expectedRevision, ...change }, status);
  await put(0, { id: a, action: "create", ...task, external: { kind: "todoist", key: "test" } });
  await put(1, { id: uuid(), action: "create", ...task, external: { kind: "todoist", key: "test" } }, 409);
  const repeat = { unit: "day", every: 1 };
  await put(1, {
    id: b,
    ...task,
    action: "create",
    meta: {
      description: "Details",
      priority: "high",
      depends: [a],
      checklist: [{ title: "Child", done: true }],
    },
    repeat,
  });
  await put(2, { id: a, action: "edit", ...task, meta: { depends: [b] } }, 400);
  await put(2, { id: b, action: "complete", done: true }, 409);
  await put(2, { action: "batch", ids: [a, b], patch: { stage: "doing" } });
  await put(3, { action: "batch", ids: [a, uuid()], patch: { project: "Moved" } }, 409);
  await put(3, { id: b, action: "edit", ...task, title: "Renamed", repeat });
  await put(4, { id: a, action: "complete", done: true });
  await put(5, { id: b, action: "complete", done: true });
  await restart();
  const current = await send("todos");
  assert.equal(current.items.length, 3);
  assert.equal(current.items[0].title, "Renamed");
  assert.equal(current.items[0].meta.priority, "high");
  assert.equal(current.items[0].meta.stage, "queue");
  assert.equal(current.items[0].meta.checklist[0].done, false);
  assert.deepEqual(current.items[0].meta.depends, []);
  const past = current.items.find((t) => t.id === b);
  assert.equal(past.meta.description, "Details");
  assert.equal(past.meta.stage, "doing");
  assert.equal(past.meta.checklist[0].done, true);
  assert.equal(past.project, "Alpha");
});
test("agenda overlays combine actual deadlines, releases and tasks with recurring events", async () => {
  const { outputFiles } = await build({
    entryPoints: ["src/studio/agenda.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
  });
  const { scheduled, agendaFor } = await import(
    "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
  );
  const date = "2027-02-28";
  assert(scheduled("2027-01-31", date, { unit: "month", day: 31, every: 1 }));
  assert(scheduled("2027-03-22", "2027-04-05", { unit: "week", weekdays: [0], every: 2 }));
  assert(!scheduled("2027-03-22", "2027-03-29", { unit: "week", weekdays: [0], every: 2 }));
  const tasks = {
    items: [
      { title: "Fix", dueDate: date },
      { title: "Done", dueDate: date, completedAt: "time" },
    ],
    projects: [
      {
        name: "Beta",
        target: date,
        milestones: [
          { title: "Ship", done: false, date },
          { title: "Ready", done: true, date },
        ],
      },
    ],
  };
  const rows = agendaFor(date, ["tasks", "projects", "deadlines"], [], tasks, [
    { title: "Demo", dueDate: date },
  ]);
  assert.deepEqual(
    rows.map((r) => r.title),
    ["Fix", "Demo", "Ship", "Beta"],
  );
  assert.equal(agendaFor(date, [], [], tasks).length, 0);
});
