import { test } from "node:test";
import { createHash, randomUUID as uuid } from "node:crypto";
import { readFile, writeFile, stat } from "node:fs/promises";
import { join } from "node:path";
import files from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";

const project = (name) => ({
  name,
  color: "mint",
  cover: null,
  repository: "",
  release: "",
  target: null,
  links: [],
  milestones: [],
});
const attrs = (expectedRevision) => ({ expectedRevision, requestId: uuid() });
async function fixture(t) {
  const env = await isolated(t);
  const { send, root, companyId } = env;
  const file = (key) => join(root, companyId, key + ".json");
  const read = async (key) => JSON.parse(await readFile(file(key), "utf8"));
  const goal = {
    id: uuid(),
    title: "Build",
    description: "",
    color: "iris",
    project: "Atlas",
    source: "linked",
    target: 8,
    unit: "tasks",
    archived: false,
    parent: null,
    routine: null,
    due: null,
  };
  await send("planner", { ...attrs(0), change: { action: "goals", data: goal } });
  await send("planner", {
    ...attrs(1),
    change: {
      action: "notes",
      data: { id: uuid(), title: "Next", color: "ocean", project: "Atlas", body: "Plan", pinned: false },
    },
  });
  await send("projects", { ...attrs(0), action: "saveProject", previous: null, project: project("Atlas") });
  const task = { id: uuid(), title: "Verify", dueDate: null, project: "Atlas", meta: { goal: goal.id } };
  await send("todos", { ...attrs(1), action: "create", ...task });
  const rename = { ...attrs(2), action: "saveProject", previous: "Atlas", project: project("Ion") };
  return { ...env, file, read, rename, goal, task };
}
test("a rename follows cross-page links, preserves history and detects stale writes", async (t) => {
  const { send, restart, rename, goal, task } = await fixture(t);
  await send("projects", rename);
  await send("projects", rename);
  await restart();
  const planner = await send("planner");
  assert.equal(planner.notes[0].data.project, "Ion");
  assert.equal(planner.goals[0].data.project, "Ion");
  assert.equal(planner.revision, 3);
  assert.equal((await send("todos")).items[0].project, "Ion");
  const change = { action: "remove", collection: "goals", id: goal.id };
  await send("planner", { ...attrs(2), change }, 409);
  await send("planner", { ...attrs(3), change });
  const todos = await send("todos");
  assert.equal(todos.revision, 4);
  assert.equal(todos.items[0].meta.goal, null);
  await send("todos", { ...attrs(4), action: "edit", ...task }, 409);
});
test("interrupted linked updates roll forward without rewriting unrelated records", async (t) => {
  const { send, restart, file, read, rename } = await fixture(t);
  const before = await read("planner");
  await send("projects", rename);
  const next = { todos: await read("todos"), planner: await read("planner") };
  const hash = createHash("sha256").update(JSON.stringify(next)).digest("hex");
  await writeFile(file("linked-update"), JSON.stringify({ version: 1, next, hash }));
  await writeFile(file("planner"), JSON.stringify(before));
  await restart();
  assert.equal((await send("planner")).notes[0].data.project, "Ion");
  await assert.rejects(stat(file("linked-update")), { code: "ENOENT" });
  await send("planner", {
    ...attrs(3),
    change: {
      action: "links",
      data: { id: uuid(), url: "https://github.com", title: "Code", color: "rose" },
    },
  });
  await writeFile(file("linked-update"), JSON.stringify({ version: 1, next, hash }));
  await restart();
  assert.equal((await send("/api/companies", undefined, 503)).code, "startup-recovery");
  assert.equal((await send("/api/workspace/startup")).state, "records");
  await send("planner", undefined, 503);
  assert.equal((await read("planner")).links[0].data.title, "Code");
});

