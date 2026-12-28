const { run, expect, assert, scratch } = require("./harness.cjs");
const { mkdirSync, writeFileSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const { join } = require("node:path");
for (const folder of [".atlas-usage", ".atlas-metrics"]) mkdirSync(join(scratch, folder));
const recs = 3000;
writeFileSync(
  join(scratch, ".atlas-usage", "openai.json"),
  JSON.stringify(
    Array.from({ length: recs }, (_, i) => ({
      object: "response",
      id: "r" + i,
      model: "Fixture",
      created_at: Math.floor(Date.now() / 1000) - i,
      usage: {
        total_tokens: 125,
        input_tokens: 75,
        output_tokens: 50,
        input_tokens_details: { cached_tokens: 30 },
      },
    })),
  ),
);
const metric = (n) =>
  writeFileSync(join(scratch, ".atlas-metrics", "checks.json"), JSON.stringify({ score: n }));
metric(17);
run(
  async ({ p, visit, button, get, post, ep }) => {
    const route = ep("connections");
    for (const entry of [
      { source: "openai", target: "", label: "History" },
      { source: "metricFile", label: "Fast", target: "checks", metricPath: "score" },
    ]) {
      const data = await post(route, {
        action: "connect",
        config: { ...entry, id: randomUUID(), minutes: 0, enabled: true },
      });
      assert.equal(data.sources.at(-1).error, null);
    }
    const legacy = await get(route);
    assert.equal(legacy.sources[0].data.usage.length, recs);
    const total = Buffer.byteLength(JSON.stringify(legacy));
    const response = (verb) =>
      p.waitForResponse((r) => r.url().endsWith(route) && r.request().method() === verb);
    const load = response("GET");
    await visit("/#integrations");
    const first = await (await load).body();
    const source = JSON.parse(first).sources[0];
    assert.equal(source.usageSummary.count, recs);
    assert.equal(source.data.usage.length, 0);
    assert.equal(source.usageTable, undefined);
    assert(!first.includes(legacy.sources[0].data.usage[0].id));
    assert(first.length < total * 0.02);
    const check = (n) =>
      p
        .getByText("Observed value · " + n, { exact: true })
        .first()
        .waitFor();
    await check(17);
    await p.waitForTimeout(1010);
    metric(22);
    const tick = response("POST"),
      start = performance.now();
    await button("Refresh Fast").click();
    const updated = await (await tick).body();
    await check(22);
    console.log(
      "Initial",
      first.length,
      "bytes, refresh",
      updated.length,
      "bytes, to DOM",
      Math.round(performance.now() - start),
      "ms",
    );
    assert(updated.length < total * 0.02);
    assert.equal(JSON.parse(updated).sources[0].usageSummary.count, recs);
    assert.equal(JSON.parse(updated).sources[0].data, null);
    assert.equal(JSON.parse(updated).sources[1].data.metric, 22);
    await p.getByRole("link", { name: "AI Usage", exact: true }).click();
    await expect(p.locator("main")).toContainText(/375[,. ]?000/);
  },
  { env: { ATLAS_USER_HOME: scratch } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
