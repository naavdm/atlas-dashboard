import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { connectionHealth, connectionAdvice } = await moduleAt("src/shared/connection-health.ts");

test("connection health keeps readings, retries, disconnected access and disabled schedules distinct", () => {
  const now = Date.parse("2026-03-30T12:00Z");
  const source = {
    config: { minutes: 5, enabled: true },
    updated: now - 60_000,
    auth: "session",
    data: { items: [] },
  };
  const state = (extra, refresh) => connectionHealth({ ...source, ...extra }, now, refresh).state;
  assert.equal(state({}), "connected");
  assert.equal(state({ error: "Offline" }), "delayed");
  assert.equal(state({ auth: "needed", error: "Offline" }), "reconnect");
  assert.equal(state({ config: { minutes: 5, enabled: false }, auth: "needed" }), "paused");
  assert.equal(state({ updated: null, error: "Timeout" }), "failed");
  assert.equal(state({ updated: null, data: null }), "pending");
  const old = now - 11 * 60_000;
  assert.equal(state({ updated: old }), "stale");
  assert.equal(state({ updated: old }, "manual"), "connected");
  assert.equal(state({ updated: old }, "slow"), "connected");
  assert.equal(state({ updated: now - 51 * 60_000 }, "slow"), "stale");
  assert.equal(state({ updated: old, config: { minutes: 0, enabled: true } }), "connected");
  assert.equal(connectionHealth({ ...source, error: "Timeout" }, now).lastSuccess, source.updated);
  assert.match(connectionAdvice({ ...source, error: "Rate limit exceeded" }, now), /frequency/);
  assert.match(connectionAdvice({ ...source, error: "Offline" }, now), /connectivity/);
  assert.equal(connectionAdvice(source, now), "");
});

test("detection takes explicit consent, checks fixed directory markers only and exposes no paths", async (t) => {
  const { root, send, restart } = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  const preview = process.env.ATLAS_PREVIEW;
  t.after(() => {
    if (old) process.env.ATLAS_USER_HOME = old;
    else delete process.env.ATLAS_USER_HOME;
    if (preview) process.env.ATLAS_PREVIEW = preview;
    else delete process.env.ATLAS_PREVIEW;
  });
  const request = { action: "detect" };
  delete process.env.ATLAS_USER_HOME;
  await send("detect-sources", request, 403);
  process.env.ATLAS_USER_HOME = root;
  await send("detect-sources", { ...request, path: root }, 400);
  assert.deepEqual(await send("detect-sources", request), []);
  await mkdir(join(root, ".hermes"));
  await writeFile(join(root, ".hermes", "secret.json"), "fixture-private");
  await writeFile(join(root, ".openclaw"), "unexpected type");
  await mkdir(join(root, ".local/share/chatgpt-desktop-account"), { recursive: true });
  await mkdir(join(root, ".claude/projects"), { recursive: true });
  if (process.platform !== "win32") await symlink(join(root, ".hermes"), join(root, ".codex"), "dir");
  assert.deepEqual(await send("detect-sources", request), [
    { source: "codex", target: "desktop" },
    { source: "claude", target: "" },
    { source: "hermes", target: "" },
  ]);
  assert.equal((await send("connections")).sources.length, 0);
  process.env.ATLAS_PREVIEW = "1";
  await restart();
  await send("detect-sources", request, 403);
});

test("Cooling down an overloaded provider preserves the last good reading and prevents early retries", async (t) => {
  const { send } = await isolated(t);
  let clock = Date.parse("2026-03-30T12:00Z");
  t.mock.method(Date, "now", () => clock);
  let reply = () => Response.json({ data: [] });
  const requests = t.mock.method(globalThis, "fetch", async () => reply());
  const config = {
    source: "wakatime",
    label: "Coding",
    target: "",
    id: crypto.randomUUID(),
    enabled: true,
    minutes: 5,
  };
  const get = async (cmd) => (await send("connections", cmd)).sources[0];
  const refresh = (force = true) => get({ action: "refresh", force, id: config.id });
  const good = await get({ action: "connect", config, token: "fixture-key" });
  assert.equal(good.error, null);
  clock += 3000;
  reply = () => new Response("provider secret", { status: 429, headers: { "Retry-After": "1200" } });
  const throttled = await refresh();
  assert.equal(throttled.retryAt, clock + 1_200_000);
  assert.equal(throttled.updated, good.updated);
  assert.deepEqual(throttled.data, good.data);
  assert(!JSON.stringify(throttled).includes("provider secret"));
  clock += 400000;
  await refresh();
  await refresh(false);
  assert.equal(requests.mock.callCount(), 2);
  clock = throttled.retryAt;
  const again = clock + 120000;
  reply = () =>
    new Response(null, { status: 503, headers: { "retry-after": new Date(again).toUTCString() } });
  assert.equal((await refresh()).retryAt, again);
  clock = again;
  reply = () => new Response(null, { status: 429, headers: { "retry-after": "missing" } });
  assert.equal((await refresh()).retryAt, clock + 60000);
  clock += 60000;
  reply = () => Response.json({ data: [] });
  const success = await refresh();
  assert.equal(success.error, null);
  assert.equal(success.retryAt, undefined);
  assert.equal(success.updated, clock);
  assert.equal(requests.mock.callCount(), 5);
});

