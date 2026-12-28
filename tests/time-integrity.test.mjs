import { test } from "node:test";
import { randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";

const session = (kind = "focus") => ({
  id: uuid(),
  title: "Focus session",
  project: "",
  minutes: 25,
  at: new Date(Date.now() - 3_600_000).toISOString(),
  kind,
});
const command = (expectedRevision, change) => ({ expectedRevision, requestId: uuid(), change });
const insert = (data) => ({ action: "time", createOnly: true, data });

test("timer insert is exactly once across retries, edits, intentional deletion and restart", async (t) => {
  const { send, restart } = await isolated(t);
  const original = session();
  const first = command(0, insert(original));
  await send("planner", first);
  const corrected = { ...original, title: "Edited focus", minutes: 30 };
  await send("planner", command(1, { action: "time", data: corrected }));
  await send("planner", command(2, insert(original)), 409);
  assert.deepEqual((await send("planner", first)).time[0].data, corrected);
  await send("planner", command(2, { action: "remove", collection: "time", id: original.id }));
  await restart();
  assert.equal((await send("planner", first)).time.length, 0);
  await send("planner", command(3, insert(original)), 409);
  await send("planner", command(3, insert({ ...original, kind: "timer" })), 409);
  const state = await send("planner");
  assert.equal(state.time.length, 0);
  assert.equal(state.revision, 3);
  assert.deepEqual(
    state.audit.map((e) => e.action),
    ["created", "updated", "removed"],
  );
  assert.equal((await send("planner", command(3, insert(session())))).time.length, 1);
});

test("timer insert cannot replace another entry, reports bad flags and retains exact elapsed time", async (t) => {
  const { send } = await isolated(t);
  const timer = { ...session("timer"), minutes: 1, durationMs: 4123 };
  await send("planner", command(0, { ...insert(timer), createOnly: false }), 400);
  const result = await send("planner", command(0, insert(timer)));
  assert.equal(result.time[0].data.durationMs, 4123);
  await send("planner", command(1, insert({ ...timer, kind: "focus" })), 409);
  await send("planner", command(1, insert({ ...timer, kind: "manual" })), 409);
  await send("planner", command(1, insert({ ...timer, id: uuid(), durationMs: 120_000 })), 400);
  assert.deepEqual((await send("planner")).time[0].data, timer);
});
