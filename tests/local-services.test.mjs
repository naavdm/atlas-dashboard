import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";

test("local services use only opted-in endpoints, omit other data and cannot persist keys", async (t) => {
  const { root, send, restart } = await isolated(t);
  const old = process.env.ATLAS_USER_HOME,
    preview = process.env.ATLAS_PREVIEW,
    request = globalThis.fetch;
  process.env.ATLAS_USER_HOME = root;
  const secret = "fixture-key";
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url.includes("5678"))
      return Response.json({
        data: [
          { id: 24, workflowId: "job7", status: "running", startedAt: null },
          {
            id: 23,
            workflowId: "job7",
            status: "success",
            startedAt: "2026-02-01T04:05:06Z",
            data: { notes: "PRIVATE" },
          },
          { id: 22, workflowId: "job7", status: "crashed", startedAt: "2026-02-02T03:04:05Z", stoppedAt: "2026-02-02T03:04:11.350Z" },
          { id: 21, workflowId: "job7", status: "canceled", startedAt: "2026-01-03T03:04:05Z" },
          { id: 23, workflowId: "job7", status: "success", startedAt: "2026-02-01T04:05:06Z" },
        ],
      });
    const entity_id = url.split("/").at(-1);
    return Response.json({
      entity_id,
      state: entity_id.startsWith("sensor") ? "22" : "on",
      attributes: {
        friendly_name: "Test",
        unit_of_measurement: "C",
        last_triggered: "2026-05-01T03:05:07+02:00",
        context: "PRIVATE",
      },
      context: "PRIVATE",
    });
  };
  t.after(() => {
    globalThis.fetch = request;
    for (const [name, value] of [
      ["ATLAS_PREVIEW", preview],
      ["ATLAS_USER_HOME", old],
    ])
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  });
  const cmd = (source, target) => ({
    action: "connect",
    token: secret,
    config: {
      id: randomUUID(),
      label: "QA",
      enabled: true,
      source,
      target,
      minutes: 0,
      history: source === "n8n",
    },
  });
  for (const c of [
    cmd("n8n", "job7"),
    cmd("homeassistant", "automation.lighting"),
    cmd("homeassistant", "sensor.temperature"),
  ]) {
    process.env.ATLAS_PREVIEW = "1";
    await send("connections", c, 403);
    delete process.env.ATLAS_PREVIEW;
    await send("connections", { ...c, token: undefined }, 400);
    await send("connections", { ...c, remember: true }, 400);
    const s = (await send("connections", c)).sources.at(-1);
    assert.equal(s.error, null);
    assert.equal(s.auth, "session");
    assert.doesNotMatch(JSON.stringify(s), /fixture-key|PRIVATE/);
  }
  assert.equal(calls.length, 3);
  assert.deepEqual(
    calls.map((c) => c.url),
    [
      "http://127.0.0.1:5678/api/v1/executions?workflowId=job7&includeData=false&limit=100",
      "http://127.0.0.1:8123/api/states/automation.lighting",
      "http://127.0.0.1:8123/api/states/sensor.temperature",
    ],
  );
  for (const { url, options } of calls) {
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, url.includes("5678") ? undefined : "Bearer " + secret);
    assert.equal(options.headers["X-N8N-API-KEY"], url.includes("5678") ? secret : undefined);
  }
  const [workflow, automation, sensor] = (await send("connections")).sources;
  assert.equal(workflow.data.jobs[0].enabled, null);
  assert.equal(workflow.data.jobs[0].status, "failed");
  assert.equal(workflow.data.jobs[0].notice, "crash");
  assert.equal(workflow.observations[0].durationMs, 6350);
  assert.equal(workflow.data.warnings.length, 1);
  assert.deepEqual(
    workflow.observations.map((x) => x.result),
    ["failed", "success"],
  );
  assert.equal(automation.data.jobs[0].last, "2026-05-01T01:05:07.000Z");
  assert.equal(automation.data.jobs[0].enabled, true);
  assert.equal(automation.data.jobs[0].status, "unknown");
  assert.equal(sensor.data.items[0].detail, "22 C");
  assert.deepEqual(sensor.data.jobs, []);
  await restart();
  for (const s of (await send("connections")).sources) {
    assert.equal(s.auth, "needed");
    assert.equal(s.data, null);
  }
  for (const target of [
    "switch.heater/../../services",
    "person.me",
    "light.lamp?full=true",
    "http://localhost",
  ])
    await send("connections", cmd("homeassistant", target), 400);
  await send("connections", cmd("n8n", "x&includeData=true"), 400);
  assert.equal(calls.length, 3);
});
test("local monitoring rejects mismatched records and reports unavailable endpoints honestly", async (t) => {
  const { moduleAt } = await import("./modules.mjs");
  const { homeAssistant, n8n } = await moduleAt("src/integrations/local-services.ts");
  const context = (raw) => ({ target: "automation.light", get: async () => raw, config: {}, warnings: [] });
  await assert.rejects(homeAssistant(context({ entity_id: "other", state: "on" })));
  const absent = await homeAssistant(context({ entity_id: "automation.light", state: "unavailable" }));
  assert.equal(absent.jobs[0].enabled, null);
  assert.equal(absent.items[0].state, "failed");
  await assert.rejects(n8n(context({ data: [{ workflowId: "other" }] })));
  const empty = await n8n(context({ data: [] }));
  assert.equal(empty.jobs.length, 0);
});
