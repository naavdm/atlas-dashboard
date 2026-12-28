import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";

const { createClock } = await moduleAt("src/lib/zoned.ts");
const { repeatedMinute } = await moduleAt("src/studio/time-occurrence.ts");

test("manual start choices use the actual transition and keep the original sub-minute precision", () => {
  for (const [zone, wall, iso, delta, offsets] of [
    ["Europe/Amsterdam", "2025-10-26T02:15", "2025-10-26T00:15:00Z", 60, ["UTC+02:00", "UTC+01:00"]],
    ["America/New_York", "2025-11-02T01:15", "2025-11-02T05:15:00Z", 60, ["UTC-04:00", "UTC-05:00"]],
    ["Australia/Lord_Howe", "2025-04-06T01:45", "2025-04-05T14:45:00Z", 30, ["UTC+11:00", "UTC+10:30"]],
  ]) {
    const clock = createClock(zone);
    const earlier = Date.parse(iso);
    const later = earlier + delta * 60_000;
    const choices = repeatedMinute(wall, clock);
    assert.deepEqual(
      choices.map((c) => c.at),
      [earlier, later],
      zone,
    );
    assert.deepEqual(
      choices.map((c) => c.offset),
      offsets,
    );
    assert(choices.every((c) => clock.input(c.at) === wall));
    assert.deepEqual(
      repeatedMinute(wall, clock, earlier + 59_999).map((c) => c.at),
      [earlier + 59_999, later],
    );
    assert.deepEqual(
      repeatedMinute(wall, clock, later + 762).map((c) => c.at),
      [earlier, later + 762],
    );
    assert.deepEqual(repeatedMinute(wall, clock, later + 60_000), choices);
    assert(Number.isNaN(clock.unique(wall))); // Unrelated task bookings still require unique local times.
  }
});

test("normal, incomplete and missing wall times never prompt for an occurrence", () => {
  const clock = createClock("Europe/Amsterdam");
  for (const wall of [
    "",
    "T10:30",
    "2025-10-26T02:",
    "2025-10-26T02:64",
    "2025-10-26T03:00",
    "2025-03-30T02:15",
    "2025-03-31T02:15",
    "2025-02-31T02:15",
  ])
    assert.equal(repeatedMinute(wall, clock), undefined, wall);
  assert(Number.isNaN(clock.instant("2025-03-30T02:15")));
  assert.equal(repeatedMinute("2025-10-26T02:15", createClock("UTC")), undefined);
});
