import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { isolated } from "./local.mjs";

const provider = (source, target = "") => ({
  action: "connect",
  config: { enabled: true, source, id: randomUUID(), label: source, target, minutes: 60 },
});
test("Docker issues only a fixed GET and strips commands, labels, mounts and identities", async (t) => {
  const { send, root } = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = root;
  const requests = [];
  const raw = "private-field";
  const socketPath =
    process.platform === "win32" ? "//./pipe/atlas-test-" + randomUUID() : join(root, "docker-test.sock");
  const server = http
    .createServer((req, res) => {
      requests.push([req.method, req.url]);
      res.end(
        JSON.stringify([
          {
            Id: raw,
            Names: ["/atlas-test"],
            State: "running",
            Command: raw,
            Mounts: [raw],
            Labels: { test: raw },
          },
        ]),
      );
    })
    .listen(socketPath);
  const previous = http.request;
  t.after(() => {
    server.close();
    if (old === undefined) delete process.env.ATLAS_USER_HOME;
    else process.env.ATLAS_USER_HOME = old;
    http.request = previous;
    syncBuiltinESMExports();
  });
  await once(server, "listening");
  http.request = (options, cb) => {
    assert.match(options.socketPath, /docker[._](sock|engine)$/);
    return previous({ ...options, socketPath }, cb);
  };
  syncBuiltinESMExports();
  const result = await send("connections", provider("docker"));
  assert.deepEqual(requests, [["GET", "/v1.44/containers/json?all=1&limit=250"]]);
  assert.equal(result.sources[0].data.items[0].title, "atlas-test");
  assert(!JSON.stringify(result).includes(raw));
  await send("connections", provider("docker", "/tmp/override"), 400);
});
test("weather is opt-in, accepts bounded coordinates and skips unavailable forecast observations", async (t) => {
  const { send } = await isolated(t);
  const mock = t.mock.method(globalThis, "fetch", async (raw, options) => {
    const u = new URL(raw);
    assert.equal(u.origin, "https://api.open-meteo.com");
    assert.equal(u.searchParams.get("longitude"), "4.9");
    assert.equal(options.headers.Authorization, undefined);
    return Response.json({
      current: { temperature_2m: 8.5, weather_code: 61 },
      daily: {
        time: ["2026-03-01", "2026-03-02"],
        weather_code: [1, 3],
        temperature_2m_max: [10, null],
        temperature_2m_min: [4, null],
      },
    });
  });
  for (const coord of ["108,40", "NaN,20", "0,181", "0,1.123456", "0.1&x=3,5"])
    await send("connections", provider("weather", coord), 400);
  const result = (await send("connections", provider("weather", "52.37, 4.9"))).sources[0];
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(result.data.items.length, 2);
  assert.equal(result.data.items[0].title, "Rain");
  assert.equal(result.data.items[1].due, "2026-03-01");
});
