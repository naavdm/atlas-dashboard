import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { moduleAt } from "./modules.mjs";

const { packSources, trackUsage } = await moduleAt("src/integrations/wire.ts");
const {
  unpackSources,
  decodeSources,
  sourceWatch,
  guardedWatch,
  baselineWatch,
  historyProtocol,
  summaryProtocol,
  connectionPayload,
  connectionsSchema,
} = await moduleAt("src/shared/connections.ts");
const { mergeLogs } = await moduleAt("src/integrations/usage-index.ts");
const { responsive } = await moduleAt("src/shared/usage-steps.ts");
const { prepareReadings, sharedReadings } = await moduleAt("src/shared/usage-cache.ts");
const { readings, summarize } = await moduleAt("src/shared/analytics.ts");
const { attributeReadings } = await moduleAt("src/shared/attribution.ts");

const first = randomUUID(),
  second = randomUUID();
const directory = "d".repeat(64),
  remote = "b".repeat(64);
const source = {
  enabled: true,
  id: first,
  source: "claude",
  target: "",
  pathMatching: true,
  label: "Reader",
  minutes: 0,
};
const record = (i) => ({
  id: "claude:" + String(i).padStart(20, "0"),
  at: new Date(1743285600000 + i * 120000).toISOString(),
  provider: "Anthropic",
  model: i % 7 ? "model-A" : "model-B",
  agent: i % 2 ? "Claude Code" : "Subagent",
  project: "private-name",
  session: "hash-" + Math.floor(i / 7),
  total: 14,
  input: 4,
  output: 5,
  cacheWrite: 3,
  cacheRead: 2,
  reasoning: null,
  tools: null,
  calls: 1,
  cost: null,
  kind: "unknown",
  ...(i % 3 && { pathKeys: [directory, remote] }),
  ...(i % 4 && { repoKey: remote }),
  ...(i % 5 && { cacheWrite1h: 1 }),
  ...(!(i % 2) && { activity: "subagent" }),
  ...(i % 11 === 0 && { tokenState: "partial" }),
});
const many = (n) => Array.from({ length: n }, (_, i) => record(i));
const payload = (usage) => connectionPayload.parse({ usage, summary: "Recorded responses" });
const connected = (data, config = source) => ({
  config,
  auth: "none",
  checked: null,
  updated: null,
  error: null,
  data,
});
const snapshot = (data, additional = []) => ({
  version: randomUUID(),
  preview: false,
  homeAvailable: true,
  secureStorage: false,
  sources: [connected(data), ...additional],
});
const wire = (state, protocol = historyProtocol, previous) =>
  JSON.parse(JSON.stringify(packSources(state, sourceWatch(previous, protocol))));
const plan = () => ({
  usage: [
    {
      data: {
        id: "local-one",
        session: "manual",
        project: "Reader",
        model: "Manual",
        provider: "Offline",
        agent: "",
        at: record(1).at,
        input: 5,
        output: 4,
        cacheWrite: 0,
        cacheRead: 0,
        reasoning: null,
        cost: 5,
        kind: "subscription",
      },
    },
  ],
  rates: [
    {
      data: {
        id: randomUUID(),
        source: "claude",
        provider: "Anthropic",
        model: "model-A",
        from: "2025-01-01",
        input: 1,
        output: 2,
        cacheRead: 0.1,
        cacheWrite: 3,
        cacheWrite1h: 4,
      },
    },
  ],
  rules: [],
  jobs: [],
  assignments: [{ data: { source: "claude", origin: first, session: "hash-0", project: "Assigned" } }],
});
const projects = [{ name: "Mapped", id: randomUUID(), directories: [{ key: directory, label: "Work" }] }];

