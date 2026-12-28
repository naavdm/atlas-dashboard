import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";
const { allowance, allowanceSeries, withEntry, allowanceLimit } = await moduleAt("src/shared/allowance.ts");
const { newPlanner, plannerSchema } = await moduleAt("src/shared/planner.ts");
const now = Date.now();
const first = { at: now - 86400000, remaining: 50, reset: now - 60_000 };
const next = { at: now - 30000, remaining: 89, reset: now + 8 * 3600000 };
const record = { id: randomUUID(), title: "Local plan", period: "week", points: [first, next], keep: true };
test("Manual observations are ordered, validated, expire at the recorded reset and never invent replenishment", () => {
  assert(allowance.safeParse(record).success);
  assert.equal(allowanceSeries(record, first.reset).expired, true);
  assert.equal(allowanceSeries(record, first.reset).last.remaining, 50);
  assert.equal(allowanceSeries(record, now).last.remaining, 89);
  assert.equal(allowanceSeries(record, first.at - 1).last, undefined);
  for (const bad of [
    { points: [] },
    { points: [first, first] },
    { points: [next, first] },
    { title: "password: synthetic-test" },
    { points: [{ ...next, remaining: 101 }] },
    { points: [{ ...next, reset: next.at }] },
    { period: "day", points: [{ ...next, reset: now + 86400000 * 12 }] },
    { keep: false },
  ]) {
    assert(!allowance.safeParse({ ...record, ...bad }).success);
  }
  const entries = Array.from({ length: allowanceLimit }, (_, n) => ({ ...first, at: first.at + n }));
  assert.equal(withEntry(entries, next, true).length, allowanceLimit);
  assert.deepEqual(withEntry(entries, next, false), [next]);
  assert.deepEqual(withEntry(record.points, { ...first, remaining: 33 }, true, first.at), [
    { ...first, remaining: 33 },
    next,
  ]);
});
test("A prior workspace gets no pre-filled plans", () => {
  const old = newPlanner();
  delete old.allowances;
  assert.deepEqual(plannerSchema.parse(old).allowances, []);
});
test("Manual limits are separate from usage and survive restart, recovery and guarded updates", async (t) => {
  const { send, restart } = await isolated(t);
  const save = (data, rev = 0, expected = 200) =>
    send(
      "planner",
      { requestId: randomUUID(), expectedRevision: rev, change: { action: "allowances", data } },
      expected,
    );
  await save({ ...record, points: [{ at: now + 86400000, remaining: 80 }] }, 0, 400);
  const one = await save(record);
  assert.equal(one.usage.length, 0);
  assert.equal(one.allowances[0].data.points.length, 2);
  await save({ ...record, id: randomUUID(), title: "local plan" }, 1, 409);
  await save({ ...record, keep: false, points: [next] }, 0, 409);
  const point = await send("recovery", { action: "snapshot", label: "Allowance" });
  await send("planner", {
    requestId: randomUUID(),
    expectedRevision: 1,
    change: { action: "remove", collection: "allowances", id: record.id },
  });
  await restart();
  assert.equal((await send("planner")).allowances.length, 0);
  const restored = await send("recovery", { action: "restore", id: point.id });
  const after = await send("/api/workspace/atlas/owner/planner/" + restored.id);
  assert.deepEqual(after.allowances[0].data, record);
  assert.equal(after.usage.length, 0);
});
