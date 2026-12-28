import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID as uuid } from "node:crypto";
import { moduleAt } from "./modules.mjs";
import samples from "../quality/assistant-codex-sample.cjs";
const { catchUp, spokenCatchUp, catchUpIntent } = await moduleAt("src/assistant/catch-up.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { liveRequest, providerConfig } = await moduleAt("src/assistant/providers.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { blank } = await moduleAt("src/assistant/contracts.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { CodexFeed } = await moduleAt("src/assistant/codex.ts");
const workspace = uuid(),
  key = uuid(),
  second = uuid(),
  paused = uuid(),
  now = Date.now(),
  hour = 3600000,
  prev = now - hour;
const iso = (t) => new Date(t).toISOString();
function tracker() {
  const projects = [key, second, paused].map((id, i) => ({
    id,
    name: ["Studio", "Site", "Parked"][i],
    target: null,
    milestones: [{ title: "Review launch", done: false }],
    release: "Beta",
    ...(i === 2 ? { tracking: { status: "paused" } } : {}),
  }));
  const tasks = [
    { createdAt: iso(now - 50) },
    { completedAt: iso(now - 45) },
    { reopenedAt: iso(now - 40) },
    { createdAt: iso(now + 5000) },
    { completedAt: iso(prev) },
  ].map((t, i) => ({
    project: "Studio",
    id: uuid(),
    createdAt: iso(prev - hour),
    title: "Work " + i,
    completedAt: null,
    dueDate: null,
    ...t,
  }));
  return briefing(
    {
      revision: 2,
      items: tasks,
      projects,
      checkIns: projects.map(({ id, name }, i) => ({
        projectId: id,
        update: name + " latest",
        next: "Review the prototype",
        at: iso(i === 1 ? prev : now - 650),
      })),
    },
    [],
    { sources: [] },
    now,
  );
}
function state() {
  const b = blank();
  return {
    ...b,
    call: "connected",
    brief: tracker(),
    lastSpeech: prev,
    settings: { ...b.settings, share: true, saveCalls: true, shareMemory: true, readCodex: true },
    chatgpt: [
      { state: "baseline", updated: now - 350, checked: now - 320, project: key, title: "News" },
      { state: "unknown", checked: now - 100, project: second, title: "Unavailable" },
      { state: "changed", updated: now - 100, checked: now - 90, project: paused, title: "Paused activity" },
    ],
    desktopActivity: [
      { project: second, title: "Build details", state: "saved", at: now - 900, checked: now - 100 },
      { project: second, title: "Never append", state: "withheld", checked: now - 60 },
    ],
  };
}
test("Dated tracker facts distinguish task changes and timestamp evidence. Exclude parked, future and equal times.", () => {
  const s = state(),
    before = JSON.stringify(s);
  const c = catchUp(s, "");
  assert(c.fromCall);
  assert.equal(c.active, 2);
  assert.equal(c.checked, 2);
  assert.equal(c.unknown, 2);
  const rows = catchUp(s, key).changed;
  assert.equal(rows.length, 1);
  assert.deepEqual(
    rows[0].entries.map((r) => r.text),
    ["1 task completed, 1 task reopened, 1 task added", "News", "Studio latest"],
  );
  assert(!JSON.stringify(c).match(/Parked|Paused activity|Site latest|Never append/));
  assert.equal(catchUp(s, paused).active, 0);
  assert.equal(JSON.stringify(s), before);
});
test("Priority, receipt and approved evidence remain separate. The model sees neither prompt nor output.", () => {
  const s = state();
  s.brief.projects.find((p) => p.key === key).report = {
    by: "Team",
    at: iso(now - 100),
    summary: "Layout checked",
    blockers: [],
  };
  const item = {
    project: second,
    agent: "Build",
    events: [iso(now - 3000) + " · raw event"],
    prompt: "Raw prompt",
    output: "Raw output",
  };
  s.jobs = [
    { ...item, status: "completed" },
    { ...item, status: "uncertain" },
    { ...item, status: "failed", events: ["undated"] },
    { ...item, status: "completed", review: { at: now - 400, outcome: "verified", note: "Raw note" } },
  ];
  const r = spokenCatchUp(s, "");
  assert.equal(r.highlights[0].name, "Site");
  assert.match(r.highlights[0].evidence[0].text, /uncertain/);
  assert.equal(r.highlights[0].records, 3);
  assert.match(JSON.stringify(r), /reported complete, review pending/);
  assert.match(JSON.stringify(r), /marked verified/);
  assert.match(JSON.stringify(catchUp(s, key)), /Layout checked/);
  assert(!JSON.stringify(r).match(/Raw |raw event|failed/));
});
test("Voice grants gate history time, Codex, ChatGPT timestamps and browser receipts independently", async () => {
  const s = state();
  s.jobs = [
    {
      project: second,
      agent: "Browser only",
      browser: {},
      events: [iso(now - 300) + " · result"],
      status: "completed",
    },
  ];
  const h = {
    get: () => s,
    refresh: async () => s,
    codex() {
      throw Error("no lookup");
    },
    stage() {
      throw Error("no navigation");
    },
  };
  const run = (args = {}) => voiceTool("catch_up", args, h, true);
  s.settings.shareMemory = false;
  const first = await run();
  assert.equal(first.since, iso(now - 24 * hour));
  assert(!JSON.stringify(first).match(/News|Build details|Browser only/));
  assert.deepEqual(first.cachedChats, { checked: 0, unknown: 0, stale: 0, oldestCheck: undefined });
  Object.assign(s.settings, { shareMemory: true, shareCodex: true, shareBrowser: true });
  const reply = await run({ project: "site" });
  assert.equal(reply.since, iso(prev));
  assert.match(JSON.stringify(reply), /Build details/);
  assert.match(JSON.stringify(reply), /Browser only/);
  assert.equal(reply.highlights.length, 1);
  s.settings.shareChatGPT = true;
  assert.match(JSON.stringify(await run({ project: "Studio" })), /ChatGPT timestamp/);
  assert((await run({ project: "Parked" })).error);
  assert((await run({ project: "Unknown" })).error);
  assert((await run({ project: "Site", action: "approve" })).error);
  s.brief.projects.push({ ...s.brief.projects.find((p) => p.key === second), key: uuid() });
  assert((await run({ project: "Site" })).error);
  s.settings.share = false;
  await assert.rejects(run());
  assert.throws(() => spokenCatchUp(s, ""));
  s.settings.share = true;
  s.call = "";
  await assert.rejects(run());
  assert(
    liveRequest("x", "ref", true, true).session.delegation.responses.tools.some((t) => t.name === "catch_up"),
  );
  assert.equal(liveRequest("x", "", true, false).session.delegation, undefined);
});
test("Missing history uses a dated fallback. Older evidence does not imply a fresh check.", () => {
  const s = state();
  s.lastSpeech = now + 1;
  s.desktopActivity = [
    { project: key, title: "Never", state: "unchecked" },
    { project: key, title: "Before", state: "saved", at: now - 5 * hour, checked: now - 4 * hour },
    { project: key, title: "Early", state: "saved", at: now + 1, checked: now - 10 },
  ];
  s.chatgpt = [];
  const data = catchUp(s, "");
  assert.equal(data.since, now - 24 * hour);
  assert.equal(data.unknown, 2);
  assert.equal(data.old, 1);
  s.lastSpeech = prev;
  assert(!JSON.stringify(catchUp(s, key)).includes("Before"));
  assert.equal(catchUp(s, key).old, 1);
});
test("Catch-up intent scopes one project without intercepting an existing detailed source request", () => {
  const s = state();
  assert.equal(catchUpIntent("Catch me up on Studio", s, "").project, key);
  assert.equal(catchUpIntent("What's changed since we last spoke?", s, key).project, key);
  assert.equal(catchUpIntent("What changed across all projects?", s, key).project, "");
  assert.equal(catchUpIntent("What's new on Studio?", s, ""), undefined);
  assert.equal(catchUpIntent("What changed in Studio since our last call?", s, "").project, key);
  assert.equal(catchUpIntent("Catch me up and send this", s, key), undefined);
});
test("Bounded spoken summary only uses approved dated signals and scrubs private fields", () => {
  const s = state(),
    p = s.brief.projects.find((p) => p.key === key);
  s.chatgpt = [];
  s.desktopActivity = [];
  p.last.update = "<analysis>hidden";
  p.taskActivity = [];
  s.brief.projects = Array.from({ length: 10 }, (_, i) => ({ ...p, name: "Project " + i, key: uuid() }));
  const result = spokenCatchUp(s, "");
  assert.equal(result.projectsWithUpdates, 10);
  assert.equal(result.highlights.length, 3);
  assert(!JSON.stringify(result).includes("hidden"));
});
test("A file change during revocation cannot repopulate the metadata or reply cache", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "catch-up-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const { link } = await samples.sample(home, key);
  let release, seen;
  const gate = new Promise((r) => (release = r)),
    entered = new Promise((r) => (seen = r));
  const feed = new CodexFeed(home, [link], async () => {
    seen();
    await gate;
    return { state: "saved", output: "Hidden", at: now, tools: [] };
  });
  const run = feed.check([key]);
  await entered;
  feed.clear();
  release();
  assert.deepEqual(await run, []);
  assert.equal(feed.observations(new Set([key]))[0].state, "unchecked");
  assert.deepEqual(feed.observations(new Set([second])), []);
});
test("Live call excluded from reference. Repeated snapshots never read chat files. No provider or journal mutation on catch-up.", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "catch-up-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const { link, log } = await samples.sample(
    home,
    key,
    "Desktop details",
    "Private output",
    Math.floor((now - 6000) / 1000),
  );
  const cfg = providerConfig(workspace, false, {
    ATLAS_ASSISTANT_WORKSPACE: workspace,
    ATLAS_ASSISTANT_CODEX: JSON.stringify([link]),
    WORKSPACE_ATLAS_REALTIME_API_KEY: "fixture-only",
  });
  const b = blank(),
    file = join(home, "assistant.json");
  Object.assign(b.settings, {
    readCodex: true,
    saveCalls: true,
    share: true,
    shareMemory: true,
    voice: true,
  });
  const id = uuid(),
    stamp = uuid();
  b.lines.push({ id: stamp, at: prev, call: uuid(), kind: "user", project: key, text: "Prior words" });
  await writeFile(file, JSON.stringify(b));
  const sent = [];
  const j = new Journal(
    home,
    async () => ({ ...tracker(), at: Date.now() }),
    cfg,
    async (url) => {
      sent.push(url);
      return url.endsWith("/hangup")
        ? new Response(null, { status: 204 })
        : Response.json({
            session: { id: "example", model: "gpt-live-1.1" },
            transport: { type: "webrtc", sdp: "v=0 answer" },
          });
    },
    home,
  );
  await j.refreshCodex();
  await j.call({ type: "start", id, offer: "v=0 offer", project: key, revision: 0, driving: true });
  await j.change({
    id: uuid(),
    revision: 0,
    command: { type: "transcript", call: id, project: key, role: "user", text: "Current call" },
  });
  const before = await readFile(file);
  await appendFile(log, "unfinished");
  for (let i = 0; i < 4; i++) {
    const s = await j.snapshot();
    assert.equal(s.lastSpeech, prev);
    assert.equal(s.desktopActivity[0].state, "saved");
    assert(!JSON.stringify(s.desktopActivity).match(/Private output|cwd|thread|tools|Prior words/));
    assert.match(JSON.stringify(catchUp(s, "")), /Desktop details/);
  }
  assert.deepEqual(await readFile(file), before);
  assert.equal(sent.length, 1);
  await j.refreshCodex();
  assert.equal(catchUp(await j.snapshot(), "").unknown, 1);
  await j.call({ type: "end", id });
  assert((await j.snapshot()).lastSpeech > prev);
  const reloaded = new Journal(
    home,
    async () => ({ ...tracker(), at: Date.now() }),
    cfg,
    async () => {
      throw Error("no provider");
    },
    home,
  );
  const saved = await reloaded.snapshot();
  assert.equal(saved.lastSpeech, (await j.snapshot()).lastSpeech);
  const revoked = await reloaded.change({
    id: uuid(),
    revision: saved.revision,
    command: { type: "settings", value: { ...b.settings, readCodex: false, saveCalls: false } },
  });
  assert.equal(revoked.lastSpeech, undefined);
  assert.equal(revoked.desktopActivity, undefined);
});

