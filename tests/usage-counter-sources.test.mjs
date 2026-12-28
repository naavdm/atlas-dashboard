import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile, truncate, appendFile, utimes, rename } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";

const { parseLog, mergeLogs, manifest } = await moduleAt("src/integrations/usage-index.ts");
const { sharedReadings } = await moduleAt("src/shared/usage-cache.ts");
const { packSources, trackUsage } = await moduleAt("src/integrations/wire.ts");
const { sourceWatch, unpackSources, connectionPayload } = await moduleAt("src/shared/connections.ts");

const privateText = "synthetic-omit-me";
const record = (id, session = "one", folder = "sample", output = 7, input = 10) =>
  JSON.stringify({
    type: "assistant",
    sessionId: session,
    timestamp: new Date(1735815845000 + id * 1000).toISOString(),
    cwd: "/local/" + privateText + "/" + folder,
    message: {
      id: privateText + id,
      role: "assistant",
      content: privateText,
      model: "test",
      usage: { input_tokens: input, output_tokens: output },
    },
  });
const config = (source = "claude") => ({
  id: randomUUID(),
  label: "Example",
  enabled: true,
  source,
  minutes: 0,
  target: source === "codex" ? "cli" : "",
  pathMatching: true,
});
const connections = (config, data) => ({
  preview: false,
  secureStorage: false,
  homeAvailable: true,
  sources: [{ config, auth: "none", checked: null, updated: null, error: null, data }],
});

test("copied Claude messages count once and withhold ambiguous ownership regardless of file and append order", () => {
  const first = record(1);
  const resumed = record(1, "other", "fork", 8);
  const sub = record(1, "subagent", "subfolder");
  const logs = [first, resumed, sub].map((text, i) => ({
    key: String(i),
    counters: parseLog(text, i === 2, true),
  }));
  const main = mergeLogs({ logs, partial: false });
  const row = main.payload.usage[0];
  assert.equal(main.payload.coverage.duplicates, 2);
  assert.equal(main.payload.coverage.conflicts, 1);
  assert.equal(main.payload.usage.length, 1);
  assert.equal(row.total, 18);
  assert(row.conflict);
  assert.equal(row.session, "");
  assert.equal(row.activity, undefined);
  assert.equal(row.project, "");
  assert.equal(row.pathKeys, undefined);
  assert.match(main.payload.warnings.join(" "), /conflicting copies/);
  assert(!JSON.stringify(main.payload).includes(privateText));
  const reversed = mergeLogs({ logs: [{ key: "1" }, { key: "2" }, { key: "0" }], partial: false }, main);
  assert.deepEqual(reversed.payload.usage, [row]);
  assert.deepEqual(parseLog([resumed, first, sub].join("\n"), false, true).rows, [row]);
  const surviving = mergeLogs({ logs: [{ key: "0" }], partial: false }, main);
  assert.deepEqual(surviving.payload.usage, logs[0].counters.rows);
  const changed = parseLog([first, record(1, "one", "sample", 9)].join("\n"), false, true).rows[0];
  assert.equal(changed.total, 19);
  assert(!changed.conflict);
  const split = parseLog([first, record(1, "one", "sample", 6, 11)].join("\n"), false, true).rows[0];
  assert.equal(split.total, 17);
  assert.equal(split.input, null);
  assert.equal(split.output, null);

  const cfg = config();
  const assignment = {
    data: {
      source: "claude",
      origin: cfg.id,
      session: surviving.payload.usage[0].session,
      project: "Manual",
    },
  };
  const plan = {
    usage: [],
    assignments: [assignment],
    rules: [
      {
        data: {
          id: randomUUID(),
          origin: cfg.id,
          field: "agent",
          match: "Claude Code",
          project: "Rule",
        },
      },
    ],
  };
  const ambiguous = sharedReadings(plan, connections(cfg, main.payload), "UTC")[0];
  assert.equal(ambiguous.project, "");
  assert.equal(ambiguous.rule, undefined);
  assert.equal(ambiguous.attribution, "Conflicting source records");
  const sameSession = parseLog([first, record(1, "one", "other-folder")].join("\n"), false, true);
  const correction = sharedReadings(
    plan,
    connections(cfg, { ...main.payload, usage: sameSession.rows }),
    "UTC",
  )[0];
  assert(correction.conflict);
  assert.equal(correction.project, "Manual");
  assert.equal(correction.attribution, "Session assignment");
});

