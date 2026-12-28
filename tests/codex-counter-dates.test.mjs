import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, mkdir, writeFile, readFile, symlink, link, rm, rename } from "node:fs/promises";
import { moduleAt } from "./modules.mjs";
import { isolated } from "./local.mjs";

const { inspectRollout } = await moduleAt("src/integrations/codex-dates.ts");
const { selectedCounter, counterDatesReply } = await moduleAt("src/shared/counter-dates.ts");
const endpoint = "codex-counter-dates";
const zone = "Europe/Amsterdam";
const event = (timestamp, total, extra = {}) =>
  JSON.stringify({
    timestamp,
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          total_tokens: total,
          input_tokens: total - 10,
          output_tokens: 10,
          cached_input_tokens: 3,
          reasoning_output_tokens: 1,
          ...extra,
        },
      },
    },
  }) + "\n";
const first = event("2026-03-28T22:43:00Z", 100);
const next = event("2026-03-28T22:54:00Z", 180);
const midnight = event("2026-03-28T23:02:00Z", 215);
const last = event("2026-03-29T22:00:00Z", 400);
const privateText = "SYNTHETIC-PRIVATE-DO-NOT-RETURN";
const ignored = JSON.stringify({ type: "response_item", payload: { message: privateText + last } }) + "\n";
const one = first.replace(',"type":', ',"sequence":12,"type":').trimEnd() + "\r\n";
const extended = last.replace(
  "}}}}\n",
  '},"model_context_window":32000},"rate_limits":{"label":"' + privateText + '"}}}\n',
);
const log =
  ignored +
  one +
  next +
  midnight +
  event("2026-03-29T00:15:00Z", 235) +
  event("2026-03-29T01:35:00Z", 385).repeat(2) +
  extended +
  ignored;
const answer = {
  first: "2026-03-28",
  last: "2026-03-30",
  tail: false,
  opening: 100,
  across: 50,
  days: [
    ["2026-03-28", 80],
    ["2026-03-29", 170],
  ],
  total: 400,
};
const row = {
  at: "2026-03-30T00:00:00.000Z",
  total: 400,
  input: null,
  output: null,
  cacheRead: null,
  cacheWrite: null,
  reasoning: null,
};

async function fixture(t, root) {
  if (!root) {
    root = await mkdtemp(join(tmpdir(), "atlas-date-"));
    t.after(() => rm(root, { recursive: true, force: true }));
  }
  const id = randomUUID(),
    dir = join(root, ".codex");
  const sub = join(dir, "sessions", "2026", "03", "28");
  const file = join(sub, "rollout-2026-03-28T23-04-00-" + id + ".jsonl");
  await mkdir(sub, { recursive: true });
  await writeFile(file, log);
  return {
    id,
    dir,
    file,
    read: (patch = {}, path = file) => inspectRollout(dir, id, path, { ...row, ...patch }, zone),
  };
}

test("Cumulative differences reconcile separately from undated and cross-midnight balances through DST", async (t) => {
  const { file, read, id, dir } = await fixture(t);
  assert.deepEqual(await read(), answer);
  assert.deepEqual(await inspectRollout(dir, id, file, row, "UTC"), {
    ...answer,
    last: "2026-03-29",
    across: 20,
    days: [
      ["2026-03-28", 115],
      ["2026-03-29", 165],
    ],
  });
  assert.deepEqual(await read({ input: 390, output: 10, cacheRead: 3, reasoning: 1 }), answer);
  await assert.rejects(read({ input: 389 }));
  await writeFile(file, first + "x".repeat(256 * 1024) + "\n" + next + last);
  assert.deepEqual(await read(), { ...answer, tail: true, opening: 180, across: 220, days: [] });
  await writeFile(file, event("2026-10-25T00:45:00Z", 100) + event("2026-10-25T01:05:00Z", 400));
  assert.deepEqual((await read({ at: "2026-10-26T01:05:00.000Z" })).days, [["2026-10-25", 300]]);
  for (const patch of [
    { opening: 120 },
    { total: 399 },
    {
      days: [
        ["2026-03-28", 80],
        ["2026-03-28", 170],
      ],
    },
    { path: file },
  ]) {
    assert.equal(counterDatesReply.safeParse({ ...answer, ...patch }).success, false);
  }
});

