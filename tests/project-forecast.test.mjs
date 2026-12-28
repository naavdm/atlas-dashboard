import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { forecastInput, projectForecast, forecastDays } = await moduleAt("src/lib/project-forecast.ts");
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
const milestone = (ids, i = 0) => ({
  title: "Ship",
  done: false,
  date: date(i),
  work: { ids, mode: "automatic" },
});
const feed = { id: "one", visible: true, provider: "file", importedAt: now, refreshed: now, events: [] };
function input(items, options = {}) {
  const {
    events = [],
    time = [],
    target = today,
    milestones = [],
    tracking,
    calendars = [],
    clock = utc,
    at = now,
    sources = [],
    hours = {},
  } = options;
  const p = { name: "Orbit", target, milestones, tracking };
  return forecastInput(
    p,
    { items, projects: [p] },
    { events, time },
    calendars,
    { sources },
    at,
    { startHour: 9, endHour: 17, refresh: "auto", ...hours },
    clock,
  );
}
const plan = (items, options, scenario) => projectForecast(input(items, options), scenario);

test("one calendar shared by all milestones, including work outside milestones", () => {
  const r = plan([task("late", 480), task("first", 480), task("other", 480)], {
    target: date(1),
    milestones: [milestone(["first"]), milestone(["late"], 1)],
  });
  assert.equal(r.remaining, 1440);
  assert.equal(r.capacity, 960);
  assert.equal(r.lateDays, 1);
  assert.equal(r.status, "Delivery at risk");
  assert.deepEqual(
    r.milestones.map((m) => m.finish),
    [today, date(1)],
  );
  assert.equal(r.finish, date(2));
});
test("merge busy time, skip reminders, honor repeating events and reservations in other projects", () => {
  const events = [
    event("09:00", "10:30"),
    event("10:00", "11:00", { repeat: { unit: "day", every: 1 } }),
    event(null, null),
  ];
  const other = {
    ...task("other", 60, { block: { day: today, from: "10:30", until: "12:00" } }),
    project: "B",
  };
  const r = plan([other, { ...task("work", 420, { time: "17:00" }), dueDate: today }], { events });
  assert.equal(r.capacity, 300);
  assert.equal(r.days[1].capacity, 420);
  assert.equal(r.days[1].used, 120);
  assert.equal(r.taskRisks, 1);
});
test("only the unelapsed part of today counts, due times are checked to the minute", () => {
  const due = { ...task("a", 30, { time: "13:30" }), dueDate: today };
  const r = plan([due], { at: Date.parse(stamp(0, "13:00")) });
  assert.equal(r.capacity, 239);
  assert.equal(r.taskRisks, 1);
  assert.equal(r.finish, today);
  assert.equal(plan([due], { at: Date.parse(stamp(0, "12:59")) }).taskRisks, 0);
});
test("a future project booking stays on its own day, consumes one slot, clashes yield to external events", () => {
  const t = task("a", 120, { block: { day: date(1), from: "13:00", until: "15:00" } });
  const r = plan([t], { events: [event("14:00", "17:00", { day: date(1) })] });
  assert.equal(r.days[0].used, 0);
  assert.equal(r.days[1].used, 60);
  assert.equal(r.days[1].capacity, 300);
  assert.equal(r.finish, date(2));
  assert.equal(r.late, true);
  assert.equal(r.short, false);
});
test("dependencies inherit deadline order and planned start dates", () => {
  const dependent = { ...task("publish", 60, { depends: ["build"] }), dueDate: today };
  const r = plan([task("other", 480), dependent, task("build", 420)]);
  assert.deepEqual(
    r.rows.map((x) => x.finish),
    [today, today, date(1)],
  );
  assert.equal(plan([task("wait", 20, { planned: date(2) })]).finish, date(2));
});
test("unknown task dependencies, external holds and cycles do not produce a finish date", () => {
  const t = task("a", 10, { depends: ["b"] });
  for (const tasks of [
    [t],
    [t, task("b", 60, { stage: "waiting" })],
    [t, { ...task("b", 60), project: "B" }],
    [t, task("b", 10, { depends: ["a"] })],
  ]) {
    assert.equal(plan(tasks).finish, "");
  }
  assert.equal(plan([t, { ...task("b", 60), project: "B", completedAt: stamp(-1) }]).finish, today);
});
test("paused, blocked and prerequisite projects have no dates", () => {
  for (const tracking of [
    { status: "paused" },
    { status: "blocked" },
    { blockers: "Needs review" },
    { depends: ["Other"] },
  ]) {
    const r = plan([task("a", 10)], { tracking, milestones: [milestone(["a"])] });
    assert.equal(r.finish, "");
    assert.equal(r.milestones[0].finish, "");
    assert.equal(r.days[0].used, 0);
  }
});
test("deduct exact ledger credit once across overlaps, ignore future, unrelated and unassigned time", () => {
  const start = Date.parse(stamp(-1));
  const span = { blocks: [{ from: start, until: start + 3600000 }] };
  const r = plan([task("a", 120)], {
    time: [
      record("a", 60, -1, span),
      record("a", 60, -1, span),
      record("a", 10, 2),
      record("a", 10, -2, { project: "B" }),
      record(null, 15, -3),
    ],
  });
  assert.equal(r.remaining, 60);
});
test("unknown and exhausted estimates need manual input, temporary changes leave baseline intact", () => {
  const f = input([task("a", 0), task("b", 60)], { time: [record("b", 80)], milestones: [milestone(["a"])] });
  const baseline = projectForecast(f);
  assert.equal(baseline.missing, 2);
  assert.equal(baseline.finish, "");
  assert.equal(baseline.rows[1].reason, "Estimate used up");
  const trial = projectForecast(f, {
    remaining: new Map([
      ["a", 30],
      ["b", 50],
    ]),
  });
  assert.equal(trial.remaining, 80);
  assert.equal(trial.finish, today);
  assert.deepEqual(projectForecast(f), baseline);
});
test("pace is optional and uses matched recent completions only", () => {
  const closed = (i) => ({ ...task("c" + i, 60), completedAt: stamp(-i) });
  const rows = [task("t", 60), ...[1, 2, 3, 28].map(closed)];
  const time = [record("t", 15), record("c1", 75, -1), record("c2", 60, -2), record("c28", 120, -28)];
  assert.equal(input(rows, { time }).pace, null);
  const f = input(rows, { time: [...time, record("c3", 900, -3)] });
  assert.equal(f.pace, 1.25);
  assert.equal(projectForecast(f).remaining, 45);
  assert.equal(projectForecast(f, { pace: true }).remaining, 60);
  assert.equal(projectForecast(f, { pace: true, remaining: new Map([["t", 100]]) }).remaining, 100);
});
test("a manual milestone, lost task or link review prevents a confident delivery claim", () => {
  for (const m of [
    { title: "Manual", done: false },
    milestone(["gone"]),
    { ...milestone(["a"]), work: { ids: ["a"], mode: "automatic", needsReview: true } },
  ]) {
    const r = plan([task("a", 30)], { milestones: [m] });
    assert.equal(r.unknown, 1);
    assert.equal(r.finish, "");
    assert.equal(r.milestones[0].finish, "");
  }
});
test("review milestones forecast work only and require sign-off", () => {
  const m = milestone(["a"]);
  m.work.mode = "review";
  const r = plan([task("a", 30)], { milestones: [m] });
  assert.equal(r.status, "Sign-off required");
  assert.equal(r.milestones[0].finish, today);
  const completed = plan([{ ...task("a", 30), completedAt: stamp(-1) }], { milestones: [m] });
  assert.equal(completed.status, "Awaiting sign-off");
  assert.equal(completed.finish, "");
});
test("rescheduling changes capacity without moving stored dates or assuming weekends", () => {
  const f = input([task("a", 240)], { tracking: { start: date(4) }, target: date(5) });
  const base = projectForecast(f, { limit: 120 });
  assert.equal(base.finish, date(7));
  assert.equal(base.capacity, 120);
  const weekend = projectForecast(f, { limit: 120, weekends: true });
  assert.equal(weekend.finish, date(5));
  assert.equal(weekend.capacity, 240);
  assert.equal(projectForecast(f, { start: today, limit: 120, target: date(1) }).risk, false);
  assert.equal(f.target, date(5));
  assert.equal(f.start, date(4));
});
test("stale calendars and invalid hours cannot produce a positive forecast", () => {
  for (const options of [
    { calendars: [{ ...feed, failed: true }] },
    { hours: { endHour: 9 } },
    { calendars: [{ ...feed, importedAt: now - 86400001 }] },
  ]) {
    const f = input([task("a", 60)], options);
    assert.ok(f.cutoff);
    assert.equal(f.days.length, 0);
    assert.equal(projectForecast(f).finish, "");
  }
});
test("hidden calendars are excluded and visible calendars stop at coverage boundaries", () => {
  const f = input([task("a", 30)], {
    calendars: [{ ...feed, visible: false, failed: true }, feed],
    target: date(50),
  });
  assert.equal(f.hidden, 1);
  assert.equal(f.feeds, 1);
  assert.ok(f.days.length < forecastDays);
  assert.match(f.cutoff, /outside/);
  const r = projectForecast(f);
  assert.equal(r.covered, false);
  assert.equal(r.short, false);
  assert.equal(r.finish, today);
});
test("busy all-day holds, free events and clock changes", () => {
  const allDay = { start: Date.parse(today), end: Date.parse(date(1)), allDay: true, title: "Hold" };
  const r = plan([task("a", 60)], { calendars: [{ ...feed, events: [allDay] }] });
  assert.equal(r.finish, date(1));
  assert.equal(
    plan([task("a", 60)], { calendars: [{ ...feed, events: [{ ...allDay, free: true }] }] }).finish,
    today,
  );
  const dst = plan([], { clock: createClock("Europe/Amsterdam") }, { weekends: true });
  assert.equal(dst.days[6].clockChange, true);
  assert.equal(dst.days[6].capacity, 0);
});
test("beyond horizon, past deadlines, no tasks and no target", () => {
  assert.equal(plan([task("a", 10080), task("b", 10080)], { target: date(60) }).status, "Outside forecast");
  assert.equal(plan([task("a", 60)], { target: date(-1) }).capacity, 0);
  assert.equal(plan([]).status, "No open tasks");
  assert.equal(plan([task("a", 60)], { target: null }).status, "No target set");
});
test("preview milestone dates reorder the shared queue, while task deadlines and saved dates remain fixed", () => {
  const f = input([task("one", 480), task("two", 480)], {
    target: date(1),
    milestones: [milestone(["one"], 0), milestone(["two"], 0)],
  });
  assert.equal(projectForecast(f).risk, true);
  const trial = projectForecast(f, { dates: new Map([[0, date(1)]]) });
  assert.equal(trial.milestones[0].finish, date(1));
  assert.equal(trial.milestones[1].finish, today);
  assert.equal(trial.risk, false);
  assert.equal(f.milestones[0].date, today);
  assert.equal(projectForecast(f).milestones[0].finish, today);
});
test("unused morning availability does not consume flexible time after a reservation", () => {
  const t = task("a", 120, { block: { day: today, from: "13:00", until: "14:00" } });
  const r = plan([t], {}, { limit: 60 });
  assert.equal(r.finish, today);
  assert.equal(r.capacity, 120);
  assert.equal(r.days[0].used, 120);
});
test("a known deadline inside coverage still warns when the finish cannot be dated", () => {
  const rows = [{ ...task("a", 3000, { planned: date(40) }), dueDate: date(1) }];
  const r = plan(rows, { target: date(30), milestones: [milestone(["a"])] });
  assert.equal(r.finish, "");
  assert.equal(r.short, false);
  assert.equal(r.risk, true);
  assert.equal(r.taskRisks, 1);
  assert.equal(r.milestones[0].late, true);
});