test("summary hides counters and session labels, preserves a real usable timestamp and refuses history tags", () => {
  const rows = many(120);
  rows[118].tokenState = "missing";
  rows[119].at = "2099-01-01T10:00:00.000Z";
  const state = snapshot(payload(rows));
  const result = wire(state, summaryProtocol);
  assert(!JSON.stringify(result).includes("private-name"));
  assert(!JSON.stringify(result).includes(directory));
  assert(!JSON.stringify(result).includes("hash-"));
  const summary = unpackSources(result);
  assert.deepEqual(summary.sources[0].usageSummary, { count: 120, latest: rows[117].at, next: rows[119].at });
  assert.equal(summary.sources[0].data.usage.length, 0);
  const same = wire(state, summaryProtocol, summary);
  assert.equal(same.sources[0].data, null);
  assert.equal(unpackSources(same, summary).sources[0].data, summary.sources[0].data);
  const full = unpackSources(wire(state, historyProtocol, summary), summary);
  assert.deepEqual(full.sources[0].data.usage, rows);
  assert.notEqual(full.sources[0].payloadTag, summary.sources[0].payloadTag);
  assert.throws(() => unpackSources(same, full));
  assert.throws(() => unpackSources(wire(state, historyProtocol, full), summary));
  assert.equal(unpackSources(wire(state, summaryProtocol, full), full).sources[0].data.usage.length, 0);
  assert.equal(packSources(state, "unknown-watch"), state);
  const missing = snapshot(payload([{ ...record(2), tokenState: "missing" }]));
  assert.deepEqual(unpackSources(wire(missing, summaryProtocol)).sources[0].usageSummary, { count: 1 });
});

test("typed column transport preserves values, sparse optional fields and legacy request behavior", async () => {
  const rows = many(1000);
  Object.assign(rows[0], {
    jobId: "job",
    tools: 0,
    cost: 0.25,
    kind: "billed",
    elapsed: 30,
    conflict: false,
    startedAt: "2025-01-01T12:30:00+02:00",
    upstream: record(1).id,
  });
  rows[1].pathKeys = [];
  rows[2].cacheWrite = null;
  rows[3].pathKeys = [directory, "a".repeat(64)];
  const data = payload(rows);
  const state = snapshot(data);
  assert.equal(packSources(state, undefined), state);
  const legacy = wire(state, "legacy-v0");
  assert.deepEqual(legacy, state);
  const old = packSources(state, sourceWatch());
  assert.equal(old.sources[0].data.usage.length, 1000);
  assert.equal(old.sources[0].usageTable, undefined);
  const compact = wire(state);
  assert(compact.sources[0].usageTable);
  assert.equal(compact.sources[0].data.usage.length, 0);
  assert(JSON.stringify(compact).length < JSON.stringify(old).length / 4);
  const restored = unpackSources(compact);
  assert.deepEqual(restored.sources[0].data, data);
  assert.equal(restored.sources[0].usageTable, undefined);
  assert.deepEqual(await responsive(decodeSources(compact)), restored);
  const compactOld = wire(state, historyProtocol, restored);
  assert.equal(compactOld.sources[0].data, null);
  assert.equal(unpackSources(compactOld, restored).sources[0].data, restored.sources[0].data);
  const small = wire(snapshot(payload(many(63))));
  assert.equal(small.sources[0].data.usage.length, 63);
  assert.deepEqual(unpackSources(legacy), connectionsSchema.parse(state));
});

test("sparse and full refreshes use exact prior indices only within one approved reader", () => {
  const original = payload(many(1000));
  const prior = unpackSources(wire(snapshot(original)));
  const current = payload([
    ...many(81).map((_, i) => record(1001 + i)),
    ...original.usage.slice(50, 969).reverse(),
  ]);
  trackUsage(original, current);
  const after = snapshot(current);
  const update = wire(after, historyProtocol, prior);
  assert.equal(update.sources[0].usageTable.count, 81);
  assert.equal(update.sources[0].usagePatch.order.length, 1000);
  const result = unpackSources(update, prior);
  assert.deepEqual(result.sources[0].data, current);
  assert.equal(result.sources[0].data.usage[81], prior.sources[0].data.usage[968]);
  assert.throws(() => unpackSources(update));
  for (const change of [
    { enabled: false },
    { id: second },
    { target: "other" },
    { pathMatching: false },
    { subagents: true },
  ]) {
    const invalid = structuredClone(update);
    Object.assign(invalid.sources[0].config, change);
    assert.throws(() => unpackSources(invalid, prior));
  }
  const gone = unpackSources(wire(snapshot(null), historyProtocol, prior), prior);
  assert.equal(gone.sources[0].data, null);
  const replaced = payload(many(1000));
  assert.deepEqual(
    unpackSources(wire(snapshot(replaced), historyProtocol, prior), prior).sources[0].data,
    replaced,
  );
  const summary = wire(after, summaryProtocol, prior);
  assert(!summary.sources[0].usagePatch && !summary.sources[0].usageTable);
});

