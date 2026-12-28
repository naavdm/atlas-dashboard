import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";

const { routineWindow, routineHistory } = await moduleAt("src/shared/routine-plan.ts");
const { goalMetrics, goalAmount, goalPair, dateKey, routineTime, goalTaskDay } =
  await moduleAt("src/studio/metrics.ts");
const { newPlanner } = await moduleAt("src/shared/planner.ts");
const { todoCommand } = await moduleAt("src/shared/todos.ts");
const goal = (extra = {}) => ({
  id: uuid(),
  title: "Launch",
  description: "",
  color: "mint",
  source: "linked",
  target: 2,
  unit: "tasks",
  project: "",
  parent: null,
  routine: null,
  archived: false,
  due: null,
  ...extra,
});
const req = (expectedRevision) => ({ expectedRevision, requestId: uuid() });
const change = (ids, toggleGoal, expectedRevision, expectedPlanner) => ({
  ...req(expectedRevision),
  action: "batch",
  ids,
  patch: { toggleGoal, expectedPlanner },
});

test("daily totals agree with individual task evidence across dates, projects, renamed groups and explicit links", () => {
  const planner = newPlanner();
  const linked = goal(),
    other = goal();
  const today = "2025-11-03";
  const rows = [
    ["2025-11-01", "g:" + linked.id, null],
    [today, "Orbit", linked.id],
    [today, "", linked.id],
    [today, "Orbit", other.id],
    ["2025-11-04", "Orbit", linked.id],
    [null, "Orbit", linked.id],
  ];
  const items = rows.map(([day, project, id]) => ({
    project,
    meta: { goal: id },
    completedAt: day && day + "T10:00:00",
  }));
  const reading = (g, scope = items, through = today) =>
    goalMetrics(g, planner, { items: scope }, through).value;
  for (const g of [
    linked,
    other,
    goal({ source: "tasks" }),
    goal({ source: "tasks", project: "Orbit" }),
    goal({ source: "tasks", start: today }),
  ]) {
    const expected = items.filter((t) => goalTaskDay(g, t, today)).length;
    assert.equal(reading(g), expected);
    assert.equal(
      reading(g, items, "2025-11-02"),
      items.filter((t) => goalTaskDay(g, t, "2025-11-02")).length,
    );
  }
  const changed = items.map((t) => ({ ...t, project: t.project === "Orbit" ? "Probe" : t.project }));
  assert.equal(reading(linked, changed), 2);
  assert.equal(reading(goal({ source: "tasks", project: "Orbit" }), changed), 0);
  assert.equal(reading(goal({ source: "tasks", project: "Probe" }), changed), 2);
  planner.time = items
    .filter((t) => t.completedAt)
    .map((t) => ({
      data: {
        id: uuid(),
        at: t.completedAt,
        minutes: 30,
        project: t.project,
        goalId: t.meta.goal,
        kind: "manual",
      },
    }));
  assert.equal(reading({ ...linked, source: "linkedTime" }), 1);
  assert.equal(reading(goal({ source: "focus", project: "Orbit" })), 1);
  assert.equal(reading(goal({ source: "focus" })), 2);
  assert.equal(reading(goal({ source: "focus", start: today })), 1.5);
});

test("unloaded task evidence never becomes a new zero and small amounts remain visible", () => {
  const planner = newPlanner();
  for (const source of ["linked", "tasks", "milestones", "project"]) {
    const reading = goalMetrics(goal({ source }), planner, undefined, "2026-12-17");
    assert(!reading.available);
    assert.deepEqual(reading.series, []);
  }
  const manual = goal({ source: "manual", unit: "km" });
  planner.progress.push({ id: manual.id, day: "2026-12-16", value: 0.001 });
  const reading = goalMetrics(manual, planner, undefined, "2026-12-17");
  assert(reading.available);
  assert.equal(reading.value, 0.001);
  assert.notEqual(goalAmount(manual, reading.value), "0 km");
  assert.equal(goalAmount(goal(), 1), "1 task");
  assert.equal(goalAmount(goal({ source: "habit", unit: "checks" }), 1), "1 check");
  assert.equal(goalAmount(goal({ source: "manual", unit: "notes" }), 1), "1 notes");
  const hours = goal({ source: "linkedTime", unit: "hours", target: 1 });
  assert.equal(goalPair(hours, 3599 / 3600), "59m 59s / 1h");
  assert.equal(goalAmount(hours, 1 / 3600), "1s");
  assert.equal(goalAmount(hours, 0.5), "30m");
  assert.equal(goalAmount(hours, 1.5), "1h 30m");
  assert.equal(goalAmount(hours, 0), "0m");
});

