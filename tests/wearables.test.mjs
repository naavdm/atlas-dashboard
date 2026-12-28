import { moduleAt } from "./modules.mjs";
const { cardIds, cards } = await moduleAt("src/shared/cards.ts");
const lane = (name) => cardIds.filter((id) => cards[id].lane === name);
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

async function load(path) {
  const { outputFiles } = await build({
    entryPoints: [path],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
  });
  return import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
}
const { parseSnapshot, readHealth, defaults, displayValue, metricIds } =
  await load("src/shared/wearables.ts");
const date = "2026-10-08";
const read = (source, obj) => parseSnapshot(JSON.stringify(obj), source);
test("Garmin snapshots retain only the last valid measurement, including detail readings", () => {
  const entry = (metric, value, calendarDate = date) => ({ metric, value, calendarDate });
  const rows = read("garmin", {
    account: "excluded",
    readings: [
      entry("steps", 700),
      entry("steps", 500, "2026-10-07"),
      entry("steps", 800, "2026-02-31"),
      entry("bodyBattery", 0),
      entry("bodyBattery", 105),
      entry("bodyBattery", -1),
      entry("stress", true),
      entry("constructor", 5),
      entry("heartRate", 0),
      entry("steps", null),
      { ...entry("sleepMinutes", 412), observedAt: date + "T09:00:00Z" },
      { ...entry("sleepMinutes", 100), observedAt: date + "T08:00:00Z" },
    ],
    details: [entry("overnightHrv", 51)],
  });
  assert.deepEqual(Object.keys(rows), ["steps", "bodyBattery", "sleepMinutes", "overnightHrv"]);
  assert.equal(rows.steps.value, 700);
  assert.equal(rows.bodyBattery.value, 0);
  assert.equal(rows.sleepMinutes.value, 412);
  assert.doesNotMatch(JSON.stringify(rows), /account|excluded/);
  assert.deepEqual(defaults("garmin"), ["sleepMinutes", "bodyBattery", "stress", "restingHeartRate"]);
  assert.equal(displayValue("sleepMinutes", 419.8), "7h 0m");
  assert.equal(displayValue("distanceMeters", 1609.344, true), "1.00 mi");
});
test("Garmin summary, sleep and battery time series use correct units", () => {
  const rows = read("garmin", [
    { calendarDate: date, averageStressLevel: 27, totalSteps: 8000, highStressDuration: 300 },
    { dailySleepDTO: { sleepTimeSeconds: 28800, calendarDate: date } },
    {
      bodyBatteryValuesArray: [
        [Date.parse(date), 82],
        [Date.parse(date) + 1000, 81],
      ],
    },
  ]);
  assert.equal(rows.bodyBattery.value, 81);
  assert.equal(rows.stress.value, 27);
  assert.equal(rows.sleepMinutes.value, 480);
  assert.equal(rows.highStressMinutes.value, 5);
});
test("Health Connect, Fitbit main sleep, Polar, Oura and WHOOP measurements stay distinct", () => {
  for (const name of ["android", "samsung", "fitbit", "other"])
    assert.equal(
      read(name, { readings: [{ metric: "activeCalories", value: 381, calendarDate: date }] }).activeCalories
        .value,
      381,
    );
  assert.equal(
    read("fitbit", {
      sleep: [
        { minutesAsleep: 455, dateOfSleep: date },
        { isMainSleep: false, minutesAsleep: 20, dateOfSleep: date },
      ],
    }).sleepMinutes.value,
    455,
  );
  assert.equal(
    read("fitbit", { "activities-heart": [{ dateTime: date, value: { restingHeartRate: 55 } }] })
      .restingHeartRate.value,
    55,
  );
  assert.equal(
    read("polar", { date, light_sleep: 18000, deep_sleep: 5400, rem_sleep: 3600 }).sleepMinutes.value,
    450,
  );
  const oura = read("oura", {
    data: [
      { day: date, score: 86, contributors: { hrv_balance: 68 } },
      { day: date, average_hrv: 52, total_sleep_duration: 25200 },
    ],
  });
  assert.equal(oura.readiness.value, 86);
  assert.equal(oura.sleepMinutes.value, 420);
  assert.equal(oura.bodyBattery, undefined);
  const whoop = read("whoop", {
    records: [
      { created_at: date, score: { recovery_score: 77, hrv_rmssd_milli: 46 } },
      {
        end: date,
        score: {
          stage_summary: {
            total_light_sleep_time_milli: 60000,
            total_slow_wave_sleep_time_milli: 120000,
            total_rem_sleep_time_milli: 180000,
          },
        },
      },
    ],
  });
  assert.equal(whoop.recovery.value, 77);
  assert.equal(whoop.hrv.value, 46);
  assert.equal(whoop.sleepMinutes.value, 6);
  assert.equal(
    parseSnapshot("Cycle start time,Recovery score %\n" + date + ",83", "whoop").recovery.value,
    83,
  );
  assert.equal(parseSnapshot("date,steps,stress\n" + date + ",3012,-1", "other").steps.value, 3012);
  assert.throws(() => read("garmin", { email: "private" }), /No matching/);
  assert.throws(() => parseSnapshot("{", "garmin"), /Invalid JSON/);
});
test("Apple Health streaming handles chunk boundaries, overlapping overnight stages and duplicate step sources", async () => {
  const tag = (type, value, start, end, unit = "count", name = "A") =>
    '<Record type="HKQuantityTypeIdentifier' +
    type +
    '" sourceName="' +
    name +
    '" value="' +
    value +
    '" startDate="' +
    start +
    ' +0000" endDate="' +
    end +
    ' +0000" unit="' +
    unit +
    '"/>\n';
  const sleep = (stage, start, end) =>
    tag("SleepAnalysis", "HKCategoryValueSleepAnalysis" + stage, start, end).replace("Quantity", "Category");
  const a = "2026-10-07 23:00:00",
    b = date + " 01:00:00",
    c = date + " 06:00:00";
  const xml =
    "<HealthData>" +
    " ".repeat(65520) +
    sleep("AsleepCore", a, b) +
    sleep("AsleepDeep", b, c) +
    sleep("Asleep", a, c) +
    sleep("InBed", a, c) +
    tag("StepCount", 500, a, b) +
    tag("StepCount", 200, b, c) +
    tag("StepCount", 600, a, c, "count", "B") +
    tag("OxygenSaturation", 0.97, a, c, "%") +
    tag("HeartRateVariabilitySDNN", 58, a, c, "ms") +
    "</HealthData>";
  const rows = await readHealth(new File([xml], "export.xml"), "apple");
  assert.equal(rows.sleepMinutes.value, 420);
  assert.equal(rows.sleepMinutes.day, date);
  assert.equal(rows.deepSleepMinutes.value, 300);
  assert.equal(rows.steps.value, 700);
  assert.equal(rows.oxygen.value, 97);
  assert.equal(rows.sdnn.value, 58);
  assert.equal(rows.hrv, undefined);
  await assert.rejects(readHealth(new File(["<html>"], "export.xml"), "apple"), /No matching/);
  await assert.rejects(readHealth(new File(["abc"], "export.zip"), "apple"), /Choose/);
});
test("beta.6 migration adds Twin exactly once and only portable view settings can leave the device", async () => {
  const { upgradeLayout, isSharedLayout } = await load("src/shared/atlas-home-preferences.ts");
  const old = {
    lanes: {
      left: ["focus", "clock", "quota"],
      center: ["year", "deadline", "projects"],
      right: ["note", "custom", "todos"],
    },
    hidden: [],
    sizes: {},
  };
  const next = upgradeLayout("", old);
  assert.deepEqual(next.hidden, ["twin", "calendar", ...cardIds]);
  assert.deepEqual(next.lanes.center, [...old.lanes.center, "twin", ...lane("center")]);
  assert.deepEqual(upgradeLayout("", next), next);
  assert(isSharedLayout({ ...next, settings: { twin: ["both"] } }));
  for (const id of metricIds) assert(!isSharedLayout({ ...next, settings: { twin: [id] } }));
});

