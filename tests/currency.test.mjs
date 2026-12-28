import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { currencies, formatMoney, displayRate } = await moduleAt("src/shared/currency.ts");
const rate = { currency: "EUR", perUsd: 0.93, saved: Date.now() };
test("manual currency rendering keeps USD and distinguishes small payments from zero", () => {
  const usd = formatMoney(null, "en-US");
  const local = formatMoney(displayRate.parse(rate), "en-US");
  assert.equal(usd(12.5), "$12.50");
  assert.match(local(10), /^≈ EUR\s9.30$/);
  assert.equal(usd(0), "$0.00");
  assert.match(usd(0.0000001), /^<\$0.00001/);
  assert.equal(usd(Infinity), "—");
  for (const currency of currencies) assert(formatMoney({ ...rate, currency }, "nl-NL")(32).length > 2);
});
test("invalid saved rates and unrecognized currency codes do not become active", () => {
  for (const r of [
    { currency: "USD" },
    { currency: "OTHER" },
    { perUsd: 1e10 },
    { perUsd: NaN },
    { perUsd: 0 },
    { perUsd: -1 },
    { saved: -1 },
    { saved: Infinity },
    { other: "field" },
  ])
    assert.equal(displayRate.safeParse({ ...rate, ...r }).success, false);
});
