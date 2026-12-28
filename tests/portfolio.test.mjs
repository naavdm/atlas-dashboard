import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { portfolio } = await moduleAt("src/shared/portfolio.ts");
const { progress, finishedProject } = await moduleAt("src/shared/tracking.ts");
const { goalMetrics } = await moduleAt("src/studio/metrics.ts");
const project = (name, extra = {}) => ({
  name,
  release: "v1",
  repository: "",
  color: "mint",
  cover: null,
  links: [],
  target: null,
  milestones: [],
  ...extra,
});
const task = (project, done) => ({ project, completedAt: done ? "2026-03-10T12:00:00Z" : null });

test("incomplete fractions never round up to completion and release a dependency", () => {
  const sdk = project("Library", { target: "2026-03-11" });
  const portal = project("Portal", { tracking: { depends: ["Library"], start: "2026-03-09" } });
  const data = { items: Array.from({ length: 200 }, (_, i) => task("Library", i !== 199)) };
  const rows = portfolio([sdk, portal], data, "2026-03-12");
  assert.equal(rows[0].tracked.value, 99);
  assert.equal(rows[0].tracked.components[0].value, 99);
  assert(!rows[0].finished);
  assert(rows[0].lateTarget);
  assert.deepEqual(rows[1].concerns, ["1 timing conflict"]);
  data.items[199] = task("Library", true);
  const updated = portfolio([sdk, portal], data, "2026-03-12");
  assert.equal(updated[0].tracked.value, 100);
  assert(updated[0].finished);
  assert.equal(updated[0].lateTarget, false);
  assert.deepEqual(updated[1].concerns, []);
  const tiny = project("Tiny", {
    tracking: { method: "weighted" },
    milestones: [
      { done: true, weight: 250 },
      { done: false, weight: 1 },
    ],
  });
  assert.equal(progress(tiny, []).value, 99);
  const hybrid = { ...tiny, tracking: { method: "hybrid", hybrid: ["weighted", "manual"], manual: 100 } };
  assert.equal(progress(hybrid, []).value, 99);
  assert(!finishedProject(tiny, null));
});

test("portfolio separates upcoming, late, pending and released work without changing original tasks", () => {
  const today = "2026-04-04";
  const p = project("Library", {
    tracking: { status: "blocked" },
    target: "2026-04-06",
    milestones: [
      { title: "Earlier", done: true, date: "2026-04-01" },
      { title: "Hotfix", done: false, date: "2026-04-02" },
      { title: "Docs", done: false, date: today },
    ],
  });
  const data = {
    items: [{ ...task(p.name, false), dueDate: "2026-04-01" }],
    reports: [{ project: p.name, state: "pending" }],
  };
  const [row] = portfolio([p], data, today);
  assert.deepEqual(row.concerns, [
    "Blockers recorded",
    "1 late milestone",
    "1 overdue task",
    "1 report to review",
  ]);
  assert.equal(row.earliest, "2026-04-01");
  assert.deepEqual(
    row.upcoming.map((e) => e.name),
    ["Docs", "v1"],
  );
  const [released] = portfolio([{ ...p, tracking: { status: "released" } }], data, today);
  assert(released.finished);
  assert.deepEqual(released.upcoming, []);
  assert.deepEqual(released.concerns, ["1 overdue task", "1 report to review"]);
  assert.equal(data.items[0].completedAt, null);
});

test("goal history distinguishes still short of target from completion", () => {
  const result = goalMetrics(
    { id: "work", target: 200, source: "manual" },
    { progress: [{ id: "work", day: "2026-04-03", value: 199 }] },
    { items: [] },
    "2026-04-04",
  );
  assert.equal(result.percent, 99);
  assert.equal(result.reached, false);
});
