import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";

const { guardedWatch, summaryProtocol, historyProtocol, sourceWatch, unpackSources } =
  await moduleAt("src/shared/connections.ts");
const account = (source = "googleCalendar") => ({
  source,
  id: randomUUID(),
  minutes: 15,
  label: "My calendar",
  target: "",
  enabled: true,
});
const watch = (prior, protocol = summaryProtocol) => ({
  "X-Atlas-Watch": guardedWatch + sourceWatch(prior, protocol),
});
const one = (snapshot) => snapshot.sources[0];
const fresh = (config) => ({
  action: "connect",
  config,
  token: "fixture-local-calendar",
  expectedRevision: null,
});
const hidden = /fixture-local-|local-only-|never-expose-/i;

async function setup(t, respond) {
  const { root, send, restart, companyId } = await isolated(t);
  let time = Date.now();
  t.mock.method(Date, "now", () => time);
  const advance = (ms = 61 * 60_000) => {
    time += ms;
  };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(input);
    calls.push(url.pathname);
    if (respond) return respond(url, init);
    assert.equal(url.host, "www.googleapis.com");
    assert.equal(url.pathname, "/calendar/v3/calendars/primary/events");
    assert.equal(init.redirect, "error");
    return Response.json({ items: [] });
  });
  const disk = () => readFile(join(root, companyId, "connections.json"), "utf8");
  async function call(cmd, status = 200, previous) {
    const response = await send("connections", cmd, status, watch(previous));
    assert.doesNotMatch(JSON.stringify(response), hidden);
    if (status !== 200) return response;
    return unpackSources(response, previous);
  }
  return { send, call, calls, disk, advance, restart };
}

test("guarded editor uses independent opaque generations, keeps old watch clients and saved disks readable", async (t) => {
  const { send, call, calls, disk, advance, restart } = await setup(t);
  const config = account();
  const { id } = config;
  const initial = await call(fresh(config));
  const row = one(initial);
  assert.equal(row.error, null);
  assert.equal(row.auth, "session");
  assert.match(row.configRevision, /^[0-9a-f-]{36}$/);
  assert.notEqual(row.configRevision, initial.version);
  assert.notEqual(row.configRevision, id);
  assert.notEqual(row.configRevision, row.payloadTag);
  assert.equal(calls.length, 1);
  const originalDisk = await disk();
  assert.doesNotMatch(originalDisk, hidden);
  assert.ok(!originalDisk.includes(row.configRevision));
  for (const protocol of [summaryProtocol, historyProtocol]) {
    const legacy = await send("connections", undefined, 200, {
      "X-Atlas-Watch": sourceWatch(undefined, protocol),
    });
    assert.ok(!("configRevision" in one(legacy)));
    assert.equal(
      one(await send("connections", undefined, 200, watch(undefined, protocol))).configRevision,
      row.configRevision,
    );
  }
  assert.equal(one(await send("connections")).configRevision, row.configRevision);
  const expectedRevision = row.configRevision;
  await call(fresh(config), 409);
  await call({ action: "edit", config }, 409);
  await call({ action: "edit", config, expectedRevision: null }, 400);
  await call({ action: "remove", id, expectedRevision: "invalid" }, 400);
  await call({ action: "remove", id, expectedRevision: initial.version }, 409);
  const unchanged = await call({ action: "edit", config, expectedRevision }, 200, initial);
  assert.deepEqual(initial, unchanged);
  assert.equal(await disk(), originalDisk);
  assert.equal(calls.length, 1);
  advance();
  const polled = await call({ action: "refresh", id, force: false, expectedRevision }, 200, initial);
  assert.equal(calls.length, 2);
  assert.notEqual(polled.version, initial.version);
  assert.equal(one(polled).configRevision, expectedRevision);
  advance();
  const verified = await call({ action: "edit", config, verify: true, expectedRevision });
  assert.equal(calls.length, 3);
  assert.equal(one(verified).configRevision, expectedRevision);
  const second = await call(fresh({ ...account("outlook"), enabled: false }));
  assert.notEqual(second.sources[1].configRevision, expectedRevision);
  const changed = await call({ action: "edit", config: { ...config, label: "New name" }, expectedRevision });
  assert.equal(changed.sources[1].configRevision, second.sources[1].configRevision);
  assert.notEqual(one(changed).configRevision, expectedRevision);
  await restart();
  const next = one(await call());
  assert.equal(next.config.label, "New name");
  assert.notEqual(next.configRevision, one(changed).configRevision);
  assert.equal(next.auth, "needed");
  await call({ action: "remove", id, expectedRevision: one(changed).configRevision }, 409);
  // An old command still runs. Every mutation invalidates a guarded editor.
  await send("connections", { action: "edit", config });
  await call({ action: "remove", id, expectedRevision: next.configRevision }, 409);
  assert.equal(calls.length, 3);
});

