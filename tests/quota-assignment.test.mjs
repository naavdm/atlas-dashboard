import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { quotaAssignment, undoQuotaAssignment } = await moduleAt("src/shared/quota-assignment.ts");
const { blankProject } = await moduleAt("src/shared/tracking.ts");
const target = { origin: uuid(), session: "a1b2c3", source: "codex" };
const project = { name: "Orbit", id: uuid() };

test("only identifiable sessions on the selected reader can receive a new project", () => {
  const prior = { ...target, id: uuid(), project: "", jobId: uuid() };
  for (const patch of [{ session: "" }, { origin: undefined }, { source: "manual" }])
    assert.equal(quotaAssignment({ ...target, ...patch }, undefined, project, uuid()), undefined);
  for (const patch of [{ session: "another" }, { origin: uuid() }, { source: "claude" }, { project: "Other" }])
    assert.equal(quotaAssignment(target, { ...prior, ...patch }, project, uuid()), undefined);
  assert.equal(quotaAssignment(target, prior, { ...project, archived: true }, uuid()), undefined);
  const link = quotaAssignment(target, prior, project, uuid());
  assert.deepEqual(link.data, { ...prior, project: project.name });
  assert.deepEqual(undoQuotaAssignment(link.data, link.data), { action: "assignments", data: prior });
});

test("undo ignores other readers, replacement links and automation edits", () => {
  const { data } = quotaAssignment({ ...target, source: "claude" }, undefined, project, uuid());
  assert.deepEqual(undoQuotaAssignment(data, data), { action: "remove", collection: "assignments", id: data.id });
  assert.equal(undoQuotaAssignment(data), undefined);
  for (const patch of [{ id: uuid() }, { session: "other" }, { source: "codex" }, { jobId: uuid() },
    { origin: uuid() }, { project: "Other" }])
    assert.equal(undoQuotaAssignment(data, { ...data, ...patch }), undefined);
});

test("server checks live project identity, archive status and revision before writing", async (t) => {
  const { send, restart } = await isolated(t);
  const save = async (expectedRevision, previous, project) => (await send("projects", {
    requestId: uuid(), action: "saveProject", expectedRevision, previous, project,
  })).projects[0];
  const choice = await save(0, null, blankProject("Orbit", "mint"));
  const write = (expectedRevision, change, status = 200) =>
    send("planner", { requestId: uuid(), expectedRevision, change }, status);
  const change = quotaAssignment(target, undefined, choice, uuid());
  for (const projectId of [null, uuid()]) await write(0, { ...change, projectId }, 409);
  await write(0, { ...change, data: { ...change.data, project: "Different" } }, 409);
  await save(1, choice.name, { ...choice, archived: true });
  await write(0, change, 409);
  await save(2, choice.name, { ...choice, archived: false });
  await write(0, change);
  await restart();
  const saved = (await send("planner")).assignments[0].data;
  assert.equal(saved.project, "Orbit");
  const undo = undoQuotaAssignment(change.data, saved);
  await write(0, undo, 409);
  assert.equal((await write(1, undo)).assignments.length, 0);
});

test("undo restores the original automation-only link and leaves another reader unchanged", async (t) => {
  const { send } = await isolated(t);
  const choice = (await send("projects", { requestId: uuid(), action: "saveProject", expectedRevision: 0,
    previous: null, project: blankProject("Orbit", "mint") })).projects[0];
  const write = (expectedRevision, change) => send("planner", { requestId: uuid(), expectedRevision, change });
  const prior = { ...target, id: uuid(), project: "", jobId: uuid() };
  const other = { ...prior, id: uuid(), origin: uuid(), project: "Elsewhere" };
  await write(0, { action: "assignments", data: other });
  await write(1, { action: "assignments", data: prior });
  const change = quotaAssignment(target, prior, choice, uuid());
  const after = await write(2, change);
  const current = after.assignments.find(({ data }) => data.id === prior.id).data;
  assert.equal(current.jobId, prior.jobId);
  const restored = await write(3, undoQuotaAssignment(change.data, current));
  assert.deepEqual(restored.assignments.find(({ data }) => data.id === prior.id).data, prior);
  assert.deepEqual(restored.assignments.find(({ data }) => data.id === other.id).data, other);
});
