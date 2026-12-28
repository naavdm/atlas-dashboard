import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { dailyTime } = await moduleAt("src/shared/time-ledger.ts");
const { reviewTime } = await moduleAt("src/lib/review-time.ts");
const { createClock } = await moduleAt("src/lib/zoned.ts");
const clock = createClock("Europe/Amsterdam");
const day = "2026-03-29";
const { start, end } = clock.bounds(day);
const minute = 60000;
const entry = (id, project, from, minutes, extra = {}) => ({
  data: { id, title: id, project, kind: "manual", at: new Date(from).toISOString(), minutes, ...extra },
});
const span = (id, project, from, until) =>
  entry(id, project, from, (until - from) / minute, {
    blocks: [{ from, until }],
  });

test("credits cross-project overlap once and splits at the local midnight on short and long days", () => {
  for (const date of [day, "2026-10-25"]) {
    const { start, end } = clock.bounds(date);
    const daily = dailyTime(
      [
        span("before", "A", start - minute, start + 5 * minute),
        span("inside", "B", start, start + 4 * minute),
        span("after", "C", start + minute, end + minute),
      ],
      clock,
      end + minute,
    );
    const { projects, total } = reviewTime(daily, [], date, clock);
    assert.equal(total, end - start);
    assert.deepEqual(
      projects.map((p) => [p.project, p.ms]),
      [
        ["C", total - 5 * minute],
        ["A", 5 * minute],
      ],
    );
  }
});

test("task identity survives moves and renamed or missing tasks, preserves saved project and unassigned time", () => {
  const daily = dailyTime(
    [
      entry("first", "Atlas", start, 20, { taskId: "a" }),
      entry("second", "Atlas", start, 10, { taskId: "a", kind: "focus" }),
      entry("third", "Atlas", start, 5, { taskId: "b" }),
      entry("old title", "", start, 6, { taskId: "removed" }),
      entry("other", "Unassigned", start, 2),
    ],
    clock,
    end,
  );
  const { projects, total } = reviewTime(
    daily,
    [
      { id: "a", title: "Renamed", project: "Elsewhere" },
      { id: "b", title: "Renamed" },
    ],
    day,
    clock,
  );
  assert.equal(total, 43 * minute);
  assert.deepEqual(
    projects.map((p) => p.project),
    ["Atlas", "", "Unassigned"],
  );
  assert.deepEqual(
    projects[0].rows.map((r) => [r.title, r.ms, r.count]),
    [
      ["Renamed", 30 * minute, 2],
      ["Renamed", 5 * minute, 1],
    ],
  );
  assert.equal(projects[1].rows[0].title, "old title");
});

test("retains seconds and pauses, excludes future, previous and next day entries", () => {
  const records = [
    entry("past", "", start - 1, 15),
    entry("next", "", end, 20),
    entry("paused", "", start, 1, {
      kind: "timer",
      blocks: [
        { from: start, until: start + 500 },
        { from: start + 3000, until: start + 4300 },
      ],
    }),
  ];
  assert.deepEqual(reviewTime(dailyTime(records, clock, start + 4000), [], day, clock), {
    projects: [],
    total: 0,
  });
  assert.equal(reviewTime(dailyTime(records, clock, end), [], day, clock).total, 1800);
});

const { reviewPlan } = await moduleAt("src/lib/review-time.ts");
const planned = (id, minutes, extra = {}) => ({
  id,
  title: "Same name",
  project: "New",
  meta: { planned: day, minutes },
  ...extra,
});
const linked = (taskId, minutes, project = "") =>
  entry("log-" + taskId + project, project, start, minutes, { taskId });
const compare = (tasks, records) => {
  const report = reviewTime(dailyTime(records, clock, end), tasks, day, clock);
  const plan = reviewPlan(report, tasks, day, clock);
  assert.equal(plan.tracked + plan.outside + plan.unestimated + plan.unlinked, report.total);
  return plan;
};

