import { test } from "node:test";
import { get } from "node:http";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isolated } from "./local.mjs";

const client = "123456789-testonly.apps.googleusercontent.com";
const secret = "client-example-test";
const key = "google-sign-in";
const source = "googleCalendar";
const scope = "https://www.googleapis.com/auth/calendar.events.readonly";
const id = randomUUID();
const cmd = { action: "start", connection: id, source, client, secret };
const config = { source, id, enabled: true, minutes: 15, label: "Calendar test", target: "" };
const urlOf = (state) => new URL(state.url).searchParams;
// Use a real, independent client for the loopback redirect. The provider
// transport is mocked via fetch below. Never automatically follow a redirect.
async function localGet(address) {
  const url = new URL(address);
  assert.equal(url.protocol, "http:");
  assert.equal(url.hostname, "127.0.0.1");
  const response = await new Promise((ok, fail) => {
    get(url, { agent: false, signal: AbortSignal.timeout(3000) }, ok).on("error", fail);
  });
  const chunks = [];
  for await (const part of response) chunks.push(part);
  return new Response(Buffer.concat(chunks), { status: response.statusCode, headers: response.headers });
}
const traces =
  /client-example-test|access-example|refresh-example|error_description|echoed-private|test-auth-code|code_verifier/;
async function respond(state, params = { code: "test-auth-code" }) {
  const p = urlOf(state);
  const base = p.get("redirect_uri");
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const link = base + "/?" + new URLSearchParams({ state: p.get("state"), ...params });
  const result = await localGet(link);
  assert.equal(result.status, 303);
  assert.equal(result.headers.get("location"), "/done");
  assert.equal(result.headers.get("cache-control"), "no-store");
  await result.text();
  const closed = await localGet(base + "/done");
  assert.equal(closed.status, 200);
  assert.doesNotMatch(await closed.text(), traces);
  return base;
}
async function check(send, flow, status = 200) {
  // Allow time for the temporary HTTP callback to finish exchanging the code.
  for (let i = 0; i < 60; i++) {
    const result = await send(key, { action: "check", flow }, status);
    if (result.state !== "waiting") return result;
    await delay(10);
  }
  throw Error("Callback not received");
}
function fixture(t, swap, calendar = () => Response.json({ items: [] })) {
  let now = Date.now();
  const calls = [];
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (raw, options) => {
    const u = new URL(raw);
    const p = Object.fromEntries(new URLSearchParams(options.body));
    calls.push({ url: u, options, fields: p });
    assert.equal(options.redirect, "error");
    if (u.hostname === "oauth2.googleapis.com") {
      assert.equal(u.pathname, "/token");
      assert.equal(options.method, "POST");
      assert.equal(p.client_id, client);
      assert.equal(p.client_secret, secret);
      return swap(p);
    }
    assert.equal(u.hostname, "www.googleapis.com");
    assert.equal(u.pathname, "/calendar/v3/calendars/primary/events");
    assert.equal(options.method, "GET");
    return calendar(options);
  });
  return { calls, advance: (ms) => (now += ms) };
}
const good = (no = 1, data = {}) =>
  Response.json({
    access_token: "access-example-" + no,
    refresh_token: "refresh-example-" + no,
    scope,
    expires_in: 3600,
    token_type: "Bearer",
    ...data,
  });
