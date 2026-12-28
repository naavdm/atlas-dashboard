import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { personalFacts } = await moduleAt("src/shared/personal-facts.ts");
const today = "2026-03-31";
const at = (index) => new Date(Date.parse(today) - index * 86400000).toISOString().slice(0, 10);
const rows = Array.from({ length: 15 }, (_, i) => ({
  day: at(i),
  values: {
    steps: i === 0 ? 99999 : i <= 7 ? 12500 : 6700,
    sleepMinutes: i === 0 ? 20 : i <= 7 ? 433 : 390,
    stress: i < 8 ? 0 : 22,
  },
})).reverse();
test("only matched full days enter the personal comparison, including real zero scores", () => {
  const results = personalFacts(rows, today, 7, "Manual log");
  assert.equal(results.length, 3);
  assert.match(results[0].detail, /7 of 7 matched days/);
  assert.match(results[0].detail, /2026-03-24 through 2026-03-30/);
  assert.match(results[0].message, /7h 13m.*6h 30m/);
  assert(results[1].message.includes((12500).toLocaleString()));
  assert(!results[1].message.includes((99999).toLocaleString()));
  assert.match(results[2].message, /0 \/ 100.*22 \/ 100/);
  assert.deepEqual(personalFacts(rows, today, 28, "Manual log"), []);
});
test("the minimum is applied to matching positions, even if each period alone has enough readings", () => {
  const sparse = rows.filter((row) => ![2, 4, 8].some((i) => row.day === at(i)));
  assert.deepEqual(personalFacts(sparse, today, 7, "Tracker"), []);
  const valid = rows.filter((row) => ![2, 4, 9].some((i) => row.day === at(i)));
  assert.match(personalFacts(valid, today, 7, "Tracker")[0].detail, /5 of 7 matched days/);
  assert.deepEqual(personalFacts([], today, 7, "Tracker"), []);
});
