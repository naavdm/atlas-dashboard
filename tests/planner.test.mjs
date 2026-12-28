import { test } from "node:test";
import { randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";

test("planner survives restarts, serializes writes, preserves history and enforces links", async (t) => {
  const { send, restart } = await isolated(t);
  const title = "Cycle training",
    color = "iris",
    day = "2026-12-14";
  const routine = {
    id: uuid(),
    title,
    color,
    description: "",
    start: day,
    schedule: { unit: "day", every: 1 },
    archived: false,
    time: null,
  };
  const goal = {
    id: uuid(),
    title,
    color,
    description: "",
    due: null,
    unit: "rides",
    target: 15,
    source: "habit",
    project: "",
    routine: routine.id,
    parent: null,
    archived: false,
  };
  const command = (expectedRevision, change) => ({ requestId: uuid(), expectedRevision, change });
  const put = (n, change, status = 200) => send("planner", command(n, change), status);
  assert.equal((await send("planner")).revision, 0);
  await send("/api/workspace/atlas/owner/planner/" + uuid(), undefined, 404);
  await put(0, { action: "goals", data: goal }, 400);
  const cmd = command(0, { action: "routines", data: routine });
  await Promise.all([send("planner", cmd), send("planner", cmd)]);
  await send("planner", { ...cmd, expectedRevision: 1 }, 409);
  await put(0, { action: "goals", data: goal }, 409);
  await put(1, { action: "goals", data: goal });
  await put(2, { action: "goals", data: { ...goal, parent: goal.id } }, 400);
  await put(2, { action: "check", id: routine.id, day, result: "done" });
  await put(3, { action: "check", id: routine.id, day, result: "skip" });
  await put(4, { action: "remove", collection: "routines", id: routine.id }, 409);
  await put(4, { action: "progress", id: goal.id, day, value: 0 }, 400);
  await put(4, { action: "goals", data: { ...goal, source: "manual", routine: null } });
  await put(5, { action: "progress", id: goal.id, day, value: 2 });
  await put(6, { action: "progress", id: goal.id, day, value: 3 });
  await put(7, {
    action: "notes",
    data: { id: uuid(), title, color, body: "Private note", project: "", pinned: true },
  });
  await restart();
  const state = await send("planner");
  assert.equal(state.revision, 8);
  assert.equal(state.checks.length, 1);
  assert.equal(state.checks[0].result, "skip");
  assert.deepEqual(state.progress, [{ id: goal.id, day, value: 3 }]);
  assert.equal(state.notes[0].data.body, "Private note");
  assert.doesNotMatch(JSON.stringify(state.audit), /Private note/);
  assert.equal((await put(8, { action: "remove", collection: "goals", id: goal.id })).progress.length, 0);
  assert.equal((await put(9, { action: "remove", collection: "routines", id: routine.id })).checks.length, 0);
  await put(10, { action: "links", data: { id: uuid(), title, color, url: "javascript:noop" } }, 400);
  await put(10, {
    action: "counters",
    data: { id: uuid(), title, color, value: 2, target: 7, unit: "miles" },
  });
  await put(11, {
    action: "time",
    data: { id: uuid(), title, project: "", minutes: 60, at: new Date().toISOString(), kind: "manual" },
  });
  await put(12, {
    action: "usage",
    data: {
      id: uuid(),
      at: new Date().toISOString(),
      model: "",
      session: "",
      project: "",
      agent: "",
      provider: "Self",
      input: 10,
      output: 25,
      cacheRead: 2,
      cacheWrite: 3,
      reasoning: 4,
      cost: null,
      kind: "estimate",
    },
  });
});
