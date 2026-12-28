import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { providerConfig, liveRequest } = await moduleAt("src/assistant/providers.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const { blank, freshFrame } = await moduleAt("src/assistant/contracts.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { localHistory, callMemory } = await moduleAt("src/assistant/memory.ts");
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
const query = { project, category: "all", query: "cafe mobile" };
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
  const start = async () => {
    await j.call({ type: "start", id: active, revision: 0, driving: true, project, offer: "v=0 offer" });
    // Current-call words can only arrive after a fresh call has started.
    await j.change({
      id: uuid(),
      revision: 0,
      command: { type: "transcript", call: active, role: "user", text: "Current cafe mobile", project },
    });
  };
  const find = (request = query, id = active) => j.call({ type: "memory", id, request });
  t.after(async () => {
    await j.call({ type: "end", id: active });
    await rm(root, { recursive: true, force: true });
  });
  return { j, make, file, seed, start, find, calls };
}
test("history searches all pages, scopes nearby context, and leaves no copy after forget", async (t) => {
  const { j, make, file, seed, calls } = await fixture(t);
  const original = await readFile(file);
  assert(!(await j.snapshot()).lines.some((l) => l.id === seed.id));
  const request = { ...query, category: "decisions" };
  const match = await j.find(request);
  assert.deepEqual(match.lines, [seed]);
  assert.equal((await j.find({ ...request, project: other })).total, 0);
  const nearby = await j.find({ ...request, around: seed.id });
  assert(nearby.lines.every((l) => l.project === project));
  assert(nearby.lines.some((l) => l.text === "Review screens"));
  assert.deepEqual(await readFile(file), original);
  await j.change({ id: uuid(), revision: 0, command: { type: "forget", line: seed.id } });
  assert.equal((await make().find(request)).total, 0);
  await assert.rejects(j.find({ ...request, around: seed.id }), { status: 409 });
  assert.equal(calls.length, 0);
});
test("local paging returns each match once and validates filters and cursors", async (t) => {
  const { j } = await fixture(t);
  const seen = [],
    q = { ...query, category: "notes", query: "discussion" };
  let page = await j.find(q);
  do {
    assert.equal(page.total, 261);
    assert(page.lines.length > 0 && page.lines.length <= 25);
    seen.push(...page.lines.map((l) => l.id));
    if (!page.earlier) break;
    page = await j.find({ ...q, before: page.lines[0].id });
  } while (seen.length < 300);
  assert.equal(new Set(seen).size, 261);
  assert.equal(seen.length, 261);
  await assert.rejects(j.find({ ...q, before: uuid() }), { status: 409 });
  for (const bad of [
    { query: "?" },
    { category: "drafts" },
    { query: "x".repeat(121) },
    { query: "<think>bad" },
    { query: "api_key=TESTTESTTEST" },
    { around: uuid(), before: uuid() },
    { extra: true },
  ])
    await assert.rejects(j.find({ ...q, ...bad }), { status: 400 });
});
test("local search finds visual pins, avoids matching other projects, and works at the entry limit", () => {
  const b = blank(),
    frame = { ...freshFrame(uuid()), marks: [{ label: "Café – mobile", x: 1, y: 2 }] };
  b.lines.push(row("visual", "Screens", { frame }));
  for (let i = 1; i < 20000; i++) b.lines.push(row("note", "Unrelated " + i));
  const r = localHistory(b, { ...query, query: "MOBILE   café", category: "visuals" });
  assert.equal(r.total, 1);
  assert.deepEqual(r.lines[0].frame, frame);
  assert.equal(callMemory(b, query, active).matches.length, 0);
});
test("voice lookup is separately opt-in, bound to the active call, and only returns saved owner evidence", async (t) => {
  const { j, find, start, calls } = await fixture(t);
  await assert.rejects(find(), { status: 409 });
  await start();
  assert(calls[0].session.delegation.responses.tools.some((t) => t.name === "find_memory"));
  const result = await find();
  assert.deepEqual(
    result.matches.map((r) => r.source),
    ["calls", "decisions"],
  );
  assert(result.matches.every((r) => Number.isFinite(Date.parse(r.savedAt))));
  assert.equal((await find({ ...query, project: "" })).matches[0].text, "Unassigned mobile cafe");
  assert.equal((await find({ ...query, category: "calls" })).matches.length, 1);
  assert.equal((await find({ ...query, query: "", category: "decisions" })).matches.length, 1);
  await assert.rejects(find({ ...query, query: "" }), { status: 400 });
  await assert.rejects(find(query, uuid()), { status: 409 });
  await assert.rejects(find({ ...query, project: uuid() }), { status: 409 });
  assert.equal(calls.length, 1);
  await j.call({ type: "end", id: active });
  await assert.rejects(find(), { status: 409 });
});
test("no voice memory tool or access without the saved preference", async (t) => {
  const { j, find, start, calls } = await fixture(t, false);
  await assert.rejects(
    j.change({
      id: uuid(),
      revision: 0,
      command: { type: "settings", value: { ...blank().settings, shareMemory: true } },
    }),
    { status: 400 },
  );
  await start();
  assert(!calls[0].session.delegation.responses.tools.some((t) => t.name === "find_memory"));
  await assert.rejects(find(), { status: 409 });
  assert.equal(liveRequest("v=0", "", false, false, true).session.delegation, undefined);
});
test("paired history search works locally, while voice search needs model access and the exact device", async (t) => {
  const { j, start } = await fixture(t);
  const user = { id: uuid(), models: false, check: () => {} };
  const registry = { owns: (call, device) => call === active && device === user.id };
  await start();
  const read = await deviceAction(registry, j, user, true, "/history/search", query);
  assert.equal(read.total, 4);
  const body = { type: "memory", request: query, id: active };
  const lookup = (a) => deviceAction(registry, j, a, true, "/call", body);
  await assert.rejects(lookup(user), { status: 403 });
  await assert.rejects(lookup({ ...user, models: true, id: uuid() }), { status: 403 });
  assert.equal((await lookup({ ...user, models: true })).matches.length, 2);
});
test("voice lookup rejects ambiguous routing, stays bounded and skips redactions and imported model speech", async (t) => {
  const { j, find, start } = await fixture(t);
  await start();
  const s = await j.snapshot(),
    access = { get: () => s, refresh: async () => s, find };
  const named = { ...query, project: "studio" };
  assert.equal((await voiceTool("find_memory", named, access, true)).matches.length, 2);
  for (const p of ["", 42, "missing"])
    assert((await voiceTool("find_memory", { ...named, project: p }, access, true)).error);
  s.brief.projects.push({ ...s.brief.projects[0], name: "Studio" });
  assert((await voiceTool("find_memory", named, access, true)).error);
  const b = blank();
  for (let i = 0; i < 6; i++) b.lines.push(row("decision", "x ".repeat(550) + "cafe mobile " + i));
  b.lines.push(
    row("note", "<analysis>cafe mobile"),
    row("import", "2026-01-02T18:00:00.000Z · Atlas · imported excerpt · mobile cafe"),
    row("note", "api_key=TESTTESTTEST cafe mobile"),
  );
  const result = callMemory(b, query, active);
  assert.equal(result.matches.length, 4);
  assert(result.more);
  assert(
    result.matches.every(
      (m) => m.text.length <= 320 && m.text.includes("cafe mobile") && m.source === "decisions",
    ),
  );
});
test("local chat shortcuts respect the current filter and require an exact unique project for switches", async () => {
  const { memoryIntent } = await moduleAt("src/assistant/memory.ts");
  const projects = [
    { key: project, name: "Studio" },
    { key: other, name: "Other" },
  ];
  assert.deepEqual(memoryIntent("What did we decide about checkout in Studio?", projects, other), {
    project,
    category: "decisions",
    query: "checkout",
  });
  assert.deepEqual(memoryIntent("Search history for confirmation", projects, other), {
    project: other,
    query: "confirmation",
    category: "all",
  });
  assert(memoryIntent("Find decisions about policy in Missing", projects, other).error);
  assert(memoryIntent("Search history for launch in Studio", [...projects, projects[0]], other).error);
  assert(memoryIntent("Search history for api_key=TESTTESTTEST", projects, other).error);
  assert.equal(memoryIntent("What did we decide?", projects, other), undefined);
});
