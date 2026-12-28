import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";
const {
  readSeries,
  aggregate,
  combine,
  designerSchema,
  shareDesign,
  readDesign,
  countdownText,
  selectTasks,
} = await moduleAt("src/shared/designer.ts");
const title = "Customer signups";
const data = {
  id: uuid(),
  title,
  slot: "customA",
  source: "manual",
  chart: "meter",
  summary: "sum",
  days: "30",
  target: 15,
  values: [],
  unit: "",
  project: "",
  color: "mint",
};
test("widget data cannot include commands, scripts, duplicate days, negative counts or ambiguous dates", () => {
  for (const raw of [
    "date,value\n2026-02-29,3",
    "date,value\n2026-02-28,-5",
    "date,value\n2026-01-01,=1",
    "date,value\n2026-01-01,1\n2026-01-01,2",
    JSON.stringify([{ day: "2026-01-01", value: 1, url: "https://example.org" }]),
  ])
    assert.throws(() => readSeries(raw, "2026-02-28"));
  const next = combine(
    readSeries("date,value\n2026-01-15,2\n2026-01-02,4", "2026-02-28"),
    readSeries(JSON.stringify([{ day: "2026-01-02", value: 10 }]), "2026-02-28"),
  );
  assert.equal(aggregate(next, "mean"), 6);
  assert.equal(aggregate(next, "latest"), 2);
  assert.equal(aggregate([], "sum"), null);
  assert(!designerSchema.safeParse({ ...data, target: null }).success);
});
test("custom measurements are isolated from layout templates, preserved across relaunch and slot conflict", async (t) => {
  const { send, restart } = await isolated(t);
  const values = readSeries("date,value\n2026-01-01,3", "2026-02-28");
  const save = (entry, expectedRevision) => ({
    change: { action: "widgets", data: entry },
    expectedRevision,
    requestId: uuid(),
  });
  await send("planner", save({ ...data, values }, 0));
  await send("planner", save({ ...data, id: uuid() }, 1), 409);
  await restart();
  const next = await send("planner");
  assert.deepEqual(next.widgets[0].data.values, values);
  assert(!JSON.stringify(await send("home-layouts")).includes(title));
  assert.equal((await send("portable")).planner.widgets.length, 1);
});
test("public design templates carry only known enum settings and create an unlinked, unfinished draft", () => {
  for (const def of [
    { ...data, project: "Private", unit: "people", values: [{ day: "2026-03-01", value: 54321 }] },
    { ...data, source: "checklist", chart: "number", filter: "day", target: null, project: "Private" },
    {
      ...data,
      source: "countdown",
      chart: "number",
      target: null,
      countdown: { kind: "date", date: "2026-03-01" },
    },
    {
      ...data,
      source: "countdown",
      chart: "number",
      target: null,
      countdown: { kind: "project" },
      project: "Private",
    },
    { ...data, source: "countdown", chart: "number", target: null, countdown: { kind: "goal", id: uuid() } },
  ]) {
    const s = shareDesign(designerSchema.parse(def));
    for (const k of [
      data.id,
      data.title,
      "Private",
      "people",
      "2026-03-01",
      "54321",
      "target",
      "countdownId",
    ])
      assert(!s.includes(k));
    const draft = readDesign(s, "customD");
    assert.notEqual(draft.id, data.id);
    assert.equal(draft.project, "");
    assert.equal(draft.slot, "customD");
    assert.equal(draft.source, def.source);
    assert.equal(draft.chart, def.chart);
    assert.equal(draft.target, null);
    assert(!designerSchema.safeParse(draft).success);
    for (const invalid of [
      { version: 2 },
      { filter: "unknown" },
      { url: "https://example.com" },
      { values: [] },
      { unit: "private" },
      { project: "Private" },
      { days: "360" },
    ])
      assert.throws(() => readDesign(JSON.stringify({ ...JSON.parse(s), ...invalid }), "customD"));
  }
  assert.throws(() => readDesign(" ".repeat(8192) + "{}", "customA"));
});
test("date-linked cards require a valid source and span daylight savings independently of local time", () => {
  const w = { ...data, source: "countdown", target: null, chart: "number" };
  assert(!designerSchema.safeParse(w).success);
  assert(!designerSchema.safeParse({ ...w, countdown: { kind: "project" } }).success);
  assert(!designerSchema.safeParse({ ...w, countdown: { kind: "date", date: "2025-02-29" } }).success);
  assert(!designerSchema.safeParse({ ...data, countdown: { kind: "date", date: "2026-12-01" } }).success);
  assert.equal(countdownText("2026-03-30", "2026-03-28"), "2 days left");
  assert.equal(countdownText("2026-03-29", "2026-03-30"), "1 day past");
  assert.equal(countdownText("2026-03-29", "2026-03-29"), "Today");
  assert.equal(countdownText("2028-03-01", "2028-02-28"), "2 days left");
});
test("checklist matches planned and due tasks and orders by date then priority", () => {
  const today = "2026-01-03",
    w = { ...data, source: "checklist", chart: "number", target: null, project: "App" };
  assert(!designerSchema.safeParse(w).success);
  const tasks = [
    { id: 1, project: "App", dueDate: today },
    { id: 2, project: "App", dueDate: today, meta: { priority: "high" } },
    { id: 3, project: "App", meta: { planned: today } },
    { id: 4, project: "App", dueDate: "2026-01-02" },
    { id: 5, project: "App", dueDate: today, completedAt: "2026-01-03" },
    { id: 6, project: "Other", dueDate: today },
  ];
  for (const [filter, want] of Object.entries({
    open: [4, 2, 1, 3],
    day: [2, 1, 3],
    today: [2, 1],
    priority: [2],
    late: [4],
  }))
    assert.deepEqual(
      selectTasks(designerSchema.parse({ ...w, filter }), tasks, today).map((t) => t.id),
      want,
    );
});
