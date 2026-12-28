import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { progress } = await moduleAt("src/shared/tracking.ts");
const { makeSnapshot, projectSnapshot } = await moduleAt("src/shared/agent-context.ts");
const { milestoneStatus } = await moduleAt("src/shared/milestones.ts");
const { workQueue, projectAction } = await moduleAt("src/shared/project-work.ts");
const base = () => ({
  name: "Orbit",
  release: "",
  repository: "",
  target: null,
  cover: null,
  links: [],
  color: "mint",
  milestones: [
    { title: "Build", weight: 3, done: false },
    { title: "Launch", done: false },
  ],
});
async function fixture(t, tracking = { method: "weighted" }) {
  const { send, restart } = await isolated(t);
  let data = await send("todos");
  const write = async (path, body, status = 200) => {
    const result = await send(path, { requestId: uuid(), expectedRevision: data.revision, ...body }, status);
    if (status === 200) data = result;
    else assert.equal((await send("todos")).revision, data.revision);
    return result;
  };
  const save = (project, previous = "Orbit", status) =>
    write("projects", { action: "saveProject", previous, project }, status);
  await save({ ...base(), tracking }, null);
  const [a, b, c, other] = [uuid(), uuid(), uuid(), uuid()];
  const task = (body, status) => write("todos", body, status);
  for (const id of [a, b, c, other])
    await task({
      action: "create",
      title: "QA " + id.slice(0, 4),
      id,
      dueDate: null,
      project: id === other ? "Other" : "Orbit",
    });
  const current = () => data.projects[0];
  const command = (ids, opts = {}) => ({
    action: "milestoneWork",
    projectName: current().name,
    projectId: current().id,
    choice: { index: 0, title: "Build", mode: "automatic", ids, signOff: false, ...opts },
  });
  const link = (ids, opts, status) => write("projects", command(ids, opts), status);
  const complete = (id, done = true) => task({ action: "complete", id, done });
  return {
    send,
    restart,
    a,
    b,
    c,
    other,
    write,
    save,
    task,
    command,
    link,
    complete,
    current,
    state: () => data,
    step: () => current().milestones[0],
  };
}
test("automatic delivery follows linked tasks and reopens on reversal across restart", async (t) => {
  const f = await fixture(t);
  const { a, b, c } = f;
  await f.link([a, b]);
  await f.complete(a);
  await f.complete(c);
  assert.equal(f.step().done, false);
  assert.equal(milestoneStatus(f.step(), new Map(f.state().items.map((t) => [t.id, t]))).completed, 1);
  await f.complete(b);
  assert.equal(f.step().done, true);
  assert.equal(f.state().history[0].percent, 75);
  await f.restart();
  assert.deepEqual((await f.send("todos")).projects[0], f.current());
  await f.complete(a, false);
  assert.equal(f.step().done, false);
  assert.equal(f.state().history[0].percent, 0);
});
test("manual approval is distinct from readiness and must be renewed after reopening", async (t) => {
  const f = await fixture(t);
  const { a, b } = f;
  const mode = { mode: "review" };
  await f.link([a], mode);
  await f.link([a], { ...mode, signOff: true }, 409);
  await f.complete(a);
  assert.equal(f.step().done, false);
  const work = workQueue(
    f.state().items.filter((t) => t.project === "Orbit"),
    f.state().items,
    "2026-12-22",
  );
  assert.equal(projectAction(f.current(), work, []).kind, "steps");
  await f.link([a], { ...mode, signOff: true });
  assert.equal(f.step().done, true);
  await f.complete(a, false);
  await f.complete(a);
  assert.equal(f.step().done, false);
  await f.link([a], { ...mode, signOff: true });
  await f.link([a, b], mode);
  assert.equal(f.step().done, false);
  await f.link([], { mode: "manual" });
  assert.equal(f.step().work, undefined);
  assert.equal(f.state().items.length, 4);
});
test("scope loss on deletion or reassignment needs explicit review and cannot accidentally complete work", async (t) => {
  const f = await fixture(t);
  const { a, b } = f;
  await f.link([a, b]);
  await f.complete(a);
  await f.task({ action: "remove", id: b });
  assert.deepEqual(f.step().work, { mode: "automatic", ids: [a], needsReview: true });
  assert.equal(f.step().done, false);
  await f.link([a]);
  assert.equal(f.step().done, true);
  await f.task({ action: "batch", ids: [a], patch: { project: "Other" } });
  assert.deepEqual(f.step().work.ids, []);
  assert.equal(f.step().work.needsReview, true);
  assert.equal(f.step().done, false);
  await f.link([a], {}, 409);
});
test("task identity, project ownership, unique assignment, stale edits and request replay", async (t) => {
  const f = await fixture(t);
  const { a, b, other } = f;
  await f.link([other], {}, 409);
  await f.link([uuid()], {}, 409);
  await f.link([a, a], {}, 400);
  await f.link([], {}, 400);
  await f.link([a], { title: "Changed" }, 409);
  await f.write("projects", { ...f.command([a]), projectId: uuid() }, 409);
  const body = { ...f.command([a]), expectedRevision: f.state().revision, requestId: uuid() };
  const saved = await f.write("projects", body);
  assert.deepEqual(await f.send("projects", body), saved);
  await f.link([a], { index: 1, title: "Launch" }, 409);
  await f.write("projects", { ...f.command([b]), expectedRevision: body.expectedRevision }, 409);
  const bad = structuredClone(f.current());
  bad.milestones[0].done = true;
  await f.save(bad, "Orbit", 409);
  await f.save({ ...f.current(), archived: true });
  await f.link([b], {}, 409);
});
test("renaming a project and milestone keeps links, manual milestones and history intact", async (t) => {
  const f = await fixture(t);
  const { a } = f;
  await f.link([a]);
  const p = structuredClone(f.current());
  p.milestones[0].title = "Publish";
  p.milestones[1].done = true;
  await f.save({ ...p, name: "Second" });
  await f.complete(a);
  assert.equal(f.state().items.find((t) => t.id === a).project, "Second");
  assert.equal(f.step().title, "Publish");
  assert.equal(f.step().done, true);
  assert.equal(f.state().history[0].percent, 100);
  assert(f.state().history.every((h) => h.name === "Second"));
});
test("same-size reassignment changes the scope without retaining task IDs in history", async (t) => {
  const f = await fixture(t);
  await f.link([f.a]);
  const first = f.state().history[0];
  await f.link([f.b]);
  const last = f.state().history[0];
  assert.notEqual(first.calculation.scope, last.calculation.scope);
  assert.equal(first.percent, last.percent);
  assert(!JSON.stringify(last).includes(f.b));
});
test("hybrid weights and tasks count each linked task just once, including a fully linked project", async (t) => {
  const f = await fixture(t, { method: "hybrid", hybrid: ["weighted", "tasks"] });
  const { a, b, c } = f;
  await f.link([a, b]);
  await f.complete(a);
  const reading = () =>
    progress(
      f.current(),
      f.state().items.filter((t) => t.project === "Orbit"),
    );
  assert.equal(reading().value, 0);
  assert.deepEqual(reading().parts[1], { source: "tasks", done: 0, total: 1, excluded: 2 });
  await f.complete(c);
  assert.equal(reading().value, 50);
  await f.complete(b);
  assert.equal(reading().value, 88);
  await f.link([a, b, c]);
  assert.equal(reading().value, 75);
  assert.deepEqual(reading().missing, []);
  assert.equal(f.state().history[0].percent, 75);
  await f.save({ ...f.current(), tracking: { method: "tasks" } });
  assert.equal(reading().value, 100);
  await f.save({ ...f.current(), tracking: { method: "manual", manual: 61 } });
  assert.equal(reading().value, 61);
});
test("private snapshots disclose links only at the selected level, never raw task IDs or notes", () => {
  const id = uuid(),
    p = base();
  p.milestones[0].work = { mode: "review", ids: [id] };
  const task = {
    id,
    project: "Orbit",
    title: "Private work",
    dueDate: null,
    meta: { description: "Secret note" },
  };
  const take = (withTasks, withMilestones) =>
    makeSnapshot(p, [task], 0, {
      channel: uuid(),
      access: "read",
      withTasks,
      withMilestones,
      capturedAt: new Date().toISOString(),
    });
  assert.equal(take(false, false).milestonesDetail, undefined);
  assert.equal(take(true, false).openTasks[0].milestoneNumber, undefined);
  const only = take(false, true);
  assert(!JSON.stringify(only).includes("Private work"));
  assert.deepEqual(only.milestonesDetail[0].linked.tasks, { total: 1, done: 0 });
  const both = take(true, true);
  assert.equal(both.openTasks[0].milestoneNumber, 1);
  assert(!JSON.stringify(both).includes(id));
  assert(!JSON.stringify(both).includes("Secret note"));
  both.openTasks[0].milestoneNumber = 2;
  assert.equal(projectSnapshot.safeParse(both).success, false);
  task.completedAt = "2026-12-21T00:00:00Z";
  assert.equal(take(false, true).milestonesDetail[0].linked.state, "Ready for sign-off");
});
test("recovery validates linked task membership and completion evidence before switching workspace", async (t) => {
  const f = await fixture(t);
  await f.link([f.a, f.b]);
  const archive = await f.send("portable");
  for (const corrupt of [
    (m) => {
      m[0].work.ids = [f.other];
    },
    (m) => {
      m[0].work.ids = [uuid()];
    },
    (m) => {
      m[1].work = m[0].work;
    },
    (m) => {
      m[0].done = true;
    },
  ]) {
    const bad = structuredClone(archive);
    corrupt(bad.todos.projects[0].milestones);
    await f.send("recovery", { action: "import", archive: bad }, 400);
  }
  const next = await f.send("recovery", { action: "import", archive });
  const saved = await f.send("/api/workspace/atlas/owner/todos/" + next.id);
  assert.deepEqual(saved.projects[0], f.current());
});

