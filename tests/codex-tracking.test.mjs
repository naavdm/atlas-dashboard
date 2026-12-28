import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { observe, savedCounters, clearIntervalDetails } = await moduleAt("src/shared/token-intervals.ts");
const { codexTracking } = await moduleAt("src/shared/codex-tracking.ts");
const session = "abcdef0123456789abcd";
const entry = (total) => ({ session, id: "codex:" + session, total });
const detail = { details: true };
const t = Date.now();
const state = observe(undefined, t, [entry(1000)], detail);
const source = {
  checked: t, updated: t, data: { countersRead: true },
  config: { source: "codex", enabled: true, intervals: true, minutes: 15, intervalDetails: true },
  counterBaseline: savedCounters(state),
};

test("a baseline needs stored, comparable counters without any old usage as growth", () => {
  assert.equal(savedCounters(), undefined);
  assert.equal(savedCounters({ ...state, fresh: true }), undefined);
  assert.equal(savedCounters(observe(undefined, t, [], detail)), undefined);
  assert.equal(savedCounters(observe(state, t + 5, [], detail)), undefined);
  assert.equal(savedCounters(observe(undefined, t, [entry(10), entry(20)])), undefined);
  assert.deepEqual(source.counterBaseline, {
    sessions: 1, checked: t, detailed: true, partial: false, increased: false,
  });
  const next = observe(state, t + 10, [entry(1042)], detail);
  assert.equal(savedCounters(next).increased, true);
  assert.equal(savedCounters(observe(next, t + 11, [entry(1042)], detail)).increased, false);
  assert.equal(next.history.windows[0].tokens, 42);
  const gap = observe(observe(undefined, t, [entry(1000)], { partial: true }), t + 10, [entry(1042)]);
  assert.equal(savedCounters(gap).partial, true);
  clearIntervalDetails(next);
  assert.equal(savedCounters(next).detailed, false);
});

test("setup never confirms an old, paused, missing, incomplete or failed read as current", () => {
  for (const patch of [
    { checked: t + 1 }, { error: "Save failed" }, { counterBaseline: undefined }, { data: {} },
    { data: null }, { counterBaseline: { ...source.counterBaseline, detailed: false } },
  ]) assert.equal(codexTracking({ ...source, ...patch }, t, "auto").ready, false);
  for (const config of [{ enabled: false }, { intervals: false }, { source: "claude" }])
    assert.equal(codexTracking({ ...source, config: { ...source.config, ...config } }, t, "auto"), undefined);
  assert.equal(codexTracking(source, t + 3600000, "auto").ready, false);
  assert.equal(codexTracking(source, t + 90000000, "manual").ready, false);
});

test("tracking advice follows global and reader refresh settings, partial coverage and recorded increases", () => {
  const standard = codexTracking(source, t, "auto");
  assert.equal(standard.ready, true);
  assert.equal(standard.title, "Baseline saved");
  assert.match(standard.note, /15 minutes/);
  assert.match(codexTracking(source, t, "slow").note, /75 minutes/);
  assert.match(codexTracking(source, t, "manual").note, /Check counters/);
  const updated = {
    ...source, config: { ...source.config, minutes: 0, intervalDetails: false },
    counterBaseline: { ...source.counterBaseline, increased: true, partial: true, detailed: false },
  };
  const result = codexTracking(updated, t, "auto");
  assert.match(result.note, /Check counters/);
  assert.match(result.title, /Token increase recorded · Partial coverage/);
});
