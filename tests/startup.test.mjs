import { test } from "node:test";
import { randomUUID as uuid } from "node:crypto";
import { readFile, writeFile, rename, symlink, readdir } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";
const route = "/api/workspace/startup";
const companies = "/api/companies";
test("startup recovery protects the original directory, scopes points and challenges and validates contents", async (t) => {
  const { root, send, companyId, restart } = await isolated(t);
  const first = join(root, companyId, "layouts.json");
  const index = join(root, "workspace.json");
  const initial = await readFile(index);
  const task = {
    action: "create",
    id: uuid(),
    requestId: uuid(),
    title: "Before failure",
    expectedRevision: 0,
    dueDate: null,
    project: "",
  };
  await send("todos", task);
  const good = await send("recovery", { action: "snapshot", label: "Good" });
  const damaged = await send("recovery", { action: "snapshot", label: "Damaged" });
  await writeFile(join(root, "recovery", damaged.id, "layouts.json"), "broken");
  await send(route, undefined, 409);
  await writeFile(first, "broken layout");
  await restart();
  const response = await send(companies, undefined, 503);
  assert.equal(response.code, "startup-recovery");
  assert(!JSON.stringify(response).includes("broken layout"));
  await send("/api/workspace/setup", { name: "Cannot replace", starter: "full" }, 503);
  await send("todos", task, 503);
  const info = await send(route);
  assert.equal(info.state, "records");
  assert.deepEqual(info.points.map((p) => p.label).sort(), ["Damaged", "Good"]);
  const request = { action: "restore", id: good.id, challenge: info.challenge };
  await send(route, { ...request, id: damaged.id }, 400);
  await send(route, { ...request, id: uuid() }, 400);
  await send(route, { action: "retry", challenge: info.challenge }, 409);
  await restart();
  await send(route, request, 409);
  const challenge = (await send(route)).challenge;
  assert.deepEqual(await readFile(index), initial);
  const copy = await send(route, { ...request, challenge });
  assert.notEqual(copy.id, companyId);
  assert.equal(await readFile(first, "utf8"), "broken layout");
  const saved = (await readdir(root)).filter((f) => f.startsWith("workspace-before-recovery-"));
  assert.equal(saved.length, 1);
  assert.deepEqual(await readFile(join(root, saved[0])), initial);
  await send(route, { ...request, challenge }, 409);
  await send("todos", task, 404);
  await restart();
  assert.equal((await send(companies))[0].id, copy.id);
  assert.equal((await send("/api/workspace/atlas/owner/todos/" + copy.id)).items[0].title, task.title);
});
test("unreadable index only permits a validated archive, never another workspace’s local point", async (t) => {
  const { root, restart, send, companyId } = await isolated(t);
  const index = join(root, "workspace.json");
  const snap = await send("recovery", { action: "snapshot", label: "Private" });
  const archive = await send("portable");
  await writeFile(index, "damaged index");
  await restart();
  const info = await send(route);
  assert.equal(info.state, "index");
  assert(!JSON.stringify(info).includes("Private"));
  await send(route, { action: "restore", id: snap.id, challenge: info.challenge }, 400);
  const req = { action: "import", challenge: info.challenge, archive };
  await send(route, { ...req, archive: { ...archive, version: 20 } }, 400);
  await writeFile(index, "repaired or changed");
  await send(route, req, 409);
  assert.equal(await readFile(index, "utf8"), "repaired or changed");
  await restart();
  const { id } = await send(route, { ...req, challenge: (await send(route)).challenge });
  assert.notEqual(id, companyId);
  assert.equal((await send(companies))[0].id, id);
  assert((await readdir(root)).includes(companyId));
});
test("missing index alongside existing stores never shows first run. A user repair can be retried", async (t) => {
  const { root, restart, send, companyId } = await isolated(t);
  const index = join(root, "workspace.json");
  const saved = index + ".saved";
  await rename(index, saved);
  await restart();
  const info = await send(route);
  assert.equal(info.state, "index");
  await send("/api/workspace/setup", { name: "Second", starter: "full" }, 503);
  await rename(saved, index);
  await send(route, { action: "retry", challenge: info.challenge });
  assert.equal((await send(companies))[0].id, companyId);
});
test(
  "unexpected pointer types never become a write destination",
  { skip: process.platform === "win32" },
  async (t) => {
    const { root, restart, send } = await isolated(t);
    const index = join(root, "workspace.json");
    const saved = index + ".saved";
    const archive = await send("portable");
    await rename(index, saved);
    await symlink(saved, index);
    await restart();
    const info = await send(route);
    assert.equal(info.state, "locked");
    await send(route, { action: "import", challenge: info.challenge, archive }, 503);
    assert.deepEqual(await readFile(index), await readFile(saved));
  },
);
