import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";

const { proofFor, canFollow, priorKey } = await moduleAt("src/shared/task-link.ts");
const { currentAgent } = await moduleAt("src/shared/connection-health.ts");
const { getJobs, actionable, observedRuns } = await moduleAt("src/studio/operations.ts");
const configFor = (source = "github", target = "example/app") => ({
  source,
  target,
  label: "Example",
  enabled: true,
  minutes: 5,
  id: randomUUID(),
});
const request = (expectedRevision, command) => ({ expectedRevision, requestId: randomUUID(), ...command });
const fields = { title: "Review work", project: "", dueDate: null };
const token = "fixture-only-session";
const github = (t) => {
  const values = { id: 70001, closed: false, title: fields.title, milestone: 601, count: 2 };
  t.mock.method(globalThis, "fetch", async (raw, options) => {
    const { origin, pathname, searchParams } = new URL(raw);
    assert.equal(origin, "https://api.github.com");
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    if (pathname === "/repos/example/app")
      return Response.json({ name: "app", full_name: values.repo ?? "example/app" });
    if (pathname.endsWith("/issues")) {
      const row = { id: values.id, number: 1, title: values.title };
      if (searchParams.get("state") === "closed")
        return Response.json(
          values.closed
            ? [
                {
                  ...row,
                  state: "closed",
                  state_reason: "completed",
                  closed_at: values.at,
                },
              ]
            : [],
        );
      return Response.json(values.closed ? [] : [row]);
    }
    if (pathname.endsWith("/runs")) return Response.json({ workflow_runs: [] });
    if (pathname.endsWith("/milestones"))
      return Response.json([
        {
          id: values.milestone,
          number: 1,
          title: "Launch",
          open_issues: 10 - values.count,
          closed_issues: values.count,
        },
      ]);
    return Response.json([]);
  });
  return values;
};

test("GitHub follows a verified issue, never a new issue at the same path or an unrelated completion", async (t) => {
  const { send, restart } = await isolated(t);
  const values = github(t);
  const config = { ...configFor(), reviewClosed: true };
  const connect = async () => (await send("connections", { action: "connect", config })).sources[0];
  const initial = await connect();
  const issue = initial.data.items.find((i) => i.kind === "issue");
  assert.match(issue.key, /^[0-9a-f]{64}\.[0-9a-f]{24}$/);
  const id = randomUUID();
  await send(
    "todos",
    request(0, {
      action: "create",
      id,
      ...fields,
      external: { key: "github:" + issue.key, kind: "github" },
      follow: { fields: ["title"], sourceId: config.id },
    }),
  );
  values.title = "Renamed";
  await connect();
  assert.equal((await send("todos")).items[0].title, "Renamed");
  await restart();
  values.id++;
  values.title = "Replacement";
  const changed = await connect();
  const current = changed.data.items.find((i) => i.kind === "issue");
  assert.notEqual(current.key, issue.key);
  assert.equal(priorKey(changed, current), priorKey(initial, issue));
  const retained = (await send("todos")).items[0];
  assert.equal(retained.title, "Renamed");
  await send(
    "todos",
    request(2, {
      action: "edit",
      id,
      ...fields,
      title: values.title,
      follow: retained.follow,
      relink: { sourceId: config.id, key: "github:" + current.key, updated: changed.updated },
    }),
    409,
  );
  values.closed = true;
  values.at = new Date().toISOString();
  const closed = await connect();
  const proof = { sourceId: config.id, at: closed.data.completions[0].at };
  assert.equal(proofFor(retained, closed, Date.now()), undefined);
  await send("todos", request(2, { action: "complete", id, done: true, proof }), 409);
  values.id--;
  const match = await connect();
  const verified = proofFor(retained, match, Date.now());
  assert(verified);
  assert.equal((await send("todos")).items[0].completedAt, null);
  const local = await send(
    "todos",
    request(2, {
      action: "complete",
      id,
      done: true,
      proof: { sourceId: config.id, at: verified.at },
    }),
  );
  assert.equal(local.items[0].completedAt, verified.at);
  values.closed = false;
  delete values.id;
  const partial = await connect();
  assert(!partial.data.items.some((i) => i.kind === "issue"));
  assert(partial.data.warnings.some((w) => w.includes("stable IDs")));
  values.repo = "different/owner";
  assert.match((await connect()).error, /repository name changed/);
});

