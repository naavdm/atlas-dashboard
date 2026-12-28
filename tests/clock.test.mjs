import test from "node:test";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
const { createClock, systemZone, validZone } = await moduleAt("src/lib/zoned.ts");
test("workday preference is bounded and independent of the computer clock", () => {
  assert.equal(createClock("").zone, systemZone());
  for (const z of ["Europe/Atlantis", "../etc", ":root", "", "+0200", "A".repeat(90)])
    assert.equal(validZone(z), false);
  const a = createClock("America/Los_Angeles"),
    b = createClock("Asia/Kathmandu");
  const ts = Date.parse("2026-03-01T04:00:00Z");
  assert.equal(a.day(ts), "2026-02-28");
  assert.equal(a.input(ts), "2026-02-28T20:00");
  assert.equal(b.input(ts), "2026-03-01T09:45");
  assert.equal(b.instant(b.input(ts)), ts);
  assert.equal(a.instant(a.input(ts)), ts);
  assert(Number.isNaN(a.instant("2026-02-29T18:45")));
});
test("a calendar day can be shorter or longer than 24 hours, with contiguous start boundaries", () => {
  const c = createClock("Europe/Amsterdam");
  for (const [date, hours] of [
    ["2026-03-29", 23],
    ["2026-10-25", 25],
    ["2026-06-21", 24],
  ]) {
    const { start, end } = c.bounds(date);
    assert.equal((end - start) / 3600000, hours);
    assert.equal(c.minute(start), "00:00");
    assert.equal(c.day(end - 1), date);
    assert.notEqual(c.day(end), date);
    assert.equal(c.bounds(c.day(end)).start, end);
  }
  const adl = createClock("Australia/Lord_Howe");
  const { start, end } = adl.bounds("2026-04-05");
  assert.equal((end - start) / 3600000, 24.5);
});
test("invalid spring clock entries are rejected while reminders move forward and existing instants survive the fold", () => {
  const c = createClock("America/New_York");
  const gap = "2026-03-08T02:25",
    repeat = "2026-11-01T01:15",
    late = "2026-11-01T06:15:58Z";
  assert(Number.isNaN(c.instant(gap)));
  assert.equal(c.minute(c.instant(gap, null, false)), "03:25");
  assert(Number.isNaN(c.instant(gap)));
  assert.equal(c.instant(repeat), Date.parse("2026-11-01T05:15Z"));
  assert.equal(c.instant(repeat, late), Date.parse(late));
  assert.equal(c.input(late), repeat);
});
