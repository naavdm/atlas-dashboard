import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { bufferHistory } = await moduleAt("src/lib/planning-buffer.ts");
const { fitDay } = await moduleAt("src/lib/day-fit.ts");
const { createClock } = await moduleAt("src/lib/zoned.ts");
const clock = createClock("UTC");
const today = "2025-02-20";
const date = (n) => new Date(Date.parse(today) - n * 86400000).toISOString().slice(0, 10);
const items = ["a", "b"].map((id) => ({ id, title: "Same", project: "Orbit" }));
const todos = {
  items,
  originalDays: Array.from({ length: 16 }, (_, i) => ({ day: date(i), tasks: [{ id: "a", minutes: 0 }] })),
};
function log(n, minutes, taskId = "b", from = 10) {
  const at = new Date(Date.parse(date(n)) + from * 3600000).toISOString();
  return {
    data: { id: n + "-" + from, at, minutes, taskId, kind: "manual", project: "Orbit", title: "work" },
  };
}
test("coverage includes linked zero days but ignores missing, unlinked, current and out-of-window history", () => {
  const data = { ...todos, originalDays: todos.originalDays.filter((p) => p.day !== date(6)) };
  const rows = [
    log(0, 240),
    log(1, 45),
    log(2, 20, "a"),
    log(3, 60, "missing"),
    log(4, 44, null),
    log(6, 22),
    log(15, 50),
  ];
  const result = bufferHistory(data, rows, today, clock);
  assert.equal(result.count, 2);
  assert.equal(result.suggested, null);
  assert.equal(result.days.length, 14);
  assert.equal(result.days[12].outside, 0);
  assert.equal(result.days[10].outside, null);
  assert.equal(bufferHistory(data, [...rows, log(14, 480)], today, clock).suggested, 45);
  assert.equal(bufferHistory({ items }, rows, today, clock).count, 0);
  assert.equal(bufferHistory(todos, [], today, clock).suggested, null);
});
test("median resists outliers and rounds only after averaging the two middle days", () => {
  const result = bufferHistory(todos, [log(1, 300), log(2, 39), log(3, 46), log(4, 20)], today, clock);
  assert.equal(result.suggested, 45);
  assert.equal(
    bufferHistory(
      todos,
      [1, 2, 3].map((n) => log(n, 90, "a")),
      today,
      clock,
    ).suggested,
    0,
  );
});
test("history splits overnight and resolves overlaps before calculating outside minutes", () => {
  const block = (n, hours, minutes) => {
    const row = log(n, minutes, "b", hours);
    const from = Date.parse(row.data.at);
    row.data.blocks = [{ from, until: from + 60000 * minutes }];
    return row;
  };
  const result = bufferHistory(todos, [block(2, 23.5, 90), block(1, 0.5, 60), log(3, 45)], today, clock);
  assert.deepEqual(
    result.days.slice(-3).map((d) => d.outside / 60000),
    [45, 30, 90],
  );
  assert.equal(result.suggested, 45);
});
const options = {
  day: today,
  now: Date.parse(today + "T08:00:00Z"),
  startHour: 9,
  endHour: 13,
  order: "priority",
  minutes: new Map(),
  skipped: new Set(),
  replace: new Set(),
};
const availability = { holds: [], warnings: [], occupied: [[600, 660]] };
const tasks = [60, 90, 30].map((estimate, i) => ({
  estimate,
  priority: "normal",
  id: String(i),
  title: String(i),
  project: "",
  dueDate: null,
  blocked: false,
}));
const fit = (params = {}) => fitDay(tasks, availability, { ...options, ...params }, clock);
test("keeps aggregate time open after commitments, fitting shorter work and respecting stricter limits", () => {
  const base = fit();
  assert.equal(base.total, 180);
  assert.deepEqual(fit({ buffer: 0 }), base);
  const draft = fit({ buffer: 45 });
  assert.equal(draft.capacity, 180);
  assert.equal(draft.total, 90);
  assert.equal(draft.rows[1].state, "buffer");
  assert.equal(draft.slots[1].block.from, "11:00");
  assert.equal(fit({ buffer: 45, limit: 60 }).total, 60);
  assert.equal(fit({ buffer: 45, limit: 180 }).total, 90);
  assert.equal(fit({ buffer: 180 }).total, 0);
  assert.deepEqual(availability.occupied, [[600, 660]]);
});
test("reduced availability, invalid choices and clock changes never produce unsafe new blocks", () => {
  for (const buffer of [181, -5, 2.4, NaN]) {
    const draft = fit({ buffer });
    assert.equal(draft.invalidBuffer, true);
    assert.equal(draft.total, 0);
  }
  const late = fit({ now: Date.parse(today + "T12:15:00Z"), buffer: 45 });
  assert.equal(late.capacity, 30);
  assert.equal(late.invalidBuffer, true);
  const dst = fitDay(
    tasks,
    availability,
    { ...options, day: "2025-03-30", buffer: 30 },
    createClock("Europe/Amsterdam"),
  );
  assert.equal(dst.capacity, null);
  assert.equal(dst.invalidBuffer, true);
  assert.equal(dst.total, 0);
});
