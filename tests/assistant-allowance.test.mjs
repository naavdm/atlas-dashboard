import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { blank, book } = await moduleAt("src/assistant/contracts.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const { usageReport, allowance, reserveVoice, settleVoice, reserveText, settleText, hostDay } =
  await moduleAt("src/assistant/allowance.ts");
const workspace = uuid();
const config = providerConfig(workspace, false, {
  ATLAS_ASSISTANT_WORKSPACE: workspace,
  ATLAS_ASSISTANT_CHAT_URL: "http://127.0.0.1:4891/v1/chat/completions",
  ATLAS_ASSISTANT_MODEL: "fixture",
  WORKSPACE_ATLAS_REALTIME_API_KEY: "fake-key",
});
const request = (revision, command, id = uuid()) => ({ id, revision, command });
const ask = (text = "Draft an outline") => ({ type: "say", text, project: "" });
const start = (revision, id = uuid()) => ({
  type: "start",
  id,
  revision,
  project: "",
  driving: false,
  offer: "v=0 test",
});
const close = (id) => ({ type: "end", id });
const answer = (tokens) =>
  Response.json({ choices: [{ message: { content: "Draft outline" } }], usage: { total_tokens: tokens } });
const connected = () =>
  Response.json({
    session: { id: "fake_call", model: "gpt-live-1.1" },
    transport: { type: "webrtc", sdp: "v=0 test" },
  });
const hangup = () => new Response(null, { status: 204 });
async function fixture(t, send, settings = {}) {
  const root = await mkdtemp(join(tmpdir(), "atlas-allowance-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "assistant.json");
  const b = blank();
  Object.assign(
    b.settings,
    { voice: true, text: true, minutes: 5, dailyVoice: 1, dailyText: 1, profile: "Private name" },
    settings,
  );
  await writeFile(file, JSON.stringify(b), { mode: 0o600 });
  const open = () =>
    new Journal(
      root,
      async () => briefing({ revision: 1, items: [], projects: [] }, [], { sources: [] }),
      config,
      send,
    );
  return { j: open(), open, file, root };
}
test("optional settings, day rollover and partial reporting preserve legacy lifetime counters", () => {
  const b = blank(),
    first = new Date(2026, 1, 1, 23, 59, 48).getTime(),
    next = first + 28000;
  b.usage.tokens = 85;
  assert.equal(book.parse(b).meter, undefined);
  assert.equal(usageReport(b, first).days.length, 0);
  assert.equal(allowance(b, first).textLeft, null);
  for (const dailyVoice of [0, -1, 1.3, 1441]) {
    assert(!book.safeParse({ ...b, settings: { ...b.settings, dailyVoice } }).success);
  }
  const id = uuid();
  b.settings.dailyVoice = 2;
  assert.equal(reserveVoice(b, id, first), 120);
  assert.equal(reserveVoice(b, uuid(), first), 0);
  settleVoice(b, id, first, 30);
  assert.equal(reserveVoice(b, uuid(), first), 90);
  assert.equal(allowance(b, next).voiceSecondsLeft, 120);
  const day = reserveText(b, first);
  settleText(b, day, undefined);
  settleText(b, reserveText(b, first), 0);
  const report = usageReport(b, next);
  assert.deepEqual(report.days[0], {
    day: "2026-02-01",
    starts: 2,
    closed: 1,
    seconds: 30,
    held: 90,
    requests: 2,
    replies: 2,
    counted: 1,
    tokens: 0,
  });
  assert.equal(report.lifetime.tokens, 85);
  assert.equal(hostDay(next), "2026-02-02");
  for (let i = 1; i <= 53; i++) reserveText(b, new Date(2026, 1, i, 15).getTime());
  assert.equal(book.parse(b).meter.days.length, 30);
  assert.equal(usageReport(b, new Date(2026, 1, 53, 16).getTime()).days.length, 30);
  assert.deepEqual(usageReport(b, new Date(2028, 1, 53).getTime()).days, []);
});
test("daily request ceiling survives restart, deduplicates sends and leaves local answers available", async (t) => {
  let requests = 0;
  const { j, open } = await fixture(t, async () => {
    requests++;
    return answer(45);
  });
  const req = request(0, ask());
  const s = await j.change(req);
  assert.equal(s.available.textLeft, 0);
  assert(!("meter" in s));
  assert.equal((await j.change(req)).usage.turns, 1);
  const r = open();
  await assert.rejects(r.change(request(s.revision, ask("Write another outline"))), { status: 429 });
  const next = await r.change(request(s.revision, ask("What’s next?")));
  assert.equal(next.lines.length, 4);
  const local = await r.change(request(next.revision, ask("How much voice time do I have left today?")));
  assert.match(local.lines.at(-1).text, /1 min of voice left/);
  assert.equal(requests, 1);
  const report = await r.usageReport();
  assert(!/Private name|Draft|outline|fake-key/.test(JSON.stringify(report)));
  assert.equal(report.days[0].tokens, 45);
  assert.equal(report.days[0].requests, 1);
  const state = await r.change(request(local.revision, { type: "clear", confirm: "ERASE" }));
  assert.equal(state.available.textLeft, null);
  assert.deepEqual((await r.usageReport()).days, []);
});
test("concurrent responses cannot reuse a reserved text slot, including from a paired device", async (t) => {
  const pending = Promise.withResolvers(),
    arrived = Promise.withResolvers();
  const { j } = await fixture(t, async () => {
    arrived.resolve();
    return await pending.promise;
  });
  const started = j.change(request(0, ask()));
  await arrived.promise;
  const s = await j.snapshot();
  const models = { id: uuid(), models: true, work: false, check() {} };
  const device = (access, path, post = false, value) => deviceAction({}, j, access, post, path, value);
  await assert.rejects(device(models, "", true, request(s.revision, ask("Retry from mobile"))), {
    status: 429,
  });
  await assert.rejects(device(models, "/usage"), { status: 403 });
  const read = await device({ ...models, models: false }, "");
  assert.equal(read.available, undefined);
  assert.equal(read.settings.dailyVoice, undefined);
  assert.equal((await device(models, "")).available.textLeft, 0);
  pending.resolve(answer(undefined));
  await started;
  const [d] = (await j.usageReport()).days;
  assert.equal(d.counted, 0);
  assert.equal(d.replies, 1);
  assert.equal(d.requests, 1);
});
test("lost responses hold the allowance and cannot trigger automatic paid retries", async (t) => {
  let sent = 0;
  const { j, open } = await fixture(t, async () => {
    sent++;
    throw Error("unconfirmed");
  });
  await assert.rejects(j.change(request(0, ask())), { status: 503 });
  let s = await j.snapshot();
  await assert.rejects(j.call(start(s.revision)), { status: 503 });
  const again = open();
  s = await again.snapshot();
  assert.equal(s.available.voiceSecondsLeft, 0);
  assert.equal(s.available.textLeft, 0);
  await assert.rejects(again.call(start(s.revision)), { status: 429 });
  await assert.rejects(again.change(request(s.revision, ask())), { status: 429 });
  const [d] = (await again.usageReport()).days;
  assert.equal(d.held, 60);
  assert.equal(d.closed, 0);
  assert.equal(d.replies, 0);
  assert.equal(sent, 2);
});
test("one-call lock, replay guard and partial remaining duration apply before the provider starts", async (t) => {
  let sent = 0;
  const { j } = await fixture(t, async (url) => {
    if (url.endsWith("/hangup")) return hangup();
    sent++;
    return connected();
  });
  const starts = [start(0), start(0)];
  const results = await Promise.allSettled(starts.map((s) => j.call(s)));
  const a = starts[results.findIndex((r) => r.status === "fulfilled")];
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const result = results.find((r) => r.status === "fulfilled").value;
  assert(result.until <= Date.now() + 60000 && result.until > Date.now() + 55000);
  const current = await j.snapshot();
  assert.equal(current.available.voiceSecondsLeft, 0);
  await j.call({ type: "force", ticket: current.recovery.ticket });
  const next = await j.snapshot();
  assert(next.available.voiceSecondsLeft > 0);
  assert.equal((await j.usageReport()).days[0].held, 0);
  await assert.rejects(j.call(start(next.revision, a.id)), { status: 409 });
  assert.equal(sent, 1);
});
test("recovering a saved lease releases only its own hold, attributed once to its original day", async (t) => {
  const { root, open, file } = await fixture(t, async (url) => {
    assert(url.endsWith("/hangup"));
    return hangup();
  });
  const id = uuid(),
    at = Date.now() - 19000;
  const b = JSON.parse(await readFile(file));
  reserveVoice(b, id, at);
  await writeFile(file, JSON.stringify(b));
  await writeFile(
    join(root, "assistant-call.json"),
    JSON.stringify({ id, remote: "fixture", start: at, until: at + 60000, ending: false }),
    { mode: 0o600 },
  );
  const s = await open().snapshot();
  assert.equal(s.usage.calls, 1);
  assert(s.usage.seconds >= 19);
  const again = open();
  assert.equal((await again.snapshot()).usage.calls, 1);
  const day = (await again.usageReport()).days[0];
  assert.equal(day.closed, 1);
  assert.equal(day.held, 0);
  assert.equal(day.seconds, s.usage.seconds);
});
test("an unsent cancelled reservation is released, but an ambiguous provider attempt is retained", async (t) => {
  const { VoiceLease } = await moduleAt("src/assistant/lease.ts");
  const { undoUnsentVoice } = await moduleAt("src/assistant/allowance.ts");
  const b = blank(),
    id = uuid(),
    gate = Promise.withResolvers(),
    entered = Promise.withResolvers();
  b.settings.dailyVoice = 1;
  let sends = 0;
  const { root } = await fixture(t, async () => {
    throw Error("unexpected request");
  });
  const lease = new VoiceLease(
    join(root, "unused.json"),
    "fake",
    async () => {},
    async () => {
      sends++;
      throw Error("indeterminate");
    },
  );
  const start = lease.start(
    id,
    "v=0 test",
    "",
    false,
    5,
    false,
    false,
    async (now) => {
      const seconds = reserveVoice(b, id, now);
      entered.resolve();
      await gate.promise;
      return seconds;
    },
    async () => {
      assert.equal(undoUnsentVoice(b, id), true);
    },
  );
  await entered.promise;
  const stop = lease.stop(id);
  gate.resolve();
  await assert.rejects(start, { status: 409 });
  assert.equal((await stop).ended, true);
  assert.equal(allowance(b).voiceSecondsLeft, 60);
  assert.deepEqual(usageReport(b).days, []);
  assert.equal(sends, 0);
  const next = uuid();
  await assert.rejects(
    lease.start(
      next,
      "v=0 test",
      "",
      false,
      5,
      false,
      false,
      async (now) => reserveVoice(b, next, now),
      async () => {
        undoUnsentVoice(b, next);
      },
    ),
    { status: 503 },
  );
  assert.equal(sends, 1);
  assert.equal(allowance(b).voiceSecondsLeft, 0);
});
test("daily limits cannot be reset by disconnecting a provider or by lowering and raising a limit", async (t) => {
  let requests = 0;
  const { j } = await fixture(t, async () => {
    requests++;
    return answer(5);
  });
  let state = await j.change(request(0, ask()));
  const update = async (patch) =>
    (state = await j.change(
      request(state.revision, { type: "settings", value: { ...state.settings, ...patch } }),
    ));
  await update({ text: false });
  await update({ dailyText: 2, text: true });
  assert.equal(state.available.textLeft, 1);
  await update({ dailyText: 1 });
  await assert.rejects(j.change(request(state.revision, ask())), { status: 429 });
  await update({ dailyText: undefined });
  state = await j.change(request(state.revision, ask("Second outline")));
  assert.equal(requests, 2);
  assert.equal(state.available.textLeft, null);
  assert.equal((await j.usageReport()).days[0].tokens, 10);
});

test("a missing provider and a device without model permission cannot use or inspect the daily allowance", async (t) => {
  const { root, j } = await fixture(t, async () => {
    throw Error("unexpected model request");
  });
  const denied = { id: uuid(), work: false, models: false, check() {} };
  await assert.rejects(
    deviceAction({}, j, denied, true, "", request(0, ask("What's my Atlas usage today?"))),
    { status: 403 },
  );
  const host = new Journal(
    root,
    async () => briefing({ revision: 1, items: [], projects: [] }, [], { sources: [] }),
    providerConfig(workspace, false, {}),
  );
  await assert.rejects(host.change(request(0, ask())), { status: 409 });
  const state = await host.snapshot();
  assert.equal(state.available.textLeft, 1);
  assert.equal(state.lines.length, 0);
  assert.deepEqual((await host.usageReport()).days, []);
});
