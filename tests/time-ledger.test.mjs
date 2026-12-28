import { test } from "node:test";
import { randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";
const { createClock } = await moduleAt("src/lib/zoned.ts");
const { timeEntry } = await moduleAt("src/shared/planner.ts");
const { dailyTime, effectiveTime, appendBlock, timerBlocks, timeValue } =
  await moduleAt("src/shared/time-ledger.ts");
const { readTimeTable, decodeTime } = await moduleAt("src/shared/time-import.ts");
const clock = createClock("Europe/Amsterdam"),
  now = Date.parse("2026-03-30T12:00Z");
const base = clock.instant("2026-03-28T23:30");
const at = (n) => base + n * 60000;
const span = (from, until) => ({ from: at(from), until: at(until) });
function record(project, kind, minutes, blocks) {
  return {
    data: timeEntry.parse({
      project,
      kind,
      minutes,
      blocks,
      id: uuid(),
      title: "Invoice",
      at: new Date(base).toISOString(),
    }),
  };
}
const sum = (rows) => rows.reduce((n, r) => n + r.minutes, 0);

test("earlier blocks win once across projects, pauses leave real gaps, estimates exclude focus activity", () => {
  const rows = [
    record("Server", "timer", 60, [span(0, 20), span(50, 90)]),
    record("Game", "manual", 90, [span(10, 100)]),
    record("Game", "focus", 45, [span(75, 120)]),
    record("Other", "manual", 35),
  ];
  const entries = effectiveTime(rows);
  assert.deepEqual(
    entries.map((r) => r.minutes),
    [20, 80, 20, 35],
  );
  assert.equal(sum(entries), 155);
  assert.equal(sum(dailyTime(rows, clock)), 155);
  assert.deepEqual(
    timeValue(
      entries,
      new Map([
        ["Server", 30],
        ["Game", 60],
      ]),
    ),
    { confirmed: 135, focus: 20, rated: 100, value: 90 },
  );
  assert.equal(rows[1].data.minutes, 90);
  assert.equal(effectiveTime(rows), entries);
  assert.deepEqual(
    effectiveTime(rows.toReversed()).map((r) => r.minutes),
    [35, 20, 80, 20],
  );
  assert.equal(timerBlocks([span(0, 30)], 45 * 60000), undefined);
  assert.deepEqual(appendBlock([span(0, 20)], at(20), at(30)), [span(0, 30)]);
  assert.equal(appendBlock([span(0, 20)], at(10), at(30)), undefined);
  const tie = [record("A", "focus", 25, [span(0, 25)]), record("B", "manual", 25, [span(0, 25)])];
  assert.deepEqual(
    effectiveTime(tie).map((r) => r.minutes),
    [0, 25],
  );
});

test("marked intervals cross real local midnight including DST and conserve minutes", () => {
  const rows = [record("A", "manual", 1440, [span(0, 1440)])];
  assert.deepEqual(
    dailyTime(rows, clock).map((r) => r.minutes),
    [30, 1380, 30],
  );
  assert.deepEqual(
    dailyTime(rows, clock).map((r) => clock.day(r.at)),
    ["2026-03-28", "2026-03-29", "2026-03-30"],
  );
  assert.deepEqual(
    dailyTime(rows, createClock("UTC")).map((r) => r.minutes),
    [90, 1350],
  );
  assert.deepEqual(
    dailyTime([record("A", "timer", 20, [span(0, 10), span(120, 130)])], clock).map((r) => r.minutes),
    [10, 10],
  );
  for (const bad of [[], [span(0, 5), span(3, 8)], [span(0, 10)], [span(20, 0)]])
    assert.equal(timeEntry.safeParse({ ...rows[0].data, blocks: bad }).success, false);
});

test("mapped CSV is local, strict, stable across file order, and honors timezone and breaks", async () => {
  const csv =
    'Description,Project,Start date,Start time,End time,Duration,Custom\r\n"Plan, review",Orbit,29/03/2026,01:30,03:30,01:00:00,Development\r\nStudy,Orbit,29/03/2026,14:00,16:30,2,Study';
  const table = readTimeTable(csv);
  table.mapping.category = 6;
  const { entries, duplicates } = await decodeTime(table, clock, new Set(), "hours", "dmy", now);
  assert.equal(duplicates, 0);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].title, "Plan, review");
  assert.equal(entries[0].category, "Development");
  assert.equal(entries[0].minutes, 60);
  assert.equal(entries[0].blocks.length, 1);
  assert.equal(entries[1].minutes, 120);
  assert.equal(entries[1].blocks, undefined);
  const retry = await decodeTime(
    { ...table, rows: table.rows.toReversed() },
    clock,
    new Set(entries.map((r) => r.id)),
    "hours",
    "dmy",
    now,
  );
  assert.equal(retry.duplicates, 2);
  const iso = await decodeTime(
    readTimeTable("Title,Start,End\nClient,2026-03-01T10:00:00+02:00,2026-03-01T08:30:00Z"),
    clock,
    new Set(),
    "minutes",
    "iso",
    now,
  );
  assert.equal(iso.entries[0].minutes, 30);
  const reject = async (raw) =>
    assert.rejects(decodeTime(readTimeTable(raw), clock, new Set(), "minutes", "iso", now), /row 2/);
  await reject("Title,Start date,Start time,Minutes\nGap,2026-03-29,02:45,25");
  await reject("Title,Start date,Minutes\nInvalid,2026-02-31,25");
  await reject("Title,Start date,Minutes\nFuture,2027-01-01,25");
  await reject("Title,Start date,Minutes\nOverflow,2026-02-01,1441");
});