test("a skipped input cannot certify a complete scan or reuse a previous manifest", () => {
  const counters = parseLog(record(1) + "\n{", false, false);
  const dirty = mergeLogs({ logs: [{ key: "a", counters }], scanKey: "scan", partial: false });
  assert.equal(dirty.scanKey, undefined);
  assert.equal(manifest(dirty).size, 0);
  assert.throws(() => mergeLogs({ logs: [], scanKey: "scan", reuseScan: true, partial: false }, dirty));
  const capped = mergeLogs({
    logs: [{ key: "b", counters: { ...counters, skipped: 0, partial: true } }],
    scanKey: "new",
    partial: true,
  });
  assert.equal(manifest(capped).size, 0);
  assert.throws(() => mergeLogs({ logs: [], scanKey: "old", reuseScan: true, partial: true }, capped));
  const warm = mergeLogs({ logs: [], scanKey: "new", reuseScan: true, partial: true }, capped);
  assert(warm.payload.coverage.partial);
  assert.equal(warm.payload.coverage.reused, 1);
  assert.equal(warm.payload.usage, capped.payload.usage);
});

test("usage updates preserve exact order, only accept the correct base and never pin stale rows", () => {
  const cfg = config();
  const usage = parseLog(Array.from({ length: 80 }, (_, i) => record(i)).join("\n"), false, true).rows;
  const first = connectionPayload.parse({ summary: "First", usage });
  const watch = (current, before) => packSources(connections(cfg, current), sourceWatch(before));
  const initial = unpackSources(watch(first));
  const second = {
    ...first,
    usage: [{ ...usage[0], total: 27, output: 17 }, ...usage.slice(1, 60).reverse(), ...usage.slice(61)],
  };
  trackUsage(first, second);
  const patch = watch(second, initial);
  assert.equal(patch.sources[0].data.usage.length, 1);
  assert.equal(sourceWatch(patch), sourceWatch());
  assert.throws(() => unpackSources(watch(second, unpackSources(patch, initial)), patch));
  assert.equal(patch.sources[0].usagePatch.order.length, 79);
  const restored = unpackSources(patch, initial);
  assert.deepEqual(restored.sources[0].data, second);
  assert.equal(restored.sources[0].data.usage[1], initial.sources[0].data.usage[59]);
  assert(!("usagePatch" in restored.sources[0]));
  const short = watch(second, restored);
  assert.equal(short.sources[0].data, null);
  assert.deepEqual(unpackSources(short, restored), restored);
  const next = { ...second, summary: "Status changed" };
  trackUsage(second, next);
  const metadata = watch(next, restored);
  assert.equal(metadata.sources[0].usagePatch.order, undefined);
  assert.equal(unpackSources(metadata, restored).sources[0].data.usage, restored.sources[0].data.usage);
  assert.equal(watch(next, initial).sources[0].data.usage.length, 79);
  assert.equal(packSources(connections(cfg, next), "sources-v1.").sources[0].data.usage.length, 79);
  assert.throws(() => unpackSources(patch));
  for (const change of [
    (s) => (s.config.id = randomUUID()),
    (s) => (s.config.enabled = false),
    (s) => (s.config.pathMatching = false),
    (s) => (s.data = null),
    (s) => (s.payloadTag = s.usagePatch.from),
    (s) => (s.usagePatch.order = [-1, 2, 2]),
    (s) => (s.usagePatch.order = [-1, 100]),
    (s) => (s.usagePatch.order = [-1, -1, 0]),
    (s) => (s.usagePatch.order = [0]),
    (s) => delete s.usagePatch.order,
  ]) {
    const bad = structuredClone(patch);
    change(bad.sources[0]);
    assert.throws(() => unpackSources(bad, initial));
  }
});

