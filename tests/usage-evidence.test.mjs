import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { activityTrend, usageSeries, usageWindow } = await moduleAt("src/shared/usage-period.ts");
const { datedCounter, limitedUsageSources } = await moduleAt("src/shared/usage-evidence.ts");
const { usageSpike, monthStats, summarize, groupBy, hourly } = await moduleAt("src/shared/analytics.ts");
const { quotaLines } = await moduleAt("src/shared/quota-history.ts");
const { quotaForecast } = await moduleAt("src/shared/quota-pace.ts");
const today = "2026-03-30";
const range = usageWindow("30", today, "mon", {});
const ago = (days) => new Date(Date.parse(today) - days * 86400_000).toISOString().slice(0, 10);
const entry = (days, extra = {}) => ({
  source: "local",
  session: "build",
  at: ago(days) + "T09:00:00Z",
  day: ago(days),
  hour: 9,
  total: 200,
  input: 150,
  output: 50,
  tools: 1,
  cost: 10,
  kind: "billed",
  project: "Workspace",
  ...extra,
});
const now = Array.from({ length: 30 }, (_, i) => entry(i));
const prior = Array.from({ length: 30 }, (_, i) => entry(30 + i, { total: 100, input: 50 }));
const compare = (current, previous, metric = "total", limited) =>
  activityTrend(current, previous, metric, range, limited);
