import test from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { expandCalendar } from "../dist/calendar-worker.mjs";

const feed = (...events) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    ...events.map((lines, i) => ["BEGIN:VEVENT", "UID:" + i, ...lines, "END:VEVENT"].join("\r\n")),
    "END:VCALENDAR",
  ].join("\r\n");
const march = Date.parse("2026-03-26T00:00Z");
test("Google-style recurring events follow daylight saving, exclusions and cancelled appointments", () => {
  const text = feed(
    [
      "SUMMARY:One\\, two",
      "DTSTART;TZID=Europe/Amsterdam:20260327T090000",
      "DTEND;TZID=Europe/Amsterdam:20260327T093000",
      "RRULE:FREQ=DAILY;COUNT=4",
      "EXDATE;TZID=Europe/Amsterdam:20260328T090000",
    ],
    ["STATUS:CANCELLED", "DTSTART:20260327T090000Z"],
  );
  const rows = expandCalendar(text, march);
  assert.deepEqual(
    rows.map((e) => new Date(e.start).toISOString()),
    ["2026-03-27T08:00:00.000Z", "2026-03-29T07:00:00.000Z", "2026-03-30T07:00:00.000Z"],
  );
  assert.ok(rows.every((e) => e.end - e.start === 1800000 && e.title === "One, two"));
});
test("Outlook-style Windows zone, location, folded lines and all-day exclusive end", () => {
  const rows = expandCalendar(
    feed(
      [
        "SUMMARY:Release",
        "  review",
        "LOCATION:Office",
        "DTSTART;TZID=W. Europe Standard Time:20260330T090000",
        "DURATION:PT1H",
      ],
      ["DTSTART;VALUE=DATE:20260327", "DTEND;VALUE=DATE:20260329"],
    ),
    march,
  );
  assert.deepEqual(rows[0], {
    title: "Busy",
    location: "",
    allDay: true,
    start: Date.parse("2026-03-27"),
    end: Date.parse("2026-03-29"),
  });
  assert.equal(rows[1].title, "Release review");
  assert.equal(rows[1].location, "Office");
  assert.equal(rows[1].start, Date.parse("2026-03-30T07:00Z"));
  assert.equal(rows[1].end, Date.parse("2026-03-30T08:00Z"));
});
test("moved and cancelled instances replace the originals", () => {
  const text = feed(
    ["DTSTART:20260328T120000Z", "SUMMARY:Standup", "RRULE:FREQ=DAILY;COUNT=3"],
    ["RECURRENCE-ID:20260329T120000Z", "STATUS:CANCELLED"],
    ["RECURRENCE-ID:20260330T120000Z", "DTSTART:20260330T140000Z", "SUMMARY:Moved"],
  )
    .replace("UID:1", "UID:0")
    .replace("UID:2", "UID:0");
  assert.deepEqual(
    expandCalendar(text, march).map((e) => e.title),
    ["Standup", "Moved"],
  );
  assert.throws(() => expandCalendar("<html>sign in</html>", march));
});
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-calendar-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await build({
    entryPoints: ["src/calendars.ts", "src/calendar-feed.ts"],
    outdir: dir,
    bundle: true,
    platform: "node",
    format: "esm",
    outExtension: { ".js": ".mjs" },
  });
  await copyFile("dist/calendar-worker.mjs", join(dir, "calendar-worker.mjs"));
  return {
    dir,
    ...(await import(pathToFileURL(join(dir, "calendar-feed.mjs")))),
    ...(await import(pathToFileURL(join(dir, "calendars.mjs")))),
  };
}
test("calendar requests accept public HTTPS subscriptions only", async (t) => {
  const { feedUrl, publicAddress } = await fixture(t);
  for (const s of [
    "file:///tmp/x",
    "http://example.org/a",
    "https://127.0.0.1/x",
    "https://user:pass@example.org",
    "https://host.local",
    "https://example.org:8443/x",
  ])
    assert.throws(() => feedUrl(s));
  assert.equal(feedUrl("webcal://example.org/calendar.ics").protocol, "https:");
  for (const ip of [
    "10.0.0.1",
    "127.0.0.1",
    "100.64.0.1",
    "169.254.169.254",
    "::1",
    "fc00::1",
    "::ffff:127.0.0.1",
  ])
    assert.equal(publicAddress(ip), false);
  assert.equal(publicAddress("8.8.8.8"), true);
});
test("subscriptions redact URLs, cache events, throttle refresh, recover and remove independently", async (t) => {
  const { dir, Calendars } = await fixture(t);
  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const text = feed(["SUMMARY:Team sync", "DTSTART:" + day + "T130000Z", "DESCRIPTION:private note"]);
  let calls = 0,
    offline = false;
  const file = join(dir, "calendars.json");
  const calendars = new Calendars(file, async () => {
    calls++;
    return offline ? "bad feed" : text;
  });
  const first = {
    action: "add",
    name: "Team",
    provider: "google",
    color: "cyan",
    source: "https://example.org/secret.ics",
  };
  for (const name of [first.source, "Link webcal://example.org/private", "API key: private-test"]) {
    await assert.rejects(
      calendars.command({ ...first, name }),
      (error) => error.status === 400 && !/private|secret/.test(error.message),
    );
  }
  assert.equal(calls, 0);
  const [a] = await calendars.command(first);
  await assert.rejects(
    calendars.command({ action: "edit", id: a.id, color: "mint", visible: true, name: first.source }),
    { status: 400 },
  );
  assert.equal(a.events[0].title, "Team sync");
  assert.doesNotMatch(JSON.stringify(a), /secret|private note/);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  await assert.rejects(calendars.command(first), { status: 409 });
  await calendars.command({ action: "refresh", force: false, id: a.id });
  assert.equal(calls, 1);
  const [_, b] = await calendars.command({
    ...first,
    provider: "outlook",
    source: "https://example.org/work.ics",
    name: "Work",
  });
  const refresh = { action: "refresh", force: true, id: a.id };
  offline = true;
  const [cached, other] = await calendars.command(refresh);
  assert.ok(cached.failed && !other.failed);
  assert.deepEqual(cached.events, a.events);
  assert.equal(cached.refreshed, a.refreshed);
  offline = false;
  assert.equal((await calendars.command(refresh))[0].failed, false);
  await calendars.command({ action: "edit", id: a.id, name: "Hidden", color: "rose", visible: false });
  assert.equal((await new Calendars(file).get())[0].visible, false);
  assert.deepEqual(await calendars.command({ action: "remove", id: a.id }), [b]);
});

