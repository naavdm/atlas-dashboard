import { test } from "node:test";
import { randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { isolated } from "./local.mjs";
import { moduleAt } from "./modules.mjs";
const { readApiUsage } = await moduleAt("src/integrations/api-usage.ts");
const { readings, summarize } = await moduleAt("src/shared/analytics.ts");

const privateText = "SENSITIVE";
const at = "2026-03-08T01:30:00Z";
const created_at = Date.parse(at) / 1000;
const openai = {
  id: privateText,
  object: "response",
  model: "model",
  created_at,
  output: [privateText],
  usage: {
    input_tokens: 60,
    output_tokens: 101,
    total_tokens: 161,
    input_tokens_details: { cached_tokens: 30, cache_write_tokens: 10 },
    output_tokens_details: { reasoning_tokens: 20 },
  },
};
const chat = {
  id: "x",
  object: "chat.completion",
  created: created_at,
  choices: [privateText],
  usage: {
    prompt_tokens: 130,
    completion_tokens: 70,
    total_tokens: 200,
    prompt_tokens_details: { cached_tokens: 100 },
    completion_tokens_details: { reasoning_tokens: 40 },
  },
};
const anthropic = {
  agent: "Build",
  project: "Project",
  session: privateText,
  at,
  response: {
    type: "message",
    id: "a",
    model: "test",
    content: [privateText],
    usage: {
      input_tokens: 11,
      output_tokens: 35,
      cache_creation_input_tokens: 20,
      cache_read_input_tokens: 32,
    },
  },
};
const gemini = {
  createTime: at,
  responseId: "gemini-record",
  modelVersion: "fixture",
  candidates: [privateText],
  usageMetadata: {
    promptTokenCount: 40,
    candidatesTokenCount: 12,
    thoughtsTokenCount: 20,
    cachedContentTokenCount: 28,
    totalTokenCount: 72,
  },
};
test("OpenAI input and output already include cached tokens and reasoning. JSONL deduplication and body removal", () => {
  const results = readApiUsage("openai", [openai, chat, chat].map((v) => JSON.stringify(v)).join("\n"));
  assert.equal(results.usage.length, 2);
  assert.equal(summarize(results.usage).tokens, 361);
  assert.equal(summarize(results.usage).counts.get("reasoning").total, 60);
  assert.equal(summarize(results.usage).counts.get("cacheRead").total, 130);
  assert(!JSON.stringify(results).includes(privateText));
  assert.equal(results.warnings.length, 2);
});
test("Anthropic cache counters extend the total. Gemini prompt caching and thoughts stay within the provider total", () => {
  const a = readApiUsage("anthropic", JSON.stringify([anthropic]));
  assert.equal(a.usage[0].total, 98);
  assert.equal(a.usage[0].agent, "Build");
  assert.equal(a.usage[0].id, "claude:" + createHash("sha256").update("a").digest("hex").slice(0, 20));
  const g = readApiUsage("gemini", JSON.stringify(gemini));
  assert.equal(g.usage[0].total, 72);
  assert.equal(g.usage[0].reasoning, 20);
  assert.equal(g.usage[0].output, 12);
  assert.equal(g.usage[0].cacheWrite, null);
  assert(!JSON.stringify([a, g]).includes(privateText));
});
test("a retried API export adds counters once, rejecting incompatible or pieced-together records", () => {
  const sparse = {
    ...openai,
    usage: { ...openai.usage, input_tokens_details: undefined, output_tokens_details: undefined },
  };
  const decode = (...rows) => readApiUsage("openai", JSON.stringify(rows)).usage;
  for (const rows of [[openai, sparse], [sparse, openai]]) {
    const records = decode(...rows);
    assert.equal(records.length, 1);
    assert.equal(records[0].cacheRead, 30);
    assert.equal(records[0].reasoning, 20);
    assert.equal(records[0].total, 161);
  }
  assert.throws(() => decode(openai, { ...openai, usage: {
    ...openai.usage, output_tokens_details: { reasoning_tokens: 60 },
  }}));
  assert.throws(() => decode(
    { ...openai, usage: { ...openai.usage, input_tokens_details: undefined } },
    { ...openai, usage: { ...openai.usage, output_tokens_details: undefined } },
  ));
  const sources = [sparse, openai].map((r, i) => ({
    config: { id: String(i), source: "openai", label: "File", enabled: true },
    data: { usage: decode(r), jobs: [] },
  }));
  for (const order of [sources, [...sources].reverse()]) {
    const rows = readings(undefined, { sources: order }, "UTC");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].copies, 2);
    assert.equal(rows[0].cacheRead, 30);
    assert.equal(rows[0].reasoning, 20);
    assert.equal(rows[0].total, 161);
    assert.equal(rows[0].conflict, undefined);
  }
});
test("malformed reports, mixed IDs, times, providers and partial response arrays cannot change totals", () => {
  for (const entry of [
    [],
    [chat, { ...chat, model: "changed" }],
    [chat, gemini],
    { ...openai, created_at: null },
    { ...openai, usage: { ...openai.usage, total_tokens: 100 } },
    { ...openai, created_at: Date.now() },
    [openai, { usage: openai.usage }],
  ]) {
    assert.throws(() => readApiUsage("openai", JSON.stringify(entry)));
  }
  assert.throws(() => readApiUsage("anthropic", JSON.stringify(anthropic.response)));
  assert.throws(() => readApiUsage("gemini", JSON.stringify({ ...gemini, responseId: "" })));
});
test("file readers through local worker expose usage metadata, no content and no prices", async (t) => {
  const { root, send } = await isolated(t);
  const old = process.env.ATLAS_USER_HOME;
  process.env.ATLAS_USER_HOME = root;
  t.after(() => {
    if (old) process.env.ATLAS_USER_HOME = old;
    else delete process.env.ATLAS_USER_HOME;
  });
  await mkdir(join(root, ".atlas-usage"));
  for (const [source, body] of Object.entries({ openai: [openai, chat], anthropic, gemini })) {
    await writeFile(join(root, ".atlas-usage", source + ".json"), JSON.stringify(body));
    const config = { id: randomUUID(), label: source, source, target: "", enabled: true, minutes: 5 };
    await send("connections", { action: "connect", config });
  }
  const sources = await send("connections");
  assert(!JSON.stringify(sources).includes(privateText));
  const stats = summarize(readings(undefined, sources, "UTC"));
  assert.equal(stats.tokens, 531);
  assert.equal(stats.counts.get("calls").total, 4);
  assert.equal(stats.known, 0);
  assert.equal(stats.sessions, 1);
});
