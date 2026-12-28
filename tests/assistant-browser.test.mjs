import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID as uuid } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { EventEmitter } from "node:events";
import { moduleAt } from "./modules.mjs";
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const { BrowserBridge } = await moduleAt("src/assistant/browser-bridge.ts");
const { browserDraft, recordBrowser } = await moduleAt("src/assistant/browser-delivery.ts");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const workspace = uuid(),
  project = uuid(),
  other = uuid(),
  thread = uuid(),
  grant = uuid(),
  title = "Review flow";
const offer = { thread, grant, title, write: true };
const attach = { type: "attachBrowser", offer, project, write: true };
const draft = { type: "draft", browser: grant, project, prompt: "Review the result.", minutes: 30 };
const observed = (prompt, output, prev) => ({
  user: uuid(),
  reply: output ? uuid() : "",
  userHash: sha(prompt),
  replyHash: sha(output),
  output,
  truncated: false,
  state: output ? "idle" : "generating",
  priorUser: prev?.user ?? "",
  priorReply: prev?.reply ?? "",
});
const initial = observed("First request", "Unique original reply");
const work = ({ id, digest }, action = "approve") => ({ type: "work", id, digest, action });
async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), "browser-grants-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const a = { offers: [offer], requests: [], sent: [], result: initial, paused: false };
  const item = (id, name) => ({
    id,
    name,
    release: "Beta",
    target: null,
    milestones: [],
    tracking: a.paused ? { status: "paused" } : undefined,
  });
  const source = async () =>
    briefing({ items: [], projects: [item(project, "Studio"), item(other, "Private")] }, [], { sources: [] });
  const cfg = providerConfig(workspace, false, {
    ATLAS_ASSISTANT_WORKSPACE: workspace,
    ATLAS_ASSISTANT_CHAT_URL: "http://127.0.0.1:8080/v1/chat/completions",
    ATLAS_ASSISTANT_MODEL: "fixture",
  });
  const make = () => {
    const j = new Journal(
      home,
      source,
      cfg,
      async (url, o) => {
        a.sent.push(o.body);
        return Response.json({ choices: [{ message: { content: "Advisory" } }] });
      },
      home,
    );
    j.bridge = {
      list: () => a.offers,
      matches: (l) =>
        a.offers.some(
          (o) => o.grant === l.grant && o.thread === l.thread && o.title === l.title && (!l.write || o.write),
        ),
      scope: (ls) => {
        a.allowed = ls;
      },
      request: async (l, open, job) => {
        a.requests.push({ l, open, job });
        if (job)
          assert.equal(
            JSON.parse(await readFile(join(home, "assistant.json"), "utf8")).jobs.find((k) => k.id === job.id)
              .status,
            "sending",
          );
        if (!a.result) throw Error("Browser closed");
        return a.result;
      },
    };
    return j;
  };
  const j = make();
  const change = async (command, service = j) =>
    service.change({ id: uuid(), revision: (await service.snapshot()).revision, command });
  const wait = async (status, service = j) => {
    for (let i = 0; i < 200; i++) {
      const current = (await service.snapshot()).jobs[0];
      if (current.status === status) return current;
      await delay(15);
    }
    assert.fail("Timed out waiting for " + status);
  };
  const prepare = async () => {
    await change(attach);
    await j.requestBrowser({ grant });
    return (await change(draft)).jobs[0];
  };
  return { a, home, j, change, make, wait, prepare };
}
test("a host must bind an exact offer, read-only grants cannot send or move between projects", async (t) => {
  const { a, j, change } = await fixture(t);
  const read = { ...offer, write: false };
  a.offers = [read];
  await assert.rejects(change(attach));
  await assert.rejects(change({ ...attach, offer: read }));
  await assert.rejects(change({ ...attach, offer: { ...read, title: "Other" }, write: false }));
  const link = { ...attach, offer: read, write: false };
  await assert.rejects(
    deviceAction({}, j, { check() {}, work: true, models: true }, true, "", {
      id: uuid(),
      revision: 0,
      command: link,
    }),
    { status: 403 },
  );
  await change(link);
  await assert.rejects(change({ ...link, project: other }));
  await assert.rejects(j.requestBrowser({ grant: uuid() }));
  await assert.rejects(j.requestBrowser({ grant, thread: uuid() }));
  await j.requestBrowser({ grant });
  await assert.rejects(change(draft));
  await assert.rejects(change({ ...draft, project: other }));
  a.paused = true;
  await j.browserEvent(grant);
  await assert.rejects(j.requestBrowser({ grant }));
  assert.equal(a.allowed.length, 0);
  assert.equal(a.requests.length, 1);
  a.paused = false;
  assert.equal((await j.requestBrowser({ grant })).browser[0].output, initial.output);
  assert.equal(a.allowed.length, 1);
  await change({ type: "detachBrowser", grant });
  assert.deepEqual((await j.snapshot()).browser, []);
});
test("approval is durable, prompt-bound and one-shot, with matching reply and user IDs", async (t) => {
  const { a, j, change, wait, prepare } = await fixture(t);
  const job = await prepare();
  await assert.rejects(change({ ...work(job), digest: "f".repeat(64) }));
  await assert.rejects(change({ ...draft, thread: uuid() }));
  await assert.rejects(change({ ...draft, prompt: "/run something" }));
  assert.equal(a.requests.length, 1);
  const running = observed(job.prompt, "", initial);
  a.result = running;
  const approval = { id: uuid(), revision: (await j.snapshot()).revision, command: work(job) };
  await j.change(approval);
  await wait("running");
  await j.change(approval);
  assert.equal(a.requests.filter((r) => r.job).length, 1);
  await assert.rejects(change(work(job)));
  const final = { ...observed(job.prompt, "Done", initial), user: running.user };
  a.result = final;
  await j.browserEvent(grant);
  const completed = await wait("completed");
  assert.equal(completed.browser.turn, running.user);
  assert.equal(completed.browser.answer, final.reply);
  assert.equal(completed.output, "Done");
  a.result = observed("Unrelated", "Other answer", final);
  await j.browserEvent(grant);
  assert.equal((await j.snapshot()).jobs[0].output, "Done");
  await assert.rejects(change(draft));
  assert.equal(a.requests.at(-1).open, false);
  assert.equal(a.sent.length, 0);
});
test("lost acknowledgments survive restart, checks are reads, and unrelated turns are never substituted", async (t) => {
  const { a, change, wait, prepare, make } = await fixture(t);
  const job = await prepare();
  a.result = undefined;
  await change(work(job));
  await wait("uncertain");
  const restarted = make();
  assert.equal((await restarted.snapshot()).jobs[0].status, "uncertain");
  a.result = observed("Different prompt", "Successful but unrelated", initial);
  await restarted.requestBrowser({ grant });
  assert.equal((await restarted.snapshot()).jobs[0].output, undefined);
  await assert.rejects(change(draft, restarted));
  a.result = observed(job.prompt, "Matched answer", initial);
  await change(work(job, "check"), restarted);
  await wait("completed", restarted);
  assert.equal(a.requests.filter((r) => r.job).length, 1);
});
test("stale approvals and changes to grants or the baseline fail before delivery", async (t) => {
  const { a, j, change, prepare } = await fixture(t);
  const job = await prepare();
  a.offers = [];
  assert.equal((await j.snapshot()).browser[0].connected, false);
  await assert.rejects(change(work(job)));
  a.offers = [offer];
  a.result = observed("Another", "Later reply", initial);
  await j.requestBrowser({ grant });
  await assert.rejects(change(work(job)));
  await change({ type: "detachBrowser", grant });
  assert.equal((await j.snapshot()).jobs[0].status, "discarded");
  assert(!a.requests.some((r) => r.job));
});
test("provider opt-in and exact project and title gate live replies, voice can only draft", async (t) => {
  const { a, j, change } = await fixture(t);
  await change(attach);
  const s = await j.requestBrowser({ grant });
  const ask = { type: "say", project, text: "What's new?" };
  const settings = { ...s.settings, share: true, text: true };
  await change({ type: "settings", value: settings });
  const writes = [],
    reads = [];
  const live = async (name, args, extra = false) => {
    const snap = { ...(await j.snapshot()), call: "connected" };
    if (extra) snap.browser.push({ ...snap.browser[0], thread: uuid(), grant: uuid() });
    return voiceTool(
      name,
      { project: "Studio", ...args },
      {
        get: () => snap,
        refresh: async () => snap,
        stage() {},
        write: async (c) => writes.push(c),
        browser: async (p, g) => {
          reads.push([p, g]);
          return { reply: "Checked" };
        },
      },
      false,
    );
  };
  await change(ask);
  assert(!a.sent[0].includes(initial.output));
  assert(!a.sent[0].includes(title));
  assert((await live("browser_reply", { title })).error);
  assert.equal((await live("brief", {})).browserReplies, undefined);
  await assert.rejects(
    change({ type: "settings", value: { ...settings, share: false, shareBrowser: true } }),
  );
  await change({ type: "settings", value: { ...settings, shareBrowser: true } });
  assert((await live("browser_reply", { title, project: "Private" })).error);
  assert((await live("browser_reply", { title }, true)).error);
  assert((await live("browser_reply", { title: "Review" })).error);
  assert.deepEqual(reads, []);
  assert.equal((await live("browser_reply", { title })).reply, "Checked");
  assert.deepEqual(reads, [[project, grant]]);
  assert.equal((await live("brief", {})).browserReplies[0].reply, initial.output);
  await change(ask);
  assert(a.sent[1].includes(initial.output));
  for (const forbidden of [thread, grant, initial.user, initial.reply])
    assert(!a.sent[1].includes(forbidden));
  await live("draft", { destination: "ChatGPT · " + title, prompt: draft.prompt });
  assert.deepEqual(writes, [draft]);
  assert(!a.requests.some((r) => r.job));
  await assert.rejects(j.call({ type: "browser", id: uuid(), project, grant }));
});
test("reject unverifiable output, obvious secrets and reasoning without retaining them", () => {
  const chat = { ...offer, project };
  recordBrowser(chat, initial);
  const invalid = [
    { ...initial, reply: "" },
    { ...initial, output: "Substituted output" },
    { ...initial, output: "" },
  ];
  for (const r of invalid) {
    recordBrowser(chat, r);
    assert.equal(chat.output, undefined);
    assert.equal(chat.state, "unknown");
  }
  for (const body of [
    "<analysis>private</analysis>",
    "password: fake-example",
    "<scratchpad>hidden</scratchpad>",
  ]) {
    recordBrowser(chat, observed("request", body, initial));
    assert.equal(chat.state, "withheld");
    assert(!JSON.stringify(chat).includes(body));
  }
  recordBrowser(chat, initial);
  const j = {
    ...browserDraft(chat, draft.prompt),
    ...draft,
    browser: browserDraft(chat, draft.prompt).browser,
    status: "sending",
    events: [],
  };
  const reply = observed(draft.prompt, "Result", initial);
  for (const r of [
    { ...reply, priorUser: uuid() },
    { ...reply, priorReply: uuid() },
    { ...reply, reply: initial.reply },
  ]) {
    recordBrowser(chat, r, j);
    assert.equal(j.status, "uncertain");
    assert.equal(j.output, undefined);
  }
  recordBrowser(chat, { ...reply, user: uuid() }, j);
  assert.equal(j.status, "uncertain");
});
test("native framing refuses the wrong extension, repeated grants and data outside workspace scope", async () => {
  const extension = "a".repeat(32);
  let active = true;
  const bridge = new BrowserBridge(
    workspace,
    extension,
    () => active,
    async () => {},
  );
  const hello = { type: "browser", extension },
    register = { type: "register", list: [offer] };
  const create = () => {
    const peer = new EventEmitter();
    peer.messages = [];
    peer.setTimeout = () => {};
    peer.destroy = () => {
      peer.destroyed = true;
      peer.emit("close");
    };
    peer.write = (b) => peer.messages.push(JSON.parse(b.subarray(4)));
    peer.send = (data) => {
      const body = Buffer.from(JSON.stringify(data)),
        len = Buffer.alloc(4);
      len.writeUInt32LE(body.length);
      peer.emit("data", len.subarray(0, 2));
      peer.emit("data", Buffer.concat([len.subarray(2), body]));
    };
    bridge.accept(peer);
    return peer;
  };
  const bad = create();
  bad.send({ ...hello, extension: "b".repeat(32) });
  assert(bad.destroyed);
  const invalid = create();
  invalid.send(hello);
  invalid.send({ ...register, list: [offer, offer] });
  assert(invalid.destroyed);
  const over = create();
  over.emit("data", Buffer.alloc(4, 255));
  assert(over.destroyed);
  const peer = create();
  peer.send(hello);
  peer.send(register);
  assert.equal(peer.messages[0].workspace, workspace);
  const link = { ...offer, project, state: "unknown" };
  await assert.rejects(bridge.request(link, true));
  bridge.scope([link]);
  const pending = bridge.request(link, false);
  assert.equal(peer.messages.at(-1).prompt, undefined);
  peer.send({ type: "register", list: [] });
  await assert.rejects(pending);
  assert(!bridge.matches(link));
  peer.send(register);
  bridge.scope([link]);
  const promise = bridge.request(link, false);
  peer.send({ type: "result", id: peer.messages.at(-1).id, result: initial });
  assert.deepEqual(await promise, initial);
  active = false;
  await assert.rejects(bridge.request(link, true));
  bridge.disconnect();
});

