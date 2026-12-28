import { moduleAt } from "./modules.mjs";
import test from "node:test";
import { randomUUID as id } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";

const cmd = (expectedRevision, change) => ({ expectedRevision, change, requestId: id() });
async function fixture(t) {
  const local = await isolated(t);
  const { send } = local;
  const taskId = id(),
    free = id();
  for (const [revision, task, project] of [
    [0, taskId, "Orbit"],
    [1, free, ""],
  ]) {
    await send("todos", {
      action: "create",
      title: "Report",
      project,
      id: task,
      dueDate: null,
      requestId: id(),
      expectedRevision: revision,
    });
  }
  const from = Date.now() - 3600000;
  const original = [
    {
      kind: "timer",
      minutes: 1,
      blocks: [
        { from, until: from + 3333 },
        { from: from + 4000, until: from + 9100 },
      ],
    },
    { kind: "manual", minutes: 7, imported: true, taskId: id(), category: "Testing" },
  ].map((row) => ({ id: id(), title: "Build", project: "", at: new Date(from).toISOString(), ...row }));
  for (const [i, data] of original.entries()) await send("planner", cmd(i, { action: "time", data }));
  const change = {
    action: "timeLinks",
    entries: original.map(({ id, taskId }) => ({ id, taskId })),
    taskRevision: 2,
    project: "Orbit",
    taskId,
  };
  return { ...local, change, original, free };
}
test("a single batch preserves source details and prior links through retry, restart and exact undo", async (t) => {
  const { send, change, original, restart } = await fixture(t);
  const tasks = await send("todos");
  const save = cmd(2, change);
  const linked = await send("planner", save);
  assert.equal(linked.revision, 3);
  assert.equal(linked.audit.at(-1).kind, "time");
  assert.deepEqual(
    linked.time.map((r) => r.data),
    original.map((r) => ({ ...r, project: "Orbit", taskId: change.taskId })).reverse(),
  );
  await restart();
  assert.deepEqual(await send("planner", save), linked);
  const undo = cmd(3, { ...change, undo: true });
  await send("planner", cmd(3, { ...change, entries: [change.entries[0]], undo: true }), 409);
  await send(
    "planner",
    cmd(3, { ...change, entries: change.entries.map((r) => ({ id: r.id })), undo: true }),
    409,
  );
  const restored = await send("planner", undo);
  assert.deepEqual(
    restored.time.map((r) => r.data),
    original.reverse(),
  );
  assert.deepEqual(await send("planner", undo), restored);
  assert.deepEqual(await send("todos"), tasks);
});
test("no partial writes for duplicate, missing, stale or mismatched destinations and selections", async (t) => {
  const { send, change, free } = await fixture(t);
  const initial = await send("planner");
  for (const [patch, code] of [
    [{ entries: [] }, 400],
    [{ entries: Array(501).fill(change.entries[0]) }, 400],
    [{ entries: [change.entries[0], change.entries[0]] }, 400],
    [{ entries: [change.entries[0], { id: id() }] }, 409],
    [{ entries: change.entries.map((row) => ({ id: row.id })) }, 409],
    [{ project: "", taskId: undefined }, 400],
    [{ project: "Missing", taskId: undefined }, 409],
    [{ taskId: free }, 409],
    [{ taskId: id() }, 409],
    [{ taskRevision: 1 }, 409],
  ])
    await send("planner", cmd(2, { ...change, ...patch }), code);
  assert.deepEqual(await send("planner"), initial);
});
test("project-only saves, projectless tasks and stale undo do not overwrite later writes", async (t) => {
  const { send, change, free, original } = await fixture(t);
  const project = { ...change, taskId: undefined, entries: [change.entries[0]] };
  const linked = await send("planner", cmd(2, project));
  assert.deepEqual(linked.time[1].data, { ...original[0], project: "Orbit" });
  await send("planner", cmd(3, change), 409);
  const assigned = await send(
    "planner",
    cmd(3, { ...change, entries: [change.entries[1]], taskId: free, project: "" }),
  );
  assert.deepEqual(assigned.time[0].data, { ...original[1], taskId: free });
  await send("planner", cmd(3, { ...project, undo: true }), 409);
  await send("planner", cmd(4, { ...project, undo: true }), 409);
  assert.deepEqual(await send("planner"), assigned);
});

test("a stale batch cannot claim time that already belongs to a task", async (t) => {
  const { send, original, free, change } = await fixture(t);
  const linked = { ...original[0], taskId: free };
  const state = await send("planner", cmd(2, { action: "time", data: linked }));
  await send(
    "planner",
    cmd(3, { ...change, entries: [{ id: linked.id, taskId: free }, change.entries[1]] }),
    409,
  );
  assert.deepEqual(await send("planner"), state);
});

test("archived destinations and task revision changes invalidate the whole preview", async (t) => {
  const { send, change } = await fixture(t);
  const state = await send("planner");
  await send("todos", {
    action: "create",
    title: "New item",
    id: id(),
    project: "Orbit",
    requestId: id(),
    expectedRevision: 2,
    dueDate: null,
  });
  await send("planner", cmd(2, change), 409);
  await send("projects", {
    action: "saveProject",
    previous: null,
    expectedRevision: 3,
    requestId: id(),
    project: {
      name: "Retired",
      color: "ocean",
      cover: null,
      target: null,
      release: "",
      repository: "",
      links: [],
      milestones: [],
      archived: true,
    },
  });
  await send("planner", cmd(2, { ...change, taskRevision: 4, project: "Retired", taskId: undefined }), 409);
  assert.deepEqual(await send("planner"), state);
});

test("moving an overnight entry preserves both days' exact credits even across another project's overlapping interval", async (t) => {
  const { dailyTime } = await moduleAt("src/shared/time-ledger.ts");
  const { createClock } = await moduleAt("src/lib/zoned.ts");
  const { reviewTime } = await moduleAt("src/lib/review-time.ts");
  const clock = createClock("Europe/Amsterdam");
  const { start } = clock.bounds("2025-03-30");
  const { send, change } = await fixture(t);
  const overnight = id();
  async function add(rev, key, project, from, until) {
    return send(
      "planner",
      cmd(rev, {
        action: "time",
        data: {
          id: key,
          project,
          kind: "timer",
          title: "Overnight",
          at: new Date(from).toISOString(),
          minutes: (until - from) / 60000,
          blocks: [{ from, until }],
        },
      }),
    );
  }
  await add(2, id(), "Other", start - 25 * 60000, start - 5 * 60000);
  const before = await add(3, overnight, "", start - 15 * 60000, start + 10 * 60000);
  const batch = { ...change, entries: [{ id: overnight }] };
  const moved = await send("planner", cmd(4, batch));
  const undone = await send("planner", cmd(5, { ...batch, undo: true }));
  for (const [day, minutes, total] of [
    ["2025-03-29", 5, 25],
    ["2025-03-30", 10, 10],
  ]) {
    const report = (state) => reviewTime(dailyTime(state.time, clock), [], day, clock);
    assert.deepEqual(report(undone), report(before));
    assert.equal(report(before).total, total * 60000);
    assert.equal(report(moved).total, total * 60000);
    assert.equal(report(moved).projects.find((g) => g.project === "Orbit").ms, minutes * 60000);
  }
});
