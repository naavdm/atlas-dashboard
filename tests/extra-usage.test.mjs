import test from "node:test";
import { strict as assert } from "node:assert";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";
const { readCursor } = await moduleAt("src/integrations/cursor.ts");
const { copilot } = await moduleAt("src/integrations/copilot.ts");
const at = "2026-03-19T13:01:00Z";
const csv =
  "Date (UTC),User,Model,Input (w/ Cache Write),Input (w/o Cache Write),Cache Read,Output Tokens,Total Tokens,Cost,Cloud Agent ID\r\n";
const row = at + ',private@example.test,auto,100,150,200,600,"1,050",115.17,private-agent';
test("Personal CSV reconciles counts, accepts quotes and drops identifiers and cost labels", () => {
  const data = readCursor("\uFEFF" + csv + row + "\r\n" + row);
  assert.equal(data.usage.length, 1);
  assert.equal(data.usage[0].input, 150);
  assert.equal(data.usage[0].cacheWrite, 100);
  assert.equal(data.usage[0].cacheRead, 200);
  assert.equal(data.usage[0].total, 1050);
  assert.equal(data.usage[0].cost, null);
  assert(!JSON.stringify(data).includes("private"));
  assert.match(data.warnings.join(" "), /identical/);
  assert.equal(readCursor(csv + row).usage[0].id, data.usage[0].id);
});
test("Invalid and mixed-user files cannot replace personal readings. Missing details stay unknown", () => {
  const mixed = csv + row + "\n" + row.replace("private@", "other@");
  assert.throws(() => readCursor(mixed));
  assert.throws(() => readCursor(csv + row.replace(at, "unknown")));
  assert.throws(() => readCursor(csv + row.replace(at, "2130-01-03T00:00:00Z")));
  assert.throws(() => readCursor(csv + row.slice(0, -16)));
  const missing = readCursor(csv + row.replace(",200,", ",300,"));
  assert.equal(missing.usage[0].total, 1050);
  assert.equal(missing.usage[0].input, null);
  assert.equal(missing.usage[0].output, null);
  assert.match(missing.warnings.join(" "), /inconsistent/);
});
const line = {
  product: "Copilot AI Credits",
  unitType: "ai-credits",
  model: "Fixture",
  sku: "Test SKU",
  grossQuantity: 124,
  netQuantity: 24,
  discountQuantity: 100,
  netAmount: 0.24,
  tokenInput: 12345,
  tokenOutput: 999,
  tokenCacheRead: 0,
  private: "unused",
};
test("Copilot credit reports handle the new year and refuse a different account or time period", async () => {
  const source = { user: "TEST", timePeriod: { year: 2025, month: 12 }, usageItems: [line] };
  const request = async (values) =>
    copilot(
      {
        get: async (url) => {
          assert.equal(new URL(url).pathname, "/users/test/settings/billing/ai_credit/usage");
          assert.equal(new URL(url).search, "?year=2025&month=12");
          return { ...source, ...values };
        },
        target: "test",
        config: { previousMonth: true },
        warnings: [],
      },
      new Date("2026-01-02T00:00:00Z"),
    );
  const r = await request();
  assert.equal(r.credits.rows[0].cacheRead, 0);
  assert.equal(r.credits.rows[0].cacheWrite, null);
  assert.equal(r.credits.rows[0].input, 12345);
  assert.equal(r.credits.rows[0].amount, 0.24);
  assert(!JSON.stringify(r).includes("unused"));
  for (const arg of [
    { user: "someone" },
    { timePeriod: { year: 2026, month: 2 } },
    { usageItems: [{ ...line, unitType: "requests" }] },
    { usageItems: [{ ...line, netQuantity: 900 }] },
  ])
    await assert.rejects(request(arg));
});
test("Connection uses a separate Plan token, read-only path and last good line under failure, never invented sessions", async (t) => {
  const { send, restart } = await isolated(t);
  const saved = globalThis.fetch;
  const token = "test_plan_token_only";
  let good = true;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer " + token);
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers["X-GitHub-Api-Version"], "2026-03-10");
    const q = new URL(url).searchParams;
    return Response.json({
      user: "tester",
      timePeriod: { year: Number(q.get("year")), month: Number(q.get("month")) },
      usageItems: [good ? line : { ...line, netQuantity: null }],
    });
  };
  t.after(() => {
    globalThis.fetch = saved;
  });
  const config = {
    id: crypto.randomUUID(),
    source: "copilot",
    target: "tester",
    label: "GitHub",
    minutes: 0,
    enabled: true,
  };
  const connect = async (cmd) => (await send("connections", cmd)).sources[0];
  const row = await connect({ action: "connect", config, token });
  assert.equal(row.data.credits.rows.length, 1);
  assert.equal(row.data.usage.length, 0);
  assert(!JSON.stringify(row).includes(token));
  good = false;
  const then = Date.now();
  t.mock.method(Date, "now", () => then + 2000);
  const bad = await connect({ action: "refresh", id: config.id, force: true });
  assert(bad.error);
  assert.deepEqual(row.data.credits, bad.data.credits);
  await restart();
  const reset = await connect();
  assert.equal(reset.auth, "needed");
  assert.equal(reset.data, null);
});
