import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { observe, counterState, clearIntervalDetails, intervalDetailLimit, changesPerInterval, tokenWindow } =
  await moduleAt("src/shared/token-intervals.ts");
const { observationSpan, overnightSpan, selectIntervals, intervalBreakdown } = await moduleAt(
  "src/shared/interval-breakdown.ts",
);
const { readings } = await moduleAt("src/shared/analytics.ts");
const { attributeReadings } = await moduleAt("src/shared/attribution.ts");
const { createClock } = await moduleAt("src/lib/zoned.ts");
const opt = { details: true };
const t0 = Date.parse("2026-03-16T04:30:00Z");
const hash = (n) => n.toString(16).padStart(20, "0");
const row = (n, total, fields = {}) => ({
  session: hash(n),
  id: "codex:" + hash(n),
  total,
  at: new Date(t0 - 86400000).toISOString(),
  ...fields,
});
const latest = (state) => state.history.windows.at(-1);

test("legacy histories remain totals until a new baseline, then store positive deltas only", () => {
  const legacy = { since: t0 - 10, at: t0, tokens: 70, initial: 0, lower: 0, changed: 1 };
  let s = counterState.parse({
    history: { started: legacy.since, checked: t0, windows: [legacy] },
    high: [[hash(1), 100]],
  });
  const a = (total) => row(1, total, { model: "Secret", project: "Private", prompt: "Sensitive" });
  s = observe(s, t0 + 1, [a(105)], opt);
  assert.equal(latest(s).tokens, 5);
  assert.equal(latest(s).increases, undefined);
  s = observe(s, t0 + 2, [a(111), a(111)], opt);
  assert.deepEqual(latest(s).increases, [[hash(1), 6]]);
  assert.deepEqual(s.history.windows[0], legacy);
  assert.doesNotMatch(JSON.stringify(s), /Secret|Private|Sensitive/);
  assert.equal(observe(s, t0 + 2, [a(950)], opt), s);
  const all = intervalBreakdown(s.history.windows, "codex", [], []);
  assert.equal(all.tokens, 81n);
  assert.equal(all.retained, 6n);
  assert.equal(all.unattributed, 75n);
  assert.deepEqual(counterState.parse(s), s);
  clearIntervalDetails(s);
  assert.doesNotMatch(JSON.stringify(s), /increases|detailed/);
  assert.equal(latest(s).tokens, 6);
  assert.equal(latest(observe(s, t0 + 3, [a(161)])).increases, undefined);
});

test("resets, partial or conflicting copies and an incomplete scan cannot replay a high-water mark", () => {
  const first = [row(1, 100), row(2, 200), row(3, 300)];
  let s = observe(undefined, t0, first, opt);
  s = observe(s, t0 + 1, [row(1, 95), row(2, 215), row(2, 230), row(3, 350, { tokenState: "partial" })], opt);
  assert.equal(latest(s).partial, true);
  assert.equal(latest(s).lower, 1);
  assert.equal(latest(s).tokens, 0);
  assert.equal(latest(s).increases, undefined);
  s = observe(s, t0 + 2, [row(1, 105), row(2, 180), row(3, 500)], opt);
  assert.equal(latest(s).initial, 2);
  assert.deepEqual(latest(s).increases, [[hash(1), 5]]);
  s = observe(s, t0 + 3, [row(1, -1), row(2, 198), row(3, 509), row(4, Number.MAX_SAFE_INTEGER + 1)], opt);
  assert.deepEqual(latest(s).increases, [[hash(3), 9]]);
  assert.equal(latest(s).partial, true);
  s = observe(s, t0 + 4, [row(2, 201)], { ...opt, partial: true });
  assert.deepEqual(latest(s).increases, [[hash(2), 1]]);
  assert.equal(s.history.partial, true);
  assert.equal(s.high.length, 3);
  assert.deepEqual(counterState.parse(s), s);
  clearIntervalDetails(s);
  assert.deepEqual(s.high, [[hash(2), 201]]);
  assert.doesNotMatch(JSON.stringify(s), new RegExp(hash(1) + "|" + hash(3)));
});