test("iCalendar privacy, availability and tentative status survive moved series exceptions", () => {
  const text = feed(
    [
      "DTSTART:20260328T120000Z",
      "SUMMARY:Private appointment",
      "LOCATION:Sensitive",
      "CLASS:PRIVATE",
      "TRANSP:TRANSPARENT",
      "RRULE:FREQ=DAILY;COUNT=3",
    ],
    [
      "RECURRENCE-ID:20260329T120000Z",
      "DTSTART:20260329T140000Z",
      "SUMMARY:Sensitive exception",
      "LOCATION:Sensitive",
    ],
    ["RECURRENCE-ID:20260330T120000Z", "DTSTART:20260330T160000Z", "TRANSP:OPAQUE", "STATUS:TENTATIVE"],
    ["DTSTART:20260331T120000Z", "X-MICROSOFT-CDO-BUSYSTATUS:FREE", "SUMMARY:Reminder"],
    ["DTSTART:20260401T120000Z", "STATUS:tentative", "CLASS:CONFIDENTIAL", "SUMMARY:Sensitive"],
    ["DTSTART:20260402T120000Z", "STATUS:cancelled", "SUMMARY:Sensitive"],
  )
    .replace("UID:1", "UID:0")
    .replace("UID:2", "UID:0");
  const rows = expandCalendar(text, march);
  assert.doesNotMatch(JSON.stringify(rows), /Sensitive|appointment/);
  assert.deepEqual(
    rows.map((e) => [e.title, !!e.free, !!e.tentative]),
    [
      ["Private event", true, false],
      ["Private event", true, false],
      ["Private event", false, true],
      ["Reminder", true, false],
      ["Private event", false, true],
    ],
  );
});

