import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile, rename, readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";

const { parseLog, mergeLogs, manifest, projectKeys } = await moduleAt("src/integrations/usage-index.ts");
const { readApiUsage } = await moduleAt("src/integrations/api-usage.ts");
const { connectionInfo } = await moduleAt("src/shared/connections.ts");
const secret = "PRIVATE-NOT-RETURNED";
const digest = (value) => createHash("sha256").update(value).digest("hex");
const config = (source, extra = {}) => ({
  id: randomUUID(),
  label: source,
  source,
  enabled: true,
  minutes: 0,
  target: "",
  ...extra,
});
const message = (id = "one", extra = {}) => ({
  type: "assistant",
  sessionId: secret,
  timestamp: "2025-01-02T03:04:05.000Z",
  cwd: "/private/" + secret + "/test",
  message: {
    id,
    role: "assistant",
    content: secret,
    model: "sample",
    usage: {
      input_tokens: 12,
      output_tokens: 7,
      cache_creation_input_tokens: 20,
      cache_creation: { ephemeral_5m_input_tokens: 8, ephemeral_1h_input_tokens: 12 },
      cache_read_input_tokens: 30,
      ...extra,
    },
  },
});
const log = (id, extra) => JSON.stringify(message(id, extra));

test("project matching is opt-in and accepts hashes of valid absolute ancestors and forge remotes only", () => {
  assert.equal(connectionInfo.safeParse(config("anthropic", { pathMatching: true })).success, false);
  assert.equal(connectionInfo.safeParse(config("codex", { target: "cli", subagents: true })).success, false);
  assert.deepEqual(projectKeys("relative", "..", "https://secret@github.com/name/repo"), {});
  const keys = projectKeys("C:\\Private\\Test", "D:\\Wrong", "git@github.com:Org/Tool.git");
  assert.deepEqual(keys.pathKeys, ["c:/private/test", "c:/private"].map(digest));
  assert.equal(keys.repoKey, digest("github.com/org/tool"));
  const text = log();
  assert.equal(parseLog(text, false, false).rows[0].pathKeys, undefined);
  const counters = parseLog(text, true, true);
  assert.equal(counters.rows[0].total, 69);
  assert.equal(counters.rows[0].cacheWrite1h, 12);
  assert.equal(counters.rows[0].activity, "subagent");
  assert.equal(counters.rows[0].pathKeys[0], digest("/private/" + secret + "/test"));
  assert(!JSON.stringify(counters).includes(secret));
});
test("Claude retries retain an observed cache split without duplicating a response", () => {
  const full = log("one");
  const early = log("one", { cache_creation: undefined });
  for (const lines of [[early, full], [full, early]]) {
    const { rows, duplicates } = parseLog(lines.join("\n"), false, false);
    assert.equal(duplicates, 1);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].total, 69);
    assert.equal(rows[0].cacheWrite1h, 12);
  }
});
test("duplicate copies count once. Invalid counters or future rows remain outside the reusable index", () => {
  const text = [
    log("one"),
    log("one", { output_tokens: 8 }),
    log("over", { input_tokens: -1 }),
    log("fraction", { input_tokens: 1.5 }),
    log("cache", { cache_creation_input_tokens: 10 }),
    JSON.stringify({ ...message("future"), timestamp: new Date(Date.now() + 3600000).toISOString() }),
    JSON.stringify({ ...message("ignored"), type: "user" }),
    JSON.stringify({ ...message("bad-time"), timestamp: "1" }),
    JSON.stringify({ ...message("bad-time2"), timestamp: "2025-02-29T10:00:00Z" }),
    "{",
  ].join("\n");
  const counters = parseLog(text, false, false);
  assert.equal(counters.skipped, 7);
  assert.equal(counters.duplicates, 1);
  assert.equal(counters.rows[0].total, 70);
  const dirty = mergeLogs({ logs: [{ key: "one", counters }], partial: false });
  assert.equal(manifest(dirty).size, 0);
  assert.throws(() => mergeLogs({ logs: [{ key: "one" }], partial: false }, dirty));
  const other = parseLog(log("one"), false, false);
  const initial = mergeLogs({
    logs: [
      { key: "first", counters: other },
      { key: "second", counters: parseLog(log("one"), true, false) },
    ],
    partial: false,
  });
  assert.equal(initial.payload.usage.length, 1);
  assert.equal(initial.payload.usage[0].activity, "subagent");
  const next = mergeLogs({ logs: [{ key: "first" }, { key: "second" }], partial: false }, initial);
  assert.equal(next.payload.coverage.reused, 2);
  assert.equal(next.payload.usage, initial.payload.usage);
  const shrunk = mergeLogs({ logs: [{ key: "first" }], partial: false }, next);
  assert.equal(shrunk.payload.usage[0].activity, undefined);
});