test("active counters retain old activity dates. Only demonstrably new sessions count from zero", () => {
  const start = (offset) => new Date(t0 + offset).toISOString();
  const active = (n) => row(1, n, { startedAt: start(-80000) });
  let s = observe(undefined, t0, [active(10000)], opt);
  s = observe(
    s,
    t0 + 100,
    [
      active(10100),
      row(2, 120, { startedAt: start(100) }),
      row(3, 150, { startedAt: start(0) }),
      row(4, 140),
      row(5, 120, { startedAt: start(101) }),
      row(6, 300, { startedAt: start(-1) }),
    ],
    opt,
  );
  assert.equal(latest(s).initial, 4);
  assert.equal(latest(s).tokens, 220);
  assert.deepEqual(latest(s).increases, [
    [hash(2), 120],
    [hash(1), 100],
  ]);
  s = observe(
    { ...s, fresh: true, high: [] },
    t0 + 200,
    [active(50000), row(7, 1000, { startedAt: start(150) })],
    opt,
  );
  assert.equal(s.history.windows.length, 1);
  assert.deepEqual(latest(observe(s, t0 + 300, [active(50100)], opt)).increases, [[hash(1), 100]]);
});

test("bounded newest check details do not change totals, overflow, or exceed the source budget", () => {
  const scan = (i) => Array.from({ length: 145 }, (_, j) => row(j + 1, (j + 1) * i));
  let s = observe(undefined, t0, scan(0), opt);
  for (let i = 1; i <= 9; i++) s = observe(s, t0 + i, scan(i), opt);
  assert.equal(s.history.windows[0].increases, undefined);
  assert.equal(s.history.windows[0].tokens, 10585);
  assert.equal(latest(s).increases.length, changesPerInterval);
  assert.deepEqual(latest(s).increases[0], [hash(145), 145]);
  assert.equal(latest(s).changed, 145);
  const size = () => s.history.windows.reduce((n, w) => n + (w.increases?.length ?? 0), 0);
  assert.equal(size(), intervalDetailLimit);
  s = observe(s, t0 + 10, [row(1, 10)], opt);
  assert.equal(size(), intervalDetailLimit);
  assert.equal(s.history.windows[1].increases.length, changesPerInterval - 1);
  assert.deepEqual(counterState.parse(s), s);
  assert.equal(
    counterState.safeParse({ ...s, history: { ...s.history, windows: [latest(s), latest(s)] } }).success,
    false,
  );
  const w = latest(s);
  for (const increases of [
    [[hash(1), -1]],
    [[hash(1), 0]],
    [[hash(1), 2]],
    [["personal", 1]],
    [[hash(1), 1, "name"]],
    [
      [hash(1), 1],
      [hash(1), 1],
    ],
  ])
    assert.equal(tokenWindow.safeParse({ ...w, increases }).success, false);
  assert.throws(
    () =>
      observe(
        s,
        t0 + 20,
        [row(1, Number.MAX_SAFE_INTEGER), row(402, 4000, { startedAt: new Date(t0 + 15).toISOString() })],
        opt,
      ),
    /precision/,
  );
  const truncated = observe(
    undefined,
    t0,
    Array.from({ length: 3001 }, (_, i) => row(i, 120)),
    opt,
  );
  assert.equal(truncated.high.length, 3000);
  assert.equal(truncated.history.partial, true);
});

test("last night uses workspace-local boundaries, clips dawn, and handles DST without splitting counters", () => {
  const clock = createClock("Europe/Amsterdam");
  const span = (day, hours) => overnightSpan(clock, clock.instant(day + "T11:00"), hours);
  const spring = span("2026-03-29");
  const autumn = span("2026-10-25");
  assert.equal((spring.end - spring.start) / 3600000, 7);
  assert.equal((autumn.end - autumn.start) / 3600000, 9);
  const day = "2026-05-21";
  const custom = span(day, { from: "23:10", to: "07:15" });
  assert.equal(clock.input(custom.start), "2026-05-20T23:10");
  assert.equal(clock.input(custom.end), day + "T07:15");
  const early = clock.instant(day + "T02:03");
  assert.equal(overnightSpan(clock, early).end, early);
  assert.equal(observationSpan(clock, day + "T12:00", day + "T11:00"), null);
  assert.equal(observationSpan(clock, "2026-03-29T02:05", "2026-03-29T06:00"), null);
  assert.equal(span("2026-03-29", { from: "23:10", to: "02:05" }), null);
  assert.equal(clock.instant("2026-10-25T02:30"), Date.parse("2026-10-25T00:30:00Z"));
  const { start, end } = custom;
  const ahead = { since: start - 120000, at: start };
  const crossingStart = { since: start - 1, at: start + 1 };
  const inside = { since: start, at: end };
  const crossingEnd = { since: end - 1, at: end + 1 };
  const after = { since: end, at: end + 10000 };
  const all = [ahead, crossingStart, inside, crossingEnd, after];
  assert.deepEqual(selectIntervals(all, clock, custom), { points: [inside], crossing: 2, excluded: 4 });
  assert.equal(selectIntervals(all, clock, null).points.length, 0);
  assert.equal(selectIntervals(all, clock, custom, { first: day, last: day }).points.length, 0);
  assert.deepEqual(selectIntervals(all, clock, custom, undefined, { from: "23:10", to: "07:15" }).points, [
    inside,
  ]);
});

