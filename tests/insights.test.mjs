import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";

process.env.TZ = "America/New_York";
const { periods, shifted, percent } = await moduleAt("src/lib/insight-data.ts");
const { firstDayFacts, workFacts } = await moduleAt("src/lib/insight-work.ts");
const { usageFacts, combineInvestment } = await moduleAt("src/lib/insight-usage.ts");
const { runFacts, projectFacts, nearTerm, goalFacts } = await moduleAt("src/studio/insight-progress.ts");
const { calendarFacts } = await moduleAt("src/lib/insight-calendar.ts");
const { newPlanner } = await moduleAt("src/shared/planner.ts");
const { linkedUsage, usageLink } = await moduleAt("src/shared/usage-link.ts");
const last = "2026-03-11",
  today = shifted(last, 1);
const day = (n) => shifted(last, n);
const at = (n, h = 12) => day(n) + "T" + String(h).padStart(2, "0") + ":00:00.000Z";
const todos = { items: [], projects: [] };
const dollars = (n) => "$" + n.toFixed(2);
const inspect = (usage, days = 7) => usageFacts(periods(last, days, todos, newPlanner(), usage), dollars);
const tick = (n, total, extra = {}) => ({
  at: at(n),
  day: day(n),
  source: "local",
  session: "",
  total,
  kind: "unknown",
  cost: null,
  model: "LM",
  project: "Orbit",
  provider: "Demo",
  ...extra,
});
const get = (rows, id) => rows.find((r) => r.id === id);
const list = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
test("only complete New York days enter comparisons across a clock change, today stays separate", () => {
  const work = {
    items: [
      ...list(6, (i) => ({ completedAt: at(-i) })),
      ...list(4, (i) => ({ completedAt: at(-7 - i) })),
      { completedAt: day(1) + "T03:59:59.000Z" },
      { completedAt: day(1) + "T04:00:00.000Z" },
      ...list(90, () => ({ completedAt: at(1) })),
      { completedAt: null },
    ],
  };
  const data = periods(last, 7, work, newPlanner(), []);
  assert.equal(data.taskCount, 7);
  assert.equal(data.today.tasks, 91);
  assert.equal(data.then.taskCount, 4);
  assert.equal(data.first, day(-6));
  const result = get(workFacts(data, newPlanner(), work), "done");
  assert.match(result.message, /7 tasks.*3 more/);
  assert.equal(result.rows.length, 7);
  assert.equal(result.rows[0].value, "2");
  assert.equal(
    workFacts(
      periods(last, 7, { items: list(9, () => ({ completedAt: at(-2) })) }, newPlanner(), []),
      newPlanner(),
      work,
    ).length,
    0,
  );
});
test("no fictitious zero token day, tied winner, unfair ratio or project name mistaken for usage route", () => {
  const rows = list(6, (i) => tick(-i, 10, { model: i % 2 ? "A" : "B", project: i % 2 ? "M" : "N" }));
  rows.push(tick(-6, 0, { kind: "subscription", cost: 50, tokenState: "missing" }));
  const s = periods(last, 7, todos, newPlanner(), rows);
  assert.equal(s.recent[0].records, 0);
  assert.equal(s.tokenRecords, 6);
  assert.deepEqual(inspect(rows), []);
  assert.equal(percent(99999, 100000), ">99%");
  assert.equal(percent(1, 100000), "<1%");
  assert.deepEqual(linkedUsage(usageLink(s, "total", ["model", "LM A:B"]), today), {
    first: day(-6),
    last,
    metric: "total",
    filters: { model: "LM A:B" },
  });
  for (const key of [
    "project:Acme",
    "insight-records/v1/{}",
    "insight-records/v1/[]",
    usageLink({ first: "2026-02-29", last }, "total"),
    usageLink({ first: today, last }, "total"),
    usageLink({ first: last, last: day(2) }, "billed"),
    usageLink(s, "model"),
    usageLink(s, "total", ["__proto__", "value"]),
  ])
    assert.equal(linkedUsage(key, today), undefined);
});
test("usage compares sufficient observed windows only, with one measured source set and no ambiguous session growth", () => {
  const entries = list(14, (i) => tick(-i, i < 7 ? 200 : 100, { project: i % 3 ? "Orbit" : "Tools" }));
  assert.match(get(inspect(entries), "token-change").message, /100% more/);
  const sparse = entries.filter((_, i) => i < 11);
  const changed = entries.map((r, i) => (i === 8 ? { ...r, source: "moved" } : r));
  const partial = entries.map((r, i) => (i === 0 ? { ...r, tokenState: "partial" } : r));
  const cumulative = entries.map((r) => ({ ...r, source: "codex", session: "shared" }));
  for (const list of [sparse, changed, partial, cumulative])
    assert.equal(get(inspect(list), "token-change"), undefined);
  assert.equal(get(inspect(partial), "tokens-project"), undefined);
  assert.ok(get(inspect(cumulative), "tokens-project"));
});
test("usage change identifies a measured project, never a tie, attribution conflict, partial reader or quiet period",()=>{
 const values=list(14,i=>tick(-i,i<7?1000:500));
 const base=periods(last,7,todos,newPlanner(),values);
 const report=get(inspect(values),"token-change");
 assert.match(report.companion.label,/Orbit.*3,500 more tokens/);
 assert.deepEqual(report.bars.map(b=>b.n),[3500,7000]);
 assert.deepEqual(linkedUsage(report.companion.target,today).filters,{project:"Orbit"});
 assert.equal(get(usageFacts(base,dollars,new Set(["local"])),"token-change"),undefined);
 const tie=values.map(r=>({...r,project:"Other"}));
 assert.equal(get(inspect([...tie,...values]),"token-change").companion,undefined);
 assert.equal(get(inspect(values.map(r=>({...r,assignmentConflict:["A","B"]}))),"token-change").companion,undefined);
 assert.equal(get(inspect(list(14,i=>tick(-i,500))),"token-change"),undefined);
});
test("only tagged jobs form the background denominator, unassigned tokens stay in the project denominator", () => {
  const rows = [
    tick(-5, 3000, { project: "" }),
    tick(-4, 5000),
    tick(-2, 1400, { job: "Build", jobId: "x" }),
    tick(-2, 200, { job: "Build", jobId: "x" }),
    tick(-1, 400, { activity: "automation" }),
  ];
  const reports = inspect(rows);
  assert.match(get(reports, "automated").message, /80%/);
  assert.match(get(reports, "tokens-project").message, /70%/);
  assert.match(get(reports, "automated").detail, /1.6K of 2K/i);
  assert.deepEqual(linkedUsage(get(reports, "automated").target, today).filters, { job: "x" });
  rows[2].jobId = "different";
  const separate = get(inspect(rows), "automated");
  assert.match(separate.message, /70%/);
  assert.deepEqual(linkedUsage(separate.target, today).filters, { job: "different" });
  assert.equal(new Set(separate.rows.map((r) => r.label)).size, 3);
  assert.equal(get(inspect(rows.map((r) => ({ ...r, jobUnavailable: true }))), "automated"), undefined);
});
test("charges, subscription entries and rate equivalents stay separate, including priced rows with a paid amount", () => {
  const entries = [
    tick(0, 2000, { cost: 3, kind: "billed", equivalent: 0.5 }),
    tick(-1, 7000, { cost: 7, kind: "billed", provider: "Other", equivalent: 1 }),
    tick(-1, 1000, { cost: 40, kind: "estimate", equivalent: 0.25 }),
    tick(-4, 0, { cost: 20, kind: "subscription", tokenState: "missing" }),
    tick(1, 90000, { cost: 400, kind: "billed", equivalent: 10 }),
  ];
  const reports = inspect(entries);
  assert.match(get(reports, "charges").message, /Other.*\$7.00 of \$10.00/);
  assert.match(get(reports, "rates").message, /10K.*estimated API value of \$1.75/);
  assert.match(get(reports, "plans").message, /\$20.00.*\$10.00/);
  const link = linkedUsage(get(reports, "charges").target, today);
  assert.equal(link.metric, "billed");
  assert.equal(link.last, last);
});
test("logged time, overlap, focus and routine history are distinct", () => {
  const plan = newPlanner();
  const add = (n, m, project = "Tools") => {
    const from = Date.parse(at(n));
    plan.time.push({
      data: {
        id: uuid(),
        kind: "focus",
        project,
        at: at(n),
        minutes: m,
        blocks: [{ from, until: from + m * 60000 }],
      },
    });
  };
  add(0, 60);
  add(-1, 45);
  add(-2, 30, "Test");
  add(-2, 30, "Test");
  add(1, 120);
  plan.checks = [
    ...list(8, (i) => ({ day: day(-i - 7), result: "done" })),
    ...list(3, () => ({ day: last, result: "done" })),
    { day: last, result: "skipped" },
  ];
  const data = periods(last, 7, todos, plan, []);
  assert.equal(data.minutes, 135);
  const facts = workFacts(data, plan, todos);
  assert.match(get(facts, "invested").message, /78%/);
  assert.match(get(facts, "focus").message, /1h/);
  assert.equal(get(facts, "focus").rows.length, 3);
  assert.match(get(facts, "best-day").message, /3 routine check-ins/);
});
test("project snapshots require a stable unit and denominator, automation summaries need known results", () => {
  const plan = newPlanner(),
    s = periods(last, 7, todos, plan, []);
  const name = "Orbit";
  const history = [
    { name, at: at(-10), basis: "1 / 4 tasks", percent: 25 },
    { name, at: at(-5), basis: "3 / 4 tasks", percent: 75 },
  ];
  const work = { projects: [{ name }], items: [], history };
  assert.match(projectFacts(s, work)[0].message, /25% to 75%/);
  history.push({ name, at: at(-4), basis: "4 / 8 tasks", percent: 50 });
  assert.deepEqual(projectFacts(s, work), []);
  history[2].basis = "4 / 4 milestones";
  assert.deepEqual(projectFacts(s, work), []);
  plan.jobs = [
    {
      data: {
        id: "j",
        title: "Nightly",
        history: list(7, (i) => ({
          at: at(-i),
          result: ["success", "unknown", "skipped", "failed", "failed", "success", "success"][i],
        })),
      },
    },
  ];
  assert.match(runFacts(s, plan)[0].message, /failed 2 times across 5 observed runs/);
  plan.jobs[0].data.history.pop();
  assert.deepEqual(runFacts(s, plan), []);
});
test("real dependency state, current goal and date grouping can open the underlying record", () => {
  const items = list(4, (i) => ({
    title: "Item " + i,
    id: "task" + i,
    dueDate: day(2),
    meta: { depends: i === 1 ? ["task0"] : [] },
  }));
  const facts = nearTerm(today, { items });
  assert.equal(get(facts, "blocked").target, "task1");
  assert.equal(get(facts, "deadlines").target, day(2));
  items[0].completedAt = at(0);
  assert.equal(get(nearTerm(today, { items }), "blocked"), undefined);
  const plan = newPlanner();
  plan.goals = [{ data: { id: "g", title: "Ship", source: "manual", target: 10, unit: "kits" } }];
  plan.progress = [{ id: "g", day: last, value: 8 }];
  assert.equal(goalFacts(today, plan, todos)[0].target, "g");
  plan.goals[0].data.archived = true;
  assert.deepEqual(goalFacts(today, plan, todos), []);
});
test("visible calendar occupancy counts overlaps once, ignores free, all-day and task rows, drops stale views", () => {
  const plan = newPlanner();
  const local = (n, from, until) => ({
    data: { id: uuid(), title: "Local booking", day: day(n), from, until },
  });
  plan.events = [
    local(2, "08:00", "10:30"),
    local(2, "10:00", "11:00"),
    local(3, "10:00", "11:00"),
    local(2, null, null),
  ];
  const range = { startHour: 9, endHour: 17, refresh: "auto" };
  const facts = (feeds) => calendarFacts(today, plan, feeds, { sources: [] }, range, Date.parse(at(1)));
  const file = {
    id: uuid(),
    name: "File",
    visible: true,
    provider: "file",
    refreshed: Date.parse(at(1)),
    importedAt: Date.parse(at(1)),
    events: [{ start: Date.parse(at(2, 16)), end: Date.parse(at(2, 18)), free: true }],
  };
  const calendar = facts([file])[0];
  assert.match(calendar.detail, /180 min/);
  assert.match(calendar.message, /25%/);
  assert.equal(calendar.target, day(2));
  file.importedAt = Date.parse(at(-14));
  assert.deepEqual(facts([file]), []);
  file.visible = false;
  assert.equal(facts([file])[0].detail, calendar.detail);
});
test("two metrics for one project stay distinct and combining can never reintroduce a deselected topic", () => {
  const plan = newPlanner();
  plan.time = [0, -1, -2].map((n) => ({
    data: { id: uuid(), kind: "manual", project: n === -2 ? "Tools" : "Orbit", at: at(n), minutes: 40 },
  }));
  const usage = [tick(0, 2500), tick(-1, 3100), tick(-2, 2400, { project: "Tools" })];
  const s = periods(last, 7, todos, plan, usage);
  const a = workFacts(s, plan, todos),
    b = usageFacts(s, dollars);
  const mixed = combineInvestment([...a, ...b]);
  assert.equal(get(mixed, "invested"), undefined);
  assert.equal(get(mixed, "linked-usage").companion.area, "time");
  assert.match(get(mixed, "linked-usage").message, /70%.*1h 20m/);
  assert.match(get(mixed, "linked-usage").companion.label, /1h 20m of 2h/);
  assert.equal(get(combineInvestment([...b]), "tokens-project").companion, undefined);
  assert.equal(get(combineInvestment([...a]), "linked-usage"), undefined);
});

