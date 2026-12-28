import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";

const make = (source = "todoist") => ({
  source,
  label: source,
  target: source === "github" ? "test/test" : "",
  id: randomUUID(),
  enabled: true,
  minutes: 0,
});
test("Todoist closure is opt-in. Time, identity, status, reopening and freshness are verified server-side", async (t) => {
  const { send } = await isolated(t);
  const c = make();
  let time = Date.now(),
    open = true,
    checks = 0;
  t.mock.method(Date, "now", () => time);
  t.mock.method(globalThis, "fetch", async (url, params) => {
    const u = new URL(url);
    assert.equal(params.method, "GET");
    assert.equal(u.host, "api.todoist.com");
    if (u.pathname.endsWith("/projects")) return Response.json({ results: [] });
    if (u.pathname.endsWith("/tasks"))
      return Response.json({ results: open ? [{ id: "one", content: "Review draft" }] : [] });
    assert(u.pathname.endsWith("/by_completion_date"));
    checks++;
    const completed_at = new Date(time - 1000).toISOString();
    const item = { id: "one", completed_at, description: "private text" };
    return Response.json({
      items: u.searchParams.has("cursor")
        ? [item]
        : [
            { ...item, id: "a", is_deleted: true },
            { ...item, id: "b", due: { is_recurring: true } },
            { ...item, id: "c", completed_at: new Date(time + 10000).toISOString() },
          ],
      next_cursor: u.searchParams.has("cursor") ? null : "second page",
    });
  });
  const a = async (command) => (await send("connections", command)).sources[0];
  const initial = await a({ action: "connect", config: c, token: "test-access-token" });
  assert.equal(checks, 0);
  const task = initial.data.items[0];
  const id = randomUUID();
  const post = (expectedRevision, op, status = 200) =>
    send("todos", { expectedRevision, id, requestId: randomUUID(), ...op }, status);
  await post(0, {
    action: "create",
    title: "User title",
    project: "",
    dueDate: null,
    external: { key: "todoist:" + task.key, kind: "todoist" },
  });
  time += 60000;
  assert.deepEqual((await a({ action: "edit", config: { ...c, reviewClosed: true } })).data.completions, []);
  open = false;
  time += 60000;
  const closed = await a({ action: "refresh", id: c.id, force: true });
  assert.equal(checks, 4);
  assert.equal(closed.data.completions.length, 1);
  assert.doesNotMatch(JSON.stringify(closed), /private text|second page/);
  const proof = { sourceId: c.id, at: closed.data.completions[0].at };
  const action = { action: "complete", done: true, proof };
  time += 48 * 3600000;
  await post(1, action, 409);
  time -= 48 * 3600000;
  await post(1, { ...action, proof: { ...proof, sourceId: randomUUID() } }, 409);
  await post(1, { ...action, proof: { ...proof, at: new Date().toISOString() } }, 409);
  const done = await post(1, action);
  assert.equal(done.items[0].completedAt, proof.at);
  await post(2, { action: "complete", done: false });
  await post(3, action, 409);
  time += 48 * 3600000;
  await post(3, action, 409);
  assert.equal((await send("todos")).items[0].completedAt, null);
});
test("GitHub requires a completed issue or a merged pull request, and failure cannot count as completion", async (t) => {
  const { send } = await isolated(t);
  const config = { ...make("github"), reviewClosed: true };
  let fail = false;
  const at = new Date().toISOString();
  const closed = { state: "closed", title: "sample", closed_at: at };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.method, "GET");
    if (url.endsWith("/test/test")) return Response.json({ full_name: "test/test", name: "test" });
    if (url.includes("state=closed")) {
      if (fail) return Response.json({}, { status: 403 });
      return Response.json([
        { ...closed, number: 4, id: 1004, state_reason: "not_planned" },
        { ...closed, number: 3, id: 1003, pull_request: {} },
        { ...closed, number: 2, id: 1002, pull_request: { merged_at: at } },
        { ...closed, number: 1, id: 1001, state_reason: "completed" },
      ]);
    }
    return Response.json([]);
  });
  const a = async () => (await send("connections", { action: "connect", config })).sources[0];
  const result = await a();
  assert.deepEqual(
    result.data.completions.map((r) => r.kind),
    ["review", "issue"],
  );
  fail = true;
  const next = await a();
  assert(!next.data.completions);
  assert(next.data.warnings.some((w) => w.includes("completions")));
});

test("time conversion, labels and estimates are preserved for bulk copies and local edits release only the selected fields", async (t) => {
  const original = process.env.TZ;
  process.env.TZ = "Europe/Amsterdam";
  t.after(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });
  const { send } = await isolated(t);
  const config = make();
  let date = "2026-03-29T23:15:00Z";
  const values = Array.from({ length: 18 }, (_, i) => "Tag" + i);
  t.mock.method(globalThis, "fetch", async (url) =>
    Response.json({
      results: url.includes("/projects")
        ? []
        : [
            {
              content: "Plan",
              id: "a",
              due: { date },
              labels: ["bad,tag", "x".repeat(34), "Tag1", ...values],
              duration: { unit: "minute", amount: 25 },
            },
            {
              content: "Event",
              id: "e",
              due: { date: "2026-03-29T23:15:00" },
              duration: { unit: "day", amount: 1 },
            },
          ],
    }),
  );
  const connect = async () =>
    (await send("connections", { action: "connect", config, token: "test-session-only" })).sources[0];
  const [a, e] = (await connect()).data.items;
  assert.equal(a.time, "01:15");
  assert.equal(a.due, "2026-03-30");
  assert.equal(e.time, "23:15");
  assert.equal(e.due, "2026-03-29");
  assert.equal(e.minutes, undefined);
  assert.equal(a.tags.length, 12);
  assert.equal(new Set(a.tags).size, 12);
  assert.deepEqual(a.tags.slice(0, 2), ["Tag1", "Tag0"]);
  const id = randomUUID();
  const external = { kind: "todoist", key: "todoist:" + a.key };
  const item = {
    id,
    external,
    title: a.title,
    description: "",
    dueDate: a.due,
    time: a.time,
    tags: a.tags,
    minutes: a.minutes,
    project: "",
    priority: "normal",
    follow: { sourceId: config.id, fields: ["dueDate", "time"] },
  };
  const cmd = (expectedRevision, op, status = 200) =>
    send("todos", { requestId: randomUUID(), expectedRevision, ...op }, status);
  await cmd(
    0,
    { action: "collect", items: [{ ...item, follow: { sourceId: config.id, fields: ["time"] } }] },
    400,
  );
  const task = (await cmd(0, { action: "collect", items: [item] })).items[0];
  assert.equal(task.meta.minutes, 25);
  assert.deepEqual(task.meta.tags, a.tags);
  date = "2026-04-04T06:10:00";
  await connect();
  const copy = (await send("todos")).items[0];
  assert.equal(copy.meta.time, "06:10");
  assert.equal(copy.dueDate, "2026-04-04");
  const change = {
    id,
    action: "edit",
    title: copy.title,
    project: copy.project,
    dueDate: copy.dueDate,
    meta: { ...copy.meta, time: "16:30" },
  };
  const manual = (await cmd(2, change)).items[0];
  assert.deepEqual(manual.follow.fields, ["dueDate"]);
  date = "2026-04-11T09:45:00";
  await connect();
  const local = (await send("todos")).items[0];
  assert.equal(local.meta.time, "16:30");
  assert.equal(local.dueDate, "2026-04-11");
});
