import { test } from "node:test";
import { randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";

const task = (title) => ({
  action: "create",
  title,
  project: "",
  dueDate: null,
  id: uuid(),
  requestId: uuid(),
  expectedRevision: 0,
});
const path = (key, id) => "/api/workspace/atlas/owner/" + key + "/" + id;
test("independent local workspaces, archival, recovery lineage and stale-tab rejection", async (t) => {
  const { companyId, send, restart } = await isolated(t);
  await send("todos", task("Original"));
  const point = await send("recovery", { action: "snapshot", label: "Original" });
  await send("workspaces", { action: "create", starter: "planner", name: "Atlas test" }, 409);
  const added = await send("workspaces", { action: "create", starter: "daily", name: "Other" });
  const one = (key, cmd, status = 200) => send(path(key, added.id), cmd, status);
  assert.notEqual(added.id, companyId);
  await send("todos", task("Stale"), 404);
  await send("workspaces", { action: "switch", id: companyId }, 404);
  assert.equal((await one("todos")).items.length, 0);
  await one("todos", task("New"));
  assert.deepEqual((await one("recovery")).points, []);
  await one("recovery", { action: "restore", id: point.id }, 400);
  await one("recovery", { action: "rename", name: "Atlas test" }, 409);
  await one("workspaces", { action: "switch", id: uuid() }, 404);
  await one("workspaces", { action: "archive", id: companyId, archived: true });
  await one("workspaces", { action: "switch", id: companyId }, 409);
  await restart();
  assert.equal((await one("workspaces"))[0].archived, true);
  await one("workspaces", { action: "archive", id: companyId, archived: false });
  await one("workspaces", { action: "switch", id: companyId });
  assert.equal((await send("todos")).items[0].title, "Original");
  const restored = await send("recovery", { action: "restore", id: point.id });
  assert.equal((await send(path("recovery", restored.id))).points.length, 2);
  assert.equal((await send(path("workspaces", restored.id))).length, 1);
  await send(path("workspaces", restored.id), { action: "switch", id: added.id });
  await restart();
  assert.equal((await one("todos")).items[0].title, "New");
  assert.equal((await one("workspaces"))[0].id, restored.id);
  await one("workspaces", { action: "switch", id: restored.id });
  const again = await send(path("recovery", restored.id), { action: "restore", id: point.id });
  assert.equal((await send(path("todos", again.id))).items[0].title, "Original");
});