test("two tabs cannot overwrite, delete, rebind or poll an identical-looking replacement, even after remove and re-add", async (t) => {
  const { call, send, disk, advance, calls } = await setup(t);
  const config = account();
  const { id } = config;
  const first = await call(fresh(config));
  const expectedRevision = one(first).configRevision;
  const second = await call({ ...fresh(config), token: "fixture-local-replacement", expectedRevision });
  assert.deepEqual(one(first).config, one(second).config);
  assert.equal(one(first).auth, one(second).auth);
  assert.notEqual(one(second).configRevision, expectedRevision);
  const stale = [
    { action: "edit", config: { ...config, enabled: false }, expectedRevision },
    { action: "remove", id, expectedRevision },
    { action: "calendarVisibility", id, visible: false, expectedRevision },
    { ...fresh(config), expectedRevision },
    { action: "refresh", id, force: true, expectedRevision },
  ];
  async function assertProtected(expected) {
    advance();
    const before = await disk();
    const count = calls.length;
    for (const cmd of stale) assert.match((await call(cmd, 409)).error, /connection changed/i);
    const automatic = await call({ action: "refresh", id, force: false, expectedRevision });
    assert.deepEqual(automatic, expected);
    await send(
      "google-sign-in",
      {
        action: "start",
        connection: id,
        client: "123456-example.apps.googleusercontent.com",
        source: "googleCalendar",
        expectedRevision,
      },
      409,
    );
    assert.equal(calls.length, count);
    assert.equal(await disk(), before);
  }
  await assertProtected(second);
  const sameSecret = await call({
    ...fresh(config),
    token: "fixture-local-replacement",
    expectedRevision: one(second).configRevision,
  });
  const last = one(sameSecret).configRevision;
  assert.notEqual(last, one(second).configRevision);
  const removed = await call({ action: "remove", id, expectedRevision: last });
  assert.deepEqual(removed.sources, []);
  await assertProtected(removed);
  const resurrected = await call(fresh(config));
  assert.notEqual(one(resurrected).configRevision, last);
  await assertProtected(resurrected);
  await call({ action: "remove", id, expectedRevision: last }, 409);
  assert.equal(calls.length, 4);
});

test("exactly one racing create or edit commits, visibility never clobbers settings", async (t) => {
  const { send, call, calls } = await setup(t);
  const config = { ...account(), enabled: false };
  const { id } = config;
  async function race(a, b) {
    const replies = await Promise.allSettled([a, b].map((cmd) => send("connections", cmd, 200, watch())));
    assert.equal(replies.filter((x) => x.status === "fulfilled").length, 1);
    const conflict = replies.find((x) => x.status === "rejected");
    assert.equal(conflict.reason.actual, 409);
    return one(replies.find((x) => x.status === "fulfilled").value);
  }
  const initial = await race(fresh(config), fresh(config));
  const expectedRevision = initial.configRevision;
  const edit = { action: "edit", config: { ...config, label: "Renamed" }, expectedRevision };
  const hide = { action: "calendarVisibility", id, visible: false, expectedRevision };
  const result = await race(edit, hide);
  assert.notEqual(result.configRevision, expectedRevision);
  assert.notEqual(result.config.label === "Renamed", result.config.calendarVisible === false);
  const merged = one(await call({ ...hide, expectedRevision: result.configRevision }));
  assert.equal(merged.config.label, result.config.label);
  assert.equal(merged.config.calendarVisible, false);
  const same = one(await call({ ...hide, expectedRevision: merged.configRevision }));
  assert.equal(merged.configRevision, same.configRevision);
  assert.equal(calls.length, 0);
});

