import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isolated } from "./local.mjs";

const client = randomUUID();
const id = randomUUID();
const begin = { action: "start", source: "outlook", connection: id, client };
const config = { source: "outlook", id, enabled: true, minutes: 15, label: "Microsoft test", target: "" };
const body = (status, values) => Response.json(values, { status });
const authorized = (n = 1, permission = "Calendars.ReadBasic") =>
  body(200, {
    access_token: "access-example-" + n,
    refresh_token: "renew-example-" + n,
    scope: permission,
    token_type: "Bearer",
    expires_in: 3600,
  });
const code = {
  user_code: "TEST-ONLY",
  device_code: "server-only-code",
  verification_uri: "https://microsoft.com/devicelogin",
  interval: 5,
  expires_in: 900,
};
const containsSecrets = /server-only-code|access-example|renew-example|error_description|internal-error/i;
function mock(t, provider, graph) {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const u = new URL(url);
    const params = Object.fromEntries(new URLSearchParams(options.body));
    calls.push({ url, params, options });
    assert.equal(options.redirect, "error");
    if (u.host === "login.microsoftonline.com") {
      assert.equal(options.method, "POST");
      assert.equal(params.client_id, client);
      assert(!params.client_secret);
      return provider(u, params);
    }
    assert.equal(u.host, "graph.microsoft.com");
    assert.equal(options.method, "GET");
    assert.equal(u.pathname, "/v1.0/me/calendar/calendarView");
    return graph ? graph(options) : Response.json({ value: [] });
  });
  return { calls, advance: (ms) => (now += ms) };
}
test("Microsoft sign-in is bound to one permission, connection and workspace. Stored rotation survives restart without exposing credentials", async (t) => {
  const secrets = new Map();
  const vault = {
    encrypt: (data) => {
      const key = randomUUID();
      secrets.set(key, data);
      return key;
    },
    decrypt: (key) => secrets.get(key),
  };
  const { root, send, restart, companyId } = await isolated(t, "full", undefined, vault);
  let ask = 0;
  let renewed = 1;
  let invalid = false;
  const { calls, advance } = mock(t, (url, p) => {
    if (url.pathname.endsWith("/devicecode")) {
      assert.equal(p.scope, "https://graph.microsoft.com/Calendars.ReadBasic offline_access");
      return Response.json(code);
    }
    if (p.grant_type === "refresh_token") {
      assert.equal(p.refresh_token, "renew-example-" + renewed);
      if (invalid) return body(400, { error: "invalid_grant", error_description: "internal-error" });
      return authorized(++renewed);
    }
    assert.equal(p.device_code, code.device_code);
    if (!ask++) return body(400, { error: "authorization_pending" });
    return authorized();
  });
  const a = await send("microsoft-sign-in", begin);
  assert.equal(a.code, "TEST-ONLY");
  assert.doesNotMatch(JSON.stringify(a), containsSecrets);
  const check = { action: "check", flow: a.flow };
  const link = { action: "connect", config, grant: a.flow, remember: true };
  await send("connections", link, 409);
  assert.equal((await send("microsoft-sign-in", check)).state, "waiting");
  assert.equal(calls.length, 1);
  advance(5010);
  assert.equal((await send("microsoft-sign-in", check)).state, "waiting");
  advance(5010);
  assert.deepEqual(await send("microsoft-sign-in", check), { state: "authorized", flow: a.flow });
  for (const other of [
    { ...config, id: randomUUID() },
    { ...config, source: "microsoft" },
  ])
    await send("connections", { ...link, config: other }, 409);
  const source = (await send("connections", link)).sources[0];
  assert(source.renewing);
  assert.equal(source.auth, "stored");
  assert.equal(source.error, null);
  assert.doesNotMatch(JSON.stringify(source), containsSecrets);
  const disk = () => readFile(join(root, companyId, "connections.json"), "utf8");
  assert.doesNotMatch(await disk(), containsSecrets);
  await send("connections", link, 409);
  assert.equal(calls.at(-1).options.headers.Authorization, "Bearer access-example-1");
  await restart();
  const refresh = { action: "refresh", force: true, id };
  for (let n = 2; n < 4; n++) {
    advance(3600000);
    const expectedRevision = (await send("connections")).sources[0].configRevision;
    assert.ok(expectedRevision);
    const pinned = { ...refresh, expectedRevision };
    const both = await Promise.all([send("connections", pinned), send("connections", pinned)]);
    assert.ok(both.every(snapshot => snapshot.sources[0].configRevision === expectedRevision));
    assert.equal(renewed, n);
    assert(!both.some((x) => x.sources[0].error));
    assert.equal(calls.at(-1).options.headers.Authorization, "Bearer access-example-" + n);
    assert.doesNotMatch(await disk(), containsSecrets);
    await restart();
  }
  await send("connections", refresh);
  advance(3600000);
  invalid = true;
  const failed = (await send("connections", refresh)).sources[0];
  assert.equal(failed.auth, "needed");
  assert.deepEqual(failed.data.calendar, []);
  assert.doesNotMatch(JSON.stringify(failed), containsSecrets);
  assert.equal(JSON.parse(await disk()).entries[0].secure, undefined);
  await restart();
  const attempts = calls.length;
  assert.equal((await send("connections", refresh)).sources[0].auth, "needed");
  assert.equal(calls.length, attempts);
  await send("connections", { action: "remove", id });
  assert.equal(JSON.parse(await disk()).entries.length, 0);
});
test("denied, wrong grant, canceled and expired device requests release no access, preview issues no provider request", async (t) => {
  const { send } = await isolated(t);
  let mode = "cancel";
  const { advance, calls } = mock(t, (url, p) => {
    if (url.pathname.endsWith("/devicecode"))
      return Response.json(
        mode === "url" ? { ...code, verification_uri: "https://not-microsoft.invalid/" } : code,
      );
    if (mode === "wrong") return authorized(1, "Tasks.Read");
    if (mode === "slow") return body(400, { error: "slow_down" });
    return body(400, { error: "authorization_declined", error_description: "internal-error" });
  });
  const saved = process.env.ATLAS_PREVIEW;
  process.env.ATLAS_PREVIEW = "1";
  try {
    await send("microsoft-sign-in", begin, 403);
  } finally {
    if (saved === undefined) delete process.env.ATLAS_PREVIEW;
    else process.env.ATLAS_PREVIEW = saved;
  }
  await send("microsoft-sign-in", { ...begin, source: "github" }, 400);
  assert.equal(calls.length, 0);
  for (mode of ["cancel", "expire", "decline", "url", "wrong", "slow"]) {
    if (mode === "url") {
      await send("microsoft-sign-in", begin, 400);
      continue;
    }
    const { flow } = await send("microsoft-sign-in", begin);
    if (mode === "cancel") await send("microsoft-sign-in", { action: "cancel", flow });
    advance(mode === "expire" ? 901000 : 6000);
    const result = await send(
      "microsoft-sign-in",
      { action: "check", flow },
      mode === "slow" ? 200 : mode === "decline" ? 400 : mode === "wrong" ? 503 : 409,
    );
    assert.doesNotMatch(JSON.stringify(result), containsSecrets);
    if (mode === "slow") assert.equal(result.wait, 10);
    await send("connections", { action: "connect", config, grant: flow }, 409);
  }
});
test("a harmless display edit during automatic renewal keeps the new credential and the edited settings", async (t) => {
  const { send } = await isolated(t);
  const started = Promise.withResolvers();
  const renewed = Promise.withResolvers();
  let renewals = 0;
  const { advance, calls } = mock(t, (url, p) => {
    if (url.pathname.endsWith("/devicecode")) return Response.json(code);
    if (p.grant_type !== "refresh_token") return authorized();
    started.resolve();
    if (++renewals === 1) return renewed.promise;
    return body(400, { error: "invalid_grant" });
  });
  const { flow } = await send("microsoft-sign-in", { ...begin, expectedRevision: null });
  advance(5010);
  await send("microsoft-sign-in", { action: "check", flow });
  const { sources: [row] } = await send("connections", {
    action: "connect", config, grant: flow, expectedRevision: null,
  });
  advance(3600000);
  const expectedRevision = row.configRevision;
  const pending = send("connections", { action: "refresh", id, force: false, expectedRevision });
  await started.promise;
  const change = { ...config, label: "Renamed calendar", minutes: 5 };
  const { sources: [edited] } = await send("connections", { action: "edit", config: change, expectedRevision });
  assert.notEqual(edited.configRevision, expectedRevision);
  assert.equal(calls.at(-1).options.signal.aborted, false);
  renewed.resolve(authorized(2));
  const latest = (await pending).sources[0];
  assert.equal(latest.configRevision, edited.configRevision);
  assert.equal(latest.config.label, change.label);
  advance(5 * 60000 + 100);
  const refreshed = (await send("connections", { action: "refresh", id, force: false,
    expectedRevision: latest.configRevision })).sources[0];
  assert.equal(refreshed.error, null);
  assert.equal(refreshed.auth, "session");
  assert.equal(renewals, 1);
  assert.equal(calls.at(-1).options.headers.Authorization, "Bearer access-example-2");
  assert.doesNotMatch(JSON.stringify(refreshed), containsSecrets);
});
test("a late Microsoft renewal cannot revive a disconnected account", async (t) => {
  const { send } = await isolated(t);
  let go, started;
  const pending = new Promise((r) => (go = r)),
    start = new Promise((r) => (started = r));
  const { advance, calls } = mock(t, (url, p) => {
    if (url.pathname.endsWith("/devicecode")) return Response.json(code);
    if (p.grant_type === "refresh_token") {
      started();
      return pending;
    }
    return authorized();
  });
  const { flow } = await send("microsoft-sign-in", begin);
  advance(5010);
  await send("microsoft-sign-in", { action: "check", flow });
  await send("connections", { action: "connect", config, grant: flow });
  advance(3600000);
  const req = send("connections", { action: "refresh", id, force: true });
  await start;
  await send("connections", { action: "remove", id });
  assert.equal(calls.at(-1).options.signal.aborted, true);
  go(authorized(2));
  assert.deepEqual((await req).sources, []);
  assert.equal(calls.filter((c) => c.url.includes("graph.microsoft.com/")).length, 1);
});
test("one early 401 renews once, transient errors keep access and a rejected renewal requires reconnect", async (t) => {
  const { send } = await isolated(t);
  let renewals = 0,
    mode = "early";
  const { advance } = mock(
    t,
    (url, p) => {
      if (url.pathname.endsWith("/devicecode")) return Response.json(code);
      if (p.grant_type === "refresh_token") return authorized(2 + renewals++);
      return authorized();
    },
    (options) => {
      if (mode === "offline") return body(503, {});
      if (mode === "reject" || options.headers.Authorization === "Bearer access-example-1")
        return body(401, {});
      return Response.json({ value: [] });
    },
  );
  const { flow } = await send("microsoft-sign-in", begin);
  advance(5100);
  await send("microsoft-sign-in", { action: "check", flow });
  const first = (await send("connections", { action: "connect", config, grant: flow })).sources[0];
  assert.equal(first.error, null);
  assert.equal(renewals, 1);
  const refresh = async (next) => {
    mode = next;
    advance(30000);
    return (await send("connections", { action: "refresh", id, force: true })).sources[0];
  };
  const failed = await refresh("offline");
  assert(failed.error && failed.auth === "session");
  assert.equal(renewals, 1);
  assert.equal((await refresh("online")).error, null);
  assert.equal((await refresh("reject")).auth, "needed");
  assert.equal(renewals, 2);
});

