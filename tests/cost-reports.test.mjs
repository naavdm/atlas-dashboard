import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { costFile, requestText } = await moduleAt("src/shared/cost-files.ts");
const { decimal, money, units, facts, compareCost, breakDown, day, fileLimit } = await moduleAt(
  "src/shared/cost-reports.ts",
);
const { changeCosts, emptyBook } = await moduleAt("src/studio/cost-store.ts");
const start = Date.UTC(2026, 1, 1);
const now = start + 30 * day;
const iso = (t) => new Date(t).toISOString();
const page = (data) => ({ data, has_more: false, next_page: null });
const result = (value, more = {}) => ({
  object: "organization.costs.result",
  amount: { value, currency: "usd" },
  ...more,
});
const bucket = (i, results) => ({
  object: "bucket",
  start_time: (start + i * day) / 1000,
  end_time: (start + (i + 1) * day) / 1000,
  results,
});
const open = (...periods) => ({ object: "page", ...page(periods) });
const single = (amount = 1) => open(bucket(0, [result(amount)]));
const anth = (i, results) => ({
  starting_at: iso(start + i * day),
  ending_at: iso(start + (i + 1) * day),
  results,
});
const consolePrice = (amount = "123.78912", more = {}) => ({ amount, currency: "USD", ...more });
const grouped = (i, amount, group = {}) => ({
  ...anth(i),
  cost: consolePrice(amount, { list_amount: "50000", requests: 14 }),
  group,
});
const analytics = (...items) => ({ ...page(items), data_refreshed_at: iso(now) });
const parse = async (obj) => (await costFile(JSON.stringify(obj), now)).report;

test("OpenAI major units stay exact with model, line, project and token component breakdowns", async () => {
  const a = result(0.1, {
    project_id: "proj_private_account",
    model: "gpt-test",
    line_item: "Test, input_tokens",
    token_type: "input",
    quantity: 20,
  });
  const b = result(0.2, {
    model: "gpt-test",
    line_item: "Test, input_cached",
    token_type: "input_cached",
    api_key_id: null,
    user_id: null,
  });
  const report = await parse(open(bucket(1, [a, b]), bucket(0, [a])));
  assert.equal(report.currency, "USD");
  assert.doesNotMatch(JSON.stringify(report), /proj_private|quantity|api_key_id/);
  assert.match(report.periods[0].lines[0].group, /^[0-9a-f]{12}$/);
  assert.equal(decimal(facts(report).total), "0.4");
  assert.equal(facts(report).lines, 3);
  assert.deepEqual(breakDown(report, "model"), [["gpt-test", units("0.4")]]);
  assert.deepEqual(breakDown(report, "token", start), [["input", units("0.1")]]);
  assert.equal(money(breakDown(report, "period")[0][1], "USD"), "USD 0.30");
  const tiny = await parse(single(1.71e-9));
  assert.equal(decimal(facts(tiny).total), "0.00000000171");
  const signed = await parse(open(bucket(0, [result(-1.25, { amount: { value: -1.25, currency: "eur" } })])));
  assert.equal(money(facts(signed).total, signed.currency), "EUR -1.25");
  assert.equal(money(units("1234567890"), "JPY"), "JPY 1,234,567,890");
});

test("Console and Analytics use fractional cents, never list price or request count", async () => {
  const old = await parse(
    page([
      anth(0, [
        consolePrice("123.78912", {
          workspace_id: "wrkspc_secret",
          model: "claude-dev",
          description: "Input tokens",
          token_type: "input",
        }),
      ]),
    ]),
  );
  assert.equal(old.source, "console");
  assert.equal(decimal(facts(old).total), "1.2378912");
  assert.doesNotMatch(JSON.stringify(old), /wrkspc/);
  const a = grouped(1, "125.3333", {
    model: "claude-test",
    cost_type: "tokens",
    token_type: "input",
    actor: null,
    workspace_id: "wrkspc_secret",
  });
  const b = grouped(1, "25.6667", {
    model: "claude-test",
    cost_type: "tokens",
    token_type: "cache_read_input_tokens",
  });
  const current = await parse(analytics(a, b));
  assert.equal(current.periods.length, 1);
  assert.equal(current.source, "analytics");
  assert.equal(decimal(facts(current).total), "1.51");
  assert.equal(breakDown(current, "model")[0][1], units("1.51"));
  assert.equal(current.periods[0].lines.find((v) => v.group).group, old.periods[0].lines[0].group);
  assert.doesNotMatch(JSON.stringify(current), /requests|list_amount|50000|wrkspc_secret/);
  assert.equal(decimal(units("0.00000001", true)), "0.0000000001");
});

