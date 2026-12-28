import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { parseReadingFile, readHealth, readHealthFile, phoneReadingNote, acceptReadingUpdate } =
  await moduleAt("src/shared/wearables.ts");
const { withHistory } = await moduleAt("src/components/home/twin-store.ts");

const year = "2026-03-29";
const now = Date.parse("2026-03-29T04:30:00Z");
function report(through = year + "T03:30:00+02:00", data = { steps: 7430 }, partial = false) {
  return {
    atlasHealth: { version: 1, through, partial },
    readings: Object.entries(data).map(([metric, value]) => ({ metric, value, calendarDate: through.slice(0, 10) })),
  };
}
const parse = (data) => parseReadingFile(JSON.stringify(data), "android", now);

test("phone totals preserve the phone day and query cutoff without fabricating a sensor time", () => {
  const values = { steps: 0, sleepMinutes: 402.5, maxHeartRate: 165, minHeartRate: 41 };
  const time = year + "T14:10:00+14:00";
  const file = report(time, values, true);
  file.atlasHealth.package = "fixture.extra";
  file.readings[0].observedAt = "2026-03-28T22:00:00Z";
  file.rawSamples = [{ marker: "private-fixture" }];
  file.details = [{ metric: "stress", value: 83, calendarDate: year }];
  for (const source of ["android", "samsung", "garmin", "polar", "oura", "fitbit", "other"]) {
    const stamped = parseReadingFile(JSON.stringify(file), source, now);
    assert.deepEqual(stamped.capture, { through: time, partial: true });
    assert.equal(stamped.rows.steps.value, 0);
    assert.equal(stamped.rows.steps.at, undefined);
    assert.equal(stamped.rows.sleepMinutes.day, year);
    assert.doesNotMatch(JSON.stringify(stamped), /fixture|stress|2026-03-28/);
    const note = phoneReadingNote(stamped, true, now);
    assert.match(note, /14:10 UTC\+14:00/);
    assert.match(note, /preceding 24 hours/);
    assert.match(note, /unavailable/);
    assert.match(note, /over 90 minutes/);
    assert.doesNotMatch(phoneReadingNote(stamped, false, now), /over 90 minutes/);
  }
  const west = parse(report("2026-03-28T19:58:00-07:00"));
  assert.equal(west.rows.steps.day, "2026-03-28");
  const east = parse(report("2026-03-29T10:10:00+05:45"));
  assert.doesNotMatch(phoneReadingNote(east, true, now), /unavailable|Sleep|over 90 minutes/);
  assert.match(phoneReadingNote(east, true, now), /UTC\+05:45/);
});

test("incomplete or inconsistent phone documents fail as a unit without returning private content", () => {
  for (const invalid of ["2026-02-29T03:30:00Z", year + "T24:00:00Z", year + "T03:30:00",
    year + "T03:30:00+14:01", year, "private-fixture", year + "T04:40:00Z"]) {
    assert.throws(() => parse(report(invalid)), (error) => !error.message.includes("private-fixture"));
  }
  const file = report();
  for (const bad of [
    { ...file, atlasHealth: { ...file.atlasHealth, version: 2 } },
    { ...file, atlasHealth: { ...file.atlasHealth, partial: 1 } },
    { ...file, readings: [null] },
    { ...file, readings: [...file.readings, ...file.readings] },
    { ...file, readings: [{ ...file.readings[0], calendarDate: "2026-03-28" }] },
    report(undefined, {}),
    report(undefined, { steps: 1.5 }),
    report(undefined, { steps: "42" }),
    report(undefined, { steps: 3, stress: 94 }),
    report(undefined, { sleepMinutes: 1441 }),
    report(undefined, { restingHeartRate: 0 }),
    report(undefined, { maxHeartRate: 54 }),
    report(undefined, { steps: 42, minHeartRate: 151, maxHeartRate: 100 }),
  ]) assert.throws(() => parse(bad), /Atlas Health/);
  assert.throws(() => parseReadingFile('{"atlasHealth":', "android", now), /complete export/);
});

test("preserve the newer local and daily history values on delayed sync, including repeated clock hours", () => {
  const autumn = (through, steps) => parseReadingFile(JSON.stringify(report("2026-10-25T" + through, { steps })),
    "android", Date.parse("2026-10-25T10:00:00Z"));
  const earlier = autumn("02:25:00+02:00", 54);
  const later = autumn("02:10:00+01:00", 4141);
  const base = { source: "android", updated: now, ...later };
  const saved = withHistory({}, { data: base, pins: ["steps"], history: [] });
  assert.throws(() => acceptReadingUpdate(base, earlier), /older phone export/);
  assert.equal(saved.history[0].values.steps, 4141);
  assert.equal(acceptReadingUpdate(earlier, later), true);
  assert.equal(acceptReadingUpdate(saved.data, later), false);
  assert.throws(() => acceptReadingUpdate(saved.data, { rows: earlier.rows }), /changed format/);
  assert.throws(() => acceptReadingUpdate(saved.data, { ...later, rows: earlier.rows }), /different totals/);
  assert.equal(acceptReadingUpdate({ rows: earlier.rows }, later), true);
});

test("partial updates respect metric restrictions, actual zero values and user-controlled retention", () => {
  const initial = parse(report(year + "T01:10:00+01:00", { steps: 42, activeCalories: 10 }));
  const next = parse(report(undefined, { steps: 48, distanceMeters: 235, activeCalories: 38 }, true));
  const options = { pins: ["steps"], trackerMetrics: ["steps"], source: "android" };
  const before = withHistory({}, { ...options, data: { ...initial, source: "android", updated: now - 1000 } });
  assert.throws(() => acceptReadingUpdate(before.data, next, ["restingHeartRate"]), /No saved metrics/);
  assert.equal(acceptReadingUpdate(before.data, next, options.trackerMetrics), true);
  const updated = withHistory(before, { ...before, data: { ...before.data, ...next, updated: now } });
  assert.deepEqual(Object.keys(updated.data.rows), ["steps"]);
  assert.equal(updated.data.capture.partial, true);
  assert.equal(updated.history, undefined);
  assert.equal(acceptReadingUpdate(updated.data, next, options.trackerMetrics), false);
  assert.equal(withHistory(updated, { ...updated, data: undefined }).trackerMetrics, undefined);
});

test("the legacy file API remains compatible and Android files expose metadata only in the review API", async () => {
  const file = (data) => new File([JSON.stringify(data)], "atlas-health.json", { type: "application/json" });
  const doc = report("2020-03-29T03:30:00+02:00", { steps: 99 });
  const legacy = { readings: doc.readings };
  const before = await readHealth(file(legacy), "android");
  assert.deepEqual(await readHealth(file(doc), "android"), before);
  assert.deepEqual(await readHealthFile(file(legacy), "android"), { rows: before });
  assert.equal((await readHealthFile(file(doc), "android")).capture.through, doc.atlasHealth.through);
  assert.equal(phoneReadingNote({ rows: before }, true), "");
});