test("linked browser follow-up binds the exact reviewed answer and never submits on draft", async (t) => {
  const { a, j, change, wait, prepare } = await fixture(t);
  const job = await prepare();
  const reply = observed(job.prompt, "Review complete", initial);
  a.result = reply;
  await change(work(job));
  await wait("completed");
  await change({ type: "review", id: job.id, outcome: "follow_up", note: "Check typography" });
  const next = { ...draft, prompt: "Check heading sizes", previous: job.id };
  await assert.rejects(change({ ...next, browser: uuid() }), { status: 409 });
  const pending = (await change(next)).jobs[1];
  assert.equal(pending.browser.base.reply, reply.reply);
  assert.equal(pending.previous, job.id);
  await change(work(pending, "pause"));
  await assert.rejects(change(work(pending)), { status: 409 });
  await change(work(pending, "discard"));
  a.result = observed("Later turn", "Different reply", reply);
  await j.browserEvent(grant);
  await assert.rejects(change(next), { status: 409 });
  assert.equal(a.requests.filter((r) => r.job).length, 1);
});

test("late browser progress permits only local notes and decisions after the exact approval", async (t) => {
  const { a, j, change, wait, prepare, make } = await fixture(t);
  const job = await prepare();
  const before = (await j.snapshot()).revision;
  const running = observed(job.prompt, "", initial);
  a.result = running;
  await change(work(job));
  await wait("running");
  const shown = before + 1; // The owner has seen their send receipt, but not the next progress events.
  a.result = { ...observed(job.prompt, "Review complete", initial), user: running.user };
  await j.browserEvent(grant);
  await wait("completed");
  const cmd = {
    id: uuid(),
    revision: shown,
    command: { type: "remember", kind: "decision", text: "Keep the previous logo", project },
  };
  const snapshot = await j.snapshot();
  assert(snapshot.revision > shown);
  await assert.rejects(make().change(cmd), { status: 409 });
  await assert.rejects(j.change({ ...cmd, revision: before }), { status: 409 });
  await assert.rejects(j.change({ ...cmd, revision: snapshot.revision + 1 }), { status: 409 });
  for (const command of [
    work(job),
    draft,
    { type: "settings", value: { ...snapshot.settings, share: true } },
    { type: "say", text: "Explain the answer", project },
    { ...cmd.command, project: uuid() },
    { ...cmd.command, originCall: uuid() },
    { type: "detachBrowser", grant },
  ])
    await assert.rejects(j.change({ ...cmd, command }), { status: 409 });
  const result = await j.change(cmd);
  const replay = await j.change(cmd);
  assert.equal(result.revision, replay.revision);
  assert.equal(replay.jobs[0].output, "Review complete");
  assert.equal(replay.lines.filter((l) => l.text === cmd.command.text).length, 1);
  await assert.rejects(j.change({ ...cmd, id: uuid() }), { status: 409 });
  await j.browserEvent(grant);
  const note = { ...cmd, id: uuid(), revision: replay.revision, command: { ...cmd.command, kind: "note" } };
  const updated = await j.change(note);
  assert.equal(updated.lines.at(-1).kind, "note");
  await change({ type: "settings", value: { ...updated.settings, share: true } });
  await j.browserEvent(grant);
  await assert.rejects(j.change({ ...note, revision: updated.revision, id: uuid() }), { status: 409 });
  assert.equal(a.requests.filter((r) => r.job).length, 1);
  assert.equal(a.sent.length, 0);
});

