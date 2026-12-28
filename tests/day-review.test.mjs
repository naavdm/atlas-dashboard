import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { carryPlan, reviewTasks, reviewRoutines } = await moduleAt("src/lib/day-review.ts");
const { createClock } = await moduleAt("src/lib/zoned.ts");
const today = "2026-12-31";
const tomorrow = "2027-01-01";
const task = (id, meta = {}, dueDate = null) => ({ id, meta, dueDate });

test("completion window follows the selected zone through both clock changes", () => {
  const clock = createClock("Europe/Amsterdam");
  for (const [day, hours] of [
    ["2026-03-29", 23],
    ["2026-10-25", 25],
  ]) {
    const { start, end } = clock.bounds(day);
    assert.equal(end - start, hours * 3600000);
    const items = [start - 1, start, end - 1, end].map((n, id) => ({
      ...task(id, {}, day),
      completedAt: new Date(n).toISOString(),
    }));
    const result = reviewTasks(items, day, clock);
    assert.deepEqual(
      result.completed.map((t) => t.id),
      [2, 1],
    );
    assert.deepEqual(result.unfinished, []);
  }
});

test("only today's local My Day items qualify once, and future plans are protected", () => {
  const items = [
    task("both", { planned: today, block: { day: today, from: "10:00", until: "11:00" } }, today),
    task("due", {}, today),
    task("block", { block: { day: today, from: "10:00", until: "11:00" } }),
    task("planned", { planned: today }, tomorrow),
    task("later", { planned: "2027-01-09" }, today),
    task("future", { block: { day: tomorrow, from: "10:00", until: "11:00" }, planned: today }),
    task("backlog"),
    task("past", {}, "2026-12-29"),
    task("next", {}, tomorrow),
  ];
  const review = reviewTasks(items, today);
  assert.deepEqual(review.unfinished.map((t) => t.id).sort(), [
    "block",
    "both",
    "due",
    "future",
    "later",
    "planned",
  ]);
  assert.deepEqual(
    [...review.reserved],
    [
      ["later", "2027-01-09"],
      ["future", tomorrow],
    ],
  );
  for (const ids of [[], ["due", "due"], ["later"], ["due", "future"], ["next"], ["deleted"], ["past"]])
    assert.equal(carryPlan(today, ids, review), null);
  assert.deepEqual(carryPlan(today, ["planned", "both"], review), {
    action: "planDay",
    day: tomorrow,
    selected: ["planned", "both"],
    tasks: [],
    priority: "normal",
    project: "",
    createProject: false,
    target: null,
  });
  assert.equal(items[0].meta.planned, today);
});

test("carryover respects the 500 task batch limit", () => {
  const rows = Array.from({ length: 501 }, (_, i) => task(String(i), {}, today));
  const review = reviewTasks(rows, today);
  const ids = rows.map((t) => t.id);
  assert.equal(carryPlan(today, ids, review), null);
  assert.equal(carryPlan(today, ids.slice(1), review).selected.length, 500);
});

test("routine summary preserves skips and checks and respects weekly targets", () => {
  const routine = (id, extra) => ({
    data: { id, start: "2026-12-01", schedule: { unit: "day", every: 1 }, ...extra },
  });
  const result = reviewRoutines(
    {
      routines: [
        routine("open"),
        routine("skip"),
        routine("done", { weeklyTarget: 1 }),
        routine("met", { weeklyTarget: 1 }),
        routine("inactive", { archived: true }),
        routine("future", { start: tomorrow }),
      ],
      checks: [
        { id: "done", day: today, result: "done" },
        { id: "skip", day: today, result: "skip" },
        { id: "met", day: "2026-12-30", result: "done" },
      ],
    },
    today,
  );
  assert.deepEqual(
    result.map((r) => [r.id, r.result]),
    [
      ["open", undefined],
      ["skip", "skip"],
      ["done", "done"],
    ],
  );
});
