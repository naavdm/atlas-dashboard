import { test } from "node:test";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isolated } from "./local.mjs";

const key = "temporary-fixture-credential";
const privateValue = "private-example-do-not-retain";
const endpoint = "https://www.rescuetime.com/anapi/daily_summary_feed";
const source = () => ({
  action: "connect",
  token: key,
  config: { source: "rescuetime", id: randomUUID(), label: "Daily activity", target: "", enabled: true, minutes: 0 },
});
const item = (date, total_hours = 3.25, productivity_pulse = 74) => ({
  date, total_hours, productivity_pulse,
  id: 928374928, categories: [privateValue], document: privateValue, total_duration_formatted: privateValue,
});
const refresh = (id, force = true) => ({ action: "refresh", id, force });
const stamp = Date.parse("2026-03-15T12:34:12Z");

function transport(t, initial) {
  const mock = { value: initial, now: stamp, headers: [] };
  t.mock.method(Date, "now", () => mock.now);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    mock.headers.push([url, options]);
    return typeof mock.value === "function" ? mock.value() : Response.json(mock.value);
  });
  return mock;
}

test("RescueTime makes one manual Bearer GET and keeps only daily aggregates in memory", async (t) => {
  const { root, companyId, send, restart } = await isolated(t);
  const c = source();
  const before = (await send("planner")).time;
  const mock = transport(t, [item("2026-03-11", 0, 0), item("2026-03-14"), item("2026-03-12", 1.5, null)]);
  const result = (await send("connections", c)).sources[0];
  assert.equal(result.error, null);
  assert.equal(result.auth, "session");
  assert.equal(mock.headers.length, 1);
  const [[url, options]] = mock.headers;
  assert.equal(url, endpoint);
  assert.equal(options.method, "GET");
  assert.equal(options.headers.Authorization, "Bearer " + key);
  assert.equal(options.redirect, "error");
  assert.equal(options.cache, "no-store");
  assert.equal(options.body, undefined);
  assert.deepEqual(result.data.rescueDays, [
    { day: "2026-03-14", hours: 3.25, pulse: 74 },
    { day: "2026-03-12", hours: 1.5, pulse: null },
    { day: "2026-03-11", hours: 0, pulse: 0 },
  ]);
  assert.equal(result.data.summary, "4h 45m tracked · 3 of 14 days reported");
  for (const hidden of [key, privateValue, "928374928", "categories", "total_duration_formatted"])
    assert(!JSON.stringify(result).includes(hidden));
  assert.equal(result.data.trackedTime, undefined);
  assert.equal(result.data.codingTime, undefined);
  assert.deepEqual(result.data.items, []);
  assert.deepEqual((await send("planner")).time, before);
  const disk = await readFile(join(root, companyId, "connections.json"), "utf8");
  for (const hidden of [key, privateValue, "2026-03-11", "rescueDays", "pulse"]) assert(!disk.includes(hidden));
  mock.now += 3 * 3600000;
  await send("connections", refresh(c.config.id, false));
  assert.equal(mock.headers.length, 1, "no scheduled requests");
  await restart();
  const fresh = (await send("connections")).sources[0];
  assert.equal(fresh.data, null);
  assert.equal(fresh.auth, "needed");
  assert.equal(mock.headers.length, 1);
});