const generation = {
  id: "gen-" + secret,
  model: "model",
  created_at: "2025-02-01T10:20:30.000000+00:00",
  session_id: secret,
  upstream_id: "resp_" + secret,
  native_tokens_prompt: 100,
  native_tokens_completion: 40,
  native_tokens_cached: 15,
  native_tokens_reasoning: 17,
  tokens_prompt: 40,
  tokens_completion: 200,
  total_cost: 0.03,
  is_byok: false,
  content: secret,
};
test("OpenRouter uses reported native counters only, redacts provider IDs and avoids assigning BYOK upstream costs", () => {
  const read = (...records) => readApiUsage("openrouterFile", JSON.stringify(records));
  const data = read({ data: generation }, generation);
  assert.equal(data.usage.length, 1);
  const row = data.usage[0];
  assert.equal(row.total, 140);
  assert.equal(row.cost, 0.03);
  assert.equal(row.kind, "billed");
  assert.equal(row.upstream, "openai:" + digest(generation.upstream_id).slice(0, 20));
  assert(!JSON.stringify(data).includes(secret));
  for (const is_byok of [undefined, true]) assert.equal(read({ ...generation, is_byok }).usage[0].cost, null);
  for (const change of [
    { native_tokens_prompt: null },
    { native_tokens_cached: 101 },
    { native_tokens_reasoning: 41 },
    { total_cost: -1 },
  ])
    assert.throws(() => read({ ...generation, ...change }));
  const api = readApiUsage(
    "anthropic",
    JSON.stringify({
      response: { ...message().message, type: "message" },
      at: message().timestamp,
    }),
  );
  assert.equal(api.usage[0].cacheWrite1h, 12);
  assert.throws(() =>
    readApiUsage(
      "anthropic",
      JSON.stringify({
        response: {
          ...message().message,
          type: "message",
          usage: { input_tokens: Number.MAX_SAFE_INTEGER, output_tokens: 1 },
        },
        at: message().timestamp,
      }),
    ),
  );
});

test("local session snapshots refresh incrementally, clear on opt-out and restart, omit changed or missing logs", async (t) => {
  const local = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = local.root;
  t.after(() => {
    if (old) process.env.ATLAS_USER_HOME = old;
    else delete process.env.ATLAS_USER_HOME;
  });
  const root = join(local.root, ".claude", "projects", "sample");
  const agents = join(root, "session", "subagents");
  await mkdir(agents, { recursive: true });
  await writeFile(join(root, "session.jsonl"), log());
  await writeFile(join(root, "second.jsonl"), log("two"));
  await writeFile(join(agents, "agent-build.jsonl"), log("three"));
  const claude = config("claude", { subagents: true, pathMatching: true });
  const call = async (action, config = claude) => {
    const data = await local.send(
      "connections",
      action === "refresh" ? { action, id: config.id, force: true } : { action, config },
    );
    assert(!JSON.stringify(data).includes(secret));
    return data.sources.find((s) => s.config.id === config.id).data;
  };
  const initial = await call("connect");
  assert.equal(initial.usage.length, 3);
  assert(initial.usage.every((r) => r.pathKeys.length));
  assert.equal(initial.usage.filter((r) => r.activity === "subagent").length, 1);
  assert.equal(initial.coverage.reused, 0);
  await new Promise((resolve) => setTimeout(resolve, 1010));
  const warm = await call("refresh");
  assert.equal(warm.coverage.reused, 3);
  await writeFile(join(root, "session.jsonl"), log("first-updated", { output_tokens: 9 }));
  await rename(join(root, "second.jsonl"), join(root, "old.log"));
  await new Promise((resolve) => setTimeout(resolve, 1010));
  const updated = await call("refresh");
  assert.equal(updated.coverage.reused, 1);
  assert.equal(updated.usage.length, 2);
  assert(updated.usage.some((r) => r.total === 71));
  const plain = await call("edit", { ...claude, subagents: false, pathMatching: false });
  assert.equal(plain.coverage.reused, 0);
  assert.equal(plain.usage.length, 1);
  assert.equal(plain.usage[0].pathKeys, undefined);
  await local.restart();
  assert.equal((await call("refresh")).coverage.reused, 0);

  const codex = config("codex", { target: "cli", pathMatching: true });
  const folder = join(local.root, ".codex");
  await mkdir(folder);
  const db = new DatabaseSync(join(folder, "state_5.sqlite"));
  db.exec("CREATE TABLE threads (id,cwd,model,tokens_used,updated_at,git_origin_url,title)");
  const insert = db.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?,?)");
  const args = [
    secret,
    "/users/" + secret + "/folder",
    "engine",
    500,
    1735815845,
    "git@github.com:Private/Repo.git",
    secret,
  ];
  insert.run(...args);
  insert.run(...args.map((v, i) => (i === 3 ? 10.5 : v)));
  db.close();
  const threads = await call("connect", codex);
  assert.equal(threads.usage.length, 1);
  assert.equal(threads.usage[0].repoKey, digest("github.com/private/repo"));
  assert.equal(threads.usage[0].pathKeys[0], digest(args[1]));
  const saved = await readFile(join(local.root, local.companyId, "connections.json"), "utf8");
  assert(!saved.includes("pathKeys") && !saved.includes(secret));
  await mkdir(join(local.root, ".atlas-usage"));
  await writeFile(join(local.root, ".atlas-usage", "openrouter.json"), JSON.stringify({ data: generation }));
  const router = await call("connect", config("openrouterFile"));
  assert.equal(router.usage[0].total, 140);
});