test("Google Desktop consent binds a verified PKCE code to the local workspace, source and connection. Vault renewal survives restart and rejection clears it", async (t) => {
  const store = new Map();
  const vault = {
    encrypt: (data) => {
      const key = randomUUID();
      store.set(key, data);
      return key;
    },
    decrypt: (key) => store.get(key),
  };
  const { send, root, companyId, restart } = await isolated(t, "full", undefined, vault);
  let state,
    renew = 1,
    revoked = false;
  const { calls, advance } = fixture(t, (p) => {
    if (p.grant_type === "refresh_token") {
      assert.equal(p.refresh_token, "refresh-example-" + renew);
      if (revoked)
        return Response.json(
          { error: "invalid_grant", error_description: "echoed-private" },
          { status: 400 },
        );
      return good(++renew, { scope: undefined });
    }
    assert.equal(p.grant_type, "authorization_code");
    assert.equal(p.code, "test-auth-code");
    assert.equal(p.redirect_uri, urlOf(state).get("redirect_uri"));
    assert.match(p.code_verifier, /^[\w-]{43,128}$/);
    assert.equal(
      createHash("sha256").update(p.code_verifier).digest("base64url"),
      urlOf(state).get("code_challenge"),
    );
    return good();
  });
  state = await send(key, cmd);
  assert.equal(new URL(state.url).origin, "https://accounts.google.com");
  assert.equal(state.state, "waiting");
  assert.doesNotMatch(JSON.stringify(state), traces);
  const p = urlOf(state);
  assert.equal(p.get("scope"), scope);
  assert.equal(p.get("client_id"), client);
  assert.equal(p.get("code_challenge_method"), "S256");
  assert.equal(p.get("access_type"), "offline");
  const callback = p.get("redirect_uri");
  assert.equal((await localGet(callback + "/?code=test-only&state=different")).status, 403);
  assert.equal(
    (await localGet(callback + "/?code=test-only&state=" + p.get("state") + "&state=extra")).status,
    403,
  );
  assert.equal(calls.length, 0);
  const save = { action: "connect", config, grant: state.flow, remember: true };
  await send("connections", save, 409);
  await respond(state);
  await assert.rejects(localGet(callback + "/"));
  assert.deepEqual(await check(send, state.flow), { state: "authorized", flow: state.flow });
  await send("connections", { ...save, config: { ...config, id: randomUUID() } }, 409);
  await send("connections", { ...save, config: { ...config, source: "google" } }, 409);
  await send("connections", { ...save, config: { ...config, source: "outlook" } }, 409);
  const result = (await send("connections", save)).sources[0];
  assert.equal(result.renewing, true);
  assert.equal(result.auth, "stored");
  assert.equal(result.error, null);
  assert.doesNotMatch(JSON.stringify(result), traces);
  assert.doesNotMatch(JSON.stringify(await send("portable")), traces);
  assert.equal(calls.at(-1).options.headers.Authorization, "Bearer access-example-1");
  const disk = () => readFile(join(root, companyId, "connections.json"), "utf8");
  assert.doesNotMatch(await disk(), traces);
  await send("connections", save, 409);
  const refresh = { action: "refresh", id, force: true };
  for (let i = 2; i <= 3; i++) {
    await restart();
    advance(3600000);
    const updates = await Promise.all([send("connections", refresh), send("connections", refresh)]);
    assert(updates.every((row) => !row.sources[0].error));
    assert.equal(renew, i);
    assert.equal(calls.at(-1).options.headers.Authorization, "Bearer access-example-" + i);
    assert.doesNotMatch(await disk(), traces);
  }
  advance(3600000);
  revoked = true;
  const failed = (await send("connections", refresh)).sources[0];
  assert.equal(failed.auth, "needed");
  assert.doesNotMatch(JSON.stringify(failed), traces);
  assert.equal(JSON.parse(await disk()).entries[0].secure, undefined);
  await restart();
  const count = calls.length;
  assert.equal((await send("connections", refresh)).sources[0].auth, "needed");
  assert.equal(calls.length, count);
});

