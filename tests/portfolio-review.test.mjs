import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { reviewPortfolio, incomingReports, reviewOrder, lead } = await moduleAt("src/lib/portfolio-review.ts");
const { portfolio } = await moduleAt("src/shared/portfolio.ts");
const { addHistory, captureProgressBefore } = await moduleAt("src/project-history.ts");
const { createClock } = await moduleAt("src/lib/zoned.ts");
const clock = createClock("Europe/Amsterdam"),
  today = "2026-03-31";
const at = (n) => "2026-03-" + String(n).padStart(2, "0") + "T12:00:00.000Z";
const project = (name, tracking = {}, extra = {}) => ({
  name,
  milestones: [],
  tracking: { method: "manual", manual: 61, ...tracking },
  ...extra,
});
const task = (project, id, extra = {}) => ({ id, title: "Task " + id, project, createdAt: at(12), ...extra });
const planner = { time: [], notes: [] };
const build = (projects, data = {}, p = planner, files = []) => {
  const all = { items: [], projects, ...data };
  return reviewPortfolio(portfolio(projects, all, today), all, today, p, files, clock);
};
const history = (name, points) =>
  points.map(([date, percent]) => ({
    name,
    percent,
    at: typeof date === "string" ? date : at(date),
    basis: "Manual estimate",
  }));
const has = (entry, signal) => entry.reasons.some((r) => r.signal === signal);

test("the seven local days include the spring DST boundary, with the latest close on each day", () => {
  const past = history("A", [
    [31, 61],
    [29, 54],
    [29, 42],
    ["2026-03-24T23:00:00.000Z", 38],
    ["2026-03-24T22:59:59.999Z", 32],
  ]);
  const a = build([project("A")], { history: past }).get("A");
  assert.deepEqual(a.change, { delta: 29, points: [32, 38, 38, 38, 38, 54, 54, 61] });
  assert.equal(a.lastDay, today);
  assert(!has(a, "quiet"));
});

test("no invented pace for an absent, mismatched, truncated or future baseline", () => {
  for (const rows of [
    [],
    [[30, 61]],
    [
      [30, 52],
      [22, 40],
    ],
    [
      [30, 61],
      [29, null],
      [22, 32],
    ],
    [
      ["2026-03-31T22:00:00Z", 61],
      [22, 40],
    ],
  ]) {
    const a = build([project("A")], { history: history("A", rows) }).get("A");
    assert.equal(a.change.delta, null);
    assert(!has(a, "gain") && !has(a, "loss"));
  }
  assert.equal(build([project("A", { method: "tasks" })]).get("A").change.delta, null);
});

test("real task saves measure completions, and stop comparing on scope replacement even at equal totals", () => {
  const p = project("A", { method: "tasks" });
  const data = { projects: [p], items: [task("A", "1"), task("A", "2")], reports: [], history: [] };
  const get = () => build([p], data).get("A");
  addHistory(data, at(18), new Map());
  let before = captureProgressBefore(data);
  data.items[0].completedAt = at(27);
  addHistory(data, at(27), before);
  assert.equal(get().change.delta, 50);
  before = captureProgressBefore(data);
  data.items[1] = task("A", "3");
  addHistory(data, at(28), before);
  assert.equal(get().change.delta, null);
  assert(!has(get(), "gain"));
  before = captureProgressBefore(data);
  data.items[1] = task("A", "2");
  addHistory(data, at(29), before);
  assert.equal(get().change.delta, null);
  data.history[0].reconciled = true;
  assert.equal(get().change.delta, null);
});

test("deadlines span today through +6, remove completed work, exclude archives, and preserve overlaps", () => {
  const p = project(
    "A",
    {},
    {
      target: "2026-03-30",
      milestones: [
        { title: "Ship", date: "2026-04-06" },
        { title: "Later", date: "2026-04-07" },
        { title: "Past", date: "2026-03-02", done: true },
      ],
    },
  );
  const result = build([p, project("B", {}, { archived: true })], {
    items: [
      task("A", "today", { dueDate: today }),
      task("A", "done", { dueDate: "2026-02-01", completedAt: at(2) }),
    ],
  });
  assert.equal(result.size, 1);
  assert.deepEqual(
    result.get("A").reasons.map((r) => r.title),
    ["A", "Task today", "Ship", "No recorded activity in 19 days"],
  );
  assert.equal(lead(result.get("A"), "soon").title, "Task today");
  const released = build([{ ...p, tracking: { status: "released" } }]).get("A");
  assert(!has(released, "overdue") && !has(released, "soon"));
});