test("Outlook secondary calendar selection and renewal both retain Calendars.ReadBasic", async (t) => {
  const { send } = await isolated(t);
  const chosen = "AAeK_+QB-/42==";
  let now = Date.now(),
    views = 0,
    lists = 0;
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (raw, options) => {
    const u = new URL(raw);
    assert.equal(options.redirect, "error");
    if (u.host === "login.microsoftonline.com") {
      const params = new URLSearchParams(options.body);
      if (u.pathname.endsWith("/devicecode")) {
        assert.equal(params.get("scope"), "https://graph.microsoft.com/Calendars.ReadBasic offline_access");
        return Response.json(code);
      }
      if (params.get("grant_type") === "refresh_token") return authorized(2);
      return authorized();
    }
    assert.equal(u.host, "graph.microsoft.com");
    assert.equal(options.method, "GET");
    if (u.pathname === "/v1.0/me/calendars") {
      lists++;
      return Response.json({ value: [{ id: chosen, name: "Work", isDefaultCalendar: false }] });
    }
    assert.equal(u.pathname, "/v1.0/me/calendars/" + encodeURIComponent(chosen) + "/calendarView");
    views++;
    return Response.json({ value: [] });
  });
  const a = await send("microsoft-sign-in", begin);
  const list = { source: "outlook", connection: id, grant: a.flow };
  await send("calendar-choices", list, 409);
  now += 5010;
  assert.equal((await send("microsoft-sign-in", { action: "check", flow: a.flow })).state, "authorized");
  const options = await send("calendar-choices", list);
  assert.deepEqual(
    options.entries.map((c) => c.name),
    ["Work"],
  );
  assert(!JSON.stringify(options).includes(chosen));
  const result = (
    await send("connections", {
      action: "connect",
      config,
      grant: a.flow,
      calendar: { choice: options.entries[0].choice },
    })
  ).sources[0];
  assert.equal(result.error, null);
  assert.equal(result.renewing, true);
  assert(!JSON.stringify(result).includes(chosen));
  assert.doesNotMatch(JSON.stringify(result), containsSecrets);
  now += 3600000;
  const refresh = (await send("connections", { action: "refresh", force: true, id })).sources[0];
  assert.equal(refresh.error, null);
  assert.equal(views, 2);
  assert.equal(lists, 1);
});

