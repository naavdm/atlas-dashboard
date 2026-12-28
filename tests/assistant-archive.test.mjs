import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
const { reviewPages, numberedPage } = await moduleAt("src/assistant/archive.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { blank } = await moduleAt("src/assistant/contracts.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const project = uuid(),
  other = uuid(),
  workspace = uuid();
const call = {
  id: uuid(),
  revision: 20,
  coverage: "partial",
  startedAt: "2026-01-03T11:00:00+01:00",
  retainedLines: 4,
};
function part(line, text, fromChar = 0, toChar = Array.from(text).length) {
  const chars = Array.from(text);
  return {
    line,
    role: line % 2 ? "assistant" : "user",
    delta: chars.slice(fromChar, toChar).join(""),
    startMs: 1500 * line,
    endMs: 1500 * line + 1200,
    fromChar,
    toChar,
    totalChars: chars.length,
  };
}
const page = (...lines) => ({
  call: { ...call, recordedThroughMs: 9000 },
  source: "private-atlas-call-history",
  historicalDialogueOnly: true,
  lines,
  nextCursor: "private-cursor",
  sourceUrl: "https://example.invalid/history",
});
const a = "We chose the 🌐 overview.",
  b = "Agreed. Add a timeline.",
  c = "Exclude from import";
const pages = [page(part(0, a, 5), part(1, b), part(2, c)), page(part(0, a, 0, 9))];
const parsed = reviewPages(pages);
const command = {
  type: "archiveCall",
  project,
  name: "Studio",
  review: { call: parsed.call, lines: parsed.lines.slice(0, 2) },
};
const source = async () =>
  briefing(
    {
      items: [],
      projects: [project, other].map((id, i) => ({
        id,
        name: i ? "Other" : "Studio",
        milestones: [],
        target: null,
        release: "Beta",
      })),
    },
    [],
    { sources: [] },
  );
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "atlas-archive-"));
  const file = join(root, "assistant.json");
  const cfg = providerConfig(workspace, false, {
    ATLAS_ASSISTANT_WORKSPACE: workspace,
    WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture-only",
  });
  const recorded = uuid(),
    live = "More recent conversation";
  const book = blank();
  Object.assign(book.settings, { share: true, saveCalls: true, shareMemory: true, voice: true });
  book.lines.push({ id: uuid(), kind: "user", text: live, project, call: recorded, at: Date.now() - 40000 });
  await writeFile(file, JSON.stringify(book), { mode: 0o600 });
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
  const change = async (cmd) =>
    j.change({ id: uuid(), revision: (await j.snapshot()).revision, command: cmd });
  const start = async (resume, topic = project) => {
    const id = uuid();
    await j.call({
      type: "start",
      id,
      revision: (await j.snapshot()).revision,
      offer: "v=0",
      driving: false,
      project: topic,
      resume,
    });
    return id;
  };
  const disk = async () => JSON.parse(await readFile(file, "utf8"));
  t.after(async () => {
    await j.lease.stop();
    await rm(root, { force: true, recursive: true });
  });
  return { j, make, disk, change, calls, start, live, recorded };
}
test("Unicode pieces join in original order with overlap and repeated pages, incomplete words stay out", () => {
  const view = reviewPages([...pages].reverse().concat(pages));
  assert.deepEqual(
    view.lines.map((l) => l.delta),
    [a, b, c],
  );
  assert.equal(view.missing, 1);
  assert.equal(view.incomplete, 0);
  assert.equal(reviewPages([pages[0]]).incomplete, 1);
  assert.deepEqual(
    reviewPages([pages[0]]).lines.map((l) => l.delta),
    [b, c],
  );
  assert(numberedPage(pages[0]));
  assert(!numberedPage({ call: { id: uuid() }, lines: [{ role: "user", delta: a }] }));
  assert(!JSON.stringify(view).includes("private-cursor"));
});
test("Reject conflicting calls, timestamps, offsets, revisions, roles and mixed source pages", () => {
  for (const bad of [
    { call: { ...call, id: uuid() } },
    { call: { ...call, revision: 21 } },
    { call: { ...call, retainedLines: 5 } },
    { historicalDialogueOnly: false },
    { source: "shared" },
  ]) {
    assert.throws(() => reviewPages([pages[0], { ...pages[1], ...bad }]));
  }
  for (const change of [
    { role: "assistant" },
    { role: "tool" },
    { line: 4 },
    { endMs: 4500 },
    { fromChar: -1 },
    { totalChars: 99 },
    { delta: "1".repeat(9) },
  ])
    assert.throws(() => reviewPages([pages[0], page({ ...pages[1].lines[0], ...change })]));
});
test("Sensitive words split over pages are screened after joining", () => {
  for (const word of ["api_key=TESTTESTTEST", "<think>private</think>", "<analysis>private</analysis>"]) {
    const view = reviewPages([page(part(0, word, 0, 4)), page(part(0, word, 4), part(1, b))]);
    assert.equal(view.excluded, 1);
    assert.equal(view.lines.length, 1);
    assert(!JSON.stringify(view).includes(word));
  }
});
test("Only selected entries are saved across restarts without IDs, source, date drift or duplicate work", async (t) => {
  const { j, make, change, disk, live, calls } = await fixture(t);
  const before = await j.snapshot();
  await change(command);
  await change(command);
  const actual = await disk();
  assert.equal(actual.lines.length, 3);
  assert.equal(actual.jobs.length, 0);
  assert.equal(calls.length, 0);
  for (const marker of [call.id, "example.invalid", "private-cursor", c])
    assert(!JSON.stringify(actual).includes(marker));
  const reloaded = make();
  const s = await reloaded.snapshot();
  assert.equal(s.lastSpeech, before.lastSpeech);
  assert.deepEqual(s.lines, before.lines);
  const here = await reloaded.sessions({ project });
  assert.equal(here.items.length, 1);
  assert.equal(here.items[0].words[0].text, live);
  const imported = await reloaded.sessions({ project, imported: true });
  assert.equal(imported.items.length, 1);
  const item = imported.items[0];
  assert.equal(item.at, Date.parse(call.startedAt) + 1500);
  assert.deepEqual(item.words, [
    { role: "user", text: a },
    { role: "atlas", text: b },
  ]);
  assert.deepEqual(item.imported, { available: 4, coverage: "partial" });
  assert.equal((await j.sessions({ project: other, imported: true })).items.length, 0);
  const hit = await j.find({ category: "calls", query: "overview", project });
  assert.equal(hit.total, 1);
  assert.deepEqual(
    (await j.find({ category: "all", query: "", project, around: item.anchor })).lines.map((l) => l.text),
    [a, b],
  );
});
test("Repeated subsets merge in source order. Conflicts reject the entire selection", async (t) => {
  const { change, disk, j } = await fixture(t);
  const save = (lines, header = command.review.call) =>
    change({ ...command, review: { call: header, lines } });
  const [early, later] = command.review.lines;
  await save([later]);
  const original = await disk();
  for (const bad of [
    [early, { ...later, delta: "Changed" }],
    [early, early],
    [later, early],
    [early, { ...later, role: "user" }],
    [{ ...early, delta: "<analysis>private" }],
    [{ ...early, delta: "api_key=TESTTESTTEST" }],
  ])
    await assert.rejects(save(bad));
  await assert.rejects(save([early], { ...call, revision: 21 }), { status: 409 });
  await assert.rejects(save([early], { ...call, startedAt: "2100-01-01T00:00:00Z", id: uuid() }));
  await assert.rejects(change({ ...command, name: "Other" }));
  assert.deepEqual(await disk(), original);
  await save([early]);
  assert.deepEqual(
    (await j.sessions({ project, imported: true })).items[0].words.map((w) => w.text),
    [a, b],
  );
});
test("Imported dialogue stays out of current chat, last-call and voice lookup, with explicit scoped continuation only", async (t) => {
  const { j, calls, change, start, live } = await fixture(t);
  await change(command);
  const id = await start();
  assert(!JSON.stringify(calls).includes("overview."));
  const recalled = await j.call({ type: "recall", project, id });
  assert.equal(recalled.lines[0].text, live);
  assert.deepEqual(
    (await j.call({ type: "memory", id, request: { project, category: "calls", query: "overview" } }))
      .matches,
    [],
  );
  await j.call({ type: "end", id });
  const imported = await j.sessions({ project, imported: true });
  const choice = { revision: imported.revision, anchor: imported.items[0].anchor };
  await assert.rejects(start(choice, other), { status: 409 });
  const second = await start(choice);
  const json = JSON.parse(calls.at(-1).session.input[0].content[0].text.split("\n").slice(1).join("\n"));
  assert.equal(json.selectedCall.partial, true);
  assert.match(json.selectedCall.source, /unverified/);
  assert.deepEqual(json.selectedCall.excerpts, imported.items[0].words);
  assert(!JSON.stringify(json).includes(call.id));
  assert(!JSON.stringify(json).includes(c));
  await j.call({ type: "end", id: second });
  await change({ type: "forget", line: choice.anchor });
  await assert.rejects(start(choice));
  assert.equal((await j.sessions({ project, imported: true })).items[0].count, 1);
  assert.equal(calls.length, 2);
});
test("Paired devices cannot import even with work and model permissions, and history sharing off blocks voice", async (t) => {
  const { change, j, start, calls } = await fixture(t);
  const access = { id: uuid(), models: true, work: true, check() {} };
  await assert.rejects(
    deviceAction({ owns: () => false }, j, access, true, "", { id: uuid(), revision: 0, command }),
  );
  const s = await change(command);
  await change({ type: "settings", value: { ...s.settings, shareMemory: false } });
  const page = await j.sessions({ project, imported: true });
  await assert.rejects(start({ revision: page.revision, anchor: page.items[0].anchor }));
  assert.equal(calls.length, 0);
});
test("Pages of imported calls use the original dates, with a stale anchor rejected after forgetting", async (t) => {
  const { j, change } = await fixture(t);
  for (let i = 11; i >= 1; i--) {
    await change({
      ...command,
      review: {
        ...command.review,
        call: {
          ...call,
          id: uuid(),
          startedAt: new Date(Date.parse(call.startedAt) + i * 86400000).toISOString(),
        },
      },
    });
  }
  const first = await j.sessions({ project, imported: true });
  assert.equal(first.items.length, 8);
  assert(first.items[0].at > first.items[1].at);
  const second = await j.sessions({ project, imported: true, before: first.before });
  assert.equal(second.items.length, 3);
  assert(first.items.at(-1).at > second.items[0].at);
  await change({ type: "forget", line: first.before });
  await assert.rejects(j.sessions({ project, imported: true, before: first.before }));
});
