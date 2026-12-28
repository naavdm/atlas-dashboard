import pkg from "../package.json" with { type: "json" };
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

// Run the actual desktop handler without opening a listening port.
export async function isolated(t, starter = "full", dir, vault) {
  const root = dir ?? (await mkdtemp(join(tmpdir(), "atlas-rc-")));
  const old = process.env.ATLAS_DESKTOP_DATA;
  process.env.ATLAS_DESKTOP_DATA = root;
  Object.defineProperty(process.versions, "electron", { value: "test", configurable: true });
  t.after(async () => {
    delete process.versions.electron;
    if (old === undefined) delete process.env.ATLAS_DESKTOP_DATA;
    else process.env.ATLAS_DESKTOP_DATA = old;
    if (!dir) await rm(root, { recursive: true, force: true });
  });
  const start = async () => {
    const app = await import("../dist/server.mjs?" + randomUUID());
    if (vault) app.installKeyStore(vault);
    return app;
  };
  let handler = (await start()).desktopRequest;
  const restart = async () => {
    handler = (await start()).desktopRequest;
  };
  let companyId;
  async function send(path, body, status = 200, headers = {}) {
    const url =
      "https://atlas.invalid" +
      (path.startsWith("/") ? path : "/api/workspace/atlas/owner/" + path + "/" + companyId);
    const reply = await handler(
      new Request(
        url,
        body === undefined
          ? { headers }
          : {
              method: "POST",
              headers: { ...headers, "X-Atlas-Client": pkg.version, "Content-Type": "application/json" },
              body: JSON.stringify(body),
            },
      ),
    );
    const data = await reply.json();
    assert.equal(reply.status, status, path + " " + (data.error ?? ""));
    return data;
  }
  if (starter !== null)
    companyId = (await send("/api/workspace/setup", { name: "Atlas test", starter }, 201)).companyId;
  return { companyId, root, send, restart };
}