test("malformed history cannot bypass row validation or produce a partial snapshot", async () => {
  const data = payload(many(1000));
  const packed = wire(snapshot(data));
  for (const damage of [
    (_, s) => (s.usageTable = null),
    (_, s) => (s.usageSummary = { count: 1000 }),
    (_, s) => (s.data.usage = [record(33)]),
    (_, s) => delete s.payloadTag,
    (_, s) => (s.config.enabled = false),
    (t) => (t.count = 10001),
    (t) => (t.count = 0),
    (t) => (t.columns.total.values = [-1]),
    (t) => (t.columns.jobId = { values: ["\u0000"] }),
    (t) => delete t.columns.model,
    (t) => (t.columns.total.values = [null]),
    (t) => (t.columns.provider.indices = [-1]),
    (t) => (t.columns.model.indices[9] = -1),
    (t) => (t.columns.model.indices[6] = 0.5),
    (t) => (t.columns.pathKeys.values = [["invalid"]]),
    (t) => (t.columns.pathKeys.values = [Array(25).fill(directory)]),
    (t) => (t.columns.secret = { values: ["test"] }),
    (t) => (t.columns.constructor = { values: ["test"] }),
    (t) => (t.columns.cacheWrite1h.indices[0] = 10000),
    (t) => (t.columns.cacheWrite1h.values = []),
    (t) => (t.columns.session.values = ["x".repeat(129)]),
    (t) => (t.columns.at.values[0] = "not-a-date"),
    (t) => (t.columns.at.unknown = true),
    (t) => t.columns.at.values.pop(),
  ]) {
    const packet = structuredClone(packed);
    damage(packet.sources[0].usageTable, packet.sources[0]);
    assert.throws(() => unpackSources(packet));
  }
  const cancel = new AbortController();
  cancel.abort();
  await assert.rejects(responsive(decodeSources(packed), cancel.signal), { name: "AbortError" });
  assert.deepEqual(unpackSources(packed).sources[0].data, data);
});

test("warm and changed results match cold reconstruction, including pricing, project rules, DST and ties", async () => {
  const local = plan();
  const zone = "Europe/Amsterdam";
  const initial = payload(many(750));
  const baseline = snapshot(initial);
  const fresh = (sources, p = local, zoneId = zone, jobs = projects) =>
    attributeReadings(readings(p, sources, zoneId), jobs);
  const compare = async (sources, p = local, z = zone, jobs = projects) => {
    const rows = await responsive(prepareReadings(p, sources, z, jobs));
    const sync = sharedReadings(p, sources, z, jobs);
    assert.equal(sync, rows);
    const expected = fresh(sources, p, z, jobs);
    assert.deepEqual(rows, expected);
    assert.deepEqual(summarize(rows), summarize(expected));
    return rows;
  };
  const old = await compare(baseline);
  const changed = (usage) => snapshot({ ...initial, usage });
  const retained = initial.usage[25];
  const correction = {
    ...initial.usage[20],
    total: 140,
    input: 130,
    model: "model-A",
    output: 5,
    cacheWrite1h: 1,
  };
  const moved = [
    record(1110),
    ...initial.usage.slice(21),
    correction,
    ...initial.usage.slice(2, 20).reverse(),
  ];
  const rows = await compare(changed(moved));
  assert.equal(
    rows.find((r) => r.id === retained.id),
    old.find((r) => r.id === retained.id),
  );
  assert.notEqual(
    rows.find((r) => r.id === correction.id),
    old.find((r) => r.id === correction.id),
  );
  assert.equal(rows.find((r) => r.id === correction.id).kind, "estimate");
  assert.equal(old.find((r) => r.id === correction.id).total, 14);
  assert.equal(rows.find((r) => r.id === record(3).id).project, "Assigned");
  assert.equal(rows.find((r) => r.id === record(11).id).project, "Mapped");
  assert.equal(rows.find((r) => r.id === record(11).id).tokenState, "partial");

  const tied = [{ ...record(939), at: moved[0].at }, moved[0], ...moved.slice(1)];
  await compare(changed(tied));
  await compare(changed([tied[1], tied[0], ...tied.slice(2)]));
  await compare(changed(tied.slice(1).reverse()));
  await compare(changed(moved), { ...local, assignments: [] });
  await compare(changed(moved), { ...local, rates: [] });
  await compare(changed(moved), {
    ...local,
    rules: [{ data: { id: "r", field: "folder", origin: first, match: "private-name", project: "Mapped" } }],
  });
  await compare(changed(moved), local, "UTC");
  await compare(changed(moved), local, zone, [{ ...projects[0], name: "Reassigned" }]);
  const renamed = changed(moved);
  renamed.sources[0].config = { ...source, label: "New label" };
  await compare(renamed);
  const manual = { ...local, usage: [] };
  await compare(changed(moved), manual);
});

