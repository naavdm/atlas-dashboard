// Isolate all monitoring requests in the disposable test service.
import { syncBuiltinESMExports } from "node:module";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import https from "node:https";
import dns from "node:dns/promises";
import assert from "node:assert/strict";
dns.lookup = async (host) => {
  assert.equal(host, "status.example.org");
  return [{ address: "93.184.216.34", family: 4 }];
};
https.request = (url, options, respond) => {
  assert.equal(options.agent, false);
  assert.equal(url.origin, "https://status.example.org");
  assert.equal(options.headers.Authorization, undefined);
  options.lookup(url.hostname, {}, (err, address, family) => {
    assert.ifError(err);
    assert.equal(address, "93.184.216.34");
    assert.equal(family, 4);
  });
  if (url.pathname === "/health") assert.equal(options.method, "HEAD");
  const paths = {
    "/health": {},
    "/downloads": { downloads: 1250, description: "not returned" },
    "/api/status-page/test": {
      publicGroupList: [
        {
          monitorList: [
            { id: 1, name: "Documents" },
            { id: 2, name: "File transfers" },
          ],
        },
      ],
    },
    "/api/status-page/heartbeat/test": {
      heartbeatList: { 1: [{ status: 1, ping: 57 }], 2: [{ status: 0 }] },
    },
  };
  assert(Object.hasOwn(paths, url.pathname));
  const req = new EventEmitter();
  req.end = () => {
    const res = Readable.from([Buffer.from(JSON.stringify(paths[url.pathname]))]);
    res.statusCode = 200;
    respond(res);
  };
  return req;
};
syncBuiltinESMExports();
let attempts = 0;
globalThis.fetch = async (url, options) => {
  if (new URL(url).origin === "https://api.open-meteo.com") {
    const forecast = new URL(url);
    assert.equal(forecast.pathname, "/v1/forecast");
    assert.equal(forecast.searchParams.get("latitude"), "52.37");
    assert.equal(forecast.searchParams.get("longitude"), "4.9");
    assert.equal(options.method, "GET");
    assert.equal(options.headers.Authorization, undefined);
    return Response.json({
      current: { temperature_2m: 16, weather_code: 3 },
      daily: {
        time: [new Date().toISOString().slice(0, 10)], weather_code: [3],
        temperature_2m_min: [10], temperature_2m_max: [20],
      },
    });
  }
  assert.equal(url, "http://127.0.0.1:9090/api/v1/query?query=up&limit=2001");
  assert.equal(options.method, "GET");
  if (++attempts === 2) return new Response(null, { status: 503 });
  return Response.json({
    status: "success",
    data: {
      resultType: "vector",
      result: [
        { metric: { job: "Build cluster" }, value: [1, "1"] },
        { metric: { job: "Build cluster" }, value: [1, attempts === 1 ? "0" : "1"] },
      ],
    },
  });
};