test("An exhausted GitHub rate bucket halts optional endpoints while an ordinary 403 stays a permission error", async (t) => {
  const { send } = await isolated(t);
  let clock = Date.parse("2026-03-30T12:00Z");
  t.mock.method(Date, "now", () => clock);
  let forbidden = false;
  const config = {
    source: "github",
    label: "Repository",
    target: "local/test",
    id: crypto.randomUUID(),
    enabled: true,
    minutes: 5,
  };
  const waitUntil = clock + 90000;
  const requests = t.mock.method(globalThis, "fetch", async (url) => {
    if (forbidden) return new Response("sensitive", { status: 403 });
    if (url.endsWith("/repos/local/test")) return Response.json({ full_name: "local/test", name: "test" });
    return new Response("sensitive", {
      status: 403,
      headers: {
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(waitUntil / 1000),
      },
    });
  });
  const first = (await send("connections", { action: "connect", config })).sources[0];
  assert.equal(first.retryAt, waitUntil);
  assert.equal(requests.mock.callCount(), 2);
  assert.match(first.error, /rate limiting/);
  assert(!first.data);
  clock = waitUntil;
  forbidden = true;
  const next = (await send("connections", { action: "refresh", id: config.id, force: true })).sources[0];
  assert.equal(next.retryAt, undefined);
  assert.match(next.error, /read permissions/);
  assert.doesNotMatch(next.error, /rate limit/);
});

test("Saving connection metadata is local unless the owner explicitly requests a new read", async (t) => {
  const { send } = await isolated(t);
  let clock = Date.parse("2026-03-30T12:00Z");
  t.mock.method(Date, "now", () => clock);
  const config = {
    source: "wakatime",
    label: "Coding",
    target: "",
    id: crypto.randomUUID(),
    enabled: true,
    minutes: 0,
  };
  const requests = t.mock.method(globalThis, "fetch", async () => Response.json({ data: [] }));
  await send("connections", { action: "connect", config, token: "fixture-key" });
  clock += 5000;
  await send("connections", { action: "edit", config: { ...config, label: "Tracker" } });
  assert.equal(requests.mock.callCount(), 1);
  const checked = await send("connections", { action: "edit", config, verify: true });
  assert.equal(requests.mock.callCount(), 2);
  assert.equal(checked.sources[0].updated, clock);
  clock += 5000;
  await send("connections", { action: "edit", config: { ...config, enabled: false }, verify: true });
  assert.equal(requests.mock.callCount(), 2);
  await send("connections", { action: "edit", config, verify: true });
  assert.equal(requests.mock.callCount(), 3);
});

test("Credentials in visible connection fields are rejected before the first read or any write", async (t) => {
  const { send, restart } = await isolated(t);
  const requests = t.mock.method(globalThis, "fetch", async () => Response.json({ data: [] }));
  const config = {
    source: "wakatime",
    label: "Coding",
    target: "",
    id: crypto.randomUUID(),
    enabled: true,
    minutes: 0,
  };
  const secret = "synthetic-credential";
  for (const [changes, token = secret] of [
    [{ label: "Coding " + secret }],
    [{ source: "github", target: "test/" + secret }],
    [{ source: "notion", target: crypto.randomUUID(), dateField: secret }],
    [{ source: "trello", target: "abcdef12", label: secret }, "syntheticApp:" + secret],
    [{ label: "Reader • ghp_" + secret }, undefined],
    [{}, "https://example.invalid/" + secret],
  ]) {
    const body = await send(
      "connections",
      { action: "connect", config: { ...config, ...changes }, token },
      400,
    );
    assert(!JSON.stringify(body).includes(secret));
  }
  assert.equal(requests.mock.callCount(), 0);
  await restart();
  assert.deepEqual((await send("connections")).sources, []);
  await send("connections", { action: "connect", config, token: secret });
  const result = await send(
    "connections",
    { action: "edit", config: { ...config, label: "ghp_" + secret } },
    400,
  );
  assert(!JSON.stringify(result).includes(secret));
  const sources = (await send("connections")).sources;
  assert.equal(sources[0].config.label, "Coding");
  assert(!JSON.stringify(sources).includes(secret));
  assert.equal(requests.mock.callCount(), 1);
});