for (const [zone, repeated, gap, ordinary, earlier, later, minutes] of [
  ["Europe/Amsterdam", "2025-10-26T02:15", "2025-03-30T02:15", "03:15", "+02:00", "+01:00", 60],
  ["America/New_York", "2025-11-02T01:15", "2025-03-09T02:15", "02:15", "-04:00", "-05:00", 60],
  ["Australia/Lord_Howe", "2025-04-06T01:45", "2025-10-05T02:15", "01:15", "+11:00", "+10:30", 30],
]) {
  test("CSV requires an offset only for repeated local times in " + zone, async () => {
    const local = createClock(zone);
    const parse = (csv, existing = new Set()) =>
      decodeTime(readTimeTable(csv), local, existing, "minutes", "iso", now);
    const [day, time] = repeated.split("T");
    const end = "Title,Start,End\nWork,";
    await assert.rejects(
      parse("Title,Date,Start,Minutes\nSafe," + day + "," + ordinary + ",5\nWork," + day + "," + time + ",10"),
      /CSV row 3\. This local start time occurs twice.*UTC offset/,
    );
    await assert.rejects(
      parse(end + day + "T00:30," + repeated + ":45.321"),
      /CSV row 2\. This local end time occurs twice.*UTC offset/,
    );
    await assert.rejects(parse("Title,Start,Minutes\nGap," + gap + ",10"), /time is unavailable/);
    await assert.rejects(parse(end + gap.slice(0, 10) + "T00:30," + gap), /time is unavailable/);
    const normal = await parse("Title,Date,Start,Minutes\nSafe," + day + "," + ordinary + ",10");
    assert.equal(normal.entries[0].at, new Date(local.instant(day + "T" + ordinary)).toISOString());

    // Same wall clock and title, distinct instants. Preserve fractional
    // seconds and distinguish the second interval before duplicate checks.
    const stamp = repeated + ":05.123";
    const intervals = [earlier, later].map((offset) => stamp + offset);
    const rows = "Title,Start,Minutes\n" + intervals.map((at) => "Work," + at + ",10").join("\n");
    const { entries, duplicates } = await parse(rows);
    assert.equal(duplicates, 0);
    assert.deepEqual(entries.map((r) => r.at), intervals.map((at) => new Date(at).toISOString()));
    assert.notEqual(entries[0].id, entries[1].id);
    assert.equal((await parse(rows, new Set(entries.map((r) => r.id)))).duplicates, 2);
    const throughTransition = await parse(end + intervals.join(","));
    assert.equal(throughTransition.entries[0].minutes, minutes);
  });
}

