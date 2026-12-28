import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { moduleAt } from "./modules.mjs";
const { VoiceLease } = await moduleAt("src/assistant/lease.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { blank } = await moduleAt("src/assistant/contracts.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const answer = () =>
  Response.json({
    session: { id: "private_provider_session" },
    transport: { type: "webrtc", sdp: "v=0 test" },
  });
async function temp(t) {
  const root = await mkdtemp(join(tmpdir(), "atlas-call-recovery-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function fixture(t, saved) {
  const file = join(await temp(t), "call.json");
  if (saved) await writeFile(file, JSON.stringify(saved), { mode: 0o600 });
  const charges = [],
    requests = [],
    setup = { status: 204, now: 1700000000000 };
  const lease = new VoiceLease(
    file,
    "test-key",
    async (...args) => {
      charges.push(args);
    },
    async (url) => {
      requests.push(url);
      if (!url.endsWith("/hangup")) return answer();
      if (setup.wait) await setup.wait;
      return new Response(null, { status: setup.status });
    },
    () => setup.now,
  );
  const start = (id = uuid()) => lease.start(id, "v=0 test", "", false, 5);
  return { file, lease, charges, requests, setup, start };
}
test("a local write failure holds the original duration and never repeats a confirmed hangup", async (t) => {
  const file = join(await temp(t), "call.json");
  const id = uuid();
  let time = Date.now(),
    paused = true,
    hangups = 0;
  const attempts = [];
  const lease = new VoiceLease(
    file,
    "fixture",
    async (seconds) => {
      attempts.push(seconds);
      if (paused) throw Error("simulated disk full");
    },
    async (url) => {
      if (!url.endsWith("/hangup")) return answer();
      hangups++;
      return new Response(null, { status: 204 });
    },
    () => time,
  );
  await lease.start(id, "v=0 test", "", false, 5);
  time += 7000;
  assert.equal((await lease.stop(id)).ended, false);
  assert.equal(lease.recovery.saving, true);
  assert.equal(lease.accepts(id), false);
  assert.equal(JSON.parse(await readFile(file)).seconds, 7);
  assert.equal(lease.state, "unconfirmed");
  await assert.rejects(lease.start(uuid(), "v=0 test", "", false, 5), { status: 409 });
  time += 60000;
  paused = false;
  assert.equal((await lease.force(lease.recovery.ticket)).ended, true);
  assert.equal(hangups, 1);
  assert.deepEqual(attempts, [7, 7]);
  assert.equal(JSON.parse(await readFile(file)), null);
  assert.equal(lease.state, "");
});

test("reopening either side of the final journal write releases the allowance and counts one call", async (t) => {
  const workspace = uuid(),
    root = await temp(t),
    start = Date.now(),
    id = uuid();
  const file = join(root, "assistant-call.json");
  const saved = {
    id,
    remote: "private_provider_session",
    start,
    until: start + 60000,
    ending: true,
    seconds: 12,
  };
  const b = blank();
  b.settings.dailyVoice = 1;
  const { reserveVoice } = await moduleAt("src/assistant/allowance.ts");
  assert.equal(reserveVoice(b, id, start), 60);
  await writeFile(join(root, "assistant.json"), JSON.stringify(b), { mode: 0o600 });
  let fetches = 0;
  const open = () =>
    new Journal(
      root,
      async () => briefing({ items: [], projects: [] }, [], { sources: [] }),
      providerConfig(workspace, false, {}),
      async () => {
        fetches++;
        throw Error("unexpected request");
      },
    );
  // First reopen precedes the journal write. Second simulates a crash
  // after the journal write but before the recovery record was cleared.
  for (let i = 0; i < 2; i++) {
    await writeFile(file, JSON.stringify(saved), { mode: 0o600 });
    const j = open();
    const s = await j.snapshot();
    assert.equal(s.call, "");
    assert.equal(s.usage.calls, 1);
    assert.equal(s.usage.seconds, 12);
    assert.equal(s.revision, 1);
    const report = await j.usageReport();
    assert.equal(report.days[0].closed, 1);
    assert.equal(report.days[0].held, 0);
    assert(!JSON.stringify({ s, report }).includes(id));
    assert.equal(JSON.parse(await readFile(file)), null);
  }
  assert.equal(fetches, 0);
});

test("a stale screen cannot end a different call, even if a client identifier is reused", async (t) => {
  const { lease, start, requests, charges, setup } = await fixture(t);
  const id = uuid();
  await start(id);
  const first = lease.recovery;
  assert(first.ticket !== id && !JSON.stringify(first).includes("private_provider_session"));
  const v = lease.version;
  setup.now += 1500;
  lease.beat(id, true);
  assert.equal(lease.version, v);
  await assert.rejects(lease.force(), { status: 409 });
  await assert.rejects(lease.force(first.ticket, uuid()), { status: 409 });
  assert.equal(requests.length, 1);
  assert.deepEqual(await lease.force(first.ticket, id), { ended: true });
  assert.equal(charges[0][0], 2);
  await start(id);
  await assert.rejects(lease.force(first.ticket), { status: 409 });
  assert(lease.accepts(id));
  assert.equal(requests.length, 3);
  assert.notEqual(lease.recovery.ticket, first.ticket);
  await lease.force(lease.recovery.ticket);
  assert.equal(charges.length, 2);
});
test("two simultaneous hangup requests settle only once and a retry is scoped to the latest attempt", async (t) => {
  const { lease, start, requests, charges, setup } = await fixture(t);
  await start();
  const ticket = lease.recovery.ticket;
  setup.status = 503;
  const one = lease.force(ticket);
  const two = assert.rejects(lease.force(ticket), { status: 409 });
  assert.equal((await one).ended, false);
  await two;
  assert.equal(lease.state, "unconfirmed");
  assert.equal(lease.recovery.retryAt, setup.now + 2000);
  assert.equal(lease.recovery.attempts, 1);
  assert.notEqual(lease.recovery.ticket, ticket);
  assert.equal(charges.length, 0);
  assert.equal(requests.length, 2);
  await assert.rejects(start(), { status: 409 });
  setup.status = 204;
  const next = lease.recovery.ticket;
  assert.deepEqual(await Promise.all([lease.force(next), lease.force(next)]), [
    { ended: true },
    { ended: true },
  ]);
  assert.equal(lease.state, "");
  assert.equal(charges.length, 1);
  assert.equal(requests.length, 3);
});
test("a saved open call after a restart is closed before another can start and preserves the original start time", async (t) => {
  const start = 1699999967000;
  const saved = {
    start,
    until: start + 300000,
    ending: false,
    id: uuid(),
    remote: "private_provider_session",
  };
  const { file, lease, setup, charges, requests } = await fixture(t, saved);
  setup.status = 503;
  await lease.recover();
  assert.equal(lease.state, "unconfirmed");
  assert.equal(lease.recovery.startedAt, start);
  assert.equal(lease.recovery.attempts, 1);
  assert.deepEqual(JSON.parse(await readFile(file)), saved);
  setup.status = 204;
  await lease.force(lease.recovery.ticket);
  assert.equal(lease.recovery, undefined);
  assert.equal(JSON.parse(await readFile(file)), null);
  assert.deepEqual(charges, [[33, saved.id, start]]);
  assert(requests.every((url) => url.endsWith("/private_provider_session/hangup")));
});
test(
  "status listeners receive hangup and retry changes while the journal is unchanged",
  { timeout: 8000 },
  async (t) => {
    const workspace = uuid();
    const root = await temp(t);
    let release,
      blocked,
      status = 503;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const inFlight = new Promise((resolve) => {
      blocked = resolve;
    });
    const cfg = providerConfig(workspace, false, {
      ATLAS_ASSISTANT_WORKSPACE: workspace,
      WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture",
    });
    const source = async () => briefing({ items: [], projects: [] }, [], { sources: [] });
    const j = new Journal(root, source, cfg, async (url) => {
      if (!url.endsWith("/hangup")) return answer();
      blocked();
      await gate;
      return new Response(null, { status });
    });
    await j.change({
      id: uuid(),
      revision: 0,
      command: { type: "settings", value: { ...blank().settings, voice: true } },
    });
    const id = uuid();
    await j.call({ type: "start", project: "", revision: 1, id, driving: false, offer: "v=0 test" });
    const current = await j.snapshot();
    assert.equal(current.call, "connected");
    const wait = j.wait(current.revision, current.callVersion);
    const stop = j.call({ type: "force", ticket: current.recovery.ticket });
    await inFlight;
    assert((await wait).changed);
    const pending = await j.snapshot();
    assert.equal(pending.revision, current.revision);
    assert.equal(pending.call, "unconfirmed");
    assert.equal(pending.recovery.retryAt, undefined);
    assert.notEqual(pending.recovery.ticket, current.recovery.ticket);
    const retry = j.wait(pending.revision, pending.callVersion);
    release();
    assert.equal((await stop).ended, false);
    assert((await retry).changed);
    const after = await j.snapshot();
    assert.equal(after.revision, pending.revision);
    assert.equal(after.recovery.attempts, 1);
    assert(!JSON.stringify(after).includes("private_provider_session"));
    status = 204;
    assert((await j.call({ type: "force", ticket: after.recovery.ticket })).ended);
    const final = await j.snapshot();
    assert.equal(final.call, "");
    assert.equal(final.usage.calls, 1);
  },
);