test("prerequisites remain actionable across projects and clear after completion", () => {
  const a = project("A", { depends: ["B"], start: "2026-04-04" });
  const b = project("B", {}, { target: "2026-04-12" });
  const t = task("A", "a", { meta: { depends: ["b"] } });
  const before = task("B", "b");
  const view = () => build([a, b], { items: [t, before] }).get("A");
  const r = view().reasons;
  assert.equal(r[0].action.name, "B");
  assert.match(r[0].detail, /falls after start/);
  assert.equal(r[1].action.task, before);
  before.completedAt = at(29);
  b.tracking.status = "released";
  assert(!has(view(), "blocked"));
  t.meta.stage = "waiting";
  assert(has(view(), "blocked"));
});

test("quiet requires dated evidence, excludes future starts and paused projects, and respects actual work", () => {
  const a = project("A");
  const data = { history: history("A", [[24, 61]]) };
  const quiet = (p, data, plan) => has(build([p], data, plan).get("A"), "quiet");
  assert(quiet(a, data));
  assert(!quiet(a, {}));
  assert(!quiet(a, data, { time: [{ data: { project: "A", at: at(30) } }], notes: [] }));
  assert(!quiet(a, data, { time: [], notes: [{ data: { project: "A" }, modified: at(28) }] }));
  assert(!quiet(a, { ...data, reports: [{ project: "A", state: "accepted", reviewedAt: at(30) }] }));
  assert(!quiet(a, { ...data, items: [task("A", "a", { completedAt: at(30) })] }));
  assert(!quiet(project("A", { status: "paused" }), data));
  assert(!quiet(project("A", { start: "2026-04-02" }), data));
  assert(!quiet(project("A", { manual: 100 }), data));
  assert(
    !has(
      reviewPortfolio(portfolio([a], { items: [] }, today), { ...data, items: [] }, today).get("A"),
      "quiet",
    ),
  );
});

test("pending and incoming reports remain separate, deduplicate identical instants and never approve", () => {
  const pending = { project: "A", agent: "Hermes", observedAt: at(29), percent: 96, state: "pending" };
  const repeat = { ...pending, observedAt: "2026-03-29T14:00:00+02:00" };
  const other = { ...pending, agent: "Codex" };
  const incoming = incomingReports([{ data: { reports: [repeat, other] } }], [pending]);
  assert.deepEqual(incoming, [other]);
  const a = build(
    [project("A", { method: "agent" }, { id: "real" })],
    { reports: [pending] },
    planner,
    incoming,
  ).get("A");
  assert.equal(a.row.tracked.value, null);
  assert.deepEqual(
    a.reasons.map((r) => r.action.section),
    ["reports", "incoming"],
  );
  assert.equal(pending.state, "pending");
});
test("sort by largest gain, largest decline or highest priority rather than current percent", () => {
  const projects = ["A", "B", "C", "D"].map((name) => project(name));
  const map = build(projects, {
    history: [52, 15, 75, 85].flatMap((pct, i) =>
      history(projects[i].name, [
        [28, 61],
        [23, pct],
      ]),
    ),
  });
  const order = (focus, items = [...map.values()]) =>
    items.sort((a, b) => reviewOrder(a, b, focus)).map((r) => r.row.p.name);
  assert.deepEqual(order("all"), ["D", "C", "B", "A"]);
  assert.deepEqual(order("gain", [map.get("A"), map.get("B")]), ["B", "A"]);
});
test("My Day only offers unscheduled actionable work on a ready project", () => {
  const data = {
    items: [
      task("A", "ok"),
      task("A", "dependent", { meta: { depends: ["ok"] } }),
      task("A", "waiting", { meta: { depends: [], stage: "waiting" } }),
      task("A", "planned", { meta: { depends: [], planned: "2026-04-04" } }),
      task("A", "fixed", { meta: { depends: [], block: { day: today } } }),
      task("A", "done", { completedAt: at(29) }),
    ],
  };
  assert.deepEqual([...build([project("A")], data).get("A").ready], ["ok"]);
  for (const tracking of [
    { manual: 100 },
    { depends: ["B"] },
    { status: "paused" },
    { status: "blocked" },
    { blockers: "Waiting" },
    { start: "2026-04-02" },
  ]) {
    assert.equal(build([project("A", tracking)], data).get("A").ready.size, 0);
  }
});
test("legacy task counts cannot prove a stable task list and no ID is required for an older saved project's inbox", () => {
  const p = project("A", { method: "tasks" });
  const data = {
    items: [task("A", "one"), task("A", "two", { completedAt: at(28) })],
    history: [
      { name: "A", percent: 50, basis: "1 / 2 tasks", at: at(28) },
      { name: "A", percent: 0, basis: "0 / 2 tasks", at: at(22) },
    ],
  };
  const item = build([p], data, planner, [{ project: "A" }]).get("A");
  assert.equal(item.change.delta, null);
  assert.equal(lead(item, "reports").action.section, "incoming");
});
