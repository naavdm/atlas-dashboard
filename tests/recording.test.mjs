import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { join } from "node:path";
import { readFile, symlink, lstat, writeFile, mkdir, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { readRecording } = await moduleAt("src/integrations/recorded-api.ts");
const { readings, summarize } = await moduleAt("src/shared/analytics.ts");
const { connectionInfo } = await moduleAt("src/shared/connections.ts");
const at = "2026-03-08T06:35:10.000Z";
const created_at = Date.parse(at) / 1000;
const config = (source, target = "recorder") => ({
  source,
  label: source + " " + (target || "JSON"),
  target,
  id: randomUUID(),
  enabled: true,
  minutes: 5,
});
const secret = "NOT-EXPORTED-ON-DISK";
const responses = {
  openai: {
    id: "resp_" + secret,
    model: "chat",
    created_at,
    object: "response",
    usage: {
      total_tokens: 10,
      input_tokens: 8,
      output_tokens: 2,
      input_tokens_details: { cached_tokens: 3 },
    },
    output: [secret],
  },
  anthropic: {
    id: "msg_" + secret,
    model: "summary",
    type: "message",
    usage: {
      input_tokens: 2,
      output_tokens: 3,
      cache_creation_input_tokens: 10,
      cache_creation: { ephemeral_5m_input_tokens: 6, ephemeral_1h_input_tokens: 4 },
      cache_read_input_tokens: 8,
    },
    content: [secret],
  },
  gemini: {
    responseId: secret,
    modelVersion: "thinking",
    createTime: at,
    usageMetadata: {
      totalTokenCount: 112,
      promptTokenCount: 80,
      candidatesTokenCount: 12,
      thoughtsTokenCount: 20,
    },
    candidates: [secret],
  },
  openrouter: {
    data: {
      id: "gen-" + secret,
      model: "router",
      created_at: at,
      is_byok: false,
      total_cost: 0.03,
      native_tokens_prompt: 20,
      native_tokens_completion: 5,
      native_tokens_reasoning: 2,
      session_id: secret,
    },
    prompt: secret,
  },
};
const labels = { session: secret, project: "Lookup", agent: "QA", at };
const record = (name, response = responses[name], fields = labels) => [name, response, fields];
async function run(root, jobs, extra = "") {
  const program = `
    import {recordUsage} from "./dist/web/atlas-usage.mjs";
    import {homedir} from "node:os";
    import {resolve} from "node:path";
    if(resolve(homedir())!==resolve(process.argv[1]))process.exit(3);
    const jobs=JSON.parse(process.argv[2]);
    ${extra}
    console.log(JSON.stringify(await Promise.all(jobs.map(x=>recordUsage(...x)))));
  `;
  const result = await promisify(execFile)(
    process.execPath,
    ["--input-type=module", "-e", program, root, JSON.stringify(jobs)],
    {
      timeout: 20000,
      env: {
        HOME: root,
        USERPROFILE: root,
        SystemRoot: process.env.SystemRoot,
        TEMP: root,
        TMP: root,
        PATH: process.env.PATH,
      },
    },
  );
  assert(!result.stderr.includes(secret));
  assert(!result.stdout.includes(secret));
  return JSON.parse(result.stdout);
}
async function prepare(t) {
  const local = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = local.root;
  t.after(() => {
    if (old === undefined) delete process.env.ATLAS_USER_HOME;
    else process.env.ATLAS_USER_HOME = old;
  });
  return { ...local, folder: join(local.root, ".atlas-usage", "recordings") };
}
test("a downloaded Node recorder handles real provider shapes without touching conversation fields", async (t) => {
  const { root, send, folder, restart } = await prepare(t);
  const jobs = Object.keys(responses).map((k) => record(k));
  const result = await run(
    root,
    jobs,
    `
    globalThis.fetch=()=>{throw Error("no network")};
    for(const [,r] of jobs)for(const key of ["prompt","output","choices","messages","candidates","content","api_key","input","toJSON"])
      Object.defineProperty(r,key,{get(){throw Error("unrelated field")}});
  `,
  );
  assert.deepEqual(
    result,
    jobs.map(() => "saved"),
  );
  const configs = [];
  for (const name of Object.keys(responses)) {
    const path = join(folder, name + ".sqlite");
    const info = await lstat(path);
    if (process.getuid) assert.equal(info.mode & 0o077, 0);
    const raw = await readFile(path);
    assert(!raw.includes(secret));
    assert(!raw.includes("prompt"));
    assert(raw.includes("Lookup"));
    const configRow = config(name === "openrouter" ? "openrouterFile" : name);
    configs.push(configRow);
    await send("connections", { action: "connect", config: configRow });
    assert.deepEqual(await readFile(path), raw);
  }
  assert.equal((await readdir(folder)).length, 4);
  const snapshot = await send("connections");
  assert(!JSON.stringify(snapshot).includes(secret));
  for (const s of snapshot.sources) {
    assert.equal(s.error, null);
    assert.equal(s.data.usage.length, 1);
    assert.equal(s.data.usage[0].project, "Lookup");
    assert.equal(s.data.usage[0].at, at);
    assert.match(s.data.usage[0].session, /^[0-9a-f]{20}$/);
  }
  const summary = summarize(readings(undefined, snapshot, "UTC"));
  assert.equal(summary.tokens, 170);
  assert.equal(summary.counts.get("calls").total, 4);
  assert.equal(summary.expenses, 0.03);
  assert.equal(snapshot.sources[1].data.usage[0].cacheWrite1h, 4);
  assert.equal(snapshot.sources[2].data.usage[0].reasoning, 20);
  await restart();
  const after = await send("connections", { action: "refresh", id: configs[0].id, force: true });
  assert.equal(after.sources[0].data.usage[0].total, 10);
});

test("retries are idempotent and only strictly richer matching receipts add details", async (t) => {
  const { root, folder } = await prepare(t);
  const a = responses.openai;
  const richer = { ...a, usage: { ...a.usage, output_tokens_details: { reasoning_tokens: 1 } } };
  assert.deepEqual(
    await run(root, [
      record("openai"),
      record("openai"),
      record("openai", richer),
      record("openai"),
      record("openai", a, { ...labels, project: "different" }),
    ]),
    ["saved", "duplicate", "updated", "duplicate", "conflict"],
  );
  const r = { ...responses.anthropic, id: "no-created" };
  assert.deepEqual(await run(root, [["anthropic", r]]), ["saved"]);
  assert.deepEqual(await run(root, [["anthropic", r]]), ["duplicate"]);
  const router = { ...responses.openrouter.data, upstream_id: a.id };
  assert.deepEqual(
    await run(root, [record("openrouter", router), record("openrouter", { ...router, id: "gen-second" })]),
    ["saved", "conflict"],
  );
  const db = new DatabaseSync(join(folder, "openai.sqlite"), { readOnly: true });
  try {
    const result = readRecording(db, "openai");
    assert.equal(result.usage.length, 1);
    assert.equal(result.usage[0].reasoning, 1);
  } finally {
    db.close();
  }
});

test("recorded and exported versions of one request share an identity and cannot double the cost or counters", async (t) => {
  const { root, send } = await prepare(t);
  await mkdir(join(root, ".atlas-usage"), { mode: 0o700 });
  const file = join(root, ".atlas-usage", "openai.json");
  const raw = JSON.stringify({ ...labels, response: responses.openai });
  await writeFile(file, raw);
  const exported = config("openai", "");
  await send("connections", { action: "connect", config: exported });
  assert.deepEqual(await run(root, [record("openai")]), ["saved"]);
  assert.equal(await readFile(file, "utf8"), raw);
  const source = config("openai");
  const snapshot = await send("connections", { action: "connect", config: source });
  assert.equal(snapshot.sources.length, 2);
  assert.equal(snapshot.sources[0].data.usage[0].id, snapshot.sources[1].data.usage[0].id);
  const stats = summarize(readings(undefined, snapshot, "UTC"));
  assert.equal(stats.tokens, 10);
  assert.equal(stats.counts.get("calls").total, 1);
  await send("connections", { action: "connect", config: { ...source, id: randomUUID() } }, 409);
  await send("connections", { action: "edit", config: { ...source, target: "" } }, 409);
});

test("no arbitrary paths, secrets or malformed readings, no creation on a read, and no takeover of foreign data", async (t) => {
  const { root, folder, send } = await prepare(t);
  for (const source of ["openai", "anthropic", "gemini", "openrouterFile"])
    assert(!connectionInfo.safeParse(config(source, "../recorder")).success);
  const state = await send("connections", { action: "connect", config: config("openai") });
  assert.match(state.sources[0].error, /first recording/i);
  const a = responses.openai;
  const bad = [
    ["not-a-provider", a],
    ["../openai", a],
    ["openai", {}],
    record("openai", { ...a, usage: { ...a.usage, total_tokens: 2 } }),
    record("openai", a, { ...labels, agent: "Bearer abcdefghijklmn" }),
    record("openai", { ...a, model: "sk-test-abcdefghijklmn" }),
  ];
  assert.deepEqual(
    await run(root, bad),
    bad.map(() => "invalid"),
  );
  await assert.rejects(lstat(folder), { code: "ENOENT" });
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, "openai.sqlite");
  await writeFile(file, "another application's database", { mode: 0o600 });
  assert.deepEqual(await run(root, [record("openai")]), ["unavailable"]);
  assert.equal(await readFile(file, "utf8"), "another application's database");
  if (process.platform !== "win32") {
    await symlink(file, join(folder, "gemini.sqlite"));
    assert.deepEqual(await run(root, [record("gemini")]), ["unavailable"]);
    assert.equal(await readFile(file, "utf8"), "another application's database");
  }
});

