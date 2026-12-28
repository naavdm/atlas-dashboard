import { test } from "node:test";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { isolated } from "./local.mjs";

const secret = "local-read-only-fixture-token";
const source = (source, token = secret) => ({
  action: "connect",
  token,
  config: { source, id: randomUUID(), label: source, target: "", enabled: true, minutes: 0 },
});
const refresh = (id) => ({ action: "refresh", id, force: true });
const now = Date.now();
const iso = (offset) => new Date(now - offset * 1000).toISOString();
const basic = (value) => "Basic " + Buffer.from(value).toString("base64");

test("Toggl reads a bounded week and returns stable interval IDs without provider IDs or private text", async (t) => {
  const { root, companyId, send, restart } = await isolated(t);
  const c = source("toggl");
  const valid = {
    id: 123456789,
    workspace_id: 912344321,
    project_name: "Atlas",
    description: secret,
    tags: [secret],
    user_id: secret,
    duration: 7200,
    start: iso(10800),
    stop: iso(3600),
  };
  let response = [
    valid,
    valid,
    { ...valid, id: 87, duration: -1, stop: null },
    { ...valid, id: 5, server_deleted_at: iso(2) },
    { ...valid, id: 4, duration: 7 },
    { ...valid, id: 3, start: iso(36), stop: iso(-400000) },
    { ...valid, id: 2, start: iso(8 * 86400), stop: iso(8 * 86400 - 7200) },
  ];
  let tick = now;
  t.mock.method(Date, "now", () => tick);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (raw, options) => {
    requests.push({ url: new URL(raw), options });
    return Response.json(response);
  });
  const result = (await send("connections", c)).sources[0];
  assert.equal(result.error, null);
  assert.equal(requests.length, 1);
  const { url, options } = requests[0];
  assert.equal(url.origin + url.pathname, "https://api.track.toggl.com/api/v9/me/time_entries");
  assert.equal(options.method, "GET");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers.Authorization, basic(secret + ":api_token"));
  assert.equal(url.searchParams.get("meta"), "true");
  assert.equal(
    Date.parse(url.searchParams.get("end_date")) - Date.parse(url.searchParams.get("start_date")),
    604800000,
  );
  assert(!url.href.includes(secret));
  const rows = result.data.trackedTime;
  assert.equal(rows.length, 1);
  assert.match(rows[0].id, /^.{8}-.{4}-8.{3}-[89ab].{3}-.{12}$/);
  assert.equal(rows[0].project, "Atlas");
  assert.equal(rows[0].until - rows[0].from, 7200000);
  assert.equal(result.data.warnings.length, 2);
  assert(!JSON.stringify(result).includes(secret));
  assert(!JSON.stringify(result).includes("123456789"));
  assert(!JSON.stringify(result).includes("912344321"));
  const file = await readFile(join(root, companyId, "connections.json"), "utf8");
  assert(!file.includes(rows[0].id) && !file.includes(secret));
  tick += 2000;
  response = [{ ...valid, start: iso(7200), stop: iso(0) }];
  const second = (await send("connections", refresh(c.config.id))).sources[0];
  assert.equal(second.data.trackedTime[0].id, rows[0].id);
  assert.notEqual(second.data.trackedTime[0].from, rows[0].from);
  tick += 2000;
  response = [{ ...valid, duration: "0" }];
  const broken = (await send("connections", refresh(c.config.id))).sources[0];
  assert.match(broken.error, /No valid Toggl/);
  assert.deepEqual(broken.data, second.data);
  await restart();
  const after = (await send("connections")).sources[0];
  assert.equal(after.data, null);
  assert.equal(after.auth, "needed");
});

test("WakaTime reads project estimates only and does not create ledger entries or expose metadata", async (t) => {
  const { send } = await isolated(t);
  const before = await send("planner");
  const c = source("wakatime");
  const good = {
    range: { date: "2026-03-05", timezone: secret },
    grand_total: { total_seconds: 7200.75 },
    projects: [{ name: "Atlas", total_seconds: 4850.5, id: secret }],
    machines: [{ name: secret }],
    languages: [{ secret }],
  };
  let tick = now;
  t.mock.method(Date, "now", () => tick);
  const requests = [];
  let response = { data: [good] };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, options });
    return Response.json(response);
  });
  const result = (await send("connections", c)).sources[0];
  assert.equal(result.error, null);
  assert.equal(requests[0].url, "https://wakatime.com/api/v1/users/current/summaries?range=Last%207%20Days");
  assert.equal(requests[0].options.method, "GET");
  assert.equal(requests[0].options.headers.Authorization, basic(secret));
  assert.deepEqual(result.data.codingTime, [
    { day: "2026-03-05", seconds: 7200.75, projects: [{ name: "Atlas", seconds: 4850.5 }] },
  ]);
  assert(!JSON.stringify(result).includes(secret));
  assert.deepEqual((await send("planner")).time, before.time);
  tick += 2000;
  response = { data: [good, good] };
  const bad = (await send("connections", refresh(c.config.id))).sources[0];
  assert.match(bad.error, /dates/);
  assert.deepEqual(bad.data, result.data);
  response = { data: [{ ...good, grand_total: { total_seconds: "7200" } }] };
  assert.match((await send("connections", refresh(c.config.id))).sources[0].error, /format/);
  response = { data: [] };
  const oauth = (await send("connections", { ...c, token: "waka_tok_" + secret })).sources[0];
  assert.equal(requests.at(-1).options.headers.Authorization, "Bearer waka_tok_" + secret);
  assert.equal(oauth.error, null);
  assert.deepEqual(oauth.data.codingTime, []);
});

