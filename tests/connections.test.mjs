import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFile, mkdir, writeFile, rename, symlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { isolated } from "./local.mjs";

const source = (source, target = "") => ({
  action: "connect",
  config: { id: randomUUID(), label: source, target, enabled: true, source, minutes: 5 },
});
const refresh = (id) => ({ action: "refresh", id, force: true });
const one = (data) => data.sources.at(-1);
async function setup(t) {
  const local = await isolated(t);
  const old = process.env.ATLAS_USER_HOME,
    preview = process.env.ATLAS_PREVIEW;
  process.env.ATLAS_USER_HOME = local.root;
  delete process.env.ATLAS_PREVIEW;
  t.after(() => {
    if (old) process.env.ATLAS_USER_HOME = old;
    else delete process.env.ATLAS_USER_HOME;
    if (preview) process.env.ATLAS_PREVIEW = preview;
    else delete process.env.ATLAS_PREVIEW;
  });
  return { ...local, call: (cmd, status) => local.send("connections", cmd, status) };
}
const sensitive = "DO-NOT-RETURN";
test("Hermes only selects counters, status and schedule metadata. It cannot change a job", async (t) => {
  const { root, call, restart, companyId } = await setup(t);
  const dir = join(root, ".hermes");
  await mkdir(join(dir, "cron"), { recursive: true });
  const jobs = join(dir, "cron/jobs.json");
  const content = JSON.stringify({
    jobs: [
      {
        id: sensitive,
        name: "Review",
        enabled: true,
        schedule_display: "Monthly",
        last_status: "ok",
        prompt: sensitive,
        script: sensitive,
        last_run_at: "2026-03-01T04:05:00Z",
        next_run_at: "2026-04-01T04:05:00Z",
      },
    ],
  });
  await writeFile(jobs, content);
  await writeFile(
    join(dir, "gateway_state.json"),
    JSON.stringify({ gateway_state: "running", active_agents: 2, secret: sensitive }),
  );
  const db = new DatabaseSync(join(dir, "state.db"));
  db.exec(
    "CREATE TABLE sessions (id, model, input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,started_at, actual_cost_usd,estimated_cost_usd, cwd, title);",
  );
  db.prepare("INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(
    sensitive,
    "engine",
    100,
    50,
    5,
    4,
    30,
    1770071042,
    0.12,
    0.9,
    "/private/" + sensitive + "/tracker",
    sensitive,
  );
  db.close();
  const cmd = source("hermes");
  const data = await call(cmd),
    payload = one(data).data;
  assert.equal(payload.jobs[0].status, "success");
  assert.equal(payload.agent.active, 2);
  assert.equal(payload.usage[0].total, 159);
  assert.equal(payload.usage[0].cost, 0.12);
  assert.equal(payload.usage[0].kind, "billed");
  assert.equal(payload.usage[0].project, "tracker");
  assert(!JSON.stringify(data).includes(sensitive));
  assert.equal(await readFile(jobs, "utf8"), content);
  const file = await readFile(join(root, companyId, "connections.json"), "utf8");
  assert(!file.includes("Review"));
  await call(source("hermes"), 409);
  await call(source("hermes", "../bad"), 400);
  await call({ ...cmd, action: "trigger" }, 400);
  await restart();
  assert.equal(one(await call()).data, null);
  assert.equal(one(await call(refresh(cmd.config.id))).data.jobs.length, 1);
  await call({ action: "edit", config: { ...cmd.config, enabled: false } });
  assert.equal(one(await call(refresh(cmd.config.id))).data, null);
  await call({ action: "remove", id: cmd.config.id });
  assert.equal((await call()).sources.length, 0);
});
test("Codex and Claude local readers count snapshots once, keep missing data null and drop raw logs", async (t) => {
  const { root, call } = await setup(t);
  const dir = join(root, ".codex");
  await mkdir(dir);
  const db = new DatabaseSync(join(dir, "state_5.sqlite"));
  db.exec(
    "CREATE TABLE threads (id, model_provider,cwd,model,tokens_used,updated_at, title, first_user_message);",
  );
  db.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)").run(
    sensitive,
    "openai",
    "C:\\private\\test",
    "model",
    10000,
    1770071042,
    sensitive,
    sensitive,
  );
  db.close();
  const a = one(await call(source("codex", "cli")));
  assert.equal(a.data.usage[0].total, 10000);
  assert.equal(a.data.usage[0].input, null);
  assert.equal(a.data.usage[0].cost, null);
  assert.equal(a.data.usage[0].project, "test");
  const logs = join(root, ".claude", "projects", "sample");
  await mkdir(logs, { recursive: true });
  const line = JSON.stringify({
    type: "assistant",
    sessionId: sensitive,
    cwd: "/test",
    timestamp: "2026-01-02T00:00:00Z",
    message: {
      id: sensitive,
      role: "assistant",
      content: sensitive,
      model: "opus",
      usage: {
        input_tokens: 22,
        output_tokens: 55,
        cache_creation_input_tokens: 10,
        cache_read_input_tokens: 88,
      },
    },
  });
  await writeFile(
    join(logs, "demo.jsonl"),
    [line, line, JSON.stringify({ type: "user", message: { content: sensitive } }), "{"].join("\n"),
  );
  const c = await call(source("claude"));
  assert.equal(one(c).data.usage.length, 1);
  assert.equal(one(c).data.usage[0].total, 175);
  assert.equal(one(c).data.warnings.length, 1);
  assert(!JSON.stringify(c).includes(sensitive));
});
test("agent report folder only admits validated reports, missing source recovers and previews block private access", async (t) => {
  const { call, root } = await setup(t);
  const cmd = source("reports");
  assert(one(await call(cmd)).error);
  const folder = join(root, ".atlas-reports");
  await mkdir(folder);
  await writeFile(
    join(folder, "test.json"),
    JSON.stringify({
      project: "Demo",
      percent: 44,
      observedAt: "2026-01-02T00:00:00Z",
      agent: "QA",
      summary: "Change",
      evidence: ["Build passed"],
    }),
  );
  await writeFile(join(folder, "bad.json"), "{}");
  if (process.platform !== "win32") await symlink(join(folder, "test.json"), join(folder, "link.json"));
  const x = one(await call(refresh(cmd.config.id)));
  assert.equal(x.data.reports.length, 1);
  assert.equal(x.data.warnings.length, 1);
  await rename(folder, folder + "-old");
  assert(one(await call({ action: "refresh", id: cmd.config.id, force: false })).updated);
  process.env.ATLAS_PREVIEW = "1";
  await call(source("codex", "cli"), 403);
  await call(source("ollama"), 403);
  for (const cfg of [source("dropbox"), source("oneDrive", "b!test_drive"), source("googleDrive")]) {
    await call(cfg, 403);
    await call({ ...cfg, token: sensitive }, 403);
  }
  await call({ ...source("github", "test/app"), token: sensitive }, 403);
  await call({ ...source("todoist"), token: sensitive }, 403);
  await call(source("site", "https://127.0.0.1"), 400);
});
test("provider tokens stay in memory, are scoped to one host and rejected when missing after restart", async (t) => {
  const { root, call, companyId, restart } = await setup(t);
  const todo = { ...source("todoist"), token: sensitive };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opt) => {
    assert(url.startsWith("https://api.todoist.com/api/v1/"));
    assert.equal(opt.headers.Authorization, "Bearer " + sensitive);
    assert.equal(opt.method, "GET");
    assert.equal(opt.redirect, "error");
    calls.push(url);
    if (url.includes("projects")) return Response.json({ results: [{ id: "id", name: "Track" }] });
    return Response.json({
      results: [{ id: "task", content: "Today", project_id: "id", due: { date: "2026-01-02" } }],
    });
  });
  const result = await call(todo);
  assert.equal(calls.length, 2);
  assert.equal(one(result).data.items[0].project, "Track");
  assert.equal(one(result).auth, "session");
  assert(!JSON.stringify(result).includes(sensitive));
  assert(!(await readFile(join(root, companyId, "connections.json"), "utf8")).includes(sensitive));
  await call({ ...todo, remember: true }, 400);
  await restart();
  const expired = one(await call(refresh(todo.config.id)));
  assert.equal(expired.auth, "needed");
  assert.match(expired.error, /Reconnect/);
  assert.equal(calls.length, 2);
  assert.equal(one(await call(todo)).data.items.length, 1);
});
test("failure keeps the last successful snapshot and retries without leaking raw diagnostics", async (t) => {
  const { call } = await setup(t);
  const cmd = source("ollama");
  let tick = Date.now();
  t.mock.method(Date, "now", () => tick);
  let mode = "error";
  t.mock.method(globalThis, "fetch", async () => {
    if (mode === "ok") return Response.json({ models: [{ name: "model" }] });
    if (mode === "error") throw Error(sensitive);
    return new Response(sensitive, { status: 429 });
  });
  const bad = one(await call(cmd));
  assert(bad.error && !bad.error.includes(sensitive));
  mode = "ok";
  const good = one(await call(refresh(cmd.config.id)));
  assert.equal(good.data.items.length, 1);
  mode = "rate";
  tick += 10000;
  const partial = one(await call(refresh(cmd.config.id)));
  assert.match(partial.error, /rate limiting/);
  assert.equal(partial.updated, good.updated);
  assert.equal(partial.data.items.length, 1);
  assert(!JSON.stringify(partial).includes(sensitive));
});
test("fixture responses for GitHub, GitLab, Linear, ClickUp, OpenRouter. Only read queries", async (t) => {
  const { call } = await setup(t);
  t.mock.method(globalThis, "fetch", async (url, opt) => {
    assert.equal(opt.redirect, "error");
    if (url.includes("linear")) {
      assert.equal(opt.method, "POST");
      assert(!opt.body.includes("mutation"));
      return Response.json({
        data: { viewer: { assignedIssues: { nodes: [{ id: "test", title: "Test issue" }] } } },
      });
    }
    assert.equal(opt.method, "GET");
    if (url.includes("clickup")) return Response.json({ tasks: [{ id: "id", name: "Test task" }] });
    if (url.includes("openrouter"))
      return Response.json({ data: { usage: 3.75, limit_remaining: null, secret: sensitive } });
    if (url.includes("gitlab")) return Response.json([{ title: "Merge", id: "id", iid: 2 }]);
    if (url.includes("actions"))
      return Response.json({ workflow_runs: [{ name: "Test", id: 42, conclusion: "failure" }] });
    if (url.includes("releases")) return Response.json([{ tag_name: "v1", id: 2 }]);
    if (url.includes("issues"))
      return Response.json([
        { title: "Bug", number: 3, id: 33003 },
        { title: "PR", number: 4, id: 44004, pull_request: {} },
      ]);
    return Response.json({ full_name: "test/test", name: "test" });
  });
  for (const [type, target, kind] of [
    ["github", "test/test", "build"],
    ["gitlab", "test/test", "review"],
    ["linear", "", "issue"],
    ["clickup", "123", "task"],
    ["openrouter", "", "balance"],
  ]) {
    const data = one(await call({ ...source(type, target), token: sensitive }));
    assert(
      data.data.items.some((t) => t.kind === kind),
      type,
    );
    assert(!JSON.stringify(data).includes(sensitive));
  }
});
test("in-flight refresh cannot restore a disconnected or paused source", async (t) => {
  const { call } = await setup(t);
  const c = source("ollama");
  let release, started;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const begun = new Promise((resolve) => {
    started = resolve;
  });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    started();
    await waiting;
    return Response.json({ models: [{ name: "Only in the previous connection" }] });
  });
  const slow = call(c);
  await begun;
  const together = call(refresh(c.config.id));
  const paused = one(await call({ action: "edit", config: { ...c.config, enabled: false } }));
  assert.equal(paused.data, null);
  release();
  await Promise.all([slow, together]);
  assert.equal(calls, 1);
  assert.equal(one(await call()).data, null);
  await call({ action: "remove", id: c.config.id });
  await call(refresh(c.config.id), 404);
  assert.deepEqual((await call()).sources, []);
});
test("an unreadable OS vault requests reconnection and makes no unauthenticated calls", async (t) => {
  const { call, root, companyId } = await setup(t);
  const c = source("todoist");
  const file = join(root, companyId, "connections.json");
  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      entries: [{ config: c.config, auth: true, secure: "unreadable" }],
      audit: [],
    }),
  );
  const req = t.mock.method(globalThis, "fetch", async () => {
    throw Error("unexpected request");
  });
  assert.equal(one(await call(refresh(c.config.id))).auth, "needed");
  assert.equal(req.mock.callCount(), 0);
});
test("Asana page offsets and multi-select import, with atomic duplicate checks", async (t) => {
  const { call, send, restart } = await setup(t);
  const c = { ...source("asana", "1234"), token: sensitive };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opt) => {
    assert.equal(opt.method, "GET");
    assert.equal(opt.headers.Authorization, "Bearer " + sensitive);
    const parsed = new URL(url);
    assert.equal(parsed.origin, "https://app.asana.com");
    assert.equal(parsed.pathname, "/api/1.0/projects/1234/tasks");
    calls.push(url);
    if (parsed.searchParams.get("offset") === "cursor+one")
      return Response.json({
        data: [{ gid: "2", name: "Ship", due_on: "2027-05-04", projects: [{ gid: "1234", name: "Test" }] }],
      });
    return Response.json({
      data: [
        { gid: "1", name: "Draft" },
        { gid: "3", name: "Finished", completed: true },
      ],
      next_page: { offset: "cursor+one", uri: "https://example.org/ignore" },
    });
  });
  const result = one(await call(c));
  assert.equal(calls.length, 2);
  assert.equal(result.data.items[1].project, "Test");
  const items = result.data.items.map((i) => ({
    title: i.title,
    description: "",
    external: { kind: "asana", key: "asana:" + i.key },
    project: i.project,
    dueDate: i.due,
    id: randomUUID(),
  }));
  const command = { action: "collect", items, requestId: randomUUID(), expectedRevision: 0 };
  await send("todos", command);
  const again = await send("todos", command);
  assert.equal(again.items.length, 2);
  assert.equal(again.items[1].dueDate, "2027-05-04");
  await send(
    "todos",
    {
      ...command,
      expectedRevision: 1,
      items: [{ ...items[0], id: randomUUID(), external: { kind: "asana", key: "new" } }, items[0]],
      requestId: randomUUID(),
    },
    409,
  );
  await restart();
  assert.equal((await send("todos")).items.length, 2);
  assert.equal(calls.length, 2);
});
test("duplicate incoming reports are recognized across filenames and offsets", async (t) => {
  const { root, call } = await setup(t);
  const folder = join(root, ".atlas-reports");
  await mkdir(folder);
  for (const [i, observedAt] of ["2026-01-02T00:00:00Z", "2026-01-02T01:00:00+01:00"].entries()) {
    await writeFile(
      join(folder, "test" + i + ".json"),
      JSON.stringify({
        project: "Demo",
        percent: 44,
        observedAt,
        agent: "QA",
        summary: "Change",
        evidence: ["Build passed"],
      }),
    );
  }
  const x = one(await call(source("reports")));
  assert.equal(x.data.reports.length, 1);
  assert.equal(x.data.warnings.length, 1);
});
test("GitHub milestone progress uses verified counts, updates on refresh and survives a missing source", async (t) => {
  const { call, send, restart } = await setup(t);
  let closed = 4;
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  t.mock.method(globalThis, "fetch", async (url, opt) => {
    assert.equal(opt.method, "GET");
    if (closed < 0) throw Error(sensitive);
    if (url.includes("milestones"))
      return Response.json([
        { title: "Prototype", number: 3, id: 33003, closed_issues: closed, open_issues: 10 - closed },
      ]);
    if (url.includes("actions")) return Response.json({ workflow_runs: [] });
    if (url.includes("commits"))
      return Response.json([
        { sha: "8acb7642ab", commit: { message: sensitive, committer: { date: "2026-03-01T04:05:00Z" } } },
      ]);
    if (url.includes("?")) return Response.json([]);
    return Response.json({ full_name: "test/test", name: "test" });
  });
  const c = source("github", "test/test");
  const sourceData = one(await call(c)).data;
  assert.equal(sourceData.milestones[0].number, 3);
  assert(!JSON.stringify(sourceData).includes(sensitive));
  const project = {
    name: "Launch",
    color: "mint",
    cover: null,
    repository: "test/test",
    release: "",
    target: null,
    links: [],
    milestones: [],
    tracking: { method: "github", github: { ...sourceData.milestones[0], closed: 10000 } },
  };
  const command = {
    action: "saveProject",
    project,
    previous: null,
    requestId: randomUUID(),
    expectedRevision: 0,
  };
  const saved = await send("projects", command);
  assert.equal(saved.projects[0].tracking.github.closed, 4);
  assert.equal(saved.history[0].percent, 40);
  closed = 7;
  clock += 9000;
  await call(refresh(c.config.id));
  const changed = await send("todos");
  assert.equal(changed.history[0].percent, 70);
  assert.equal(changed.history.length, 2);
  clock += 9000;
  await call(refresh(c.config.id));
  assert.equal((await send("todos")).revision, changed.revision);
  closed = -1;
  clock += 9000;
  assert(one(await call(refresh(c.config.id))).error);
  await call({ action: "remove", id: c.config.id });
  await restart();
  assert.equal((await send("todos")).projects[0].tracking.github.closed, 7);
  project.tracking.github.number = 150;
  await send(
    "projects",
    { ...command, requestId: randomUUID(), expectedRevision: changed.revision, previous: "Launch", project },
    409,
  );
});
test("opt-in run history deduplicates, links cron sessions, persists anonymously and can be cleared", async (t) => {
  const { root, call, restart, companyId } = await setup(t);
  const dir = join(root, ".hermes");
  await mkdir(join(dir, "cron"), { recursive: true });
  const update = (last) =>
    writeFile(
      join(dir, "cron", "jobs.json"),
      JSON.stringify({
        jobs: [
          {
            id: "job_x",
            name: sensitive,
            last_status: last === 1 ? "ok" : "failed",
            last_run_at: "2026-03-0" + last + "T00:00:00Z",
          },
        ],
      }),
    );
  await update(1);
  const db = new DatabaseSync(join(dir, "state.db"));
  db.exec(
    "CREATE TABLE sessions (id,input_tokens,started_at,ended_at); INSERT INTO sessions VALUES ('cron_job_x_20260301_000000',450,1772323200,1772323290),('cron_other_20260301_000000',360,1772323200,1772323280)",
  );
  db.close();
  const cmd = source("hermes");
  cmd.config.history = true;
  const snapshot = one(await call(cmd));
  assert.equal(snapshot.observations.length, 1);
  assert.equal(snapshot.observations[0].result, "success");
  const session = snapshot.data.usage.find((r) => r.total === 450);
  assert.equal(session.jobId, cmd.config.id + ":" + snapshot.data.jobs[0].id);
  assert.equal(session.elapsed, 90);
  assert.equal(snapshot.data.usage.find((r) => r.total === 360).jobId, undefined);
  await restart();
  assert.equal(one(await call(refresh(cmd.config.id))).observations.length, 1);
  await update(2);
  await restart();
  const next = one(await call(refresh(cmd.config.id)));
  assert.deepEqual(
    next.observations.map((o) => o.result),
    ["failed", "success"],
  );
  const file = await readFile(join(root, companyId, "connections.json"), "utf8");
  assert(!file.includes(sensitive) && !file.includes("job_x"));
  assert.equal(
    one(await call({ action: "edit", config: { ...cmd.config, history: false } })).observations,
    undefined,
  );
  await restart();
  assert.equal(one(await call()).observations, undefined);
});
test("Microsoft To Do and Google Tasks use read-only list paging and expose only task fields", async (t) => {
  const { call } = await setup(t);
  const seen = [];
  let malicious = false;
  t.mock.method(globalThis, "fetch", async (address, opts) => {
    const u = new URL(address);
    seen.push(u.hostname);
    assert.equal(opts.headers.Authorization, "Bearer " + sensitive);
    assert.equal(opts.method, "GET");
    assert.equal(opts.redirect, "error");
    if (u.hostname === "graph.microsoft.com") {
      if (malicious) return Response.json({ value: [], "@odata.nextLink": "https://external.invalid/lists" });
      if (u.pathname.endsWith("/lists"))
        return Response.json({ value: [{ id: "inbox=", displayName: "Study" }] });
      if (!u.searchParams.get("page"))
        return Response.json({
          value: [{ id: "a", title: "Old", status: "completed" }],
          "@odata.nextLink": u.origin + u.pathname + "?page=2",
        });
      return Response.json({
        value: [
          {
            id: "b",
            title: "Write",
            status: "inProgress",
            importance: "high",
            body: sensitive,
            dueDateTime: { dateTime: "2026-03-19T00:00:00" },
          },
        ],
      });
    }
    assert.equal(u.hostname, "tasks.googleapis.com");
    if (u.pathname.endsWith("/lists")) return Response.json({ items: [{ id: "test", title: "Home" }] });
    if (!u.searchParams.has("pageToken")) return Response.json({ nextPageToken: "ab+cd" });
    assert.equal(u.searchParams.get("pageToken"), "ab+cd");
    return Response.json({
      items: [
        {
          id: "a",
          status: "needsAction",
          title: "Call",
          due: "2026-03-19T00:00:00Z",
          notes: sensitive,
          webViewLink: "https://tasks.google.com/",
        },
        { id: "b", title: "Hidden", hidden: true },
      ],
    });
  });
  for (const name of ["google", "microsoft"]) {
    const c = source(name);
    const res = one(await call({ ...c, token: sensitive }));
    assert.equal(res.error, null);
    assert.equal(res.data.items.length, 1);
    assert.equal(res.data.items[0].due, "2026-03-19");
    assert.equal(res.data.items[0].project, name === "microsoft" ? "Study" : "Home");
    if (name === "microsoft") assert.equal(res.data.items[0].priority, "high");
    assert(!JSON.stringify(res).includes(sensitive));
    await call({ action: "remove", id: c.config.id });
  }
  malicious = true;
  const res = one(await call({ ...source("microsoft"), token: sensitive }));
  assert.match(res.error, /pagination/);
  assert(!seen.includes("external.invalid"));
});
test("opt-in task links accept fresh source values, prevent stale writes and preserve manual overrides", async (t) => {
  const { root, send, call, restart } = await setup(t);
  const config = source("agentFeed", "work");
  const sourceId = config.config.id;
  const dir = join(root, ".atlas-agents"),
    file = join(dir, "work.json");
  await mkdir(dir);
  const row = { title: "Initial", id: "ticket", due: "2027-01-03", priority: "high", project: "Remote" };
  async function update(...tasks) {
    const value = JSON.stringify({
      version: 1,
      at: new Date().toISOString(),
      agent: "Test",
      status: "Ready",
      tasks,
    });
    await writeFile(file, value);
    const reply = one(await call(config));
    assert.equal(reply.error, null);
    assert.equal(await readFile(file, "utf8"), value);
    return reply.data.items[0];
  }
  const task = await update(row);
  const external = { kind: "agentFeed", key: "agentFeed:" + task.key };
  const link = { fields: ["title", "dueDate", "priority"], sourceId };
  const create = {
    id: randomUUID(),
    requestId: randomUUID(),
    expectedRevision: 0,
    action: "create",
    title: "Initial",
    external,
    follow: link,
    project: "Local",
    dueDate: row.due,
    meta: { time: "23:00", description: "My notes", priority: row.priority },
  };
  await send("todos", { ...create, title: "Mismatch" }, 409);
  await send("todos", { ...create, follow: { ...link, sourceId: randomUUID() } }, 409);
  await send("todos", { ...create, repeat: { unit: "day", every: 1 } }, 400);
  const begin = await send("todos", create);
  assert.deepEqual(begin.items[0].follow, link);
  await restart();
  const refreshSource = async () => await call(refresh(sourceId));
  await refreshSource();
  const tasks = () => send("todos");
  assert.equal((await tasks()).revision, 1);
  await update({ ...row, title: "Changed", due: "2027-02-02", priority: "low" });
  let next = await tasks(),
    current = next.items[0];
  assert.equal(next.revision, 2);
  assert.deepEqual(
    [
      current.title,
      current.project,
      current.dueDate,
      current.meta.priority,
      current.meta.description,
      current.meta.time,
    ],
    ["Changed", "Local", "2027-02-02", "low", "My notes", "23:00"],
  );
  assert((await send("activity")).some((e) => e.action === "Updated linked task" && e.ref === create.id));
  const edit = {
    action: "edit",
    requestId: randomUUID(),
    id: create.id,
    title: "Owner value",
    project: "Local",
    dueDate: current.dueDate,
    repeat: null,
  };
  await send("todos", { ...edit, expectedRevision: 1 }, 409);
  await send("todos", { ...edit, expectedRevision: 2 });
  assert.deepEqual((await tasks()).items[0].follow.fields, ["dueDate", "priority"]);
  await update({ ...row, title: "Source value", due: null });
  current = (await tasks()).items[0];
  assert.equal(current.title, "Owner value");
  assert.equal(current.dueDate, "2027-02-02");
  assert.equal(current.meta.priority, "high");
  await update();
  assert.equal((await tasks()).revision, 4);
  await writeFile(file, "{}");
  await restart();
  assert.ok(one(await refreshSource()).error);
  assert.equal((await tasks()).revision, 4);
  await update({ ...row, due: "2027-03-05" });
  const changed = await send("todos", {
    action: "batch",
    requestId: randomUUID(),
    expectedRevision: 5,
    ids: [create.id],
    patch: { priority: "urgent" },
  });
  assert.deepEqual(changed.items[0].follow.fields, ["dueDate"]);
  await send("todos", {
    action: "complete",
    requestId: randomUUID(),
    expectedRevision: 6,
    id: create.id,
    done: true,
  });
  await update(row);
  assert.equal((await tasks()).revision, 7);
  assert.equal((await tasks()).items[0].dueDate, "2027-03-05");
  await call({ action: "remove", id: sourceId });
  assert.equal((await tasks()).items.length, 1);
});