test("re-expanding recurrences retains the file date, including old workspaces", async (t) => {
  const { Calendars, dir } = await fixture(t);
  const { readFile, writeFile } = await import("node:fs/promises");
  const file = join(dir, "snapshots.json"),
    c = new Calendars(file);
  const clock = t.mock.method(Date, "now", () => march);
  const source = feed([
    "SUMMARY:Studio",
    "DTSTART:20260327T091500Z",
    "DURATION:PT1H",
    "RRULE:FREQ=DAILY;COUNT=60",
  ]);
  const [original] = await c.command({
    action: "add",
    name: "Design",
    color: "mint",
    provider: "file",
    source,
  });
  assert.equal(original.importedAt, march);
  const raw = JSON.parse(await readFile(file, "utf8"));
  delete raw.calendars[0].importedAt;
  delete raw.calendars[0].revision;
  await writeFile(file, JSON.stringify(raw));
  const later = march + 864e5 * 7;
  clock.mock.mockImplementation(() => later);
  const [expanded] = await c.command({ action: "refresh", id: original.id, force: false });
  assert.equal(expanded.importedAt, march);
  assert.equal(expanded.refreshed, later);
  assert(expanded.events.at(-1).start > original.events.at(-1).start);
  raw.audit = [];
  await writeFile(file, JSON.stringify(raw));
  assert.equal((await c.get())[0].importedAt, null);
  const [renewed] = await c.command({
    action: "replace",
    id: original.id,
    expectedRevision: 0,
    name: "Design",
    color: "mint",
    provider: "file",
    source,
  });
  assert.equal(renewed.importedAt, later);
  assert.equal(renewed.revision, 1);
});
test("changing a calendar source validates before replacing and rejects a stale editor", async (t) => {
  const { Calendars, dir } = await fixture(t);
  const file = join(dir, "sources.json");
  const c = new Calendars(file, (url) =>
    Promise.resolve(url.endsWith("invalid") ? "no" : feed(["SUMMARY:QA", "DTSTART:20260327T091500Z"])),
  );
  const create = { name: "Rotating link", provider: "ics", color: "blue", source: "https://example.org/one" };
  const [a] = await c.command({ ...create, action: "add" });
  const [hidden] = await c.command({
    action: "edit",
    id: a.id,
    name: a.name,
    visible: false,
    color: a.color,
    expectedRevision: 0,
  });
  const update = {
    ...create,
    action: "replace",
    id: a.id,
    source: "https://example.org/two",
    expectedRevision: 1,
  };
  await assert.rejects(c.command({ ...update, source: "https://example.org/invalid" }), { status: 400 });
  await assert.rejects(c.command({ ...update, provider: "file" }), { status: 409 });
  assert.deepEqual((await c.get())[0], hidden);
  const [next] = await c.command(update);
  assert(!next.visible);
  assert.equal(next.id, a.id);
  assert.equal(next.revision, 2);
  assert(!JSON.stringify(next).includes("example.org"));
  await assert.rejects(c.command(update), { status: 409 });
  await assert.rejects(c.command({ action: "remove", id: a.id, expectedRevision: 1 }), { status: 409 });
  assert.deepEqual((await new Calendars(file).get())[0], next);
});

