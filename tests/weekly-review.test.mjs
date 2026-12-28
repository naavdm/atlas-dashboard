import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { dailyTime } = await moduleAt("src/shared/time-ledger.ts");
const { weeklyReview, groupOutside } = await moduleAt("src/lib/weekly-review.ts");
const { createClock } = await moduleAt("src/lib/zoned.ts");
const clock = createClock("Europe/Amsterdam");
const minute = 60000;
const last = "2026-03-29",
  first = "2026-03-23";
const items = ["a", "b", "c", "d"].map((id) => ({
  id,
  title: "Same title",
  project: id === "b" ? "Orbit" : "Current",
  meta: { minutes: 500, planned: last },
}));
const plan = (day, values) => ({
  day,
  tasks: Object.entries(values).map(([id, minutes]) => ({ id, minutes })),
});
const log = (day, taskId, minutes) => ({
  at: day + "T08:00:00Z",
  taskId,
  creditedMs: minutes * minute,
  title: "Private history",
  project: "Old",
});
const run = (logs, originalDays) => weeklyReview(logs, { items, originalDays }, last, clock);

test("missing plans never reconstruct old estimates from the current task list", () => {
  const week = run([log(first, "a", 40), log("2026-03-22", "a", 25), log("2026-03-30", "a", 70)]);
  assert.equal(week.first, first);
  assert.equal(week.days.length, 7);
  assert.equal(week.total, 40 * minute);
  assert.equal(week.noPlan, week.total);
  assert.equal(week.coverage, 0);
  assert.equal(week.meanError, null);
  assert.equal(week.outside, 0);
  assert.deepEqual(week.projects, []);
});
test("each credited minute belongs to exactly one category", () => {
  const week = run(
    [
      log(first, "a", 40),
      log(last, "a", 20),
      log(last, "b", 30),
      log(last, "c", 10),
      log(last, "unknown", 7),
      log(last, undefined, 12),
    ],
    [plan(last, { a: 60, b: 0 })],
  );
  assert.equal(week.coverage, 1);
  assert.deepEqual(
    [week.planned, week.matched, week.unestimated, week.outside, week.unlinked, week.noPlan].map(
      (t) => t / minute,
    ),
    [60, 20, 30, 10, 19, 40],
  );
  assert.equal(week.total, week.matched + week.unestimated + week.outside + week.unlinked + week.noPlan);
  assert.equal(week.days[0].plan, null);
  assert.equal(week.days[6].plan.missing, 1);
});
test("daily errors do not cancel out or count missing logs, even for a repeated task", () => {
  const week = run(
    [log(first, "a", 30), log(last, "a", 40), log(last, "a", 50), log(last, "b", 95)],
    [plan(first, { a: 60, d: 120 }), plan(last, { a: 60, b: 80 })],
  );
  assert.equal(week.meanError, 25 * minute);
  assert.equal(week.samples, 3);
  assert.equal(week.estimated, 4);
  assert.deepEqual(
    week.projects.map((p) => [p.name, p.estimate / minute, p.ms / minute]),
    [
      ["Orbit", 80, 95],
      ["Current", 240, 120],
    ],
  );
});
test("deleted tasks retain their daily budgets without resurfacing a historical title", () => {
  const week = run([log(last, "removed", 20)], [plan(last, { removed: 40 })]);
  assert.equal(week.days[6].plan.rows[0].title, "Removed task");
  assert.doesNotMatch(JSON.stringify(week), /Private history|Old/);
  assert.equal(week.matched, 20 * minute);
  assert.equal(week.projects[0].name, "");
  assert.equal(run([], [plan(last, { a: 60 })]).meanError, null);
});
test("overlapping timers on both DST changes credit only the selected local week", () => {
  for (const day of [last, "2026-10-25"]) {
    const { start, end } = clock.bounds(day);
    const row = (id, from, until) => ({
      data: {
        id,
        taskId: "a",
        project: "Orbit",
        title: id,
        kind: "manual",
        at: new Date(from).toISOString(),
        minutes: (until - from) / minute,
        blocks: [{ from, until }],
      },
    });
    const credits = dailyTime(
      [row("1", start, end + 20 * minute), row("2", end - 60 * minute, end + 30 * minute)],
      clock,
      end + 60 * minute,
    );
    const week = weeklyReview(credits, { items, originalDays: [plan(day, { a: 60 })] }, day, clock);
    assert.equal(week.total, end - start);
    assert.equal(week.matched, end - start);
  }
});

test("outside work reconciles by day, original project and task ID, even with repeated titles", () => {
  const week = run(
    [
      log(first, "a", 20),
      log(first, "b", 10),
      log(last, "a", 55),
      log(last, "b", 18),
      { ...log(last, "d", 30), project: "" },
      { ...log(last, "d", 5), project: "No project recorded" },
      log(last, "deleted", 11),
      log(last, undefined, 12),
      log("2026-03-26", "b", 60),
    ],
    [plan(first, { c: 20 }), plan(last, { a: 0 })],
  );
  assert.equal(week.outside, 83 * minute);
  assert.equal(week.unlinked, 23 * minute);
  assert.equal(week.noPlan, 60 * minute);
  const result = groupOutside(week.outsideEntries, "task");
  assert.deepEqual(
    result.groups.map((g) => [g.key, g.ms / minute]),
    [
      ["d", 35],
      ["b", 28],
      ["a", 20],
    ],
  );
  const projects = groupOutside(week.outsideEntries, "project");
  assert.deepEqual(
    projects.groups.map((g) => [g.key, g.ms / minute]),
    [
      ["Old", 48],
      ["", 30],
      ["No project recorded", 5],
    ],
  );
  for (const by of ["task", "project"]) {
    assert.equal(groupOutside(week.outsideEntries, by).total, week.outside);
    for (const { day, plan } of week.days) {
      assert.equal(groupOutside(week.outsideEntries, by, day).total, plan?.outside ?? 0);
    }
  }
});
test("a single record keeps its ID across midnight, excludes overlap, and only counts on eligible days", () => {
  const { start } = clock.bounds(last);
  const prior = "2026-03-28";
  const span = (id, taskId, from, until) => ({
    data: {
      id,
      taskId,
      project: "A",
      title: id,
      kind: "timer",
      at: new Date(from).toISOString(),
      minutes: (until - from) / minute,
      blocks: [{ from, until }],
    },
  });
  const daily = dailyTime(
    [
      span("earlier", "c", start - 30 * minute, start - 10 * minute),
      span("crossing", "a", start - 20 * minute, start + 40 * minute),
    ],
    clock,
    start + 50 * minute,
  );
  const both = run(daily, [plan(prior, { c: 10 }), plan(last, { c: 15 })]);
  assert.deepEqual(
    both.outsideEntries.map((r) => [r.record.id, r.day, r.record.creditedMs / minute]),
    [
      ["crossing", prior, 10],
      ["crossing", last, 40],
    ],
  );
  const one = run(daily, [plan(prior, { c: 10 }), plan(last, { a: 0 })]);
  assert.equal(one.outside, 10 * minute);
  assert.equal(one.outsideEntries.length, 1);
  assert.equal(one.unestimated, 40 * minute);
});