test("routine time shares net credited minutes, and subgoals cannot generate daily completion notices", () => {
  const id = uuid(),
    p = newPlanner();
  const root = goal({ source: "subgoals", unit: "%", target: 100 });
  const sub = goal({ source: "linkedTime", unit: "hours", target: 0.5, parent: root.id });
  const first = new Date(2024, 2, 12, 10).getTime();
  const today = dateKey(first);
  const make = (from, until, more = {}) => ({
    data: {
      id: uuid(),
      kind: "manual",
      at: new Date(from).toISOString(),
      minutes: (until - from) / 60000,
      blocks: [{ from, until }],
      ...more,
    },
  });
  p.goals = [{ data: root }, { data: sub }];
  p.time = [
    make(first, first + 30 * 60_000),
    make(first + 15 * 60_000, first + 60 * 60_000, { routineId: id, goalId: sub.id }),
  ];
  assert.equal(routineTime(id, p.time, today, today), "30m");
  assert.equal(routineTime(id, p.time, "2024-03-13", "2024-03-20"), null);
  assert.equal(routineTime(uuid(), p.time, today, today), null);
  assert.equal(goalMetrics(sub, p, undefined, today).value, 0.5);
  assert.equal(goalMetrics(root, p, undefined, today).percent, 100);
  assert.deepEqual(goalMetrics(root, p, undefined, "2024-04-04").series, []);
  assert.equal(p.checks.length, 0);
});

test("task link review is atomic across edits, other goals, retries, unlinking and restart", async (t) => {
  const { send, restart } = await isolated(t);
  const a = goal(),
    b = goal({ title: "Other" });
  const edit = (expectedRevision, data) =>
    send("planner", { ...req(expectedRevision), change: { action: "goals", data } });
  await edit(0, a);
  await edit(1, b);
  const ids = [uuid(), uuid(), uuid()];
  const tasks = () => send("todos");
  for (const [i, id] of ids.entries()) {
    await send("todos", {
      ...req(i),
      action: "create",
      id,
      title: "Release " + i,
      project: "Orbit",
      dueDate: "2028-04-04",
      meta: {
        minutes: 45,
        planned: "2028-04-01",
        block: { day: "2028-04-02", from: "10:00", until: "10:45" },
        goal: i === 0 ? b.id : null,
        tags: ["ship"],
        depends: i === 0 ? [] : [ids[0]],
        checklist: [{ title: "Check brief", done: true }],
      },
    });
  }
  const original = await tasks();
  const picked = ids.slice(1);
  const originalRequest = change(picked, a.id, 3, 2);
  assert(!todoCommand.safeParse({ ...originalRequest, patch: { toggleGoal: a.id } }).success);
  assert(!todoCommand.safeParse({ ...originalRequest, ids: [ids[1], ids[1]] }).success);
  await send("todos", change([...picked, ids[0]], a.id, 3, 2), 409);
  await send("todos", change([...picked, uuid()], a.id, 3, 2), 409);
  await send("todos", change(picked, uuid(), 3, 2), 409);
  await edit(2, { ...a, target: 3 });
  await send("todos", originalRequest, 409);
  await edit(3, { ...a, archived: true });
  await send("todos", change(picked, a.id, 3, 4), 409);
  assert.deepEqual(await tasks(), original);
  await edit(4, a);
  const done = await send("todos", { ...req(3), action: "complete", id: ids[0], done: true });
  await send("todos", change(picked, a.id, 3, 5), 409);
  assert.deepEqual(await tasks(), done);
  const request = change(picked, a.id, 4, 5);
  const saved = await send("todos", request);
  assert.equal(saved.revision, 5);
  assert.deepEqual(
    saved.items,
    done.items.map((t) => ({ ...t, meta: { ...t.meta, goal: t.id === ids[0] ? b.id : a.id } })),
  );
  const completed = await send("todos", { ...req(5), action: "complete", id: ids[2], done: true });
  const metrics = (todos) => goalMetrics(a, newPlanner(), todos, dateKey(Date.now()));
  assert.equal(metrics(completed).percent, 50);
  await edit(5, { ...a, title: "Ship" });
  await restart();
  assert.deepEqual(await send("todos", request), completed);
  const without = await send("todos", change([ids[2]], a.id, 6, 6));
  assert.equal(metrics(without).value, 0);
  assert.deepEqual(
    without.items,
    completed.items.map((t) => (t.id === ids[2] ? { ...t, meta: { ...t.meta, goal: null } } : t)),
  );
  const mixed = await send("todos", change(picked, a.id, 7, 6));
  assert.equal(metrics(mixed).value, 1);
  assert.equal(mixed.items.find((t) => t.id === ids[1]).meta.goal, null);
  await send("planner", { ...req(6), change: { action: "remove", collection: "goals", id: a.id } });
  const removed = await tasks();
  await send("todos", change(picked, a.id, removed.revision, 7), 409);
  assert.deepEqual(await tasks(), removed);
  assert.equal(removed.items.find((t) => t.id === ids[0]).meta.goal, b.id);
  assert(!removed.items.some((t) => t.meta.goal === a.id));
});