test("a legacy editor cannot silently strip links and explicit removal keeps tasks", async (t) => {
  const f = await fixture(t);
  await f.link([f.a]);
  const draft = structuredClone(f.current());
  delete draft.milestones[0].work;
  await f.save(draft, "Orbit", 409);
  draft.milestones.shift();
  await f.write("projects", { action: "saveProject", project: draft, previous: "Orbit", removedLinks: 1 });
  assert.equal(f.current().milestones.length, 1);
  assert(f.state().items.some((t) => t.id === f.a));
});

test("repeating tasks link one occurrence, never an entire future series", async (t) => {
  const f = await fixture(t);
  await f.task({
    action: "edit",
    id: f.a,
    title: "Weekly",
    project: "Orbit",
    dueDate: "2027-01-03",
    repeat: { unit: "day", every: 1 },
  });
  await f.link([f.a]);
  await f.complete(f.a);
  assert(f.step().done);
  assert.deepEqual(f.step().work.ids, [f.a]);
  assert.equal(f.state().items.length, 5);
  assert.notEqual(f.state().items[0].id, f.a);
});

test("the full task limit fits a link save and a subsequent project edit", async (t) => {
  const { send, root, companyId, restart } = await isolated(t);
  const { writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const data = await send("projects", {
    action: "saveProject",
    previous: null,
    project: base(),
    expectedRevision: 0,
    requestId: uuid(),
  });
  data.items = Array.from({ length: 2000 }, (_, i) => ({
    id: uuid(),
    title: "Build " + i,
    project: "Orbit",
    createdAt: new Date().toISOString(),
    dueDate: null,
    completedAt: null,
  }));
  await writeFile(join(root, companyId, "todos.json"), JSON.stringify({ ...data, version: 1, audit: [] }));
  await restart();
  const linked = await send("projects", {
    action: "milestoneWork",
    projectName: "Orbit",
    projectId: data.projects[0].id,
    requestId: uuid(),
    expectedRevision: data.revision,
    choice: { index: 0, title: "Build", mode: "automatic", ids: data.items.map((t) => t.id), signOff: false },
  });
  const edited = await send("projects", {
    action: "saveProject",
    previous: "Orbit",
    project: { ...linked.projects[0], release: "Next" },
    requestId: uuid(),
    expectedRevision: linked.revision,
  });
  assert.equal(edited.projects[0].milestones[0].work.ids.length, 2000);
});
