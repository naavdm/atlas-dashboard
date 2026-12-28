import { test } from "node:test";
import { randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";
const { readings, summarize, monthStats, csv, groupBy, sessionGroups } =
  await moduleAt("src/shared/analytics.ts");
const row = {
  id: uuid(),
  provider: "AI",
  model: "model",
  project: "Orbit",
  session: "alpha",
  agent: "Dev",
  input: 25,
  output: 10,
  cacheRead: 2,
  cacheWrite: 13,
  reasoning: 5,
  cost: 1.75,
  kind: "estimate",
  at: "2026-03-01T23:59:00Z",
};

test("one counter per Codex thread, correct day, no reasoning double count, reported charges separate", () => {
  const plan = {
    usage: [{ data: row }],
    assignments: [{ data: { source: "codex", origin: "cli", session: "alpha", project: "Local" } }],
  };
  const connection = (at, n) => ({
    config: { id: "cli", enabled: true, label: "Codex", source: "codex" },
    data: {
      usage: [{ ...row, id: "codex:abc", at, total: n, cost: null, kind: "unknown", tools: 3, calls: 2 }],
    },
  });
  const data = readings(
    plan,
    { sources: [connection(row.at, 50), connection("2026-03-02T03:00:00Z", 85)] },
    "Europe/Amsterdam",
  );
  assert.equal(data.length, 2);
  assert.equal(data[0].total, 85);
  assert(data.every((r) => r.day === "2026-03-02"));
  const summary = summarize(data);
  assert.equal(summary.known, 1);
  assert.equal(summary.estimate, 1.75);
  assert.equal(summary.cost, 1.75);
  assert.equal(summary.sessions, 2);
  assert.equal(summary.counts.get("tools").total, 3);
  assert.equal(summary.tokens, 135);
  assert.deepEqual(
    groupBy(data, "project", "total").map((g) => g.key),
    ["Local", "Orbit"],
  );
  assert.equal(groupBy(data, "provider", "cost")[0].reported, 1);
  assert.equal(monthStats(data, "2026-03-02", 2).used, 87.5);
  assert.equal(monthStats(data, "2026-04-04", 2).used, null);
  assert.equal(monthStats(data, "2026-03-02", 2).projection, null);
  assert.equal(monthStats(data, "2026-03-07", 2).projection, null);
  const recent = ["02", "03", "04"].map((n) => ({
    ...data.find((r) => r.cost !== null),
    day: "2026-03-" + n,
  }));
  assert.equal(monthStats(recent, "2026-03-07", 2).projection, null);
  assert.equal(monthStats(recent, "2026-03-04", 2).projection, 40.6875);
  assert(csv([{ ...data[0], model: "=SUM(1,2)", project: '"quoted"' }]).includes('"\'=SUM(1,2)"'));
});
test("manual usage import is atomic and repeat-safe, assignment persists", async (t) => {
  const { send, restart } = await isolated(t);
  const imp = {
    requestId: uuid(),
    expectedRevision: 0,
    change: { action: "usageImport", id: uuid(), entries: [row] },
  };
  assert.equal((await send("planner", imp)).usage.length, 1);
  assert.equal((await send("planner", imp)).revision, 1);
  await send("planner", { ...imp, requestId: uuid(), expectedRevision: 1 }, 409);
  await send(
    "planner",
    {
      ...imp,
      requestId: uuid(),
      expectedRevision: 1,
      change: { ...imp.change, entries: [{ ...row, reasoning: 11 }] },
    },
    400,
  );
  await send("planner", {
    requestId: uuid(),
    expectedRevision: 1,
    change: {
      action: "assignments",
      data: { id: uuid(), session: "s", source: "hermes", project: "Assigned" },
    },
  });
  await restart();
  assert.equal((await send("planner")).assignments[0].data.project, "Assigned");
});
test("hourly views handle DST and missing coverage, budgets and comparisons require evidence", async () => {
  const { hourly, warningLevel, usageSpike } = await moduleAt("src/shared/analytics.ts");
  const entries = ["2026-10-25T00:20Z", "2026-10-25T01:20Z"].map((at, i) => ({
    data: { ...row, id: "id" + i, at, cost: i === 0 ? 1 : null, jobId: "x" },
  }));
  const result = readings(
    { assignments: [], jobs: [{ data: { id: "x", title: "Nightly" } }], usage: entries },
    null,
    "Europe/Amsterdam",
  );
  assert.equal(result[0].job, "Nightly");
  const grid = hourly(result, "cost");
  assert.deepEqual(grid[146], { value: 1, reports: 1, records: 2 });
  assert.equal(warningLevel(79), 75);
  assert.equal(warningLevel(null), undefined);
  const rows = Array.from({ length: 6 }, (_, i) => ({
    day: "2026-03-0" + (i + 1),
    total: i === 5 ? 306 : 102,
  }));
  assert.deepEqual(usageSpike(rows, "2026-03-06"), { percent: 200, days: 5 });
  assert.equal(usageSpike(rows.slice(1), "2026-03-06"), null);
});
test("session groups separate sources, skip unknown IDs and never sum overlapping elapsed time", () => {
  const plan = {
    usage: [
      { data: row },
      { data: { ...row, id: uuid(), cost: null, elapsed: 100 } },
      { data: { ...row, id: uuid(), session: "" } },
    ],
    assignments: [],
  };
  const source = {
    config: { id: "a", source: "claude", enabled: true, label: "Other" },
    data: { usage: [{ ...row, total: 25, id: "event", at: "2026-03-01T22:39:10Z", elapsed: 600 }] },
  };
  const data = readings(plan, { sources: [source] }, "Etc/UTC");
  data.push({
    ...data[0],
    sessionKey: "local:alpha",
    id: "entry",
    session: "alpha",
    elapsed: 50,
    cost: null,
  });
  const groups = sessionGroups(data);
  assert.equal(groups.length, 2);
  const local = groups.find((g) => g.key === "local:alpha");
  assert.equal(local.count, 3);
  assert.equal(local.duration, 100);
  assert.equal(local.cost, 1.75);
  assert.equal(local.known, 1);
  assert.equal(groups.find((g) => g.key === "claude@a:alpha").duration, 600);
});

test("OpenClaw runs can share a session without combining overlapping execution durations", () => {
  const rows = [75, 120].map((elapsed, i) => ({
    ...row, elapsed, id: "run" + i, total: 50, activity: "automation"
  }));
  const results = readings(undefined, {
    sources: [{
      config: { id: "source", source: "openclaw", label: "Daily checks", enabled: true },
      data: { jobs: [], usage: rows },
    }]
  }, "UTC");
  const [session] = sessionGroups(results);
  assert.equal(session.runs, true);
  assert.equal(session.count, 2);
  assert.equal(session.duration, 120);
  assert.equal(session.total, 100);
  assert.equal(summarize(results).background, 100);
});
test("quota pace uses only recent active same-reset observations with sufficient coverage and multiple increases", async () => {
  const { quotaPace } = await moduleAt("src/shared/quota-pace.ts");
  const at = 1796310070000;
  const hour = 3600000;
  const series = Array.from({ length: 5 }, (_, i) => ({
    at: at - ((4 - i) * hour) / 4,
    used: 60 + i * 5,
    reset: at + 2 * hour,
    minutes: 300,
  }));
  const now = series.at(-1);
  const calc = (rows, time = at) => quotaPace(rows, now, time);
  assert.deepEqual(calc(series), { span: hour, points: 5, delta: 20, projectedEnd: at + hour });
  assert.equal(calc(series, at + 601000), null);
  assert.equal(calc(series.slice(1)), null);
  for (const edit of [{ reset: undefined }, { used: 99 }, { at: at - 6 * hour }, { used: NaN }]) {
    assert.equal(calc(series.map((r, i) => (i === 1 ? { ...r, ...edit } : r))), null);
  }
  assert.equal(calc(series.map((r, i) => (i === 4 ? r : { ...r, used: 60 }))), null);
  const slow = series.map((r, i) => ({ ...r, used: 76 + i }));
  assert.equal(calc(slow).projectedEnd, null);
  assert.equal(calc(series.map((r, i) => ({ ...r, at: at - ((4 - i) * hour) / 5 }))), null);
  const weekly = series.map((r, i) => ({
    ...r,
    minutes: 10080,
    reset: at + 2 * 24 * hour,
    at: at - (4 - i) * 6 * hour,
  }));
  // Six-hour intervals are marked as gaps on the weekly chart.
  assert.equal(quotaPace(weekly, weekly.at(-1), at), null);
  const observed = Array.from({ length: 9 }, (_, i) => ({
    ...weekly.at(-1),
    at: at - (8 - i) * 3 * hour,
    used: 60 + i * 2.5,
  }));
  assert.equal(quotaPace(observed, observed.at(-1), at).span, 24 * hour);
  assert.equal(
    quotaPace(
      weekly.map((r, i) => (i === 0 ? { ...r, at: at - 60 * hour } : r)),
      weekly.at(-1),
      at,
    ),
    null,
  );
});

test("custom model pricing is opt-in, date and source specific, reconciles overlapping counters, preserves supplied charges", async () => {
  const { priceEstimate } = await moduleAt("src/shared/analytics.ts");
  const rate = {
    id: uuid(),
    from: "2026-03-01",
    provider: "AI",
    model: "model",
    source: "local",
    input: 10,
    output: 20,
    cacheRead: 2,
    cacheWrite: 5,
  };
  const r = { ...row, total: 50, cost: null };
  const plan = { usage: [{ data: r }], assignments: [], rates: [{ data: rate }] };
  const value = () => readings(plan, undefined, "UTC")[0];
  assert.equal(value().cost, (250 + 200 + 4 + 65) / 1e6);
  assert.equal(value().rateId, rate.id);
  assert.equal(value().kind, "estimate");
  const before = { ...rate, from: "2026-02-01", id: uuid(), input: 70 };
  plan.rates.push({ data: before });
  assert.equal(value().rateId, rate.id);
  rate.from = "2026-03-02";
  assert.equal(value().rateId, before.id);
  before.source = "hermes";
  assert.equal(value().cost, null);
  before.source = "local";
  r.cost = 0;
  r.kind = "billed";
  assert.equal(value().rateId, undefined);
  assert.equal(value().cost, 0);
  r.cost = null;
  assert.equal(priceEstimate({ ...r, input: null }, rate), null);
  assert.equal(priceEstimate(r, { ...rate, cacheWrite: null }), null);
  assert.equal(priceEstimate({ ...r, total: 84 }, rate), null);
  assert.equal(priceEstimate({ ...r, total: 35 }, { ...rate, source: "openai" }), (100 + 200 + 4 + 65) / 1e6);
  assert.equal(priceEstimate({ ...r, total: 40 }, { ...rate, source: "gemini" }), (100 + 300 + 4 + 65) / 1e6);
  assert.equal(priceEstimate({ ...r, total: 44 }, { ...rate, source: "gemini" }), null);
});
test("duplicate effective rates rejected, settings persist across server restarts", async (t) => {
  const { send, restart } = await isolated(t);
  const price = {
    id: uuid(),
    from: "2026-03-01",
    provider: "AI",
    model: "model",
    source: "local",
    input: 1,
    output: 3,
    cacheRead: 0,
    cacheWrite: null,
  };
  const add = (data, rev, status) =>
    send("planner", { requestId: uuid(), expectedRevision: rev, change: { action: "rates", data } }, status);
  await add(price, 0, 200);
  await add({ ...price, id: uuid() }, 1, 409);
  await add({ ...price, input: -1 }, 1, 400);
  await restart();
  const plan = await send("planner");
  assert.deepEqual(plan.rates[0].data, price);
});

test("project attribution is per connection, strongest match first, with explicit user and manual data protected", () => {
  const origin = uuid(),
    jobId = uuid();
  const rule = (field, match) => ({
    data: { id: uuid(), origin, label: "Dev", field, match, project: field },
  });
  const rules = [rule("agent", row.agent), rule("folder", row.project), rule("job", jobId)];
  const plan = {
    usage: [{ data: row }],
    rules,
    assignments: [{ data: { source: "hermes", origin, session: "alpha", project: "Overridden" } }],
  };
  const entries = [
    { jobId },
    { session: "other", jobId },
    { session: "third" },
    { session: "fourth", project: "orbit" },
  ];
  const connection = (id, records) => ({
    config: { id, enabled: true, label: "Dev", source: "hermes" },
    data: { usage: records.map((r) => ({ ...row, id: uuid(), total: 50, ...r })) },
  });
  const linked = { sources: [connection(origin, entries), connection(uuid(), [{ session: "fifth" }])] };
  const rows = readings(plan, linked, "UTC");
  assert.deepEqual(
    rows.map((r) => r.project),
    ["Overridden", "job", "folder", "agent", "Orbit", "Orbit"],
  );
  assert.deepEqual(
    rows.map((r) => r.sourceProject),
    ["Orbit", "Orbit", "Orbit", "orbit", "Orbit", undefined],
  );
  assert.equal(rows[1].rule, rules[2].data.id);
  assert.equal(
    rows.reduce((a, r) => a + r.total, 0),
    300,
  );
  assert.equal(linked.sources[0].data.usage[1].project, "Orbit");
});
test("conflicting project rules rejected and the assigned project follows renames across restarts", async (t) => {
  const { send, restart } = await isolated(t);
  const project = (name) => ({
    name,
    color: "mint",
    cover: null,
    repository: "",
    release: "",
    target: null,
    links: [],
    milestones: [],
  });
  const save = (previous, name, n) =>
    send("projects", {
      requestId: uuid(),
      expectedRevision: n,
      action: "saveProject",
      previous,
      project: project(name),
    });
  await save(null, "Ship", 0);
  const rule = {
    id: uuid(),
    field: "folder",
    origin: uuid(),
    match: "atlas",
    project: "Ship",
    label: "Developer",
  };
  await send("planner", { requestId: uuid(), expectedRevision: 0, change: { action: "rules", data: rule } });
  await send(
    "planner",
    {
      requestId: uuid(),
      expectedRevision: 1,
      change: { action: "rules", data: { ...rule, id: uuid(), project: "Other" } },
    },
    409,
  );
  await save("Ship", "Launch", 1);
  await restart();
  assert.deepEqual(
    (await send("planner")).rules.map((r) => r.data),
    [{ ...rule, project: "Launch" }],
  );
});
test("matching Codex counters share verified details without double-counting or moving projects", () => {
  const connection = (detail, at = row.at) => ({
    config: { enabled: true, source: "codex", label: detail ? "Desktop" : "CLI" },
    data: {
      usage: [
        {
          ...row,
          at,
          id: "codex:shared",
          input: detail ? 25 : null,
          output: detail ? 10 : null,
          total: 35,
          cacheWrite: null,
          cacheRead: detail ? 10 : null,
          reasoning: detail ? 5 : null,
          cost: null,
          kind: "unknown",
        },
      ],
    },
  });
  const read = (...sources) => readings(undefined, { sources }, "Europe/Amsterdam");
  for (const order of [
    [false, true],
    [true, false],
  ]) {
    const records = read(...order.map((detail) => connection(detail)));
    assert.equal(records.length, 1);
    assert.equal(records[0].input, 25);
    assert.equal(records[0].cacheRead, 10);
    assert.equal(records[0].label, order[0] ? "Desktop" : "CLI");
    assert.equal(summarize(records).tokens, 35);
  }
  assert.equal(read(connection(false, "2026-03-02T03:00:00Z"), connection(true))[0].input, null);
});

test("optional manual tool and API counts keep zero and unknown separate, without inflating tokens", async () => {
  const { usageEntry } = await moduleAt("src/shared/planner.ts");
  assert(!usageEntry.safeParse({ ...row, calls: 1.5 }).success);
  assert(!usageEntry.safeParse({ ...row, tools: -1 }).success);
  const entries = [
    { ...row, tools: 0, calls: 17 },
    { ...row, id: uuid(), tools: 1 },
    { ...row, id: uuid() },
  ].map((data) => ({ data: usageEntry.parse(data) }));
  const r = readings({ usage: entries, assignments: [] }, undefined, "UTC");
  const summary = summarize(r);
  assert.deepEqual(summary.counts.get("calls"), { n: 1, total: 17 });
  assert.deepEqual(summary.counts.get("tools"), { n: 2, total: 1 });
  assert.equal(summary.tokens, 150);
  assert.equal(r.filter((v) => v.calls === null).length, 2);
  assert(csv(r).includes(',"17","0",'));
});