test("compares estimates once by ID, across projects, including completed, due and blocked tasks", () => {
  const tasks = [
    planned("unlogged", 10),
    planned("due", 20, { dueDate: day, meta: { minutes: 20 } }),
    planned("block", 45, { meta: { block: { day }, minutes: 45 } }),
    planned("closed", 15, { completedAt: new Date(start).toISOString(), dueDate: day }),
    planned("other", 30, { meta: { minutes: 30 }, completedAt: new Date(start).toISOString() }),
    planned("yesterday", 80, { completedAt: new Date(start - 1).toISOString() }),
    planned("unknown", 0),
  ];
  const result = compare(tasks, [
    linked("due", 11, "Old"),
    linked("due", 14, "New"),
    linked("block", 42),
    linked("closed", 26),
    linked("other", 22),
    linked("yesterday", 4),
    linked("unknown", 12),
    linked("deleted", 10),
    entry("Same name", "New", start, 8),
  ]);
  assert.equal(result.planned, 90 * minute);
  assert.equal(result.tracked, 93 * minute);
  assert.equal(result.outside, 26 * minute);
  assert.equal(result.missing, 1);
  assert.equal(result.unestimated, 12 * minute);
  assert.equal(result.unlinked, 18 * minute);
  assert.deepEqual(
    result.rows.map((r) => [r.id, r.ms / minute, r.done]),
    [
      ["closed", 26, true],
      ["due", 25, false],
      ["block", 42, false],
      ["unlogged", 0, false],
    ],
  );
});

test("reuses exact credits across midnight and overlapping timed sessions", () => {
  const attach = (item, taskId) => ({ data: { ...item.data, taskId } });
  const result = compare(
    [planned("a", 5), planned("b", 10)],
    [
      attach(span("a", "One", start - minute, start + 5 * minute + 900), "a"),
      attach(span("b", "Two", start + minute, start + 6 * minute), "b"),
      linked("a", 1, "Extra"),
    ],
  );
  assert.equal(result.tracked, 7 * minute);
  assert.equal(result.rows[0].ms, 6 * minute + 900);
  assert.equal(result.rows[1].ms, minute - 900);
});

test("changes estimates and day membership without inventing time for empty plans", () => {
  const source = [linked("a", 14)];
  assert.equal(compare([], source).unlinked, 14 * minute);
  assert.equal(compare([planned("a", 0)], source).unestimated, 14 * minute);
  assert.equal(compare([planned("a", 44)], source).planned, 44 * minute);
  assert.equal(
    compare([planned("a", 44, { meta: { planned: "2026-03-30", minutes: 44 } })], source).outside,
    14 * minute,
  );
  assert.equal(compare([planned("a", 10)], []).rows[0].ms, 0);
});

test("original credits follow IDs after rescheduling or deletion and keep estimates for the correct day", async () => {
  const { planChanges } = await moduleAt("src/lib/day-review.ts");
  const tomorrow = "2026-03-30";
  const original = {
    day,
    savedAt: new Date(start + 60000).toISOString(),
    tasks: [
      { id: "a", minutes: 60 },
      { id: "b", minutes: 35 },
      { id: "c", minutes: 15 },
      { id: "d", minutes: 0, reserved: tomorrow },
    ],
  };
  const tasks = [
    planned("a", 30),
    planned("b", 60, { meta: { planned: tomorrow, minutes: 60 } }),
    planned("d", 0, { dueDate: day, meta: { planned: tomorrow } }),
    planned("e", 20),
    planned("f", 15, { completedAt: new Date(start).toISOString() }),
  ];
  const report = reviewTime(
    dailyTime([linked("a", 40), linked("b", 10), linked("c", 5), linked("e", 15)], clock, end),
    tasks,
    day,
    clock,
  );
  const result = reviewPlan(report, tasks, day, clock, original);
  assert.equal(result.planned, 110 * minute);
  assert.equal(result.tracked, 55 * minute);
  assert.equal(result.outside, 15 * minute);
  assert.equal(result.unlinked, 0);
  assert.equal(result.missing, 1);
  assert.equal(result.rows.find((row) => row.id === "c").title, "Removed task");
  assert.deepEqual(
    planChanges(original, tasks, clock).map((x) => [x.id, x.status, x.previous]),
    [
      ["a", undefined, 60],
      ["b", "Postponed", 35],
      ["c", "Removed", undefined],
      ["e", "Added", undefined],
    ],
  );
  assert.equal(reviewPlan(report, tasks, day, clock, { ...original, day: tomorrow }).planned, 65 * minute);
});
