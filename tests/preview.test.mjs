import pkg from "../package.json" with { type: "json" };
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm, writeFile, readFile, stat } from "node:fs/promises";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { request } from "node:http";

test(
  "private QA socket checks identity and origin before serving assets, workspaces or sync",
  {
    skip: process.platform !== "linux",
    timeout: 20000,
  },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "atlas-prv-"));
    const file = join(dir, "workspace.json");
    await writeFile(file, "This file is intentionally not an Atlas workspace");
    const host = "atlas.test.ts.net:9999",
      origin = "https://" + host;
    const owner = "qa@example.invalid";
    const socketPath = join(dir, "atlas-preview.sock");
    const server = spawn(process.execPath, [resolve("dist/server.mjs")], {
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        ATLAS_PREVIEW: "1",
        ATLAS_PREVIEW_HOST: host,
        ATLAS_PREVIEW_OWNER_HASH: createHash("sha256").update(owner).digest("hex"),
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(async () => {
      if (server.exitCode === null && server.signalCode === null) {
        const end = once(server, "exit");
        server.kill();
        await end;
      }
      await rm(dir, { recursive: true, force: true });
    });
    const [message] = await Promise.race([once(server.stdout, "data"), once(server, "exit")]);
    assert.equal(String(message).trim(), "Atlas is ready at " + origin);
    const headers = { host, "Tailscale-User-Login": owner, "X-Atlas-Client": pkg.version, "Content-Type": "application/json" };
    const call = (path, h = headers, body) =>
      new Promise((resolve, reject) => {
        const req = request(
          { socketPath, path, headers: h, method: body ? "POST" : "GET", agent: false },
          (res) => {
            const bytes = [];
            res.on("data", (b) => bytes.push(b));
            res.once("end", () => resolve({ code: res.statusCode, data: Buffer.concat(bytes).toString() }));
            res.once("error", reject);
          },
        );
        req.once("error", reject);
        req.end(body ? JSON.stringify(body) : undefined);
      });
    for (const path of ["/", "/app.js", "/api/companies"]) {
      for (const bad of [
        { host },
        { ...headers, "Tailscale-User-Login": "other" },
        { ...headers, host: "different.test.ts.net:9999" },
        { ...headers, origin: "https://another-site.example.org" },
        { ...headers, "sec-fetch-site": "cross-site" },
      ])
        assert.equal((await call(path, bad)).code, 403);
      assert.equal((await call(path)).code, 200);
    }
    const route = "/api/workspace/setup";
    const setup = { name: "Preview test", starter: "developer" };
    assert.equal((await call(route, headers, setup)).code, 403);
    const h = { ...headers, origin };
    assert.equal((await call(route + "-import", h, {})).code, 403);
    const created = await call(route, h, setup);
    assert.equal(created.code, 201);
    const { companyId } = JSON.parse(created.data);
    const ep = (name) => "/api/workspace/atlas/owner/" + name + "/" + companyId;
    assert.equal(JSON.parse((await call("/api/companies")).data)[0].preview, true);
    assert.equal((await stat(join(dir, "preview-data"))).mode & 0o077, 0);
    assert.equal(await readFile(file, "utf8"), "This file is intentionally not an Atlas workspace");
    const cal = {
      action: "add",
      name: "QA",
      provider: "ics",
      color: "blue",
      source: "https://calendar.example.org/path",
    };
    assert.equal((await call(ep("calendars"), h, cal)).code, 403);
    const source = {
      action: "connect",
      config: { enabled: true, source: "hermes", id: randomUUID(), target: "", label: "QA", minutes: 0 },
    };
    assert.equal((await call(ep("connections"), h, source)).code, 403);
    assert.equal(JSON.parse((await call(ep("quota"))).data).status, "off");
    const sys = JSON.parse((await call(ep("system"))).data);
    assert.equal(sys.preview, true);
    assert.equal(sys.cpu, null);
    assert.equal(sys.memory, null);
  },
);