test("bounded indexed reading, untrusted database validation and corrupt-row rejection", async (t) => {
  const { root, folder } = await prepare(t);
  await run(root, [record("openai")]);
  const db = new DatabaseSync(join(folder, "openai.sqlite"));
  try {
    assert.throws(() => readRecording(db, "gemini"));
    const item = JSON.parse(db.prepare("SELECT body FROM readings").get().body);
    const stmt = db.prepare("INSERT INTO readings(id, at, body) VALUES(?,?,?)");
    db.exec("BEGIN");
    for (let i = 0; i < 10000; i++) {
      const row = {
        ...item,
        id: "openai:" + i.toString(16).padStart(20, "0"),
        at: new Date(Date.parse(at) + i + 1).toISOString(),
      };
      stmt.run(row.id, row.at, JSON.stringify(row));
    }
    db.exec("COMMIT");
    const current = readRecording(db, "openai");
    assert.equal(current.usage.length, 10000);
    assert(current.countersPartial);
    assert(!current.usage.some((r) => r.id === item.id));
    const first = current.usage[0];
    const replace = db.prepare("UPDATE readings SET body=? WHERE id=?");
    for (const extra of [
      { cost: 24, kind: "billed" },
      { upstream: "openai:" + "a".repeat(20) },
      { total: 3 },
      { agent: "sk-fake-0123456789abc" },
      { model: "x".repeat(5000) },
    ]) {
      replace.run(JSON.stringify({ ...first, ...extra }), first.id);
      assert.throws(() => readRecording(db, "openai"));
    }
  } finally {
    db.close();
  }
});