test("RescueTime rejects malformed totals, duplicate days and invalid windows without losing a good read", async (t) => {
  const { send } = await isolated(t);
  const c = source();
  const good = item("2026-03-13");
  const mock = transport(t, [good]);
  const first = (await send("connections", c)).sources[0];
  assert.equal(first.error, null);
  for (const bad of [
    Array(15).fill(good), [good, good], { results: [good] }, [null],
    [item("2026-02-29")], [item("2026-03-16")], [item("2026-02-28")], [item("2026-03-01"), item("2026-03-15")],
    [item("2026-03-13T04:20:00Z")], [item("2026-03-14", "7")], [item("2026-03-14", -1)],
    [good, item("2026-03-14", null)], [item("2026-03-14", 27)],
    () => new Response("not JSON " + privateValue), () => new Response("x".repeat(4 * 1024 * 1024 + 1)),
    () => new Response(privateValue, { status: 302, headers: { location: "https://example.invalid/" } }),
  ]) {
    mock.now += 2000;
    mock.value = bad;
    const rejected = (await send("connections", refresh(c.config.id))).sources[0];
    assert(rejected.error);
    assert.deepEqual(rejected.data, first.data);
    assert.equal(rejected.updated, first.updated);
    assert(!JSON.stringify(rejected).includes(privateValue));
  }
  mock.value = [item("2026-03-12", 2.5, 101), item("2026-03-13", 3, privateValue)];
  const invalidPulse = (await send("connections", refresh(c.config.id))).sources[0];
  assert.equal(invalidPulse.error, null);
  assert.deepEqual(invalidPulse.data.rescueDays.map((r) => r.pulse), [null, null]);
  assert.match(invalidPulse.data.warnings[0], /Pulse/);
  assert(!JSON.stringify(invalidPulse).includes(privateValue));
  mock.now += 2000;
  mock.value = [];
  const empty = (await send("connections", refresh(c.config.id))).sources[0];
  assert.deepEqual(empty.data.rescueDays, []);
  assert.deepEqual(empty.data.warnings, []);
  assert.match(empty.data.summary, /No daily activity/);
});

test("A single 14-day account-local window covers both sides of UTC without adding today's hours", async (t) => {
  const { send } = await isolated(t);
  const c = source();
  const days = (last) => Array.from({ length: 14 }, (_, i) =>
    item(new Date(Date.parse(last) - i * 86400000).toISOString().slice(0, 10), 0.01, 100));
  const mock = transport(t, days("2026-03-15")); // March 16 in UTC+14
  const east = (await send("connections", c)).sources[0];
  assert.equal(east.error, null);
  assert.equal(east.data.rescueDays.length, 14);
  assert.equal(east.data.rescueDays[0].day, "2026-03-15");
  mock.now = Date.parse("2026-03-16T03:00:00Z"); // March 15 in UTC−12
  mock.value = days("2026-03-14");
  const west = (await send("connections", refresh(c.config.id))).sources[0];
  assert.equal(west.error, null);
  assert.equal(west.data.rescueDays.at(-1).day, "2026-03-01");
});

test("RescueTime refuses previews, missing or misdirected keys, alternate targets, history and auto-refresh", async (t) => {
  const { send } = await isolated(t);
  const c = source();
  const mock = transport(t, []);
  for (const config of [{ minutes: 15 }, { history: true }, { target: "another" }, { label: "My " + key }])
    await send("connections", { ...c, config: { ...c.config, ...config } }, 400);
  for (const token of [undefined, "https://example.invalid", "Bearer value", "tiny"])
    await send("connections", { ...c, token }, 400);
  const old = process.env.ATLAS_PREVIEW;
  t.after(() => {
    if (old === undefined) delete process.env.ATLAS_PREVIEW;
    else process.env.ATLAS_PREVIEW = old;
  });
  process.env.ATLAS_PREVIEW = "1";
  await send("connections", c, 403);
  assert.equal(mock.headers.length, 0);
  assert.equal((await send("connections")).sources.length, 0);
});

test("Replacements cannot bypass a RescueTime retry window or reuse a previous account snapshot", async (t) => {
  const { send, restart } = await isolated(t);
  const c = source();
  const mock = transport(t, [item("2026-03-14")]);
  const first = (await send("connections", c)).sources[0];
  await send("connections", source(), 409);
  mock.now += 2000;
  mock.value = () => new Response(privateValue, { status: 429, headers: { "Retry-After": "7200" } });
  const slow = (await send("connections", refresh(c.config.id))).sources[0];
  assert.equal(slow.retryAt, mock.now + 7200000);
  assert.equal(slow.updated, first.updated);
  assert.equal(mock.headers.length, 2);
  assert(!JSON.stringify(slow).includes(privateValue));
  await restart();
  const different = { ...c, token: "replacement-fixture" };
  const replaced = (await send("connections", different)).sources[0];
  assert.equal(replaced.retryAt, slow.retryAt);
  assert.equal(replaced.data, null);
  assert.equal(mock.headers.length, 2);
  mock.now = slow.retryAt + 500;
  mock.value = () => new Response(privateValue, { status: 401 });
  const rejected = (await send("connections", refresh(c.config.id))).sources[0];
  assert.equal(rejected.auth, "needed");
  assert(!JSON.stringify(rejected).includes(privateValue));
  mock.value = [item("2026-03-12", 5, 98)];
  const renewed = (await send("connections", c)).sources[0];
  assert.equal(renewed.error, null);
  assert.deepEqual(renewed.data.rescueDays, [{ day: "2026-03-12", hours: 5, pulse: 98 }]);
  await send("connections", { action: "remove", id: c.config.id, expectedRevision: renewed.configRevision });
  assert.equal((await send("connections")).sources.length, 0);
  assert.deepEqual(mock.headers.map(([url]) => url), [endpoint, endpoint, endpoint, endpoint]);
});