test("UTC intervals distinguish empty, zero, gaps, watermark, partial days and future dates", async () => {
  const report = await parse(open(bucket(0, [result(0)]), bucket(2, [])));
  const f = facts(report);
  assert.equal(f.total, 0n);
  assert(f.gap && f.empty === 1 && !f.partial);
  assert.deepEqual(breakDown(report, "period"), [
    [String(start + 2 * day), null],
    [String(start), 0n],
  ]);
  const half = { ...bucket(0, [result(1)]), end_time: (start + 12 * 3600e3) / 1000 };
  assert(facts(await parse(open(half))).split);
  assert(facts(await parse(singleAfter(30))).partial);
  const time = await parse({ ...analytics(grouped(0, "1")), data_refreshed_at: iso(start + day / 2) });
  assert(facts(time).partial);
  const offset = await parse(
    page([{ ...anth(0, [consolePrice()]), starting_at: "2026-02-01T01:00:00+01:00" }]),
  );
  assert.equal(offset.periods[0].from, start);
  for (const stamp of ["2026-02-01", "2026-02-31T12:00:00Z", "2026-02-01T00:00:00"])
    await assert.rejects(parse(page([{ ...anth(0, [consolePrice()]), starting_at: stamp }])));
  await assert.rejects(parse(singleAfter(31)));
  await assert.rejects(parse({ ...analytics(grouped(2, "1")), data_refreshed_at: null }), /refresh time/);
});
function singleAfter(i) {
  return open(bucket(i, [result(1)]));
}

test("Reject unknown shapes, pagination, mixed currency, partial group sets and ambiguous duplicate rows", async () => {
  for (const input of [
    [],
    {},
    null,
    open(),
    open(bucket(0, [])),
    { ...single(), has_more: true, next_page: "missing" },
    { ...single(), next_page: "page" },
    { ...single(), next_page: undefined },
    { ...single(), error: { reason: "hidden" } },
    open(bucket(0, [{ ...result(1), object: "bad" }])),
    open(bucket(0, [result(1), result(2, { amount: { currency: "EUR", value: 2 } })])),
    open(bucket(0, [result(1), result(2, { line_item: "input" })])),
    open(bucket(0, [result(1)]), bucket(0, [result(1)])),
    open(bucket(0, [result(1)]), bucket(0.5, [result(2)])),
    analytics(grouped(0, "2"), grouped(0, "5")),
    analytics(grouped(0, "1", { rbac_group_id: "overlap" })),
    analytics(grouped(0, "1", { actor: { email_address: "private@example.invalid" } })),
    analytics(grouped(0, "1", { session_id: "private" })),
    analytics(grouped(0, "1", { tags: { key: "private" } })),
    analytics(anth(0, [consolePrice()])),
    open(bucket(0, [result(1, { api_key_id: "private" })])),
    open(bucket(0, [result(1, { line_item: "https://private.example" })])),
    open(bucket(0, [result(1, { model: "<img src=x>" })])),
    page([anth(0, [consolePrice("22", { currency: "EUR" })])]),
    page([anth(0, [consolePrice(123)])]),
    single("10"),
    single(null),
    single(1e-30),
    single(1e18),
  ])
    await assert.rejects(parse(input), (e) => !e.message.includes("private"));
  await assert.rejects(costFile("{bad json"));
  await assert.rejects(costFile(" ".repeat(fileLimit + 1)), /3 MB/);
  await assert.rejects(parse({ ...single(), authorization: "Bearer " + "X".repeat(44) }), /sign-in/);
});

test("Portable summaries keep exact rows, reject extra fields and preserve earlier data on invalid saves", async () => {
  const first = await parse(single(0.00645));
  const portable = await costFile(JSON.stringify(first), now);
  assert(portable.portable);
  assert.deepEqual(portable.report, first);
  await assert.rejects(parse({ ...first, version: 2 }), /different Atlas format/);
  await assert.rejects(parse({ ...first, extra: "abc" }));
  await assert.rejects(parse({ ...first, readAt: now + 2 * day }));
  await assert.rejects(parse({ ...first, periods: [...first.periods, ...first.periods] }));
  const malformed = structuredClone(first);
  malformed.periods[0].lines[0].amount = "NaN";
  await assert.rejects(parse(malformed));
  const saved = changeCosts(emptyBook, "", { action: "save", report: first });
  assert.throws(() => changeCosts(saved, saved.revision, { action: "save", report: malformed }));
  assert.equal(saved.entries.length, 1);
  assert.equal(decimal(facts(saved.entries[0].report).total), "0.00645");
});