test("A goal following a project cannot become orphaned after a rename, deletion, conflict or restart", async (t) => {
  const { send, restart } = await isolated(t);
  const data = {
    id: uuid(),
    title: "Beta goal",
    description: "",
    color: "iris",
    project: "First",
    source: "project",
    target: 75,
    unit: "%",
    archived: false,
    parent: null,
    routine: null,
    due: null,
  };
  const save = { ...attrs(0), change: { action: "goals", data } };
  await send("planner", save, 409);
  await send("projects", { ...attrs(0), action: "saveProject", previous: null, project: project("First") });
  await send("planner", save);
  await send("projects", {
    ...attrs(1),
    action: "saveProject",
    previous: "First",
    project: project("Second"),
  });
  await restart();
  assert.equal((await send("planner")).goals[0].data.project, "Second");
  const remove = { ...attrs(2), action: "removeProject", previous: "Second" };
  assert.match((await send("projects", remove, 409)).error, /goals/);
  await send("planner", {
    ...attrs(2),
    change: { action: "goals", data: { ...data, source: "manual", project: "" } },
  });
  await send("projects", remove);
  assert.equal((await send("todos")).projects.length, 0);
});
test("a focus finish follows stable project identity and rejects a removed/replaced project", async (t) => {
  const { send, rename } = await fixture(t);
  const projectId = (await send("todos")).projects[0].id;
  assert.ok(projectId);
  const data = {
    id: uuid(),
    kind: "focus",
    project: "Atlas",
    title: "Focus session",
    at: new Date(Date.now() - 10000).toISOString(),
    minutes: 25,
  };
  await send("projects", rename);
  const cmd = { ...attrs(3), change: { action: "time", data, projectId } };
  await send("planner", cmd);
  assert.equal((await send("planner")).time[0].data.project, "Ion");
  await send("projects", { ...attrs(3), action: "removeProject", previous: "Ion" });
  await send("projects", { ...attrs(4), action: "saveProject", previous: null, project: project("Ion") });
  // A retry after a successful commit is still idempotent.
  await send("planner", cmd);
  const state = await send("planner");
  await send(
    "planner",
    { ...attrs(state.revision), change: { ...cmd.change, data: { ...data, id: uuid() } } },
    409,
  );
  assert.equal((await send("planner")).time.length, 1);
});
test("archiving remains available for projects linked to filtered task, milestone and time goals", async (t) => {
  const { send, goal } = await fixture(t);
  for (const source of ["tasks", "milestones", "focus"]) {
    const state = await send("planner");
    await send("planner", {
      ...attrs(state.revision),
      change: { action: "goals", data: { ...goal, source } },
    });
    await send("projects", { ...attrs(2), action: "removeProject", previous: "Atlas" }, 409);
  }
  await send("projects", {
    ...attrs(2),
    action: "saveProject",
    previous: "Atlas",
    project: { ...project("Atlas"), archived: true },
  });
  assert.equal((await send("todos")).projects[0].archived, true);
});
test("existing checks before a shifted start can be corrected or cleared, without enabling new checks there", async (t) => {
  const { send } = await isolated(t);
  const data = {
    id: uuid(),
    title: "Morning walk",
    description: "",
    color: "mint",
    start: "2025-01-01",
    time: null,
    weeklyTarget: 2,
    schedule: { unit: "day", every: 1 },
    archived: false,
  };
  const check = { action: "check", id: data.id, day: data.start, result: "done" };
  const put = (n, change, code) => send("planner", { ...attrs(n), change }, code);
  await put(0, { action: "routines", data });
  await put(1, check);
  await put(2, { action: "routines", data: { ...data, start: "2025-01-02" } });
  await put(3, { ...check, result: "skip" });
  await put(4, { ...check, result: null });
  await put(5, check, 400);
  assert.equal((await send("planner")).checks.length, 0);
});

test("project widgets follow a rename and keep their slot without broadening after deletion or name reuse", async (t) => {
  const { send, restart } = await isolated(t);
  const old = { ...project("Orion"), target: "2030-01-03" };
  await send("projects", { ...attrs(0), action: "saveProject", previous: null, project: old });
  const projectId = (await send("todos")).projects[0].id;
  const widget = {
    slot: "customA",
    title: "Filtered work",
    project: old.name,
    id: uuid(),
    color: "mint",
    source: "checklist",
    chart: "number",
    filter: "open",
    summary: "sum",
    days: "7",
    target: null,
    unit: "",
    values: [{ day: "2026-02-01", value: 5 }],
  };
  const { filter, ...base } = widget;
  const timer = { ...base, id: uuid(), slot: "customB", source: "countdown", countdown: { kind: "project" } };
  const cost = { ...base, id: uuid(), slot: "customC", source: "cost", unit: "USD" };
  for (const [i, w] of [widget, timer, cost].entries()) {
    await send("planner", { ...attrs(i), change: { action: "widgets", projectId, data: w } });
  }
  await send("projects", {
    ...attrs(1),
    action: "saveProject",
    previous: old.name,
    project: { ...old, name: "Flight" },
  });
  const afterRename = (await send("planner")).widgets;
  assert.equal(afterRename.length, 3);
  assert(afterRename.every((w) => w.data.project === "Flight"));
  const remove = { ...attrs(2), action: "removeProject", previous: "Flight" };
  await send("projects", remove);
  await send("projects", { ...attrs(3), action: "saveProject", previous: null, project: old });
  await send("projects", remove);
  await restart();
  const after = await send("planner");
  assert.equal(after.widgets.length, 3);
  for (const { data } of after.widgets) {
    assert.equal(data.awaitingProject, true);
    assert.equal(data.project, "");
    assert.deepEqual(data.values, widget.values);
  }
  const relink = { action: "widgets", data: widget, projectId };
  await send("planner", { ...attrs(after.revision), change: relink }, 409);
  const replacement = (await send("todos")).projects[0].id;
  assert.notEqual(replacement, projectId);
  await send("planner", { ...attrs(after.revision), change: { ...relink, projectId: replacement } });
  const ready = (await send("planner")).widgets.find((w) => w.data.slot === "customA").data;
  assert.equal(ready.project, old.name);
  assert.equal(ready.awaitingProject, undefined);
});