test("spoken drafts route within the requested channel, check one original chat and reject changes", async t=>{
  const {j,change}=await fixture(t);
  await change(attach);
  const s=await j.requestBrowser({grant});
  s.call="connected";
  s.settings={...s.settings,share:true,shareBrowser:true,readCodex:true,shareCodex:true};
  const thread=uuid(), call=uuid();
  s.config.destinations=[{project,thread,title}];
  const reads=[],writes=[];
  const h={get:()=>s,refresh:async()=>s,stage(){},browser:async(p,g)=>reads.push([p,g]),write:async c=>writes.push(c)};
  const ask=(channel,extra={})=>voiceTool("draft",{project:"Studio",destination:title,prompt:draft.prompt,channel,...extra},h,false,call);
  assert.equal((await ask(undefined)).destinations.length,2);
  assert.equal((await ask("agent")).destinations.length,0);
  assert((await ask("chatgpt",{approve:true})).error);
  assert.deepEqual(reads,[]);
  assert.deepEqual(writes,[]);
  await ask("codex");
  assert.equal(writes.pop().thread,thread);
  assert.deepEqual(reads,[]);
  assert.match((await ask("chatgpt")).state,/draft only/);
  assert.deepEqual(reads,[[project,grant]]);
  assert.deepEqual(writes.pop(),{...draft,originCall:call});
  h.browser=async()=>{s.browser=[{...s.browser[0],head:{...s.browser[0].head,reply:uuid()}}]};
  assert.match((await ask("chatgpt")).error,/changed/);
  h.browser=async()=>{s.browser[0].connected=false};
  assert((await ask("chatgpt")).error);
  assert.deepEqual(writes,[]);
});
