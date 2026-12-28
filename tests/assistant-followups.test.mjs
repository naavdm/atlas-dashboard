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
  const draft = { type: "proposeTask", title: "Review new search", name: "Studio", project, dueDate: null };
  const prepare = async () => {
    const s = await post(draft);
    return { ...draft, type: "createTask", tracker: s.brief.revision, id: s.followUps[0].id };
  };
  return { make, post, todos, j, draft, prepare, file };
}
test("a private proposal survives restart and stays out of model context, Tasks and work", async (t) => {
  const { make, post, todos, j, draft, file } = await setup(t);
  assert.equal((await j.snapshot()).followUps, undefined);
  await post(draft);
  const s = await post({ ...draft, title: "REVIEW   new search" }, make());
  assert.equal(s.followUps.length, 1);
  assert.equal(s.lines.length + s.jobs.length, 0);
  const b = JSON.parse(await readFile(file, "utf8"));
  b.settings.share = true;
  assert(!context(b, s.brief, draft.project).includes(draft.title));
  assert.equal((await todos.get()).items.length, 0);
  await assert.rejects(post({ ...draft, dueDate: "2030-01-02" }), { status: 409 });
  for (const change of [
    { dueDate: "2030-02-31" },
    { title: "<analysis>private" },
    { title: "api_key=TESTTESTTEST" },
    { title: "Line\nbreak" },
    { title: "a".repeat(161) },
    { extra: true },
  ]) {
    await assert.rejects(post({ ...draft, ...change }), { status: 400 });
  }
  await post({ type: "dismissTask", id: s.followUps[0].id, state: "draft" });
  assert.equal((await make().snapshot()).followUps.length, 0);
});
test("one owner approval, double click and retry produce one audited native task", async (t) => {
  const { prepare, j, todos, post, make } = await setup(t);
  const command = { ...(await prepare()), title: "Review on a phone", dueDate: "2030-09-11" };
  const req = { command, id: uuid(), revision: 1 };
  await Promise.all([j.change(req), j.change(req)]);
  await make().change(req);
  await assert.rejects(post(command), { status: 409 });
  const state = await todos.read();
  assert.equal(state.items.length, 1);
  const [item] = state.items;
  assert.equal(item.id, command.id);
  assert.equal(item.project, "Studio");
  assert.equal(item.title, command.title);
  assert.equal(item.dueDate, command.dueDate);
  assert.equal(state.audit.filter((a) => a.action === "create" && a.requestId === req.id).length, 1);
  assert.equal((await j.snapshot()).followUps[0].state, "saved");
  await post({ type: "clear", confirm: "ERASE" });
  assert.equal((await make().snapshot()).followUps, undefined);
  assert.equal((await todos.get()).items.length, 1);
});
test("two different approvals racing to create one follow-up cannot change its destination", async (t) => {
  const { prepare, j, todos } = await setup(t);
  const command = await prepare();
  const results = await Promise.allSettled(
    [command, { ...command, project: "", name: "" }].map((c) =>
      j.change({ id: uuid(), revision: 1, command: c }),
    ),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const s = await j.snapshot();
  const list = await todos.get();
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].project, s.followUps[0].name);
});
test("tracker revision, exact project and active status are enforced at approval", async (t) => {
  const { prepare, j, todos, post, draft } = await setup(t);
  const c = await prepare();
  for (const edit of [{ name: "Other" }, { project: "" }, { project: uuid() }, { tracker: 0 }]) {
    await assert.rejects(post({ ...c, ...edit }), { status: 409 });
  }
  const renamed = await todos.command({
    action: "saveProject",
    previous: "Studio",
    expectedRevision: c.tracker,
    requestId: uuid(),
    project: { ...base, id: draft.project, name: "Other" },
  });
  await assert.rejects(post({ ...c, tracker: renamed.revision }), { status: 409 });
  const original = j.source;
  j.source = async () => {
    const b = await original();
    b.projects[0].parked = true;
    return b;
  };
  await assert.rejects(post({ ...draft, name: "Other" }), { status: 409 });
  await assert.rejects(post({ ...c, name: "Other", tracker: renamed.revision }), { status: 409 });
  assert.equal((await todos.get()).items.length, 0);
  const inbox = await post({ ...c, name: "", project: "", tracker: renamed.revision });
  assert.equal(inbox.followUps[0].state, "saved");
  assert.equal((await todos.get()).items[0].project, "");
});
test("open task duplicate detection runs before the native write", async (t) => {
  const { prepare, todos, post } = await setup(t);
  const c = await prepare();
  const latest = await todos.command({
    action: "create",
    id: uuid(),
    requestId: uuid(),
    expectedRevision: c.tracker,
    title: c.title.toUpperCase(),
    project: "Studio",
    dueDate: "2030-01-02",
  });
  await assert.rejects(post(c), { status: 409 });
  await assert.rejects(post({ ...c, tracker: latest.revision }), /open task/);
  assert.equal((await todos.get()).items.length, 1);
});
test("a lost acknowledgement is verified even when native creation throws after commit", async (t) => {
  const { prepare, todos, j, post } = await setup(t);
  const c = await prepare();
  const store = {
    get: () => todos.get(),
    command: async (x) => {
      await todos.command(x);
      throw Error("transport lost");
    },
  };
  j.tasks = () => store;
  assert.equal((await post(c)).followUps[0].state, "saved");
  assert.equal((await todos.get()).items.length, 1);
});
test("after a crash only a read of the original identifier and payload can verify delivery", async (t) => {
  const { prepare, todos, j, make, post, file } = await setup(t);
  const c = await prepare();
  let requested;
  const trap = {
    get: () => todos.get(),
    command: async (x) => {
      requested = x;
      assert.equal(JSON.parse(await readFile(file, "utf8")).followUps[0].state, "checking");
      throw Error("interrupted");
    },
  };
  j.tasks = () => trap;
  await assert.rejects(post(c), /unconfirmed/);
  assert(requested);
  const restarted = make();
  assert.equal((await restarted.snapshot()).followUps[0].state, "checking");
  await assert.rejects(post(c, restarted), { status: 409 });
  const check = { type: "checkTask", id: c.id };
  await assert.rejects(post(check, restarted), /unconfirmed/);
  assert.equal((await todos.get()).items.length, 0);
  const other = await todos.command({ ...requested, title: "Different operation" });
  await assert.rejects(post(check, restarted), /unconfirmed/);
  await todos.command({ ...requested, action: "edit", requestId: uuid(), expectedRevision: other.revision });
  const s = await post(check, restarted);
  assert.equal(s.followUps[0].state, "saved");
  assert.equal((await todos.get()).items.length, 1);
  await post({ type: "dismissTask", id: c.id, state: "saved" }, restarted);
  assert.equal((await todos.get()).items.length, 1);
});
test("paired devices can capture but cannot approve, alter receipts or check another call", async (t) => {
  const { draft, j, todos } = await setup(t);
  const a = { id: uuid(), work: true, models: true, check() {} };
  const act = async (command) =>
    deviceAction({ owns: () => false }, j, a, true, "", {
      command,
      id: uuid(),
      revision: (await j.snapshot()).revision,
    });
  const s = await act(draft);
  const id = s.followUps[0].id;
  for (const c of [
    { ...draft, call: uuid() },
    { ...draft, type: "createTask", id, tracker: 1 },
    { type: "dismissTask", id, state: "draft" },
    { type: "checkTask", id },
  ]) {
    await assert.rejects(act(c), { status: 403 });
  }
  await assert.rejects(j.change({ id: uuid(), revision: 1, command: { ...draft, call: uuid() } }), {
    status: 409,
  });
  assert.equal((await todos.get()).items.length, 0);
});
test("the spoken tool requires sharing, an exact active project and a verified draft", async (t) => {
  const { j } = await setup(t);
  const s = await j.snapshot();
  s.call = "connected";
  s.settings.share = true;
  const offered = liveRequest("offer", "", true, true).session.delegation.responses.tools;
  assert(offered.some((x) => x.name === "follow_up"));
  assert(!offered.some((x) => ["createTask", "checkTask", "dismissTask"].includes(x.name)));
  assert.equal(liveRequest("offer", "", true, false).session.delegation, undefined);
  const writes = [];
  const ask = (a) =>
    voiceTool(
      "follow_up",
      a,
      {
        get: () => s,
        refresh: async () => s,
        stage: () => assert.fail(),
        write: async (c) => {
          writes.push(c);
          return s;
        },
      },
      true,
      uuid(),
    );
  const c = { project: "Studio", title: "Test phone layout" };
  for (const edit of [
    { project: "" },
    { project: "stu" },
    { dueDate: "tomorrow" },
    { dueDate: "2031-02-29" },
    { action: "create" },
  ])
    assert((await ask({ ...c, ...edit })).error);
  s.brief.projects.push({ ...s.brief.projects[0], key: uuid() });
  assert((await ask(c)).error);
  assert.equal(writes.length, 0);
  assert.match((await ask({ title: c.title })).error, /unconfirmed/);
  assert.equal(writes[0].project, "");
  s.settings.share = false;
  await assert.rejects(ask(c));
  assert.equal(writes.length, 1);
});
