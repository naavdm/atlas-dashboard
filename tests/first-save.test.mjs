import { test } from "node:test";
import { isolated } from "./local.mjs";
import { syncBuiltinESMExports } from "node:module";
import fs, { readdir, readFile } from "node:fs/promises";
import { join, basename } from "node:path";
import assert from "node:assert/strict";
async function fault(op, dest, doTest) {
  const prev = fs[op];
  let calls = 0;
  fs[op] = async function (...args) {
    if (dest(...args)) {
      calls++;
      throw Object.assign(new Error("synthetic private detail"), { code: "ENOSPC" });
    }
    return prev.apply(this, args);
  };
  syncBuiltinESMExports();
  try {
    await doTest();
  } finally {
    fs[op] = prev;
    syncBuiltinESMExports();
  }
  assert(calls > 0);
}
const setup = "/api/workspace/setup",
  starter = { name: "First work", starter: "daily" },
  companies = "/api/companies";
for (const forced of ["layouts.json", "workspace.json"]) {
  test("a failed first " + forced + " commit leaves the welcome path available after restart", async (t) => {
    const { root, send, restart } = await isolated(t, null);
    const before = await readdir(root);
    await fault(
      "rename",
      (_, to) => basename(to) === forced,
      async () => {
        const result = await send(setup, starter, 503);
        assert(!JSON.stringify(result).includes("synthetic"));
      },
    );
    await restart();
    assert.deepEqual(await send(companies), []);
    assert.deepEqual(await readdir(root), before);
    const { companyId } = await send(setup, starter, 201);
    await restart();
    assert.equal((await send(companies))[0].id, companyId);
  });
}
test("a failed new workspace publication cleans its own directory only", async (t) => {
  const { root, companyId, send, restart } = await isolated(t);
  const before = await readdir(root);
  const action = { action: "create", ...starter };
  await fault(
    "rename",
    (_, to) => basename(to) === "workspaces.json",
    async () => {
      await send("workspaces", action, 503);
    },
  );
  await restart();
  assert.equal((await send(companies))[0].id, companyId);
  assert.deepEqual(await readdir(root), before);
  assert.deepEqual(await send("workspaces"), []);
  await send("workspaces", action);
});
const startup = "/api/workspace/startup";
const duringActivation = (from, to) => basename(from) === ".first-home-" + basename(to);
for (const flow of ["retry", "relaunch"]) {
  test("interrupted Home activation resumes exactly the indexed starter on " + flow, async (t) => {
    const { root, send, restart } = await isolated(t, null);
    await fault("rename", duringActivation, async () => {
      const reply = await send(setup, starter, 503);
      assert.match(reply.error, /reload/i);
      assert.equal(reply.code, "startup-recovery");
    });
    const index = JSON.parse(await readFile(join(root, "workspace.json"), "utf8"));
    const tmp = join(root, ".first-home-" + index.id);
    const layout = await readFile(join(tmp, "layouts.json"), "utf8");
    // Both before and after restart, a second device cannot replace the owner.
    assert.equal((await send(setup, starter, 503)).code, "startup-recovery");
    const current = await send(startup);
    assert.equal(current.state, "opening");
    assert.deepEqual(current.points, []);
    if (flow === "relaunch") await restart();
    else {
      // If the filesystem is still unavailable, retain only the pending starter.
      await fault("rename", duringActivation, async () => {
        await restart();
        const blocked = await send(startup);
        assert.equal(blocked.state, "opening");
        await send(startup, { action: "retry", challenge: current.challenge }, 409);
        const state = await send(startup, { action: "retry", challenge: blocked.challenge }, 503);
        assert.match(state.error, /disk space/);
        assert(!state.error.includes("synthetic"));
        await send(startup, { action: "restore", challenge: blocked.challenge, id: index.id }, 409);
      });
      const { challenge } = await send(startup);
      assert.equal((await send(startup, { action: "retry", challenge })).id, index.id);
    }
    await send(setup, starter, 409);
    assert.equal((await send(companies))[0].id, index.id);
    assert.equal(await readFile(join(root, index.id, "layouts.json"), "utf8"), layout);
    assert.equal((await readdir(root)).includes(basename(tmp)), false);
    await restart();
    assert.equal((await send(companies))[0].id, index.id);
  });
}
test("a private staging folder cannot select a workspace, hide other files or replace an existing target", async (t) => {
  const { root, send, restart } = await isolated(t, null);
  await fault("rename", duringActivation, () => send(setup, starter, 503));
  const pointer = join(root, "workspace.json");
  const raw = await readFile(pointer);
  const { id } = JSON.parse(raw);
  const tmp = join(root, ".first-home-" + id);
  const path = join(tmp, "layouts.json");
  const layout = await readFile(path);
  const marker = join(tmp, "preserve");
  await fs.unlink(pointer);
  await restart();
  assert.deepEqual(await send(companies), []);
  assert.deepEqual(await readFile(path), layout);
  await fs.writeFile(pointer, raw);
  await fs.writeFile(marker, "keep");
  await restart();
  assert.equal((await send(companies, undefined, 503)).code, "startup-recovery");
  assert.equal(await readFile(marker, "utf8"), "keep");
  await fs.unlink(marker);
  await fs.writeFile(path, JSON.stringify({ ...JSON.parse(layout), revision: 3 }));
  await restart();
  assert.equal((await send(companies, undefined, 503)).code, "startup-recovery");
  await fs.writeFile(path, layout);
  await fs.mkdir(join(root, id));
  await restart();
  assert.equal((await send(companies, undefined, 503)).code, "startup-recovery");
  assert.deepEqual(await readFile(path), layout);
  assert.deepEqual(await readdir(join(root, id)), []);
});