test("project matches are live and scoped by provider, even when original readings or assignment rules change", () => {
  const origin = randomUUID();
  const saved = [{ name: "Orbit", directories: [{ key: "one", label: "Workbench" }] }, { name: "Landing" }];
  const snapshot = (n, fields = {}) =>
    row(n, 1000000, {
      project: "Orbit",
      agent: "Agent",
      provider: "Provider",
      model: "Model",
      cost: null,
      ...fields,
    });
  const source = {
    config: { id: origin, source: "codex", label: "CLI", enabled: true },
    data: { usage: [snapshot(1, { pathKeys: ["one"] }), snapshot(2), snapshot(3, { project: "folder" })] },
  };
  const plan = {
    rates: [],
    usage: [],
    assignments: [],
    rules: [{ data: { id: "a", origin, field: "folder", match: "folder", project: "Landing" } }],
  };
  const full = () => attributeReadings(readings(plan, { sources: [source] }, "UTC"), saved);
  const windows = [
    {
      tokens: 90,
      increases: [
        [hash(1), 15],
        [hash(2), 20],
        [hash(3), 40],
        [hash(4), 15],
      ],
    },
    {
      tokens: 40,
      increases: [
        [hash(1), 20],
        [hash(4), 20],
      ],
    },
  ];
  const sum = () => intervalBreakdown(windows, "codex", full(), plan.assignments, origin);
  const groups = () => sum().projects.map((p) => [p.project, p.tokens]);
  const assign = (source, n, project) => ({ data: { source, origin, session: hash(n), project } });
  // Same folder name is insufficient. Neither the lifetime totals nor live
  // session dates contribute any tokens to a check.
  assert.deepEqual(groups(), [
    ["", 55n],
    ["Landing", 40n],
    ["Orbit", 35n],
  ]);
  assert.equal(sum().sessions.find((r) => r.session === hash(1)).checks, 2);
  assert.equal(sum().sessions.find((r) => r.session === hash(3)).match, "Saved rule");
  plan.assignments.push(assign("hermes", 2, "Wrong source"), assign("codex", 4, "Orbit"));
  assert.deepEqual(groups(), [
    ["Orbit", 70n],
    ["Landing", 40n],
    ["", 20n],
  ]);
  plan.assignments.push(assign("codex", 3, "Orbit"));
  assert.deepEqual(groups(), [
    ["Orbit", 110n],
    ["", 20n],
  ]);
  plan.assignments.pop();
  saved[0].name = "Renamed";
  plan.assignments[1].data.project = "Renamed";
  assert.deepEqual(groups(), [
    ["Renamed", 70n],
    ["Landing", 40n],
    ["", 20n],
  ]);
  const r = full().find((r) => r.session === hash(3));
  assert.equal(
    intervalBreakdown(windows, "codex", [{ ...r, conflict: true }], [], origin).sessions[0].project,
    "Landing",
  );
  assert.equal(
    intervalBreakdown(windows, "codex", [{ ...r, assignmentConflict: ["A", "B"] }], [], origin).sessions[0]
      .project,
    "",
  );
  assert.equal(
    intervalBreakdown(windows, "codex", [r, { ...r, project: "Other" }], [], origin).sessions[0].project,
    "",
  );
  assert.equal(sum().tokens, 130n);
  assert.equal(sum().unattributed, 0n);
});

