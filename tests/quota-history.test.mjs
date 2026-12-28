import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { quotaHistory, quotaLines, nearestQuota, quotaWeek } = await moduleAt("src/shared/quota-history.ts");
const { quotaForecast } = await moduleAt("src/shared/quota-pace.ts");
const hour = 3600000,
  now = Date.parse("2026-03-01T10:04:30Z");
const base = { minutes: 300, used: 20, at: now, reset: now + 2 * hour };

test("quota history keeps both sides of a provider reset even within a five-minute bucket", () => {
  const past = { ...base, used: 95, at: now - 120000, reset: now - 60000 };
  const earlier = { ...base, used: 92, at: now - 180000, reset: now - 60000 };
  const missed = { ...base, at: now - hour, reset: now - 60000 };
  const a = quotaHistory([earlier, past, missed], [base], now);
  assert.deepEqual(a, [missed, past, base]);
  assert.deepEqual(quotaHistory(a, [past], now), a);
  assert.deepEqual(quotaHistory(a, [earlier], now), a);
  assert.deepEqual(quotaHistory([base, earlier, missed, past], [], now), a);
  assert.deepEqual(quotaHistory(a, [base], now), a);
  const postReset = { ...base, at: now - 40_000, used: 21 };
  assert.deepEqual(quotaHistory(a, [postReset], now), [missed, past, postReset, base]);
  const graph = quotaLines(a, false);
  assert.deepEqual(graph.resets, [{ index: 2, at: past.reset }]);
  assert.equal(graph.line.split(" ").length, 3);
  assert.equal(graph.y(base), 68 - 80 * 0.64);
  assert.equal(graph.y(past), 68 - 5 * 0.64);
  assert.equal(nearestQuota(a, now - 59000), 2);
  assert.equal(nearestQuota(a, now - 61000), 1);
  assert.equal(nearestQuota(a, 0), 0);
  assert.equal(nearestQuota(a, now + 1), 2);
});
test("falling quota does not invent a reset. Duplicate, malformed and stale samples never manufacture history", () => {
  const prior = { ...base, at: now - 4 * hour, used: 100 };
  const correction = { ...base, at: now - 10000, used: 40 };
  const rows = quotaHistory(
    [
      null,
      true,
      {},
      prior,
      { ...prior, other: "secret" },
      { ...base, at: now + 1 },
      { ...base, reset: now },
      { ...base, used: 101 },
      { ...base, minutes: -1 },
      { ...base, at: now - quotaWeek - 1 },
      correction,
    ],
    [base],
    now,
  );
  assert.deepEqual(rows, [prior, correction, base]);
  const graph = quotaLines(rows, true);
  assert.deepEqual(graph.resets, []);
  assert.deepEqual(graph.gaps, [1]);
  assert.deepEqual(graph.changes, [1, 2]);
  assert.equal(graph.line.split(" ").length, 3);
  assert.equal(graph.clip, "");
  assert.equal(graph.segments.split("M").length - 1, 2);
  assert.equal(quotaHistory({}, null, now).length, 0);
});
test("quota forecast uses same-window measurements and refuses stale, discontinuous or unsupported limits", () => {
  const readings = Array.from({ length: 5 }, (_, i) => ({
    ...base,
    used: 12 + i * 2,
    at: now - ((4 - i) * hour) / 4,
  }));
  const projected = quotaForecast(readings, base, now);
  assert.equal(projected.remainingAtReset, 64);
  assert.equal(projected.pointsPerHour, 8);
  assert.equal(projected.projectedEnd, null);
  assert.equal(quotaForecast(readings, base, now + 601000), null);
  assert.equal(quotaForecast(readings, { ...base, minutes: NaN }, now), null);
  assert.equal(quotaForecast(readings.slice(-4), base, now), null);
  assert.equal(
    quotaForecast(
      [...readings.slice(0, 2), { ...readings[2], reset: now + hour }, ...readings.slice(3)],
      base,
      now,
    ),
    null,
  );
  const steep = readings.map((row, i) => ({ ...row, used: 55 + i * 6 }));
  const risk = quotaForecast(steep, steep.at(-1), now);
  assert.equal(risk.remainingAtReset, 0);
  assert(risk.projectedEnd < base.reset);
});

test("corrections or a revised reset in a five-minute bucket block a false continuous projection", () => {
  const prior = Array.from({ length: 5 }, (_, i) => ({
    ...base,
    used: 10 + i * 2,
    at: now - ((5 - i) * hour) / 4,
  }));
  assert.ok(quotaForecast([...prior, base], base, now));
  for (const change of [{ used: 30 }, { reset: now + hour }]) {
    const row = { ...base, ...change, at: now - 40_000 };
    const merged = quotaHistory([...prior, row], [base], now);
    assert.deepEqual(merged, [...prior, row, base]);
    assert.deepEqual(quotaHistory(merged, [row], now), merged);
    assert.equal(quotaForecast(merged, base, now), null);
  }
  const graph = quotaLines([...prior, { ...base, used: 22, at: now - 40_000 }, base], true);
  assert.equal(graph.clip.split("M").length - 1, 1);
  assert.equal(graph.segments.split("M").length - 1, 1);
  assert.ok(graph.ends);
  assert.deepEqual(graph.changes, [6]);
  assert.deepEqual(graph.resets, []);
});