test("an incomplete first write, stray journal or linked file is never claimed", async (t) => {
  const { root, folder } = await prepare(t);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const blank = join(folder, "openai.sqlite");
  await writeFile(blank, "", { mode: 0o600 });
  const stray = join(folder, "gemini.sqlite-journal");
  await writeFile(stray, "do not replace", { mode: 0o600 });
  const [a, b] = await run(root, [record("openai"), record("gemini")]);
  assert(["busy", "unavailable"].includes(a));
  assert.equal(b, "unavailable");
  assert.equal((await lstat(blank)).size, 0);
  assert.equal(await readFile(stray, "utf8"), "do not replace");
  await assert.rejects(lstat(join(folder, "gemini.sqlite")), { code: "ENOENT" });
  await run(root, [record("anthropic")]);
  const dir = join(folder, "anthropic.sqlite");
  const db = new DatabaseSync(dir);
  db.exec("CREATE TRIGGER sqliteX AFTER INSERT ON readings BEGIN DELETE FROM readings; END");
  db.close();
  assert.deepEqual(await run(root, [record("anthropic", { ...responses.anthropic, id: "changed" })]), [
    "unavailable",
  ]);
  const after = new DatabaseSync(dir, { readOnly: true });
  try {
    assert.equal(after.prepare("SELECT COUNT(*) AS n FROM readings").get().n, 1);
  } finally {
    after.close();
  }
});

test("independent app processes serialize overlapping responses, report lock contention, and preserve the original project", async (t) => {
  const { root, folder } = await prepare(t);
  const items = Array.from({ length: 14 }, (_, i) =>
    record("openai", { ...responses.openai, id: "concurrent-" + i }),
  );
  const calls = await Promise.all([run(root, items), run(root, items.slice().reverse()), run(root, items)]);
  const statuses = calls.flat();
  assert(
    statuses.every((s) => ["busy", "saved", "duplicate"].includes(s)),
    statuses.join(","),
  );
  const retry = await run(root, items);
  assert(retry.every((s) => s === "duplicate" || s === "saved"));
  assert.equal([...statuses, ...retry].filter((s) => s === "saved").length, items.length);
  const locked = new DatabaseSync(join(folder, "openai.sqlite"));
  try {
    assert.equal(readRecording(locked, "openai").usage.length, items.length);
    locked.exec("BEGIN IMMEDIATE");
    assert.deepEqual(await run(root, [record("openai")]), ["busy"]);
    locked.exec("ROLLBACK");
    assert.equal(readRecording(locked, "openai").usage.length, items.length);
  } finally {
    locked.close();
  }
  assert.deepEqual(await run(root, [record("openai", items[0][1], { ...labels, project: "Override" })]), [
    "conflict",
  ]);
  assert.deepEqual(
    await run(root, [record("openai", items[0][1], { ...labels, project: "Invisible\u200Blabel" })]),
    ["invalid"],
  );
});
