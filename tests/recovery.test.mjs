import { test } from "node:test";
import { randomUUID as uuid } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";

const task = (title, expectedRevision) => ({
  action: "create",
  title,
  project: "",
  dueDate: null,
  id: uuid(),
  requestId: uuid(),
  expectedRevision,
});
const endpoint = (kind, id) => "/api/workspace/atlas/owner/" + kind + "/" + id;
test("local restore verifies all files, retains pre-restore folder and blocks stale tabs", async (t) => {
  const { root, companyId, send, restart } = await isolated(t);
  await send("todos", task("Task 1", 0));
  const p = await send("recovery", { action: "snapshot", label: "Point A" });
  assert.equal((await send("recovery", { action: "check", id: p.id })).id, p.id);
  await send("todos", task("Task 2", 1));
  const before = await readFile(join(root, companyId, "todos.json"), "utf8");
  const reply = await send("recovery", { action: "restore", id: p.id });
  assert.notEqual(reply.id, companyId);
  assert.equal(reply.from, companyId);
  assert.equal((await send(endpoint("todos", reply.id))).items.length, 1);
  await send("todos", task("stale", 2), 404);
  assert.equal(await readFile(join(root, companyId, "todos.json"), "utf8"), before);
  await restart();
  assert.equal((await send("/api/companies"))[0].id, reply.id);
  assert.equal((await send(endpoint("recovery", reply.id))).points.length, 2);
  const undo = await send(endpoint("recovery", reply.id), { action: "restore", id: reply.point.id });
  assert.equal((await send(endpoint("todos", undo.id))).items.length, 2);
});
test("damaged backup and bad imports leave workspace pointer unchanged", async (t) => {
  const { root, companyId, send, restart } = await isolated(t);
  const snap = await send("recovery", { action: "snapshot", label: "Point A" });
  await writeFile(join(root, "recovery", snap.id, "layouts.json"), "{}");
  await send("recovery", { action: "check", id: snap.id }, 400);
  await send("recovery", { action: "restore", id: snap.id }, 400);
  await send("recovery", { action: "restore", id: "../other" }, 400);
  const archive = await send("portable");
  await send("recovery", { action: "import", archive: { ...archive, version: 99 } }, 400);
  const id = uuid();
  archive.todos.items = [
    {
      id,
      title: "loop",
      dueDate: null,
      project: "",
      createdAt: new Date().toISOString(),
      completedAt: null,
      meta: { depends: [id] },
    },
  ];
  await send("recovery", { action: "import", archive }, 400);
  archive.todos.items[0].meta = { goal: uuid() };
  await send("recovery", { action: "import", archive }, 400);
  await restart();
  assert.equal((await send("/api/companies"))[0].id, companyId);
  assert.equal((await send("todos")).items.length, 0);
});
test("portable data includes manual records and excludes private sources, credentials and provider caches", async (t) => {
  const { send, restart } = await isolated(t, "developer");
  await send("recovery", { action: "rename", name: "New name" });
  const data = { id: uuid(), title: "Local note", color: "iris", body: "My text", project: "", pinned: true };
  await send("planner", { change: { action: "notes", data }, requestId: uuid(), expectedRevision: 0 });
  await send("connections", {
    action: "connect",
    config: {
      id: uuid(),
      source: "github",
      enabled: false,
      label: "CONFIDENTIAL",
      minutes: 0,
      target: "owner/CONFIDENTIAL",
    },
    token: "secret-key",
  });
  const archive = await send("portable");
  assert.doesNotMatch(JSON.stringify(archive), /CONFIDENTIAL|secret-key/);
  const { id } = await send("recovery", { action: "import", archive });
  await restart();
  assert.equal((await send("/api/companies"))[0].name, "New name");
  assert.deepEqual((await send(endpoint("planner", id))).notes[0].data, data);
  assert.deepEqual((await send(endpoint("connections", id))).sources, []);
  assert.deepEqual((await send(endpoint("home-layouts", id))).preferences, archive.home);
});

