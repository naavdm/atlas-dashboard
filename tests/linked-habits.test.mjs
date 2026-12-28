import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
const { routineHistory, routineDue, weekStart } = await moduleAt("src/shared/routine-plan.ts");
const { goalMetrics } = await moduleAt("src/studio/metrics.ts");
const { newPlanner, plannerSchema } = await moduleAt("src/shared/planner.ts");
const { agendaFor } = await moduleAt("src/studio/agenda.ts");
const date = "2026-12-16",
  id = uuid(),
  at = date + "T10:00:00Z";
const routine = {
  id,
  title: "Walking",
  description: "",
  color: "mint",
  start: "2025-01-01",
  time: null,
  weeklyTarget: 2,
  schedule: { unit: "day", every: 1 },
  archived: false,
};
const row = (data) => ({ data, created: at, modified: at });
const goal = (source, more = {}) => ({
  id: uuid(),
  title: "Progress",
  source,
  target: 100,
  unit: "%",
  description: "",
  parent: null,
  archived: false,
  routine: null,
  due: null,
  project: "",
  color: "ocean",
  ...more,
});
const check = (day, result = "done") => ({ id, day: "2026-12-" + day, result });
const todos = { items: [], revision: 0 };
test("flexible targets close once per week, preserve an unfinished week and filter agenda without hiding extra check-ins", () => {
  const checks = [check("07"), check("09"), check("14"), check("15", "skip")];
  const open = routineHistory(routine, checks, date);
  assert.equal(weekStart("2027-01-01"), "2026-12-28");
  assert.equal(open.streak, 1);
  assert.equal(open.missed, 0);
  assert.equal(open.weekly, 1);
  assert.equal(open.due, true);
  const full = [...checks, check("16")];
  const met = routineHistory(routine, full, date);
  assert.equal(met.streak, 2);
  assert.equal(met.met, true);
  assert.equal(met.due, true);
  assert.equal(met.next, "2026-12-21");
  assert.equal(routineDue(routine, full, "2026-12-17"), false);
  assert.equal(routineDue(routine, full, "2026-12-21"), true);
  assert.equal(routineHistory(routine, full, "2026-12-28").streak, 0);
  const p = { ...newPlanner(), routines: [row(routine)], checks: full };
  assert.deepEqual(agendaFor("2026-12-17", ["routines"], [], todos, [], p), []);
  assert.equal(agendaFor("2026-12-21", ["routines"], [], todos, [], p).length, 1);
  assert(plannerSchema.safeParse(p).success);
  assert(!plannerSchema.safeParse({ ...p, routines: [row({ ...routine, weeklyTarget: 8 })] }).success);
  assert(
    !plannerSchema.safeParse({
      ...p,
      routines: [row({ ...routine, schedule: { unit: "month", day: 1, every: 1 } })],
    }).success,
  );
});
test("fixed dates preserve old skip behavior and never break before today ends", () => {
  const r = {
    ...routine,
    weeklyTarget: undefined,
    start: "2026-12-07",
    schedule: { unit: "week", weekdays: [0, 2, 4], every: 1 },
  };
  const checks = [check("07"), check("09", "skip"), check("11"), check("14")];
  const s = routineHistory(r, checks, date);
  assert.equal(s.streak, 3);
  assert.equal(s.best, 3);
  assert.equal(s.rate, 100);
  assert.equal(s.next, "2026-12-18");
  const tomorrow = routineHistory(r, checks, "2026-12-17");
  assert.equal(tomorrow.streak, 0);
  assert.equal(tomorrow.rate, 75);
  assert.equal(tomorrow.best, 3);
  assert.equal(routineHistory({ ...r, start: "2026-12-30" }, checks, date).next, "2026-12-30");
});
test("assigned time and subgoals use real ratios across units, with no synthetic target or historical totals", () => {
  const parent = goal("subgoals"),
    manual = goal("manual", { parent: parent.id, target: 5, unit: "books" });
  const time = goal("linkedTime", { target: 1, unit: "hours", parent: parent.id });
  const p = {
    ...newPlanner(),
    goals: [parent, manual, time].map(row),
    progress: [{ id: manual.id, day: date, value: 9 }],
    time: [
      row({ id: uuid(), at, minutes: 30, title: "Session", kind: "manual", project: "", goalId: time.id }),
      row({ id: uuid(), at, minutes: 500, title: "Other work", kind: "timer", project: "" }),
    ],
  };
  assert(plannerSchema.safeParse(p).success);
  assert.equal(goalMetrics(time, p, todos, date).value, 0.5);
  assert.equal(goalMetrics(parent, p, todos, date).value, 75);
  const empty = { ...p, progress: [] };
  assert.equal(goalMetrics(manual, empty, todos, date).available, false);
  assert.equal(goalMetrics(parent, empty, todos, date).available, false);
  const observed = { ...empty, progress: [{ id: manual.id, day: date, value: 0 }] };
  assert.equal(goalMetrics(manual, observed, todos, date).available, true);
  assert.equal(goalMetrics(parent, observed, todos, date).value, 25);
  assert.equal(goalMetrics(parent, p, todos, date).weekly, null);
  assert(!goalMetrics(parent, p, todos, date, true).available);
  assert(!goalMetrics(parent, { ...p, goals: [] }, todos, date).available);
  assert(
    !goalMetrics(
      parent,
      { ...p, goals: [...p.goals, row(goal("project", { parent: parent.id, project: "Absent" }))] },
      todos,
      date,
    ).available,
  );
});
test("routine checks count only completions and honor goal start", () => {
  const p = {
    ...newPlanner(),
    routines: [row(routine)],
    checks: [check("01"), check("14"), check("15", "skip"), check("16")],
  };
  const g = goal("habit", { routine: id, target: 4, unit: "checks", start: "2026-12-10" });
  assert.equal(goalMetrics(g, p, todos, date).value, 2);
  assert.equal(goalMetrics(g, p, todos, date).percent, 50);
});