test("read-only Linear and ClickUp pages stop at limits, deduplicate moved tasks and carry priorities", async (t) => {
  const { call } = await setup(t);
  const seen = [];
  t.mock.method(globalThis, "fetch", async (raw, opt) => {
    const url = new URL(raw);
    if (url.hostname === "api.linear.app") {
      assert.equal(opt.method, "POST");
      const { query, variables } = JSON.parse(opt.body);
      assert.match(query, /after: \$cursor/);
      assert(!query.includes("mutation"));
      const n = variables.cursor === null ? 0 : Number(variables.cursor.split("-").pop());
      seen.push(n);
      return Response.json({
        data: {
          viewer: {
            assignedIssues: {
              pageInfo: { hasNextPage: true, endCursor: "k+-" + (n + 1) },
              nodes: [
                { id: "A", title: "A", priority: 1 },
                { id: "X" + n, title: "X", priority: n },
              ],
            },
          },
        },
      });
    }
    assert.equal(url.hostname, "api.clickup.com");
    assert.equal(opt.method, "GET");
    const page = Number(url.searchParams.get("page"));
    assert(page === 0 || page === 1);
    return Response.json({
      tasks: Array.from({ length: page === 1 ? 2 : 100 }, (_, i) => ({
        id: "t" + (page * 99 + i),
        name: "Card",
        priority: { id: "2" },
        due_date: page ? "bad" : "1781971200000",
      })),
    });
  });
  const a = one(await call({ ...source("linear"), token: sensitive }));
  assert.deepEqual(seen, [0, 1, 2, 3, 4]);
  assert.equal(a.data.items.length, 6);
  assert.match(a.data.warnings[0], /five pages/);
  assert.equal(a.data.items[0].priority, "urgent");
  assert.equal(a.data.items[1].priority, undefined);
  assert.equal(a.data.items.at(-1).priority, "low");
  const b = one(await call({ ...source("clickup", "123"), token: sensitive }));
  assert.equal(b.data.items.length, 101);
  assert.equal(b.data.items.at(-1).priority, "high");
  assert.equal(b.data.items.at(-1).due, null);
  assert.equal(b.data.warnings.length, 0);
});