test("Never synthesize opening spend, repair invalid counts or trust embedded, unbounded or partial evidence", async (t) => {
  const { file, read } = await fixture(t);
  for (const [name, bytes] of Object.entries({
    single: ignored + last,
    empty: "",
    noMovement: last + last,
    unclosed: first + last.trimEnd(),
    decreased: next + event("2026-03-28T22:55:00Z", 120) + last,
    backwards: next + first + last,
    changedAtOnce: first + next.replace("22:54", "22:43") + last,
    invalid: first.replace("03-28", "02-31") + last,
    nan: first.replace(":100", ":1e309") + last,
    incompatible: first.replace(":90", ":91") + last,
    shadow: first.replace(":100", ':100,"total_tokens":400') + last,
    partial: first + next.replace(',"output_tokens":10', "") + last,
    malformed: first.replace("}}}}", "}}}") + last,
    missing: last.replace("2026", "2034") + last,
    componentReset: first + event("2026-03-28T22:54:00Z", 180, { cached_input_tokens: 2 }) + last,
    newCounter: first + event("2026-03-28T22:54:00Z", 180, { extra_tokens: 1 }) + last,
    nested: JSON.stringify({ x: JSON.parse(first) }) + "\n" + last,
    duplicatePayload: first.replace("}}}}", ' }}},"payload":{}}') + last,
    cap: first.repeat(1025) + last,
  })) {
    await writeFile(file, bytes);
    await assert.rejects(read(), name);
  }
  await writeFile(file, log);
  await assert.rejects(read({ startedAt: "2026-03-29T00:00:00.000Z" }));
  await assert.rejects(read({ at: "2026-03-29T21:59:58.000Z" }));
  await assert.rejects(read({ total: 399 }));
  await assert.rejects(read({ total: 401 }));
});

test("A database filename can select only this one regular, canonical, single-link rollout", async (t) => {
  const { file, read, id, dir } = await fixture(t);
  await assert.rejects(read({}, file.replace(id, randomUUID())));
  await assert.rejects(read({}, file.replace("sessions", "sessions/../sessions")));
  await assert.rejects(read({}, file.replace("sessions", "other")));
  await assert.rejects(read({}, file.slice(dir.length + 1)));
  const other = join(dir, "example.txt");
  await link(file, other);
  await assert.rejects(read());
  if (process.platform !== "win32") {
    await rm(file);
    await symlink(other, file);
    await assert.rejects(read());
    await rm(file);
    await rename(other, file);
    await rename(join(dir, "sessions"), join(dir, "shadow"));
    await symlink(join(dir, "shadow"), join(dir, "sessions"));
    await assert.rejects(read());
  }
});

async function setup(t, breakdown = false) {
  const local = await isolated(t);
  const old = process.env.ATLAS_USER_HOME,
    preview = process.env.ATLAS_PREVIEW;
  process.env.ATLAS_USER_HOME = local.root;
  delete process.env.ATLAS_PREVIEW;
  t.after(() => {
    if (old === undefined) delete process.env.ATLAS_USER_HOME;
    else process.env.ATLAS_USER_HOME = old;
    if (preview === undefined) delete process.env.ATLAS_PREVIEW;
    else process.env.ATLAS_PREVIEW = preview;
  });
  const { dir, id, file } = await fixture(t, local.root);
  const state = join(dir, "state_5.sqlite");
  const db = new DatabaseSync(state);
  db.exec(
    "CREATE TABLE threads(id TEXT,tokens_used INTEGER,updated_at INTEGER,rollout_path TEXT, cwd TEXT, model TEXT, title TEXT)",
  );
  db.prepare("INSERT INTO threads VALUES (?,?,?,?,?,?,?)").run(
    id,
    400,
    Date.parse(row.at) / 1000,
    file,
    "/synthetic/" + privateText + "/tools",
    "Demo",
    privateText,
  );
  db.close();
  const config = {
    id: randomUUID(),
    label: "Work",
    source: "codex",
    target: "cli",
    enabled: true,
    minutes: 0,
    pathMatching: true,
    intervals: true,
    intervalDetails: true,
    breakdown,
  };
  const sources = await local.send("connections", { action: "connect", config });
  const source = sources.sources[0];
  assert.equal(source.error, null);
  const record = source.data.usage[0];
  assert(record.pathKeys?.length > 0);
  const request = {
    source: config.id,
    connectionRevision: source.configRevision,
    id: record.id,
    at: record.at,
    total: record.total,
    updated: source.updated,
    consent: "read-one-counter-tail",
    plannerRevision: (await local.send("planner")).revision,
    todoRevision: (await local.send("todos")).revision,
    project: "",
    zone,
  };
  return { ...local, config, id, file, state, sources, request };
}