test("reading reuse ignores unrelated checks but respects source changes, jobs, assignments and future entries", (t) => {
  const cfg = config(),
    plan = { usage: [], assignments: [] };
  const time = Date.now();
  let now = time;
  t.mock.method(Date, "now", () => now);
  const a = parseLog(record(1), false, false).rows[0];
  const future = { ...a, id: "future", at: new Date(time + 1000).toISOString() };
  const data = { usage: [a, future], jobs: [{ id: "job", name: "Build" }] };
  const first = sharedReadings(plan, connections(cfg, data), "UTC");
  assert.equal(first.length, 1);
  const other = connections(cfg, { ...data, jobs: [{ id: "job", name: "Build", status: "active" }] });
  other.sources[0].checked = time + 10;
  assert.equal(sharedReadings(plan, other, "UTC"), first);
  now += 1000;
  const current = sharedReadings(plan, other, "UTC");
  assert.equal(current.length, 2);
  assert.notEqual(current, first);
  const renamed = connections(cfg, { ...data, jobs: [{ id: "job", name: "Publish" }] });
  const updated = sharedReadings(plan, renamed, "UTC");
  assert.notEqual(updated, current);
  const changed = sharedReadings(plan, connections({ ...cfg, label: "Label" }, data), "UTC");
  assert.equal(changed[0].label, "Label");
  assert.equal(sharedReadings(plan, connections({ ...cfg, enabled: false }, data), "UTC").length, 0);
  now = time;
  assert.equal(sharedReadings(plan, other, "UTC").length, 1);
});

async function session(t, source = "claude") {
  const local = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = local.root;
  t.after(() => {
    if (old === undefined) delete process.env.ATLAS_USER_HOME;
    else process.env.ATLAS_USER_HOME = old;
  });
  const cfg = config(source);
  let before;
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  async function check(command) {
    now += 2000;
    const cmd =
      command ??
      (before ? { action: "refresh", force: true, id: cfg.id } : { action: "connect", config: cfg });
    const reply = await local.send("connections", cmd, 200, { "X-Atlas-Watch": sourceWatch(before) });
    assert(!JSON.stringify(reply).includes(privateText));
    before = unpackSources(reply, before);
    const source = before.sources[0];
    assert.equal(source.error, null);
    return { data: source.data, raw: reply.sources[0] };
  }
  return { ...local, check, cfg };
}

test("older active projects and large-file tails remain visible, then disappear when removed", async (t) => {
  const { root, check } = await session(t);
  const base = join(root, ".claude", "projects"),
    dir = join(base, "older"),
    file = join(dir, "active.jsonl");
  await mkdir(dir, { recursive: true });
  await writeFile(file, record(0));
  await utimes(dir, 1200, 1200);
  for (let i = 0; i < 101; i++) await mkdir(join(base, "sibling" + i));
  await truncate(file, 32 * 1024 * 1024 + 1);
  await appendFile(file, "\n" + record(1) + "\n");
  const { data } = await check();
  assert.equal(data.usage.length, 1);
  assert.equal(data.coverage.skipped, 0);
  assert(data.coverage.partial);
  assert.match(data.warnings.join(" "), /large transcript/);
  assert.equal((await check()).data.coverage.reused, 1);
  await appendFile(file, record(2) + "\n");
  assert.equal((await check()).data.usage.length, 2);
  await rename(file, file + ".off");
  const removed = (await check()).data;
  assert.equal(removed.usage.length, 0);
  assert.equal(removed.coverage.partial, false);
});

