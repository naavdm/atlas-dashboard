import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";
const { sourceWatch, unpackSources } = await moduleAt("src/shared/connections.ts");

test("watch protocol reuses identical cached readings only, through refresh, failures, disconnect and restart", async (t) => {
  const { root, send, restart } = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = root;
  t.after(() => {
    if (old) process.env.ATLAS_USER_HOME = old;
    else delete process.env.ATLAS_USER_HOME;
  });
  const dir = join(root, ".atlas-metrics"),
    file = join(dir, "measurements.json");
  await mkdir(dir);
  await writeFile(file, JSON.stringify({ speed: 19, quality: 104 }));
  const current = (before, cmd) => send("connections", cmd, 200, { "X-Atlas-Watch": sourceWatch(before) });
  const config = (metricPath) => ({
    id: randomUUID(),
    label: metricPath,
    target: "measurements",
    metricPath,
    source: "metricFile",
    enabled: true,
    minutes: 0,
  });
  const first = config("speed"),
    second = config("quality");
  const a = await current(undefined, { action: "connect", config: first });
  assert.equal(a.sources[0].data.metric, 19);
  const b = await current(a, { action: "connect", config: second });
  assert.equal(b.sources[0].data, null);
  assert.equal(b.sources[1].data.metric, 104);
  const both = unpackSources(b, a);
  assert.equal(both.sources[0].data, a.sources[0].data);
  const legacy = await send("connections");
  assert.deepEqual(
    legacy.sources.map((s) => s.data.metric),
    [19, 104],
  );
  assert(!("payloadTag" in legacy.sources[0]));
  const small = await current(both);
  assert.deepEqual(
    small.sources.map((s) => s.data),
    [null, null],
  );
  assert.deepEqual(unpackSources(small, both), both);
  assert.throws(() => unpackSources(small, a), /Missing connection snapshot/);
  const swapped = structuredClone(small);
  swapped.sources[1].payloadTag = swapped.sources[0].payloadTag;
  assert.throws(() => unpackSources(swapped, both), /Missing connection snapshot/);
  const noAccess = await send("connections", undefined, 200, {
    "X-Atlas-Watch": sourceWatch(both).slice(0, 20),
  });
  assert.equal(noAccess.sources[1].data.metric, 104);
  const delay = Math.max(0, both.sources[1].checked + 1010 - Date.now());
  await new Promise((resolve) => setTimeout(resolve, delay));
  const refresh = (id) => ({ action: "refresh", id, force: true });
  await writeFile(file, JSON.stringify({ quality: 144 }));
  const unavailable = unpackSources(await current(both, refresh(first.id)), both);
  assert(unavailable.sources[0].error);
  assert.equal(unavailable.sources[0].data, a.sources[0].data);
  const next = await current(unavailable, refresh(second.id));
  assert.equal(next.sources[1].data.metric, 144);
  assert.notEqual(next.sources[1].payloadTag, both.sources[1].payloadTag);
  const valid = unpackSources(next, unavailable);
  const paused = unpackSources(
    await current(valid, { action: "edit", config: { ...first, enabled: false } }),
    valid,
  );
  assert.equal(paused.sources[0].data, null);
  assert.equal(paused.sources[0].payloadTag, undefined);
  await restart();
  const after = unpackSources(await current(paused), paused);
  assert(after.sources.every((s) => !s.data && !s.payloadTag));
  const again = await current(paused, refresh(second.id));
  assert.equal(again.sources[1].data.metric, 144);
  assert.notEqual(again.sources[1].payloadTag, valid.sources[1].payloadTag);
  const removed = unpackSources(await current(again, { action: "remove", id: second.id }), again);
  assert.equal(removed.sources.length, 1);
  assert.equal(removed.sources[0].data, null);
});