test("an ambiguous calendar update retains the last complete snapshot and guards every revision", async (t) => {
  const { Calendars, dir } = await fixture(t);
  const { moduleAt } = await import("./modules.mjs");
  const { calendarCoverage } = await moduleAt("tests/calendar-context.ts");
  const file = join(dir, "series.json");
  const master = ["DTSTART;TZID=Europe/Amsterdam:20260327T090000", "DURATION:PT30M",
    "RRULE:FREQ=DAILY;UNTIL=20260329T070000Z"];
  const unsupported = feed(master, ["RECURRENCE-ID;RANGE=THISANDFUTURE;TZID=Europe/Amsterdam:20260328T090000",
    "SUMMARY:Private details", "DTSTART:20260328T170000Z"]).replace("UID:1", "UID:0");
  const calls = [];
  let changed = false;
  const download = async (url) => {
    calls.push(url);
    if (changed || url.endsWith("/unsupported")) return unsupported;
    return feed([...master, "SUMMARY:" + (url.endsWith("/original") ? "First" : "Later")]);
  };
  const clock = t.mock.method(Date, "now", () => march);
  const current = new Calendars(file, download);
  const setup = { name: "Updates", color: "mint", provider: "ics", source: "https://example.org/original" };
  const [{ id }] = await current.command({ ...setup, action: "add" });
  const [saved] = await current.command({
    action: "edit", id, expectedRevision: 0, name: "My calendar", color: "mint", visible: true,
  });
  assert.equal(saved.events.length, 3);
  const replace = { ...setup, action: "replace", id, expectedRevision: 1, source: "https://example.org/unsupported" };
  await assert.rejects(current.command(replace), (error) =>
    error.status === 400 && /split the series/.test(error.message) && !/private|example|unsupported/i.test(error.message));
  const restarted = new Calendars(file, download);
  assert.deepEqual(await restarted.get(), [saved]);
  await assert.rejects(restarted.command({ ...replace, expectedRevision: 0 }), { status: 409 });
  assert.equal(calls.length, 2);
  clock.mock.mockImplementation(() => march + 60000);
  const refresh = { action: "refresh", id, expectedRevision: 1, force: true };
  changed = true;
  const [cached] = await restarted.command(refresh);
  assert.equal(calls.at(-1), setup.source);
  assert.deepEqual(cached, { ...saved, failed: true, failure: "series", checked: march + 60000 });
  assert.match(calendarCoverage("2026-03-29", [cached], [], Date.now())[0].why, /failed/);
  changed = false;
  const [fixed] = await restarted.command({ ...replace, source: "https://example.org/new" });
  assert.equal(fixed.id, id);
  assert.equal(fixed.revision, 2);
  assert.equal(fixed.events[2].title, "Later");
  assert.deepEqual(calendarCoverage("2026-03-29", [fixed], [], Date.now()), []);
  await assert.rejects(restarted.command(refresh), { status: 409 });
  assert.deepEqual(await restarted.command({ ...refresh, force: false }), [fixed]);
  assert.equal(calls.length, 4);
  assert.deepEqual(await new Calendars(file, download).get(), [fixed]);
  assert.doesNotMatch(JSON.stringify([fixed, await restarted.log()]), /example\.org|Private details|DTSTART/);
});

// Use normal downloadFeed and Calendars together. Only DNS and HTTPS are
// substituted. The real parser worker and on-disk recovery remain in use.
async function subscribed(t) {
  const { dir, Calendars, recoveryCalendars } = await fixture(t);
  const { default: dns } = await import("node:dns/promises");
  const { default: https } = await import("node:https");
  const { EventEmitter } = await import("node:events");
  const { Readable } = await import("node:stream");
  const { syncBuiltinESMExports } = await import("node:module");
  const lookup = dns.lookup, get = https.get;
  t.after(() => {
    dns.lookup = lookup;
    https.get = get;
    syncBuiltinESMExports();
  });
  const file = join(dir, "subscribed.json");
  const now = march + 12 * 3600_000;
  const clock = t.mock.method(Date, "now", () => now);
  const response = {
    status: 200, headers: {},
    text: feed(["DTSTART:20260327T091500Z", "SUMMARY:Team check"]),
  };
  const requests = [];
  dns.lookup = async (host) => {
    const answers = [{ address: "93.184.216.34", family: 4 }];
    if (host === "blocked.example.org") answers.push({ address: "192.168.3.2", family: 4 });
    return answers;
  };
  https.get = (url, options, reply) => {
    const req = new EventEmitter();
    requests.push(url.pathname);
    queueMicrotask(() => {
      assert.equal(url.origin, "https://calendar.example.org");
      assert.equal(options.agent, false);
      assert.equal(options.headers.Authorization, undefined);
      assert.equal(options.headers.Cookie, undefined);
      assert(options.signal);
      options.lookup(url.hostname, {}, (err, address, family) => {
        assert.ifError(err);
        assert.equal(address, "93.184.216.34");
        assert.equal(family, 4);
      });
      if (response.offline) return req.emit("error", Error("Network " + url.href));
      const body = Readable.from([Buffer.from(response.text)]);
      body.headers = response.headers;
      body.statusCode = response.status;
      body.complete = !response.partial;
      reply(body);
    });
    return req;
  };
  syncBuiltinESMExports();
  const open = () => new Calendars(file);
  const store = open();
  const add = {
    action: "add", provider: "ics", color: "mint", name: "Team",
    source: "webcal://calendar.example.org/current?hidden=sample",
  };
  const [saved] = await store.command(add);
  requests.length = 0;
  const refresh = { action: "refresh", id: saved.id, force: true, expectedRevision: 0 };
  const replace = { ...add, action: "replace", id: saved.id, expectedRevision: 0 };
  return { file, now, clock, open, store, requests, response, saved, refresh, replace, add, recoveryCalendars };
}

