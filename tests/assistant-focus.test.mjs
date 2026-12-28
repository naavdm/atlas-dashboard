import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { moduleAt } from "./modules.mjs";
const { Journal } = await moduleAt("src/assistant/journal.ts");
const { briefing } = await moduleAt("src/assistant/context.ts");
const { providerConfig, context, liveRequest } = await moduleAt("src/assistant/providers.ts");
const { voiceTool } = await moduleAt("src/assistant/voice.ts");
const { deviceAction } = await moduleAt("src/assistant/companion.ts");
const { HomeTodos } = await moduleAt("src/todos.ts");
const workspace = uuid();
const base = {
  name: "Studio",
  repository: "",
  cover: null,
  color: "iris",
  release: "Beta",
  target: null,
  milestones: [],
  links: [],
};
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), "atlas-follow-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "assistant.json");
  const todos = new HomeTodos(join(root, "todos.json"), async () => ({ sources: [] }));
  const state = await todos.command({
    action: "saveProject",
    previous: null,
    expectedRevision: 0,
    requestId: uuid(),
    project: base,
  });
  const project = state.projects[0].id;
  const make = () => {
    const j = new Journal(
      root,
      async () => briefing(await todos.get(), [], { sources: [] }),
      providerConfig(workspace, false, {}),
    );
    j.tasks = () => todos;
    return j;
  };
  const j = make();
  const post = async (command, service = j, id = uuid()) =>
    service.change({ id, revision: (await service.snapshot()).revision, command });
  const draft = { type: "proposeFocus", project, name: "Studio", choice: "main" };
  const prepare = async (choice = "main") => {
    const s = await post({ ...draft, choice });
    const row = s.focusChanges.find((r) => r.state === "draft");
    return { type: "applyFocus", id: row.id, choice, project, tracker: s.brief.revision };
  };
  return { todos, j, file, make, post, project, draft, prepare };
}
const { focusIntent, asksForFocus } = await moduleAt("src/assistant/focus-request.ts");
const { requestedStanding } = await moduleAt("src/shared/project-focus.ts");
test("a named proposal is private, requires review and keeps one authoritative priority", async (t) => {
  const { post, todos, draft, make, file, prepare, project } = await setup(t);
  const before = await todos.get();
  const first = await post(draft);
  const replay = await post(draft, make());
  assert.equal(replay.focusChanges.length, 1);
  assert.equal(first.focusChanges[0].id, replay.focusChanges[0].id);
  assert.deepEqual(await todos.get(), before);
  assert.equal(replay.jobs.length + replay.lines.length, 0);
  const b = JSON.parse(await readFile(file, "utf8"));
  b.settings.share = true;
  const sent = JSON.parse(context(b, replay.brief, project));
  assert.equal(sent.focus.priority, "normal");
  assert(!JSON.stringify(sent).includes(replay.focusChanges[0].id));
  const c = await prepare();
  await assert.rejects(post({ ...draft, choice: "side" }), { status: 409 });
  await assert.rejects(post({ ...c, choice: "side" }), { status: 409 });
  const id = uuid();
  const result = await post(c, make(), id);
  assert.equal(result.focusChanges[0].state, "saved");
  assert.equal(result.brief.projects[0].priority, "high");
  assert.equal((await post(c, make(), id)).brief.revision, before.revision + 1);
  await assert.rejects(post(c), { status: 409 });
  await assert.rejects(post(draft), { status: 409 });
  const expected = structuredClone(before);
  expected.projects[0].priority = "high";
  expected.revision++;
  assert.deepEqual(await todos.get(), expected);
  assert.equal((await todos.log()).filter((r) => r.action === "Saved project").length, 2);
  await post({ type: "clear", confirm: "ERASE" });
  assert.equal((await make().snapshot()).focusChanges, undefined);
  assert.deepEqual(await todos.get(), expected);
});
test("pause skips checks, re-ranking keeps the pause and resume never grants a link", async (t) => {
  const { post, prepare, j, todos } = await setup(t);
  let s = await post(await prepare("pause"));
  assert(s.brief.projects[0].parked);
  s = await post(await prepare("side"));
  assert.equal(s.brief.projects[0].priority, "low");
  assert.equal(s.brief.projects[0].stage, "paused");
  const linked = await j.refreshChats();
  assert.equal(linked, undefined);
  s = await post(await prepare("resume"));
  assert.equal(s.brief.projects[0].parked, false);
  assert.equal(s.brief.projects[0].priority, "low");
  assert.equal(s.web, undefined);
  assert.equal(s.jobs.length, 0);
  assert.equal(s.browser, undefined);
  assert.equal((await todos.get()).projects[0].tracking.status, "active");
});
test("unrelated changes and replaced or renamed projects never redirect approval", async (t) => {
  const { draft, prepare, post, todos } = await setup(t);
  const c = await prepare("pause");
  const save = (name, expectedRevision) =>
    todos.command({
      action: "saveProject",
      project: { ...base, name },
      previous: "Studio",
      expectedRevision,
      requestId: uuid(),
    });
  let native = await save("Studio", 1);
  await assert.rejects(post(c), { status: 409 });
  native = await save("New Studio", 2);
  await assert.rejects(post({ ...c, tracker: native.revision }), { status: 409 });
  native = await todos.command({
    action: "saveProject",
    project: base,
    previous: null,
    expectedRevision: 3,
    requestId: uuid(),
  });
  await assert.rejects(post(draft), { status: 409 });
  await assert.rejects(post({ ...c, tracker: 4 }), { status: 409 });
  assert.deepEqual(await todos.get(), native);
  await post({ type: "dismissFocus", id: c.id, state: "draft" });
});
test("lost receipt recovery requires the exact recorded save and never resends", async (t) => {
  const { todos, j, post, prepare, make } = await setup(t);
  const c = await prepare();
  let sent = 0,
    request;
  const trap = {
    get: () => todos.get(),
    focusRecorded: async () => false,
    command: async (cmd) => {
      request = cmd;
      sent++;
      throw Error("uncertain");
    },
  };
  j.tasks = () => trap;
  await assert.rejects(post(c), /confirm/);
  const j2 = make(),
    check = { type: "checkFocus", id: c.id };
  assert.equal((await j2.snapshot()).focusChanges[0].state, "checking");
  await assert.rejects(post(c, j2), { status: 409 });
  await assert.rejects(post(check, j2), /confirm/);
  await todos.command(request);
  const saved = await post(check, make());
  assert.equal(saved.focusChanges[0].state, "saved");
  assert.equal(sent, 1);
  assert.equal((await todos.get()).revision, 2);
  await assert.rejects(post(check, make()), { status: 409 });
});
test("an identical priority saved separately is never accepted as a receipt", async (t) => {
  const { todos, j, post, prepare, make } = await setup(t);
  const c = await prepare();
  const trap = {
    get: () => todos.get(),
    focusRecorded: async () => false,
    command: async (cmd) => todos.command({ ...cmd, requestId: uuid() }),
  };
  j.tasks = () => trap;
  await assert.rejects(post(c), /confirm/);
  await assert.rejects(post({ type: "checkFocus", id: c.id }, make()), /confirm/);
  assert.equal((await todos.get()).projects[0].priority, "high");
});
test("paired approvals and forged project changes are refused", async (t) => {
  const { post, draft, j, todos } = await setup(t);
  const a = { id: uuid(), work: true, models: true, check() {} };
  const act = async (command) =>
    deviceAction({ owns: () => false }, j, a, true, "", {
      command,
      id: uuid(),
      revision: (await j.snapshot()).revision,
    });
  const s = await act(draft),
    id = s.focusChanges[0].id;
  for (const c of [
    { ...draft, call: uuid() },
    { type: "checkFocus", id },
    { type: "applyFocus", id, tracker: 1, project: draft.project, choice: "main" },
    { type: "dismissFocus", id, state: "draft" },
  ])
    await assert.rejects(act(c), { status: 403 });
  for (const c of [
    { ...draft, choice: "urgent" },
    { ...draft, approved: true },
    { ...draft, project: "new" },
    { ...draft, choice: "release" },
  ])
    await assert.rejects(post(c), { status: 400 });
  await assert.rejects(post({ ...draft, call: uuid() }), { status: 409 });
  assert.equal((await todos.get()).revision, 1);
});
test("typed requests require a definite project and never treat discussion as approval", async (t) => {
  const { j, project } = await setup(t);
  const { brief } = await j.snapshot();
  for (const [q, choice] of [
    ["Make Studio a main project", "main"],
    ["Please make this one of my main projects.", "main"],
    ["Make Studio a side project", "side"],
    ["Pause tracking for Studio", "pause"],
    ["Park Studio", "pause"],
  ]) {
    const parsed = focusIntent(q, brief, project);
    assert.equal(parsed.command.project, project);
    assert.equal(parsed.command.choice, choice);
  }
  assert(focusIntent("make this a main project", brief, "").error);
  assert(focusIntent("Make St a side project", brief, project).error);
  assert.equal(focusIntent("Resume my last call", brief, project), undefined);
  assert.equal(focusIntent("He said make Studio a side project", brief, project), undefined);
  assert(asksForFocus("Which are my main projects?"));
  assert(asksForFocus("Show project focus"));
});
test("live requests can draft but cannot apply changes or assume that a draft succeeded", async (t) => {
  const { j, project } = await setup(t);
  const s = await j.snapshot(),
    call = uuid();
  s.settings.share = true;
  s.call = "connected";
  const tools = liveRequest("offer", "", true, true).session.delegation.responses.tools;
  assert(tools.some((t) => t.name === "project_focus"));
  assert(!tools.some((t) => t.name === "applyFocus"));
  const writes = [];
  const hooks = {
    get: () => s,
    refresh: async () => s,
    write: async (c) => {
      writes.push(c);
      return s;
    },
  };
  const ask = (args) => voiceTool("project_focus", args, hooks, true, call);
  const args = { choice: "main", project: "Studio" };
  for (const change of [
    { project: "Stu" },
    { choice: "activate" },
    { action: "apply" },
    { project: "" },
    { owner: true },
  ])
    assert((await ask({ ...args, ...change })).error);
  assert.equal(writes.length, 0);
  assert((await ask(args)).error);
  assert.deepEqual(writes[0], { type: "proposeFocus", project, name: "Studio", choice: "main", call });
  s.focusChanges = [{ ...writes[0], priority: "normal", stage: "active", state: "draft" }];
  assert.match((await ask(args)).state, /draft only/);
  s.settings.share = false;
  await assert.rejects(ask(args));
});
test("main never downgrades urgent work and no ranking reopens a paused project", () => {
  assert.equal(requestedStanding({ priority: "urgent", stage: "active" }, "main").priority, "urgent");
  assert.equal(requestedStanding({ priority: "normal", stage: "paused" }, "main").stage, "paused");
  assert.equal(requestedStanding({ priority: "normal", stage: "released" }, "main"), undefined);
});
test("the tracker-only action cannot be posted directly as a project, task or voice command", async () => {
  const { projectCommand } = await moduleAt("src/shared/projects.ts");
  const { todoCommand } = await moduleAt("src/shared/todos.ts");
  const { command } = await moduleAt("src/assistant/contracts.ts");
  const c = {
    action: "setProjectFocus",
    projectId: uuid(),
    projectName: "Studio",
    choice: "pause",
    expectedRevision: 1,
    requestId: uuid(),
  };
  for (const shape of [todoCommand, projectCommand, command]) assert.equal(shape.safeParse(c).success, false);
});
test("an open worker or uncertain delivery prevents a project pause without sending a stop", async (t) => {
  const { focusChange } = await moduleAt("src/assistant/focus-changes.ts");
  const { post, draft, prepare } = await setup(t);
  const apply = await prepare("pause");
  const snapshot = await post({ ...draft, choice: "pause" });
  const store = { focusRecorded: async () => false, command: () => assert.fail() };
  for (const status of ["running", "queued", "uncertain", "sending", "waiting_for_approval", "stopping"]) {
    const book = {
      focusChanges: structuredClone(snapshot.focusChanges),
      jobs: [{ project: draft.project, status }],
    };
    await assert.rejects(
      focusChange(
        book,
        apply,
        snapshot.brief,
        () => assert.fail(),
        () => store,
      ),
      /open work/,
    );
    assert.equal(book.focusChanges[0].state, "draft");
    assert.equal(book.jobs[0].status, status);
  }
});
test("automatic Codex checks and browser scope exclude paused projects and resume only linked work", async (t) => {
  const { post, prepare, j, project } = await setup(t);
  const checks = [],
    scopes = [];
  const saved = await j.read();
  saved.settings.readCodex = true;
  saved.browser = [{ grant: uuid(), project }];
  const fromDisk = j.read.bind(j);
  j.read = async () => ({ ...(await fromDisk()), settings: saved.settings, browser: saved.browser });
  j.codex = { clear: () => {}, check: async (list) => checks.push([...list]), observations: () => [] };
  j.bridge = {
    scope: (links) => scopes.push(links.map((l) => l.project)),
    matches: () => false,
    list: () => [],
  };
  // Only read the synthetic bridge metadata. Keep writes on the real book.
  const original = j.read;
  const check = async () => {
    j.read = original;
    try {
      await j.refreshCodex();
      await j.browserEvent();
    } finally {
      j.read = fromDisk;
    }
  };
  await check();
  await post(await prepare("pause"));
  await check();
  await post(await prepare("main"));
  await check();
  await post(await prepare("resume"));
  await check();
  assert.deepEqual(checks, [[project], [], [], [project]]);
  assert.deepEqual(scopes, checks);
});
test("a confirmed priority change preserves tracker metadata and children, down to milestone evidence", async (t) => {
  const { todos, post, prepare, project } = await setup(t);
  const row = {
    ...base,
    id: project,
    release: "Launch",
    category: "Product",
    links: [{ label: "Prototype", url: "https://example.com/" }],
    tracking: {
      status: "blocked",
      method: "manual",
      manual: 46,
      description: "Design",
      blockers: "Need review",
      start: null,
    },
    milestones: [
      { title: "Draft", done: true },
      { title: "Ship", done: false },
    ],
  };
  await todos.command({
    action: "saveProject",
    previous: row.name,
    expectedRevision: 1,
    requestId: uuid(),
    project: row,
  });
  const before = await todos.get();
  await post(await prepare("main"));
  const after = await todos.get();
  before.revision++;
  before.projects[0].priority = "high";
  assert.deepEqual(after, before);
});
