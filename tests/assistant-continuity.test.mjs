import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const { blank } = await moduleAt("src/assistant/contracts.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { savedCalls } = await moduleAt("src/assistant/conversations.ts");
const workspace = uuid(),
  project = uuid(),
  other = uuid(),
  past = uuid(),
  active = uuid();
const source = async () =>
  briefing(
    {
      items: [],
      projects: [project, other].map((id, i) => ({
        name: i ? "Other" : "Studio",
        id,
        target: null,
        milestones: [],
        release: "Beta",
      })),
    },
    [],
    { sources: [] },
  );
function row(kind, text, more = {}) {
  return { kind, id: uuid(), at: Date.now(), text, project, ...more };
}

async function fixture(t, shareMemory = true) {
  const root = await mkdtemp(join(tmpdir(), "atlas-find-"));
  const cfg = providerConfig(workspace, false, {
    ATLAS_ASSISTANT_WORKSPACE: workspace,
    WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture-only",
  });
  const file = join(root, "assistant.json");
  const b = blank();
  Object.assign(b.settings, { voice: true, share: true, saveCalls: true, shareMemory });
  const seed = row("decision", "Keep the café checkout mobile-first");
  b.lines.push(
    row("note", "Review screens"),
    seed,
    row("user", "Other café mobile project", { project: other }),
    row("user", "Try mobile at the cafe", { call: past }),
    row("atlas", "Secret mobile cafe response", { call: past }),
    row("note", "Unassigned mobile cafe", { project: "" }),
  );
  for (let n = 0; n < 261; n++) b.lines.push(row("note", "Other discussion " + n));
  await writeFile(file, JSON.stringify(b), { mode: 0o600 });
  const calls = [];
  const make = () =>
    new Journal(root, source, cfg, async (url, o) => {
      if (url.endsWith("/hangup")) return new Response(null, { status: 204 });
      calls.push(JSON.parse(o.body));
      return Response.json({
        session: { id: "example", model: "gpt-live-1.1" },
        transport: { type: "webrtc", sdp: "v=0 answer" },
      });
    });
  const j = make();
  const start = () =>
    j.call({ type: "start", id: active, revision: 0, driving: true, project, offer: "v=0 offer" });

  t.after(async () => {
    await j.call({ type: "end", id: active });
    await rm(root, { recursive: true, force: true });
  });
  return { j, make, file, seed, start, calls };
}
const words = (text, more = {}) => ({ id: uuid(), role: "user", text, project, ...more });
const close = (j, tail, id = active) => j.call({ type: "end", id, tail });
test("hangup accepts the unsaved tail once, omitting invalid entries without delaying the provider", async (t) => {
  const { j, start } = await fixture(t);
  await start();
  const first = words("First phrase"),
    last = words("Final phrase");
  const { id, ...rest } = first;
  await j.change({ id, revision: 0, command: { type: "transcript", call: active, ...rest } });
  assert(!(await j.sessions({ project })).items.some((r) => r.anchor === id));
  const result = await close(j, [
    first,
    last,
    words("api_key=TESTTESTTEST"),
    words("Private in deleted project", { project: uuid() }),
    words("<analysis>hidden"),
  ]);
  assert.equal(result.ended, true);
  assert.equal(result.saved, false);
  const state = await j.snapshot();
  assert.equal(state.usage.calls, 1);
  assert.deepEqual(
    state.lines.filter((l) => l.call === active).map((l) => l.text),
    ["First phrase", "Final phrase"],
  );
  const page = await j.sessions({ project });
  assert.equal(page.items[0].count, 2);
  assert.equal(page.items[0].anchor, last.id);
  await close(j, [words("late")]);
  assert.equal((await j.snapshot()).revision, state.revision);
});
test("a stale or foreign hangup cannot inject text or interrupt the active call", async (t) => {
  const { j, start } = await fixture(t);
  await start();
  await close(j, [words("Forged transcript")], uuid());
  assert.equal((await j.snapshot()).call, "connected");
  await close(j, [words("Forged transcript")].concat(Array.from({ length: 8 }, () => words("overflow"))));
  const s = await j.snapshot();
  assert.equal(s.call, "");
  assert.equal(s.usage.calls, 1);
  assert.equal(s.lines.filter((l) => l.call === active).length, 0);
});
test("server rejects transcript data when saving is off, including valid-looking closing payloads", async (t) => {
  const { j, file, start } = await fixture(t);
  const b = JSON.parse(await readFile(file));
  b.settings.saveCalls = false;
  await writeFile(file, JSON.stringify(b));
  await start();
  const result = await close(j, [words("Never retained")]);
  assert.equal(result.ended, true);
  assert.equal(result.saved, false);
  assert(!String(await readFile(file)).includes("Never retained"));
});
test("an explicitly selected call crosses restart as bounded, project-only reference material", async (t) => {
  const { j, make, file, calls } = await fixture(t);
  const b = JSON.parse(await readFile(file));
  const earlier = uuid();
  const lines = Array.from({ length: 9 }, (_, i) =>
    row(i % 2 ? "atlas" : "user", i === 8 ? "Final sentence " + "a".repeat(1500) : "Position " + i, {
      call: earlier,
    }),
  );
  b.lines.unshift(
    ...lines,
    row("user", "Other project confidential", { call: earlier, project: other }),
    row("decision", "Visual approval pending", { originCall: earlier }),
    row("visual", "Navigation", {
      originCall: earlier,
      frame: { asset: uuid(), zoom: 2, x: 15, y: 17, marks: [] },
    }),
  );
  await writeFile(file, JSON.stringify(b));
  const page = await j.sessions({ project });
  const selected = page.items.find((r) => r.anchor === lines.at(-1).id);
  assert.equal(selected.words.length, 6);
  assert.equal(selected.words.at(-1).text.length, 320);
  assert.equal(selected.partial, true);
  assert.equal(selected.count, 9);
  assert.equal(selected.decision, "Visual approval pending");
  assert.equal(selected.visual.frame.zoom, 2);
  assert(!JSON.stringify(page).includes("confidential"));
  const resume = { anchor: selected.anchor, revision: page.revision };
  const second = make();
  const start = (project, id = active) =>
    second.call({ type: "start", project, resume, id, revision: 0, driving: true, offer: "v=0 offer" });
  await assert.rejects(start(other), { status: 409 });
  await assert.rejects(start(""), { status: 409 });
  await assert.rejects(start(project, earlier), { status: 409 });
  assert.equal(calls.length, 0);
  await start(project);
  const brief = JSON.parse(calls[0].session.input[0].content[0].text.split("\n").slice(1).join("\n"));
  assert.deepEqual(brief.selectedCall.excerpts, selected.words);
  assert(!brief.recent);
  assert(!JSON.stringify(brief).includes("confidential"));
  assert(!JSON.stringify(brief).includes("Position 0"));
  assert(!JSON.stringify(brief).includes(earlier));
  assert(!JSON.stringify(brief).includes("Navigation"));
  await second.call({ type: "end", id: active });
});
test("removing a saved line invalidates the prepared call, including after a refresh", async (t) => {
  const { j, calls } = await fixture(t);
  const { items, revision } = await j.sessions({ project });
  const resume = { anchor: items[0].anchor, revision };
  await j.change({ revision, id: uuid(), command: { type: "forget", line: resume.anchor } });
  const start = () =>
    j.call({ type: "start", project, resume, id: active, revision: 1, driving: false, offer: "v=0 offer" });
  await assert.rejects(start(), { status: 409 });
  resume.revision++;
  await assert.rejects(start(), { status: 409 });
  assert.equal(calls.length, 0);
  assert(!(await j.sessions({ project })).items.some((r) => r.anchor === resume.anchor));
});
test("cannot send a chosen conversation without the separate history permission", async (t) => {
  const { j, calls } = await fixture(t, false);
  const page = await j.sessions({ project });
  assert(page.items.length);
  await assert.rejects(
    j.call({
      type: "start",
      project,
      resume: { anchor: page.items[0].anchor, revision: 0 },
      id: active,
      revision: 0,
      driving: false,
      offer: "v=0 offer",
    }),
    { status: 409 },
  );
  assert.equal(calls.length, 0);
});
test("call pages are stable, isolated from other projects and derived from current journal order", () => {
  const b = blank(),
    ids = new Set();
  for (let i = 0; i < 34; i++) {
    const call = uuid(),
      l = row("user", "test" + i, { call, at: 1 });
    b.lines.push(l, row("user", "Another project", { call, project: other }));
    ids.add(l.id);
  }
  let before,
    count = 0;
  do {
    const result = savedCalls(b, { project, before }, () => false);
    assert(result.items.length <= 8);
    for (const item of result.items) {
      assert(ids.delete(item.anchor));
      count++;
    }
    before = result.before;
  } while (before);
  assert.equal(count, 34);
  assert.equal(
    savedCalls(b, { project, before: uuid() }, () => false),
    undefined,
  );
  assert.equal(savedCalls(b, { project: "" }, () => true).items.length, 0);
});
test("paired history needs no paid access and unprivileged devices cannot resume or label other calls", async (t) => {
  const { j } = await fixture(t);
  const access = { id: uuid(), models: false, work: true, check() {} };
  const device = (path, data) => deviceAction({ owns: () => false }, j, access, true, path, data);
  const page = await device("/history/calls", { project });
  assert.equal(page.items.length, 1);
  await assert.rejects(
    device("/call", {
      type: "start",
      project,
      id: active,
      offer: "v=0 test",
      driving: false,
      revision: 0,
      resume: { anchor: page.items[0].anchor, revision: 0 },
    }),
    { status: 403 },
  );
  await assert.rejects(
    device("", {
      id: uuid(),
      revision: 0,
      command: { type: "remember", kind: "decision", originCall: active, text: "Fake decision", project },
    }),
    { status: 403 },
  );
});
test("project briefing switches focus even without Codex access", async (t) => {
  const { j } = await fixture(t);
  const s = { ...(await j.snapshot()), call: "connected" };
  let focused;
  await voiceTool(
    "brief",
    { project: "Other" },
    {
      get: () => s,
      refresh: async () => s,
      stage: (key) => {
        focused = key;
      },
    },
    false,
    active,
  );
  assert.equal(focused, other);
});