test("a stale refresh cannot report success against a reconnected account, or persist the old data", async (t) => {
  let pause = false;
  const hit = Promise.withResolvers(),
    complete = Promise.withResolvers();
  const { call, advance } = await setup(t, async () => {
    if (pause) {
      hit.resolve();
      return complete.promise;
    }
    return Response.json({ items: [] });
  });
  const config = account();
  const expectedRevision = one(await call(fresh(config))).configRevision;
  pause = true;
  advance();
  const reading = call({ action: "refresh", id: config.id, force: true, expectedRevision }, 409);
  await hit.promise;
  pause = false;
  const current = await call({ ...fresh(config), token: "fixture-local-another", expectedRevision });
  complete.resolve(
    Response.json({
      items: [
        {
          id: "a",
          summary: "never-expose-previous",
          start: { date: "2026-03-01" },
          end: { date: "2026-03-02" },
        },
      ],
    }),
  );
  await reading;
  assert.deepEqual(await call(), current);
});

test("changes while starting a Microsoft sign-in cancel the new flow, stale starts make no provider request", async (t) => {
  const hit = Promise.withResolvers(),
    complete = Promise.withResolvers();
  const { send, call, calls } = await setup(t, async (url) => {
    assert.equal(url.host, "login.microsoftonline.com");
    hit.resolve();
    return complete.promise;
  });
  const config = { ...account("outlook"), enabled: false };
  const expectedRevision = one(await call(fresh(config))).configRevision;
  const start = {
    action: "start",
    source: "outlook",
    connection: config.id,
    client: randomUUID(),
    expectedRevision,
  };
  const waiting = send("microsoft-sign-in", start, 409);
  await hit.promise;
  await call({ action: "edit", config: { ...config, label: "Another" }, expectedRevision });
  complete.resolve(
    Response.json({
      user_code: "TEST-ONLY",
      device_code: "never-expose-device",
      verification_uri: "https://microsoft.com/devicelogin",
      interval: 5,
      expires_in: 900,
    }),
  );
  assert.doesNotMatch(JSON.stringify(await waiting), hidden);
  await send("microsoft-sign-in", start, 409);
  assert.equal(calls.length, 1);
});

test("local file rereads honor the displayed revision, with quiet stale scheduled reads", async (t) => {
  const { send } = await isolated(t);
  const cal = {
    action: "add",
    name: "Team",
    provider: "file",
    color: "mint",
    source: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:sample",
      "SUMMARY:Planning",
      "DTSTART:20260310T090000Z",
      "DTEND:20260310T100000Z",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
  };
  const [initial] = await send("calendars", cal);
  const id = initial.id;
  const updated = await send("calendars", { ...cal, action: "replace", id, expectedRevision: 0 });
  const refresh = { action: "refresh", id, expectedRevision: 0 };
  await send("calendars", { ...refresh, force: true }, 409);
  assert.deepEqual(await send("calendars", { ...refresh, force: false }), updated);
  assert.equal((await send("calendars", { ...refresh, force: true, expectedRevision: 1 }))[0].revision, 1);
  await send("calendars", { action: "remove", id, expectedRevision: 1 });
  assert.deepEqual(await send("calendars", { ...refresh, force: false }), []);
});
