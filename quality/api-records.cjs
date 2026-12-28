const { run, expect, assert } = require("./harness.cjs");
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const home = mkdtempSync(require("./harness.cjs").scratch + "/test-local-");
mkdirSync(home + "/.atlas-usage");
const at = new Date().toISOString();
const secret = "PRIVATE_NOT_FOR_DISPLAY";
const feeds = {
  OpenAI: {
    object: "response",
    id: "r",
    model: "Fixture",
    created_at: Math.floor(Date.now() / 1000),
    output: [secret],
    usage: {
      total_tokens: 125,
      input_tokens: 75,
      output_tokens: 50,
      input_tokens_details: { cached_tokens: 30 },
    },
  },
  Anthropic: {
    at,
    agent: "Developer",
    project: "Preview",
    response: {
      type: "message",
      id: "a",
      model: "Fixture",
      content: [secret],
      usage: { input_tokens: 300, cache_read_input_tokens: 100, output_tokens: 80 },
    },
  },
  Gemini: {
    createTime: at,
    responseId: "gemini-record",
    modelVersion: "fixture",
    candidates: [secret],
    usageMetadata: {
      promptTokenCount: 40,
      candidatesTokenCount: 12,
      thoughtsTokenCount: 20,
      cachedContentTokenCount: 28,
      totalTokenCount: 72,
    },
  },
};
for (const [name, rec] of Object.entries(feeds))
  writeFileSync(home + "/.atlas-usage/" + name.toLowerCase() + ".json", JSON.stringify(rec));
run(
  async ({ p, visit, button, label, shot, get, post, ep, ready, restart }) => {
    await visit("/#integrations");
    for (const name of Object.keys(feeds)) {
      await button("Connect " + name + " usage file").click();
      await button("Connect and check").click();
      await button("Manage " + name + " usage file").waitFor();
    }
    const sources = await get(ep("connections"));
    assert(!JSON.stringify(sources).includes(secret));
    await p.getByRole("link", { name: "AI Usage", exact: true }).click();
    await p.getByText("3 records", { exact: true }).first().waitFor();
    await p.getByText("677", { exact: true }).first().waitFor();
    await p.locator(".usage-tools > summary").click();
    const event = p.waitForEvent("download");
    await button("Export CSV").click();
    const csv = require("node:fs").readFileSync(await (await event).path(), "utf8");
    for (const name of Object.keys(feeds)) assert(csv.includes(name));
    assert(!csv.includes(secret));
    await restart();
    await visit("/#usage");
    await p.getByText("677", { exact: true }).first().waitFor({ timeout: 35000 });
    console.log(
      "OpenAI, Anthropic, Gemini saved API records stay separate, total 677, no content in CSV/API, reopened after restart",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