test("Re-linking a legacy copy requires fresh, exact consent and validates each field again", async (t) => {
  const { send } = await isolated(t);
  const values = github(t);
  const config = configFor();
  const connect = async () => (await send("connections", { action: "connect", config })).sources[0];
  const source = await connect();
  const item = source.data.items.find((i) => i.kind === "issue");
  const old = priorKey(source, item);
  const id = randomUUID(),
    follow = { sourceId: config.id, fields: ["title"] };
  await send(
    "todos",
    request(0, { action: "create", id, ...fields, external: { kind: "github", key: old } }),
  );
  const again = await connect();
  const relink = { sourceId: config.id, updated: again.updated, key: "github:" + item.key };
  const edit = (patch, code = 409) =>
    send("todos", request(1, { action: "edit", id, ...fields, follow, relink, ...patch }), code);
  await edit({ relink: undefined });
  await edit({ relink: { ...relink, sourceId: randomUUID() } });
  await edit({ relink: { ...relink, updated: again.updated - 1 } });
  await edit({ relink: { ...relink, key: old } });
  await edit({ title: "Different" });
  await edit({ follow: undefined });
  await edit({ follow: { ...follow, sourceId: randomUUID() } });
  assert.equal((await send("todos")).items[0].external.key, old);
  const confirmed = await edit({}, 200);
  assert.equal(confirmed.items[0].external.key, relink.key);
  values.title = "Now verified";
  await connect();
  assert.equal((await send("todos")).items[0].title, values.title);
  await send("connections", { action: "remove", id: config.id });
  config.id = randomUUID();
  values.title = "Different connection";
  const source2 = await connect();
  assert.equal((await send("todos")).items[0].title, "Now verified");
  await send(
    "todos",
    request(3, {
      action: "edit",
      id,
      ...fields,
      title: values.title,
      follow: { ...follow, sourceId: config.id },
      relink: { ...relink, sourceId: config.id, updated: source2.updated },
    }),
  );
  values.title = "Linked again";
  await connect();
  assert.equal((await send("todos")).items[0].title, values.title);
});

test("GitHub milestone identity survives a restart and prevents replacement counts until re-selection", async (t) => {
  const { send, restart, companyId, root } = await isolated(t);
  const values = github(t);
  const config = configFor();
  const sync = async () =>
    (await send("connections", { action: "connect", config })).sources[0].data.milestones[0];
  const initial = await sync();
  const project = {
    name: "App",
    color: "mint",
    cover: null,
    repository: config.target,
    release: "",
    target: null,
    links: [],
    milestones: [],
    tracking: { method: "github", github: initial },
  };
  const first = await send("projects", request(0, { action: "saveProject", project, previous: null }));
  assert.match(first.projects[0].tracking.github.identity, /^[0-9a-f]{24}$/);
  assert.equal(first.history[0].percent, 20);
  values.milestone++;
  values.count = 9;
  await restart();
  const replacement = await sync();
  assert.notEqual(initial.identity, replacement.identity);
  const held = await send("todos");
  assert.equal(held.history[0].percent, 20);
  project.tracking.github = replacement;
  const updated = await send(
    "projects",
    request(held.revision, { action: "saveProject", project, previous: project.name }),
  );
  assert.equal(updated.history[0].percent, 90);
  assert.equal(updated.projects[0].tracking.github.identity, replacement.identity);
  // Restore an earlier-format local snapshot. Preserving its saved percentage
  // is safe, but only the owner can bind it to a current stable identity.
  const file = join(root, companyId, "todos.json");
  const legacy = JSON.parse(await readFile(file, "utf8"));
  delete legacy.projects[0].tracking.github.identity;
  await writeFile(file, JSON.stringify(legacy));
  await restart();
  values.count = 4;
  project.tracking.github = await sync();
  const older = await send("todos");
  assert.equal(older.history[0].percent, 90);
  assert.equal(older.projects[0].tracking.github.identity, undefined);
  const reviewed = await send(
    "projects",
    request(older.revision, { action: "saveProject", project, previous: project.name }),
  );
  assert.equal(reviewed.history[0].percent, 40);
  assert.equal(reviewed.projects[0].tracking.github.identity, replacement.identity);
});