test("Apple daily JSON accepts explicit units and rejects incompatible units", () => {
  const row = read("apple", {
    data: {
      metrics: [
        { name: "sleep_analysis", units: "hr", data: [{ date, totalSleep: 7.5, deep: 1.75 }] },
        { name: "resting_heart_rate", units: "count/min", data: [{ date, qty: 54 }] },
        { name: "active_energy", units: "kJ", data: [{ date, qty: 100 }] },
      ],
    },
  });
  assert.equal(row.sleepMinutes.value, 450);
  assert.equal(row.deepSleepMinutes.value, 105);
  assert.equal(row.restingHeartRate.value, 54);
  assert.equal(row.activeCalories, undefined);
});

test("optional cloud bridge uses fixed vendor hosts and exports only dated values", async () => {
  const { collect } = await load("src/wearable-sync.ts");
  for (const [service, host] of [
    ["oura", "api.ouraring.com"],
    ["whoop", "api.prod.whoop.com"],
    ["polar", "www.polaraccesslink.com"],
  ]) {
    const { readings } = await collect(service, "test-only", async (url, options) => {
      assert.equal(url.origin, "https://" + host);
      assert.equal(options.redirect, "error");
      assert.equal(options.headers.Authorization, "Bearer test-only");
      assert(!url.href.includes("test-only"));
      const sample =
        service === "oura"
          ? { data: [{ day: date, steps: 1024 }] }
          : service === "polar"
            ? url.pathname.endsWith("/sleep")
              ? { nights: [{ date, sleep_score: 74 }] }
              : [{ start_time: date, steps: 1024 }]
            : { records: [{ created_at: date, score: { recovery_score: 82 } }] };
      return Response.json(sample);
    });
    assert.equal(readings[0].value, service === "whoop" ? 82 : 1024);
    if (service === "polar") assert.equal(readings[1].value, 74);
    assert.doesNotMatch(JSON.stringify(readings), /test-only|token|name/);
  }
  await assert.rejects(
    collect("oura", "x", async () => new Response(null, { status: 401 })),
    /Authorization expired/,
  );
  await assert.rejects(
    collect("other", "x", () => assert.fail()),
    /Missing/,
  );
});

