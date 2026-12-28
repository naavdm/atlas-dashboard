import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";
const { todoistStampFor, reviewTodoistTask, todoistURL } = await moduleAt(
  "src/integrations/todoist-review.ts",
);
const { todoistReviewReply } = await moduleAt("src/shared/todoist-review.ts");
const provider = {
  id: "6XGgmFVcrG5RRjVr",
  content: "Release candidate",
  priority: 3,
  description: "provider-private",
  url: "https://other.invalid/private?user=q",
  parent_id: null,
  section_id: null,
  project_id: "6XGgm6PHrGgMpCFX",
  user_id: "1234567",
  responsible_uid: null,
  due: null,
  is_deleted: false,
  checked: false,
  completed_at: null,
  updated_at: "2026-02-20T12:15:00Z",
};
const project = {
  id: provider.project_id,
  name: "Aurora",
  is_shared: false,
  is_deleted: false,
  is_archived: false,
};
const safeURL = "https://app.todoist.com/app/task/" + provider.id;
async function setup(t, reviewClosed = true, original = provider) {
  const w = await isolated(t);
  const { send } = w;
  const cfg = {
    id: randomUUID(),
    source: "todoist",
    label: "Work account",
    target: "",
    minutes: 0,
    enabled: true,
    reviewClosed,
  };
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const tick = (ms = 5000) => (now += ms);
  const transport = {
    active: [original],
    project: [project],
    closed: [],
    token: "mock-only-access",
    taskHook: null,
    historyHook: null,
  };
  const requests = [];
  const unexpected = [];
  t.mock.method(globalThis, "fetch", async (raw, options) => {
    const u = new URL(raw);
    requests.push(u.pathname);
    try {
      assert.equal(u.origin, "https://api.todoist.com");
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "error");
      assert.equal(options.body, undefined);
      assert.equal(options.headers.Authorization, "Bearer " + transport.token);
      assert(!u.href.includes("private") && !u.href.includes("Release"));
      assert([...u.searchParams.keys()].every((k) => ["since", "until", "limit", "cursor"].includes(k)));
      if (u.pathname === "/api/v1/projects")
        return Response.json({ results: transport.project, next_cursor: null });
      if (u.pathname === "/api/v1/tasks") {
        if (transport.taskHook) return await transport.taskHook();
        return Response.json({ results: transport.active, next_cursor: null });
      }
      if (u.pathname === "/api/v1/tasks/completed/by_completion_date") {
        if (transport.historyHook) return await transport.historyHook();
        return Response.json({ items: transport.closed, next_cursor: null });
      }
      assert.fail("Unexpected path");
    } catch (e) {
      unexpected.push(e);
      throw e;
    }
  });
  t.after(() => assert.equal(unexpected.length, 0, String(unexpected[0] ?? "")));
  const link = async (config = cfg) =>
    send("connections", { action: "connect", config, token: transport.token });
  const first = (await link()).sources[0];
  assert.equal(first.error, null);
  const remote = first.data.items[0];
  const id = randomUUID();
  const change = (expectedRevision, op, status = 200) =>
    send("todos", { expectedRevision, id, requestId: randomUUID(), ...op }, status);
  const external = { key: "todoist:" + remote.key, kind: "todoist" };
  const created = await change(0, {
    action: "create",
    title: "Local release",
    project: "Local",
    dueDate: null,
    external,
  });
  const read = async (request = {}, status = 200) =>
    send(
      "todoist-review",
      { expectedRevision: 2, task: id, source: cfg.id, action: "review", ...request },
      status,
    );
  const done = async () => change(1, { action: "complete", done: true });
  const finish = (overrides = {}) => {
    const at = new Date(now - 1000).toISOString();
    transport.active = [];
    transport.closed = [{ ...original, checked: true, completed_at: at, updated_at: at, ...overrides }];
    return at;
  };
  return {
    ...w,
    cfg,
    link,
    read,
    done,
    finish,
    tick,
    transport,
    requests,
    change,
    created,
    first,
    external,
    id,
  };
}

