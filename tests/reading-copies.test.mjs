import { test } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";
const { readings, summarize, csv } = await moduleAt("src/shared/analytics.ts");
const { attributeReadings, projectReview } = await moduleAt("src/shared/attribution.ts");
const { newPlanner } = await moduleAt("src/shared/planner.ts");
const { readApiUsage } = await moduleAt("src/integrations/api-usage.ts");
const { parseProposal } = await moduleAt("src/shared/setup-plan.ts");
const at = "2026-03-03T22:39:13.019Z";
const msg = {
  role: "assistant",
  type: "message",
  id: "msg_ab",
  model: "claude-sonnet-4-6",
  usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
};
const source = (source, r) => ({
  config: { id: source, source, label: source, enabled: true },
  data: { usage: [r] },
});
const plan = newPlanner();
plan.rates.push({
  data: {
    id: "rate",
    source: "claude",
    model: msg.model,
    provider: "Anthropic",
    from: "2026-01-01",
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  },
});
const projects = [
  { name: "A", directories: [{ key: "f".repeat(64), label: "local project" }] },
  { name: "B" },
];
const exported = (project, session) =>
  readApiUsage("anthropic", JSON.stringify({ response: msg, at, project, session })).usage[0];
const via = {
  model: "anthropic/claude-sonnet-4-6",
  id: "gen-1",
  upstream_id: msg.id,
  created_at: at,
  native_tokens_prompt: 100,
  native_tokens_completion: 10,
  native_tokens_cached: 0,
  is_byok: false,
  total_cost: 0.02,
};
const router = (r) =>
  readApiUsage("openrouterFile", JSON.stringify({ project: "B", session: "router", response: r })).usage[0];
const a = source("claude", { ...exported("folder", "a"), pathKeys: ["f".repeat(64)] });
const b = source("anthropic", exported("B", "b"));
const c = source("openrouterFile", router(via));
const run = (sources, custom = plan) => attributeReadings(readings(custom, { sources }, "UTC"), projects);
test("three matching readings count once, independent of order, with cost and conflicting attribution visible", () => {
  const [primary] = run([a, b, c]);
  for (const order of [
    [c, b, a],
    [a, c, b],
    [b, c, a],
    [c, a, b],
    [b, a, c],
  ]) {
    const rows = run(order);
    assert.deepEqual(rows, [primary]);
    assert.deepEqual(primary.projectCandidates, ["A", "B"]);
    assert.equal(primary.copies, 3);
    assert.equal(primary.project, "");
    assert.equal(primary.equivalent, 0.00045);
    assert.equal(summarize(rows).tokens, 110);
    assert.equal(summarize(rows).expenses, 0.02);
    assert.equal(projectReview(rows).unresolved.length, 1);
  }
  assert.equal(run([c, a])[0].project, "");
  assert.equal(run([a, source("anthropic", exported("A", "b"))])[0].project, "A");
  assert.throws(() => readApiUsage("openrouterFile", JSON.stringify([via, { ...via, id: "gen-2" }])));
  const [safe] = run([a, c, source("openrouterFile", router({ ...via, id: "gen-2", total_cost: 0.3 }))]);
  assert(safe.conflict);
  assert.equal(safe.cost, null);
  assert.equal(safe.equivalent, undefined);
});
test("manual corrections win across copies. Conflicting saved assignments need review", () => {
  const fix = (s, project) => ({
    data: {
      id: randomUUID(),
      source: s.config.source,
      origin: s.config.id,
      session: s.data.usage[0].session,
      project,
    },
  });
  const assignments = [fix(b, "B")];
  for (const sources of [
    [b, a, c],
    [c, a, b],
  ]) {
    const [r] = run(sources, { ...plan, assignments });
    assert.equal(r.project, "B");
    assert(r.projectOverride);
    assert.equal(r.equivalent, 0.00045);
    assert.equal(r.cost, 0.02);
  }
  const [ambiguous] = run([a, b, c], { ...plan, assignments: [...assignments, fix(a, "A")] });
  assert.deepEqual(ambiguous.projectCandidates, ["A", "B"]);
  assert.equal(ambiguous.project, "");
});
test("bad subsets, plain credential metadata and setup fields are rejected without leaking text", () => {
  const record = {
    object: "response",
    model: "test",
    id: "resp_ab",
    usage: { input_tokens: 70, total_tokens: 110, input_tokens_details: { cached_tokens: 100 } },
  };
  const open = (project = "Scope") =>
    readApiUsage("openai", JSON.stringify({ response: record, at, project }));
  assert.throws(() => open());
  record.usage.input_tokens_details.cached_tokens = 70;
  const valid = open();
  assert.equal(valid.usage[0].total, 110);
  const gemini = {
    modelVersion: "fixture",
    responseId: "fake",
    usageMetadata: {
      totalTokenCount: 110,
      promptTokenCount: 70,
      candidatesTokenCount: 90,
      cachedContentTokenCount: 100,
      thoughtsTokenCount: 30,
    },
  };
  assert.throws(() => readApiUsage("gemini", JSON.stringify({ response: gemini, at })));
  const sentinel = "example-credential-marker";
  for (const prefix of ["Bearer ", "Test :Bearer ", "Review Slack xoxb-", "review|ghp_", "?token="]) {
    const title = prefix + sentinel;
    assert.throws(() =>
      parseProposal(JSON.stringify({ version: 1, aims: ["plan"], create: { tasks: [{ title }] } })),
    );
    assert.throws(() => open(title));
    assert(!csv([{ ...valid.usage[0], project: title }]).includes(sentinel));
  }
});
test("future entries are rejected atomically and old imported ones do not inflate totals", async (t) => {
  const { send } = await isolated(t);
  const data = {
    id: randomUUID(),
    at: "2099-12-01T10:00:00Z",
    provider: "fixture",
    agent: "",
    project: "Test",
    model: "",
    session: "",
    input: 10,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    kind: "billed",
    cost: 50,
  };
  for (const change of [
    { action: "usage", data },
    { action: "usageImport", id: randomUUID(), entries: [{ ...data, id: randomUUID(), at }, data] },
  ]) {
    await send("planner", { requestId: randomUUID(), expectedRevision: 0, change }, 400);
  }
  assert.equal((await send("planner")).usage.length, 0);
  assert.equal(run([], { ...plan, usage: [{ data }] }).length, 0);
});
