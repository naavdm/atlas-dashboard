import { test } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { readings, summarize, monthStats, metricValue, groupBy, csv, equivalentPrice, sessionGroups } =
  await moduleAt("src/shared/analytics.ts");
const { modelRate, usageEntry } = await moduleAt("src/shared/planner.ts");
const { priceEdition, referencePrice, priceSource } = await moduleAt("src/shared/usage-prices.ts");
const { usageWindow, quietReading, inPeriod, activityTrend, usageSeries } = await moduleAt(
  "src/shared/usage-period.ts",
);
const row = {
  id: randomUUID(),
  at: "2025-03-16T22:15:00Z",
  provider: "OpenAI",
  model: "gpt-5.3-codex",
  agent: "Dev",
  session: "alpha",
  project: "App",
  input: 100,
  output: 15,
  cacheRead: 30,
  cacheWrite: 0,
  reasoning: 4,
  cost: null,
  kind: "estimate",
};
function rate(source = "local", data = {}) {
  const identity = { source, provider: row.provider, model: row.model, ...data };
  return {
    id: randomUUID(),
    from: "2025-01-01",
    ...identity,
    ...referencePrice(identity)?.amounts,
    catalog: priceEdition,
  };
}
const manual = (records, rates = []) =>
  readings(
    {
      usage: records.map((r) => ({ data: usageEntry.parse({ ...row, id: randomUUID(), ...r }) })),
      assignments: [],
      rates: rates.map((data) => ({ data })),
    },
    undefined,
    "UTC",
  );

test("verified edition integrity, exact source/model matching, no ambiguous cache write duration", () => {
  for (const key of ["gpt-5.3-codex", "gpt-5.4-2026-03-05", "gpt-5.5", "gpt-6.2-sol", "gpt-5-mini"]) {
    const published = rate("codex", { model: key });
    assert(modelRate.safeParse(published).success);
    assert(priceSource(published).includes(priceEdition));
    assert(!modelRate.safeParse({ ...published, output: 1e6 }).success);
    assert(!modelRate.safeParse({ ...published, model: key + "-variant" }).success);
    assert(!modelRate.safeParse({ ...published, source: "cursor" }).success);
  }
  assert.equal(referencePrice({ ...row, source: "openai", model: "constructor" }), undefined);
  const api = rate("claude", { provider: "Anthropic", model: "claude-sonnet-4-6" });
  assert.equal(api.cacheWrite1h, 6);
  assert(modelRate.safeParse(api).success);
  const anthropic = { ...row, cacheWrite: 10, total: 155 };
  assert.equal(equivalentPrice(anthropic, api), null);
  const split = equivalentPrice({ ...anthropic, cacheWrite1h: 3 }, api);
  assert.equal(split, (3 * 100 + 15 * 15 + 0.3 * 30 + 6 * 3 + 3.75 * 7) / 1e6);
  assert.equal(equivalentPrice({ ...anthropic, cacheWrite1h: 11 }, api), null);
  assert(!usageEntry.safeParse({ ...anthropic, cacheWrite1h: 11 }).success);
  assert.equal(
    equivalentPrice(anthropic, { ...api, cacheWrite1h: undefined }),
    (3 * 100 + 15 * 15 + 0.3 * 30 + 3.75 * 10) / 1e6,
  );
  assert.equal(equivalentPrice({ ...row, total: 115, cacheRead: null, cacheWrite: 0 }, rate("codex")), null);
  assert.equal(
    equivalentPrice({ ...row, total: 115, cacheWrite: 0 }, rate("codex")),
    (1.75 * 70 + 14 * 15 + 0.175 * 30) / 1e6,
  );
});

test("reported zero, custom estimates, subscriptions and equivalent remain separate across charts, budgets and sessions", () => {
  const values = manual(
    [
      { kind: "billed", cost: 0 },
      { kind: "billed", cost: 10 },
      { kind: "subscription", cost: 20 },
      { kind: "estimate", cost: 99 },
      {},
      { cost: null, model: "unpriced" },
    ],
    [rate()],
  );
  const stats = summarize(values);
  assert.equal(stats.expenses, 30);
  assert.equal(stats.expenseCount, 3);
  assert.equal(stats.billedCount, 2);
  assert.equal(stats.estimateCount, 2);
  assert.equal(stats.subscriptionCount, 1);
  assert.equal(stats.valued, 5);
  assert.equal(values[0].rateId, undefined);
  assert.equal(values[0].cost, 0);
  assert.equal(metricValue(values[0], "expenses"), 0);
  assert.equal(metricValue(values[3], "expenses"), null);
  assert.equal(metricValue(values[3], "estimate"), 99);
  assert.equal(metricValue(values[3], "equivalent"), (100 * 1.75 + 15 * 14 + 30 * 0.175) / 1e6);
  assert.equal(groupBy(values, "project", "expenses")[0].value, 30);
  assert.equal(sessionGroups(values)[0].expenses, 30);
  assert.equal(monthStats(values, "2025-03-16", 50, "expenses").used, 60);
  assert.equal(monthStats(values, "2025-03-16", 50, "billed").used, 20);
  assert.equal(monthStats(values, "2025-03-16", 50, "estimate").total, stats.estimate);
  assert.equal(monthStats(values, "2025-03-16", 50, "equivalent").total, stats.equivalent);
  assert.equal(monthStats(manual([{}]), "2025-03-16", 50, "expenses").used, null);
});

