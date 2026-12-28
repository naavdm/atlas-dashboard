import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm, rename, readFile, writeFile } from "node:fs/promises";
import samples from "../quality/assistant-codex-sample.cjs";
import projection from "../quality/assistant-history.cjs";
import { moduleAt } from "./modules.mjs";
const { CodexFeed, desktopHead, deliveredTurn } = await moduleAt("src/assistant/codex.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig, readProviders } = await moduleAt("src/assistant/providers.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { blank } = await moduleAt("src/assistant/contracts.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");

async function setup(t, custom) {
  const home = await mkdtemp(join(tmpdir(), "atlas-desktop-"));
  const journals = [];
  t.after(async () => {
    for (const j of journals) for (const c of j.running.values()) c.abort();
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  });
  const project = uuid(),
    workspace = uuid();
  const { link, dir, log } = await samples.sample(home, project);
  const record = projection.history(dir, link.thread);
  const base = record(1);
  const topic = { name: "Studio", id: project, milestones: [], target: null, release: "Beta" };
  const source = async () => briefing({ items: [], projects: [topic] }, [], { sources: [] });
  const env = {
    ATLAS_ASSISTANT_WORKSPACE: workspace,
    ATLAS_ASSISTANT_CODEX: JSON.stringify([link]),
    ATLAS_ASSISTANT_CODEX_QUEUE: JSON.stringify([link.thread]),
  };
  const cfg = providerConfig(workspace, false, env, true);
  const calls = [],
    queue = uuid();
  const adapter = {
    use: async (h, l, j, action) => {
      calls.push(action);
      if (custom) return custom(action, queue);
      return action === "stop" ? { state: "removed" } : { state: "queued", id: queue };
    },
    open: async () => {
      calls.push("open");
    },
  };
  const create = () => {
    const j = new Journal(home, source, cfg, () => assert.fail("no external calls"), home, adapter);
    journals.push(j);
    return j;
  };
  const j = create();
  const change = async (command, id = uuid()) =>
    j.change({ id, revision: (await j.snapshot()).revision, command });
  const enable = () =>
    change({
      type: "settings",
      value: { ...blank().settings, readCodex: true, share: true, shareCodex: true },
    });
  const draft = { type: "draft", project, thread: link.thread, prompt: "Review design", minutes: 30 };
  const work = (job, action = "approve") => ({ type: "work", action, id: job.id, digest: job.digest });
  return {
    home,
    project,
    workspace,
    dir,
    link,
    record,
    base,
    log,
    env,
    cfg,
    j,
    create,
    calls,
    change,
    enable,
    draft,
    work,
    queue,
    topic,
  };
}
async function wait(j, status) {
  let job;
  for (let n = 0; n < 150; n++) {
    job = (await j.snapshot()).jobs[0];
    if (job?.status === status) return job;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail("Expected " + status + " got " + job?.status);
}
test("compressed history uses only the attributable final turn, excludes raw tools, reasoning and secrets", async (t) => {
  const { home, project, link, record, base, log } = await setup(t);
  await rename(log, log + ".zst");
  const feed = new CodexFeed(home, [link]);
  const read = async () => (await feed.check([project]))[0];
  assert.equal((await read()).turn, base);
  record(2, { status: "inProgress" });
  assert.equal((await read()).state, "unconfirmed");
  await assert.rejects(desktopHead(home, link));
  record(3, { answer: "password = TEST_ONLY_PRIVATE_VALUE" });
  assert.equal((await read()).state, "withheld");
  record(4, { phase: "commentary" });
  assert.equal((await read()).state, "unconfirmed");
  record(5, { answer: "Ready for review" });
  const evidence = await read();
  assert.equal(evidence.output, "Ready for review");
  assert.deepEqual(evidence.tools, ["Command · recorded"]);
  assert.doesNotMatch(JSON.stringify(evidence), /private|reasoning/i);
});
test("match original delivery across newer replies and reject foreign, changed and ambiguous messages", async (t) => {
  const { home, link, record, base, draft } = await setup(t);
  const client = uuid();
  const lookup = (id = client, prompt = draft.prompt, known) =>
    deliveredTurn(home, link, id, prompt, base, known);
  const match = record(2, { client, answer: "The correct result." });
  for (let n = 3; n <= 21; n++) record(n);
  assert.equal((await lookup()).evidence.output, "The correct result.");
  assert.equal((await lookup(client, draft.prompt, match)).turn, match);
  assert.equal(await lookup(uuid()), undefined);
  await assert.rejects(lookup(client, "Changed prompt"));
  await assert.rejects(lookup(client, draft.prompt, base));
  record(2, { client });
  await assert.rejects(lookup());
});
test("only operator-enabled, explicitly registered destinations are available in the correct workspace", async (t) => {
  const { workspace, env, home, link, cfg } = await setup(t);
  assert.equal(cfg.destinations.size, 1);
  assert(!JSON.stringify(cfg.config).includes(home));
  for (const config of [
    providerConfig(workspace, true, env, true),
    providerConfig(uuid(), false, env, true),
    providerConfig(workspace, false, env, false),
    providerConfig(
      workspace,
      false,
      { ...env, ATLAS_ASSISTANT_CODEX_QUEUE: JSON.stringify([link.thread, uuid()]) },
      true,
    ),
  ])
    assert.equal(config.destinations.size, 0);
  const file = join(home, "assistant-providers.json");
  await writeFile(file, JSON.stringify({ ...env, ATLAS_ASSISTANT_CODEX_QUEUE: [link.thread] }), {
    mode: 0o600,
  });
  assert.equal(providerConfig(workspace, false, await readProviders(home, false), true).destinations.size, 1);
});
test("voice selects by exact title, resolves ambiguity before drafting, cannot grant permission", async (t) => {
  const { j, link, draft, change, enable, calls } = await setup(t);
  await assert.rejects(change(draft));
  await enable();
  let s = await j.snapshot();
  const hooks = {
    get: () => s,
    refresh: async () => ({ ...s, call: "connected" }),
    stage: () => {},
    write: change,
  };
  const params = { project: "Studio", prompt: draft.prompt };
  s.config.destinations.push({ ...link, title: "Launch", thread: uuid() });
  assert.equal((await voiceTool("draft", params, hooks, true)).destinations.length, 2);
  assert.equal((await j.snapshot()).jobs.length, 0);
  s.settings.shareCodex = false;
  assert.equal((await voiceTool("draft", params, hooks, true)).destinations.length, 0);
  s.settings.shareCodex = true;
  assert.equal(
    (await voiceTool("draft", { ...params, destination: link.title }, hooks, true)).agent,
    link.title,
  );
  const [job] = (await j.snapshot()).jobs;
  assert.equal(job.codex.thread, link.thread);
  assert.equal(job.status, "draft");
  await assert.rejects(voiceTool("approve", params, hooks, false));
  assert.deepEqual(calls, []);
});
test("approval persists before queue, deduplicates, follows the exact turn by event during conversation", async (t) => {
  const { j, record, draft, change, work, calls, enable, queue } = await setup(t);
  await enable();
  for (const bad of [
    { thread: uuid() },
    { thread: undefined },
    { prompt: "/start" },
    { prompt: "!run" },
    { prompt: "Hello\u202edifferent" },
  ])
    await assert.rejects(change({ ...draft, ...bad }));
  const [job] = (await change(draft)).jobs;
  await assert.rejects(change(draft));
  await assert.rejects(change({ ...work(job), digest: "wrong" }));
  assert.deepEqual(calls, []);
  const id = uuid();
  await change(work(job), id);
  await change(work(job), id);
  const q = await wait(j, "queued");
  assert.equal(q.codex.queueId, queue);
  assert.equal(q.deadline, undefined);
  await change({ type: "say", project: draft.project, text: "What next?" });
  const data = { client: job.id, prompt: job.prompt };
  record(2, { answer: "Another chat message" });
  const turn = record(3, { ...data, status: "inProgress" });
  const running = await wait(j, "running");
  assert.equal(running.codex.turn, turn);
  assert.match(running.events.join(" "), /Command/);
  await assert.rejects(change(work(job, "stop")));
  record(3, { ...data, turn, answer: "Review desktop result" });
  record(4, { answer: "Latest unrelated result" });
  const final = await wait(j, "completed");
  assert.equal(final.output, "Review desktop result");
  assert.doesNotMatch(JSON.stringify(final), /private|reasoning|unrelated/i);
  assert.deepEqual(calls, ["approve", "open"]);
  await assert.rejects(change(draft));
});
test("pending cancellation is scoped to the exact receipt, without new dispatch", async (t) => {
  const { j, change, enable, work, draft, calls } = await setup(t);
  await enable();
  const [job] = (await change(draft)).jobs;
  await change(work(job));
  await wait(j, "queued");
  await change(work(job, "stop"));
  await wait(j, "cancelled");
  assert.deepEqual(calls, ["approve", "open", "stop"]);
});
test("a stale chat checkpoint blocks sending even after owner approval", async (t) => {
  const { j, record, change, enable, work, draft, calls } = await setup(t);
  await enable();
  const [job] = (await change(draft)).jobs;
  record(2);
  await change(work(job));
  await wait(j, "blocked");
  assert.deepEqual(calls, []);
});
test("lost acknowledgement survives restart without replaying or waking the app", async (t) => {
  const { j, record, change, enable, work, draft, calls, create, home } = await setup(t, (action, id) => {
    if (action === "approve") throw Error("Lost response");
    return { state: "queued", id };
  });
  await enable();
  const [job] = (await change(draft)).jobs;
  await change(work(job));
  await wait(j, "uncertain");
  assert.equal(JSON.parse(await readFile(join(home, "assistant.json"))).jobs[0].status, "uncertain");
  j.running.get(job.id)?.abort();
  const recovered = create();
  await wait(recovered, "queued");
  record(2, { client: job.id });
  await wait(recovered, "completed");
  assert.deepEqual(calls, ["approve", "check"]);
});
test("revoking local checks suspends reads and restoring them follows only the existing receipt", async (t) => {
  const { j, record, change, enable, work, draft, calls } = await setup(t);
  await enable();
  const [job] = (await change(draft)).jobs;
  await change(work(job));
  await wait(j, "queued");
  await change({ type: "settings", value: blank().settings });
  record(2, { client: job.id });
  await assert.rejects(change(work(job, "check")));
  await new Promise((resolve) => setTimeout(resolve, 460));
  assert.equal((await j.snapshot()).jobs[0].status, "queued");
  await enable();
  await wait(j, "completed");
  assert.deepEqual(calls, ["approve", "open"]);
});
test("a missing grant can be closed locally without implying cancellation or permitting replay", async (t) => {
  const { j, change, enable, work, draft, calls } = await setup(t);
  await enable();
  const [job] = (await change(draft)).jobs;
  await change(work(job));
  await wait(j, "queued");
  await change({ type: "settings", value: blank().settings });
  const command = { type: "untrack", digest: job.digest, id: job.id };
  await assert.rejects(change(command));
  await change({ ...command, acknowledge: true });
  await enable();
  const result = await wait(j, "untracked");
  assert.match(result.events.at(-1), /outcome unknown/);
  await assert.rejects(change(draft));
  assert.deepEqual(calls, ["approve", "open"]);
});
test("changed desktop identity at approval prevents the adapter from even opening", async (t) => {
  const { j, change, enable, work, draft, calls, dir } = await setup(t);
  await enable();
  const [job] = (await change(draft)).jobs;
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "state_5.sqlite"));
  db.exec("UPDATE threads SET name='A new title'");
  db.close();
  await change(work(job));
  await wait(j, "blocked");
  assert.deepEqual(calls, []);
});
test("an uncertain dispatch with no receipt can still reconcile if the desktop saves the exact reply", async (t) => {
  const { j, record, change, enable, work, draft, calls } = await setup(t, () => {
    throw Error("Lost response");
  });
  await enable();
  const [job] = (await change(draft)).jobs;
  await change(work(job));
  await wait(j, "uncertain");
  record(2, { client: job.id, answer: "password = TEST_ONLY_PRIVATE_VALUE" });
  const result = await wait(j, "completed");
  assert.equal(result.output, undefined);
  assert.match(result.events.at(-1), /withheld/);
  assert.deepEqual(calls, ["approve"]);
});
test("a concurrent conversation cannot prevent cancellation of the exact pending queue receipt or permit stale approvals", async (t) => {
  const { j, queue, project, change, work, enable, draft, calls } = await setup(t);
  await enable();
  const [job] = (await change(draft)).jobs;
  const beforeApproval = (await j.snapshot()).revision;
  const note = (text) => change({ type: "remember", kind: "note", project, text });
  await note("Before approval");
  const apply = (revision, command, id = uuid()) => j.change({ id, revision, command });
  await assert.rejects(apply(beforeApproval, work(job)), { status: 409 });
  await assert.rejects(change({ ...work(job), queueId: queue }), { status: 409 });
  assert.deepEqual(calls, []);
  await change(work(job));
  await wait(j, "queued");
  const previous = (await j.snapshot()).revision;
  await note("Conversation continued");
  const cancellation = { ...work(job, "stop"), queueId: queue };
  await assert.rejects(apply(previous, work(job, "stop")), { status: 409 });
  await assert.rejects(apply(previous, { ...cancellation, queueId: uuid() }), { status: 409 });
  await assert.rejects(apply(previous, { ...cancellation, id: uuid() }), { status: 409 });
  await assert.rejects(apply(previous, { ...cancellation, digest: "0".repeat(64) }), { status: 409 });
  await assert.rejects(apply(previous + 99, cancellation), { status: 409 });
  await assert.rejects(change({ ...cancellation, action: "check" }), { status: 409 });
  assert.deepEqual(calls, ["approve", "open"]);
  const requestId = uuid();
  await apply(previous, cancellation, requestId);
  await wait(j, "cancelled");
  await apply(previous, cancellation, requestId);
  await assert.rejects(apply(previous, cancellation), { status: 409 });
  assert.deepEqual(calls, ["approve", "open", "stop"]);
  assert.equal((await j.snapshot()).lines.at(-1).text, "Conversation continued");
});

test("linked Codex checkpoints can only continue the reviewed saved turn", async (t) => {
  const { j, record, change, enable, work, draft, calls } = await setup(t);
  await enable();
  const [job] = (await change(draft)).jobs;
  await change(work(job));
  await wait(j, "queued");
  record(2, { client: job.id, prompt: job.prompt, answer: "Original desktop answer" });
  const done = await wait(j, "completed");
  await change({ type: "review", id: job.id, outcome: "follow_up", note: "Review small devices" });
  const next = { ...draft, previous: job.id, prompt: "Check labels on phones" };
  await assert.rejects(change({ ...next, thread: uuid() }), { status: 409 });
  const pending = (await change(next)).jobs[1];
  assert.equal(pending.codex.base, done.codex.turn);
  assert.equal(pending.previous, job.id);
  await change(work(pending, "pause"));
  await assert.rejects(change(work(pending)), { status: 409 });
  await change(work(pending, "discard"));
  record(3, { answer: "Newer desktop turn" });
  await assert.rejects(change(next), { status: 409 });
  assert.deepEqual(calls, ["approve", "open"]);
});