test("A Home completion stays local. A reviewed task uses a canonical link and only explicit provider evidence counts", async (t) => {
  const { first, cfg, read, done, finish, requests, send, tick, created } = await setup(t);
  const local = created.items[0];
  assert.equal(local.todoistOrigin.sourceId, cfg.id);
  assert.equal(local.todoistOrigin.state, "ready");
  assert.doesNotMatch(JSON.stringify(local), /provider-private|other.invalid|1234567|mock-only-access|6XGgm/);
  assert.equal(first.data.items[0].url, safeURL);
  const before = requests.length;
  const completed = await done();
  assert.equal(requests.length, before);
  tick();
  const result = await read();
  assert.equal(result.status, "open");
  assert.equal(result.title, provider.content);
  assert.equal(result.project, project.name);
  assert.equal(result.url, safeURL);
  assert.deepEqual(requests.slice(before), [
    "/api/v1/projects",
    "/api/v1/tasks",
    "/api/v1/tasks/completed/by_completion_date",
  ]);
  await read({}, 429);
  assert.equal(requests.length, before + 3);
  assert.deepEqual(await send("todos"), completed);
  tick();
  const at = finish();
  const verified = await read({ action: "check" });
  assert.equal(verified.status, "completed");
  assert.equal(verified.completedAt, at);
  assert(!("url" in verified));
  assert.deepEqual(await send("todos"), completed);
  assert.doesNotMatch(JSON.stringify(verified), /mock-only-access|provider-private|1234567|6XGgm/);
});

test("The completion check honors the existing opt-in and does not infer a remote completion from absence", async (t) => {
  const { read, done, finish, requests, send, tick, cfg } = await setup(t, false);
  await done();
  tick();
  assert.equal((await read()).status, "open");
  tick();
  await read({ action: "check" }, 409);
  tick();
  finish();
  assert.equal((await read()).status, "historyOff");
  assert(!requests.some((r) => r.endsWith("by_completion_date")));
  tick();
  await send("connections", { action: "edit", config: { ...cfg, reviewClosed: true } });
  tick();
  assert.equal((await read({ action: "check" })).status, "completed");
});

test("Moved, reassigned, recurring, shared, invalid, duplicated or changed tasks cannot produce a handoff", async (t) => {
  const { read, done, finish, transport, tick } = await setup(t);
  await done();
  for (const [patch, status] of [
    [{ user_id: "5" }, "account"],
    [{ project_id: "new" }, "moved"],
    [{ section_id: "x" }, "moved"],
    [{ parent_id: "123" }, "moved"],
    [{ responsible_uid: "222" }, "shared"],
    [{ content: "Renamed" }, "changed"],
    [{ priority: 1 }, "changed"],
    [{ updated_at: "2026-04-04T08:30:00Z" }, "changed"],
    [{ due: { date: "2026-02-24", is_recurring: true } }, "recurring"],
    [{ due: { date: "2026-02-24" } }, "incomplete"],
    [{ checked: true }, "incomplete"],
    [{ is_deleted: true }, "incomplete"],
    [{ is_deleted: null }, "incomplete"],
    [{ content: "long".repeat(90) }, "incomplete"],
    [{ updated_at: null }, "incomplete"],
  ]) {
    transport.active = [{ ...provider, ...patch }];
    tick();
    const result = await read();
    assert.equal(result.status, status, JSON.stringify(patch));
    assert(!("url" in result));
  }
  transport.active = [provider, provider];
  tick();
  assert.equal((await read()).status, "incomplete");
  transport.active = [provider, { ...provider, id: "child", parent_id: provider.id }];
  tick();
  assert.equal((await read()).status, "children");
  transport.active = [provider];
  transport.project = [{ ...project, is_shared: true }];
  tick();
  assert.equal((await read()).status, "shared");
  transport.project = [project];
  tick();
  finish({ project_id: "another" });
  assert.equal((await read()).status, "moved");
  tick();
  finish({ content: "Renamed" });
  assert.equal((await read()).status, "changed");
  tick();
  finish({ user_id: "111" });
  assert.equal((await read()).status, "account");
  tick();
  finish({ checked: false });
  assert.equal((await read()).status, "incomplete");
  tick();
  finish({ is_deleted: true });
  assert.equal((await read()).status, "unverified");
  tick();
  finish({ completed_at: "2020-01-01T00:00:00Z" });
  assert.equal((await read()).status, "unverified");
  tick();
  finish({ due: { is_recurring: true } });
  assert.equal((await read()).status, "unverified");
  tick();
  finish();
  transport.closed.push({ ...transport.closed[0] });
  assert.equal((await read()).status, "incomplete");
  tick();
  finish();
  transport.historyHook = () => Response.json({ error: "private" }, { status: 500 });
  assert.equal((await read()).status, "unverified");
});