test("A 401 in an optional read halts the scan, drops the rejected credential and permits immediate recovery", async (t) => {
  const vault = { encrypt: () => "vault-handle", decrypt: () => token };
  const { send, restart } = await isolated(t, "full", undefined, vault);
  const config = configFor();
  let status = 401;
  const mock = t.mock.method(globalThis, "fetch", async (raw) => {
    const url = new URL(raw);
    if (url.pathname === "/repos/example/app")
      return Response.json({ name: "app", full_name: config.target });
    return new Response("private-body", { status });
  });
  const denied = (await send("connections", { action: "connect", config, token, remember: true })).sources[0];
  assert.equal(mock.mock.callCount(), 2);
  assert.equal(denied.auth, "needed");
  assert.equal(denied.retryAt, undefined);
  assert.doesNotMatch(JSON.stringify(denied), /private-body|vault-handle|fixture-only/);
  await restart();
  assert.equal((await send("connections")).sources[0].auth, "needed");
  status = 403;
  const fresh = (await send("connections", { action: "connect", config, token: "new-test-credential" }))
    .sources[0];
  assert.equal(fresh.error, null);
  assert.equal(fresh.auth, "session");
  assert(fresh.data.warnings.length);
  status = 401;
  const before = mock.mock.callCount();
  const todo = (await send("connections", { action: "connect", config: configFor("todoist", ""), token }))
    .sources[1];
  assert.equal(todo.auth, "needed");
  assert.equal(mock.mock.callCount() - before, 1);
});

test("Provider backoff survives relinking, a restart, toggling and force refresh without keeping response details", async (t) => {
  const { send, root, companyId, restart } = await isolated(t);
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  const config = configFor("wakatime", "");
  const mock = t.mock.method(globalThis, "fetch", async () =>
    mock.mock.callCount() === 0
      ? new Response("never-store", { status: 429, headers: { "retry-after": "1200" } })
      : Response.json({ data: [] }),
  );
  const call = async (cmd) => (await send("connections", cmd)).sources[0];
  const connect = () => call({ action: "connect", config, token });
  const first = await connect();
  const retry = clock + 1200000;
  assert.equal(first.retryAt, retry);
  assert.doesNotMatch(
    await readFile(join(root, companyId, "connections.json"), "utf8"),
    /never-store|fixture-only/,
  );
  clock += 6000;
  assert.equal((await connect()).retryAt, retry);
  await call({ action: "edit", config: { ...config, enabled: false } });
  await call({ action: "edit", config });
  await restart();
  assert.equal((await connect()).retryAt, retry);
  const waiting = await call({ action: "refresh", force: true, id: config.id });
  assert.equal(waiting.retryAt, retry);
  assert.equal(waiting.data, null);
  assert.equal(mock.mock.callCount(), 1);
  clock = retry;
  const good = await call({ action: "refresh", force: true, id: config.id });
  assert.equal(good.retryAt, undefined);
  assert.equal(good.error, null);
  assert.equal(mock.mock.callCount(), 2);
  assert(
    !("retryAt" in JSON.parse(await readFile(join(root, companyId, "connections.json"), "utf8")).entries[0]),
  );
});

