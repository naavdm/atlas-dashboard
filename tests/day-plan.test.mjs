import { test } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";

const plan = {
  action: "planDay",
  day: "2027-01-03",
  project: "Orbit",
  createProject: true,
  target: "2027-01-20",
  selected: [],
  priority: "high",
  tasks: [
    { title: "Test", planned: true, dueDate: "2027-01-07" },
    { title: "Deploy", planned: false, dueDate: null },
  ],
};

test("a day plan is one atomic, replayable change, preserving due dates and history", async (t) => {
  const { send, restart } = await isolated(t);
  const request = { ...plan, expectedRevision: 0, requestId: randomUUID() };
  await send("todos", { ...request, selected: [randomUUID()] }, 409);
  await send("todos", { ...request, tasks: [] }, 400);
  await send("todos", { ...request, day: "2027-02-31" }, 400);
  await send("todos", { ...request, createProject: false, target: null }, 409);
  assert.equal((await send("todos")).revision, 0);
  const saved = await send("todos", request);
  assert.equal(saved.projects[0].target, plan.target);
  assert.equal(saved.items[0].meta.priority, "high");
  assert.equal(saved.items[0].meta.planned, plan.day);
  assert.equal(saved.items[0].dueDate, "2027-01-07");
  assert.equal(saved.items[1].meta.planned, null);
  await restart();
  assert.deepEqual(await send("todos", request), saved);
  await send("todos", { ...request, requestId: randomUUID() }, 409);
  await send("todos", { ...request, project: "ORBIT", expectedRevision: 1, requestId: randomUUID() }, 409);
  const completed = await send("todos", {
    action: "complete",
    id: saved.items[0].id,
    done: true,
    expectedRevision: 1,
    requestId: randomUUID(),
  });
  const pick = {
    ...request,
    expectedRevision: 2,
    requestId: randomUUID(),
    tasks: [],
    selected: [saved.items[1].id],
    createProject: false,
    target: null,
    project: "",
  };
  await send("todos", { ...pick, selected: saved.items.map((t) => t.id) }, 409);
  assert.deepEqual(await send("todos"), completed);
  const updated = await send("todos", pick);
  assert.equal(updated.items[1].meta.planned, plan.day);
  assert.equal(updated.items[1].project, "Orbit");
  assert.equal(updated.items[1].dueDate, null);
  assert.equal(updated.items[1].meta.priority, "high");
  assert.ok((await send("activity")).some((e) => e.action === "Saved day plan"));
});

test("first confirmed day survives retries, later edits, deletion, restart and portable recovery", async (t) => {
  const { send, restart } = await isolated(t);
  const day = new Date().toISOString().slice(0, 10);
  const draft = {
    ...plan,
    originalZone: "UTC",
    day,
    target: null,
    project: "",
    createProject: false,
    tasks: [
      { title: "Private original title", planned: true, minutes: 25, dueDate: null },
      { title: "Inbox", planned: false, dueDate: null },
    ],
    requestId: randomUUID(),
    expectedRevision: 0,
  };
  await send("todos", { ...draft, day: "2005-01-01" }, 409);
  await send("todos", { ...draft, tasks: [] }, 409);
  assert.equal((await send("todos")).originalDays, undefined);
  const first = await send("todos", draft);
  const id = first.items[0].id;
  assert.deepEqual(first.originalDays[0].tasks, [{ id, minutes: 25 }]);
  await send("todos", { ...draft, tasks: [], expectedRevision: 1, requestId: randomUUID() }, 409);
  await send("todos", {
    action: "edit",
    id,
    title: "Another task",
    project: "",
    dueDate: day,
    meta: { minutes: 75 },
    expectedRevision: 1,
    requestId: randomUUID(),
  });
  const edited = await send("todos", {
    ...draft,
    expectedRevision: 2,
    requestId: randomUUID(),
    tasks: [draft.tasks[0]],
  });
  assert.deepEqual(edited.originalDays, first.originalDays);
  await send("todos", { action: "remove", id, expectedRevision: 3, requestId: randomUUID() });
  await restart();
  const current = await send("todos", draft);
  assert.equal(current.revision, 4);
  assert.deepEqual(current.originalDays, first.originalDays);
  const archive = await send("portable");
  assert.deepEqual(archive.todos.originalDays, first.originalDays);
  archive.todos.originalDays.push(first.originalDays[0]);
  await send("recovery", { action: "import", archive }, 400);
  archive.todos.originalDays.pop();
  const restored = await send("recovery", { action: "import", archive });
  assert.deepEqual(
    (await send("/api/workspace/atlas/owner/todos/" + restored.id)).originalDays,
    first.originalDays,
  );
});

test("carrying work forward leaves tomorrow open until explicitly confirmed, even without new tasks", async (t) => {
  const { send } = await isolated(t);
  const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const request = {
    ...plan,
    day,
    project: "",
    createProject: false,
    target: null,
    expectedRevision: 0,
    requestId: randomUUID(),
    tasks: [{ title: "Proposal", planned: true, dueDate: day, minutes: 35 }],
  };
  const created = await send("todos", request);
  assert.equal(created.originalDays, undefined);
  const carried = await send("todos", {
    ...request,
    tasks: [],
    selected: [created.items[0].id],
    expectedRevision: 1,
    requestId: randomUUID(),
  });
  assert.equal(carried.originalDays, undefined);
  const confirm = {
    ...request,
    tasks: [],
    originalZone: "UTC",
    expectedRevision: 2,
    requestId: randomUUID(),
  };
  const saved = await send("todos", confirm);
  assert.deepEqual(saved.items, created.items);
  assert.deepEqual(saved.originalDays[0].tasks, [{ id: created.items[0].id, minutes: 35 }]);
  assert.deepEqual(await send("todos", confirm), saved);
});