test("Task checks fail closed on wrong local revision, preview, pause, disconnected source and foreign workspace", async (t) => {
  const { read, done, requests, send, tick, cfg, id } = await setup(t);
  const n = requests.length;
  tick();
  await read({ expectedRevision: 1 }, 409);
  await done();
  for (const patch of [{ expectedRevision: 1 }, { connectionRevision: randomUUID() }, { source: randomUUID() }, { task: randomUUID() }]) {
    tick();
    await read(patch, 409);
  }
  for (const patch of [
    { action: "complete" },
    { url: safeURL },
    { token: "fixture" },
    { body: "payload" },
    { source: "invalid" },
    { providerId: provider.id },
  ]) {
    tick();
    await read(patch, 400);
  }
  await send(
    "/api/workspace/atlas/owner/todoist-review/" + randomUUID(),
    { action: "review", source: cfg.id, task: id, expectedRevision: 2 },
    404,
  );
  const prior = process.env.ATLAS_PREVIEW;
  try {
    process.env.ATLAS_PREVIEW = "1";
    tick();
    await read({}, 403);
  } finally {
    if (prior === undefined) delete process.env.ATLAS_PREVIEW;
    else process.env.ATLAS_PREVIEW = prior;
  }
  await send("connections", { action: "edit", config: { ...cfg, enabled: false } });
  tick();
  await read({}, 409);
  await send("connections", { action: "remove", id: cfg.id });
  tick();
  await read({}, 409);
  assert.equal(requests.length, n);
});

test("Review rejects stale in-flight local or source changes and coalesces no write operations", async (t) => {
  const { read, done, send, change, tick, cfg, transport } = await setup(t);
  await done();
  async function hold(mutate, revision = 2) {
    tick();
    let release;
    const entered = new Promise((resolve) => {
      transport.taskHook = () =>
        new Promise((r) => {
          release = () => r(Response.json({ results: [provider] }));
          resolve();
        });
    });
    const pending = read({ expectedRevision: revision }, 409);
    await entered;
    await read({ expectedRevision: revision }, 429);
    await mutate();
    release();
    await pending;
    transport.taskHook = null;
  }
  await hold(() => change(2, { action: "complete", done: false }));
  await change(3, { action: "complete", done: true });
  await hold(() => send("connections", { action: "edit", config: { ...cfg, label: "Replaced" } }), 4);
  await hold(() => send("connections", { action: "remove", id: cfg.id }), 4);
  assert((await send("todos")).items[0].completedAt);
});

test("Provider errors and authorization changes preserve the local completion and never reuse stale cached matches", async (t) => {
  const { read, done, send, tick, cfg, transport, requests, link, restart } = await setup(t);
  const local = await done();
  tick();
  assert.equal((await read()).status, "open");
  transport.taskHook = () => Response.json({ error: "private-response" }, { status: 503 });
  tick();
  const failed = await read({}, 409);
  assert.doesNotMatch(JSON.stringify(failed), /private-response|mock-only/);
  transport.taskHook = () =>
    Response.json({ error: "private-response" }, { status: 429, headers: { "Retry-After": "120" } });
  tick();
  await read({}, 429);
  const n = requests.length;
  tick();
  await read({}, 429);
  assert.equal(requests.length, n);
  transport.taskHook = () => Response.json({ error: "private-response" }, { status: 401 });
  tick(121000);
  await read({}, 409);
  await restart();
  tick();
  await read({}, 409);
  transport.taskHook = null;
  transport.active = [{ ...provider, user_id: "7777" }];
  await link(cfg);
  tick();
  assert.equal((await read()).status, "account");
  transport.active = [provider];
  tick();
  assert.equal((await read()).status, "open");
  assert.deepEqual(await send("todos"), local);
});