test("old and current connections stay separate even in one bucket, bounded to numeric evidence", () => {
  const older = { ...base, used: 19, at: now - 30_000 };
  const clean = quotaHistory(
    [{ ...older, login: "not kept" }],
    [{ ...base, path: "not kept" }],
    now,
    now - 1,
  );
  assert.deepEqual(clean, [older, base]);
  assert.deepEqual(quotaHistory(clean, [older], now, now - 1), clean);
  assert.deepEqual(quotaHistory(clean, [base], now, now - 1), clean);
  const merged = quotaHistory(clean, [], now + quotaWeek, now - 1);
  assert.deepEqual(merged, [base]);
});

test("reader boundaries survive ordinary restarts, scope clears by device and fail closed on invalid storage", async (t) => {
  const rows = new Map();
  const storage = {
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => rows.set(key, value),
    removeItem: (key) => rows.delete(key),
  };
  Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
  t.after(() => {
    delete globalThis.window;
    delete globalThis.localStorage;
  });
  const reader = await moduleAt("src/studio/quota-boundary.ts");
  const { observeReader, readerMark, quotaHistoryKey, forgetQuota, separateReader, clearedThrough } = reader;
  const key = quotaHistoryKey("one", "claude");
  const sibling = quotaHistoryKey("two", "claude");
  rows.set(sibling, "[{}]");
  rows.set(key, "[{}]");
  observeReader("one", "claude", true);
  assert.equal(readerMark("claude"), 0);
  observeReader("one", "claude", false);
  assert.ok(readerMark("claude") < 0);
  assert.equal(separateReader("claude"), false);
  observeReader("one", "claude", true);
  const stamp = readerMark("claude");
  assert.ok(stamp > 0);
  observeReader("two", "claude", true);
  assert.equal(readerMark("claude"), stamp);
  assert.equal(readerMark("codex"), 0);
  assert.equal(rows.get(key), "[{}]");
  assert.equal(forgetQuota("one", "claude"), true);
  assert.equal(rows.get(sibling), "[{}]");
  assert.equal(rows.has(key), false);
  assert.equal(clearedThrough("two", "claude"), 0);
  assert.ok(clearedThrough("one", "claude") >= stamp);
  rows.set("atlas.quota.reader.v1:codex", "oops");
  assert.equal(readerMark("codex"), Number.MAX_SAFE_INTEGER);
  assert.equal(separateReader("codex"), true);
  assert.ok(readerMark("codex") <= Date.now());
  storage.setItem = () => {
    throw Error("blocked");
  };
  assert.equal(separateReader("claude"), false);
  assert.ok(readerMark("claude") >= stamp);
  assert.equal(reader.temporaryReader("claude"), true);
  assert.equal(forgetQuota("one", "claude"), false);
  rows.set(key, "[{}]");
  storage.setItem = (k, value) => {
    if (rows.has(key)) throw Error("full");
    rows.set(k, value);
  };
  assert.equal(forgetQuota("one", "claude"), true);
  assert.equal(reader.temporaryReader("claude"), false);
});
test("four-week storage is explicit, bounded and keeps observed reset edges and reader boundaries",()=>{
  const past=now-20*24*hour, reset=past+60000;
  const old={...base,used:89,at:past,reset};
  const corrected={...base,used:2,at:past+120000,reset:reset+5*hour};
  const recent={...base,used:3,at:past+150000,reset:corrected.reset};
  const initial=[{...old,at:now-4*quotaWeek-1},old,corrected,recent];
  assert.deepEqual(quotaHistory(initial,[base],now),[base]);
  const extended=quotaHistory(initial,[base],now,0,true);
  assert.deepEqual(extended,[old,recent,base]);
  assert.equal(quotaLines(extended,false).resets.length,2);
  assert.deepEqual(quotaHistory(initial,[base],now,corrected.at,true),[old,corrected,recent,base]);
  assert.deepEqual(quotaHistory(extended,[],now+4*quotaWeek+1,0,true),[]);
});
test("four-week samples never expand arbitrary fields or evict the last week with stale history",()=>{
  const points=Array.from({length:9000},(_,i)=>({...base,minutes:i+1,at:now-(9000-i)*120000,private:"synthetic"}));
  const result=quotaHistory(points.slice(0,4500),points.slice(4500),now,0,true);
  assert.equal(result.length,5380);
  assert.equal(result.at(-1).at,points.at(-1).at);
  assert(result.every(p=>!("private" in p)));
  assert.equal(result.filter(p=>p.at>=now-quotaWeek).length,4100);
  assert.deepEqual(quotaHistory(result,[],now,0,true),result);
  assert.deepEqual(quotaHistory(result,[],now),result.slice(-4100));
});