test("first-day feedback uses real local progress and stays separate from closed-day comparisons", () => {
  const newPlan = newPlanner();
  assert.deepEqual(firstDayFacts(periods(last, 7, todos, newPlan, []), todos), []);
  const tasks = { items: [{ completedAt: at(1) }, { dueDate: today }, { dueDate: last }] };
  newPlan.time = [
    { data: { id: uuid(), at: at(1), kind: "manual", minutes: 60, project: "", title: "Draft" } },
  ];
  newPlan.checks = [
    { day: today, result: "done" },
    { day: today, result: "skip" },
  ];
  const s = periods(last, 7, tasks, newPlan, [
    tick(1, 270, { tokenState: "partial" }),
    tick(1, 0, { tokenState: "missing" }),
  ]);
  const facts = firstDayFacts(s, tasks);
  assert.deepEqual(
    facts.map((f) => f.area),
    ["tasks", "time", "routines", "usage"],
  );
  assert(facts.every((f) => f.current));
  assert.match(facts[0].message, /1 task today.*1 task still due/);
  assert.equal(facts[0].rows[2].value, "1");
  assert.match(facts[1].message, /1h today/);
  assert.match(facts[2].message, /1 routine today/);
  assert.match(facts[3].message, /at least 270 tokens/);
  assert.equal(s.taskCount + s.minutes + s.checks + s.tokens, 0);
});
