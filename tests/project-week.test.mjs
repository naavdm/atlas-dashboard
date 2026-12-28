import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { projectWeek } = await moduleAt("src/lib/project-week.ts");
const { projectInstructions } = await moduleAt("src/lib/project-instructions.ts");
const { dailyTime } = await moduleAt("src/shared/time-ledger.ts");
const { createClock } = await moduleAt("src/lib/zoned.ts");
const { weeklyReview } = await moduleAt("src/lib/weekly-review.ts");
const clock = createClock("Europe/Amsterdam"),
  minute = 60000,
  first = "2026-03-23",
  last = "2026-03-29";
const items = ["a", "b", "c", "d"].map((id) => ({
  id,
  title: "Private duplicate title",
  project: id === "b" ? "Bridge" : "Orbit",
  meta: { minutes: 200 },
}));
const plan = (day, values) => ({
  day,
  tasks: Object.entries(values).map(([id, minutes]) => ({ id, minutes })),
});
const log = (day, taskId, minutes, project = "Orbit") => ({
  project,
  taskId,
  at: day + "T08:00:00Z",
  creditedMs: minutes * minute,
  title: "Private session",
});
const run = (entries, originalDays) => projectWeek(entries, { items, originalDays }, "Orbit", last, clock);

test("only recorded project hours count, including earlier periods across month boundaries", () => {
  const w = run(
    [
      log(first, "a", 20),
      log(last, "d", 30),
      log("2026-03-16", "a", 15),
      log("2026-03-22", "a", 50),
      log("2026-03-15", "a", 50),
      log("2026-03-30", "a", 50),
      log(last, "b", 10, "Bridge"),
      log(first, "a", 20, ""),
    ],
    [],
  );
  assert.equal(w.previous, 65 * minute);
  assert.equal(w.logged, 50 * minute);
  assert.equal(w.coverage, 0);
  assert.equal(w.buckets.noPlan, w.logged);
  assert.equal(w.buckets.outside, 0);
  assert.equal(w.rows.length, 0);
});
test("displayed time buckets reconcile, without guessing outside work on missing days", () => {
  const w = run(
    [
      log(first, "a", 50),
      log(first, "c", 10),
      log(first, "d", 20),
      log(first, "removed", 15),
      log(first, undefined, 25),
      log(last, "d", 35),
    ],
    [plan(first, { a: 30, c: 0 })],
  );
  assert.deepEqual(w.buckets, {
    estimated: 50 * minute,
    unestimated: 10 * minute,
    outside: 20 * minute,
    unlinked: 40 * minute,
    noPlan: 35 * minute,
  });
  assert.equal(
    Object.values(w.buckets).reduce((a, b) => a + b),
    w.logged,
  );
  assert.equal(w.days[0].entries.length, 5);
  assert.equal(w.days[6].buckets.noPlan, 35 * minute);
  assert.equal(w.coverage, 1);
});
test("same-title tasks, repeated budgets, missing logs and overruns agree with Insights", () => {
  const entries = [log(first, "a", 90), log(first, "c", 10), log(last, "a", 15)];
  const originalDays = [plan(first, { a: 60, c: 40 }), plan(last, { a: 45, d: 30 })];
  const w = run(entries, originalDays);
  const summary = weeklyReview(entries, { items, originalDays }, last, clock).projects[0];
  assert.equal(w.planned, summary.estimate);
  assert.equal(w.matched, summary.ms);
  assert.equal(w.rows.length, 4);
  assert.equal(w.overruns, 1);
  assert.equal(w.over, 30 * minute);
  assert.equal(w.rows[0].day, first);
  assert.equal(w.rows[0].id, "a");
  assert.equal(w.rows[3].ms, 0);
});
test("moved and deleted tasks do not rewrite recorded time or invent a plan link", () => {
  const w = run(
    [log(last, "b", 10), log(last, "a", 20, "Bridge"), log(last, "a", 15), log(last, "removed", 8)],
    [plan(last, { a: 30, b: 45, removed: 25 })],
  );
  assert.equal(w.logged, 33 * minute);
  assert.equal(w.matched, 35 * minute);
  assert.equal(w.rows[0].other, 20 * minute);
  assert.equal(w.rows.length, 1);
  assert.equal(w.moved, true);
  assert.equal(w.over, 5 * minute);
  assert.equal(w.buckets.estimated, 33 * minute);
});
test("overlap attribution precedes project selection and respects local midnight and DST", () => {
  const { start } = clock.bounds(last);
  const span = (id, project, from, until) => ({
    data: {
      id,
      project,
      taskId: "a",
      title: id,
      kind: "timer",
      at: new Date(from).toISOString(),
      minutes: (until - from) / minute,
      blocks: [{ from, until }],
    },
  });
  const daily = dailyTime(
    [
      span("prior", "Bridge", start - 30 * minute, start - 10 * minute),
      span("cross", "Orbit", start - 20 * minute, start + 180 * minute),
    ],
    clock,
    start + 181 * minute,
  );
  const w = run(daily, [plan(last, { a: 120 })]);
  assert.equal(w.logged, 190 * minute);
  assert.equal(w.days[5].logged, 10 * minute);
  assert.equal(w.days[6].logged, 180 * minute);
  assert.equal(w.over, 60 * minute);
});
test("session rules are scoped, use only allowed report fields, and keep aggregate sharing opt-in", () => {
  const w = run([log(last, "a", 30)], []);
  for (const mode of ["mcp", "report"]) {
    const name = 'Orbit "A"';
    const text = projectInstructions(name, mode);
    assert.ok(text.includes(JSON.stringify(name)));
    assert.ok(!text.includes(last));
    const brief = projectInstructions(name, mode, w);
    assert.ok(!brief.includes("Private"));
    if (mode === "mcp") {
      // A reusable rule must never keep sending last week's totals.
      assert.equal(brief, text);
    } else {
      const data = JSON.parse(brief.split("\n").at(-1));
      assert.equal(data.logged, 30);
      assert.equal(data.outside, null);
      assert.equal(data.estimated, null);
    }
    assert.equal(brief.includes("observedAt"), mode === "report");
    assert.equal(brief.includes("atlas_propose_progress"), mode === "mcp");
  }
  assert.equal(projectInstructions("api_key=abcdefghijk", "mcp", w), null);
});