const { attention, spokenAttention } = await moduleAt("src/assistant/attention.ts");
function pending(project, status, extra = {}) {
  return {
    id: uuid(),
    project,
    at: prev - 30 * hour,
    name: "Internal",
    agent: "QA",
    status,
    prompt: "Unshared instructions",
    output: "Worker reply",
    events: [iso(prev - 25 * hour) + " · event payload"],
    ...extra,
  };
}
test("A new call never clears outstanding reviews. Decisions are not grants to repeat work", () => {
  const s = state();
  s.jobs = [
    pending(key, "completed"),
    pending(second, "uncertain"),
    pending(key, "waiting_for_approval"),
    pending(key, "draft"),
    pending(paused, "uncertain"),
    pending(key, "completed", { review: { outcome: "verified", at: prev - 1, note: "Never expose" } }),
    pending(key, "completed", { review: { outcome: "follow_up", at: prev - 1, note: "Changed" } }),
    ...["queued", "running", "cancelled", "stopped", "discarded", "untracked"].map((x) => pending(second, x)),
  ];
  const before = JSON.stringify(s);
  assert(!JSON.stringify(catchUp(s, "")).includes("Work receipt"));
  const rows = attention(s, "").items;
  assert.deepEqual(
    rows.map((r) => r.id),
    [1, 2, 0, 3].map((n) => s.jobs[n].id),
  );
  const first = spokenAttention(s, "");
  assert.equal(first.openReviews, 4);
  assert.equal(first.reviews.length, 3);
  assert.equal(first.nextPage, 2);
  assert.equal(spokenAttention(s, "", 2).reviews.length, 1);
  assert.match(first.reviews[0].reason, /uncertain/);
  assert.equal(first.reviews[0].recorded, iso(prev - 25 * hour));
  assert.equal(spokenCatchUp(s, "").reviewsAcrossCalls, 4);
  assert(
    !JSON.stringify(first).match(
      /Worker reply|event payload|Unshared instructions|Never expose|Changed|Internal|QA/,
    ),
  );
  for (const j of s.jobs) assert(!JSON.stringify(first).includes(j.id));
  assert.equal(JSON.stringify(s), before);
  s.jobs[0].review = { outcome: "verified", at: now, note: "Done" };
  s.jobs[1].status = "running";
  s.jobs[3].status = "discarded";
  assert.deepEqual(
    attention(s, "").items.map((r) => r.id),
    [s.jobs[2].id],
  );
});
test("A saved check never resets the age of an imported conversation list", () => {
  const s = state();
  s.config = { catalogue: true };
  const source = {
    project: key,
    source: "studio",
    thread: uuid(),
    title: "Discussion",
    updated: now - 50 * hour,
    observed: now - 30 * hour,
    seen: now - 100 * hour,
    list: { state: "matched", checked: now - 10 },
  };
  s.references = [source];
  const old = attention(s, key);
  assert.equal(old.totals.snapshotGaps, 1);
  assert.equal(old.sources[0].oldestSnapshot, source.observed);
  assert.equal(old.sources[0].reasons.get("Snapshot over a day old"), 1);
  assert.equal(old.items[0].kind, "reference");
  source.seen = source.updated;
  source.observed = now - 20;
  assert.equal(attention(s, key).totals.snapshotGaps, 0);
  assert.equal(attention(s, key).items.length, 0);
  for (const problem of ["missing", "older", "expired", "mismatch", "account", "invalid"]) {
    source.list.state = problem;
    const c = attention(s, key);
    assert.equal(c.totals.snapshotGaps, 1);
    assert.equal(c.sources[0].reasons.size, 1);
  }
  source.list.state = "matched";
  source.list.checked = now - 3 * hour;
  assert.equal(attention(s, key).totals.snapshotGaps, 1);
  source.list.checked = now;
  s.config.catalogue = false;
  assert.equal(attention(s, key).sources[0].reasons.get("List reader off"), 1);
});
test("Coverage distinguishes saved reply time, local check time, unconfirmed data and a newer unreviewed date", () => {
  const s = state();
  s.chatgpt[0] = {
    ...s.chatgpt[0],
    thread: uuid(),
    state: "changed",
    updated: prev - 10 * hour,
    checked: prev - 2 * hour,
  };
  s.desktopActivity.push({
    project: key,
    state: "saved",
    title: "Old reply",
    at: prev - 15 * hour,
    checked: now - 1,
  });
  s.desktopActivity.push({ project: key, state: "saved", title: "Wrong clock", at: now + 60, checked: now });
  const data = attention(s, key);
  assert.deepEqual(data.totals, { checked: 2, stale: 1, unavailable: 1, snapshots: 0, snapshotGaps: 0 });
  assert.equal(data.sources[0].oldestCheck, s.chatgpt[0].checked);
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].kind, "chat");
  s.chatgpt[0].state = "baseline";
  assert.equal(attention(s, key).items.length, 0);
  assert.equal(attention(s, paused).sources.length, 0);
  assert.equal(attention(s, uuid()).sources.length, 0);
  assert.equal(spokenAttention(s, key).projectsWithGaps, 0);
  s.settings.shareChatGPT = true;
  const c = spokenAttention(s, key);
  assert.equal(c.sources.checked, 1);
  assert.equal(c.sources.stale, 1);
  assert.equal(c.sources.unavailable, 0);
  assert.equal(c.gaps.length, 1);
});
test("Checking never treats a personal draft as a project task. Pending changes use exact destinations", () => {
  const s = state();
  const task = {
    project: "",
    title: "Secret task name",
    state: "draft",
    at: prev - 1,
    id: uuid(),
    dueDate: null,
  };
  s.followUps = [
    task,
    { ...task, id: uuid(), project: second, state: "checking" },
    { ...task, id: uuid(), project: key, state: "saved" },
  ];
  const focus = { id: uuid(), project: key, state: "draft", choice: "side", at: prev };
  s.focusChanges = [
    focus,
    { ...focus, id: uuid(), project: paused, choice: "resume" },
    { ...focus, id: uuid(), state: "saved" },
  ];
  assert.equal(attention(s, "").items.length, 4);
  assert.deepEqual(
    attention(s, key).items.map((x) => x.id),
    [focus.id],
  );
  assert.equal(spokenAttention(s, second).reviews[0].reason, "Task save unconfirmed");
  assert(!JSON.stringify(spokenAttention(s, "")).includes(task.title));
  task.state = "saved";
  assert.equal(attention(s, "").items.length, 3);
});
test("Voice reviews are read-only, scoped, request-bounded and independent of both browsing and receipt sharing", async () => {
  const s = state();
  s.config = { catalogue: true, bridge: false, agents: {}, destinations: [], codex: [] };
  s.jobs = [pending(key, "uncertain", { codex: {} }), pending(second, "draft", { browser: {} })];
  s.references = [
    {
      project: key,
      source: "studio",
      thread: uuid(),
      title: "Discussion",
      updated: now - 50 * hour,
      observed: now - 30 * hour,
      seen: now - 100 * hour,
    },
  ];
  const h = {
    get: () => s,
    refresh: async () => s,
    write: () => assert.fail("no mutation"),
    stage: () => assert.fail("no navigation"),
    codex: () => assert.fail("no source read"),
    browser: () => assert.fail("no chat read"),
  };
  const run = (args) => voiceTool("needs_attention", args, h, true);
  const none = await run({});
  assert.equal(none.openReviews, 0);
  assert.equal(none.projectsWithGaps, 0);
  s.settings.shareBrowser = true;
  assert.equal((await run({})).openReviews, 1);
  s.settings.shareCodex = true;
  assert.equal((await run({})).openReviews, 2);
  s.settings.shareReferences = true;
  assert.equal((await run({ project: "studio" })).openReviews, 2);
  const visible = await run({});
  assert.equal(visible.openReviews, 3);
  assert.equal(visible.projectsWithGaps, 2);
  assert.equal(visible.sources.unavailable, 1);
  assert(!JSON.stringify(visible).match(/Discussion|Secret|Unshared|payload|Worker reply/));
  assert.equal(
    (
      await voiceTool(
        "brief",
        { project: "Studio" },
        { ...h, stage: (keyToShow) => assert.equal(keyToShow, key) },
        true,
      )
    ).pendingReview.openReviews,
    2,
  );
  for (const params of [
    [],
    { project: " " },
    { project: "Unknown" },
    { project: "Parked" },
    { page: -1 },
    { page: "2" },
    { page: 1.9 },
    { page: 501 },
    { approve: true },
    { project: "Studio", send: true },
  ]) {
    assert((await run(params)).error);
  }
  s.brief.projects.push({ ...s.brief.projects.find((p) => p.key === key), key: uuid() });
  assert((await run({ project: "Studio" })).error);
  s.settings.share = false;
  await assert.rejects(run({}));
  s.settings.share = true;
  await assert.rejects(
    voiceTool(
      "needs_attention",
      {},
      { ...h, refresh: async () => ({ ...s, settings: { ...s.settings, share: false } }) },
      true,
    ),
  );
  s.call = "";
  await assert.rejects(run({}));
  const request = liveRequest("test", "ref", true, true);
  assert(request.session.delegation.responses.tools.some((t) => t.name === "needs_attention"));
});
test("Local review shortcut never changes to a similar or ambiguous project", () => {
  const s = state();
  for (const text of [
    "What needs me?",
    "What’s still waiting for me?",
    "What needs my attention?",
    "What's outstanding?",
    "What's stale?",
    "Check my sources",
  ]) {
    assert.deepEqual(catchUpIntent(text, s, second), { project: second, attention: true });
  }
  assert.deepEqual(catchUpIntent("What needs review across my projects?", s, key), {
    project: "",
    attention: true,
  });
  assert.deepEqual(catchUpIntent("What needs my approval for studio?", s, second), {
    project: key,
    attention: true,
  });
  assert(catchUpIntent("What needs me for Studios", s, second).error);
  assert(!catchUpIntent("What needs me and approve all of it", s, key));
  s.brief.projects.push({ ...s.brief.projects.find((p) => p.key === key), key: uuid() });
  assert(catchUpIntent("What needs me in Studio?", s, second).error);
});
test("Tracker priorities find today's unfinished milestone and waiting task even if another task leads the queue", () => {
  const s = state(),
    today = s.brief.today;
  const project = (id, name, milestones, tracking) => ({
    id,
    name,
    release: "Beta",
    target: null,
    milestones,
    tracking,
  });
  const projectA = project(key, "Studio", [{ title: "Plan release", done: false, date: today }]);
  const projectB = project(second, "Site", [
    { title: "Older plan", done: true, date: "2020-03-15" },
    { title: "Next", done: false },
  ]);
  const task = (title, dueDate, stage) => ({
    id: uuid(),
    createdAt: iso(prev),
    project: "Site",
    title,
    dueDate,
    completedAt: null,
    meta: { stage, depends: [] },
  });
  s.brief = briefing(
    {
      revision: 2,
      items: [task("Work in progress", null, "doing"), task("Ask for feedback", today, "waiting")],
      projects: [
        projectA,
        projectB,
        project(paused, "Paused", [{ title: "Old date", done: false, date: "2020-03-01" }], {
          status: "paused",
        }),
      ],
    },
    [],
    { sources: [] },
    now,
  );
  const result = spokenAttention(s, "");
  assert.equal(result.openReviews, 0);
  assert.equal(result.trackerPriorities.length, 2);
  for (const p of result.trackerPriorities) {
    assert.equal(p.due, today);
    assert.equal(p.reason, "Due today");
  }
  assert.match(spokenAttention(s, key).trackerPriorities[0].next, /Plan release/);
  assert.match(spokenAttention(s, second).trackerPriorities[0].next, /Ask for feedback/);
  assert(!JSON.stringify(result).includes("Paused"));
  projectA.milestones[0].done = true;
  s.brief = briefing({ revision: 3, items: [], projects: [projectA] }, [], { sources: [] }, now);
  assert.equal(spokenAttention(s, "").trackerPriorities.length, 0);
});
test("Approved reports carry their original dates. Tracker blockers take precedence over a historical claim", () => {
  const s = state();
  const p = s.brief.projects.find((p) => p.key === key);
  p.report = { by: "Team", at: iso(prev - 30 * hour), summary: "Status", blockers: ["Needs design review"] };
  p.deadline = { date: "2020-01-01", kind: "Release", title: "Beta" };
  let row = spokenAttention(s, key).trackerPriorities[0];
  assert.equal(row.reason, "Reported blocker");
  assert.equal(row.reportDate, p.report.at);
  assert.match(row.next, /still blocks work/);
  p.blocked = "Waiting for signoff";
  row = spokenAttention(s, key).trackerPriorities[0];
  assert.equal(row.reason, "Blocked");
  assert.match(row.next, /Waiting for signoff/);
  assert.equal(row.reportDate, undefined);
  assert.equal(row.due, p.deadline.date);
  p.blocked = "";
  p.report = undefined;
  row = spokenAttention(s, key).trackerPriorities[0];
  assert.equal(row.reason, "Past due");
  assert.match(row.next, /Beta/);
});
