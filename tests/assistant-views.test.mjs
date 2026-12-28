import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
const { crop, prepareView, viewMessage, matchesView } = await moduleAt("src/assistant/live-views.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { voiceTool, delegations } = await moduleAt("src/assistant/voice.ts");
const { providerConfig } = await moduleAt("src/assistant/providers.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const { freshFrame } = await moduleAt("src/assistant/contracts.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const workspace = uuid(),
  project = uuid(),
  other = uuid(),
  asset = uuid(),
  compare = uuid(),
  name = "Studio";
const views = [
  { id: asset, project, title: "Outline", kind: "document", content: "Plain notes", steps: [] },
  {
    id: compare,
    project,
    title: "Proposed path",
    kind: "concept",
    content: "",
    steps: [
      { title: "Try", done: false },
      { title: "Compare", done: false },
    ],
  },
];
const frame = { ...freshFrame(asset), compare };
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
async function fixture(t, driving = false, share = true) {
  const root = await mkdtemp(join(tmpdir(), "atlas-view-"));
  const cfg = providerConfig(workspace, false, {
    ATLAS_ASSISTANT_WORKSPACE: workspace,
    WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture-only",
  });
  const id = uuid(),
    external = [];
  const journal = new Journal(root, source, cfg, async (url, o) => {
    if (url.endsWith("/hangup")) return new Response(null, { status: 204 });
    external.push(o.body);
    return Response.json({
      session: { id: "fake_call", model: "gpt-live-1.1" },
      transport: { type: "webrtc", sdp: "v=0 answer" },
    });
  });
  t.after(async () => {
    await journal.call({ type: "end", id });
    await rm(root, { recursive: true, force: true });
  });
  const action = async (command) => ({ revision: (await journal.snapshot()).revision, id: uuid(), command });
  const change = async (command) => journal.change(await action(command));
  await change({ type: "settings", value: { ...(await journal.snapshot()).settings, share, voice: true } });
  const a = (
    await change({
      type: "visual",
      kind: "document",
      project,
      title: "Outline",
      content: "Private document contents",
    })
  ).visuals[0].id;
  const b = (
    await change({
      type: "visual",
      kind: "document",
      project: other,
      title: "Other document",
      content: "Unrelated document",
    })
  ).visuals.at(-1).id;
  await journal.call({
    type: "start",
    id,
    project,
    driving,
    revision: (await journal.snapshot()).revision,
    offer: "v=0 offer",
  });
  const command = { type: "discuss", project, frame: freshFrame(a), call: id, consent: true };
  return { a, b, id, journal, command, change, action, external };
}
test("a crop stays inside the visible region even at fractional coordinates", () => {
  const img = { left: 0, top: -51.5, width: 200, height: 200 };
  assert.deepEqual(crop(200, 200, img, { left: 0.6, right: 199.5, top: 0, bottom: 100 }), {
    x: 1,
    y: 52,
    w: 198,
    h: 99,
  });
  assert.deepEqual(crop(100, 50, { ...img, top: 0 }, { left: -100, top: -50, right: 300, bottom: 200 }), {
    x: 0,
    y: 0,
    w: 100,
    h: 50,
  });
  assert.throws(() => crop(200, 200, img, { left: 201, right: 301, top: 0, bottom: 100 }));
});
test("preview excludes local IDs, secrets, other projects and hidden document tails", () => {
  const prepared = prepareView(name, frame, views, {});
  const event = viewMessage(prepared, "Which is clearer?", 60000);
  const raw = JSON.stringify(event);
  assert.equal(event.type, "response.item.create");
  for (const data of ["Plain notes", "Which is clearer?", "Proposed path", "Compare"])
    assert(raw.includes(data));
  for (const forbidden of [workspace, project, asset, compare]) assert(!raw.includes(forbidden));
  assert.throws(() => viewMessage(prepared, "test", 80));
  assert.throws(() => viewMessage(prepared, "<analysis>reject</analysis>", 60000));
  assert.throws(() =>
    viewMessage(
      { ...prepared, pieces: [{ image: "https://example.invalid/", description: "file" }] },
      "",
      60000,
    ),
  );
  assert.throws(() => prepareView(name, frame, [views[0], { ...views[1], project: other }], {}));
  const long = prepareView(
    name,
    { ...frame, compare: undefined },
    [{ ...views[0], content: "x".repeat(2300) + "Hidden" }],
    {},
  );
  assert(!JSON.stringify(long).includes("Hidden"));
  assert.match(long.pieces[0].description, /excerpt/);
});
test("an active sharing call can save the exact frame for review without auto-sending content", async (t) => {
  const { journal, command, change, action, b, external } = await fixture(t);
  const snap = await journal.snapshot();
  const view = prepareView(name, command.frame, snap.visuals, {});
  assert(matchesView(view, snap));
  assert(!matchesView(view, { ...snap, call: "" }));
  assert(!matchesView(view, { ...snap, visuals: [] }));
  assert(!matchesView({ ...view, project: other }, snap));
  await assert.rejects(change({ ...command, call: uuid() }));
  await assert.rejects(change({ ...command, consent: false }));
  await assert.rejects(change({ ...command, project: other }));
  await assert.rejects(change({ ...command, frame: { ...command.frame, compare: b } }));
  const request = await action(command);
  const saved = await journal.change(request);
  assert.equal(saved.lines.at(-1).text, "Prepared for call · Outline");
  assert.deepEqual(saved.lines.at(-1).frame, command.frame);
  assert.equal((await journal.change(request)).revision, saved.revision);
  assert.equal(external.length, 1);
  assert(!external[0].includes("Private document contents"));
  assert(!external[0].includes("Unrelated document"));
  const hooks = { get: () => saved, refresh: async () => saved };
  await assert.rejects(voiceTool("discuss", { project: name }, hooks, false));
  await journal.call({ type: "end", id: command.call });
  await assert.rejects(change(command));
});
test("hands-free calls refuse view sharing", async (t) => {
  const { change, command } = await fixture(t, true);
  await assert.rejects(change(command));
});
test("private calls cannot approve view sharing", async (t) => {
  const { change, command } = await fixture(t, false, false);
  await assert.rejects(change(command));
});
test("paired approvals require model access and control of the same call", async (t) => {
  const { id, journal, action, command } = await fixture(t);
  const phone = uuid();
  const reg = {
    owns: (call, device) => call === id && device === phone,
    callFor: (device) => device === phone ? id : undefined,
  };
  const post = async (access) =>
    deviceAction(reg, journal, { check() {}, ...access }, true, "", await action(command));
  await assert.rejects(post({ id: phone, models: false }), { status: 403 });
  await assert.rejects(post({ id: uuid(), models: true }), { status: 403 });
  assert.equal((await post({ id: phone, models: true })).lines.at(-1).frame.asset, command.frame.asset);
});
test("tool execution holds visual sends until all results have been returned", async () => {
  let finish;
  const blocked = new Promise((done) => {
    finish = done;
  });
  const handle = delegations(
    () => {},
    () => blocked,
  );
  const event = (type, item) =>
    handle({ type: "response.event", delegation_id: "work", event: { type, item } });
  await event("response.created");
  assert(handle.busy());
  await event("response.output_item.done", {
    type: "function_call",
    call_id: "once",
    name: "brief",
    arguments: "{}",
  });
  const writing = event("response.completed");
  assert(handle.busy());
  finish({ done: true });
  await writing;
  assert(!handle.busy());
  await event("response.created");
  await event("response.failed");
  assert(!handle.busy());
});

const { VisualPicks, findVisuals, localVisual, latestViews, visualLabels, visualQuestion } = await moduleAt(
  "src/assistant/visual-search.ts",
);
const shotData =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAgMBApWl31UAAAAASUVORK5CYII=";
const photo = { type: "visual", kind: "image", title: "Checkout.png", content: shotData, project };
const localStudio = { key: project, name };
async function library(t) {
  const { journal, change, external, id } = await fixture(t);
  const save = async (input) => (await change(input)).visuals.at(-1);
  const first = await save(photo);
  const marked = { ...freshFrame(first.id), marks: [{ label: "Confirm order", x: 26, y: 68 }] };
  await change({ type: "show", project, frame: marked });
  const second = await save(photo);
  await save({ ...photo, project: other });
  const stages = [];
  const hooks = {
    get: () => ({ settings: { share: true } }),
    refresh: async () => ({ ...(await journal.snapshot()), call: "connected" }),
    stage: (...args) => stages.push(args),
    write: change,
    picks: new VisualPicks(),
  };
  const tool = (tool, args, driving = false) =>
    voiceTool(tool, { project: name, ...args }, hooks, driving, id);
  const say = async (text) => change({ type: "say", text, project });
  return { journal, change, external, first, second, tool, say, stages, hooks, marked, save };
}
test("Search retrieves older images beyond brief, paginates locally and never shares page text or stable visual IDs", async (t) => {
  const { first, second, tool, save, stages, external, journal } = await library(t);
  for (let i = 1; i <= 19; i++)
    await save({
      type: "visual",
      kind: "document",
      title: "Memo " + i,
      project,
      content: "Offline private sentence " + i,
    });
  const before = await journal.snapshot();
  assert(!(await tool("brief", {})).visuals.some((v) => v.title === first.title));
  stages.length = 0;
  const results = await tool("find_visual", { kind: "image", query: "checkout" });
  assert.equal(results.total, 2);
  assert.deepEqual(
    results.matches.map((m) => m.pins),
    [[], ["Confirm order"]],
  );
  const selected = await tool("find_visual", { query: "confirm" });
  assert.equal(selected.matches[0].reference, results.matches[1].reference);
  const firstPage = await tool("find_visual", { kind: "document" });
  assert.equal(firstPage.matches.length, 6);
  assert.equal(firstPage.total, 20);
  const secondPage = await tool("find_visual", { kind: "document", offset: firstPage.nextOffset });
  assert.equal(secondPage.matches[0].title, "Memo 13");
  assert.equal((await tool("find_visual", { query: "private sentence" })).total, 0);
  assert.equal(
    findVisuals(before.visuals, before.views, project, { query: "offline sentence" }, true).length,
    19,
  );
  for (const hidden of [
    first.id,
    second.id,
    project,
    "Private document",
    "Offline private",
    "data:image",
    "Other document",
  ])
    assert(!JSON.stringify([firstPage, secondPage, results, selected]).includes(hidden));
  assert.equal((await journal.snapshot()).revision, before.revision);
  assert.equal(external.length, 1);
  assert.deepEqual(stages, []);
});
test("Same-name lookup compares exact saved revisions, including after another upload, and zooms to a named pin", async (t) => {
  const { journal, first, second, tool, stages, save } = await library(t);
  const { matches } = await tool("find_visual", { kind: "image" });
  assert((await tool("present", { title: photo.title })).error);
  assert.equal(stages.length, 0);
  const newest = await save(photo);
  const result = await tool("present", {
    reference: matches[1].reference,
    compareReference: matches[0].reference,
    point: "confirm order",
  });
  assert.equal(result.state, "displayed");
  assert.deepEqual(stages, [[project, first.id]]);
  const s = await journal.snapshot();
  assert.deepEqual(s.lines.at(-1).frame, {
    ...s.views[first.id],
    asset: first.id,
    compare: second.id,
    zoom: 2,
    x: 26,
    y: 68,
  });
  assert.notEqual(s.lines.at(-1).frame.compare, newest.id);
  assert(!JSON.stringify(s).includes(matches[0].reference));
  assert.equal(
    (await tool("present", { reference: matches[0].reference }, true)).state,
    "saved for when parked",
  );
});
test("Deleted, different-project, duplicate and expired references are rejected without changing the displayed view", async (t) => {
  const { journal, first, tool, stages, change, hooks } = await library(t);
  const { reference } = (await tool("find_visual", { query: "confirm order" })).matches[0];
  const before = (await journal.snapshot()).revision;
  for (const args of [
    { project: "Other", reference },
    { title: photo.title, reference },
    { reference, compareReference: reference },
    { compareReference: reference },
    { reference: first.id },
    { reference, compareReference: "bogus" },
  ])
    assert((await tool("present", args)).error);
  const next = new VisualPicks();
  assert((await voiceTool("present", { project: name, reference }, { ...hooks, picks: next }, false)).error);
  assert.equal((await journal.snapshot()).revision, before);
  await change({ type: "remove", asset: first.id });
  assert((await tool("present", { reference })).error);
  assert.equal((await tool("find_visual", { query: "confirm order" })).total, 0);
  assert.deepEqual(stages, []);
});
test("Search uses local calendar dates, checks exact project and refuses invalid or unshared lookups", async (t) => {
  const { hooks, tool, first } = await library(t);
  for (const args of [
    { from: "2026-02-31" },
    { through: "2025-01-03", from: "2025-01-04" },
    { query: "a".repeat(121) },
    { kind: "private" },
    { offset: -1 },
    { project: "Unknown" },
    { includeBody: true },
    { path: "/tmp" },
  ])
    assert((await tool("find_visual", args)).error);
  const { matches } = await tool("find_visual", { kind: "image" });
  assert.equal(
    (await tool("find_visual", { kind: "image", from: matches[1].day, through: matches[1].day })).matches.at(
      -1,
    ).reference,
    matches[1].reference,
  );
  assert.equal((await tool("find_visual", { through: "2020-12-20" })).total, 0);
  await assert.rejects(
    voiceTool(
      "find_visual",
      { project: name },
      { ...hooks, get: () => ({ settings: { share: false } }) },
      false,
    ),
  );
  const mock = (date) => ({ ...first, at: new Date(2026, 1, date, 0, 1).getTime() });
  assert.deepEqual(findVisuals([mock(12), mock(13)], {}, project, { through: "2026-02-12" }), [mock(12)]);
});
test("Typed selection never substitutes an unrelated visual. Explicit recency, comparison, zoom and missing pins are local", async (t) => {
  const { first, second, say, external, save } = await library(t);
  await save({ type: "visual", kind: "document", project, title: "Shopping list", content: "Apples" });
  for (const text of [
    "Show the checkout screenshot",
    "Show the login screenshot",
    "Zoom to a pin called Missing",
    "Compare the two promotion screenshots",
  ]) {
    const s = await say(text);
    assert(!s.lines.at(-2).frame, text);
    assert(!s.lines.at(-1).frame, text);
  }
  const typed = async (text) => (await say(text)).lines.at(-2).frame;
  assert.equal((await typed("Show my latest screenshot")).asset, second.id);
  assert.equal((await typed("Show the previous checkout screenshot for Studio")).asset, first.id);
  assert.equal((await typed("Zoom to Confirm order")).x, 26);
  assert.equal((await typed("Show my oldest screenshot")).marks[0].label, "Confirm order");
  const comparison = await typed("Compare the latest two checkout screenshots");
  assert.equal(comparison.asset, second.id);
  assert.equal(comparison.compare, first.id);
  assert.equal(external.length, 1);
  assert(!visualQuestion("Compare the milestones and the status"));
});
test("Only current pins are discoverable, and inspecting the original does not erase the saved view", async (t) => {
  const { first, second, marked } = await library(t);
  const visuals = [first, second];
  const lines = [
    { kind: "visual", frame: marked },
    { kind: "user", frame: freshFrame(first.id) },
  ];
  assert.equal(latestViews(lines)[first.id].marks.length, 1);
  lines.push({ kind: "visual", frame: freshFrame(first.id) });
  assert(!localVisual("zoom to Confirm order", localStudio, visuals, latestViews(lines)).frame);
  assert.equal(findVisuals(visuals, latestViews(lines), project, { query: "confirm" }).length, 0);
  assert.equal(visualLabels(visuals).get(second.id), "Checkout.png · v2");
});
test("Decision views preserve both exact assets, pin and zoom without changing the saved working view. Removal keeps the text", async (t) => {
  const { journal, change, first, second, marked } = await library(t);
  const f = { ...marked, compare: second.id, zoom: 3, x: 31 };
  const command = { type: "remember", kind: "decision", text: "Keep the second design", project, frame: f };
  const item = (await change(command)).lines.at(-1);
  assert.deepEqual(item.frame, f);
  assert.deepEqual((await journal.snapshot()).views[first.id], marked);
  const state = await journal.find({ query: "second", category: "decisions", project });
  assert.equal(state.total, 1);
  assert.deepEqual(state.lines[0].frame, f);
  for (const invalid of [
    { kind: "note" },
    { project: other },
    { project: "" },
    { frame: { ...f, compare: first.id } },
    { frame: { ...f, compare: uuid() } },
    { frame: { ...f, step: 1 } },
  ])
    await assert.rejects(change({ ...command, ...invalid }));
  const deleted = await change({ type: "remove", asset: second.id });
  const decision = deleted.lines.find((l) => l.id === item.id);
  assert.equal(decision.text, command.text);
  assert.equal(decision.frame, undefined);
  assert(!JSON.stringify(deleted).includes(second.id));
});
test("A spoken decision attaches a current view only on request, never when driving, hidden, mismatched or changed mid-lookup", async (t) => {
  const { journal, first, second, hooks, external } = await library(t);
  const view = { ...freshFrame(first.id), compare: second.id, zoom: 3 };
  const ask = { project: name, text: "Keep the fixed button", withView: true };
  hooks.write = async (command, id) =>
    journal.change({ command, id, revision: (await journal.snapshot()).revision });
  hooks.currentView = () => view;
  const rev = (await journal.snapshot()).revision;
  assert((await voiceTool("decision", ask, hooks, true)).error);
  assert((await voiceTool("decision", { ...ask, project: "Other" }, hooks, false)).error);
  assert((await voiceTool("decision", ask, { ...hooks, currentView: () => undefined }, false)).error);
  assert((await voiceTool("decision", ask, { ...hooks, currentView: () => ({ ...view }) }, false)).error);
  assert.equal((await journal.snapshot()).revision, rev);
  const reply = await voiceTool("decision", ask, hooks, false);
  assert.equal(reply.state, "saved privately with the current view");
  const line = (await journal.snapshot()).lines.at(-1);
  assert.deepEqual(line.frame, view);
  assert(!JSON.stringify(reply).includes(view.asset));
  assert.equal(external.length, 1);
});
test("A title cannot override a missing qualifier or the requested visual type", async (t) => {
  const { first } = await library(t);
  const images = [{ ...first, title: "Checkout" }];
  for (const query of ["Show me the Checkout document", "Show the checkout screenshot for mobile"])
    assert(!localVisual(query, localStudio, images, {}).frame);
});