test("Time reads require a token and cannot connect through the sandbox preview", async (t) => {
  const { send } = await isolated(t);
  const requests = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("No traffic expected");
  });
  for (const name of ["wakatime", "toggl"]) {
    await send("connections", { ...source(name), token: undefined }, 400);
    const invalid = source(name);
    invalid.config.target = "private";
    await send("connections", invalid, 400);
  }
  const old = process.env.ATLAS_PREVIEW;
  t.after(() => {
    if (old === undefined) delete process.env.ATLAS_PREVIEW;
    else process.env.ATLAS_PREVIEW = old;
  });
  process.env.ATLAS_PREVIEW = "1";
  for (const name of ["wakatime", "toggl"]) await send("connections", source(name), 403);
  assert.equal(requests.mock.callCount(), 0);
});

test("Clockify pins the chosen API region, queries the signed-in user and excludes breaks and raw identifiers", async (t) => {
  const { send } = await isolated(t);
  const c = source("clockify");
  const workspace = "aabbccddeeff123456789012",
    person = "112233445566778899001122";
  Object.assign(c.config, { target: workspace, clockifyRegion: "euc1" });
  let tick = now;
  t.mock.method(Date, "now", () => tick);
  const row = {
    id: "abcdef1234567890abcdef12",
    userId: person,
    workspaceId: workspace,
    type: "REGULAR",
    timeInterval: { start: iso(7200), end: iso(2400) },
    project: { name: "Atlas", clientName: secret },
    description: secret,
  };
  let reply = [
    row,
    row,
    { ...row, type: "BREAK" },
    { ...row, timeInterval: { start: iso(10), end: null } },
    { ...row, timeInterval: { start: "invalid", end: iso(1) } },
  ];
  const requests = [];
  t.mock.method(globalThis, "fetch", async (raw, options) => {
    const url = new URL(raw);
    requests.push({ url, options });
    if (url.pathname === "/api/v1/user") return Response.json({ id: person, email: secret, name: secret });
    return Response.json(reply);
  });
  const result = (await send("connections", c)).sources[0];
  assert.equal(result.error, null);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url.searchParams.get("include-memberships"), "false");
  assert.equal(
    requests[1].url.pathname,
    "/api/v1/workspaces/" + workspace + "/user/" + person + "/time-entries",
  );
  assert.equal(requests[1].url.searchParams.get("page-size"), "200");
  assert.equal(requests[1].url.searchParams.get("hydrated"), "true");
  for (const { url, options } of requests) {
    assert.equal(url.origin, "https://euc1.clockify.me");
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers["X-Api-Key"], secret);
    assert(!options.headers.Authorization);
    assert(!url.href.includes(secret));
  }
  assert.equal(result.data.trackedTime.length, 1);
  assert.equal(result.data.trackedTime[0].project, "Atlas");
  assert.equal(result.data.trackedTime[0].until - result.data.trackedTime[0].from, 4_800_000);
  assert.equal(result.data.warnings.length, 2);
  for (const raw of [workspace, person, row.id, secret]) assert(!JSON.stringify(result.data).includes(raw));
  tick += 2000;
  reply = [{ ...row, userId: "111111111111111111111111" }];
  const other = (await send("connections", refresh(c.config.id))).sources[0];
  assert.match(other.error, /different user/);
  assert.deepEqual(other.data, result.data);
  tick += 2000;
  reply = [{ ...row, workspaceId: "888888888888888888888888" }];
  const wrong = (await send("connections", refresh(c.config.id))).sources[0];
  assert.match(wrong.error, /different user or workspace/);
  assert.deepEqual(wrong.data, result.data);
  await send("connections", { action: "edit", config: { ...c.config, clockifyRegion: "use2" } }, 409);
});
test("Clockify rejects custom hosts, malformed workspace IDs, forged user IDs and credentialless reads", async (t) => {
  const { send } = await isolated(t);
  const c = source("clockify");
  c.config.target = "aabbccddeeff123456789012";
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ id: "untrusted/payload" }));
  await send("connections", { ...c, config: { ...c.config, clockifyRegion: "other.example.org" } }, 400);
  await send("connections", { ...c, config: { ...c.config, target: "not-a-workspace" } }, 400);
  await send("connections", { ...c, token: undefined }, 400);
  const unrelated = source("wakatime");
  await send("connections", { ...unrelated, config: { ...unrelated.config, clockifyRegion: "euc1" } }, 400);
  assert.equal(request.mock.callCount(), 0);
  const result = (await send("connections", c)).sources[0];
  assert.match(result.error, /identify/);
  assert.equal(request.mock.callCount(), 1);
  assert.equal(result.data, null);
});
