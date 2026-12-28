import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { moduleAt } from "./modules.mjs";
const { dailyPlan } = await moduleAt("src/assistant/day.ts");
const { catchUpIntent } = await moduleAt("src/assistant/catch-up.ts");
const { briefing, overview } = await moduleAt("src/assistant/context.ts");
const { createClock } = await moduleAt("src/lib/zoned.ts");
const { taskMeta } = await moduleAt("src/shared/todos.ts");
const { blank, dayRequest } = await moduleAt("src/assistant/contracts.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { VoiceLease } = await moduleAt("src/assistant/lease.ts");
const { context, liveRequest } = await moduleAt("src/assistant/providers.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const day = "2028-04-04",
  at = (v) => Date.parse(day + "T" + v + ":00Z"),
  now = at("08:50");
const zone = createClock("UTC");
const hours = { zone: "UTC", startHour: 9, endHour: 17, refresh: "auto" };
const query = { ...hours, project: "", name: "" };
const studio = uuid(),
  paused = uuid();
const projects = [
  { id: studio, name: "Studio" },
  { id: paused, name: "Paused", tracking: { status: "paused" } },
].map((p) => ({
  ...p,
  release: "Beta",
  target: null,
  milestones: [{ title: "Check navigation", done: false }],
}));
const task = (title, meta = {}, extra = {}) => ({
  id: uuid(),
  createdAt: new Date(now - 1).toISOString(),
  title,
  project: "Studio",
  dueDate: day,
  completedAt: null,
  meta: taskMeta.parse({ minutes: 15, ...meta }),
  ...extra,
});
const todos = { projects, items: [task("Review the release")] };
const scope = { ...hours, project: studio, name: "Studio" };
const event = (from, until, title, extra = {}) => ({
  title,
  allDay: false,
  start: at(from),
  end: at(until),
  location: "Undisclosed",
  ...extra,
});
const file = (...events) => ({
  id: uuid(),
  name: "Undisclosed",
  provider: "file",
  visible: true,
  importedAt: now,
  refreshed: now,
  events,
});
const cloud = {
  config: { id: uuid(), enabled: true, source: "outlook", label: "Undisclosed", minutes: 10 },
  updated: now,
  data: { warnings: [], calendar: [event("09:30", "10:00", "Cloud meeting", { tentative: true })] },
};
const planner = {
  goals: [],
  events: [
    {
      data: {
        id: uuid(),
        day: "2028-04-03",
        title: "Old meeting",
        color: "iris",
        from: "09:00",
        until: "11:00",
        project: "",
        location: "Undisclosed",
        repeat: { unit: "day", every: 1 },
        exceptions: [
          {
            on: day,
            value: { day, from: "09:00", until: "09:30", title: "Moved meeting", location: "Undisclosed" },
          },
        ],
      },
    },
  ],
};
const empty = { goals: [], events: [] },
  local = { sources: [] };
const build = (q = query, data = todos, cal = [], book = empty, sources = local, time = now) =>
  dailyPlan(q, data, book, cal, sources, time);
function snapshot() {
  const b = blank();
  return {
    ...b,
    call: "connected",
    settings: { ...b.settings, share: true, shareDay: true },
    brief: briefing(todos, [], local, now, empty, zone),
  };
}
test("every advertised local shortcut routes without a provider and rejects ambiguous names", () => {
  const s = snapshot(),
    read = (text) => catchUpIntent(text, s, studio);
  assert.deepEqual(read("What needs me today?"), { project: studio, attention: true, dayMinutes: 0 });
  assert.deepEqual(read("What’s still waiting for my approval?"), { project: studio, attention: true });
  assert.deepEqual(read("Which projects are out of date?"), { project: "", attention: true, sources: true });
  assert.deepEqual(read("What needs my attention for Studio?"), { project: studio, attention: true });
  assert.equal(read("What's on my calendar?").dayMinutes, 0);
  assert.equal(read("What can I fit in 25 minutes?").dayMinutes, 25);
  assert.equal(read("What fits in the next 45 minutes for Studio?").dayMinutes, 45);
  assert.equal(read("What can I do in 15 minutes for all projects?").project, "");
  for (const phrase of ["What fits in 0 minutes", "What fits in 900 minutes", "Show my day for Paused"])
    assert(read(phrase).error);
  assert.equal(read("What needs me today and send work?"), undefined);
  s.brief.projects.push({ ...s.brief.projects[0], name: "studio", key: uuid() });
  assert(read("What fits in 10 minutes for Studio").error);
});
test("same recurrence exceptions, connected calendars, imported visibility and saved blocks as the planner", () => {
  const data = {
    ...todos,
    items: [...todos.items, task("Saved block", { block: { day, from: "10:00", until: "10:30" } })],
  };
  const feeds = [
    file(event("09:00", "16:00", "Free", { free: true })),
    { ...file(event("09:00", "16:00", "Hidden")), visible: false },
  ];
  const linked = {
    sources: [
      cloud,
      {
        ...cloud,
        config: { ...cloud.config, calendarVisible: false },
        data: { calendar: [event("08:52", "15:00", "Hidden")] },
      },
    ],
  };
  const before = JSON.stringify([data, feeds, planner, linked]);
  const plan = build(scope, data, feeds, planner, linked);
  assert.deepEqual(
    plan.calendar.next.map((v) => v.title),
    ["Moved meeting", "Cloud meeting", "Saved block"],
  );
  assert.equal(plan.calendar.next[1].kind, "Tentative");
  assert.equal(plan.calendar.hidden, 2);
  assert.equal(plan.calendar.visible, 2);
  assert.equal(plan.calendar.warnings, 0);
  assert.equal(plan.suggestion.from, "10:30");
  assert.equal(plan.suggestion.until, "10:45");
  assert.equal(plan.tasks.reserved, 1);
  assert.doesNotMatch(JSON.stringify(plan), /Undisclosed|Hidden|Free|Old meeting|[a-f0-9]{8}-/);
  assert.equal(JSON.stringify([data, feeds, planner, linked]), before);
  const brief = briefing(data, feeds, linked, now, planner, zone);
  assert.deepEqual(
    brief.events.map((e) => e.title),
    ["Moved meeting", "Cloud meeting"],
  );
  assert.doesNotMatch(overview(brief, false), /Moved meeting|Cloud meeting/);
  assert.doesNotMatch(context(snapshot(), brief, ""), /Moved meeting|Cloud meeting/);
});
test("short requests measure from now, respect work hours and reject late or indirect tasks", () => {
  assert.equal(build({ ...query, minutes: 24 }).suggestion, undefined);
  assert.equal(build({ ...query, minutes: 25 }).suggestion.title, "Review the release");
  const blocker = task("Waiting", { stage: "waiting" });
  const rows = [
    blocker,
    task("Dependent", { depends: [blocker.id] }),
    task("Without estimate", { minutes: 0 }),
    task("Overdue", { time: "08:30" }),
    task("Too late", { time: "09:10" }),
    task("Archived", {}, { project: "Paused" }),
    task("Complete", {}, { completedAt: new Date().toISOString() }),
  ];
  const plan = build(query, { projects, items: rows });
  assert.equal(plan.suggestion, undefined);
  assert.deepEqual(plan.tasks, { considered: 5, blocked: 2, reserved: 0, missingEstimate: 1, missed: 1 });
  assert.throws(() => build({ ...scope, name: "Renamed" }), { status: 409 });
  assert.throws(() => build({ ...scope, name: "Paused", project: paused }), { status: 409 });
  assert.throws(() => build({ ...query, zone: "Not/AZone" }), { status: 400 });
  for (const props of [
    { minutes: 0 },
    { minutes: 721 },
    { project: uuid() },
    { endHour: 8 },
    { permissions: "all" },
  ])
    assert(!dayRequest.safeParse({ ...query, ...props }).success);
});
test("never propose a slot on partial coverage, failed refresh, stale file or busy all day", () => {
  for (const plan of [
    build(query, todos, [{ ...file(), importedAt: now - 86400001 }]),
    build(query, todos, [{ ...file(), failed: true }]),
    build(query, todos, [], empty, {
      sources: [{ ...cloud, data: { ...cloud.data, warnings: ["Undisclosed"] } }],
    }),
  ]) {
    assert.equal(plan.suggestion, undefined);
    assert.equal(plan.calendar.warnings, 1);
    assert.doesNotMatch(JSON.stringify(plan), /Undisclosed/);
  }
  const all = build(query, todos, [
    file(event("00:00", "00:00", "Away", { allDay: true, end: at("00:00") + 86400000 })),
  ]);
  assert.equal(all.suggestion, undefined);
  assert.equal(all.calendar.holds, 1);
  const dst = build(
    { ...query, zone: "Europe/Amsterdam", minutes: 15 },
    todos,
    [],
    empty,
    local,
    Date.parse("2028-03-26T08:30:00Z"),
  );
  assert.match(dst.note, /clock change/);
  const late = build({ ...query, zone: "Asia/Tokyo" }, todos, [], empty, local, at("20:00"));
  assert.equal(late.day, "2028-04-05");
});
test("day_plan is opt-in, read only and refuses unknown arguments, duplicate projects and mid-answer revocation", async () => {
  const enabled = (on) =>
    liveRequest("offer", "local", true, true, false, on).session.delegation.responses.tools.some(
      (t) => t.name === "day_plan",
    );
  assert.equal(enabled(false), false);
  assert.equal(enabled(true), true);
  const s = snapshot(),
    reads = [];
  const h = {
    get: () => s,
    refresh: async () => s,
    hours,
    day: async (q) => {
      reads.push(q);
      return build(q);
    },
  };
  const ask = (args) => voiceTool("day_plan", args, h, true, uuid());
  s.settings.shareDay = false;
  assert((await ask({})).error);
  s.settings.shareDay = true;
  for (const args of [
    { minutes: -5 },
    { zone: "UTC" },
    { project: "Paused" },
    { send: true },
    { minutes: 1.2 },
  ])
    assert((await ask(args)).error);
  assert.equal(reads.length, 0);
  const answer = await ask({ project: "STUDIO", minutes: 25 });
  assert.equal(answer.dayPlan.suggestion.from, "09:00");
  assert.deepEqual(reads, [{ ...scope, minutes: 25 }]);
  s.brief.projects.push({ ...s.brief.projects[0], key: uuid() });
  assert((await ask({ project: "Studio" })).error);
  h.day = async () => {
    s.settings.shareDay = false;
    return build();
  };
  await assert.rejects(ask({}));
});
test("host can inspect locally, paired reads require model access and cannot outlive revocation or cross calls", async () => {
  const service = Object.create(Journal.prototype),
    id = uuid();
  const settings = { share: false, shareDay: false };
  let reads = 0;
  service.read = async () => ({ settings });
  service.readPlan = async () => {
    reads++;
    return build();
  };
  service.lease = { canPlan: (v) => v === id };
  const a = { models: false, check: () => {} };
  const paired = () => deviceAction({}, service, a, true, "/day", query);
  assert.equal((await service.day(query, "host")).day, day);
  await assert.rejects(paired(), { status: 403 });
  a.models = true;
  await assert.rejects(paired(), { status: 403 });
  settings.share = settings.shareDay = true;
  assert.equal((await paired()).day, day);
  await assert.rejects(service.day(query, "call", uuid()), { status: 403 });
  assert.equal((await service.day(query, "call", id)).day, day);
  assert.equal(reads, 3);
  service.readPlan = async () => {
    settings.shareDay = false;
    return build();
  };
  await assert.rejects(paired(), { status: 403 });
  settings.shareDay = true;
  service.readPlan = async () => {
    a.check = () => {
      throw Error("unpaired");
    };
    return build();
  };
  await assert.rejects(paired(), /unpaired/);
});
test("an active voice lease is required and the day grant cannot be added retroactively", async (t) => {
  let clock = now;
  const root = await mkdtemp(join(tmpdir(), "day-lease-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const send = async (url) =>
    url.endsWith("/hangup")
      ? new Response(null, { status: 204 })
      : Response.json({ session: { id: "call_test" }, transport: { type: "webrtc", sdp: "v=0 answer" } });
  const lease = new VoiceLease(
    join(root, "lease"),
    "test",
    async () => {},
    send,
    () => clock,
  );
  for (const grant of [false, true]) {
    const id = uuid();
    await lease.start(id, "v=0 offer", "notes", true, 5, false, grant);
    assert.equal(lease.canPlan(id), grant);
    assert(!lease.canPlan(uuid()));
    assert(!lease.canSearch(id));
    clock += 25001;
    assert(!lease.canPlan(id));
    await lease.stop(id);
    assert(!lease.canPlan(id));
  }
});
