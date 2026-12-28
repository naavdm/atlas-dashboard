import { test } from "node:test";
import { isolated } from "./local.mjs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { writeFile, stat } from "node:fs/promises";
import assert from "node:assert/strict";

test("storage reports only active Atlas stores and never reveals paths or content", async (t) => {
  const { root, companyId, send } = await isolated(t);
  await send("todos", {
    action: "create",
    title: "not-storage-metadata",
    id: randomUUID(),
    requestId: randomUUID(),
    project: "",
    dueDate: null,
    expectedRevision: 0,
  });
  await writeFile(join(root, companyId, "unrelated.txt"), "unrelated");
  const reply = await send("storage");
  const windows = process.platform === "win32";
  assert.equal(reply.location, windows ? "windows" : "desktop");
  assert.equal(reply.access, windows ? "system" : "private");
  assert.deepEqual(
    reply.files.map((f) => f.name),
    ["layouts", "todos"],
  );
  assert(!JSON.stringify(reply).includes(root));
  assert(!JSON.stringify(reply).includes("not-storage-metadata"));
  for (const entry of reply.files) {
    assert.equal(entry.access, reply.access);
    assert.equal(entry.bytes, (await stat(join(root, companyId, entry.name + ".json"))).size);
  }
  await send("/api/workspace/atlas/owner/storage/" + randomUUID(), undefined, 404);
});

test("preview does not reveal inherited quotas, secrets, private files or host capacity", async (t) => {
  const before = { ...process.env };
  t.after(() => {
    for (const k of ["ATLAS_PREVIEW", "ATLAS_CLAUDE", "ATLAS_CODEX_BIN", "ATLAS_USER_HOME"]) {
      if (before[k] !== undefined) process.env[k] = before[k];
      else delete process.env[k];
    }
  });
  process.env.ATLAS_PREVIEW = "1";
  process.env.ATLAS_CLAUDE = "1";
  process.env.ATLAS_CODEX_BIN = "invalid";
  process.env.ATLAS_USER_HOME = "invalid";
  const { send } = await isolated(t);
  assert.deepEqual((await send("/api/companies"))[0].quotaSources, { claude: false, codex: false });
  assert.equal((await send("storage")).location, "preview");
  assert.equal((await send("system")).cpu, null);
  for (const name of ["quota", "claude-quota", "claude-context"])
    assert.deepEqual(await send(name), { status: "off" });
  const data = await send("connections");
  assert(data.preview && !data.homeAvailable && !data.secureStorage);
  for (const [source, target, token] of [
    ["codex", "cli"],
    ["ollama", ""],
    ["github", "octocat/Hello-World", "fixture-token-abcdef"],
  ]) {
    const config = { id: randomUUID(), enabled: true, label: "Private", source, target, minutes: 15 };
    await send("connections", { action: "connect", config, token }, 403);
  }
  assert.equal((await send("connections")).sources.length, 0);
});