test("Replayed agent snapshots and a replacement agent cannot edit the first agent’s followed task", async (t) => {
  const { send, root } = await isolated(t);
  const config = configFor("agentFeed", "test-agent");
  const previous = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = root;
  t.after(() =>
    previous === undefined ? delete process.env.ATLAS_USER_HOME : (process.env.ATLAS_USER_HOME = previous),
  );
  const agentDir = join(root, ".atlas-agents");
  await mkdir(agentDir);
  const at = new Date().toISOString();
  const feed = async (agent, title, stamp = at) => {
    await writeFile(
      join(agentDir, config.target + ".json"),
      JSON.stringify({
        version: 1,
        agent,
        status: "Available",
        at: stamp,
        tasks: [{ id: "one", title }],
      }),
    );
  };
  await feed("Build", fields.title);
  const source = (await send("connections", { action: "connect", config })).sources[0];
  const original = source.data.items[0].key;
  await send(
    "todos",
    request(0, {
      action: "create",
      ...fields,
      id: randomUUID(),
      external: { kind: "agentFeed", key: "agentFeed:" + original },
      follow: { sourceId: config.id, fields: ["title"] },
    }),
  );
  const earlier = new Date(Date.now() - 120_000).toISOString();
  await feed("Build", "Earlier", earlier);
  const recheck = async () =>
    (await send("connections", { action: "refresh", id: config.id, force: true })).sources[0];
  await new Promise((resolve) => setTimeout(resolve, 1030));
  const rewind = await recheck();
  assert.match(rewind.error, /predates/);
  assert.equal(rewind.data.items[0].title, fields.title);
  await feed("Other", "Different agent");
  const replaced = await recheck();
  assert.equal(replaced.error, null);
  assert.notEqual(replaced.data.items[0].key, original);
  assert.equal((await send("todos")).items[0].title, fields.title);
});

test("Delayed and stale agents keep execution history but do not claim a current state or authorize following", async () => {
  const { readAgent } = await moduleAt("src/integrations/agent.ts");
  const config = configFor("agentFeed", "test-agent");
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const old = iso(now - 5 * 86400000);
  const data = readAgent(config, {
    version: 1,
    agent: "Build",
    status: "Running",
    active: 4,
    at: old,
    tasks: [{ id: "one", title: fields.title }],
    jobs: [
      {
        id: "check",
        name: "Verify",
        last: old,
        next: iso(now - 1),
        status: "failed",
        enabled: true,
        schedule: "daily",
      },
    ],
  });
  const source = { config, updated: now, checked: now, auth: "none", error: null, data };
  const jobs = () => getJobs(undefined, { sources: [source] }, now);
  assert(!canFollow(source, data.items[0]));
  assert(!currentAgent(source, now));
  assert.equal(jobs()[0].enabled, null);
  assert.equal(jobs()[0].next, null);
  assert.equal(jobs()[0].unavailable, true);
  assert(!actionable(jobs()[0]));
  assert.equal(observedRuns({ sources: [source] }).length, 1);
  data.agent.at = iso(now);
  assert(currentAgent(source, now));
  assert.equal(jobs()[0].next, null);
  source.updated = now - 20 * 60000;
  assert(!currentAgent(source, now));
  assert(currentAgent(source, now, "slow"));
  data.jobs[0].status = "running";
  assert.equal(jobs()[0].status, "unknown");
  source.updated = now;
  source.error = "Delayed";
  assert(!currentAgent(source, now));
  assert(!canFollow(source, data.items[0]));
  // The Hermes job list and gateway report have separate lifetimes.
  source.error = null;
  source.config.source = "hermes";
  data.agent.at = old;
  assert(!currentAgent(source, now));
  assert.equal(jobs()[0].enabled, true);
  source.updated = now - 86400001;
  assert.equal(getJobs(undefined, { sources: [source] }, now, "manual")[0].enabled, null);
});

test("Agent task identity ignores titles and timestamps but is pinned to each MCP context", async () => {
  const { readAgent } = await moduleAt("src/integrations/agent.ts");
  const config = configFor("agentFeed", "test-agent");
  const taskKey = (mcpContext, title = fields.title, at = Date.now()) =>
    readAgent(config, {
      version: 1,
      agent: "Build",
      status: "Ready",
      at: new Date(at).toISOString(),
      tasks: [{ id: "one", title }],
      mcpContext,
    }).items[0].key;
  const first = taskKey("a".repeat(64), "Earlier title", Date.now() - 50_000);
  const other = taskKey("b".repeat(64));
  assert.equal(first, taskKey("a".repeat(64)));
  assert.notEqual(first, other);
  assert.notEqual(first, taskKey());
  assert.equal(first.split(".")[0], other.split(".")[0]);
});
