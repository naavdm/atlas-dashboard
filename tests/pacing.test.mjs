import { test } from "node:test";
import {randomUUID} from "node:crypto";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { goalPace } = await moduleAt("src/studio/metrics.ts");
const { agendaFor } = await moduleAt("src/studio/agenda.ts");
test("goal pace uses observed deltas, withholds speculative projections and distinguishes snapshots", () => {
  const data = [
    { day: "2026-04-04", value: 20 },
    { day: "2026-04-11", value: 50 },
    { day: "2026-04-18", value: 60 },
  ];
  const g = { target: 100, source: "manual" };
  const result = goalPace(g, data, "2026-04-18");
  assert.deepEqual(result, { weekly: 10, perWeek: 20, span: 14, forecast: "2026-05-02" });
  assert.equal(goalPace(g, data.slice(1), "2026-04-18").forecast, null);
  assert.equal(goalPace(g, data, "2026-04-26").forecast, null);
  assert.equal(goalPace({ ...g, source: "milestones" }, data, "2026-04-18").weekly, null);
  assert.equal(goalPace(g, [...data, { day: "2026-04-19", value: 1 }], "2026-04-19").forecast, null);
});
test("calendar mirrors uncopied open tasks from enabled connections only", () => {
  const row = { key: "123", title: "Hello", kind: "task", due: "2026-06-03" };
  const conn = {
    config: { id: "a", source: "google", enabled: true, label: "Home" },
    data: { items: [row] },
  };
  const get = (items) =>
    agendaFor(row.due, ["connected"], [], { items }, [], undefined, undefined, { sources: [conn] });
  assert.equal(get([]).length, 1);
  assert.equal(get([{ external: { key: "google:123" } }]).length, 0);
  conn.config.enabled = false;
  assert.equal(get([]).length, 0);
});

test("Linked project history follows verified percentages, last reading each day, withheld progress and as-of reports", async () => {
  const { goalMetrics } = await moduleAt("src/studio/metrics.ts");
  const goal = { source: "project", project: "Orbit", target: 60 };
  const data = {
    items: [],
    projects: [{ name: "Orbit", repository: "", milestones: [], tracking: { method: "manual", manual: 70 } }],
    history: [
      ["2026-03-19", 70],
      ["2026-03-17", 42],
      ["2026-03-17", 40],
      ["2026-03-03", 10],
    ].map(([day, percent]) => ({ name: "Orbit", at: day + "T12:00:00", percent })),
  };
  const current = goalMetrics(goal, {}, data, "2026-03-19");
  assert.equal(current.value, 70);
  assert(current.reached);
  assert.deepEqual(
    current.series.map((e) => e.value),
    [10, 42, 70],
  );
  assert.equal(goalMetrics(goal, {}, data, "2026-03-18", true).value, 42);
  assert.equal(goalMetrics(goal, {}, data, "2026-03-02", true).available, false);
  data.projects[0].tracking.method = "agent";
  const missing = goalMetrics(goal, {}, data, "2026-03-20");
  assert(!missing.available && !missing.reached);
  assert.equal(missing.forecast, null);
  assert.equal(missing.series.at(-1).value, 70);
  data.projects[0].tracking = { method: "manual", manual: 0 };
  assert(goalMetrics(goal, {}, data, "2026-03-20").available);
});
test("A goal window excludes earlier checks, time and tasks. A full hour counts exactly.", async () => {
  const { goalMetrics } = await moduleAt("src/studio/metrics.ts");
  const goal = { start: "2026-03-04", project: "", routine: "r", target: 1 };
  const days = ["2026-03-02", "2026-03-04"];
  const checks = days.map((day) => ({ id: "r", result: "done", day }));
  const time = days.flatMap((day) =>
    Array.from({ length: 6 }, () => ({
      data: { id: randomUUID(), minutes: 10, at: day + "T12:00:00", title: "Work", project: "", kind: "manual" },
    })),
  );
  const items = days.map((day) => ({ completedAt: day + "T12:00:00" }));
  for (const source of ["tasks", "habit", "focus"]) {
    const row = goalMetrics({ ...goal, source }, { checks, time }, { items }, days[1]);
    assert.equal(row.value, 1);
    assert(row.reached);
    assert.deepEqual(row.series, [{ day: days[1], value: 1 }]);
  }
});