test("multi-reader duplicates reconcile before any API pricing and never expose path keys in CSV", () => {
  const source = (id, usage) => ({ config: { id, source: id, label: id, enabled: true }, data: { usage } });
  const codex = { ...row, id: "codex:thread", total: 115, kind: "unknown" };
  const entries = [
    { ...codex, input: null, output: null, cacheRead: null, reasoning: null },
    { ...codex, pathKeys: ["a".repeat(64)] },
  ];
  const plan = { usage: [], assignments: [], rates: [{ data: rate("codex") }] };
  const data = readings(plan, { sources: entries.map((e) => source("codex", [e])) }, "UTC");
  assert.equal(data.length, 1);
  assert.equal(data[0].equivalent, (70 * 1.75 + 15 * 14 + 30 * 0.175) / 1e6);
  assert.equal(data[0].pathKeys[0], "a".repeat(64));
  assert.equal(data[0].copies, 2);
  assert(!csv(data).includes("a".repeat(64)));
  const ambiguous = readings(
    plan,
    { sources: [...entries, { ...codex, pathKeys: ["b".repeat(64)] }].map((e) => source("codex", [e])) },
    "UTC",
  );
  assert.equal(ambiguous[0].pathKeys, undefined);
  assert.equal(ambiguous[0].conflict, true);
  const router = {
    ...codex,
    model: "vendor/model",
    id: "openrouter:1",
    upstream: "openai:1",
    kind: "billed",
    cost: 0.05,
  };
  const sources = [source("openai", [{ ...codex, id: "openai:1" }]), source("openrouterFile", [router])];
  for (const input of [sources, sources.slice().reverse()]) {
    const result = readings(undefined, { sources: input }, "UTC");
    assert.equal(result.length, 1);
    assert.equal(result[0].cost, 0.05);
    assert.equal(result[0].copies, 2);
  }
});

test("calendar periods use local days, configured week start and aligned prior cutoffs at year and month boundaries", () => {
  const window = (period, date = "2025-01-01", start = "mon", custom = {}) =>
    usageWindow(period, date, start, custom);
  assert.deepEqual(window("week"), {
    first: "2024-12-30",
    last: "2025-01-01",
    previous: { first: "2024-12-23", last: "2024-12-25" },
    valid: true,
    align: true,
  });
  assert.equal(window("week", "2025-01-01", "sun").first, "2024-12-29");
  assert.deepEqual(window("lastWeek").previous, { first: "2024-12-16", last: "2024-12-22" });
  assert.equal(window("lastWeek").last, "2024-12-29");
  assert.equal(window("today").previous.first, "2024-12-31");
  assert.equal(window("yesterday").first, "2024-12-31");
  assert.equal(window("7").first, "2024-12-26");
  assert.equal(window("30").first, "2024-12-03");
  assert.equal(window("90").first, "2024-10-04");
  assert.equal(window("all").first, "");
  assert.equal(window("month", "2024-03-29").previous.last, "2024-02-29");
  assert.equal(window("month", "2025-03-31").previous, undefined);
  assert(!window("custom", undefined, undefined, { first: "2025-02-29", last: "2025-01-01" }).valid);
  assert(!window("custom", undefined, undefined, { first: "", last: "" }).valid);
  assert(!window("custom", undefined, undefined, { first: "2024-01-01", last: "2025-01-02" }).valid);
  const slice = window("custom", undefined, undefined, { first: "2024-12-24", last: "2024-12-26" });
  assert.deepEqual(slice.previous, { first: "2024-12-21", last: "2024-12-23" });
  const last = { day: "2024-12-23", hour: 15, minute: 0 };
  assert(inPeriod(last, slice.previous, 900));
  assert(!inPeriod({ ...last, minute: 1 }, slice.previous, 900));
  assert(inPeriod({ ...last, day: "2024-12-22", minute: 1 }, slice.previous, 900));
});

test("quiet-hour filtering respects timezone boundaries and DST. Missing data is never interpreted as a zero trend", () => {
  const inputs = ["2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z", "2026-10-25T06:00:00Z"];
  const rows = readings(
    { assignments: [], usage: inputs.map((at) => ({ data: { ...row, id: randomUUID(), at } })) },
    null,
    "Europe/Amsterdam",
  );
  assert.equal(rows.filter((r) => quietReading(r, { from: "22:00", to: "07:00" })).length, 2);
  assert.equal(rows.filter((r) => quietReading(r, { from: "02:30", to: "02:31" })).length, 2);
  const series = usageSeries(rows, "total");
  assert.equal(series[0].value, 435);
  assert.equal(activityTrend(rows, [], "total").percent, null);
  assert.equal(activityTrend(rows, rows.slice(0, 1), "total").percent, 200);
  assert.equal(activityTrend(rows, rows, "expenses").difference, null);
  const long = Array.from({ length: 400 }, (_, i) => ({
    ...rows[0],
    day: new Date(Date.UTC(2023, 1, i + 1)).toISOString().slice(0, 10),
  }));
  const monthly = usageSeries(long, "total");
  assert.equal(monthly[0].key, "2023-02");
  assert.equal(monthly[0].reported, 28);
  assert.equal(
    monthly.reduce((n, r) => n + r.value, 0),
    400 * 145,
  );
});

