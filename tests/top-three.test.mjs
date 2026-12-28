import { test } from "node:test";
import { randomUUID as id } from "node:crypto";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { dailyPicks, prioritiesFirst, nextDay } = await moduleAt("src/lib/task-list.ts");
const timeZone = "Europe/Amsterdam";
const day = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
test("old snapshots, filters, stale references and date changes keep normal list order", () => {
  const items = ["first", "second", "third", "fourth"].map((id) => ({ id, dueDate: day }));
  const sample = { revision: 1, items };
  assert.deepEqual(dailyPicks(sample, day), []);
  sample.topThree = { day, ids: ["fourth", "missing", "second"] };
  assert.deepEqual(dailyPicks(sample, nextDay(day)), []);
  const picks = dailyPicks(sample, day);
  assert.deepEqual(picks, ["fourth", "second"]);
  assert.deepEqual(
    prioritiesFirst(items, picks).map((t) => t.id),
    ["fourth", "second", "first", "third"],
  );
  assert.deepEqual(
    prioritiesFirst(items.slice(0, 2), picks).map((t) => t.id),
    ["second", "first"],
  );
  assert.equal(items[0].id, "first");
  items[3].completedAt = new Date().toISOString();
  assert.deepEqual(dailyPicks(sample, day), ["second"]);
});

test("workspace picks are ordered, revision checked, replayable and never rewrite priorities or deadlines", async (t) => {
  const { send, restart } = await isolated(t);
  const a = id(),
    b = id(),
    c = id(),
    d = id(),
    backlog = id();
  const write = async (change) =>
    send("todos", { expectedRevision: (await send("todos")).revision, requestId: id(), ...change });
  for (const key of [a, b, c, d, backlog])
    await write({
      action: "create",
      id: key,
      title: "Task " + key,
      project: "",
      dueDate: key === a ? day : null,
      meta: { priority: "high", planned: key === backlog ? null : day },
    });
  const before = await send("todos");
  const pick = (ids) => ({
    action: "topThree",
    day,
    timeZone,
    ids,
    expectedRevision: before.revision,
    requestId: id(),
  });
  for (const invalid of [
    [a, b, c, d],
    [a, a],
  ])
    await send("todos", pick(invalid), 400);
  for (const invalid of [[backlog], [id()]]) await send("todos", pick(invalid), 409);
  await send("todos", { ...pick([a]), day: nextDay(day) }, 409);
  assert.deepEqual(await send("todos"), before);
  const command = pick([b, a, d]);
  const result = await send("todos", command);
  assert.deepEqual(result.items, before.items);
  assert.deepEqual(result.topThree, { day, ids: [b, a, d] });
  await restart();
  assert.deepEqual(await send("todos", command), result);
  await send("todos", pick([c]), 409);
  assert((await send("activity")).some((e) => e.action === "Updated daily priorities"));
  const done = await write({ action: "complete", id: b, done: true });
  assert.deepEqual(done.topThree.ids, [a, d]);
  const moved = await write({ action: "batch", ids: [d], patch: { planned: nextDay(day) } });
  assert.deepEqual(moved.topThree.ids, [a]);
  const removed = await write({ action: "remove", id: a });
  assert.equal(removed.topThree, undefined);
  await write({ action: "topThree", day, timeZone, ids: [c] });
  assert.equal((await write({ action: "topThree", day, timeZone, ids: [] })).topThree, undefined);
});

test("portable backup restores daily picks and accepts a legacy archive without them", async (t) => {
  const { send, restart } = await isolated(t);
  const task = id();
  await send("todos", {
    action: "create", title: "Verify update", project: "", id: task, dueDate: day,
    requestId: id(), expectedRevision: 0,
  });
  await send("todos", {
    action: "topThree", timeZone, day, ids: [task], requestId: id(), expectedRevision: 1,
  });
  const archive = await send("portable");
  const imported = await send("recovery", { action: "import", archive });
  await restart();
  const read = (key) => send("/api/workspace/atlas/owner/todos/" + key);
  assert.deepEqual(dailyPicks(await read(imported.id), day), [task]);
  delete archive.todos.topThree;
  const legacy = await send("/api/workspace/atlas/owner/recovery/" + imported.id, { action: "import", archive });
  await restart();
  assert.deepEqual(dailyPicks(await read(legacy.id), day), []);
});
