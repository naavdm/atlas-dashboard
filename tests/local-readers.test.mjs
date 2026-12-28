import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdir, writeFile, chmod } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { isolated } from "./local.mjs";
import { makeOpenClaw } from "./openclaw-fixture.mjs";
import { moduleAt } from "./modules.mjs";

const { localIssue, localRecovery } = await moduleAt("src/integrations/local-failure.ts");
const privateText = "synthetic-private-marker";
const posix = process.platform !== "win32" && process.getuid?.() !== 0;

function sql(file, statements) {
  const db = new DatabaseSync(file);
  try {
    db.exec(statements);
  } finally {
    db.close();
  }
}

async function setup(t, source) {
  const { root, send, restart } = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = root;
  t.after(() => {
    if (old === undefined) delete process.env.ATLAS_USER_HOME;
    else process.env.ATLAS_USER_HOME = old;
  });
  const config = {
    id: randomUUID(), source, label: "My reader",
    enabled: true, target: source === "codex" ? "cli" : "", minutes: 0,
  };
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  const read = async (command) => {
    clock += 1500;
    const source = (await send("connections", command)).sources[0];
    const visible = JSON.stringify(source);
    assert.ok(!visible.includes(privateText));
    assert.ok(!visible.includes(root) && !visible.includes(root.split(/[\\/]/).at(-1)));
    return source;
  };
  return {
    root, restart, connect: () => read({ action: "connect", config }),
    refresh: () => read({ action: "refresh", id: config.id, force: true }),
  };
}

test("worker diagnostics allow only safe categories, including extended SQLite result codes", () => {
  for (const [code, issue] of [
    ["EACCES", "access"], ["EPERM", "access"], ["ENOENT", "missing"], ["EBUSY", "changed"],
    ["ELOOP", "unsupportedPath"], [14, "access"], [5 + 256, "changed"], [26, "format"],
  ]) {
    const error = Object.assign(new Error(privateText),
      typeof code === "number" ? { code: "ERR_SQLITE_ERROR", errcode: code } : { code });
    assert.equal(localIssue(error), issue);
    assert.doesNotMatch(localRecovery({ source: "hermes" }, issue), /synthetic-private/);
  }
  assert.equal(localIssue({ message: privateText, issue: "format" }), "other");
  assert.equal(localRecovery({ source: "codex" }, privateText), undefined);
  assert.equal(localRecovery({ source: "other" }, "access"), undefined);
});

test("Codex recovers from missing, incompatible and empty session databases, including after relaunch", async (t) => {
  const { root, connect, refresh, restart } = await setup(t, "codex");
  const dir = join(root, ".codex");
  const file = join(dir, "state_5.sqlite");
  assert.match((await connect()).error, /No readable Codex CLI session database/);
  await mkdir(dir);
  sql(file, "CREATE TABLE threads(id TEXT,updated_at INTEGER)");
  assert.match((await refresh()).error, /Unsupported or incomplete Codex CLI data/);
  sql(file, "ALTER TABLE threads ADD COLUMN tokens_used INTEGER");
  const empty = await refresh();
  assert.equal(empty.error, null);
  assert.equal(empty.data.usage.length, 0);
  sql(file, "INSERT INTO threads VALUES ('" + privateText + "',unixepoch(),14)");
  await restart();
  const result = await refresh();
  assert.equal(result.error, null);
  assert.equal(result.data.usage.length, 1);
});

test("Hermes explains a missing profile, malformed store, partial job read and recovery", async (t) => {
  const { root, connect, refresh } = await setup(t, "hermes");
  const dir = join(root, ".hermes");
  const file = join(dir, "cron", "jobs.json");
  assert.match((await connect()).error, /No readable Hermes data/);
  await mkdir(join(dir, "cron"), { recursive: true });
  await writeFile(file, privateText);
  assert.match((await refresh()).error, /Unsupported or incomplete Hermes data/);
  await writeFile(file, JSON.stringify({ jobs: [{ name: "Example", id: privateText, enabled: true }] }));
  const partial = await refresh();
  assert.equal(partial.error, null);
  assert.equal(partial.data.jobs.length, 1);
  assert.match(partial.data.warnings.join(" "), /No state.db found/);
  sql(join(dir, "state.db"), "CREATE TABLE sessions (id TEXT, input_tokens INTEGER, started_at INTEGER)");
  assert.doesNotMatch((await refresh()).data.warnings.join(" "), /Session usage/);
});

test("OpenClaw requires a supported store, and keeps the previous reading while access is denied", async (t) => {
  const { root, connect, refresh } = await setup(t, "openclaw");
  assert.match((await connect()).error, /No OpenClaw job database/);
  const file = await makeOpenClaw(root);
  const fresh = await refresh();
  assert.equal(fresh.data.jobs.length, 1);
  if (posix) {
    await chmod(file, 0o000);
    const denied = await refresh();
    assert.match(denied.error, /read permissions/);
    assert.equal(denied.updated, fresh.updated);
    assert.equal(denied.data.jobs.length, 1);
    await chmod(file, 0o600);
    assert.equal((await refresh()).error, null);
  }
  sql(file, "DROP TABLE cron_jobs");
  assert.match((await refresh()).error, /Unsupported or incomplete OpenClaw data/);
});

test("Claude distinguishes missing, empty, unreadable and partially readable histories", async (t) => {
  const { root, connect, refresh } = await setup(t, "claude");
  assert.match((await connect()).error, /No local Claude Code projects/);
  const dir = join(root, ".claude", "projects", privateText);
  await mkdir(dir, { recursive: true });
  assert.equal((await refresh()).data.usage.length, 0);
  const record = (id) => JSON.stringify({
    type: "assistant", sessionId: privateText + id, timestamp: new Date().toISOString(),
    message: { id, role: "assistant", content: privateText, usage: { input_tokens: 7, output_tokens: 11 } },
  });
  const file = join(dir, privateText + ".jsonl");
  await writeFile(file, record("a"));
  if (posix) {
    await chmod(file, 0o000);
    assert.match((await refresh()).error, /read permissions/);
    await writeFile(join(dir, "accessible.jsonl"), record("b"));
    const partial = await refresh();
    assert.equal(partial.error, null);
    assert.equal(partial.data.usage.length, 1);
    assert.match(partial.data.warnings.join(" "), /read permissions/);
    await chmod(file, 0o600);
  }
  const clean = await refresh();
  assert.equal(clean.error, null);
  assert.equal(clean.data.usage.length, posix ? 2 : 1);
  assert.doesNotMatch(clean.data.warnings.join(" "), /read permissions/);
});
