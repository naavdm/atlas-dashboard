import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { join } from "node:path";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { moduleAt } from "./modules.mjs";
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { providerConfig, liveRequest } = await moduleAt("src/assistant/providers.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { movement, makeSeries, chartText } = await moduleAt("src/assistant/readings.ts");
const { captureProgressBefore, addHistory } = await moduleAt("src/project-history.ts");
const { prepareView } = await moduleAt("src/assistant/live-views.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const name = "Studio",
  project = uuid(),
  other = uuid(),
  command = { type: "chart", project, name };
const now = Date.now() - 1e5;
const stamp = (n) => new Date(now + n * 1000).toISOString();
const reading = (value, i = 0) => ({
  name,
  percent: value,
  at: stamp(i),
  basis: "Manual estimate",
  calculation: { method: "manual", parts: [{ source: "manual", value }], scope: "a".repeat(24) },
});
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-trend-"));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const data = {
    revision: 0,
    projects: [
      {
        id: project,
        name,
        milestones: [1, 2, 3, 4].map((n) => ({ title: "Secret milestone " + n, done: false })),
        release: "Beta",
        target: null,
      },
      {
        id: other,
        name: "Kitchen",
        milestones: [],
        tracking: { method: "manual", manual: 73 },
        release: "Beta",
        target: null,
      },
    ],
    items: [],
    history: [],
  };
  const update = (change) => {
    const before = captureProgressBefore(data);
    change(data.projects[0]);
    addHistory(data, stamp(++data.revision), before);
  };
  addHistory(data, stamp(0), new Map());
  update((p) => (p.milestones[0].done = true));
  update((p) => (p.milestones[1].done = true));
  const workspace = uuid();
  const source = async () => briefing(data, [], { sources: [] });
  const sent = [];
  const make = () => {
    const j = new Journal(
      dir,
      source,
      providerConfig(workspace, false, {
        ATLAS_ASSISTANT_WORKSPACE: workspace,
        ATLAS_ASSISTANT_CHAT_URL: "http://127.0.0.1:8080/v1/chat/completions",
        ATLAS_ASSISTANT_MODEL: "fixture",
      }),
      async () => {
        sent.push(true);
        throw Error();
      },
    );
    j.tasks = () => ({
      get: async () => structuredClone(data),
      command() {
        throw Error("Read-only");
      },
    });
    return j;
  };
  const j = make();
  const change = async (command, service = j) =>
    service.change({ id: uuid(), revision: (await service.snapshot()).revision, command });
  return { j, make, change, update, sent, data, dir };
}
test("Dated chart keeps the real tracker scope separate, local question and pinned reading survive restart", async (t) => {
  const { j, make, data, change, sent } = await fixture(t);
  const original = structuredClone(data);
  const s = await change(command);
  const chart = s.visuals[0],
    series = chart.series;
  assert.equal(chart.kind, "progress");
  assert.deepEqual(
    series.points.map((r) => r.value),
    [0, 25, 50],
  );
  assert.equal(series.method, "milestones");
  assert.deepEqual(movement(series), { delta: 50, from: now, to: now + 2000, readings: 3 });
  assert(!JSON.stringify(chart).match(/Kitchen|Secret milestone|scope|calculation/));
  await change({ type: "settings", value: { ...s.settings, text: true } });
  const reply = await change({ type: "say", project: "", text: "Show progress over time for Studio?" });
  assert.equal(reply.visuals.length, 1);
  assert.match(reply.lines.at(-1).text, /Up 50 percentage points/);
  assert.equal(sent.length, 0);
  const pinned = await change({ type: "show", project, frame: { ...s.views[chart.id], step: 2, zoom: 2 } });
  const restored = await make().snapshot();
  assert.deepEqual(restored.views[chart.id], pinned.views[chart.id]);
  const view = prepareView(name, pinned.views[chart.id], restored.visuals, {});
  assert.match(view.pieces[0].description, /→ 2\..+25%/);
  assert(!view.pieces[0].image);
  assert.deepEqual(data, original);
  assert.equal((await j.snapshot()).jobs.length, 0);
});
test("A scope change is not a regression. The earlier picture is immutable and only local frames compare.", async (t) => {
  const { change, update } = await fixture(t);
  const first = (await change(command)).visuals[0];
  update((p) => p.milestones.push({ title: "New work", done: false }));
  const second = await change(command);
  assert.equal(second.visuals.length, 2);
  const chart = second.visuals[1];
  assert.equal(chart.series.current, 40);
  assert.equal(chart.series.points.at(-1).link, "scope");
  assert(!movement(chart.series));
  assert.notEqual(chart.title, first.title);
  assert.deepEqual(second.visuals[0], first);
  const compare = { ...second.views[chart.id], step: 2, compare: first.id };
  await change({ type: "show", project, frame: compare });
  await assert.rejects(change({ type: "show", project, frame: { ...compare, step: 5 } }));
  const kitchen = (await change({ ...command, project: other, name: "Kitchen" })).visuals.at(-1);
  await assert.rejects(change({ type: "show", project, frame: { ...compare, compare: kitchen.id } }));
  update((p) => (p.milestones[2].done = true));
  const last = (await change(command)).visuals.at(-1);
  assert.equal(movement(last.series).delta, 20);
  assert.equal(movement(last.series).readings, 2);
});
test("Only a comparable recent run supports change. Ignore future, missing, restored, reversed and unverified values", () => {
  const end = reading(85, 10),
    current = reading(85, 12),
    prev = reading(25, 1);
  const calc = (rows) => makeSeries(rows, current, now + 20000);
  for (const rows of [
    [end, { ...prev, reconciled: true }],
    [end, { ...prev, percent: null }],
    [end, reading(5, 14)],
    [end, reading(5, 30), prev],
    [end, { ...prev, at: "bad date" }, prev],
    [end, reading(70, 10)],
    [reading(100, 30), end, prev],
    [{ ...end, percent: 45 }, prev],
    [end, { ...prev, basis: "Draft-only data", calculation: undefined }],
  ]) {
    const series = calc(rows);
    assert(!movement(series));
    assert(!chartText(series).includes("Draft-only"));
  }
  assert.equal(calc([reading(100, 30), end, prev]).points.length, 2);
  const series = calc([end, { ...prev, percent: null }]);
  assert.equal(series.points[0].value, null);
  assert(!movement(calc([])));
  const rounded = (done, i) => ({
    ...reading(Math.round(done / 10), i),
    calculation: { method: "tasks", parts: [{ source: "tasks", done, total: 1000 }], scope: "b".repeat(24) },
  });
  const drift = makeSeries([rounded(850, 10), rounded(250, 1)], rounded(851, 12), now + 20000);
  assert(!drift.aligned);
  assert(!movement(drift));
});
test("No synthetic timeline or leak from hidden tracker fields. Keep last twelve numeric records only.", () => {
  const rows = Array.from({ length: 18 }, (_, i) => ({ ...reading(52 - i, -i), basis: "private report" }));
  const result = makeSeries(rows, reading(52), now);
  assert.equal(result.points.length, 12);
  assert(result.truncated);
  assert.equal(movement(result).delta, 11);
  assert(!chartText(result).includes("private report"));
  assert.equal(makeSeries([], reading(47), now).points.length, 0);
});
test("The chart tool accepts a project and optional focus only, defers visuals while driving, and shares bounded measurements", async (t) => {
  const { j, change } = await fixture(t);
  const staged = [];
  const state = () => j.snapshot().then((s) => ({ ...s, call: "connected" }));
  const ask = async (params, driving = true) => {
    const s = await state();
    return voiceTool(
      "progress_chart",
      params,
      {
        get: () => s,
        refresh: state,
        write: async (command, id) => j.change({ command, id, revision: (await j.snapshot()).revision }),
        stage: (...args) => staged.push(args),
      },
      driving,
    );
  };
  await assert.rejects(ask({ project: name }));
  assert(
    liveRequest("x", "", true, true).session.delegation.responses.tools.some(
      (t) => t.name === "progress_chart",
    ),
  );
  const s = await state();
  await change({ type: "settings", value: { ...s.settings, share: true } });
  for (const item of [
    { project: "Missing" },
    { project: name, percent: 100 },
    { project: name, reading: 0 },
    { project: name, reading: 2.5 },
  ])
    assert((await ask(item)).error);
  assert.equal(staged.length, 0);
  const result = await ask({ project: "studio", reading: 2 });
  assert.equal(result.state, "saved for when parked");
  assert.match(result.readings, /→ 2\..+25%/);
  assert(!JSON.stringify(result).includes(project));
  assert.equal((await ask({ project: name }, false)).state, "displayed");
  assert.deepEqual(staged[0], staged[1]);
  assert.equal((await state()).visuals.length, 1);
});
test("Reject stale project, missing data, invalid points and client-supplied values without a partial save", async (t) => {
  const { change, j, data, dir } = await fixture(t);
  await change({ type: "remember", kind: "note", text: "Keep", project });
  const path = join(dir, "assistant.json"),
    before = await readFile(path);
  for (const invalid of [
    { ...command, name: "Kitchen" },
    { ...command, step: 4 },
    { ...command, current: 100 },
    { type: "visual", kind: "progress", title: "Fabricated", content: "", project },
  ])
    await assert.rejects(change(invalid));
  const store = j.tasks;
  j.tasks = () => ({ get: async () => ({ ...data, revision: 9 }) });
  await assert.rejects(change(command));
  j.tasks = store;
  data.history = [];
  data.projects[0].milestones = [];
  await assert.rejects(change(command), (e) => e.status === 409);
  assert.deepEqual(await readFile(path), before);
});
test("Paired chart is read-only and scoped. A device cannot invent a voice call association.", async (t) => {
  const { j } = await fixture(t);
  const a = { id: uuid(), models: false, work: false, check() {} };
  const run = (command) => deviceAction({}, j, a, true, "", { id: uuid(), command, revision: 0 });
  await assert.rejects(run({ ...command, originCall: uuid() }), (e) => e.status === 403);
  const result = await run(command);
  assert.equal(result.visuals[0].series.current, 50);
  assert.equal(result.jobs.length, 0);
});
