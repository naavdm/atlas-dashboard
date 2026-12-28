import { test } from "node:test";
import { randomUUID as id } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";
const project = (name) => ({
  name,
  release: "Orion 1",
  cover: null,
  target: "2026-03-20",
  repository: "",
  color: "mint",
  milestones: [
    { title: "Plan", weight: 1, done: true },
    { title: "Launch", weight: 3, done: false },
  ],
  links: [],
  tracking: { method: "weighted" },
});
const rev = (expectedRevision) => ({ requestId: id(), expectedRevision });
const create = (name, n = 0) => ({
  ...rev(n),
  action: "saveProject",
  previous: null,
  project: project(name),
});
const entry = { day: "2026-03-16", title: "Preview", notes: "Updated navigation." };
async function setup(t) {
  const env = await isolated(t);
  const a = await env.send("projects", create("First"));
  const projectId = a.projects[0].id;
  return {
    ...env,
    projectId,
    log: {
      ...rev(1),
      projectName: "First",
      projectId,
      action: "logRelease",
      entry,
      timeZone: "America/Los_Angeles",
    },
  };
}
test("a local release keeps its actual snapshot when the underlying project changes, including rename, correction and restart", async (t) => {
  const { send, log, projectId, restart } = await setup(t);
  const saved = await send("projects", log);
  assert.deepEqual(await send("projects", log), saved);
  assert.equal(saved.releases.length, 1);
  const recorded = saved.releases[0].recorded;
  assert.equal(recorded.percent, 25);
  assert.deepEqual(recorded.points, { done: 1, total: 4 });
  assert.equal(recorded.basis, "1 / 4 points");
  assert.equal(saved.projects[0].tracking.status, "active");
  const releaseId = saved.releases[0].id;
  const next = project("Second");
  next.milestones[1].done = true;
  const renamed = await send("projects", {
    ...rev(2),
    action: "saveProject",
    project: next,
    previous: "First",
  });
  assert.equal(renamed.projects[0].id, projectId);
  assert.equal(renamed.history[0].percent, 100);
  await send("projects", { ...log, ...rev(3), action: "editRelease", releaseId }, 409);
  const updated = await send("projects", {
    ...log,
    ...rev(3),
    projectName: "Second",
    action: "editRelease",
    entry: { ...entry, title: "New preview" },
    releaseId,
  });
  assert.equal(updated.releases[0].title, "New preview");
  assert.deepEqual(updated.releases[0].recorded, recorded);
  await restart();
  assert.deepEqual((await send("todos")).releases, updated.releases);
  const archive = await send("portable");
  assert.deepEqual(archive.todos.releases, updated.releases);
  const imported = await send("recovery", { action: "import", archive });
  assert.deepEqual(
    (await send("/api/workspace/atlas/owner/todos/" + imported.id)).releases,
    updated.releases,
  );
});
test("reject forged measurements, unsafe notes, repeated versions, future days and cross-project edits", async (t) => {
  const { send, log } = await setup(t);
  await send("projects", { ...log, entry: { ...entry, recorded: { percent: 100 } } }, 400);
  await send("projects", { ...log, entry: { ...entry, notes: "token: obviously-not-a-real-value" } }, 400);
  await send("projects", { ...log, entry: { ...entry, day: "2199-12-30" } }, 400);
  await send("projects", { ...log, projectId: id() }, 409);
  await send("projects", { ...log, timeZone: "Not/Time" }, 400);
  const saved = await send("projects", log);
  const releaseId = saved.releases[0].id;
  await send("projects", { ...log, ...rev(2), entry: { ...entry, title: " PREVIEW " } }, 409);
  const peer = (await send("projects", create("Other", 2))).projects.find((p) => p.name === "Other");
  await send(
    "projects",
    { ...rev(3), projectName: "Other", projectId: peer.id, action: "removeRelease", releaseId },
    404,
  );
  const broken = await send("portable");
  broken.todos.releases[0].projectId = id();
  await send("recovery", { action: "import", archive: broken }, 400);
  assert.deepEqual((await send("todos")).releases, saved.releases);
  const remove = {
    ...rev(3),
    projectName: "First",
    projectId: log.projectId,
    action: "removeRelease",
    releaseId,
  };
  assert.deepEqual((await send("projects", remove)).releases, []);
  assert.deepEqual((await send("projects", remove)).releases, []);
});
test("unmeasured projects have no implied completion and deleted release logs cannot reattach to reused names", async (t) => {
  const { send } = await isolated(t);
  const p = { ...project("Fresh"), milestones: [], tracking: { method: "auto" } };
  const saved = await send("projects", { ...create("Fresh"), project: p });
  const projectId = saved.projects[0].id;
  const log = { ...rev(1), action: "logRelease", entry, projectName: "Fresh", projectId, timeZone: "UTC" };
  const r = await send("projects", log);
  assert.equal(r.releases[0].recorded.percent, null);
  await send("projects", { ...rev(2), action: "removeProject", previous: "Fresh" });
  const next = await send("projects", create("Fresh", 3));
  assert.deepEqual(next.releases, []);
  await send("projects", { ...log, ...rev(4) }, 409);
});
