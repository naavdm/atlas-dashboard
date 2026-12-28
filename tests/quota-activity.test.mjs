import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { quotaChange, latestDrop, quotaActivity, nearbyReadings } = await moduleAt("src/shared/quota-activity.ts");
const reader = (source, windows = []) => ({
  config: { id: "one", source, enabled: true, intervals: true, intervalDetails: true },
  intervals: { windows },
});
const row = (source, at, fields = {}) => ({
  origin: "one", source, at: new Date(at).toISOString(), session: "s", project: "Atlas",
  model: "M", agent: "A", total: 345, ...fields,
});
const inspect = (source, rows, links = []) => quotaActivity(source, rows, links, 100, 200);

test("only increases within a continuous window count as a drop", () => {
  const a = { at: 100, minutes: 300, used: 20, reset: 10000 };
  const b = { ...a, at: 200, used: 45 };
  for (const [changes, reason] of [
    [{ reset: undefined }, "Reset time unknown"],
    [{ reset: 20000 }, "Reset time changed"],
    [{ used: 5 }, "Reading corrected"],
    [{ at: 10000, reset: 20000 }, "Reset boundary"],
    [{ minutes: 10080 }, "Different windows"],
  ]) {
    assert.equal(quotaChange(a, { ...b, ...changes }), reason);
    assert.equal(latestDrop([a, { ...b, ...changes }]), -1);
  }
  assert.equal(latestDrop([a, b, { ...b, at: 300 }, { ...b, at: 500, used: 10 }]), 1);
  assert.equal(quotaChange({ ...a, reset: 9e6 }, { ...b, reset: 9e6, at: 4e6 }), "Gap in readings");
});

test("Claude counts responses once at adjacent boundaries and separates sessions by reader and model", () => {
  const rows = [
    row("claude", 100), row("claude", 101), row("claude", 200), row("claude", 201),
    row("claude", 170, { model: "Other", job: "Nightly", jobId: "job", agent: "Worker" }),
    row("codex", 150), row("local", 159), row("claude", 178, { origin: "two" }),
  ];
  const result = inspect(reader("claude"), rows);
  assert.equal(result.tokens, 1035n);
  assert.deepEqual(result.items.map((r) => r.tokens), [690n, 345n]);
  assert.equal(result.items[1].automation, "Nightly");
  assert.equal(result.items[1].agent, "Worker");
  assert.equal(result.items[1].model, "Other");
  assert.equal(quotaActivity(reader("claude"), rows, [], 200, 300).tokens, 345n);
});

test("omit uncertain amounts and project matches, disabled readers and unsupported sources", () => {
  const rows = [row("claude", 190, { conflict: true }), row("claude", 110, {
    tokenState: "partial", projectCandidates: ["A", "B"],
  })];
  const result = inspect(reader("claude"), rows);
  assert.equal(result.tokens, undefined);
  assert.equal(result.items[0].project, "");
  assert.equal(result.warnings.length, 1);
  const off = reader("claude");
  off.config.enabled = false;
  assert.deepEqual(inspect(off, rows).items, []);
  assert.deepEqual(inspect(reader("openai"), [row("openai", 151)]).items, []);
});

test("Codex only includes whole checks and still reports updated sessions without lifetime amounts", () => {
  const result = inspect(reader("codex", [
    { since: 20, at: 105, tokens: 100000 },
    { since: 105, at: 150, tokens: 32, increases: [["s", 32]] },
    { since: 150, at: 185, tokens: 28, increases: [["s", 15]], partial: true },
    { since: 185, at: 210, tokens: 4000 },
  ]), [row("codex", 210), row("codex", 110, { session: "updated" }), row("codex", 150, { origin: "two" })]);
  assert.equal(result.tokens, 60n);
  assert.deepEqual(result.items.map((r) => r.tokens), [47n, undefined]);
  assert.equal(result.items[0].project, "Atlas");
  assert.equal(result.items[1].session, "updated");
  assert.equal(result.warnings.length, 3);
  assert.match(result.warnings.join(" "), /13 tokens/);
});

test("interval details require consent, and updates alone never infer a numeric total", () => {
  const source = reader("codex", [{ since: 100, at: 200, tokens: 123, increases: [["s", 123]] }]);
  const rows = [row("codex", 122)];
  source.config.intervalDetails = false;
  const result = inspect(source, rows);
  assert.equal(result.items[0].tokens, undefined);
  assert.equal(result.tokens, 123n);
  source.config.intervals = false;
  assert.equal(inspect(source, rows).tokens, undefined);
  assert.equal(inspect(source, rows).items.length, 1);
  assert.equal(inspect(reader("codex"), []).tokens, undefined);
});

test("widen around the chosen drop without crossing a reset, correction, missing period or half-hour margin", () => {
  const minute = 60000;
  const rows = [1, 21, 31, 51, 56, 61, 91, 96].map((n, i) => ({
    at: n * minute, reset: 100 * minute, minutes: 300, used: 1 + i,
  }));
  assert.deepEqual(nearbyReadings(rows, 4), { start: 21 * minute, end: 61 * minute });
  rows[2].reset = 45 * minute;
  assert.deepEqual(nearbyReadings(rows, 4), { start: 51 * minute, end: 61 * minute });
  assert.equal(nearbyReadings(rows, 3), undefined);
  rows[5].used = 0;
  assert.equal(nearbyReadings(rows, 4), undefined);
  assert.equal(nearbyReadings(rows, -1), undefined);
});

test("only explicit links recover a project for an absent counter, scoped by reader", () => {
  const source = reader("codex", [{ since: 100, at: 200, tokens: 11, increases: [["s", 11]] }]);
  const assignment = { source: "codex", session: "s", project: "Orbit" };
  assert.equal(inspect(source, [], [{ data: { ...assignment, origin: "two" } }]).items[0].project, "");
  assert.equal(inspect(source, [], [{ data: { ...assignment, origin: "one" } }]).items[0].project, "Orbit");
});