test("Google Desktop consent rejects wrong scopes, missing renewal, cancellation, expiry, provider errors and private preview sign-in", async (t) => {
  const { send } = await isolated(t);
  let mode = "different";
  const { calls, advance } = fixture(t, () => {
    if (mode === "different") return good(1, { scope: "https://www.googleapis.com/auth/tasks.readonly" });
    if (mode === "extra") return good(1, { scope: scope + " https://www.googleapis.com/auth/calendar" });
    if (mode === "empty") return good(1, { refresh_token: undefined });
    return Response.json({ error: "invalid_grant", error_description: "echoed-private" }, { status: 400 });
  });
  await send(key, { ...cmd, client: "test-only" }, 400);
  await send(key, { ...cmd, source: "outlook" }, 400);
  await send(key, { ...cmd, redirect: "https://example.org/" }, 400);
  const saved = process.env.ATLAS_PREVIEW;
  try {
    process.env.ATLAS_PREVIEW = "1";
    await send(key, cmd, 403);
  } finally {
    if (saved === undefined) delete process.env.ATLAS_PREVIEW;
    else process.env.ATLAS_PREVIEW = saved;
  }
  for (mode of ["cancel", "expire", "decline", "different", "extra", "empty", "error"]) {
    const state = await send(key, cmd);
    const endpoint = urlOf(state).get("redirect_uri");
    const c = { action: "check", flow: state.flow };
    if (mode === "expire" || mode === "cancel") {
      if (mode === "cancel")
        assert.equal((await send(key, { action: "cancel", flow: state.flow })).state, "canceled");
      else advance(9 * 60 * 1000);
      await send(key, c, 409);
    } else {
      await respond(
        state,
        mode === "decline" ? { error: "access_denied", error_description: "echoed-private" } : undefined,
      );
      assert.doesNotMatch(JSON.stringify(await send(key, c, 400)), traces);
    }
    await assert.rejects(localGet(endpoint + "/"));
    await send("connections", { action: "connect", config, grant: state.flow }, 409);
  }
  assert.equal(calls.length, 4);
  assert.equal((await send("connections")).sources.length, 0);
});
test("A workspace change closes active Google sign-in callbacks and old authorizations cannot cross profiles", async (t) => {
  const { send, companyId } = await isolated(t);
  const { calls } = fixture(t, () => good());
  const unused = await send(key, cmd);
  const inProgress = await send(key, { ...cmd, source: "google", connection: randomUUID() });
  const approved = await send(key, cmd);
  assert.notEqual(urlOf(unused).get("code_challenge"), urlOf(approved).get("code_challenge"));
  await respond(approved);
  assert.equal((await check(send, approved.flow)).state, "authorized");
  const added = await send("workspaces", { action: "create", starter: "daily", name: "Other" });
  for (const state of [unused, inProgress]) {
    const endpoint = urlOf(state).get("redirect_uri");
    await assert.rejects(localGet(endpoint + "/"));
  }
  await send("connections", { action: "connect", config, grant: approved.flow }, 404);
  await send("/api/workspace/atlas/owner/workspaces/" + added.id, { action: "switch", id: companyId });
  await send("connections", { action: "connect", config, grant: approved.flow }, 409);
  assert.equal(calls.length, 1);
});
test("Google access handles a transient failure and retries a revoked access token at most once without assigning any new authority", async (t) => {
  const { send } = await isolated(t);
  let fail = false,
    reject = false,
    count = 0;
  const { advance } = fixture(
    t,
    (p) => {
      if (p.grant_type === "authorization_code") return good();
      count++;
      if (fail) return Response.json({}, { status: 503 });
      return good(1 + count);
    },
    () =>
      reject ? Response.json({ error: "echoed-private" }, { status: 401 }) : Response.json({ items: [] }),
  );
  const state = await send(key, cmd);
  await respond(state);
  assert.equal((await check(send, state.flow)).state, "authorized");
  const link = { action: "connect", config, grant: state.flow };
  await send("connections", { ...link, remember: true }, 400);
  const saved = (await send("connections", link)).sources[0];
  assert.equal(saved.auth, "session");
  const refresh = async () => (await send("connections", { action: "refresh", id, force: true })).sources[0];
  fail = true;
  advance(3600000);
  const transient = await refresh();
  assert.match(transient.error, /unavailable/i);
  assert.equal(transient.auth, "session");
  assert.equal(transient.updated, saved.updated);
  fail = false;
  assert.equal((await refresh()).error, null);
  assert.equal(count, 2);
  advance(2500);
  reject = true;
  const failed = await refresh();
  assert.equal(failed.auth, "needed");
  assert.doesNotMatch(JSON.stringify(failed), traces);
  assert.equal(count, 3);
});
test("Google approval arriving after cancellation leaves no usable grant", async (t) => {
  const { send } = await isolated(t);
  let finish;
  const { calls } = fixture(
    t,
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = await send(key, cmd);
  await respond(pending);
  assert.equal((await send(key, { action: "check", flow: pending.flow })).state, "waiting");
  await send(key, { action: "cancel", flow: pending.flow });
  assert.equal(calls.at(-1).options.signal.aborted, true);
  finish(good());
  await delay(20);
  await send(key, { action: "check", flow: pending.flow }, 409);
  await send("connections", { action: "connect", config, grant: pending.flow }, 409);
});

test("Only explicit Google calendar listing can request the additional scope, then only a selected connection can retain it", async (t) => {
  const { send } = await isolated(t);
  const calendarId = "qa+team#12@group.v.calendar.google.com";
  const listScope = "https://www.googleapis.com/auth/calendar.calendarlist.readonly";
  const request = { ...cmd, calendarList: true };
  const lookup = (flow) => ({ connection: id, source, grant: flow });
  let returnedScope = scope;
  let listed = 0;
  let reads = 0;
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (raw, options) => {
    const u = new URL(raw);
    assert.equal(options.redirect, "error");
    if (u.hostname === "oauth2.googleapis.com") {
      const fields = new URLSearchParams(options.body);
      if (fields.get("grant_type") === "refresh_token") {
        assert.equal(fields.get("refresh_token"), "refresh-example-1");
        return good(2, { scope: undefined });
      }
      return good(1, { scope: returnedScope });
    }
    assert.equal(u.hostname, "www.googleapis.com");
    assert.equal(options.method, "GET");
    if (u.pathname === "/calendar/v3/users/me/calendarList") {
      assert.equal(options.headers.Authorization, "Bearer access-example-1");
      listed++;
      return Response.json({ items: [{ id: calendarId, summary: "Team", accessRole: "reader" }] });
    }
    assert.equal(u.pathname, "/calendar/v3/calendars/" + encodeURIComponent(calendarId) + "/events");
    reads++;
    return Response.json({ items: [] });
  });
  for (const source of ["google", "googleDrive"]) await send(key, { ...request, source }, 400);
  const primary = await send(key, cmd);
  assert.equal(urlOf(primary).get("scope"), scope);
  await respond(primary);
  assert.equal((await check(send, primary.flow)).state, "authorized");
  await send("calendar-choices", lookup(primary.flow), 403);
  assert.equal(listed, 0);
  await send(key, { action: "cancel", flow: primary.flow });
  for (returnedScope of [
    scope,
    listScope,
    scope + " " + listScope + " https://www.googleapis.com/auth/tasks.readonly",
  ]) {
    const declined = await send(key, request);
    await respond(declined);
    assert.doesNotMatch(
      JSON.stringify(await send(key, { action: "check", flow: declined.flow }, 400)),
      traces,
    );
  }
  returnedScope = listScope + " " + scope;
  const state = await send(key, request);
  assert.equal(urlOf(state).get("scope"), scope + " " + listScope);
  await respond(state);
  assert.equal((await check(send, state.flow)).state, "authorized");
  await send("calendar-choices", { ...lookup(state.flow), connection: randomUUID() }, 409);
  const names = await send("calendar-choices", lookup(state.flow));
  assert.deepEqual(
    names.entries.map((e) => e.name),
    ["Team"],
  );
  assert(!JSON.stringify(names).includes(calendarId));
  const link = { action: "connect", config, grant: state.flow };
  await send("connections", link, 400);
  const saved = (await send("connections", { ...link, calendar: { choice: names.entries[0].choice } }))
    .sources[0];
  assert.equal(saved.error, null);
  assert.equal(saved.renewing, true);
  assert.doesNotMatch(JSON.stringify(saved), traces);
  now += 3600000;
  const refresh = (await send("connections", { action: "refresh", force: true, id })).sources[0];
  assert.equal(refresh.error, null);
  assert.equal(reads, 2);
  assert.equal(listed, 1);
  // A re-link reads the pinned calendar without requiring new directory access.
  returnedScope = scope;
  const reconnect = await send(key, cmd);
  await respond(reconnect);
  assert.equal((await check(send, reconnect.flow)).state, "authorized");
  const relink = (await send("connections", { ...link, config: saved.config, grant: reconnect.flow }))
    .sources[0];
  assert.equal(relink.error, null);
  assert.equal(relink.config.target, saved.config.target);
  assert.equal(listed, 1);
  assert.equal(reads, 3);
});

