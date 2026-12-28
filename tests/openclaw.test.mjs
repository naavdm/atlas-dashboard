import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isolated } from "./local.mjs";
import { makeOpenClaw } from "./openclaw-fixture.mjs";

async function setup(t) {
  const ctx = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = ctx.root;
  t.after(() => {
    if (old === undefined) delete process.env.ATLAS_USER_HOME;
    else process.env.ATLAS_USER_HOME = old;
  });
  const file = await makeOpenClaw(ctx.root);
  const config = {
    source: "openclaw",
    id: randomUUID(),
    target: "",
    enabled: true,
    label: "OpenClaw",
    minutes: 0,
  };
  return { ...ctx, config, file };
}
test("OpenClaw is read-only, omits private fields and retains only observed history on request", async (t) => {
  const { root, companyId, config, file, send, restart } = await setup(t);
  const before = await readFile(file);
  const fetch = async (cmd) => (await send("connections", cmd)).sources[0];
  const result = await fetch({ action: "connect", config });
  assert.equal(result.error, null);
  assert.match(result.data.summary, /2 of 3 runs/);
  assert.equal(result.data.usage.length, 2);
  assert(result.data.usage.every(row => row.activity === "automation"));
  assert.equal(result.data.usage[0].total, 581);
  assert.equal(result.data.usage[0].cost, null);
  assert.equal(result.data.usage[1].input, null);
  assert.equal(result.data.usage[1].elapsed, 75);
  assert.equal(result.data.usage[0].jobId, config.id + ":" + result.data.jobs[0].id);
  assert.equal(result.data.usage[0].session, result.data.usage[1].session);
  assert.notEqual(result.data.usage[0].id, result.data.usage[1].id);
  assert.equal(result.data.jobs[0].schedule, "Every 1 h");
  assert.equal(result.data.jobs[0].agent, "Scout");
  assert.equal(result.data.jobs[0].durationMs, 75000);
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.equal(result.observations, undefined);
  const after = await fetch({ action: "edit", config: { ...config, history: true } });
  assert.deepEqual(
    after.observations.map((r) => r.result),
    ["success", "failed", "skipped"],
  );
  assert.deepEqual(after.observations.map((r) => r.durationMs), [75000,75000,75000]);
  assert.deepEqual(await readFile(file), before);
  await restart();
  const cached = await fetch();
  assert.equal(cached.data, null);
  assert.equal(cached.observations.length, 3);
  assert.doesNotMatch(
    await readFile(join(root, companyId, "connections.json"), "utf8"),
    /Scout|private|Release checks|Local AI/,
  );
  await fetch({ action: "edit", config });
  assert.equal((await fetch()).observations, undefined);
});
test("OpenClaw reveals gaps from unmeasured executions and capped history", async (t) => {
  const { file, send, config } = await setup(t);
  const connect = async () => (await send("connections", { action: "connect", config })).sources[0];
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const refresh = async () => {
    now += 2000;
    return (await send("connections", { action: "refresh", id: config.id, force: true })).sources[0];
  };
  assert.equal((await connect()).data.countersPartial, undefined);
  const change = (sql) => {
    const db = new DatabaseSync(file);
    try {
      db.exec(sql);
    } finally {
      db.close();
    }
  };
  change("UPDATE cron_run_logs SET total_tokens=NULL WHERE seq=3");
  const missing = (await refresh()).data;
  assert.equal(missing.countersPartial, true);
  assert.equal(missing.usage.length, 1);
  change("UPDATE cron_run_logs SET total_tokens=581 WHERE seq=3");
  assert.equal((await refresh()).data.countersPartial, undefined);
  change(`WITH RECURSIVE n(i) AS (SELECT 4 UNION ALL SELECT i+1 FROM n WHERE i<3001)
    INSERT INTO cron_run_logs
    SELECT store_key,job_id,i,ts-i,status,session_id,run_at_ms-i,duration_ms,model,provider,total_tokens,NULL
    FROM cron_run_logs,n WHERE seq=3`);
  const capped = (await refresh()).data;
  assert.equal(capped.countersPartial, true);
  assert.match(capped.warnings.join(" "), /3,000 latest runs/);
});
test("OpenClaw refuses paths and private preview and never falls back to retired files", async (t) => {
  const { file, send, config } = await setup(t);
  await send("connections", { action: "connect", config: { ...config, target: "../" } }, 400);
  const prev = process.env.ATLAS_PREVIEW;
  process.env.ATLAS_PREVIEW = "1";
  try {
    await send("connections", { action: "connect", config }, 403);
  } finally {
    if (prev === undefined) delete process.env.ATLAS_PREVIEW;
    else process.env.ATLAS_PREVIEW = prev;
  }
  await rename(file, file + ".migrated");
  await writeFile(file, "unsupported schema");
  const broken = (await send("connections", { action: "connect", config })).sources[0];
  assert.match(broken.error, /OpenClaw/);
  assert.equal(broken.data, null);
});
