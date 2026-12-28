import test from "node:test";
import { randomUUID } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";
const { cloudStorage } = await moduleAt("src/integrations/cloud-storage.ts");

const secret = "fixture_storage_token";
const fakeContent = "ignored-private-name";
const paths = {
  oneDrive: "https://graph.microsoft.com/v1.0/drives/b!ssd-234_test?$select=quota",
  googleDrive: "https://www.googleapis.com/drive/v3/about?fields=storageQuota",
  dropbox: "https://api.dropboxapi.com/2/users/get_space_usage",
};
const config = (source, target = "") => ({
  source,
  label: "Storage",
  target,
  id: randomUUID(),
  minutes: 0,
  enabled: true,
});
const cmd = (c) => ({ config: c, token: secret, action: "connect" });
function logged(t, fn) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(url);
    assert.equal(options.headers.Authorization, "Bearer " + secret);
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.equal(options.body, undefined);
    assert(!new Headers(options.headers).has("content-type"));
    assert.equal(options.method, url === paths.dropbox ? "POST" : "GET");
    assert(Object.values(paths).includes(url));
    return fn(url);
  });
  return calls;
}
const safe = (txt) => {
  assert(!txt.includes(secret));
  assert(!txt.includes(fakeContent));
};
test("Capacity only, using an existing drive ID, separate pool and team values, forgotten credentials on restart", async (t) => {
  const { send, root, restart } = await isolated(t);
  const replies = {
    [paths.googleDrive]: {
      storageQuota: { usage: "125", limit: "100", usageInDrive: "100", usageInDriveTrash: "20" },
    },
    [paths.oneDrive]: { quota: { used: 1000, deleted: 5, total: 5000, remaining: 3073 } },
    [paths.dropbox]: {
      used: 44,
      allocation: {
        ".tag": "team",
        allocated: 600,
        used: 225,
        user_within_team_space_allocated: 25,
        user_within_team_space_limit_type: { ".tag": "alert_only" },
      },
    },
  };
  const calls = logged(t, (url) => Response.json({ ...replies[url], files: [{ name: fakeContent }] }));
  for (const id of ["", "me/drive", "b!hello?bad", "https://1drv.ms/test", "abcde%2ffile"])
    await send("connections", cmd(config("oneDrive", id)), 400);
  for (const source of ["googleDrive", "dropbox"]) {
    await send("connections", cmd(config(source, "unexpected")), 400);
    await send("connections", { action: "connect", config: config(source) }, 400);
  }
  assert.equal(calls.length, 0);
  for (const source of Object.keys(paths)) {
    const state = await send(
      "connections",
      cmd(config(source, source === "oneDrive" ? "b!ssd-234_test" : "")),
    );
    assert.equal(state.sources.at(-1).error, null);
    assert.equal(state.sources.at(-1).auth, "session");
    safe(JSON.stringify(state));
  }
  const rows = (await send("connections")).sources;
  for (const row of rows) assert.deepEqual(row.data.items, []);
  assert.deepEqual(
    rows.flatMap((r) => r.data.capacity),
    [
      { scope: "Microsoft storage", used: 1000, limit: 5000, trash: 5, remaining: 3073 },
      { scope: "Google account or pool", used: 125, limit: 100, trash: null, remaining: 0 },
      { scope: "Drive files", used: 100, limit: null, trash: 20, remaining: null },
      { scope: "Team member", used: 44, limit: null, trash: null, remaining: null },
      { scope: "Whole team", used: 225, limit: 600, trash: null, remaining: 375 },
    ],
  );
  await restart();
  const restored = await send("connections");
  assert.equal(restored.sources.length, 3);
  assert(restored.sources.every((r) => r.auth === "needed" && !r.data));
  assert.deepEqual(calls, Object.values(paths));
  for (const path of await readdir(root, { recursive: true })) {
    const file = join(root, path);
    if ((await stat(file)).isFile()) safe(await readFile(file, "utf8"));
  }
});
test("Sparse cloud storage data preserves zero, unavailable limits and individual Dropbox totals", async () => {
  const warnings = [];
  const read = (raw, source) => cloudStorage({ config: config(source), get: async () => raw, warnings });
  const individual = await read({ used: 0, allocation: { ".tag": "individual", allocated: 100 } }, "dropbox");
  assert.deepEqual(individual.capacity, [
    { scope: "Dropbox account", used: 0, remaining: 100, limit: 100, trash: null },
  ]);
  assert.equal(warnings.length, 0);
  const google = await read({ storageQuota: { usage: "0" } }, "googleDrive");
  assert.deepEqual(google.capacity, [
    { scope: "Google account or pool", used: 0, remaining: null, limit: null, trash: null },
  ]);
  assert.match(warnings[0], /not reported/);
  const partial = await read({ used: 8, allocation: { ".tag": "unknown" } }, "dropbox");
  assert.equal(partial.capacity[0].limit, null);
  for (const n of [
    undefined,
    null,
    NaN,
    Number.MAX_SAFE_INTEGER + 1,
    "2.5",
    "3e8",
    3.9,
    -1,
    true,
    {},
    [],
    "",
  ]) {
    await assert.rejects(read({ storageQuota: { usage: n } }, "googleDrive"), /reliable storage total/);
  }
  await assert.rejects(
    read({ storageQuota: { usage: 5, limit: "error" } }, "googleDrive"),
    /reliable storage total/,
  );
  await assert.rejects(
    read({ used: 4, allocation: { ".tag": "team", used: -42 } }, "dropbox"),
    /reliable storage total/,
  );
});
test("Denied cloud tokens lock once, can be replaced, and never leak a provider error body", async (t) => {
  const { send } = await isolated(t);
  const info = config("dropbox");
  let denied = true;
  const calls = logged(t, () =>
    denied
      ? new Response(fakeContent, { status: 401 })
      : Response.json({ used: 0, allocation: { ".tag": "individual", allocated: 50 } }),
  );
  const state = await send("connections", cmd(info));
  safe(JSON.stringify(state));
  assert.match(state.sources[0].error, /Access denied/);
  assert.equal(state.sources[0].auth, "needed");
  await send("connections", { action: "refresh", force: true, id: info.id });
  assert.equal(calls.length, 1);
  denied = false;
  const restored = await send("connections", cmd(info));
  assert.equal(restored.sources[0].auth, "session");
  assert.equal(restored.sources[0].data.capacity[0].remaining, 50);
  assert.deepEqual(calls, [paths.dropbox, paths.dropbox]);
});