test("subscription failures distinguish link, network, parser and response problems without leaking details", async (t) => {
  const { store, requests, response, saved, refresh, open, now, clock } = await subscribed(t);
  const safe = response.text;
  const body = "Untrusted error with hidden=sample and a private note";
  const cases = [
    [{ status: 401 }, "access"],
    [{ status: 403 }, "access"],
    [{ status: 404 }, "missing"],
    [{ status: 410 }, "missing"],
    [{ status: 503 }, "temporary"],
    [{ offline: true }, "offline"],
    [{ partial: true, text: safe }, "offline"],
    [{ status: 302, headers: { location: "http://calendar.example.org/private" } }, "blocked"],
    [{ status: 301, headers: { location: "https://blocked.example.org/private" } }, "blocked"],
    [{ status: 307, headers: { location: "https://user:pass@calendar.example.org/" } }, "blocked"],
    [{ headers: { "content-length": 2 ** 21 + 1 } }, "large"],
    [{ text: "a".repeat(2 ** 21 + 1) }, "large"],
    [{ text: "<!DOCTYPE html><title>Login</title>" }, "page"],
    [{}, "format"],
  ];
  for (const [part, failure] of cases) {
    Object.assign(response, { status: 200, text: body, headers: {}, offline: false, partial: false }, part);
    const checked = now + (requests.length + 1) * 1000;
    clock.mock.mockImplementation(() => checked);
    const [cached] = await store.command(refresh);
    assert.deepEqual(cached, { ...saved, failed: true, failure, checked });
    assert.deepEqual(await open().get(), [cached]);
    assert.doesNotMatch(JSON.stringify([cached, await store.log()]), /example.org|hidden=|private note/);
  }
  assert.equal(requests.length, cases.length);
  assert(requests.every((path) => path === "/current"));
  assert.equal((await store.log()).at(-1).action, "Calendar refresh delayed");
  response.text = feed();
  const [updated] = await store.command(refresh);
  assert.deepEqual(updated.events, []);
  assert(!updated.failed && !updated.failure && !updated.retryAt);
  assert.equal((await store.log()).at(-1).action, "Refreshed calendar");
});

test("calendar cooldown survives restart, visibility, metadata edits and concurrent force attempts", async (t) => {
  const { store, open, saved, requests, response, now, clock, refresh, replace } = await subscribed(t);
  const retryAt = now + 20 * 60_000;
  Object.assign(response, { status: 429, headers: { "retry-after": "1200" } });
  const [[limited], again] = await Promise.all([store.command(refresh), store.command(refresh)]);
  assert.deepEqual(limited, { ...saved, failed: true, failure: "limited", retryAt });
  assert.deepEqual(again, [limited]);
  const restarted = open();
  const update = { action: "edit", id: saved.id, name: "Work", visible: false, color: "amber", expectedRevision: 0 };
  const [hidden] = await restarted.command(update);
  assert.equal(hidden.retryAt, retryAt);
  const [ready] = await restarted.command({ ...update, visible: true, expectedRevision: 1 });
  clock.mock.mockImplementation(() => retryAt - 1);
  const cmd = { ...refresh, expectedRevision: 2 };
  assert.deepEqual(await restarted.command(cmd), [ready]);
  assert.deepEqual(await restarted.command({ ...cmd, force: false }), [ready]);
  await assert.rejects(restarted.command({ ...replace, expectedRevision: 2 }), { status: 429 });
  assert.equal((await restarted.log()).length, 4);
  assert.equal(requests.length, 1);
  Object.assign(response, { status: 200, headers: {} });
  clock.mock.mockImplementation(() => retryAt);
  const [current] = await restarted.command({ ...cmd, force: false });
  assert.deepEqual(current, { ...saved, name: "Work", color: "amber", revision: 2, checked: retryAt, refreshed: retryAt });
  assert.deepEqual(await open().get(), [current]);
  assert.equal(requests.length, 2);
});