test("Hermes SQL consent, partial scans, cache basis changes, manual restart, and opted-out purge", async (t) => {
  const { root, companyId, send, restart } = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = root;
  t.after(() => {
    if (old === undefined) delete process.env.ATLAS_USER_HOME;
    else process.env.ATLAS_USER_HOME = old;
  });
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const dir = join(root, ".hermes");
  await mkdir(dir);
  const file = join(dir, "state.db");
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE sessions (id,input_tokens,output_tokens,cache_read_tokens,started_at,model,cwd,title);",
  );
  const add = db.prepare("INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?)");
  const stamp = Math.floor(now / 1000) - 50000;
  add.run(
    "private-agent-id",
    150,
    20,
    null,
    stamp,
    "unpublished-model",
    "/secret/directories",
    "private title",
  );
  const config = {
    id: randomUUID(),
    label: "Local agent",
    source: "hermes",
    target: "",
    enabled: true,
    minutes: 0,
    intervals: true,
  };
  const command = (cmd, status) => send("connections", cmd, status);
  const change = async (action, options = {}, status = 200) => {
    now += 15000;
    return (await command({ action, config: { ...config, ...options } }, status))?.sources?.[0];
  };
  const refresh = async () => {
    now += 15000;
    return (await command({ action: "refresh", force: true, id: config.id })).sources[0];
  };
  const disk = async () => readFile(join(root, companyId, "connections.json"), "utf8");
  const previous = await change("connect");
  assert.deepEqual(previous.intervals.windows, []);
  await change("edit", { intervals: false, intervalDetails: true }, 400);
  await change("edit", { source: "claude", intervalDetails: true }, 400);
  db.exec("UPDATE sessions SET input_tokens=160");
  const enabled = await change("edit", { intervalDetails: true });
  assert.equal(enabled.intervals.windows[0].tokens, 10);
  assert.equal(enabled.intervals.windows[0].increases, undefined);
  await restart();
  db.exec("UPDATE sessions SET input_tokens=320");
  add.run("invalid-negative-counter", -20, 12, null, stamp, "private", "/other", "private title");
  const synced = await refresh();
  assert.equal(synced.data.countersPartial, true);
  assert.equal(synced.intervals.windows.at(-1).partial, true);
  assert.equal(synced.counters, undefined);
  const session = synced.data.usage[0].session;
  assert.deepEqual(synced.intervals.windows.at(-1).increases, [[session, 160]]);
  const raw = await disk();
  assert.match(raw, /increases/);
  assert.doesNotMatch(raw, /private|invalid-negative-counter|secret|unpublished|directories/);
  assert.doesNotMatch(
    JSON.stringify(await send("portable")),
    /intervalDetails|increases|private-agent-id|directories/,
  );
  db.exec("DELETE FROM sessions WHERE input_tokens<0;UPDATE sessions SET cache_read_tokens=700");
  const reset = await refresh();
  assert.equal(reset.intervals.windows.at(-1).initial, 1);
  assert.equal(reset.intervals.windows.at(-1).tokens, 0);
  // A failed refresh must not advance the old baseline or create an apparent zero.
  db.exec("ALTER TABLE sessions RENAME TO missing");
  const failed = await refresh();
  assert.ok(failed.error);
  assert.deepEqual(failed.intervals, reset.intervals);
  db.exec("ALTER TABLE missing RENAME TO sessions;UPDATE sessions SET cache_read_tokens=740");
  const resumed = await refresh();
  assert.deepEqual(resumed.intervals.windows.at(-1).increases, [[session, 40]]);
  assert.equal(resumed.intervals.windows.at(-1).since, reset.intervals.checked);
  const paused = await change("edit", { enabled: false, intervalDetails: true });
  db.exec("UPDATE sessions SET input_tokens=3000");
  const reconnected = await change("connect", { intervalDetails: true });
  assert.deepEqual(reconnected.intervals.windows, paused.intervals.windows);
  const optOut = await change("edit", { intervalDetails: false });
  assert.equal(optOut.intervals.windows.length, resumed.intervals.windows.length);
  assert.doesNotMatch(JSON.stringify(optOut.intervals), /increases/);
  assert.doesNotMatch(await disk(), /increases|detailed/);
  await restart();
  db.exec("UPDATE sessions SET input_tokens=3600");
  const totals = await refresh();
  assert.equal(totals.intervals.windows.at(-1).tokens, 600);
  assert.doesNotMatch(JSON.stringify(totals.intervals), /increases/);
  // Older backfill rows are baseline-only and a capped query discloses truncation.
  db.prepare(
    "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<3000) INSERT INTO sessions (id,input_tokens,output_tokens,started_at) SELECT 'old-'||i,150,20,?-i FROM n",
  ).run(stamp);
  db.exec("UPDATE sessions SET input_tokens=3660 WHERE id='private-agent-id'");
  const full = await refresh();
  assert.equal(full.data.usage.length, 3000);
  assert.equal(full.intervals.partial, true);
  assert.equal(full.intervals.windows.at(-1).tokens, 60);
  assert.equal(full.intervals.windows.at(-1).initial, 2999);
  assert.equal(full.intervals.windows.at(-1).partial, true);
  await change("edit", { intervals: false });
  assert.doesNotMatch(await disk(), /counters|increases|detailed/);
});