test("over-cap transcripts reuse only exact results, expire on append and clear when matching is turned off", async (t) => {
  const { root, check, cfg } = await session(t);
  const dir = join(root, ".claude", "projects", "sample"),
    file = join(dir, "large.jsonl");
  await mkdir(dir, { recursive: true });
  await writeFile(file, Array.from({ length: 10001 }, (_, i) => record(i)).join("\n") + "\n");
  const first = (await check()).data;
  assert.equal(first.usage.length, 10000);
  assert(first.coverage.partial);
  assert(first.usage[0].pathKeys?.length);
  const second = await check();
  assert.equal(second.data.usage, first.usage);
  assert.equal(second.data.coverage.reused, 1);
  assert.equal(second.raw.data.usage.length, 0);
  await appendFile(file, record(10001, "new", "recent") + "\n");
  const changed = await check();
  assert.equal(changed.raw.data.usage.length, 1);
  assert.equal(changed.data.usage.length, 10000);
  assert.equal(changed.data.usage[0].project, "recent");
  assert.equal(changed.data.usage[1], first.usage[0]);
  assert.equal(changed.data.coverage.reused, 0);
  assert.equal((await check()).data.coverage.reused, 1);
  await writeFile(file, record(1) + "\n{");
  const partial = await check();
  assert.equal(partial.data.usage.length, 1);
  assert.equal(partial.data.coverage.skipped, 1);
  assert.equal((await check()).data.coverage.reused, 0);
  await writeFile(file, record(2) + "\n");
  const off = await check({ action: "edit", config: { ...cfg, pathMatching: false } });
  assert.equal(off.data.coverage.reused, 0);
  assert.equal(off.raw.usagePatch, undefined);
  assert.equal(off.data.usage[0].pathKeys, undefined);
});

test("a database read keeps fresh metadata and detects a single changed counter in a large snapshot", async (t) => {
  const { root, check } = await session(t, "codex");
  const dir = join(root, ".codex");
  await mkdir(dir);
  const db = new DatabaseSync(join(dir, "state_5.sqlite"));
  try {
    db.exec(
      "CREATE TABLE threads(id TEXT PRIMARY KEY,model_provider,cwd,model,tokens_used,created_at,updated_at)",
    );
    const add = db.prepare("INSERT INTO threads VALUES(?,?,?,?,?,?,?)");
    for (let i = 0; i < 90; i++)
      add.run("test-" + i, "Test", "/local/" + privateText + "/a", "demo", 100, 1735815845, 1735815900 + i);
    const first = (await check()).data;
    assert.equal(first.usage.length, 90);
    const warm = await check();
    assert.equal(warm.raw.data, null);
    assert.equal(warm.data.usage, first.usage);
    db.exec("UPDATE threads SET tokens_used=200,updated_at=1735816900 WHERE id='test-5'");
    const update = await check();
    assert.equal(update.raw.data.usage.length, 1);
    assert.equal(update.data.usage[0].total, 200);
    assert.equal(update.data.usage.length, 90);
  } finally {
    db.close();
  }
});

test("disabling a disclosure setting, pausing and reconnecting invalidate previous usage references", async (t) => {
  const { root, check, cfg } = await session(t);
  const dir = join(root, ".claude", "projects", "sample");
  const sub = join(dir, "session", "subagents");
  await mkdir(sub, { recursive: true });
  await writeFile(join(dir, "session.jsonl"), Array.from({ length: 80 }, (_, i) => record(i)).join("\n"));
  await writeFile(join(sub, "agent-1.jsonl"), record(90, "nested"));
  const edit = (changes) => check({ action: "edit", config: { ...cfg, ...changes } });
  const first = (await check()).data;
  assert.equal(first.usage.length, 80);
  const extra = await edit({ subagents: true });
  assert.equal(extra.data.usage.length, 81);
  assert(extra.data.usage.some((r) => r.activity === "subagent"));
  assert.equal(extra.raw.usagePatch, undefined);
  assert.equal(extra.data.coverage.reused, 0);
  const off = await edit({ pathMatching: false });
  assert.equal(off.raw.usagePatch, undefined);
  assert.equal(off.data.coverage.reused, 0);
  assert.equal(off.data.usage.length, 80);
  assert(off.data.usage.every((r) => !r.pathKeys && !r.activity));
  const paused = await edit({ enabled: false });
  assert.equal(paused.data, null);
  assert.equal(paused.raw.payloadTag, undefined);
  const restarted = await edit({});
  assert.equal(restarted.raw.usagePatch, undefined);
  assert.equal(restarted.data.coverage.reused, 0);
  assert(restarted.data.usage.every((r) => r.pathKeys?.length));
  const connected = await check({ action: "connect", config: cfg });
  assert.equal(connected.raw.usagePatch, undefined);
  assert.equal(connected.data.coverage.reused, 0);
  assert.notEqual(connected.raw.payloadTag, restarted.raw.payloadTag);
});
