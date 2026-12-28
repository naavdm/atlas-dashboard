import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { moduleAt } from "./modules.mjs";

const { newPlanner, plannerSchema, readPlannerSnapshot } = await moduleAt("src/shared/planner.ts");
const { finish } = await moduleAt("src/shared/usage-steps.ts");
const day = "2026-03-29";
const at = day + "T01:00:00.000Z";
const id = randomUUID();
const dated = (data) => ({ data: { id, ...data }, created: at, modified: at });
const traits = { title: "  Project milestone   ", color: "mint", project: "  Local demo " };
const rows = {
  notes: dated({ ...traits, body: "Temporary synthetic note", pinned: false }),
  events: dated({ ...traits, day, from: null, until: null, location: "", repeat: null, ends: null }),
  time: dated({ at, title: traits.title, minutes: 45, project: traits.project, kind: "manual" }),
  usage: dated({
    at,
    provider: "  Local  ",
    model: "test",
    project: traits.project,
    agent: "",
    session: "",
    input: 45,
    output: 1,
    cacheRead: 4,
    cacheWrite: 10,
    reasoning: 1,
    cost: null,
    kind: "estimate",
  }),
  assignments: dated({ source: "manual", session: "test", project: traits.project }),
  checks: { id, day, result: "done" },
  progress: { id, day, value: 2 },
  audit: {
    id,
    at,
    kind: "time",
    action: "updated",
    requestId: randomUUID(),
    hash: "0".repeat(64),
    actor: "owner",
  },
};
const limits = {
  notes: 2000,
  events: 5000,
  time: 20000,
  usage: 20000,
  assignments: 10000,
  checks: 60000,
  progress: 50000,
  audit: 1500,
};

test("Large Home planner snapshots keep row order, defaults, normalization and one atomic result", () => {
  const raw = { ...newPlanner(), revision: 98 };
  for (const [k, v] of Object.entries(rows)) raw[k] = Array(517).fill(v);
  raw.usage[128] = dated({ ...rows.usage.data, session: "special", input: 3000 });
  raw.usage[516] = dated({ ...rows.usage.data, session: "last", input: 2 });
  delete raw.rates;
  const reader = readPlannerSnapshot(raw);
  let yields = 0,
    step;
  while (!(step = reader.next()).done) {
    assert.equal(step.value, undefined, "A partial read is never a snapshot");
    yields++;
  }
  assert(yields >= Object.keys(rows).length);
  assert.deepEqual(step.value, plannerSchema.parse(raw));
  assert.equal(raw.usage[516].data.provider, "  Local  ");
  assert.equal(step.value.usage[516].data.provider, "Local");
  assert.notEqual(step.value.usage[516], raw.usage[516]);
  const small = readPlannerSnapshot(newPlanner()).next();
  assert.equal(small.done, true);
  assert.deepEqual(small.value, newPlanner());
});

test("An invalid last batch, oversized arrays and invalid planner envelope never pass validation", () => {
  for (const [k, v] of Object.entries(rows)) {
    const raw = { ...newPlanner(), [k]: [...Array(512).fill(v), { ...v, extra: true }] };
    assert(!plannerSchema.safeParse(raw).success, k);
    assert.throws(() => finish(readPlannerSnapshot(raw)), undefined, k);
    const oversized = { ...newPlanner(), [k]: Array(limits[k] + 1).fill(v) };
    assert.throws(() => finish(readPlannerSnapshot(oversized)), /exceeds/, k);
  }
  const bad = {
    ...newPlanner(),
    usage: [...Array(512).fill(rows.usage), dated({ ...rows.usage.data, reasoning: 2 })],
  };
  for (const raw of [
    null,
    [],
    bad,
    { ...bad, usage: null },
    { ...bad, usage: Array(512).fill(rows.usage), extra: true },
    { ...bad, version: 0 },
  ])
    assert.throws(() => finish(readPlannerSnapshot(raw)));
});