test("Old or incomplete copies stay usable locally without automatically acquiring a new handoff", async (t) => {
  const { read, done, requests, send, tick, transport } = await setup(t, true, {
    id: provider.id,
    content: provider.content,
  });
  const n = requests.length;
  const local = await done();
  assert(!local.items[0].todoistOrigin);
  transport.active = [provider];
  tick();
  await read({}, 409);
  assert.equal(requests.length, n);
  assert((await send("todos")).items[0].completedAt);
});

test("Only validated IDs generate canonical Todoist links and the selected ID must map back to the copy", async (t) => {
  const { first, created } = await setup(t);
  const source = structuredClone(first),
    task = created.items[0];
  for (const invalid of ["../tasks", "tmp-AAA", "path?a=1", "q/close", "1#secret", "a\n", "💡", undefined, 0])
    assert.equal(todoistURL(invalid), null);
  for (const url of [
    "https://example.invalid",
    safeURL + "/close",
    safeURL + "?token=forbidden",
    "https://app.todoist.com/app/task/Other",
  ]) {
    source.data.items[0].url = url;
    const result = reviewTodoistTask(task, source, source.updated);
    assert.notEqual(result.status, "open");
    assert(
      !todoistReviewReply.safeParse({
        status: "open",
        title: "task",
        project: "none",
        url: url + "?q=1",
        checked: source.updated,
      }).success,
    );
  }
  const origin = todoistStampFor({ ...provider, id: "tmp-danger" }, { project });
  assert.equal(origin, undefined);
});

test("A malformed Todoist cursor, partial view or provider clock anomaly cannot enable a link", async (t) => {
  const { done, read, tick, transport } = await setup(t);
  await done();
  transport.taskHook = () => Response.json({ results: [provider], next_cursor: { malformed: true } });
  tick();
  await read({}, 409);
  transport.taskHook = () => Response.json({ results: [provider], next_cursor: "repeated-page" });
  tick();
  await read({}, 409);
  let page = 0;
  transport.taskHook = () =>
    Response.json({ results: page ? [] : [provider], next_cursor: "page-" + ++page });
  tick();
  assert.equal((await read()).status, "incomplete");
  transport.taskHook = null;
  transport.active = [{ ...provider, updated_at: "2200-02-01T10:00:00Z" }];
  tick();
  assert.equal((await read()).status, "incomplete");
});

test("Bulk copies are pinned at import, repeating copies stay local, and callers cannot invent an origin", async (t) => {
  const { first, cfg, read, done, send, tick, created, external, change } = await setup(t);
  await send(
    "todos",
    {
      action: "create",
      expectedRevision: 1,
      id: randomUUID(),
      requestId: randomUUID(),
      title: "Fake",
      project: "",
      dueDate: null,
      todoistOrigin: created.items[0].todoistOrigin,
    },
    400,
  );
  const local = (await done()).items[0];
  const removed = await change(2, { action: "remove" });
  const id = randomUUID();
  const collected = await send("todos", {
    action: "collect",
    expectedRevision: removed.revision,
    requestId: randomUUID(),
    items: [{ id, title: "Another local label", external, description: "", project: "", dueDate: null }],
  });
  assert.deepEqual(collected.items[0].todoistOrigin, local.todoistOrigin);
  const updated = await send("todos", {
    id,
    action: "edit",
    expectedRevision: collected.revision,
    requestId: randomUUID(),
    title: "Repeat here",
    project: "",
    dueDate: "2027-01-03",
    repeat: { unit: "day", every: 1 },
  });
  assert(!updated.items[0].todoistOrigin);
  const completed = await send("todos", {
    id,
    action: "complete",
    expectedRevision: updated.revision,
    requestId: randomUUID(),
    done: true,
  });
  assert(completed.items.every((row) => !row.todoistOrigin));
  tick();
  await read({ task: id, expectedRevision: completed.revision }, 409);
});
