import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { standard, resizeWidget, moveWidget } = await moduleAt("src/components/home/home-layout.ts");
const { exportLayout, importLayout, sameLayout } = await moduleAt("src/components/home/home-templates.ts");
const geometry = {
  heights: { status: 343, quota: 262 },
  tracks: { left: 380, center: 560, right: 460 },
  dials: { year: 120, deadline: 98 },
};
const custom = { ...standard, geometry };

test("portable Home layouts retain dimensions, excluding widget data, and still accept old exports", () => {
  const clean = importLayout(exportLayout(standard));
  assert.equal(clean.geometry, undefined);
  const next = importLayout(exportLayout({ ...custom, settings: { status: ["private"] } }));
  assert.equal(next.settings, undefined);
  assert.deepEqual(next.geometry, geometry);
  assert(!sameLayout(clean, next));
  assert(sameLayout({ ...clean, geometry }, next));
  assert.deepEqual(moveWidget(next, "status", "right").geometry, geometry);
  const preset = resizeWidget(next, "status", "medium");
  assert.deepEqual(preset.geometry.heights, { quota: 262 });
  assert.equal(next.geometry.heights.status, 343);
});

test("a gauge preset resets only the shared visible height and selected width", () => {
  const layout = {
    lanes: {
      left: ["status"],
      center: ["year", "goalGauge", "deadline", "activity", "automationGauge"],
      right: [],
    },
    hidden: ["goalGauge"],
    settings: { year: ["value"] },
    sizes: {},
    geometry: {
      heights: { status: 343, year: 170, deadline: 170, goalGauge: 170, activity: 310, automationGauge: 190 },
      tracks: { left: 380, center: 560 },
      dials: { year: 161, goalGauge: 121, deadline: 140 },
    },
  };
  const initial = structuredClone(layout);
  const next = resizeWidget(layout, "year", "large");
  assert.deepEqual(layout, initial);
  assert.deepEqual(next.sizes, { year: "large" });
  assert.deepEqual(next.settings, initial.settings);
  assert.deepEqual(next.geometry, {
    tracks: initial.geometry.tracks,
    heights: { status: 343, goalGauge: 170, activity: 310, automationGauge: 190 },
    dials: { goalGauge: 121, deadline: 140 },
  });
});

test("reject malformed sizes and unknown fields in portable Home layouts", () => {
  const data = JSON.parse(exportLayout(custom));
  for (const invalid of [
    { heights: { status: 119 } },
    { heights: { quota: 2401 } },
    { tracks: { left: 0 } },
    { tracks: { right: 7.5 } },
    { dials: { status: 120 } },
    { heights: { unknown: 120 } },
    { account: "private" },
    { dials: null },
  ]) {
    data.layout.geometry = { ...geometry, ...invalid };
    assert.throws(() => importLayout(JSON.stringify(data)), /Invalid layout/);
  }
});

const { snapAxis } = await moduleAt("src/components/home/home-resize.ts");
const { nudge, startDraft, step } = await moduleAt("src/components/home/live-layout.ts");

test("magnetic edges hold through small reversals, release and allow pixel precision", () => {
  const snap = snapAxis([-36, 0, 40, 77], 5);
  assert.deepEqual(snap(34, false), { value: 34, snapped: false });
  assert.equal(snap(35, false).value, 40);
  assert.equal(snap(33, false).value, 40);
  assert.equal(snap(31, false).value, 31);
  assert.equal(snap(-34, false).value, -36);
  assert.equal(snap(-34, true).value, -34);
  assert.equal(snap(1, true).value, 1);
  assert.deepEqual(snap(0, false), { value: 0, snapped: false });
});

test("keyboard moves skip hidden cards and undo without changing custom sizes", () => {
  const layout = {
    ...custom,
    lanes: { left: ["status", "year", "quota"], center: [], right: [] },
    hidden: ["year"],
  };
  const draft = startDraft(layout, "status");
  assert.equal(nudge(draft, "status", "ArrowUp").past.length, 0);
  assert.equal(nudge(draft, "status", "ArrowLeft").past.length, 0);
  const later = nudge(draft, "status", "ArrowDown");
  assert.deepEqual(later.layout.lanes.left, ["year", "quota", "status"]);
  const across = nudge(later, "status", "ArrowRight");
  assert.deepEqual(across.layout.lanes.center, ["status"]);
  assert.deepEqual(across.layout.geometry, geometry);
  assert.deepEqual(step(step(across, "past"), "past").layout, layout);
});

test("every widget is browsable and searches include providers, aliases, and local designs", async () => {
  const { widgets } = await moduleAt("src/components/home/home-layout.ts");
  const { ordered, searchLibrary } = await moduleAt("src/components/home/library-index.ts");
  const names = { ...widgets, customA: "Café counter" };
  const find = (q) => searchLibrary(q, names, (id) => (id === "todos" ? "Prioritized errands" : ""));
  assert.deepEqual([...ordered].sort(), Object.keys(widgets).sort());
  assert.deepEqual(find("  "), ordered);
  for (const [term, first] of [
    [" GARMÍN body ", "twin"],
    ["PR", "reviews"],
    ["pomodoro", "focus"],
    ["cafe", "customA"],
    ["to-do", "todos"],
    ["errands", "todos"],
    ["Claude quota", "quota"],
  ]) {
    assert.equal(find(term)[0], first, term);
  }
  assert(!find("ai").includes("habits"));
  assert.deepEqual(find("no such widget"), []);
});

test("adding a widget restores its slot or inserts at the chosen visible index with a single undo", async () => {
  const { addOrSelect } = await moduleAt("src/components/home/live-layout.ts");
  const { visible } = await moduleAt("src/components/home/home-layout.ts");
  const layout = { ...custom, hidden: ["quota", "projects"] };
  const draft = startDraft(layout, "status");
  const restored = addOrSelect(draft, "quota", "left");
  assert.deepEqual(restored.layout.lanes, layout.lanes);
  assert.deepEqual(restored.layout.geometry, layout.geometry);
  const placed = addOrSelect(draft, "quota", "right", 1);
  assert.equal(visible(placed.layout, "right")[1], "quota");
  assert.deepEqual(step(placed, "past").layout, layout);
  assert.deepEqual(addOrSelect(placed, "quota", "center", 0), placed);
  const end = visible(layout, "left").length;
  assert.equal(visible(addOrSelect(draft, "quota", "left", end).layout, "left").at(-1), "quota");
});
