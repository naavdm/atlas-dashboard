import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { mkdir, writeFile, symlink, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import dns from "node:dns/promises";
import https from "node:https";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { readNumber, metricDays } = await moduleAt("src/shared/metric.ts");
const { shareDesign, readDesign } = await moduleAt("src/shared/designer.ts");
const config = (source, target, metricPath = "info.0.build") => ({
  id: uuid(),
  source,
  target,
  metricPath,
  enabled: true,
  history: true,
  label: "Checks",
  minutes: 0,
});
const connect = (config) => ({ action: "connect", config });
const secret = "unrelated-description";
test("strict typed numeric paths accept zero without object traversal or expression syntax", () => {
  const data = { info: [{ build: 0 }], secret };
  assert.equal(readNumber(data, "info.0.build"), 0);
  assert.equal(readNumber({ build: 21.75 }, "build"), 21.75);
  for (const build of ["0", false, -1, null, {}, [], Infinity, Number.MAX_SAFE_INTEGER + 1])
    assert.equal(readNumber({ build }, "build"), undefined);
  assert.equal(readNumber(data, "info.length"), undefined);
  assert.equal(readNumber(Object.create({ value: 3 }), "value"), undefined);
  for (const path of [
    "__proto__.build",
    "constructor",
    "a.prototype",
    "info[1]",
    "info.01.name",
    ".build",
    "a..b",
    "a()",
    "",
    Array(14).fill("a").join("."),
  ])
    assert.throws(() => readNumber(data, path));
  const at = Date.UTC(2026, 1, 1);
  const key = (at) => new Date(at).toISOString().slice(0, 10);
  assert.deepEqual(
    metricDays(
      [
        { at: at + 250, value: 0 },
        { at, value: 5 },
        { at: at + 2 * 86400000, value: 21 },
      ],
      "2026-02-01",
      "2026-02-03",
      key,
    ),
    [
      { day: "2026-02-01", value: 0 },
      { day: "2026-02-03", value: 21 },
    ],
  );
  const s = shareDesign({
    metricId: secret,
    source: "metric",
    days: "30",
    summary: "latest",
    chart: "line",
    color: "ocean",
  });
  assert(!s.includes(secret));
  assert.equal(readDesign(s, "customA").metricId, undefined);
});
test("local file metrics reveal only the selected number, reject links and clear history on request", async (t) => {
  const { root, send, restart } = await isolated(t);
  const saved = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = root;
  t.after(() => {
    if (saved) process.env.ATLAS_USER_HOME = saved;
    else delete process.env.ATLAS_USER_HOME;
  });
  const folder = join(root, ".atlas-metrics"),
    file = join(folder, "checks.json");
  await mkdir(folder);
  const raw = JSON.stringify({ info: [{ build: 88.5 }], private: secret, failures: 0 });
  await writeFile(file, raw);
  const c = config("metricFile", "checks");
  const call = (cmd, status) => send("connections", cmd, status);
  const state = await call(connect(c));
  assert.equal(state.sources[0].error, null);
  assert.equal(state.sources[0].data.metric, 88.5);
  assert.equal(state.sources[0].samples.length, 1);
  assert(!JSON.stringify(state).includes(secret));
  assert.equal(await readFile(file, "utf8"), raw);
  await call(connect({ ...c, id: uuid() }), 409);
  await call({ action: "edit", config: { ...c, metricPath: "failures" } }, 409);
  const count = await call(connect(config("metricFile", "checks", "failures")));
  assert.equal(count.sources[1].data.metric, 0);
  assert(!JSON.stringify(await send("portable")).includes("checks.json"));
  await restart();
  const after = (await call()).sources[0];
  assert.equal(after.data, null);
  assert.equal(after.samples.at(-1).value, 88.5);
  await writeFile(file, "{}");
  const fresh = (await call({ action: "refresh", id: c.id, force: true })).sources[0];
  assert(fresh.error);
  assert.equal(fresh.samples.length, 1);
  const clear = (await call({ action: "edit", config: { ...c, history: false } })).sources[0];
  assert(!clear.samples);
  await writeFile(file, "x".repeat(512 * 1024 + 1));
  assert((await call({ action: "refresh", id: c.id, force: true })).sources[0].error);
  if (process.platform !== "win32") {
    await writeFile(join(root, "private.json"), raw);
    await symlink(join(root, "private.json"), join(folder, "link.json"));
    assert((await call(connect(config("metricFile", "link")))).sources.at(-1).error);
  }
  for (const name of ["../private", "name.json", "folder/key", "con", "CON", "root:ads", "z".repeat(50)])
    await call(connect(config("metricFile", name)), 400);
});
test("public JSON reading pins the public address, rejects nonpublic hosts, credentials, oversize data, redirects and missing keys", async (t) => {
  const { send } = await isolated(t);
  const lookup = dns.lookup,
    request = https.request;
  const calls = [];
  dns.lookup = async (host) => [
    { address: host === "private.example.org" ? "127.0.0.1" : "93.184.216.34", family: 4 },
  ];
  https.request = (url, options, respond) => {
    const req = new EventEmitter();
    options.lookup(url.hostname, {}, (_, ip) =>
      calls.push({
        ip,
        path: url.pathname,
        auth: options.headers.Authorization,
        cookie: options.headers.Cookie,
      }),
    );
    req.end = () => {
      const value =
        url.pathname === "/missing"
          ? "{}"
          : url.pathname === "/too-big"
            ? "x".repeat(512 * 1024 + 1)
            : JSON.stringify({ downloads: 120, note: secret });
      const res = Readable.from([Buffer.from(value)]);
      res.statusCode = url.pathname === "/redirect" ? 301 : 200;
      res.headers = { location: "https://other.example.org" };
      respond(res);
    };
    return req;
  };
  syncBuiltinESMExports();
  t.after(() => {
    dns.lookup = lookup;
    https.request = request;
    syncBuiltinESMExports();
  });
  const call = (target, status = 200) =>
    send("connections", connect(config("metricApi", target, "downloads")), status);
  const base = "https://service.example.org";
  const live = await call(base + "/builds");
  assert.equal(live.sources[0].data.metric, 120);
  assert(!JSON.stringify(live).includes(secret));
  assert.equal(calls[0].ip, "93.184.216.34");
  for (const path of ["/redirect", "/missing", "/too-big"])
    assert((await call(base + path)).sources.at(-1).error);
  assert((await call("https://private.example.org/results")).sources.at(-1).error);
  for (const invalid of [
    "http://service.example.org",
    "https://127.0.0.1",
    "https://host.local",
    "https://user@service.example.org",
    "https://service.example.org:8100/",
    "https://service.example.org/metrics?key=x",
    base + "#fragment",
  ])
    await call(invalid, 400);
  await send(
    "connections",
    { ...connect(config("metricApi", base + "/session", "downloads")), token: "local-secret" },
    400,
  );
  assert.deepEqual(
    calls.map((c) => c.path),
    ["/builds", "/redirect", "/missing", "/too-big"],
  );
  assert(calls.every((c) => !c.auth && !c.cookie));
});