const patch = (data, fields) => [{ ...data[0], ...fields }, ...data.slice(1)];
test("A sparse period keeps both totals and hides unsupported changes", () => {
  const trend = compare(now, prior.slice(0, 2));
  assert.equal(trend.now.value, 6000);
  assert.equal(trend.prior.value, 200);
  assert.equal(trend.now.days, 30);
  assert.equal(trend.prior.days, 2);
  assert.equal(trend.prior.expected, 30);
  assert.equal(trend.percent, null);
  assert.equal(trend.difference, null);
  assert.equal(trend.reason, "sparse");
  // A busy day with many entries is still just one day of evidence.
  assert.equal(compare(Array(80).fill(now[0]), prior).reason, "sparse");
  assert.equal(compare(now, prior.slice(0, 20)).percent, null);
  assert.equal(compare(now.slice(0, 21), prior.slice(0, 21)).percent, 100);
  assert.equal(compare(now, prior).percent, 100);
  assert.equal(
    compare(
      now.map((r) => ({ ...r, total: 50 })),
      prior,
    ).percent,
    -50,
  );
  const none = compare(now, []);
  assert.equal(none.reason, "empty");
  assert.equal(none.difference, null);
  const zero = compare(
    now,
    prior.map((r) => ({ ...r, tools: 0 })),
    "tools",
  );
  assert.equal(zero.difference, 30);
  assert.equal(zero.percent, null);
});
test("A selected weekday/hour compares only eligible calendar dates, including a DST change", () => {
  const period = usageWindow("7", today, "mon", {});
  const mondayAtNine = 9;
  const actual = activityTrend(
    [entry(0)],
    [entry(7, { total: 100 })],
    "total",
    period,
    undefined,
    mondayAtNine,
  );
  assert.equal(actual.now.expected, 1);
  assert.equal(actual.prior.expected, 1);
  assert.equal(actual.percent, 100);
  const unequal = activityTrend([entry(0)], [entry(35)], "total", range, undefined, mondayAtNine);
  assert.equal(unequal.now.expected, 5);
  assert.equal(unequal.prior.expected, 4);
  assert.equal(unequal.reason, "dates");
  assert.equal(unequal.percent, null);
});
test("Partial token data stay lower bounds, with independent component and fee evidence", () => {
  const partial = patch(now, { tokenState: "partial", activity: "automation", output: null });
  const trend = compare(partial, prior);
  assert.equal(trend.now.partial, true);
  assert.equal(trend.reason, "partial");
  assert.equal(trend.percent, null);
  assert.equal(usageSeries(partial, "total").at(-1).partial, true);
  assert.equal(hourly(partial, "total")[9].partial, true);
  assert.equal(groupBy(partial, "project", "total")[0].partial, true);
  assert.equal(summarize(partial).backgroundPartial, true);
  assert.equal(summarize(partial).background, 200);
  assert.equal(compare(partial, prior, "input").percent, 200);
  assert.equal(compare(partial, prior, "output").percent, null);
  assert.equal(compare(partial, prior, "expenses").percent, 0);
  assert.equal(compare(patch(now, { tools: null }), prior, "tools").reason, "partial");
  assert.equal(compare(patch(now, { conflict: true }), prior).reason, "partial");
  const fee = entry(0, {
    total: 0,
    input: 0,
    output: 0,
    tools: null,
    cost: 12,
    kind: "subscription",
    tokenState: "missing",
  });
  assert.equal(compare([...now, fee], prior).percent, 100);
  assert.equal(compare([...now, fee], prior, "billed").percent, 0);
  assert.equal(compare([...now, fee], prior, "expenses").percent, 4);
});
test("Session grouping does not turn a response or run into a lifetime counter", () => {
  for (const source of ["openai", "anthropic", "gemini", "claude", "openrouterFile", "openclaw", "local"]) {
    const bySource = (data) => data.map((r) => ({ ...r, source }));
    assert.equal(compare(bySource(now), bySource(prior)).percent, 100, source);
  }
  for (const source of ["codex", "hermes", "agentFeed"]) {
    const bySource = (data) => data.map((r) => ({ ...r, source }));
    assert.equal(compare(bySource(now), bySource(prior)).reason, "session", source);
    assert.equal(datedCounter(entry(0, { source, startedAt: today + "T08:30:00Z" })), true);
    assert.equal(datedCounter(entry(0, { source, startedAt: today + "T07:59:59Z" })), false);
    assert.equal(datedCounter(entry(0, { source, startedAt: today + "T09:00:01Z" })), false);
  }
});
test("Incomplete sources block affected comparisons only, including a changed reader within one provider", () => {
  const connection = (id, source, data, extra = {}) => ({
    config: { id, source, enabled: true },
    data,
    ...extra,
  });
  const limited = limitedUsageSources({
    sources: [
      connection("failed", "openai", {}, { error: "offline" }),
      connection("auth", "openai", {}, { auth: "needed" }),
      connection("capped", "openclaw", { countersPartial: true }),
      connection("skipped", "claude", { coverage: { skipped: 2 } }),
      connection("conflicts", "claude", { coverage: { conflicts: 1 } }),
      connection("partial", "claude", { coverage: { partial: true } }),
      connection("optional", "codex", { coverage: { partial: true, skipped: 2 } }),
      connection("ok", "openai", {}),
    ],
  });
  assert.deepEqual([...limited], ["failed", "auth", "capped", "skipped", "conflicts", "partial"]);
  assert.equal(compare(now, prior, "total", limited).percent, 100);
  const imported = (entries, origin) => entries.map((r) => ({ ...r, source: "openai", origin }));
  assert.equal(
    compare(imported(now, "failed"), imported(prior, "failed"), "total", limited).reason,
    "limited",
  );
  assert.equal(compare(imported(now, "current"), imported(prior, "previous")).reason, "sources");
});
test("A second source cannot hide a gap in history, and matched intermittent sources can compare", () => {
  const other = (rows, days) => rows.slice(0, days).map((r) => ({ ...r, source: "openai", origin: "dev" }));
  const partial = compare([...now, ...other(now, 30)], [...prior, ...other(prior, 2)]);
  assert.equal(partial.reason, "uneven");
  assert.equal(partial.percent, null);
  const regular = compare([...now, ...other(now, 2)], [...prior, ...other(prior, 2)]);
  assert.equal(regular.percent, 100);
});
test("Monthly estimates need recent, sufficiently frequent prices, without projecting fixed fees", () => {
  const date = "2026-03-10";
  const recent = now.slice(20, 27);
  const fee = entry(27, { kind: "subscription", cost: 9, tokenState: "missing", total: 0 });
  const stats = (items, basis = "expenses", blocked) => monthStats(items, date, 100, basis, blocked);
  const spend = stats([...recent, fee]);
  assert.equal(spend.projection, 226);
  assert.equal(spend.total, 79);
  assert.equal(spend.used, 79);
  assert.equal(spend.pricedDays, 7);
  assert.equal(stats([...recent, fee], "billed").projection, 217);
  assert.equal(stats(recent.slice(1)).projection, null);
  assert.equal(stats(now.slice(22, 30)).projection, null);
  assert.equal(stats([...recent, fee], "expenses", new Set(["local"])).projection, null);
  assert.equal(stats(patch(recent, { conflict: true })).projection, null);
  const priced = recent.map((r) => ({ ...r, equivalent: 2 }));
  assert.equal(stats(priced, "equivalent").projection, 43.4);
  assert.equal(stats([...priced, entry(28)], "equivalent").projection, null);
  assert.equal(stats([...priced, entry(28)], "equivalent").total, 14);
});
test("Token spikes require trustworthy consecutive source evidence and a meaningful base", () => {
  const high = patch(now.slice(0, 8), { total: 500 });
  assert.deepEqual(usageSpike(high, today), { percent: 150, days: 7 });
  for (const patch of [
    { origin: "other" },
    { tokenState: "partial" },
    { tokenState: "missing", source: "hermes" },
    { conflict: true },
  ]) {
    const old = high.map((r, i) => (i === 1 ? { ...r, ...patch } : r));
    assert.equal(usageSpike(old, today), null);
  }
  assert.equal(usageSpike(high, today, new Set(["local"])), null);
  assert.equal(
    usageSpike(
      high.map((r, i) => ({ ...r, total: i === 0 ? 10 : 1 })),
      today,
    ),
    null,
  );
});
test("A forecast never crosses a chart gap, but recovers after enough new readings", () => {
  const hour = 3600000,
    at = Date.parse(today);
  const sample = (i) => ({ at: at - i * hour, reset: at + 48 * hour, used: 80 - i / 2, minutes: 10080 });
  const sparse = [24, 18, 12, 6, 0].map(sample);
  assert.equal(quotaLines(sparse, false).gaps.length, 4);
  assert.equal(quotaForecast(sparse, sample(0), at), null);
  const observed = [68, 48, 24, 21, 18, 15, 12, 9, 6, 3, 0].map(sample);
  assert.equal(quotaLines(observed, true).gaps.length, 2);
  assert.equal(quotaForecast(observed, sample(0), at).points, 9);
  assert.equal(quotaForecast(observed, sample(0), at).pointsPerHour, 0.5);
});
test("A session choice never maps a short prefix shared by different connections", async () => {
  const { sessionChoices, sessionIdentity } = await moduleAt("src/shared/session-link.ts");
  const a = sessionIdentity("claude", "sample", "abcde123-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  const b = sessionIdentity("claude", "sample", "abcde123-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  const single = sessionChoices([a]);
  const caption = "claude · abcde123 / sample";
  assert.equal(single.caption(a), caption);
  assert.equal(single.key(caption), a);
  assert.equal(single.key(a), a);
  const two = sessionChoices([a, b]);
  assert.equal(two.key(caption), caption);
  assert.notEqual(two.caption(a), two.caption(b));
  assert.equal(two.key(two.caption(a)), a);
  assert.equal(two.key(two.caption(b)), b);
});
test("Only a unique complete bare session ID resolves to an origin-qualified filter", async () => {
  const { sessionChoices, sessionIdentity } = await moduleAt("src/shared/session-link.ts");
  const a = sessionIdentity("claude", "sample-083b", "abcde123-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  const b = sessionIdentity("claude", "sample-083b", "abcde123-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  const c = sessionIdentity("codex", "sample-083b");
  const other = sessionIdentity("codex", "longer-sample-083b");
  const one = sessionChoices([a, other, "Unassigned"]);
  assert.equal(one.exactId("sample-083b"), a);
  assert.equal(one.exactId("longer-sample-083b"), other);
  for (const id of ["", "Sample-083b", "sample-083", "083b", "Unassigned", " sample-083b"])
    assert.equal(one.exactId(id), undefined);
  for (const pair of [[a, b], [c, a], [b, a]]) {
    const choices = sessionChoices(pair);
    assert.equal(choices.exactId("sample-083b"), undefined);
    for (const key of pair) assert.equal(choices.key(choices.caption(key)), key);
  }
  // An old key/caption may be missing after a refresh, while another source
  // happens to use that text as its own literal ID. Do not silently relink.
  const stale = sessionChoices([sessionIdentity("manual", a), sessionIdentity("manual", one.caption(a))]);
  assert.equal(stale.exactId(a), undefined);
  assert.equal(stale.exactId(one.caption(a)), undefined);
});

test("Find usage indexes only the existing visible fields of the current immutable snapshot", async () => {
  const { indexSearchLabels, searchLabel } = await moduleAt("src/studio/usage-search.ts");
  const row = {
    model: "Model",
    provider: "Provider",
    agent: "Agent",
    session: "Session",
    project: "Project",
    job: "Job",
    label: "Label",
    repository: "Repository",
    origin: "private-connection",
    sessionKey: "private-key",
    pathKeys: ["private-fingerprint"],
    repoKey: "private-repository-fingerprint",
    prompt: "private-message",
  };
  const labels = indexSearchLabels([row], searchLabel);
  assert.equal(labels(0), "model provider agent session project job label repository");
  const edited = indexSearchLabels([{ ...row, project: "Corrected" }], searchLabel);
  assert(edited(0).includes("corrected"));
  assert(!edited(0).includes("project"));
  assert(!labels(0).includes("corrected"));
});

test("Search budgets bound cached labels without limiting matching rows or losing long labels", async () => {
  const { indexSearchLabels } = await moduleAt("src/studio/usage-search.ts");
  let reads = 0;
  const count = (text) => {
    reads++;
    return text;
  };
  const samples = Array.from({ length: 20_001 }, (_, i) => "row " + i);
  const labels = indexSearchLabels(samples, count);
  assert.equal(reads, 0);
  for (let n = 0; n < 2; n++) {
    assert.equal(labels(19_999), "row 19999");
    assert.equal(labels(20_000), "row 20000");
  }
  assert.equal(reads, 3);
  const label = "X".repeat(1000);
  const large = indexSearchLabels([...Array(2000).fill(label), "still matched"], count);
  for (let i = 0; i < 2000; i++) assert.equal(large(i), label);
  const before = reads;
  assert.equal(large(0), label);
  assert.equal(large(2000), "still matched");
  assert.equal(large(2000), "still matched");
  assert.equal(reads - before, 2);
});

test("Recent interleaved session labels keep connection boundaries and nested IDs intact", async () => {
  const { sessionChoices, sessionIdentity, filterCaption } = await moduleAt("src/shared/session-link.ts");
  const a = "abcde123-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const b = "abcde123-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const keys = [
    "Unassigned",
    sessionIdentity("codex", "one", a),
    sessionIdentity("claude", "one", b),
    sessionIdentity("claude", "nested:label", b),
    sessionIdentity("manual", "standalone"),
    sessionIdentity("codex", "two", a),
    sessionIdentity("claude", "three", a),
    sessionIdentity("claude", "four", b),
  ];
  const choices = sessionChoices(keys);
  for (const key of keys) {
    assert.equal(choices.caption(key), filterCaption("session", key));
    assert.equal(choices.key(choices.caption(key)), key);
  }
  assert.equal(choices.exactId("one"), undefined);
  assert.equal(choices.exactId("nested:label"), undefined);
  assert.equal(choices.exactId("standalone"), keys[4]);
});