test("copies, aliased providers, future records and changed ownership never take an unsafe shortcut", async () => {
  const initial = payload(many(640));
  const secondary = { ...source, id: second, label: "Second" };
  const firstCopy = initial.usage[59];
  const alternative = { ...firstCopy, total: 200, output: 191 };
  const local = plan();
  const compare = (data) => {
    const actual = sharedReadings(local, data, "UTC", projects);
    assert.deepEqual(actual, attributeReadings(readings(local, data, "UTC"), projects));
    return actual;
  };
  const refresh = (usage, config = secondary, primary = initial.usage) =>
    snapshot({ ...initial, usage: primary }, [connected({ ...initial, usage }, config)]);
  compare(refresh([record(1200)]));
  const duplicate = compare(refresh([alternative, record(1200)]));
  assert.equal(duplicate.find((r) => r.id === firstCopy.id).copies, 2);
  assert(duplicate.find((r) => r.id === firstCopy.id).conflict);
  compare(refresh([record(1200)]));
  compare(refresh([record(1200), record(1200)]));
  compare(refresh([record(1200)]));
  compare(refresh([{ ...record(1201), at: "2099-01-01T22:00:00Z" }]));
  compare(refresh([record(1200)]));
  compare(refresh([{ ...record(1201), at: "invalid" }]));
  const router = { ...secondary, source: "openrouterFile", pathMatching: undefined };
  compare(refresh([record(1200)], router));
  const alias = compare(refresh([{ ...record(1201), upstream: firstCopy.id }], router));
  assert(alias.some((r) => r.copies === 2));
  compare(refresh([record(1200)], router));
  compare(
    refresh(
      [firstCopy],
      router,
      initial.usage.filter((r) => r !== firstCopy),
    ),
  );
  const disabled = refresh([record(1200)], { ...secondary, enabled: false });
  assert(!compare(disabled).some((r) => r.id === record(1200).id));
  compare(refresh([record(1200)]));
});

test("file refresh reuses validated rows by content, validates corrections and rejects extra fields", () => {
  const log = (rows, key) => ({
    logs: [{ key, counters: { rows, skipped: 0, duplicates: 0, partial: false } }],
    partial: false,
  });
  const initial = mergeLogs(log(many(150), "old"));
  const retained = initial.payload.usage.find((r) => r.id === record(2).id);
  const changed = many(151);
  changed[30].total = 15;
  changed[30].output = 6;
  const result = mergeLogs(log(changed, "new"), initial);
  assert.equal(result.payload.usage.length, 151);
  assert.equal(
    result.payload.usage.find((r) => r.id === retained.id),
    retained,
  );
  assert.equal(result.payload.usage.find((r) => r.id === record(30).id).total, 15);
  assert.equal(initial.payload.usage.find((r) => r.id === record(30).id).total, 14);
  for (const damage of [{ extra: "raw response" }, { total: -1 }, { pathKeys: ["invalid"] }]) {
    const broken = many(151);
    Object.assign(broken[29], damage);
    assert.throws(() => mergeLogs(log(broken, "third"), result));
  }
});