test("replacing Google access cancels an outstanding renewal and ignores a late token", async (t) => {
  const { send } = await isolated(t);
  const started = Promise.withResolvers();
  const late = Promise.withResolvers();
  const { calls, advance } = fixture(t, (fields) => {
    if (fields.grant_type === "authorization_code") return good(1);
    started.resolve();
    return late.promise;
  });
  const state = await send(key, cmd);
  await respond(state);
  assert.equal((await check(send, state.flow)).state, "authorized");
  const [first] = (await send("connections", { action: "connect", config, grant: state.flow })).sources;
  assert.equal(first.auth, "session");
  advance(3600000);
  const pending = send("connections", {
    action: "refresh", id, force: true, expectedRevision: first.configRevision,
  }, 409);
  await started.promise;
  const renewal = calls.at(-1);
  const [next] = (await send("connections", {
    action: "connect", config, token: "new-synthetic-access", expectedRevision: first.configRevision,
  })).sources;
  assert(renewal.options.signal.aborted);
  late.resolve(good(2));
  await pending;
  assert.equal(next.error, null);
  assert.deepEqual((await send("connections")).sources[0], next);
  assert.doesNotMatch(JSON.stringify(next), traces);
  assert.equal(calls.filter((c) => c.url.hostname === "www.googleapis.com").length, 2);
  assert.equal(calls.at(-1).options.headers.Authorization, "Bearer new-synthetic-access");
});