test("Provider windows reject duplicate or overlapping saves, require replacement and protect concurrent edits", async () => {
  const first = await parse(single(2)),
    same = await parse(single(2)),
    different = await parse(single(7));
  const after = await parse(singleAfter(1));
  const overlap = await parse(open(bucket(0, [result(1)]), bucket(1, [result(1)])));
  const saved = changeCosts(emptyBook, "", { action: "save", report: first });
  const prior = saved.entries[0];
  assert.equal(compareCost(saved.entries, same).state, "duplicate");
  assert.equal(compareCost(saved.entries, { ...same, readAt: same.readAt - 1000 }).state, "older");
  assert.equal(compareCost(saved.entries, different).state, "replace");
  assert.equal(compareCost(saved.entries, overlap).state, "overlap");
  assert.equal(compareCost(saved.entries, after).state, "new");
  for (const report of [same, different, overlap]) {
    assert.throws(() => changeCosts(saved, saved.revision, { action: "save", report }));
  }
  assert.throws(() => changeCosts(saved, "", { action: "clear" }), /tab/);
  const updated = changeCosts(saved, saved.revision, {
    action: "save",
    report: different,
    replace: prior.id,
  });
  assert.equal(updated.entries.length, 1);
  assert.equal(facts(updated.entries[0].report).total, units("7"));
  const other = await parse(analytics(grouped(0, "50")));
  const older = await parse(page([anth(0, [consolePrice()])]));
  const next = changeCosts(updated, updated.revision, { action: "save", report: other });
  assert.equal(next.entries.length, 2);
  assert.equal(compareCost(next.entries, older).state, "overlap");
  const removed = changeCosts(next, next.revision, { action: "remove", id: next.entries[0].id });
  assert.equal(removed.entries.length, 1);
  assert.equal(changeCosts(removed, removed.revision, { action: "clear" }).entries.length, 0);
});

test("The export helper emits only daily read paths and UTC bounds without credentials", () => {
  for (const source of ["openai", "analytics", "console"]) {
    const path = requestText(source, "2026-02-01", "2026-02-07", true, now);
    assert.match(path, /^GET \/v1\/organization/);
    assert.doesNotMatch(path, /Bearer|Authorization|api[-_]key|secret/i);
    const query = new URL(path.split("\n")[0].slice(4), "https://example.invalid").searchParams;
    if (source === "openai") {
      assert.equal(query.get("end_time"), String((start + 7 * day) / 1000));
      assert.equal(query.get("group_by"), "line_item");
    } else {
      assert.equal(query.get("ending_at"), iso(start + 7 * day));
      assert.equal(query.get("group_by[]"), source === "analytics" ? "model" : "description");
    }
    assert.equal(requestText(source, "2026-02-08", "2026-02-07", true, now), "");
    assert.equal(requestText(source, "2026-02-31", "2026-03-01", true, now), "");
    assert.equal(requestText(source, "2026-02-01", "2026-03-30", true, now), "");
  }
});

test("Known unassigned provider groups stay distinct from aggregate rows and model families stay distinct from models", async () => {
  const aa = result(1, { model_family: "Summarized family" });
  const bb = result(0.25, { model_family: null });
  const report = await parse(open(bucket(0, [aa, bb])));
  assert.deepEqual(breakDown(report, "family"), [
    ["Summarized family", units("1")],
    ["Unspecified", units("0.25")],
  ]);
  assert.deepEqual(breakDown(report, "model"), [["Unspecified", units("1.25")]]);
  await assert.rejects(parse(open(bucket(0, [aa, result(0.25, { line_item: null })]))), /mixes/);
  const an = await parse(
    analytics(grouped(0, "20", { model: null }), grouped(0, "100", { model: "Sample" })),
  );
  assert.equal(decimal(facts(an).total), "1.2");
  assert.deepEqual((await costFile(JSON.stringify(an), now)).report, an);
});
