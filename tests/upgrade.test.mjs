import { test } from "node:test";
import assert from "node:assert/strict";
import { join, basename } from "node:path";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { syncBuiltinESMExports } from "node:module";
import fs, {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  stat,
  rm,
  symlink,
  unlink,
  cp,
} from "node:fs/promises";
import pkg from "../package.json" with { type: "json" };
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";
const { protectUpgrade, inspectUpgrade } = await moduleAt("src/upgrade.ts");
const version = pkg.version;
const release = "atlas-release.json";
const shelf = "upgrade-saves";
const blocked = (e) => e.code === "ATLAS_UPGRADE" && !e.message.includes("sensitive");
async function temporary(t) {
  const base = await mkdtemp(join(tmpdir(), "atlas-upgrade-"));
  t.after(() => rm(base, { force: true, recursive: true }));
  return base;
}
async function fixture(t) {
  const base = await temporary(t);
  const root = join(base, "app");
  await mkdir(root, { mode: 0o700 });
  const one = randomUUID(),
    two = randomUUID();
  const raw = { "workspace.json": '{\n "opaque":true \n}', "workspaces.json": "[]" };
  for (const id of [one, two]) {
    await mkdir(join(root, id), { mode: 0o700 });
    for (const f of [
      "layouts",
      "planner",
      "todos",
      "deadlines",
      "calendars",
      "connections",
      "linked-update",
    ]) {
      raw[id + "/" + f + ".json"] = Buffer.from("sensitive " + id + " " + f + "\n");
    }
    await writeFile(join(root, id, "assistant.json"), "separate assistant archive");
    await writeFile(join(root, id, "unrelated"), "unrelated");
  }
  for (const [name, value] of Object.entries(raw)) await writeFile(join(root, name), value);
  await writeFile(join(root, "assistant-providers.json"), "separate secret");
  await mkdir(join(root, "recovery"));
  const proof = join(root, shelf, version);
  const same = async (dir = root) => {
    for (const [name, value] of Object.entries(raw))
      assert.deepEqual(await readFile(join(dir, name)), Buffer.from(value));
  };
  return { root, one, two, raw, same, proof, copy: join(proof, "profile") };
}
async function fault(op, action, run) {
  const original = fs[op];
  let calls = 0;
  fs[op] = async function (...args) {
    const patch = await action(...args);
    if (patch) {
      calls++;
      if (typeof patch === "function") return patch(original, args);
      throw Object.assign(Error("sensitive"), { code: "ENOSPC" });
    }
    return original(...args);
  };
  syncBuiltinESMExports();
  try {
    await run();
  } finally {
    fs[op] = original;
    syncBuiltinESMExports();
  }
  assert(calls > 0, "fault not exercised");
}
test("a fresh launch marks the version once. Changes and restarts do not create an upgrade copy", async (t) => {
  const { root, send, restart } = await isolated(t);
  assert.deepEqual((await send("storage")).upgrade, { status: "fresh", version });
  const before = await readFile(join(root, release));
  await restart();
  assert.deepEqual(await readFile(join(root, release)), before);
  assert(!(await readdir(root)).includes(shelf));
});
test("all workspace stores and interrupted transactions survive, including malformed bytes. Unknown files and assistant data stay out", async (t) => {
  const { root, one, same, proof, copy, raw } = await fixture(t);
  await protectUpgrade(root);
  await same();
  await same(copy);
  const records = await inspectUpgrade(root);
  assert.equal(records.status, "verified");
  assert.equal(records.files, Object.keys(raw).length);
  assert(!JSON.stringify(records).includes(one));
  const listed = (await readdir(copy, { recursive: true })).join(" ");
  assert(!/assistant|unrelated|recovery/.test(listed));
  if (process.platform !== "win32") {
    assert.equal((await stat(proof)).mode & 0o777, 0o700);
    assert.equal((await stat(join(copy, one, "connections.json"))).mode & 0o777, 0o600);
  }
  await writeFile(join(root, "workspace.json"), "later changes");
  await protectUpgrade(root);
  await same(copy);
  assert.deepEqual(await inspectUpgrade(root), records);
  await writeFile(join(copy, one, "todos.json"), "tampered");
  assert.equal((await inspectUpgrade(root)).status, "unavailable");
  assert.equal(await readFile(join(root, "workspace.json"), "utf8"), "later changes");
});
for (const [what, op, inject] of [
  ["disk space check", "statfs", () => () => ({ bsize: 4096, bavail: 0 })],
  ["file copy", "writeFile", (file) => basename(file) === "planner.json"],
  ["manifest commit", "rename", (_, to) => basename(to) === "manifest.json"],
  [
    "readback mismatch",
    "writeFile",
    (file) => (basename(file) === "todos.json" ? (save, args) => save(args[0], "bad", args[2]) : null),
  ],
  ["archive publication", "rename", (_, to) => basename(to) === version],
  ["state commit", "rename", (_, to) => basename(to) === release],
]) {
  test("failure at " + what + " leaves the original unchanged and allows safe restart", async (t) => {
    const { root, same, copy } = await fixture(t);
    await fault(op, inject, () => assert.rejects(protectUpgrade(root), blocked));
    await same();
    await assert.rejects(stat(join(root, release)), { code: "ENOENT" });
    await protectUpgrade(root);
    await same();
    await same(copy);
    assert.equal((await inspectUpgrade(root)).status, "verified");
    assert.deepEqual(await readdir(join(root, shelf)), [version]);
  });
}
test("do not adopt an earlier unclaimed copy when the data has changed", async (t) => {
  const { root, copy, same } = await fixture(t);
  await fault(
    "rename",
    (_, to) => basename(to) === release,
    () => assert.rejects(protectUpgrade(root), blocked),
  );
  await writeFile(join(root, "workspace.json"), "old app used again");
  await assert.rejects(protectUpgrade(root), blocked);
  await same(copy);
  assert.equal(await readFile(join(root, "workspace.json"), "utf8"), "old app used again");
});
test(
  "save points reject redirected directories and files without touching the target",
  { skip: process.platform === "win32" },
  async (t) => {
    for (const path of ["file", "dir", "shelf"]) {
      const { root, one } = await fixture(t);
      const target = await temporary(t);
      const marker = join(target, "outside");
      await writeFile(marker, "unrelated");
      if (path === "file") {
        const file = join(root, one, "planner.json");
        await unlink(file);
        await symlink(marker, file);
      } else await symlink(target, join(root, path === "shelf" ? shelf : randomUUID()));
      await assert.rejects(protectUpgrade(root), blocked);
      assert.deepEqual(await readdir(target), ["outside"]);
      assert.equal(await readFile(marker, "utf8"), "unrelated");
    }
  },
);
test("protect newer profiles and stop on invalid version stamps", async (t) => {
  for (const stamp of ["bad", JSON.stringify({ format: 1, version: "100.0.0", receipt: null })]) {
    const { root, same } = await fixture(t);
    await writeFile(join(root, release), stamp);
    await assert.rejects(protectUpgrade(root), blocked);
    await same();
    assert.equal(await readFile(join(root, release), "utf8"), stamp);
  }
});
test("the server opens only after the save is verified. Recovery never rewrites a damaged record", async (t) => {
  const { root, companyId, send, restart } = await isolated(t);
  const file = join(root, companyId, "planner.json");
  await writeFile(file, "invalid");
  await unlink(join(root, release));
  await fault(
    "rename",
    (_, to) => basename(to) === version,
    () => assert.rejects(restart(), blocked),
  );
  await restart();
  assert.equal((await send("/api/companies", undefined, 503)).code, "startup-recovery");
  assert.equal(await readFile(file, "utf8"), "invalid");
  assert.equal(
    await readFile(join(root, shelf, version, "profile", companyId, "planner.json"), "utf8"),
    "invalid",
  );
});
test("prepare a rollback as a separate profile while preserving every later edit", async (t) => {
  const { root, companyId, send, restart } = await isolated(t);
  const create = (title, n) =>
    send("todos", {
      action: "create",
      title,
      project: "",
      dueDate: null,
      expectedRevision: n,
      id: randomUUID(),
      requestId: randomUUID(),
    });
  await create("original", 0);
  await unlink(join(root, release));
  await restart();
  assert.equal((await send("storage")).upgrade.status, "verified");
  await create("new", 1);
  const separate = await temporary(t);
  await cp(join(root, shelf, version, "profile"), separate, { recursive: true });
  assert.equal(JSON.parse(await readFile(join(separate, "workspace.json"))).id, companyId);
  const items = async (folder) =>
    JSON.parse(await readFile(join(folder, companyId, "todos.json")))
      .items.map((t) => t.title)
      .sort();
  assert.deepEqual(await items(separate), ["original"]);
  assert.deepEqual(await items(root), ["new", "original"]);
});
