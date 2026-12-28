import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, readFile, readdir, chmod, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { moduleAt } from "./modules.mjs";
const { verifyRoute, checkCompanion } = await moduleAt("src/assistant/device-check.ts");
const name = "studio.private-demo.ts.net",
  host = name + ":8831";
const machine = { BackendState: "Running", Self: { DNSName: name + ".", Online: true } };
const route = (socket, port = 8831) => ({
  TCP: { [port]: { HTTPS: true } },
  Web: { [name + ":" + port]: { Handlers: { "/": { Proxy: "unix:" + socket } } } },
});
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "atlas-phone-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const id = randomUUID();
  await mkdir(join(root, id), { mode: 0o700 });
  await writeFile(
    join(root, "workspace.json"),
    JSON.stringify({
      id,
      name: "Studio",
      actor: "owner",
      issuePrefix: "LOCAL",
      createdAt: new Date().toISOString(),
      action: "workspace.created",
    }),
    { mode: 0o600 },
  );
  const file = join(root, "assistant-providers.json");
  const socket = join(root, "atlas-assistant.sock");
  const save = async (extra = {}) =>
    writeFile(
      file,
      JSON.stringify({
        ATLAS_ASSISTANT_WORKSPACE: id,
        ATLAS_ASSISTANT_DEVICE_HOST: host,
        ATLAS_ASSISTANT_DEVICE_LOGIN: "owner@example.invalid",
        SOME_SECRET: "private-canary",
        ...extra,
      }),
      { mode: 0o600 },
    );
  await save();
  const check = async (status = machine, serve = route(socket)) => {
    const result = await checkCompanion(root, async (kind) => (kind === "machine" ? status : serve));
    for (const sensitive of [host, name, root, id, "owner@example.invalid", "private-canary"])
      assert(!JSON.stringify(result).includes(sensitive));
    return result;
  };
  return { root, file, save, socket, check };
}
test("a private Serve root matches the exact port, socket and mode including default HTTPS and foreground", () => {
  const socket = "/tmp/example.sock";
  const single = route(socket);
  assert.equal(verifyRoute(single, host, socket), "saved");
  assert.equal(verifyRoute(route(socket, 443), name, socket), "saved");
  assert.equal(verifyRoute({ Foreground: { id: single } }, host, socket), "temporary");
  assert.equal(verifyRoute({ Foreground: { id: single }, ...single }, host, socket), "conflict");
  assert.equal(verifyRoute(route(socket, 443), host, socket), "missing");
  assert.equal(verifyRoute({ TCP: "unsupported" }, host, socket), "unknown");
  assert.equal(verifyRoute(null, host, socket), "unknown");
});
test("shared paths, plaintext, redirects, alternate targets, conflicting and public routes fail", () => {
  const socket = "/tmp/example.sock";
  const single = route(socket);
  const funnel = { AllowFunnel: { [host]: true } };
  assert.equal(verifyRoute({ ...single, ...funnel }, host, socket), "public");
  assert.equal(verifyRoute({ ...single, Foreground: { tag: funnel } }, host, socket), "public");
  for (const change of [
    (r) => (r.TCP[8831] = { HTTP: true }),
    (r) => (r.TCP[8831] = { HTTPS: true, TCPForward: "localhost:3189" }),
    (r) => (r.Web[host].Handlers["/other"] = { Text: "demo" }),
    (r) => (r.Web[host].Handlers["/"] = { Proxy: "http://localhost:3189" }),
    (r) => (r.Web[host].Handlers["/"] = { Proxy: "unix:" + socket + "2" }),
    (r) => delete r.Web[host].Handlers["/"],
    (r) => (r.Web[host].Handlers["/"].Path = "/elsewhere"),
  ]) {
    const object = route(socket);
    change(object);
    assert.equal(verifyRoute(object, host, socket), "conflict");
  }
});
test("the read-only check opens a live owner socket without transmitting data or modifying the workspace", async (t) => {
  const { root, file, socket, check } = await fixture(t);
  const before = await readFile(file);
  const names = await readdir(root);
  assert.equal((await check()).ok, false);
  const server = createServer();
  server.listen(socket);
  await once(server, "listening");
  try {
    await chmod(socket, 0o600);
    let bytes = 0;
    server.on("connection", (s) => s.on("data", (b) => (bytes += b.length)));
    const first = await check();
    assert.equal(first.ok, true);
    assert.match(first.notes.at(-1), /Verify the phone separately/);
    await chmod(socket, 0o666);
    assert.equal((await check()).ok, false);
    assert.equal(bytes, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.deepEqual(await readFile(file), before);
  assert.deepEqual(await readdir(root), names);
  assert.equal((await check()).ok, false);
});
test("a failed check never prints Tailscale errors, accepts an offline host or mistakes a wrong hostname for this machine", async (t) => {
  const { root, check } = await fixture(t);
  const failure = await checkCompanion(root, async () => {
    throw Error("private-canary");
  });
  assert.equal(failure.ok, false);
  assert(!JSON.stringify(failure).includes("private-canary"));
  for (const status of [
    {},
    { ...machine, BackendState: "Stopped" },
    { ...machine, Self: { ...machine.Self, Online: false } },
    { ...machine, Self: { ...machine.Self, DNSName: "remote.ts.net" } },
  ]) {
    const r = await check(status);
    assert.equal(r.ok, false);
    assert(!r.notes.some((n) => n.includes("route matches")));
  }
  assert.match((await check(machine, {})).notes.at(-1), /No private HTTPS route/);
});
test("unconfigured and unsafe profiles stop before querying the daemon, including symlinks and workspace changes", async (t) => {
  const { root, file, save } = await fixture(t);
  let queries = 0;
  const check = async (dir = root) => {
    const result = await checkCompanion(dir, async () => queries++);
    assert(!result.ok);
    assert.equal(queries, 0);
  };
  await check(join(root, "missing"));
  const alias = join(root, "alias");
  await symlink(root, alias);
  await check(alias);
  await save({ ATLAS_ASSISTANT_WORKSPACE: randomUUID() });
  await check();
  await save({ ATLAS_ASSISTANT_DEVICE_LOGIN: "" });
  await check();
  await save();
  await chmod(file, 0o644);
  await check();
});