test("wearable setup suggests only available pins, preserves order and isolates sample metrics", async () => {
  const { suggestPins } = await load("src/components/home/twin-store.ts");
  const { sources, localDay } = await load("src/shared/wearables.ts");
  function sample(source = "garmin") {
    const values = {
      sleepMinutes: 452,
      bodyBattery: 84,
      stress: 24,
      restingHeartRate: 52,
      steps: 7482,
      stepGoal: 10000,
      sleepScore: 89,
      deepSleepMinutes: 98,
      lightSleepMinutes: 257,
      remSleepMinutes: 97,
      awakeSleepMinutes: 17,
      distanceMeters: 5360,
      activeCalories: 415,
      overnightHrv: 65,
      sleepRespiration: 14,
      bodyBatteryHigh: 95,
      bodyBatteryLow: 48,
      moderateMinutes: 42,
      vigorousMinutes: 12,
      maxHeartRate: 154,
      minHeartRate: 45,
      heartRate: 68,
      oxygen: 98,
    };
    if (source !== "garmin") {
      if (source === "whoop") Object.assign(values, { recovery: 81, strain: 12.4, hrv: 61 });
      if (source === "oura") values.readiness = 88;
      if (source === "apple") values.sdnn = 59;
      const standard =
        source === "whoop"
          ? ["sleepMinutes", "restingHeartRate"]
          : [
              "steps",
              "sleepMinutes",
              "restingHeartRate",
              "distanceMeters",
              "activeCalories",
              "minHeartRate",
              "maxHeartRate",
            ];
      const choices = {
        apple: ["sdnn", "oxygen", "heartRate", "deepSleepMinutes", "remSleepMinutes"],
        whoop: ["recovery", "strain", "hrv", "oxygen", "deepSleepMinutes", "remSleepMinutes"],
        oura: ["overnightHrv", "readiness", "sleepScore", "oxygen", "deepSleepMinutes", "remSleepMinutes"],
        polar: ["sleepScore", "deepSleepMinutes", "remSleepMinutes"],
        fitbit: ["deepSleepMinutes", "remSleepMinutes"],
      };
      for (const id of Object.keys(values)) {
        if (!standard.includes(id) && !choices[source]?.includes(id)) delete values[id];
      }
    }
    return {
      source,
      sample: true,
      updated: Date.now(),
      rows: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { value, day: localDay() }])),
    };
  }
  for (const id of Object.keys(sources)) {
    const demo = sample(id);
    assert.equal(demo.sample, true);
    assert.equal(demo.source, id);
    const pins = suggestPins({}, demo);
    assert.equal(pins.length, 4);
    assert(pins.every((key) => demo.rows[key]));
    assert.equal(Boolean(demo.rows.bodyBattery), id === "garmin");
    assert.equal(Boolean(demo.rows.recovery), id === "whoop");
    assert.equal(Boolean(demo.rows.readiness), id === "oura");
  }
  const current = {
    source: "garmin",
    rows: { steps: { value: 40, day: date }, stress: { value: 12, day: date } },
  };
  assert.deepEqual(suggestPins({ data: current, pins: ["steps", "sleepMinutes", "stress"] }, current), [
    "steps",
    "stress",
  ]);
  assert.deepEqual(suggestPins({ data: sample(), pins: ["steps"] }, current), ["stress", "steps"]);
});
test("personal history requires consent, separates manual entries, exports without private fields, rejects invalid imports", async () => {
  const { parseDailyLog, historyCSV, archiveReadings } = await load("src/shared/health-history.ts");
  const { withHistory } = await load("src/components/home/twin-store.ts");
  const log = parseDailyLog(
    "date,steps,sleepMinutes\n2026-01-03,5821,401\n2026-01-02,3154,403",
    "2026-02-01",
  );
  assert.deepEqual(parseDailyLog(historyCSV(log), "2026-02-01"), log);
  for (const csv of [
    "date,steps\n2026-01-02,0\n2026-01-02,3",
    "date,unknown\n2026-01-02,2",
    "date,heartRate\n2026-01-02,0",
    "date,steps\n2026-01-02,=1000",
  ])
    assert.throws(() => parseDailyLog(csv, "2026-02-01"));
  const state = {
    data: { rows: { stress: { day: date, value: 41 } }, updated: 10, source: "garmin" },
    manualLog: log,
  };
  assert.equal(withHistory({}, state).history, undefined);
  const kept = withHistory(state, { ...state, history: [] });
  assert.equal(kept.history[0].values.stress, 41);
  assert.equal(archiveReadings(kept.history, { stress: { day: date, value: 30 } })[0].values.stress, 30);
  const disconnected = withHistory(kept, { ...kept, data: undefined });
  assert.equal(disconnected.history, undefined);
  assert.deepEqual(disconnected.manualLog, log);
  assert.equal(withHistory(kept, { ...kept, data: { ...state.data, source: "other" } }).history, undefined);
});
