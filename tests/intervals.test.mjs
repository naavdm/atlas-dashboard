import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";
const { observe, counterState } = await moduleAt("src/shared/token-intervals.ts");
test("observe counts monotonic changes and new sessions, never a backfill, and bounds retention", () => {
  const base = Date.now();
  const day = (offset) => new Date(base + offset).toISOString();
  const row = (n, total, at) => ({
    session: n.toString(16).padStart(20, "a"),
    total,
    startedAt: at !== undefined ? day(at) : undefined,
  });
  let s = counterState.parse(observe(undefined, base, [row(1, 8000, -100000)]));
  assert.deepEqual(s.history.windows, []);
  s = observe(s, base + 1000, [
    row(1, 8700),
    row(2, 500, 700),
    row(3, 260, -30000),
    row(4, 20),
    row(5, 410, 9000),
  ]);
  assert.deepEqual(s.history.windows, [
    { since: base, at: base + 1000, tokens: 1200, changed: 2, initial: 3, lower: 0 },
  ]);
  s = observe(s, base + 2000, [row(1, 8080), row(2, 550)]);
  assert.equal(s.history.windows[1].lower, 1);
  assert.equal(s.history.windows[1].tokens, 50);
  s = observe(s, base + 3000, [row(1, 8700), row(2, 550)]);
  assert.equal(s.history.windows.length, 2);
  assert.equal(observe(s, base + 20, [row(1, 4000000)]), s);
  for (let i = 1; i <= 520; i++) s = observe(s, base + 3000 + i, [row(1, 8700 + i)]);
  assert.equal(counterState.parse(s).history.windows.length, 500);
  assert.equal(
    s.history.windows.reduce((n, r) => n + r.tokens, 0),
    500,
  );
  s = observe({ ...s, high: [], fresh: true }, base + 5000, [row(1, 20000), row(3, 2, 4000)]);
  assert.equal(s.history.windows.at(-1).at, base + 3520);
  assert(!s.fresh);
});
test("private counter baselines survive a restart, stay out of responses and exports, and clear on opt-out", async (t) => {
  const { root, companyId, send, restart } = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = root;
  t.after(() => {
    if (old === undefined) delete process.env.ATLAS_USER_HOME;
    else process.env.ATLAS_USER_HOME = old;
  });
  let current = Date.now();
  t.mock.method(Date, "now", () => current);
  const dir = join(root, ".codex");
  await mkdir(dir);
  const file = join(dir, "state_5.sqlite");
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  db.exec("CREATE TABLE threads (id,tokens_used,created_at,updated_at,model_provider,cwd,title);");
  db.prepare("insert into threads values (?,?,?,?,?,?,?)").run(
    "private-thread",
    1000,
    Math.floor(current / 1000) - 10,
    Math.floor(current / 1000),
    "External",
    "/private-project/confidential",
    "private text",
  );
  const id = randomUUID(),
    config = { id, label: "CLI", source: "codex", minutes: 15, target: "cli", enabled: true };
  const get = async (action, status = 200) => send("connections", action, status);
  const disk = async () => readFile(join(root, companyId, "connections.json"), "utf8");
  const edit = (enabled, intervals) => get({ action: "edit", config: { ...config, enabled, intervals } });
  const refresh = async () => {
    current += 15000;
    return (await get({ action: "refresh", force: true, id })).sources[0];
  };
  await get({ action: "connect", config });
  assert.equal(JSON.parse(await disk()).entries[0].counters, undefined);
  await get(
    { action: "edit", config: { ...config, source: "github", target: "test/repo", intervals: true } },
    400,
  );
  const first = (await edit(true, true)).sources[0];
  assert.deepEqual(first.intervals.windows, []);
  assert.equal(first.counters, undefined);
  assert.doesNotMatch(await disk(), /private|confidential|External/);
  db.exec("update threads set tokens_used=1234");
  let raw = await readFile(file);
  await restart();
  const after = await refresh();
  assert.equal(after.intervals.windows[0].tokens, 234);
  assert.deepEqual(await readFile(file), raw);
  assert.doesNotMatch(
    JSON.stringify(await send("portable")),
    /intervals|countersRead|private-thread|confidential|state_5/,
  );
  await edit(false, true);
  db.exec("update threads set tokens_used=9000");
  current += 3600000;
  await edit(true, true);
  assert.equal((await refresh()).intervals.windows.length, 1);
  await edit(true, false);
  assert.equal(JSON.parse(await disk()).entries[0].counters, undefined);
  await restart();
  assert.equal((await refresh()).intervals, undefined);
});