test("CSV import is atomic and revision guarded, old durations and edits survive restart", async (t) => {
  const { send, restart } = await isolated(t);
  const { entries } = await decodeTime(
    readTimeTable("Title,Date,Minutes\nStart,2026-02-01,25\nReview,2026-02-02,35"),
    clock,
    new Set(),
    "minutes",
    "iso",
    now,
  );
  const change = { action: "timeImport", id: uuid(), entries };
  const command = { requestId: uuid(), expectedRevision: 0, change };
  const state = await send("planner", command);
  assert.deepEqual(await send("planner", command), state);
  const edited = {
    ...entries[0],
    title: "Reviewed tasks",
    taskId: uuid(),
    goalId: uuid(),
    routineId: uuid(),
  };
  await send("planner", { requestId: uuid(), expectedRevision: 1, change: { action: "time", data: edited } });
  await send(
    "planner",
    {
      requestId: uuid(),
      expectedRevision: 2,
      change: { ...change, id: uuid(), entries: [{ ...entries[1], id: uuid() }, entries[0]] },
    },
    409,
  );
  await restart();
  const after = await send("planner");
  assert.equal(after.time.length, 2);
  assert.equal(after.time[0].data.title, edited.title);
  assert.equal(after.time[0].data.taskId, edited.taskId);
  assert.equal(after.audit[0].kind, "time");
  await send("planner", {
    requestId: uuid(),
    expectedRevision: 2,
    change: { action: "time", data: record("Legacy", "manual", 42).data },
  });
  assert.equal(sum(effectiveTime((await send("planner")).time)), 102);
});

test("A minute of one-second CSV entries counts once, with and without clocked intervals", async () => {
  const rate = new Map([["Orbit", 60]]);
  for (const timed of [true, false]) {
    const csv =
      "Title,Project," +
      (timed ? "Start" : "Date") +
      ",Seconds\n" +
      Array.from(
        { length: 60 },
        (_, i) =>
          "Fix " +
          i +
          ",Orbit,2026-03-29" +
          (timed ? "T11:00:" + String(i).padStart(2, "0") + "Z" : "") +
          ",1",
      ).join("\n");
    const { entries } = await decodeTime(readTimeTable(csv), clock, new Set(), "seconds", "iso", now);
    const ledger = entries.map((data) => ({ data }));
    const days = dailyTime(ledger, clock);
    assert.equal(sum(effectiveTime(ledger)), 1);
    assert.equal(sum(days), 1);
    assert.deepEqual(timeValue(days, rate), { confirmed: 1, rated: 1, focus: 0, value: 1 });
    assert.equal(timeValue(days.slice(0, 30), rate).value, 0.5);
  }
});
test("Half-minute overlaps and short spans reconcile across projects, filters, input order and midnight", () => {
  const rows = Array.from({ length: 119 }, (_, i) =>
    record(i === 0 ? "A" : "B", "manual", 1, [span(i / 2, i / 2 + 1)]),
  );
  const rate = new Map([
    ["A", 30],
    ["B", 60],
  ]);
  for (const samples of [rows, rows.toReversed()]) {
    const all = effectiveTime(samples);
    assert.equal(sum(all), 60);
    assert.equal(sum(dailyTime(samples, clock)), 60);
    assert.equal(timeValue(all, rate).value, 59.5);
    assert.equal(
      timeValue(
        all.filter((r) => r.project === "B"),
        rate,
      ).value,
      59,
    );
    assert.equal(
      all.reduce((sum, t) => sum + t.overlapMs, 0),
      59 * 60_000,
    );
  }
  const half = dailyTime([record("B", "manual", 1, [span(29.5, 30.5)])], clock);
  assert.equal(half.length, 2);
  assert.equal(timeValue(half.slice(0, 1), rate).value, 0.5);
  assert.equal(timeValue(half.slice(1), rate).value, 0.5);
});
test("The planner rejects future work. Legacy future rows remain editable without inflating totals", async (t) => {
  const { send } = await isolated(t);
  const dated = { ...record("A", "manual", 10).data, at: "2099-12-01T10:00:00Z" };
  const until = Date.now() + 60_000;
  const lasts = { ...record("B", "timer", 1).data, blocks: [{ from: until - 60_000, until }] };
  for (const data of [dated, lasts]) {
    await send("planner", { requestId: uuid(), expectedRevision: 0, change: { action: "time", data } }, 400);
  }
  const prior = [{ data: dated }, { data: lasts }];
  assert.equal(sum(effectiveTime(prior, until - 1)), 0);
  assert.equal(sum(dailyTime(prior, clock, until)), 1);
  assert.equal(sum(effectiveTime(prior, until - 1)), 0);
  assert.equal((await send("planner")).time.length, 0);
});
