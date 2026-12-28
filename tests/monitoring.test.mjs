import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";
const { kumaSummary, tailSummary, prometheus } = await moduleAt("src/integrations/monitoring.ts");

test("Tailscale only exposes aggregate availability and handles disconnected states", () => {
  const value = tailSummary({
    BackendState: "Running",
    Self: { Online: true, HostName: "sensitive" },
    User: { 1: { LoginName: "sensitive" } },
    Peer: {
      sensitive: { Online: true },
      foo: { Online: false },
      bar: { LastSeen: "sensitive", TailscaleIPs: ["private"] },
    },
  });
  assert.equal(value.items.length, 3);
  assert.equal(value.summary, "Control connected · 1 / 2 online");
  assert.equal(value.items[0].state, "passed");
  assert.doesNotMatch(JSON.stringify(value), /sensitive|private|TailscaleIPs/);
  assert.equal(tailSummary({ BackendState: "NeedsLogin" }).summary, "Sign in");
  assert.equal(tailSummary({ BackendState: "Running", Self: { Online: false } }).items[0].state, "failed");
  assert.throws(() => tailSummary({}));
});
test("Status page uses the last public observation, excludes uptime when unknown and omits internals", () => {
  const monitors = [1, 2, 3, 4, 5].map((id) => ({ id, name: "Service " + id, url: "private" }));
  const page = { publicGroupList: [{ monitorList: monitors }, { monitorList: [monitors[0]] }] };
  const beats = {
    heartbeatList: {
      1: [{ status: 0 }, { status: 1, ping: 50.4 }],
      2: [{ status: 0, msg: "private" }],
      3: [{ status: 2 }],
      4: [{ status: 3 }],
    },
  };
  const value = kumaSummary(page, beats, "https://status.example.com/status/public");
  assert.equal(value.summary, "1 of 5 public monitors up");
  assert.deepEqual(
    value.items.map((r) => r.state),
    ["passed", "failed", "pending", "unknown", "unknown"],
  );
  assert.deepEqual(
    value.items.map((r) => r.detail),
    ["Up · 50 ms", "Down", "Pending", "Maintenance", "No result"],
  );
  assert.doesNotMatch(JSON.stringify(value), /private/);
  assert.throws(() => kumaSummary({}, {}, ""));
});
test("Prometheus uses the fixed up query, aggregates by job and distinguishes unavailable samples", async () => {
  const get = async (url) => {
    assert.equal(url, "http://127.0.0.1:9090/api/v1/query?query=up&limit=2001");
    return {
      status: "success",
      data: {
        resultType: "vector",
        result: ["1", "1", "0", "NaN"].map((v, n) => ({
          metric: { job: n === 3 ? "other" : "public", instance: "private" },
          value: [1234, v],
        })),
      },
    };
  };
  const answer = await prometheus({ get, warnings: [] });
  assert.equal(answer.summary, "2 of 4 scrape targets up");
  assert.equal(answer.items[0].state, "failed");
  assert.equal(answer.items[1].state, "unknown");
  assert.doesNotMatch(JSON.stringify(answer), /private/);
  await assert.rejects(
    prometheus({ get: async () => ({ status: "success", data: { resultType: "matrix" } }) }),
  );
});
test("Local status readers cannot change target, accept credentials or run through preview", async (t) => {
  const prev = [process.env.ATLAS_PREVIEW, process.env.ATLAS_USER_HOME];
  const { root, send } = await isolated(t);
  process.env.ATLAS_USER_HOME = root;
  t.after(() => {
    for (const [i, name] of ["ATLAS_PREVIEW", "ATLAS_USER_HOME"].entries()) {
      if (prev[i] === undefined) delete process.env[name];
      else process.env[name] = prev[i];
    }
  });
  const cmd = (source, target = "", token) => ({
    action: "connect",
    token,
    config: { id: randomUUID(), label: "QA", enabled: true, source, target, minutes: 0 },
  });
  for (const source of ["tailscale", "prometheus"]) {
    await send("connections", cmd(source, "invalid"), 400);
    await send("connections", cmd(source, "", "invalid"), 400);
    process.env.ATLAS_PREVIEW = "1";
    await send("connections", cmd(source), 403);
    delete process.env.ATLAS_PREVIEW;
  }
  for (const target of [
    "https://127.0.0.1/status/example",
    "https://internal.local/status/test",
    "https://status.example/status/name?key=private",
    "https://status.example/status/../private",
    "http://status.example/status/test",
    "https://status.example:443/status/test",
  ]) {
    await send("connections", cmd("kuma", target), 400);
  }
});
