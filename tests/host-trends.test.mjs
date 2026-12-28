import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { hostSnapshot } = await moduleAt("src/shared/host-trends.ts");

test("Host readings stay in one short-lived cache and do not invent missing or duplicate samples", () => {
  const base = {
    platform: "linux",
    cpus: 4,
    uptime: 300,
    cpu: 75,
    atlasCpu: 2,
    memory: 400,
    free: 300,
    disk: 1800,
    available: 1200,
    rss: 20,
    at: 1_000_000,
    preview: false,
  };
  let result = hostSnapshot(base);
  assert.deepEqual(result.history, [{ cpu: 75, memory: 25, server: 2, rss: 20, at: base.at }]);
  result = hostSnapshot(base, result);
  assert.equal(result.history.length, 1);
  for (let i = 1; i <= 128; i++) result = hostSnapshot({ ...base, at: base.at + i * 30_000 }, result);
  assert.equal(result.history.length, 60);
  assert.equal(result.history[0].at, base.at + 69 * 30_000);
  const next = hostSnapshot(
    { ...base, free: 401, at: result.at + 3_600_001, cpu: null, atlasCpu: undefined },
    result,
  );
  assert.equal(next.history.length, 1);
  assert.equal(next.history[0].cpu, null);
  assert.equal(next.history[0].memory, null);
  assert.equal(next.history[0].server, null);
  assert.equal(hostSnapshot({ ...base, at: result.at + 1, uptime: 1 }, result).history.length, 1);
  assert.equal(hostSnapshot({ ...base, preview: true }, result).history, undefined);
});

test("System checks expose only aggregate host readings and the isolated preview excludes them", async (t) => {
  const { send } = await isolated(t);
  const previous = process.env.ATLAS_PREVIEW;
  t.after(() => {
    if (previous === undefined) delete process.env.ATLAS_PREVIEW;
    else process.env.ATLAS_PREVIEW = previous;
  });
  delete process.env.ATLAS_PREVIEW;
  const [a, b] = await Promise.all([send("system"), send("system")]);
  assert.equal(a.at, b.at);
  assert(a.atlasCpu === null || (typeof a.atlasCpu === "number" && a.atlasCpu >= 0 && a.atlasCpu <= 100));
  if (a.network) assert.deepEqual(Object.keys(a.network).sort(), ["adapters", "ipv4", "ipv6"]);
  assert(!("history" in a));
  process.env.ATLAS_PREVIEW = "1";
  const privateView = await send("system");
  assert(privateView.preview && !privateView.network);
  for (const key of ["cpu", "cpus", "memory", "free", "disk", "available", "rss", "atlasCpu"])
    assert(privateView[key] == null);
});