test("A single approved record returns only daily counts, changes no state and never accepts a path or bulk input", async (t) => {
  const { send, root, companyId, id, file, request, sources } = await setup(t);
  const stored = join(root, companyId, "connections.json");
  const prior = await readFile(stored);
  for (const payload of [
    { ...request, consent: undefined },
    { ...request, consent: true },
    { ...request, path: file },
    { ...request, id },
    { ...request, zone: "/etc" },
    [request],
    { ...request, total: -1 },
  ])
    await send(endpoint, payload, 400);
  await send(endpoint, undefined, 404);
  await send("/api/workspace/atlas/owner/" + endpoint + "/" + randomUUID(), request, 404);
  const result = await send(endpoint, request);
  assert.deepEqual(result, answer);
  for (const secret of [
    privateText,
    id,
    root,
    file,
    request.id,
    request.source,
    sources.sources[0].data.usage[0].pathKeys[0],
  ])
    assert(!JSON.stringify(result).includes(secret));
  await send(endpoint, request, 429);
  assert.deepEqual(await readFile(stored), prior);
  assert.deepEqual(await send("connections"), sources);
  assert.equal(await readFile(file, "utf8"), log);
  const s = sources.sources[0];
  for (const patch of [
    { error: "Failed" },
    { data: { ...s.data, countersPartial: true } },
    { data: { ...s.data, usage: [...s.data.usage, ...s.data.usage] } },
  ]) {
    assert.equal(selectedCounter({ ...sources, sources: [{ ...s, ...patch }] }, request), undefined);
  }
  assert.equal(
    selectedCounter(
      { ...sources, sources: [s, { ...s, config: { ...s.config, id: randomUUID(), target: "desktop" } }] },
      request,
    ),
    undefined,
  );
  assert.equal(selectedCounter({ ...sources, preview: true }, request), undefined);
});

test("Effective project and exact source revision are checked. Compatible breakdowns stay intact.", async (t) => {
  const { send, request, sources, restart, config } = await setup(t, true);
  const record = sources.sources[0].data.usage[0];
  assert.equal(record.input, 390);
  const plan = await send("planner", {
    requestId: randomUUID(),
    expectedRevision: request.plannerRevision,
    change: {
      action: "assignments",
      data: {
        id: randomUUID(),
        source: "codex",
        origin: request.source,
        session: record.session,
        project: "Unassigned",
      },
    },
  });
  const current = { ...request, plannerRevision: plan.revision };
  await send(endpoint, current, 409);
  await restart();
  const {
    sources: [fresh],
  } = await send("connections", { action: "refresh", id: config.id, force: true });
  const refreshed = {
    ...current,
    project: "Unassigned",
    updated: fresh.updated,
    connectionRevision: fresh.configRevision,
  };
  assert.deepEqual(await send(endpoint, refreshed), answer);
  assert.deepEqual(await send("planner"), plan);
  await restart();
  const edited = await send("connections", { action: "edit", config: { ...config, enabled: false } });
  assert.equal(edited.sources[0].data, null);
  await send(endpoint, refreshed, 409);
  process.env.ATLAS_PREVIEW = "1";
  await restart();
  await send(endpoint, request, 403);
});

for (const [name, sql] of [
  ["changed active total", "UPDATE threads SET tokens_used=401"],
  ["different directory with the same basename", "UPDATE threads SET cwd='/other/tools'"],
  ["ambiguous UUID", "INSERT INTO threads SELECT * FROM threads"],
  ["different model", "UPDATE threads SET model='Other'"],
])
  test("Recheck the live database before attributing counter dates · " + name, async (t) => {
    const { send, request, state } = await setup(t);
    const db = new DatabaseSync(state);
    db.exec(sql);
    db.close();
    const failure = await send(endpoint, request, 422);
    assert(!JSON.stringify(failure).includes(privateText));
  });

test("Rate limit updates and repeated counters never manufacture extra tokens", async (t) => {
  const { file, read } = await fixture(t);
  const empty =
    JSON.stringify({
      timestamp: "2026-03-28T22:49:00Z",
      type: "event_msg",
      payload: { type: "token_count", info: null, rate_limits: { label: privateText } },
    }) + "\n";
  await writeFile(file, first + empty + next + next + last);
  assert.deepEqual(await read(), { ...answer, days: [["2026-03-28", 80]], across: 220 });
  await writeFile(file, first + empty.replace('"info":null', '"info":null,"info":null') + last);
  await assert.rejects(read());
  await writeFile(file, one.replace('"sequence":12', '"sequence":01') + last);
  await assert.rejects(read());
});

test("An open SQLite WAL and a subsequent restart preserve the same verified deltas", async (t) => {
  const { send, request, state, restart, config } = await setup(t);
  const writer = new DatabaseSync(state);
  try {
    writer.exec("PRAGMA journal_mode=WAL; UPDATE threads SET title='unrelated';");
    assert.deepEqual(await send(endpoint, request), answer);
  } finally {
    writer.close();
  }
  await restart();
  const [fresh] = (await send("connections", { action: "refresh", id: config.id, force: true })).sources;
  assert.deepEqual(
    await send(endpoint, { ...request, updated: fresh.updated, connectionRevision: fresh.configRevision }),
    answer,
  );
});

test("A stale approval cannot read a different revision of the same source", async (t) => {
  const { send, request, config } = await setup(t);
  const [changed] = (await send("connections", { action: "edit", config: { ...config, label: "Renamed" } }))
    .sources;
  assert.notEqual(changed.configRevision, request.connectionRevision);
  await send(endpoint, request, 409);
});
