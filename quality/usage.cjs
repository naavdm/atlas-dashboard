const { run, expect, assert } = require("./harness.cjs");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, mkdirSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const home = mkdtempSync(require("./harness.cjs").scratch + "/test-codex-");
mkdirSync(home + "/.codex");
const db = new DatabaseSync(home + "/.codex/state_5.sqlite");
db.exec("create table threads (id, model_provider,cwd,model,tokens_used,updated_at);");
db.prepare("insert into threads values (?,?,?,?,?,?)").run(
  "t",
  "Provider",
  "/code/tools",
  "Model X",
  11000,
  Math.floor(Date.now() / 1000),
);
db.close();
run(
  async ({ p, visit, button, label, shot, get, post, ep, ready, restart }) => {
    const today = Date.now();
    const records = Array.from({ length: 36 }, (_, i) => ({
      id: randomUUID(),
      provider: ["Anthropic", "OpenAI", "Local"][i % 3],
      model: ["Sonnet", "Codex", "Local"][i % 3],
      project: ["Release", "Docs", "Orbit", "Launch"][i % 4],
      agent: ["Assistant", "Developer"][i % 2],
      session: "dev-" + Math.floor(i / 2),
      input: 3000 + i * 540,
      output: i * 145,
      cacheRead: i * 90,
      cacheWrite: i * 32,
      reasoning: i * 14,
      cost: i % 3 === 2 ? null : i * 0.04,
      kind: i % 2 ? "estimate" : "billed",
      at: new Date(today - i * 16 * 36e5).toISOString(),
    }));
    await post(ep("connections"), {
      action: "connect",
      config: {
        id: randomUUID(),
        enabled: true,
        label: "Codex",
        source: "codex",
        target: "cli",
        minutes: 15,
      },
    });
    await visit("/#usage");
    await p.locator(".usage-tools > summary").click();
    await button("Import").click();
    await label("JSON file").setInputFiles({
      name: "usage.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(records)),
    });
    await button("Import entries").click();
    await p.getByText("37 records", { exact: true }).waitFor();
    await button("Log usage").click();
    await label("Provider").fill("My provider");
    await label("Session identifier").fill("manual");
    await label("Input").fill("45000");
    await label("Output").fill("5000");
    await label("Cost in USD").fill("6.7");
    await label("API calls").fill("0");
    await label("Tool calls").fill("29");
    await button("Save entry").click();
    await p.getByText("38 records", { exact: true }).waitFor();
    const tools = p.locator(".st-stat").filter({ hasText: "Tool calls" });
    await expect(tools).toContainText("29");
    await expect(tools).toContainText("1 record reported");
    await button("Set budget").click();
    await label("Target in USD").fill("40");
    await button("Save target").click();
    await p.locator(".usage-tools > summary").click();
    await button("Project rules").click();
    await button("New rule").click();
    await expect(p.getByRole("combobox", { name: "Exact value", exact: true })).toHaveValue("tools");
    await expect(p.getByRole("dialog")).toContainText("1 matching record");
    await label("Project").fill("SDK");
    await button("Save rule").click();
    await p.getByText("tools → SDK").click();
    await expect(label("Project")).toHaveValue("SDK");
    await p.keyboard.press("Escape");
    const current = p.locator(".st-ledger").filter({ hasText: "Model X" });
    await expect(current).toContainText("SDK");
    await current.click();
    await expect(p.getByRole("dialog")).toContainText("Assigned to SDK by a project rule");
    await p.getByRole("dialog").getByLabel("Project", { exact: true }).fill("Orbit");
    await button("Assign session").click();
    await p.getByRole("dialog").waitFor({ state: "detached" });
    await shot("usage");
    await label("Group by").selectOption("provider");
    await p.locator(".st-rank").filter({ hasText: "Anthropic" }).click();
    await p.getByText("12 records", { exact: true }).first().waitFor();
    await label("Usage metric").selectOption("cost");
    const dl = p.waitForEvent("download");
    await p.locator(".usage-tools > summary").click();
    await button("Export CSV").click();
    const file = await dl;
    const body = require("node:fs").readFileSync(await file.path(), "utf8");
    assert.equal(body.split("\n").length, 13);
    assert(!body.includes("My provider"));
    await button("Clear filters").click();
    await restart();
    await p.reload();
    await ready();
    const state = await get(ep("planner"));
    assert.equal(state.assignments[0].data.project, "Orbit");
    assert.equal(state.rules[0].data.project, "SDK");
    await expect(current).toContainText("Orbit");
    await p.locator(".usage-tools > summary").click();
    await button("Project rules").click();
    await p.getByText("tools → SDK").click();
    await expect(p.getByRole("dialog")).toContainText("1 higher priority match excluded");
    await button("Delete").click();
    await button("Confirm delete").click();
    await expect(p.getByText("tools → SDK")).toHaveCount(0);
    await p.keyboard.press("Escape");
    assert.equal((await get(ep("planner"))).rules.length, 0);
    const manual = state.usage.find((r) => r.data.provider === "My provider").data;
    assert.equal(manual.calls, 0);
    assert.equal(manual.tools, 29);
    assert.equal(state.usage.length, 37);
    await p.getByText("38 records", { exact: true }).first().waitFor();
    console.log(
      "Usage manual + bulk import, drill-down, filtered CSV, project correction, budget, reconnection verified",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
