import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { createClock } = await moduleAt("src/lib/zoned.ts");
const utc = createClock("UTC");
const today = "2026-03-23"; // Monday
const date = (i) => new Date(Date.parse(today) + i * 86400000).toISOString().slice(0, 10);
const stamp = (i = 0, time = "08:00") => date(i) + "T" + time + ":00Z";
const now = Date.parse(stamp());
const task = (id, minutes, meta = {}) => ({
  id,
  title: id,
  project: "Orbit",
  dueDate: null,
  completedAt: null,
  meta: { minutes, depends: [], ...meta },
});
const event = (from, until, details = {}) => ({
  data: { id: "event", title: "Meeting", day: today, from, until, ...details },
});
const record = (taskId, minutes, i = -1, extra = {}) => ({
  data: {
    id: crypto.randomUUID(),
    taskId,
    project: "Orbit",
    minutes,
    kind: "manual",
    at: stamp(i),
    ...extra,
  },
});

const { capacityInsight } = await moduleAt("src/lib/insight-capacity.ts");
const project = (name, target = today) => ({ name, target, milestones: [] });
function inspect(items, options = {}) {
  const {
    projects = [project("Orbit"), project("Tools")],
    events = [],
    time = [],
    feeds = [],
    sources = [],
    at = now,
  } = options;
  return capacityInsight(
    today,
    { items, projects },
    { events, time },
    feeds,
    { sources },
    { startHour: 9, endHour: 17, refresh: "auto" },
    at,
    utc,
  )[0];
}
const pair = [task("A", 285), { ...task("B", 255), project: "Tools" }];
test("two individually viable deadlines share one working day. Moving a deadline, pausing and closing resolve the warning", () => {
  assert.equal(inspect([pair[0]]), undefined);
  assert.equal(inspect([pair[1]]), undefined);
  const result = inspect(pair);
  assert.equal(result.target, "Orbit");
  assert.equal(result.companion.target, today);
  assert.match(result.message, /2 projects.+1h/);
  assert.deepEqual(
    result.bars.map((b) => b.n),
    [540, 480],
  );
  for (const x of [
    { target: date(1) },
    { target: date(-1) },
    { target: null },
    { archived: true },
    { tracking: { status: "paused" } },
    { tracking: { status: "released" } },
  ])
    assert.equal(inspect(pair, { projects: [project("Orbit"), { ...project("Tools"), ...x }] }), undefined);
  assert.equal(inspect([{ ...pair[0], completedAt: stamp() }, pair[1]]), undefined);
  assert.equal(inspect([]), undefined);
});
test("credit actual work once, retain external reservations and fold overlapping events", () => {
  const block = { day: today, from: "09:00", until: "11:00" };
  const other = { ...task("Outside", 60, { block }), project: "Client" };
  const events = [event("10:30", "11:30"), event("11:00", "12:00")];
  const input = [{ ...pair[0], meta: { minutes: 285, block } }, pair[1], task("Unestimated", 0), other];
  const result = inspect(input, {
    events,
    time: [record("A", 30), record("B", 40, -1, { project: "Wrong" })],
  });
  assert.deepEqual(
    result.bars.map((b) => b.n),
    [510, 300],
  );
  assert.match(result.note, /1 task without/);
  assert.equal(inspect(pair, { time: [record("A", 60)] }), undefined);
  // An untimed local reminder is not a busy all-day calendar event.
  assert.equal(inspect(pair, { events: [event(null, null)] }).bars[1].n, 480);
  const eventHold = { start: Date.parse(today), end: Date.parse(date(1)), allDay: true, title: "Hold" };
  const feed = { id: "one", visible: true, provider: "file", importedAt: now, refreshed: now };
  for (const free of [false, true]) {
    const feeds = [{ ...feed, events: [{ ...eventHold, free }] }];
    assert.equal(inspect(pair, { feeds }).bars[1].n, free ? 480 : 0);
  }
  assert.equal(inspect(pair, { at: Date.parse(stamp(0, "11:29")) }).bars[1].n, 330);
});
test("a weekend deadline only counts working days and still checks calendar health", () => {
  const weekend = date(5);
  const at = Date.parse(stamp(5));
  const result = (feeds) =>
    capacityInsight(
      weekend,
      { items: pair, projects: [project("Orbit", weekend)] },
      { events: [], time: [] },
      feeds,
      { sources: [] },
      { startHour: 9, endHour: 17, refresh: "auto" },
      at,
      utc,
    );
  assert.equal(result([])[0].bars[1].n, 0);
  assert.deepEqual(
    result([{ id: "one", visible: true, provider: "file", importedAt: now, refreshed: now, events: [] }]),
    [],
  );
});
test("withhold the estimate on incomplete or expired feeds. Respect hidden calendars", () => {
  const feed = {
    id: "one",
    visible: true,
    provider: "file",
    importedAt: now - 86400001,
    refreshed: now,
    events: [],
  };
  assert.equal(inspect(pair, { feeds: [feed] }), undefined);
  assert.match(inspect(pair, { feeds: [{ ...feed, visible: false }] }).note, /1 hidden calendar/);
  const source = {
    config: { id: "two", source: "outlook", enabled: true, minutes: 0 },
    updated: now,
    checked: now,
    data: { calendar: [], warnings: ["omission"] },
  };
  assert.equal(inspect(pair, { sources: [source] }), undefined);
  assert.equal(inspect(pair, { sources: [{ ...source, error: "Offline" }] }), undefined);
  assert.ok(inspect(pair, { sources: [{ ...source, data: { calendar: [], warnings: [] } }] }));
});
