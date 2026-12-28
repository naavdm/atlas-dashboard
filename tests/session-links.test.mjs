import { test } from "node:test";
import { randomUUID as id } from "node:crypto";
import { join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";
const { readings, csv, sessionGroups } = await moduleAt("src/shared/analytics.ts");
const { findAssignment } = await moduleAt("src/shared/session-link.ts");
const { intervalBreakdown } = await moduleAt("src/shared/interval-breakdown.ts");

test("reusing a feed file and session after disconnect cannot assign a different client or automation", async (t) => {
  const { root, send, restart } = await isolated(t);
  process.env.ATLAS_USER_HOME = root;
  t.after(() => delete process.env.ATLAS_USER_HOME);
  await mkdir(join(root, ".atlas-agents"));
  const at = new Date().toISOString();
  async function connect(label) {
    const sample = {
      id: "u1",
      session: "morning",
      provider: "Fixture",
      at,
      total: 58,
      input: 48,
      output: 10,
      project: label,
    };
    await writeFile(
      join(root, ".atlas-agents", "daily.json"),
      JSON.stringify({ version: 1, agent: label, status: "Idle", at, usage: [sample] }),
    );
    const state = await send("connections", {
      action: "connect",
      expectedRevision: null,
      config: { id: id(), label, source: "agentFeed", target: "daily", enabled: true, minutes: 0 },
    });
    assert.equal(state.sources.length, 1);
    assert.equal(state.sources[0].error, null);
    return state;
  }
  const first = await connect("Original");
  const original = readings(await send("planner"), first, "UTC")[0];
  const assignment = {
    source: original.source,
    session: original.session,
    id: id(),
    project: "Private mapping",
    jobId: id(),
    origin: original.origin,
  };
  const command = (data, expectedRevision) =>
    send("planner", { requestId: id(), expectedRevision, change: { action: "assignments", data } });
  const plan = await command(assignment, 0);
  assert.equal(readings(plan, first, "UTC")[0].project, assignment.project);
  const old = first.sources[0];
  await send("connections", { action: "remove", id: original.origin, expectedRevision: old.configRevision });
  await restart();
  const next = await connect("Replacement");
  const fresh = readings(await send("planner"), next, "UTC")[0];
  assert.notEqual(fresh.origin, original.origin);
  assert.equal(fresh.session, original.session);
  assert.notEqual(fresh.sessionKey, original.sessionKey);
  assert.equal(fresh.project, "Replacement");
  assert.equal(fresh.assigned, false);
  assert.equal(fresh.jobId, undefined);
  assert.equal(findAssignment(plan.assignments, fresh), undefined);
  assert(!csv([fresh]).includes(assignment.project));
  // Intentional user correction applies and survives a restart.
  await command({ ...assignment, origin: fresh.origin, jobId: undefined }, 1);
  await restart();
  const refreshed = await send("connections", { action: "refresh", id: fresh.origin, force: true });
  assert.equal(readings(await send("planner"), refreshed, "UTC")[0].project, assignment.project);
});

test("clearing a disconnected group checks the anchor, revision, count and exact scope", async (t) => {
  const { send, restart } = await isolated(t);
  const first = id(),
    second = id();
  const link = (origin, session, source = "codex") => ({
    id: id(),
    source,
    origin,
    session,
    project: "Override",
  });
  const records = [
    link(first, "alpha"),
    link(first, "beta"),
    link(second, "alpha"),
    link(undefined, "alpha"),
    link(undefined, "alpha", "local"),
  ];
  const cmd = (change, expectedRevision, status = 200) =>
    send("planner", { requestId: id(), expectedRevision, change }, status);
  for (const [i, data] of records.entries()) await cmd({ action: "assignments", data }, i);
  const forget = { action: "forgetAssignments", origin: first, id: records[0].id, source: "codex", count: 2 };
  await cmd(forget, 4, 409);
  await cmd({ ...forget, id: records[2].id }, 5, 409);
  await cmd({ ...forget, count: 3 }, 5, 409);
  await cmd({ ...forget, source: "local", id: records[4].id, origin: undefined, count: 1 }, 5, 409);
  const repeat = { requestId: id(), expectedRevision: 5, change: forget };
  await send("planner", repeat);
  await restart();
  const after = await send("planner", repeat);
  assert.equal(after.revision, 6);
  assert.deepEqual(
    after.assignments.map((a) => a.data.id).sort(),
    records
      .slice(2)
      .map((a) => a.id)
      .sort(),
  );
  assert.deepEqual((await send("portable")).planner.assignments, after.assignments);
});

test("older external overrides need review. Manual entries and interval detail stay correctly scoped", () => {
  const a = id(),
    b = id(),
    session = "reused";
  const row = {
    provider: "Example",
    model: "model",
    agent: "",
    project: "",
    session,
    input: 1,
    output: 1,
    total: 2,
    cacheRead: 0,
    cacheWrite: 0,
    cost: null,
    kind: "unknown",
    at: "2026-03-15T12:00:00Z",
  };
  const sources = [a, b].map((origin) => ({
    config: { id: origin, label: "Dev", source: "codex", enabled: true },
    data: { usage: [{ ...row, id: id() }] },
  }));
  const assign = (origin, project, source = "codex") => ({
    data: { id: id(), source, session, project, origin },
  });
  const assignments = [
    assign(undefined, "Previous"),
    assign(a, "Orbit"),
    assign(undefined, "Local", "local"),
  ];
  const plan = { usage: [{ data: { ...row, id: id() } }], assignments };
  const result = readings(plan, { sources }, "UTC");
  assert.equal(sessionGroups(result).length, 3);
  assert.deepEqual(result.map((r) => r.project).sort(), ["", "Local", "Orbit"]);
  assert(!csv(result).includes("Previous"));
  const intervals = [{ tokens: 3, increases: [[session, 3]] }];
  const observed = (origin, rows) =>
    intervalBreakdown(intervals, "codex", rows, assignments, origin).sessions[0].project;
  assert.equal(observed(a, []), "Orbit");
  assert.equal(observed(b, result), "");
  assert.equal(observed(b, []), "");
});