test("routine history reaches old checks, respects rest days and keeps the current streak independent", () => {
  const id = uuid(),
    today = "2026-12-17";
  const r = {
    id,
    start: "2026-10-12",
    schedule: { unit: "week", every: 1, weekdays: [0, 2, 4] },
    archived: false,
  };
  const checks = [
    { id, day: "2024-02-29", result: "done" },
    { id, day: "2026-11-04", result: "skip" },
    { id, day: "2026-12-14", result: "done" },
    { id, day: "2026-12-16", result: "done" },
    { id: uuid(), day: "2023-01-01", result: "done" },
  ];
  const recent = routineWindow(r, checks, today, today);
  assert.equal(recent.first, "2024-02-29");
  assert.deepEqual(recent.slots, routineHistory(r, checks, today).slots);
  assert.equal(recent.next, null);
  const older = routineWindow(r, checks, today, recent.previous);
  assert.equal(older.next, today);
  assert.equal(older.last, "2026-11-19");
  assert.equal(older.skipped, 1);
  assert.equal(older.slots.find((s) => s.date === "2026-11-01").state, "off");
  assert.equal(older.slots.find((s) => s.date === "2026-11-02").state, "missed");
  const leap = routineWindow(r, checks, today, "2024-02-29");
  assert.equal(leap.previous, null);
  assert.equal(leap.done, 1);
  assert.equal(leap.slots.at(-1).state, "done");
  assert.equal(routineHistory(r, checks, today).streak, 2);
  for (const date of ["2024-02-28", "2026-02-30", "2026-12-18", "", "invalid"]) {
    const invalid = routineWindow(r, checks, today, date);
    assert(!invalid.valid);
    assert.equal(invalid.last, today);
  }
  const flexible = { ...r, weeklyTarget: 1, schedule: { unit: "day", every: 1 } };
  assert.equal(routineWindow(flexible, checks, today, older.last).slots.at(-1).state, "optional");
  assert.equal(routineWindow(flexible, checks, today, today).slots.at(-1).state, "optional");
  assert.equal(routineHistory(flexible, checks, today).met, true);
  const archived = { ...r, archived: true };
  assert.equal(routineHistory(archived, checks, today).next, null);
  const archivedRows = routineWindow(archived, checks, today, today);
  assert.equal(archivedRows.slots.find((s) => s.date === "2026-12-11").state, "unrecorded");
  assert.equal(archivedRows.slots.find((s) => s.date === "2026-12-14").state, "done");
});