test("compact update runs preserve exact row indices, enforce bounds and stay optional for old clients", () => {
  const previous = payload(many(1000));
  const baseline = unpackSources(wire(snapshot(previous)));
  const changed = payload([
    record(1010),
    ...previous.usage.slice(0, 49),
    { ...previous.usage[49], cost: 15, kind: "billed" },
    ...previous.usage.slice(50, 999),
  ]);
  trackUsage(previous, changed);
  const recent = snapshot(changed);
  const current = wire(recent, historyProtocol, baseline);
  const legacy = packSources(recent, sourceWatch(baseline));
  assert.equal(legacy.sources[0].usagePatch.order.length, 1000);
  assert.deepEqual(current.sources[0].usagePatch.runs, [
    [-1, 1],
    [0, 49],
    [-1, 1],
    [50, 949],
  ]);
  assert.deepEqual(
    unpackSources(current, baseline),
    unpackSources(JSON.parse(JSON.stringify(legacy)), baseline),
  );
  assert.deepEqual(unpackSources(current, baseline).sources[0].data, changed);
  for (const damage of [
    (p) => (p.order = [0]),
    (p) => (p.runs = []),
    (p) =>
      (p.runs = [
        [-1, 2],
        [0, 5000],
        [0, 6000],
      ]),
    (p) =>
      (p.runs = [
        [-1, 2],
        [1000, 1],
      ]),
    (p) =>
      (p.runs = [
        [-1, 2],
        [0, 10],
        [9, 9],
      ]),
    (p) =>
      (p.runs = [
        [-1, 1],
        [0, 1],
      ]),
    (p) =>
      (p.runs = [
        [-1, 3],
        [0, 1],
      ]),
    (p) =>
      (p.runs = [
        [-1, 2],
        [0, -1],
      ]),
    (p) =>
      (p.runs = [
        [-1, 2],
        [0, 0],
      ]),
    (p) =>
      (p.runs = [
        [-1, 2],
        [0, 0.5],
      ]),
    (p) =>
      (p.runs = [
        [-1, 2],
        [0, 1, 1],
      ]),
    (p) => (p.runs = [[-1, 2], ...Array.from({ length: 256 }, (_, i) => [i, 1])]),
  ]) {
    const broken = structuredClone(current);
    damage(broken.sources[0].usagePatch);
    assert.throws(() => unpackSources(broken, baseline));
  }
});

test("interval session digests stay on history reads, including while observations cannot refresh", () => {
  const state = snapshot(payload(many(3)));
  state.sources[0].config = {
    ...source,
    source: "codex",
    target: "cli",
    intervals: true,
    intervalDetails: true,
  };
  state.sources[0].intervals = {
    started: 100,
    checked: 200,
    windows: [
      { since: 100, at: 200, tokens: 4, changed: 1, initial: 0, lower: 0, increases: [["e".repeat(20), 4]] },
    ],
  };
  const evidence = { sessions: 1, checked: 200, detailed: true, partial: false, increased: true };
  state.sources[0].counterBaseline = evidence;
  for (const protocol of [summaryProtocol, historyProtocol]) {
    const current = sourceWatch(undefined, protocol + baselineWatch);
    const received = packSources(state, guardedWatch + current);
    assert.deepEqual(unpackSources(received).sources[0].counterBaseline, evidence);
    assert.equal(packSources(state, current).sources[0].counterBaseline, undefined);
    assert.equal(packSources(state, guardedWatch + protocol).sources[0].counterBaseline, undefined);
    if (protocol === summaryProtocol) {
      assert(!JSON.stringify(received).includes("e".repeat(20)));
      assert(!JSON.stringify(received).includes("private-name"));
      assert(!received.sources[0].intervals);
    }
  }
  const full = unpackSources(wire(state));
  assert.deepEqual(full.sources[0].intervals, state.sources[0].intervals);
  const summary = wire(state, summaryProtocol);
  assert(!JSON.stringify(summary).includes("e".repeat(20)));
  assert(!unpackSources(summary).sources[0].intervals);
  const disabled = {
    ...state,
    sources: [{ ...state.sources[0], config: { ...state.sources[0].config, enabled: false } }],
  };
  assert.equal(unpackSources(wire(disabled, summaryProtocol)).sources[0].data, null);
  state.sources[0].data = null;
  assert.equal(wire(state, summaryProtocol).sources[0].intervals, undefined);
  assert.deepEqual(wire(state).sources[0].intervals, full.sources[0].intervals);
});
