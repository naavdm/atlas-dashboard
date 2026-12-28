import { test } from "node:test";
import { randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";

test("progress uses evidence only after review, weights correctly and survives project renames", async (t) => {
  const { send, restart } = await isolated(t);
  const p = {
    name: "Orbit",
    color: "iris",
    cover: null,
    target: null,
    release: "",
    repository: "",
    links: [],
    tracking: { method: "weighted" },
    milestones: [
      { title: "Build", weight: 3, done: true },
      { title: "Publish", done: false },
    ],
  };
  const propose = {
    project: p.name,
    agent: "Local agent",
    observedAt: "2026-03-01T22:00:00Z",
    percent: 90,
    summary: "Ready",
    evidence: ["Build passed"],
  };
  let rev = 0;
  const post = async (change, status = 200) => {
    const value = await send("projects", { requestId: uuid(), expectedRevision: rev, ...change }, status);
    if (status === 200) rev++;
    return value;
  };
  const save = (previous, project) => post({ action: "saveProject", previous, project });
  assert.equal((await save(null, p)).history[0].percent, 75);
  p.tracking.method = "agent";
  assert.equal((await save("Orbit", p)).history[0].percent, null);
  await post({ action: "propose", report: { ...propose, evidence: [] } }, 400);
  const submitted = await post({ action: "propose", report: propose });
  assert.equal(submitted.history[0].percent, null);
  await post({ action: "propose", report: propose }, 409);
  const review = { action: "review", reportId: submitted.reports[0].id, approved: 60 };
  assert.equal((await post(review)).history[0].percent, 60);
  await post(review, 409);
  const pending = await post({
    action: "propose",
    report: { ...propose, observedAt: "2026-03-02T18:00:00Z" },
  });
  assert.equal(
    (await post({ action: "review", reportId: pending.reports[0].id, approved: null })).history[0].percent,
    60,
  );
  p.tracking.method = "hybrid";
  p.name = "Renamed";
  const updated = await save("Orbit", p);
  assert.equal(updated.history[0].percent, 68);
  assert(updated.reports.every((row) => row.project === p.name));
  await restart();
  assert.deepEqual(await send("todos"), updated);
  p.tracking = { method: "manual", manual: 27 };
  assert.equal((await save("Renamed", p)).history[0].percent, 27);
  const deleted = await post({ action: "removeProject", previous: p.name });
  assert.deepEqual(deleted.history, []);
  assert.deepEqual(deleted.reports, []);
});

test("project links reject cycles, invalid dates and missing items, follow renames and release on removal", async (t) => {
  const { send, restart } = await isolated(t);
  const project = (name, depends = []) => ({
    name,
    repository: "",
    release: "",
    milestones: [],
    color: "mint",
    cover: null,
    target: null,
    links: [],
    tracking: { depends },
  });
  let rev = 0;
  const save = async (p, previous = null, status = 200) => {
    const value = await send(
      "projects",
      { requestId: uuid(), expectedRevision: rev, action: "saveProject", previous, project: p },
      status,
    );
    if (status === 200) rev++;
    return value;
  };
  await save(project("Layout", ["Site"]), null, 409);
  await save({ ...project("Design"), target: "2026-03-20", tracking: { start: "2027-03-19" } }, null, 400);
  await save(project("Core"));
  await save(project("Web", ["Core"]));
  await save(project("Publish", ["Web", "Core"]));
  await save(project("Core", ["Publish"]), "Core", 409);
  await save(project("Web", ["Web"]), "Web", 409);
  const state = await save(project("Shared"), "Core");
  assert.deepEqual(state.projects[0].tracking.depends, ["Web", "Shared"]);
  await restart();
  const after = await send("projects", {
    requestId: uuid(),
    expectedRevision: rev,
    action: "removeProject",
    previous: "Shared",
  });
  assert.deepEqual(after.projects[0].tracking.depends, ["Web"]);
  assert.deepEqual(after.projects[1].tracking.depends, []);
});