test("trusted first run can open a valid archive, reject malformed input and serialize competing setup tabs", async (t) => {
  let archive;
  await t.test("export from a separate installation", async (x) => {
    const donor = await isolated(x, "developer");
    await donor.send("todos", task("Transferred", 0));
    archive = await donor.send("portable");
  });
  const { send, restart } = await isolated(t, null);
  const target = "/api/workspace/setup-import";
  await send(target, { ...archive, extra: 1 }, 400);
  await send(target, { ...archive, deadlines: { ...archive.deadlines, selectedId: uuid() } }, 400);
  assert.deepEqual(await send("/api/companies"), []);
  await restart();
  assert.deepEqual(await send("/api/companies"), []);
  const [created] = await Promise.all([
    send(target, archive, 201),
    send("/api/workspace/setup", { name: "Other tab", starter: "planner" }, 409),
    send(target, archive, 409),
  ]);
  await send(target, archive, 409);
  await restart();
  assert.equal((await send("/api/companies"))[0].id, created.companyId);
  assert.deepEqual((await send(endpoint("home-layouts", created.companyId))).preferences, archive.home);
  assert.equal((await send(endpoint("todos", created.companyId))).items[0].title, "Transferred");
  assert.deepEqual(await send(endpoint("workspaces", created.companyId)), []);
});
test("keeping both workspaces preserves the source, separate histories and old tab protection", async (t) => {
  const { companyId, send, restart, root } = await isolated(t);
  await send("todos", task("Before import", 0));
  const archive = await send("portable");
  const point = await send("recovery", { action: "snapshot", label: "Original" });
  await send("todos", task("Later edit", 1));
  const before = await readFile(join(root, companyId, "todos.json"), "utf8");
  const args = { action: "import", archive, keepBoth: true };
  await send("recovery", args, 409);
  assert.deepEqual(await send("workspaces"), []);
  assert.equal((await send("recovery")).points.length, 1);
  const added = await send("recovery", { ...args, archive: { ...archive, name: "Travelling" } });
  const use = (key, cmd, status = 200) => send(endpoint(key, added.id), cmd, status);
  await send("todos", task("Stale", 2), 404);
  assert.equal((await use("todos")).items.length, 1);
  assert.deepEqual((await use("recovery")).points, []);
  await use("recovery", { action: "restore", id: point.id }, 400);
  await use("recovery", { action: "import", archive }, 409);
  assert.equal((await use("workspaces"))[0].id, companyId);
  await restart();
  assert.equal((await send("/api/companies"))[0].id, added.id);
  await use("workspaces", { action: "switch", id: companyId });
  assert.equal((await send("todos")).items.length, 2);
  assert.equal(await readFile(join(root, companyId, "todos.json"), "utf8"), before);
  assert.equal((await send("recovery")).points.length, 2);
  assert.equal((await send("workspaces"))[0].id, added.id);
});

test("restores avoid another workspace's name and keep peers intact, including startup recovery", async (t) => {
  const { companyId, root, send, restart } = await isolated(t);
  await send("todos", task("First", 0));
  const point = await send("recovery", { action: "snapshot", label: "Initial name" });
  await send("recovery", { action: "rename", name: "Workshop" });
  const peer = await send("workspaces", { action: "create", name: point.name, starter: "full" });
  await send(endpoint("todos", peer.id), task("Separate", 0));
  await send(endpoint("workspaces", peer.id), { action: "switch", id: companyId });
  const restored = await send("recovery", { action: "restore", id: point.id });
  const verify = async (id) => {
    await restart();
    const [active] = await send("/api/companies");
    assert.equal(active.name, "Workshop");
    assert.equal(active.id, id);
    assert.equal((await send(endpoint("todos", id))).items[0].title, "First");
    const peers = await send(endpoint("workspaces", id));
    assert.deepEqual(
      peers.map((p) => [p.id, p.name]),
      [[peer.id, point.name]],
    );
  };
  await verify(restored.id);
  await writeFile(join(root, restored.id, "layouts.json"), "invalid fixture");
  await restart();
  const startup = "/api/workspace/startup";
  const { challenge } = await send(startup);
  const repaired = await send(startup, { action: "restore", id: point.id, challenge });
  await verify(repaired.id);
  await send(endpoint("workspaces", repaired.id), { action: "switch", id: peer.id });
  assert.equal((await send(endpoint("todos", peer.id))).items[0].title, "Separate");
});
test("import rejects orphaned reports, history and duplicated reviewer decisions before switching", async (t) => {
  const { companyId, send } = await isolated(t);
  const backup = await send("portable");
  const approved = {
    id: uuid(),
    project: "Retired",
    observedAt: "2025-01-03T08:30:00Z",
    agent: "Synthetic",
    percent: 100,
    approved: 100,
    state: "accepted",
    reviewedAt: "2025-01-03T10:00:00Z",
    summary: "Old release",
    evidence: ["Old proof"],
    blockers: [],
  };
  const history = { name: "Retired", percent: 100, at: approved.observedAt, basis: "Old proof" };
  for (const entry of [
    { reports: [approved] },
    { history: [history] },
    {
      reports: [approved, approved],
      projects: [
        {
          name: "Retired",
          color: "mint",
          cover: null,
          target: null,
          repository: "",
          release: "",
          milestones: [],
          links: [],
        },
      ],
    },
  ]) {
    const archive = { ...backup, todos: { ...backup.todos, ...entry } };
    const issue = await send("recovery", { action: "import", archive }, 400);
    assert.match(issue.error ?? issue.message ?? "", /report|progress/i);
  }
  assert.equal((await send("/api/companies"))[0].id, companyId);
  assert.deepEqual((await send("recovery")).points, []);
});

test("listing completed snapshots never blocks a subsequent workspace edit", async (t) => {
  const { send } = await isolated(t);
  const point = await send("recovery", { action: "snapshot", label: "Before setup" });
  for (let i = 0; i < 5; i++) {
    const [list] = await Promise.all([
      send("recovery"),
      send("todos", task("Task " + i, i)),
      send("recovery"),
    ]);
    assert.deepEqual(
      list.points.map((p) => p.id),
      [point.id],
    );
  }
  assert.equal((await send("todos")).items.length, 5);
});