test("fee-only records do not invent zero tokens, requests or automation totals. Partial sessions cannot be priced", () => {
  const costOnly = {
    kind: "subscription",
    cost: 21,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    jobId: "billing",
  };
  const [fee] = manual([costOnly], [rate()]);
  assert.equal(fee.tokenState, "missing");
  for (const key of [
    "total",
    "input",
    "output",
    "cacheRead",
    "cacheWrite",
    "reasoning",
    "calls",
    "tools",
    "equivalent",
  ]) {
    assert.equal(metricValue(fee, key), null, key);
    assert.deepEqual(usageSeries([fee], key), []);
  }
  assert.equal(metricValue(fee, "subscription"), 21);
  assert.equal(metricValue(fee, "expenses"), 21);
  assert.equal(summarize([fee]).tokenCount, 0);
  assert.equal(summarize([fee]).backgroundRows, 0);
  assert.equal(sessionGroups([fee])[0].tokenCount, 0);
  assert.equal(summarize([fee]).counts.size, 0);
  assert.equal(summarize(manual([{ ...costOnly, calls: 0 }])).counts.get("calls").total, 0);
  assert(csv([fee]).includes('""' + ',""'.repeat(8)));
  const partial = { ...row, total: 145, tokenState: "partial" };
  assert.equal(equivalentPrice(partial, rate()), null);
  assert.equal(summarize([partial]).partialCount, 1);
});

test("a saved project assignment survives a new OpenRouter export with an exact upstream identity", () => {
  const source = (id, usage) => ({ config: { id, source: id, label: id, enabled: true }, data: { usage } });
  const direct = { ...row, id: "openai:1", total: 115, kind: "unknown" };
  const via = {
    ...direct,
    model: "vendor/model",
    id: "openrouter:1",
    upstream: direct.id,
    session: "other",
    kind: "billed",
    cost: 0.05,
  };
  const sources = [source("openai", [direct]), source("openrouterFile", [via])];
  for (const order of [sources, sources.slice().reverse()]) {
    const [result] = readings(
      {
        assignments: [
          { data: { source: "openai", origin: "openai", session: direct.session, project: "Saved" } },
        ],
        usage: [],
      },
      { sources: order },
      "UTC",
    );
    assert.equal(result.project, "Saved");
    assert.equal(result.sessionKey, "openai@openai:alpha");
    assert.equal(result.cost, 0.05);
    assert.equal(result.chargeFrom, "openrouterFile");
    assert.equal(result.projectOverride, true);
    assert.equal(result.copies, 2);
  }
  const [conflict] = readings(
    undefined,
    { sources: [sources[0], source("openrouterFile", [{ ...via, total: 118 }])] },
    "UTC",
  );
  assert(conflict.conflict);
});

test("observed changes require a whole interval within one local quiet period across midnight and DST", async () => {
  const { createClock } = await moduleAt("src/lib/zoned.ts");
  const { withinObservation } = await moduleAt("src/shared/usage-period.ts");
  const zone = createClock("Europe/Amsterdam");
  const quiet = { from: "22:00", to: "07:00" };
  const match = (since, at, range, window = quiet) =>
    withinObservation({ since: Date.parse(since), at: Date.parse(at) }, zone, range, window);
  const day = { first: "2026-03-29", last: "2026-03-29" };
  assert(match("2026-03-28T21:00:00Z", "2026-03-29T05:00:00Z"));
  assert(!match("2026-03-28T20:59:59Z", "2026-03-29T05:00:00Z"));
  assert(!match("2026-03-28T21:00:00Z", "2026-03-29T05:00:01Z"));
  assert(!match("2026-03-28T21:00:00Z", "2026-03-29T04:30:00Z", day));
  assert(match("2026-03-28T23:00:00Z", "2026-03-29T04:30:00Z", day));
  assert(!match("2026-03-28T23:00:00Z", "2026-03-29T00:01:00Z", day, { from: "00:00", to: "02:30" }));
  assert(match("2026-10-24T20:00:00Z", "2026-10-25T06:00:00Z"));
  assert(!match("2026-10-24T20:00:00Z", "2026-10-26T06:00:00Z"));
  assert(!match("2026-10-24T21:00:00Z", "2026-10-24T20:00:00Z"));
  assert(match("2026-03-29T10:00:00Z", "2026-03-29T12:00:00Z", day, { from: "12:00", to: "14:00" }));
});
