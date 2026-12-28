import { test } from "node:test";
import { randomUUID as uuid } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { PlannerStore } = await moduleAt("src/planner.ts");
const { plannerCommand } = await moduleAt("src/shared/planner.ts");
const project = (name) => ({
  name,
  cover: null,
  color: "ocean",
  links: [],
  milestones: [],
  repository: "",
  target: null,
  release: "",
});
const entry = (project) => ({
  at: "2025-03-20T13:30:00.000Z",
  id: uuid(),
  kind: "manual",
  minutes: 15,
  title: "Document changes",
  imported: true,
  project,
});
const check = ({ id, name, archived }) => ({ id, name, archived: !!archived });
const command = (entries, projectChecks, expectedRevision = 0) =>
  plannerCommand.parse({
    requestId: uuid(),
    expectedRevision,
    change: { action: "timeImport", id: uuid(), entries, projectChecks },
  });

test("500 time entries verify all project destinations in one read and replay without a read", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "atlas-time-preview-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const projects = Array.from({ length: 100 }, (_, i) => ({
    ...project("Example " + i),
    id: i ? uuid() : undefined,
  }));
  let reads = 0;
  const store = new PlannerStore(join(root, "planner.json"), async () => {
    reads++;
    return projects;
  });
  const rows = Array.from({ length: 500 }, (_, i) => entry(projects[i % 100].name));
  const cmd = command(rows, projects.map(check));
  const result = await store.command(cmd);
  assert.equal(result.time.length, 500);
  assert.equal(reads, 1);
  assert.deepEqual(await store.command(cmd), result);
  assert.equal(reads, 1);
  await assert.rejects(store.command(command([entry("Elsewhere")], [])), /Another window/);
  assert.equal(reads, 1);
});

test("changed, archived, unexpected or duplicate project links reject the entire import", async (t) => {
  const { send, restart } = await isolated(t);
  const first = await send("projects", {
    requestId: uuid(),
    expectedRevision: 0,
    action: "saveProject",
    previous: null,
    project: project("Orbit"),
  });
  const target = first.projects[0];
  const valid = check(target);
  const entries = [entry("Orbit"), entry("external name"), entry("")];
  for (const checks of [
    [],
    [valid, valid],
    [{ ...valid, id: uuid() }],
    [{ ...valid, name: "Another" }],
    [{ ...valid, archived: true }],
  ]) {
    const failure = await send("planner", command(entries, checks), 409);
    assert.match(failure.error, /Project links changed/);
  }
  assert.equal((await send("planner")).revision, 0);
  const preview = command(entries, [valid]);
  const archived = await send("projects", {
    requestId: uuid(),
    expectedRevision: first.revision,
    action: "saveProject",
    previous: target.name,
    project: { ...target, archived: true },
  });
  await send("planner", preview, 409);
  assert.equal((await send("planner")).time.length, 0);
  const current = command(entries, archived.projects.map(check));
  const result = await send("planner", current);
  assert.deepEqual(
    result.time.map(({ data }) => data.project),
    ["Orbit", "external name", ""],
  );
  await restart();
  assert.deepEqual(await send("planner", current), result);
  assert.equal((await send("planner")).revision, 1);
});

test("a new project taking a label between review and save needs approval, unchanged raw imports stay compatible", async (t) => {
  const { send } = await isolated(t);
  const entries = [entry("Added later"), entry("")];
  const preview = command(entries, []);
  await send("projects", {
    requestId: uuid(),
    expectedRevision: 0,
    action: "saveProject",
    previous: null,
    project: project("Added later"),
  });
  await send("planner", preview, 409);
  assert.equal((await send("planner")).time.length, 0);
  const raw = command([...entries, { ...entry("Manual handoff"), imported: "toggl" }], undefined);
  const result = await send("planner", raw);
  assert.deepEqual(
    result.time.map(({ data }) => data.project),
    ["Added later", "", "Manual handoff"],
  );
});
