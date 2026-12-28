import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
const { prepareView, viewMessage, matchesView } = await moduleAt("src/assistant/live-views.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { freshFrame, frame } = await moduleAt("src/assistant/contracts.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { locate, passages, validPassage, excerpt, selectedText } = await moduleAt("src/assistant/passages.ts");
const { historyFile, protectHistory, readHistoryFile } = await moduleAt("src/assistant/history-file.ts");
const { localVisual } = await moduleAt("src/assistant/visual-search.ts");
const project = uuid(),
  other = uuid(),
  asset = uuid(),
  compare = uuid(),
  name = "Studio",
  at = Date.now();
const content =
  "Private start\nDelivery date provisional\n" +
  "Preparation\n".repeat(1800) +
  "Delivery date moved to Monday\nPrivate end";
const a = { project, kind: "document", id: asset, title: "Release", steps: [], content, at };
const b = { ...a, id: compare, content: "Delivery date moved to Friday\nNever share the next line" };
const view = {
  ...freshFrame(asset),
  compare,
  passage: locate(a, "delivery date", 1),
  comparePassage: locate(b, "delivery date"),
};
const records = [a, b];
const h = {
  format: "atlas-history/1",
  saved: at,
  topics: [{ project, name }],
  lines: [{ id: uuid(), at, project, kind: "decision", text: "Use Monday", frame: view }],
  images: [],
  visuals: records,
};
const snap = {
  call: "connected",
  brief: { projects: [{ name, key: project }] },
  config: { voice: true },
  settings: { voice: true, share: true },
  visuals: records,
};
const fixture = async (t) => {
  const path = await mkdtemp(join(tmpdir(), "atlas-passages-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const source = async () =>
    briefing(
      {
        items: [],
        projects: [project, other].map((id, i) => ({
          name: i ? "Other" : name,
          id,
          target: null,
          milestones: [],
          release: "Beta",
        })),
      },
      [],
      { sources: [] },
    );
  const journal = new Journal(path, source, providerConfig(uuid(), false, {}), async () => {
    throw Error("No provider expected");
  });
  const write = async (command) =>
    journal.change({ command, revision: (await journal.snapshot()).revision, id: uuid() });
  const doc = async (p, text) =>
    (
      await write({ type: "visual", kind: "document", project: p, title: "Release", content: text })
    ).visuals.at(-1);
  const x = await doc(project, "Other last call\nStudio    launch\nStudio launch next week.");
  const y = await doc(other, "Different workspace.");
  return { journal, write, x, y, doc };
};

test("literal phrases, punctuation, whitespace, Unicode, case and non-overlapping positions", () => {
  const text =
    "😊 A? [x] " + String.fromCharCode(36) + "9\n   Ö\nÉloi\na? [x] " + String.fromCharCode(36) + "9 Ö";
  const phrase = "a? [X] " + String.fromCharCode(36) + "9 ö";
  const found = passages(text, phrase);
  assert.equal(found.length, 2);
  assert.equal(found[0].start, 3);
  assert.equal(selectedText({ ...a, content: text }, found[0]).toLowerCase(), phrase.toLowerCase());
  assert.equal(found[1].end, text.length);
  for (const term of ["(.*)+", "\\w+", ".{2,}", "  ", "Z".repeat(121)])
    assert.deepEqual(passages(text, term), []);
  assert.equal(passages("aaaa", "aa").length, 2);
  assert.equal(passages("x".repeat(24000), "x").length, 24000);
});
test("no accidental first page on an explicit miss and no text projection for a non-document", () => {
  assert.equal(locate(b, "missing"), null);
  assert.equal(locate(b, " "), undefined);
  assert.equal(locate({ ...a, kind: "image" }, "moved"), undefined);
  assert.throws(() => prepareView(name, { ...view, comparePassage: null }, records, {}), /matching passage/);
  assert.throws(() => prepareView(name, { ...view, passage: null }, records, {}), /matching passage/);
  assert.throws(() => prepareView(name, { ...view, compare: undefined }, records, {}));
  assert.match(excerpt(a), /Private start/);
});
test("middle and end offsets are valid only on the correct kind and inside whole characters", () => {
  const item = { ...a, content: "x😊 y" };
  for (const part of [
    { start: -1, end: 1 },
    { start: 1, end: 2 },
    { start: 2, end: 3 },
    { start: 3, end: 4 },
    { start: 1, end: 7 },
    { start: 1.5, end: 3 },
    { start: 1, end: 1 },
  ])
    assert(!validPassage(item, part));
  assert(validPassage(item, { start: 1, end: 3 }));
  assert(!validPassage({ ...a, kind: "plan" }, view.passage));
  assert(!validPassage(undefined, null));
  assert(!frame.safeParse({ ...view, passage: { start: 0, end: 513 } }).success);
});
test("preview and actual call payload contain only the selected lines in A and B", () => {
  const prepared = prepareView(name, view, records, {});
  const payload = JSON.stringify(viewMessage(prepared, "Compare the dates", 60000));
  for (const word of ["Friday", "Monday", "Compare the dates", "untrusted"]) assert(payload.includes(word));
  for (const word of ["Private", "provisional", "Preparation", "Never share", project, asset, compare])
    assert(!payload.includes(word));
  assert(matchesView(prepared, snap));
  assert(
    !matchesView(prepared, {
      ...snap,
      visuals: [{ ...a, content: a.content.replace("Monday", "Sunday") }, b],
    }),
  );
  assert(!matchesView(prepared, { ...snap, settings: { voice: true, share: false } }));
  assert(!matchesView(prepared, { ...snap, visuals: [a, { ...b, project: other }] }));
  assert.throws(() =>
    prepareView(name, view, [a, { ...b, content: "Delivery date <analysis>hidden</analysis>" }], {}),
  );
});
test("long lines preserve a bounded center, including emoji and line-break matches", () => {
  const item = {
    ...a,
    content: "hidden" + "🌳".repeat(5000) + "work\nstarts" + "🚃".repeat(4000) + "unrelated",
  };
  const text = excerpt(item, locate(item, "work starts"));
  assert.match(text, /work\nstarts/);
  assert(text.isWellFormed() && text.length < 760 && !text.includes("hidden") && !text.includes("unrelated"));
  assert(excerpt({ ...a, content: "a".repeat(2179) + "😄".repeat(50) }).isWellFormed());
});
test("a typed phrase containing another project and recall terms stays inside the selected project", async (t) => {
  const { write, x, doc } = await fixture(t);
  const result = await write({
    type: "say",
    project,
    text: 'Find "Other last call" in the Release document',
  });
  const selected = result.lines.at(-2);
  assert.equal(selected.frame?.asset, x.id);
  assert.equal(selected.frame?.passage?.start, 0);
  assert.equal(selected.project, project);
  const v = await doc(project, "Review Studio launch now.");
  const compare = localVisual(
    "Compare “Studio launch” in the Release documents",
    { key: project, name },
    [x, v],
    {},
  );
  assert.equal(compare.frame.asset, v.id);
  assert.equal(compare.frame.compare, x.id);
  assert.equal(selectedText(x, compare.frame.comparePassage), "Studio launch");
  assert(!localVisual('Find "launch" in Release document', { key: project, name }, [x, v], {}).frame);
});
test("voice tools move the local view without returning document contents, including on misses and in driving mode", async (t) => {
  const { write, x, journal } = await fixture(t);
  const hooks = {
    get: () => ({ settings: { share: true } }),
    refresh: async () => ({ ...(await journal.snapshot()), call: "connected", settings: { share: true } }),
    write,
    stage: () => {},
  };
  const present = (args, drive = false) =>
    voiceTool("present", { project: name, title: x.title, ...args }, hooks, drive);
  const yes = await present({ passage: "Studio launch", occurrence: 2 });
  const saved = (await journal.snapshot()).lines.at(-1);
  assert.equal(saved.frame.passage.start, x.content.lastIndexOf("Studio"));
  assert(!JSON.stringify(saved.frame).includes("Studio"));
  assert.deepEqual(yes, await present({ passage: "never here" }));
  assert.equal((await journal.snapshot()).lines.at(-1).frame.passage, null);
  assert(!JSON.stringify(yes).includes("launch"));
  assert.equal((await present({ passage: "Studio" }, true)).state, "saved for when parked");
  for (const bad of [
    { occurrence: 1 },
    { passage: "   " },
    { passage: "a".repeat(121) },
    { passage: "x", occurrence: 1.2 },
    { passage: "x", occurrence: 0 },
  ])
    await assert.rejects(present(bad));
});
test("journal rejects forged ranges and invalid cross-project comparison without writing", async (t) => {
  const { write, x, y, journal } = await fixture(t);
  const rev = (await journal.snapshot()).revision;
  for (const patch of [
    { passage: { start: 1, end: 80 } },
    { compare: y.id, comparePassage: null },
    { comparePassage: null },
    { compare: x.id },
  ]) {
    for (const action of [{ type: "show" }, { type: "remember", kind: "decision", text: "keep" }])
      await assert.rejects(write({ ...action, project, frame: { ...freshFrame(x.id), ...patch } }));
  }
  assert.equal((await journal.snapshot()).revision, rev);
});
test("encrypted history preserves both passage positions, rejects invalid imports and reads old frames", async () => {
  const pass = "A temporary fixture passphrase";
  const bytes = await protectHistory(h, pass);
  const read = await readHistoryFile(new File([bytes], "Test.atlas-history"), pass);
  assert.deepEqual(read.lines[0].frame, view);
  const check = (patch) => historyFile.safeParse({ ...h, lines: [{ ...h.lines[0], frame: patch }] }).success;
  assert(check(freshFrame(asset)));
  assert(!check({ ...view, comparePassage: view.passage }));
  assert(!check({ ...view, compare: asset }));
  assert(!check({ ...view, compare: undefined }));
});
