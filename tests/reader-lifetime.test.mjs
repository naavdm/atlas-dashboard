import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isolated } from "./local.mjs";

// A result guard alone is insufficient. A slow provider may finish a list
// response after disconnect, then lead the old reader to request task pages.
for (const source of ["google", "microsoft"])
  for (const action of ["remove", "pause", "replace"])
    test(source + " stops reading the old account after " + action + " even if transport ignores abort", async (t) => {
      const { send, root, companyId } = await isolated(t);
      const id = randomUUID();
      const config = { source, id, label: "Flow test", target: "", minutes: 15, enabled: true };
      const token = "first-synthetic-access";
      const other = "next-synthetic-access";
      const google = source === "google";
      const lists = google
        ? { items: [{ id: "inbox", title: "Test" }] }
        : { value: [{ id: "inbox", displayName: "Test" }] };
      const started = Promise.withResolvers();
      const release = Promise.withResolvers();
      const requests = [];
      let hold = false;
      let now = Date.now();
      t.mock.method(Date, "now", () => now);
      t.mock.method(globalThis, "fetch", async (address, options) => {
        const url = new URL(address);
        const first = options.headers.Authorization === "Bearer " + token;
        requests.push({ first, host: url.hostname, method: options.method });
        if (url.pathname.endsWith("/lists")) {
          if (hold && first) {
            started.resolve(options.signal);
            return release.promise;
          }
          return Response.json(lists);
        }
        const item = { id: "task", title: first ? "First account" : "Next account" };
        return Response.json(google ? { items: [item] } : { value: [item] });
      });
      const [initial] = (await send("connections", { action: "connect", config, token, expectedRevision: null })).sources;
      assert.equal(initial.data.items[0].title, "First account");
      hold = true;
      now += 60_000;
      const expectedRevision = initial.configRevision;
      const pending = send("connections", { action: "refresh", id, force: true, expectedRevision }, 409);
      const signal = await started.promise;
      assert(!signal.aborted);
      const retire = action === "remove"
        ? { action, id }
        : action === "pause"
          ? { action: "edit", config: { ...config, enabled: false } }
          : { action: "connect", config, token: other };
      const after = await send("connections", { ...retire, expectedRevision });
      // Simulate a buffered response. There must be no task fetch against
      // the old account and no old payload revived in either response.
      release.resolve(Response.json(lists));
      const stale = await pending;
      const current = await send("connections");
      assert(signal.aborted);
      assert.equal(requests.filter((r) => r.first).length, 3);
      assert.equal(requests.filter((r) => !r.first).length, action === "replace" ? 2 : 0);
      assert(requests.every((r) => r.host === (google ? "tasks.googleapis.com" : "graph.microsoft.com") && r.method === "GET"));
      if (action === "replace") assert.equal(current.sources[0].data.items[0].title, "Next account");
      if (action === "remove") assert.equal(current.sources.length, 0);
      if (action === "pause") assert.equal(current.sources[0].data, null);
      const disk = await readFile(join(root, companyId, "connections.json"), "utf8");
      const portable = await send("portable");
      assert.doesNotMatch(JSON.stringify([after, stale, current, disk, portable]), /First account|synthetic-access/);
      assert.doesNotMatch(JSON.stringify([disk, portable]), /Next account/);
    });