test("Codex breakdown is opt-in, reconciles totals and never falls back to private content or another path", async (t) => {
  const { root, call, restart, companyId } = await setup(t);
  const base = join(root, ".codex"),
    dir = join(base, "sessions", "2026", "02", "01");
  await mkdir(dir, { recursive: true });
  const db = new DatabaseSync(join(base, "state_5.sqlite"));
  db.exec("CREATE TABLE threads(id TEXT, tokens_used INTEGER, updated_at INTEGER, rollout_path TEXT)");
  const id = randomUUID(),
    file = join(dir, "rollout-2026-02-01T04-02-02-" + id + ".jsonl");
  db.prepare("INSERT INTO threads VALUES(?,?,?,?)").run(id, 2700, 1769920800, file);
  const stray = randomUUID();
  db.prepare("INSERT INTO threads VALUES(?,?,?,?)").run(stray, 2700, 1769920800, file);
  db.close();
  const details = (override = {}) =>
    JSON.stringify({
      timestamp: "2026-02-01T04:02:02Z",
      sequence: 25,
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: {
            input_tokens: 2500,
            output_tokens: 200,
            cached_input_tokens: 1922,
            reasoning_output_tokens: 56,
            total_tokens: 2700,
            ...override,
          },
        },
      },
    });
  const privateLine = JSON.stringify({
    type: "response_item",
    payload: { message: sensitive + " " + details() },
  });
  const original =
    privateLine +
    "\n" +
    details({ input_tokens: 300, output_tokens: 0, total_tokens: 300 }) +
    "\n" +
    details() +
    "\n" +
    privateLine +
    "\n";
  await writeFile(file, original);
  const { config } = source("codex", "cli");
  const usage = one(await call({ action: "connect", config })).data.usage;
  assert(usage.every((u) => u.input === null));
  const check = async (cmd) => {
    const response = await call(cmd);
    for (const secret of [file, sensitive, root, id, stray])
      assert(!JSON.stringify(response).includes(secret));
    return one(response).data.usage.filter((r) => r.input !== null);
  };
  const enabled = { action: "edit", config: { ...config, breakdown: true } };
  const [detail, ...others] = await check(enabled);
  assert.equal(others.length, 0);
  assert.deepEqual(
    [
      detail.input,
      detail.output,
      detail.cacheRead,
      detail.cacheWrite,
      detail.reasoning,
      detail.total,
      detail.cost,
    ],
    [2500, 200, 1922, null, 56, 2700, null],
  );
  assert.equal(await readFile(file, "utf8"), original);
  assert(!(await readFile(join(root, companyId, "connections.json"), "utf8")).includes("1922,"));
  // Reload the reader after each fixture change so the debounce on rapid refreshes
  // cannot make a rejected counter look like the last valid result.
  const reread = async () => {
    await restart();
    return check(refresh(config.id));
  };
  assert.equal((await reread()).length, 1);
  for (const change of [
    { input_tokens: 300 },
    { cached_input_tokens: 3000 },
    { reasoning_output_tokens: 300 },
    { total_tokens: 2600 },
  ]) {
    await writeFile(file, original + details(change) + "\n");
    assert.equal((await reread()).length, 0);
  }
  await writeFile(file, original + privateLine + "a".repeat(300000));
  assert.equal((await reread()).length, 0);
  await writeFile(file, original);
  const other = join(root, "not-a-session");
  await rename(file, other);
  if (process.platform !== "win32") await symlink(other, file);
  assert.equal((await reread()).length, 0);
  if (process.platform !== "win32") await rename(file, file + ".link");
  await rename(other, file);
  assert.equal((await reread()).length, 1);
  assert.equal((await check({ action: "edit", config })).length, 0);
  await call({ action: "connect", config: { ...source("claude").config, breakdown: true } }, 400);
});

