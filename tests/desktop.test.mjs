import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Server } from "node:http";

test("desktop transport is offline, scoped and persistent", async t => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-desktop-"));
  const old = process.env.ATLAS_DESKTOP_DATA;
  process.env.ATLAS_DESKTOP_DATA = dir;
  Object.defineProperty(process.versions, "electron", {value:"test", configurable:true});
  t.after(async () => {
    delete process.versions.electron;
    if (old === undefined) delete process.env.ATLAS_DESKTOP_DATA;
    else process.env.ATLAS_DESKTOP_DATA = old;
    await rm(dir, {recursive:true, force:true});
  });
  const listen = t.mock.method(Server.prototype, "listen", () => assert.fail("desktop opened a port"));
  const { desktopRequest } = await import("../dist/server.mjs?desktop");
  const url = "https://atlas.invalid";
  const request = (path, data) => new Request(url + path, data && {
    method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(data),
  });
  assert.equal((await desktopRequest(new Request("https://elsewhere.invalid/api/companies"))).status, 403);
  assert.equal((await desktopRequest(request("/"))).status, 200);
  assert.equal((await desktopRequest(request("/atlas/horizon.svg"))).headers.get("content-type"), "image/svg+xml");
  assert.equal((await desktopRequest(request("/workspace.json"))).status, 404);
  const post = data => desktopRequest(request("/api/workspace/setup", data));
  assert.equal((await post({name:"x".repeat(2200)})).status, 413);
  const input = {name:"Test workspace", starter:"overview"};
  assert.equal((await post(input)).status, 201);
  assert.equal((await post(input)).status, 409);
  const reopened = await import("../dist/server.mjs?restart");
  const companies = await reopened.desktopRequest(request("/api/companies"));
  assert.deepEqual((await companies.json()).map(c => c.name), [input.name]);
  assert.equal(listen.mock.callCount(), 0);
});
