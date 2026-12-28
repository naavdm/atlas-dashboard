import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto, randomUUID as uuid } from "node:crypto";
import { mkdtemp, rm, readFile, stat, chmod, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { moduleAt } from "./modules.mjs";
const { DeviceRegistry } = await moduleAt("src/assistant/devices.ts");
const { companionConfig, deviceAction } = await moduleAt("src/assistant/companion.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { blank } = await moduleAt("src/assistant/contracts.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const workspace = uuid(),
  project = uuid(),
  host = "atlas.demo.ts.net:8831",
  origin = "https://" + host,
  login = "owner@example.com";
const access = { name: "My phone", days: 7, models: false, work: false };
const env = {
  ATLAS_ASSISTANT_WORKSPACE: workspace,
  ATLAS_ASSISTANT_DEVICE_HOST: host,
  ATLAS_ASSISTANT_DEVICE_LOGIN: login,
};
const bytes = (b) => Buffer.from(b).toString("base64url");
async function browser() {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const key = bytes(await webcrypto.subtle.exportKey("raw", pair.publicKey));
  const sign = async (nonce, request = true, site = origin) => {
    const data = new TextEncoder().encode(JSON.stringify(["atlas-browser-v1", site, nonce, request]));
    return {
      nonce,
      pair: request,
      signature: bytes(
        await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, data),
      ),
    };
  };
  const login = async (r, request = false) => r.prove(await sign(r.challenge({ key }).nonce, request));
  return { key, sign, login };
}
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "atlas-device-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  let now = Date.now();
  const make = () => new DeviceRegistry(root, origin, workspace, login, () => now);
  const r = make();
  const allow = async (b, patch = {}) => {
    const answer = await b.login(r, true);
    assert.equal(answer.state, "pending");
    await r.manage({ type: "allow", code: answer.code, ...access, ...patch });
    const session = await b.login(r);
    return r.access("Bearer " + session.token);
  };
  return {
    root,
    make,
    r,
    allow,
    tick: (delta) => {
      now += delta;
    },
    file: join(root, "assistant-devices.json"),
  };
}
test("private socket configuration requires an exact workspace, login and private HTTPS host", () => {
  assert.deepEqual(companionConfig(env), { host, login, workspace });
  for (const value of [
    "",
    "127.0.0.1",
    "atlas.example.com",
    "atlas.demo.ts.net/",
    "atlas.demo.ts.net:99999",
    "https://atlas.demo.ts.net",
    "atlas.demo.ts.net:0",
  ])
    assert.throws(() => companionConfig({ ...env, ATLAS_ASSISTANT_DEVICE_HOST: value }));
  for (const key of Object.keys(env)) assert.throws(() => companionConfig({ ...env, [key]: undefined }));
});
test("challenge is fresh, single-use, bound to key, origin and intention", async (t) => {
  const { r, tick } = await fixture(t);
  const a = await browser(),
    other = await browser();
  const challenge = () => r.challenge({ key: a.key }).nonce;
  assert.equal((await a.login(r)).state, "unlinked");
  await assert.rejects(r.prove(await other.sign(challenge())));
  await assert.rejects(r.prove(await a.sign(challenge(), true, "https://other.demo.ts.net")));
  await assert.rejects(r.prove({ ...(await a.sign(challenge(), false)), pair: true }));
  const stale = await a.sign(challenge());
  tick(61000);
  await assert.rejects(r.prove(stale));
  const answer = await a.sign(challenge());
  const pending = await r.prove(answer);
  assert.equal(pending.state, "pending");
  assert.match(pending.code, /^\d{8}$/);
  await assert.rejects(r.prove(answer));
  assert.equal((await a.login(r, true)).code, pending.code);
  tick(301000);
  await assert.rejects(r.manage({ type: "allow", code: pending.code, ...access }));
});
test("pairing consumes one code, work and model grants are independent, revocation invalidates all tabs", async (t) => {
  const { r } = await fixture(t);
  const a = await browser(),
    b = await browser();
  const request = await a.login(r, true);
  const c = { type: "allow", code: request.code, ...access, work: true };
  const results = await Promise.allSettled([r.manage(c), r.manage(c)]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  const first = await a.login(r),
    second = await a.login(r);
  assert.equal((await b.login(r)).state, "unlinked");
  const auth = r.access("Bearer " + first.token);
  assert(auth.work && !auth.models);
  assert(!JSON.stringify(r.list()).includes(a.key));
  assert.throws(() => r.access("Bearer " + request.code));
  await r.manage({ type: "revoke", id: auth.id });
  assert.throws(auth.check);
  assert.throws(() => r.access("Bearer " + second.token));
  assert.equal((await a.login(r)).state, "unlinked");
});
test("approval guesses are throttled and pending codes are not returned by the host list", async (t) => {
  const { r, tick } = await fixture(t);
  const a = await browser(),
    request = await a.login(r, true);
  assert.equal(JSON.stringify(r.list()).includes(request.code), false);
  const wrong = request.code === "11111111" ? "22222222" : "11111111";
  for (let i = 0; i < 6; i++)
    await assert.rejects(r.manage({ type: "allow", code: wrong, ...access }), { status: 403 });
  await assert.rejects(r.manage({ type: "allow", code: request.code, ...access }), { status: 429 });
  tick(121000);
  assert.equal((await r.manage({ type: "allow", code: request.code, ...access })).devices.length, 1);
});
test("restart requires fresh proof, config changes fail closed, expired devices lose access", async (t) => {
  const { root, make, r, allow, tick, file } = await fixture(t);
  const b = await browser();
  await allow(b, { days: 1 });
  const prior = await b.login(r);
  assert.equal((await stat(file)).mode & 0o077, 0);
  const disk = await readFile(file, "utf8");
  assert(!disk.includes(prior.token) && !disk.includes(login) && !disk.includes("privateKey"));
  const restored = make();
  await restored.load();
  assert.throws(() => restored.access("Bearer " + prior.token));
  const session = await b.login(restored);
  const auth = restored.access("Bearer " + session.token);
  for (const args of [
    [origin, uuid(), login],
    [origin, workspace, "else"],
    ["https://another.demo.ts.net", workspace, login],
  ])
    await assert.rejects(new DeviceRegistry(root, ...args).load());
  tick(13 * 3600000);
  assert.throws(auth.check);
  assert.equal((await b.login(restored)).state, "connected");
  tick(12 * 3600000);
  assert.equal((await b.login(restored)).state, "unlinked");
  await chmod(file, 0o644);
  await assert.rejects(make().load());
});
test("device records reject links to other files", async (t) => {
  const { file, root, r } = await fixture(t);
  const other = join(root, "other.json");
  await writeFile(other, "{}", { mode: 0o600 });
  await symlink(other, file);
  await assert.rejects(r.load());
  assert.equal(await readFile(other, "utf8"), "{}");
});
const mutation = (revision, command) => ({ id: uuid(), revision, command });
async function service(dir, send) {
  const state = briefing(
    {
      items: [],
      projects: [
        {
          id: project,
          name: "Studio",
          release: "Beta",
          milestones: [{ title: "Sign off", done: false }],
          target: null,
        },
      ],
    },
    [],
    { sources: [] },
  );
  const cfg = providerConfig(workspace, false, {
    ...env,
    WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture",
    ATLAS_ASSISTANT_CHAT_URL: "http://127.0.0.1:4891/v1/chat/completions",
    ATLAS_ASSISTANT_MODEL: "fixture",
  });
  const j = new Journal(dir, async () => state, cfg, send);
  await j.change(
    mutation(0, {
      type: "settings",
      value: {
        ...blank().settings,
        profile: "Private setup only",
        voice: true,
        share: true,
        text: true,
        saveCalls: true,
      },
    }),
  );
  return j;
}
test("local conversation uses the actual journal and ignores the host's paid model setting without a grant", async (t) => {
  const { root, r, allow } = await fixture(t);
  const a = await allow(await browser());
  let requests = 0;
  const j = await service(root, async () => {
    requests++;
    throw Error();
  });
  const action = (path, body) => deviceAction(r, j, a, true, path, body);
  const s = await action("", mutation(1, { type: "say", text: "What next?", project }));
  assert(!s.config.voice && !s.config.text && !s.settings.voice && !s.settings.text);
  assert.equal(s.config.setup, undefined);
  assert.equal(s.settings.profile, "");
  assert.equal((await j.snapshot()).settings.profile, "Private setup only");
  assert.equal((await j.snapshot()).lines.length, 2);
  for (const command of [
    { type: "settings", value: blank().settings },
    { type: "clear", confirm: "ERASE" },
    { type: "forget", line: s.lines[0].id },
    { type: "inspect", asset: uuid(), project, question: "Look", consent: true },
    { type: "work", action: "approve", id: uuid(), digest: "0".repeat(64) },
  ])
    await assert.rejects(action("", mutation(s.revision, command)), { status: 403 });
  for (const path of ["/devices", "/provider", "/call"])
    await assert.rejects(action(path, { type: "force" }), { status: 403 });
  assert.equal(requests, 0);
});
test("device can only control its own call and revocation immediately asks the provider to hang up", async (t) => {
  const { root, r, allow } = await fixture(t);
  const a = await allow(await browser(), { models: true }),
    b = await allow(await browser(), { models: true });
  const requests = [];
  const j = await service(root, async (url) => {
    requests.push(url);
    if (url.endsWith("/hangup")) return new Response(null, { status: 204 });
    return Response.json({ session: { id: "simulated" }, transport: { type: "webrtc", sdp: "v=0 answer" } });
  });
  const id = uuid(),
    call = (actor, body) => deviceAction(r, j, actor, true, "/call", body);
  await call(a, { type: "start", id, revision: 1, project, driving: true, offer: "v=0 test" });
  assert(j.lease.accepts(id));
  await call(a, { type: "beat", id, activity: true });
  const mine = await deviceAction(r, j, a, false, "");
  const other = await deviceAction(r, j, b, false, "");
  assert(mine.recovery?.ticket);
  assert.equal(other.recovery, undefined);
  assert(!JSON.stringify(other).includes(mine.recovery.ticket));
  await assert.rejects(call(b, { type: "force", ticket: mine.recovery.ticket }), { status: 403 });
  await assert.rejects(call(a, { type: "force", ticket: uuid() }), { status: 409 });
  for (const body of [
    { type: "end", id },
    { type: "force" },
    { type: "recall", id, project },
    { type: "beat", id, activity: true },
  ])
    await assert.rejects(call(b, body), { status: 403 });
  await assert.rejects(
    deviceAction(
      r,
      j,
      b,
      true,
      "",
      mutation(1, { type: "transcript", call: id, project, role: "user", text: "other" }),
    ),
    { status: 403 },
  );
  assert.equal(requests.length, 1);
  await r.manage({ type: "revoke", id: a.id });
  for (let i = 0; i < 50 && j.lease.state; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(j.lease.state, "");
  assert.equal(requests.length, 2);
  assert(requests[1].endsWith("/hangup"));
});
test("an expired or displaced browser session ends only its own audio, even while the device is still paired", async (t) => {
  const { r, allow, tick } = await fixture(t);
  const b = await browser();
  const a = await allow(b, { models: true });
  let stops = 0;
  const start = (actor) =>
    r.registerCall(uuid(), actor, async () => {
      stops++;
    });
  const fresh = async () => r.access("Bearer " + (await b.login(r)).token);
  start(a);
  tick(12 * 3600000);
  assert.equal(r.list().devices.length, 1);
  assert.equal(stops, 1);
  assert(!r.callFor(a.id));
  start(await fresh());
  for (let i = 0; i < 8; i++) await fresh();
  assert.equal(stops, 2);
  start(await fresh());
  r.resetSessions();
  assert.equal(stops, 3);
  assert.equal(r.list().devices.length, 1);
});

test("host proof timestamps require a valid session and disappear on restart, expiry and reset", async (t) => {
  const { r, allow, file, tick, make } = await fixture(t);
  const b = await browser();
  await allow(b);
  const latest = () => r.list().devices[0].verified;
  const initial = latest();
  assert(initial > 0);
  tick(1000);
  assert.throws(() => r.access("Bearer unknown"));
  assert.equal(latest(), initial);
  const session = await b.login(r);
  tick(1000);
  r.access("Bearer " + session.token);
  assert.equal(latest(), initial + 2000);
  assert.equal((await readFile(file,"utf8")).includes("verified"),false);
  const again = make();
  await again.load();
  assert.equal(again.list().devices[0].verified,undefined);
  tick(12 * 3600000);
  assert.equal(latest(), undefined);
  await b.login(r);
  assert(latest());
  r.resetSessions();
  assert.equal(latest(),undefined);
});