test("A closed WAL source stays untouched. Active readers include uncheckpointed counters and reject incomplete sidecars", async (t) => {
  const { root, call, restart } = await setup(t);
  const dir = join(root, ".codex");
  const file = join(dir, "state_5.sqlite");
  const { readdir, stat } = await import("node:fs/promises");
  await mkdir(dir);
  const created = new DatabaseSync(file);
  created.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE threads (id, tokens_used, updated_at); INSERT INTO threads VALUES ('fixture',20,1770071042)",
  );
  created.close();
  const stamp = await stat(file);
  assert.deepEqual(await readdir(dir), ["state_5.sqlite"]);
  const cmd = source("codex", "cli");
  const read = one(await call(cmd));
  assert.equal(read.error, null);
  assert.equal(read.data.usage[0].total, 20);
  assert.deepEqual(await readdir(dir), ["state_5.sqlite"]);
  assert.equal((await stat(file)).mtimeMs, stamp.mtimeMs);
  const writer = new DatabaseSync(file);
  try {
    writer.exec("PRAGMA wal_autocheckpoint=0;UPDATE threads SET tokens_used=222;");
    writer.exec("BEGIN; UPDATE threads SET tokens_used=555;");
    await restart();
    const fresh = one(await call(refresh(cmd.config.id)));
    assert.equal(fresh.data.usage[0].total, 222);
    writer.exec("ROLLBACK;");
  } finally {
    writer.close();
  }
  await writeFile(file + "-wal", "half opened");
  await restart();
  const interrupted = one(await call(refresh(cmd.config.id)));
  assert.match(interrupted.error, /readable Codex/);
  assert.deepEqual((await readdir(dir)).sort(), ["state_5.sqlite", "state_5.sqlite-wal"]);
});

test("OpenRouter distinguishes sub-cent usage, exact zero and missing limits without inventing token rows", async (t) => {
  const { call } = await setup(t);
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, "https://openrouter.ai/api/v1/key");
    assert.equal(opts.method, "GET");
    return Response.json({
      data: { usage: 1.23456, usage_daily: 0.000001, usage_weekly: 0.00001, usage_monthly: 0, limit_remaining: null },
    });
  });
  const result = one(await call({ ...source("openrouter"), token: sensitive }));
  assert.deepEqual(result.data.items.map((row) => row.detail), ["$1.23456", "<$0.00001", "$0.00001", "$0.00"]);
  assert.deepEqual(result.data.usage, []);
  assert(!JSON.stringify(result).includes(sensitive));
});
