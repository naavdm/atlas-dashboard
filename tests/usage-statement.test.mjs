import { test } from "node:test";
import { randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { usageStatement, statementFields, evidenceSummary, recordedWork } = await moduleAt(
  "src/shared/usage-statement.ts",
);
const { readings, summarize, metricValue, metrics } = await moduleAt("src/shared/analytics.ts");
const { createClock } = await moduleAt("src/lib/zoned.ts");
const { usageWindow } = await moduleAt("src/shared/usage-period.ts");
const { sourceId } = await moduleAt("src/shared/usage-evidence.ts");
const { missingKey } = await moduleAt("src/shared/usage-groups.ts");
const { usageEntry, timeEntry } = await moduleAt("src/shared/planner.ts");
const day = 86400000,
  base = Date.parse("2026-03-16T08:30:00Z");
const range = usageWindow("lastWeek", "2026-03-23", "mon", {});
const row = {
  at: new Date(base).toISOString(),
  provider: "OpenAI",
  model: "gpt-5.3-codex",
  agent: "Developer",
  session: "x",
  project: "Orbit",
  input: 100,
  output: 15,
  cacheRead: 30,
  cacheWrite: 0,
  reasoning: 4,
  cost: null,
  kind: "estimate",
};
const local = (entries, rates = []) => ({
  usage: entries.map((x) => ({ data: usageEntry.parse({ ...row, id: uuid(), ...x }) })),
  assignments: [],
  rates: rates.map((data) => ({ data })),
});
const source = (id, usage) => ({ config: { id, source: id, label: id, enabled: true }, data: { usage } });
const statement = (
  rows,
  previous = [],
  field = "project",
  metric = "total",
  limited = new Set(),
  offline = false,
) => usageStatement(rows, previous, field, metric, range, limited, new Map(), undefined, offline);
test("three sources reconcile one response once, keeping subscription, spend, estimates and value separate", () => {
  const provider = { ...row, total: 115, kind: "unknown", id: "openai:1" };
  const proxy = {
    ...provider,
    model: "other",
    id: "openrouter:1",
    upstream: provider.id,
    cost: 0.05,
    kind: "billed",
  };
  const rate = {
    id: uuid(),
    from: "2026-01-01",
    source: "local",
    model: row.model,
    provider: row.provider,
    input: 2,
    output: 15,
    cacheRead: 0.25,
    cacheWrite: 0,
  };
  const data = readings(
    local(
      [
        { kind: "subscription", cost: 10, project: "", model: "Unpriced", session: "" },
        { cost: 5, project: "Unassigned", jobId: "job-1" },
        { kind: "billed", cost: 0, project: "Orbit", session: "z" },
      ],
      [rate],
    ),
    { sources: [source("openai", [provider]), source("openrouterFile", [proxy])] },
    "UTC",
  );
  const sum = summarize(data);
  assert.equal(data.length, 4);
  assert.equal(sum.copies, 1);
  assert.equal(sum.billed, 0.05);
  assert.equal(sum.subscription, 10);
  assert.equal(sum.estimate, 5);
  assert.equal(sum.valued, 2);
  assert.equal(statement(data, [], "provider", "expenses").trend.now.value, 10.05);
  const proof = evidenceSummary(data, new Set([sourceId(data[0])]));
  assert.equal(proof.limited, 1);
  assert.equal(proof.rates.get(rate.id), 2);
  assert.equal(proof.unknownProject, 1);
  assert.equal(proof.unpriced, 2);
  const lines = statement(data).lines;
  assert.equal(new Set(lines.map((x) => x.label)).size, 3);
  assert.equal(lines.find((l) => l.key === missingKey).current.count, 1);
  for (const field of statementFields)
    for (const metric of Object.keys(metrics)) {
      const { lines, trend } = statement(data, [], field, metric);
      assert.equal(
        lines.reduce((n, l) => n + l.current.count, 0),
        4,
        field + metric,
      );
      assert.equal(
        lines.reduce((n, l) => n + l.current.reported, 0),
        trend.now.reported,
      );
      const exact = data.reduce((n, r) => n + (metricValue(r, metric) ?? 0), 0);
      assert.ok(Math.abs(lines.reduce((n, l) => n + l.current.value, 0) - exact) < 1e-8, field + metric);
      if (exact > 0) assert.ok(Math.abs(lines.reduce((n, l) => n + (l.share ?? 0), 0) - 1) < 1e-10);
    }
});
test("prior week changes are conditional and missing projects never get invented baselines", () => {
  const series = (offset, output) =>
    readings(
      local(
        Array.from({ length: 7 }, (_, i) => ({
          at: new Date(base + (i - offset) * day).toISOString(),
          output,
          project: i ? "Orbit" : offset ? "Old" : "New",
        })),
      ),
      undefined,
      "UTC",
    );
  const current = series(0, 40),
    previous = series(7, 20),
    good = statement(current, previous);
  assert.equal(good.reason, undefined);
  assert.equal(good.trend.difference, 140);
  assert.equal(good.lines[0].delta, 120);
  assert.equal(good.lines[0].label, "Orbit");
  assert.equal(good.lines[1].delta, null);
  assert.equal(good.lines[2].delta, null);
  const limited = new Set([sourceId(previous[0])]);
  for (const x of [
    statement(current, previous, "model", "total", limited),
    statement(current, previous, "agent", "total", new Set(), true),
    statement(current, previous.slice(0, 2)),
    statement(current, []),
  ]) {
    assert.ok(x.reason);
    assert.ok(x.lines.every((l) => l.delta === null));
    assert.equal(x.trend.now.reported, 7);
  }
});
test("credit interval overlaps before project filtering, use local days and keep sessions out", () => {
  const clock = createClock("UTC");
  function log(project, start, minutes) {
    const from = base + start * 60000,
      until = from + minutes * 60000;
    return {
      data: timeEntry.parse({
        project,
        id: uuid(),
        at: new Date(from).toISOString(),
        kind: "manual",
        title: "Work",
        minutes,
        blocks: [{ from, until }],
      }),
    };
  }
  const time = [log("Orbit", 0, 60), log("Website", 30, 60), log("", 100, 10), log("Outside", -540, 10)];
  const total = recordedWork(time, clock, range, undefined, base + day);
  assert.equal(total.size, 3);
  assert.equal(total.get("Orbit"), 3600000);
  assert.equal(recordedWork(time, clock, range, "Website", base + day).get("Website"), 1800000);
  assert.equal(recordedWork(time, clock, range, missingKey, base + day).get(missingKey), 600000);
  assert.equal(
    [...total.values()].reduce((a, b) => a + b, 0),
    6000000,
  );
  assert.equal(recordedWork(time, clock, { ...range, valid: false }).size, 0);
});