test("linked recovery verifies the saved format before applying task defaults from a newer build", async (t) => {
  const { send, restart, file, read, rename } = await fixture(t);
  const oldPlanner = await read("planner");
  await send("projects", rename);
  const next = { todos: await read("todos"), planner: await read("planner") };
  // This format omitted an optional default. The other file was still in
  // its previous revision when the process stopped.
  delete next.todos.items[0].meta.minutes;
  const hash = createHash("sha256").update(JSON.stringify(next)).digest("hex");
  await writeFile(file("linked-update"), JSON.stringify({ version: 1, next, hash }));
  await writeFile(file("planner"), JSON.stringify(oldPlanner));
  await restart();
  assert.equal((await send("planner")).notes[0].data.project, "Ion");
  const task = (await send("todos")).items[0];
  assert.equal(task.project, "Ion");
  assert.equal(task.meta.minutes, 0);
  await assert.rejects(stat(file("linked-update")), { code: "ENOENT" });
  await restart();
  assert.equal((await send("todos")).items.length, 1);
});

test("incomplete and checksum-invalid linked updates block writes without changing either store", async (t) => {
  const { send, restart, file, read, rename } = await fixture(t);
  const oldPlanner = await read("planner");
  await send("projects", rename);
  const next = { todos: await read("todos"), planner: await read("planner") };
  await writeFile(file("planner"), JSON.stringify(oldPlanner));
  const hash = createHash("sha256").update(JSON.stringify(next)).digest("hex");
  const modified = structuredClone(next);
  delete modified.todos.items[0].meta.minutes;
  for (const raw of [
    "null",
    JSON.stringify({ version: 1, next: modified, hash }),
    JSON.stringify({ version: 1, hash }),
    "{",
  ]) {
    await writeFile(file("linked-update"), raw);
    await restart();
    assert.equal((await send("/api/companies", undefined, 503)).code, "startup-recovery");
    await send("projects", rename, 503);
    assert.deepEqual(await read("planner"), oldPlanner);
    assert.deepEqual(await read("todos"), next.todos);
    assert.equal(await readFile(file("linked-update"), "utf8"), raw);
  }
});

test(
  "linked updates keep the journal through a directory I/O failure and recover exactly once",
  { skip: process.platform !== "linux" && "Linux directory sync only" },
  async (t) => {
    const { root, companyId, send, restart, file, read, rename } = await fixture(t);
    const original = files.open,
      folder = join(root, companyId);
    let barriers = 0;
    const before = await read("todos");
    // Exercise an I/O failure on the durable journal barrier. It must abort
    // before publishing either half of the rename. Leave a valid transaction.
    files.open = async function (path, flags, ...rest) {
      if (path !== folder || flags !== "r") return original(path, flags, ...rest);
      return {
        async sync() {
          barriers++;
          throw Object.assign(new Error("synthetic private detail"), { code: "EIO" });
        },
        async close() {},
      };
    };
    syncBuiltinESMExports();
    try {
      const response = await send("projects", rename, 503);
      assert.match(response.error, /storage/);
      assert(!response.error.includes("synthetic"));
      assert.deepEqual(await read("todos"), before);
      assert.equal((await read("planner")).notes[0].data.project, "Atlas");
      assert.equal((await read("linked-update")).version, 1);
      assert.equal(barriers, 1);
    } finally {
      files.open = original;
      syncBuiltinESMExports();
    }
    await restart();
    await send("projects", rename);
    assert.equal((await send("planner")).notes[0].data.project, "Ion");
    assert.equal((await send("todos")).items[0].project, "Ion");
    assert.equal((await send("planner")).revision, 3);
    await assert.rejects(stat(file("linked-update")), { code: "ENOENT" });
  },
);
test("a restore right after a failed linked write snapshots the complete rename before switching", async (t) => {
  const { root, send, file, read, rename } = await fixture(t);
  const old = await send("recovery", { action: "snapshot", label: "Initial" });
  const original = files.rename;
  files.rename = async function (from, to) {
    if (to === file("planner")) throw Object.assign(Error("test interruption"), { code: "ENOSPC" });
    return original(from, to);
  };
  syncBuiltinESMExports();
  try {
    await send("projects", rename, 503);
    assert.equal((await read("todos")).items[0].project, "Ion");
    assert.equal((await read("planner")).notes[0].data.project, "Atlas");
    assert.equal((await read("linked-update")).version, 1);
  } finally {
    files.rename = original;
    syncBuiltinESMExports();
  }
  const result = await send("recovery", { action: "restore", id: old.id });
  const saved = async (name) =>
    JSON.parse(await readFile(join(root, "recovery", result.point.id, name + ".json"), "utf8"));
  assert.equal((await saved("todos")).items[0].project, "Ion");
  assert.equal((await saved("planner")).notes[0].data.project, "Ion");
  assert.equal((await saved("planner")).goals[0].data.project, "Ion");
  await assert.rejects(stat(file("linked-update")), { code: "ENOENT" });
  assert.equal((await send("/api/workspace/atlas/owner/todos/" + result.id)).items[0].project, "Atlas");
});