test("failed replacement never persists the candidate link or changes the current subscription", async (t) => {
  const { readFile } = await import("node:fs/promises");
  const { store, open, file, requests, response, now, refresh, replace, saved, add } = await subscribed(t);
  const retryAt = now + 600_000;
  Object.assign(response, { status: 503, headers: { "retry-after": new Date(retryAt).toUTCString() } });
  const failed = { ...replace, source: "https://calendar.example.org/unconfirmed" };
  const before = await readFile(file, "utf8");
  for (let i = 0; i < 2; i++)
    await assert.rejects(store.command(failed), (e) =>
      e.status === 429 && e.message.includes(new Date(retryAt).toUTCString()) && !/example.org|unconfirmed/.test(e.message));
  assert.equal(await readFile(file, "utf8"), before);
  assert.deepEqual(await store.get(), [saved]);
  const [old] = await store.command(refresh);
  assert.deepEqual(old, { ...saved, failed: true, failure: "temporary", retryAt });
  const restarted = open();
  const candidate = { ...replace, source: "https://calendar.example.org/changed", color: "rose" };
  Object.assign(response, { status: 200, headers: {}, text: feed(["DTSTART:20260327T101500Z", "SUMMARY:Fresh"]) });
  const [newer] = await restarted.command(candidate);
  assert.equal(newer.events[0].title, "Fresh");
  assert(!newer.failed && !newer.retryAt && !newer.failure);
  assert.equal(newer.revision, 1);
  await assert.rejects(restarted.command(refresh), { status: 409 });
  await assert.rejects(restarted.command(add), { status: 429 });
  await assert.rejects(restarted.command({ ...candidate, expectedRevision: 1 }), { status: 409 });
  assert.deepEqual(requests, ["/unconfirmed", "/current", "/changed"]);
  assert.deepEqual(await open().get(), [newer]);
  assert.doesNotMatch(await readFile(file, "utf8"), /unconfirmed|hidden=|Team check/);
});

test("bounded retry dates apply to redirects, missing headers and future waits", async (t) => {
  const { store, requests, response, now, replace } = await subscribed(t);
  let i = 0;
  for (const [status, hint, wait] of [
    [429, undefined, 60_000],
    [429, "not a date", 60_000],
    [429, "4320000", 30 * 86400000],
    [403, "600", 600_000],
    [302, "2", 2000],
    [503, new Date(now + 12_000).toUTCString(), 12_000],
  ]) {
    Object.assign(response, { status, headers: { "retry-after": hint, location: "/forwarded" } });
    const source = "https://calendar.example.org/candidate" + i++;
    await assert.rejects(store.command({ ...replace, source }), { status: 429, retryAt: now + wait });
  }
  assert.equal(requests.length, i);
  assert(!requests.includes("/forwarded"));
});

test("restored subscriptions retain cooldowns without blocking other calendars or resuming hidden links", async (t) => {
  const { readFile, writeFile } = await import("node:fs/promises");
  const { store, now, clock, file, refresh, response, requests, open, add, recoveryCalendars } = await subscribed(t);
  Object.assign(response, { status: 429, headers: { "retry-after": "1200" } });
  const [delayed] = await store.command(refresh);
  const paused = recoveryCalendars(await readFile(file), true);
  await writeFile(file, paused);
  const restored = open();
  assert.deepEqual(await restored.command(refresh), [{ ...delayed, visible: false }]);
  Object.assign(response, { status: 200, headers: {} });
  const [, second] = await restored.command({
    ...add, source: "https://calendar.example.org/other", name: "Other",
  });
  assert.equal(second.events[0].title, "Team check");
  assert.equal(second.failed, false);
  clock.mock.mockImplementation(() => now + 30 * 60_000);
  await restored.command({ ...refresh, force: false });
  assert.deepEqual(requests, ["/current", "/other"]);
  const old = JSON.parse(paused.toString("utf8"));
  delete old.calendars[0].failure;
  delete old.calendars[0].retryAt;
  await writeFile(file, JSON.stringify(old));
  const [legacy] = await open().get();
  assert(legacy.failed && !legacy.visible);
  assert.deepEqual(legacy.events, delayed.events);
  assert.doesNotMatch(JSON.stringify(legacy), /calendar\.example\.org|hidden=/);
});