test("Microsoft confirms only the requested Graph service permission and normal sign-in defaults", async (t) => {
  const saved = new Map();
  const vault = {
    encrypt: (data) => {
      const key = randomUUID();
      saved.set(key, data);
      return key;
    },
    decrypt: (key) => saved.get(key),
  };
  const { root, send, restart, companyId } = await isolated(t, "full", undefined, vault);
  let granted = "openid email profile offline_access User.Read https://graph.microsoft.com/Calendars.ReadBasic";
  const { calls, advance } = mock(t, (url, params) => {
    if (url.pathname.endsWith("/devicecode")) return Response.json(code);
    return authorized(params.grant_type === "refresh_token" ? 2 : 1, granted);
  });
  const start = () => send("microsoft-sign-in", begin);
  const poll = async (flow, status = 200) => {
    advance(5100);
    return send("microsoft-sign-in", { action: "check", flow }, status);
  };
  const disk = () => readFile(join(root, companyId, "connections.json"), "utf8");
  const connect = (flow) => ({ action: "connect", config, grant: flow, remember: true });
  const valid = await start();
  assert.equal((await poll(valid.flow)).state, "authorized");
  const [first] = (await send("connections", connect(valid.flow))).sources;
  assert.equal(first.auth, "stored");
  const prior = await disk();
  for (granted of [
    "Calendars.ReadBasic Calendars.ReadWrite",
    "Calendars.ReadBasic https://graph.microsoft.com/Files.Read",
    "https://other.invalid/Calendars.ReadBasic",
    "Calendars.ReadBasic .default",
    "Calendars.ReadBasic%20Mail.Send",
    "Calendars.ReadBasic internal-error",
    "Calendars.ReadBasic %",
    ["Calendars.ReadBasic"],
  ]) {
    const { flow } = await start();
    const denied = await poll(flow, 503);
    assert.doesNotMatch(JSON.stringify(denied), containsSecrets);
    await send("connections", connect(flow), 409);
    assert.equal(await disk(), prior);
    assert.deepEqual((await send("connections")).sources[0], first);
  }
  assert.equal(saved.size, 1);
  // A legitimate qualified scope on renewal remains valid.
  const refresh = { action: "refresh", id, force: true };
  granted = "https%3A%2F%2Fgraph.microsoft.com%2Fcalendars.readbasic";
  advance(3600000);
  assert.equal((await send("connections", refresh)).sources[0].error, null);
  assert.equal(saved.size, 2);
  granted = "Calendars.ReadBasic User.Read Tasks.ReadWrite";
  advance(3600000);
  const [revoked] = (await send("connections", refresh)).sources;
  assert.equal(revoked.auth, "needed");
  assert.match(revoked.error, /extra permissions/);
  assert.doesNotMatch(JSON.stringify(revoked), /Tasks.ReadWrite|access-example|renew-example/);
  assert.equal(JSON.parse(await disk()).entries[0].secure, undefined);
  assert.equal(saved.size, 2);
  assert.equal(calls.filter((c) => c.url.includes("graph.microsoft.com/")).length, 2);
  for (const entry of calls.filter((c) => c.url.endsWith("/devicecode") || c.params.grant_type === "refresh_token"))
    assert.equal(entry.params.scope, "https://graph.microsoft.com/Calendars.ReadBasic offline_access");
  await restart();
  const size = calls.length;
  assert.equal((await send("connections", refresh)).sources[0].auth, "needed");
  assert.equal(calls.length, size);
});

for (const cooperative of [true, false]) {
  test("canceling an active Microsoft poll discards approval even when fetch " +
    (cooperative ? "aborts" : "finishes late"), async (t) => {
    const { send } = await isolated(t);
    const started = Promise.withResolvers();
    const response = Promise.withResolvers();
    const { advance, calls } = mock(t, (url) => {
      if (url.pathname.endsWith("/devicecode")) return Response.json(code);
      const signal = calls.at(-1).options.signal;
      if (cooperative) signal.addEventListener("abort", () => response.reject(signal.reason), { once: true });
      started.resolve(signal);
      return response.promise;
    });
    const { flow } = await send("microsoft-sign-in", begin);
    advance(5100);
    const polling = send("microsoft-sign-in", { action: "check", flow }, 409);
    const signal = await started.promise;
    assert.equal(signal.aborted, false);
    await send("microsoft-sign-in", { action: "cancel", flow });
    assert.equal(signal.aborted, true);
    response.resolve(authorized());
    assert.doesNotMatch(JSON.stringify(await polling), containsSecrets);
    await send("connections", { action: "connect", config, grant: flow }, 409);
    assert.deepEqual((await send("connections")).sources, []);
    assert.equal(calls.length, 2);
  });
}
