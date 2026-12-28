import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { moduleAt } from "./modules.mjs";
const { taskMeta } = await moduleAt("src/shared/todos.ts");
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { VoiceLease } = await moduleAt("src/assistant/lease.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const day = "2028-04-04",
  at = (v) => Date.parse(day + "T" + v + ":00Z"),
  now = at("08:50");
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
const { taskSearch, spokenPage, taskSearchIntent } = await moduleAt("src/assistant/project-tasks.ts");
const { taskLookup } = await moduleAt("src/assistant/task-lookup.ts");
const { liveRequest } = await moduleAt("src/assistant/providers.ts");
const scope = { project: studio, name: "Studio", zone: "UTC" };
const data = (...items) => ({ revision: 11, projects, items });
const request = (args = {}) => taskSearch.parse({ ...scope, ...args });
const search = (rows, args = {}) => taskLookup(rows, request(args), now);
const depends = (title, ...items) => task(title, { depends: items.map((r) => r.id) });
const list = [
  { key: studio, name: "Studio", parked: false },
  { key: paused, name: "Paused", parked: true },
];
test("project search reaches a blocked task beyond the brief and ranks the first unfinished prerequisite", () => {
  const a = task("Normal"),
    b = task("Sign off icons", {
      priority: "urgent",
      description: "Internal only",
      checklist: [{ title: "Private step", done: false }],
    }),
    c = depends("Check icons", a, b);
  const d = depends("Ship final beta", c),
    done = task("Old decision", {}, { completedAt: new Date(now).toISOString() });
  d.meta.depends.push(done.id);
  const rows = data(...Array.from({ length: 9 }, (_, i) => task("Other " + i)), d, c, b, a, done);
  const before = JSON.stringify(rows);
  const page = search(rows, { query: "BETA ship", group: "all" });
  assert.equal(page.total, 1);
  assert.equal(page.counts.all, 14);
  assert.equal(page.counts.blocked, 2);
  assert.equal(page.rows[0].unresolved, 1);
  assert.deepEqual(page.rows[0].path, ["Check icons", "Sign off icons"]);
  assert.equal(page.rows[0].first.id, b.id);
  const voice = JSON.stringify(spokenPage(page));
  for (const hidden of [b.id, a.id, c.id, d.id, studio, "Internal only", "Private step", "Old decision"])
    assert(!voice.includes(hidden));
  assert(!JSON.stringify(page).includes("Private step"));
  assert.equal(before, JSON.stringify(rows));
});
test("waits, unknown links and cross-project branches never leak data or invent an available first step", () => {
  const hidden = task("Other project private title", {}, { project: "Paused" }),
    secure = task("password=fixture-private"),
    waiting = task("Waiting for review", { stage: "waiting" });
  const last = depends("Build", hidden, secure, waiting);
  last.meta.depends.push(uuid());
  const rows = data(last, waiting, hidden, secure);
  const page = search(rows, { query: "Build" });
  assert.equal(page.rows[0].outside, 1);
  assert.equal(page.rows[0].missing, 1);
  assert.equal(page.rows[0].first, undefined);
  assert(page.rows[0].uncertain);
  assert(!JSON.stringify(page).includes(hidden.title));
  assert(!JSON.stringify(search(rows)).includes("fixture-private"));
  assert.equal(search(rows, { query: "fixture-private" }).total, 0);
  assert.equal(search(rows, { query: "Waiting" }).rows[0].waiting, true);
  assert.equal(page.counts.all, 3);
});
test("deep dependency chains, loops and repeated branches stay bounded", () => {
  const root = task("First"),
    rows = [root];
  for (let i = 1; i < 1250; i++)
    rows.push(depends("Number " + i, rows.at(-1), ...(i > 2 ? [rows[i - 2]] : [])));
  const output = search(data(...rows), { query: "Number 1249" });
  assert.equal(output.rows[0].first.title, "First");
  assert.equal(output.rows[0].path.length, 4);
  root.meta.depends.push(rows.at(-1).id);
  assert(search(data(...rows), { query: "Number 1249" }).rows[0].uncertain);
});
test("device days, completed entries, paused work, project holds and stale pages use the native tracker", () => {
  const rows = data(...Array.from({ length: 9 }, (_, i) => task("Issue " + i)));
  const first = search(rows);
  assert.equal(first.rows.length, 4);
  assert(first.more);
  const second = search(rows, { revision: 11, page: 2 });
  assert(!second.rows.some((r) => first.rows.some((other) => other.id === r.id)));
  assert.throws(() => search(rows, { revision: 10, page: 2 }), { status: 409 });
  assert.throws(() => search(rows, { name: "Renamed" }), { status: 409 });
  assert.throws(() => search(rows, { zone: "Nonexistent/City" }), { status: 400 });
  assert.throws(() => search(rows, { project: paused, name: "Paused" }), { status: 409 });
  assert.throws(
    () => search({ ...rows, projects: [...projects, { ...projects[0], id: uuid(), name: "STUDIO" }] }),
    { status: 409 },
  );
  const blocked = { ...rows, projects: [{ ...projects[0], tracking: { status: "blocked" } }] };
  assert.match(search(blocked).caution, /blocker/);
  rows.items[1].completedAt = new Date(now).toISOString();
  assert.equal(search(rows, { group: "done" }).total, 1);
  assert.equal(search(rows, { group: "overdue" }).total, 0);
  rows.items[0].dueDate = "2028-04-03";
  assert.equal(search(rows, { group: "overdue" }).total, 1);
  assert.equal(search(rows, { group: "overdue", zone: "Pacific/Honolulu" }).total, 0);
});
test("typed requests stay local and never silently search a different project", () => {
  const ask = (q) => taskSearchIntent(q, list, studio);
  assert.equal(ask("List overdue tasks for Studio").filter.group, "overdue");
  assert.equal(ask("What’s blocking Studio?").filter.group, "blocked");
  assert.equal(ask("What’s blocking Ship beta in Studio?").filter.query, "Ship beta");
  assert.equal(ask('Find task "Design for print"').filter.query, "Design for print");
  assert(ask("Find task Beta in other").error);
  assert(ask("Show completed tasks for Paused").error);
  assert.equal(ask("Can you save this decision?"), undefined);
  assert.equal(ask("Show project focus"), undefined);
  assert.equal(ask("What’s blocking us right now?"), undefined);
});
test("speech respects opt-in, pagination, call privacy and project disambiguation", async () => {
  const enabled = (flag) =>
    liveRequest("offer", "local", true, true, false, false, flag).session.delegation.responses.tools.some(
      (t) => t.name === "project_tasks",
    );
  assert(!enabled(false));
  assert(enabled(true));
  const s = {
    settings: { share: true, shareTasks: false },
    call: "connected",
    brief: { projects: list.slice() },
  };
  const reads = [],
    panels = [],
    id = uuid();
  const rows = data(...Array.from({ length: 6 }, (_, i) => task("Step " + i)));
  const h = {
    get: () => s,
    refresh: async () => s,
    projectTasks: async (q) => {
      reads.push(q);
      return search(rows, q);
    },
    hours: { zone: "UTC" },
    taskPage: {},
    stage() {},
    displayTasks: (r) => panels.push(r),
  };
  const ask = (args, drive = true) => voiceTool("project_tasks", args, h, drive, id);
  const project = "studio";
  assert((await ask({ project })).error);
  s.settings.shareTasks = true;
  for (const args of [
    {},
    { project: "Paused" },
    { project, page: 3 },
    { project, zone: "UTC" },
    { project, edit: true },
    { project, page: -1 },
    { project, group: "hidden" },
  ])
    assert((await ask(args)).error);
  assert.equal(reads.length, 0);
  assert((await ask({ project })).more);
  assert.equal(panels.length, 0);
  assert((await ask({ project, query: "other", page: 2 })).error);
  assert.equal((await ask({ project, page: 2 }, false)).rows.length, 2);
  assert.equal(reads[1].revision, 11);
  assert.equal(panels.length, 1);
  s.brief.projects.push({ ...list[0], key: uuid() });
  assert((await ask({ project })).error);
  s.brief.projects.pop();
  h.projectTasks = async (q) => {
    s.settings.shareTasks = false;
    return search(rows, q);
  };
  await assert.rejects(ask({ project }, false));
  assert.equal(panels.length, 1);
});
test("host, paired and live scopes check permission and workspace again before returning results", async () => {
  const j = Object.create(Journal.prototype),
    id = uuid(),
    settings = { share: false, shareTasks: false };
  const store = { get: async () => data(task("First")) };
  j.read = async () => ({ settings });
  j.tasks = () => store;
  j.lease = { canReadTasks: (key) => key === id };
  const a = { models: false, check() {} };
  const paired = () => deviceAction({}, j, a, true, "/project-tasks", request());
  assert.equal((await j.projectTasks(request(), "host")).total, 1);
  await assert.rejects(paired(), { status: 403 });
  a.models = true;
  await assert.rejects(paired(), { status: 403 });
  settings.share = settings.shareTasks = true;
  assert.equal((await paired()).total, 1);
  await assert.rejects(j.projectTasks(request(), "call", uuid()), { status: 403 });
  assert.equal((await j.projectTasks(request(), "call", id)).total, 1);
  store.get = async () => {
    settings.shareTasks = false;
    return data(task("Revoked"));
  };
  await assert.rejects(paired(), { status: 403 });
  settings.shareTasks = true;
  store.get = async () => {
    a.check = () => {
      throw Error("removed");
    };
    return data(task("Revoked"));
  };
  await assert.rejects(paired(), /removed/);
  store.get = async () => {
    j.tasks = () => ({});
    return data(task("Wrong"));
  };
  await assert.rejects(j.projectTasks(request(), "host"), { status: 409 });
});
test("an active voice lease is required and the task grant cannot be added retroactively", async (t) => {
  let clock = now;
  const root = await mkdtemp(join(tmpdir(), "task-lease-"));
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
    await lease.start(id, "v=0 offer", "notes", true, 5, false, false, undefined, undefined, grant);
    assert.equal(lease.canReadTasks(id), grant);
    assert(!lease.canReadTasks(uuid()));
    assert(!lease.canSearch(id));
    clock += 25001;
    assert(!lease.canReadTasks(id));
    await lease.stop(id);
    assert(!lease.canReadTasks(id));
  }
});

test("agent cautions come from the latest accepted report in this project", () => {
  const base = data(task("Ship"));
  const report = {
    state: "accepted",
    project: "Studio",
    blockers: ["Unpublished details"],
    agent: "Builder",
    observedAt: "2028-04-04T10:00:00Z",
    percent: 25,
    approved: 25,
  };
  const page = (...reports) => search({ ...base, reports });
  assert.equal(page({ ...report, project: "Other" }, { ...report, state: "pending" }).caution, "");
  assert.match(page(report).caution, /approved report/);
  assert(!JSON.stringify(page(report)).includes("Unpublished details"));
  assert.equal(page({ ...report, observedAt: "2028-04-04T12:00:00Z", blockers: [] }, report).caution, "");
});