test("Only an explicitly selected vault handle can survive, and portable archives exclude personal summaries", async (t) => {
  const mockVault = {
    encrypt: (token) => {
      assert.equal(token, key);
      return "synthetic-vault-handle";
    },
    decrypt: (value) => {
      assert.equal(value, "synthetic-vault-handle");
      return key;
    },
  };
  const { root, companyId, send, restart } = await isolated(t, "full", undefined, mockVault);
  const c = source();
  const mock = transport(t, [item("2026-03-14", 1.25, 82)]);
  const configText = () => readFile(join(root, companyId, "connections.json"), "utf8");
  const session = (await send("connections", c)).sources[0];
  assert.equal(session.auth, "session");
  assert(!(await configText()).includes("synthetic-vault-handle"));
  const stored = (await send("connections", { ...c, remember: true })).sources[0];
  assert.equal(stored.auth, "stored");
  const file = await configText();
  assert(file.includes("synthetic-vault-handle"));
  for (const hidden of [key, privateValue, "rescueDays", "pulse", "2026-03-14"]) assert(!file.includes(hidden));
  const portable = JSON.stringify(await send("portable"));
  for (const hidden of [key, "synthetic-vault-handle", "rescueDays", c.config.label, "1h 15m tracked"])
    assert(!portable.includes(hidden));
  await restart();
  const restored = (await send("connections")).sources[0];
  assert.equal(restored.auth, "stored");
  assert.equal(restored.data, null);
  assert.equal(mock.headers.length, 2);
  const read = (await send("connections", refresh(c.config.id))).sources[0];
  assert.deepEqual(read.data.rescueDays, [{ day: "2026-03-14", hours: 1.25, pulse: 82 }]);
  mock.now += 2000;
  mock.value = () => new Response(privateValue, { status: 401 });
  const denied = (await send("connections", refresh(c.config.id))).sources[0];
  assert.equal(denied.auth, "needed");
  assert(!(await configText()).includes("synthetic-vault-handle"));
  await restart();
  assert.equal((await send("connections")).sources[0].auth, "needed");
});

test("An in-flight response cannot restore a disconnected RescueTime account", async (t) => {
  const { send } = await isolated(t);
  const c = source();
  const mock = transport(t, [item("2026-03-14", 1.25, 82)]);
  const original = (await send("connections", c)).sources[0];
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  mock.now += 2000;
  mock.value = () => {
    started.resolve();
    return pending.promise;
  };
  const checking = send("connections", { ...refresh(c.config.id), expectedRevision: original.configRevision }, 409);
  await started.promise;
  await send("connections", { action: "remove", id: c.config.id, expectedRevision: original.configRevision });
  mock.value = [item("2026-03-12", 8.5, 85)];
  const replacement = { ...c, token: "replacement-reader", expectedRevision: null };
  const current = (await send("connections", replacement)).sources[0];
  pending.resolve(Response.json([item("2026-03-13", 3.75, 43)]));
  await checking;
  const after = (await send("connections")).sources[0];
  assert.equal(current.configRevision, after.configRevision);
  assert.notEqual(after.configRevision, original.configRevision);
  assert.deepEqual(after.data.rescueDays, [{ day: "2026-03-12", hours: 8.5, pulse: 85 }]);
});
