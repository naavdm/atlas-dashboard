const { run, expect, assert, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const home = mkdtempSync(scratch + "/local-readers-");
for (const path of [".codex", ".claude/projects/example", ".hermes/cron", ".openclaw/state"])
  mkdirSync(home + "/" + path, { recursive: true });

function sql(file, statements) {
  const db = new DatabaseSync(home + "/" + file);
  try {
    db.exec(statements);
  } finally {
    db.close();
  }
}

const fixture = ".codex/state_5.sqlite";
sql(fixture, "CREATE TABLE threads(id TEXT, updated_at INTEGER, tokens_used INTEGER)");

run(
  async ({ p, visit, button, shot, get, ep }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    // These are simulated quota results. No CLI, live credentials or provider requests.
    const reads = [];
    await p.route("**/api/companies", async (r) => {
      const response = await r.fetch();
      const json = await response.json();
      if (json.length) json[0].quotaSources = { codex: true, claude: true };
      await r.fulfill({ response, json });
    });
    let quota = { status: "unavailable", at: Date.now(), windows: [] };
    for (const route of ["quota", "claude-quota"]) {
      await p.route("**/api/workspace/atlas/owner/" + route + "/**", async (r) => {
        reads.push(route);
        await r.fulfill({ json: quota });
      });
    }

    const dialog = p.getByRole("dialog");
    const noReading = "Connected · No readings yet";
    const source = (provider) => p.locator(".st-source-card").filter({ has: button(provider + " quota") });
    const checkManual = async () => {
      await p.getByRole("combobox", { name: "Refresh while open" }).selectOption("0");
      await button("Connect and check").click();
    };
    const close = async () => {
      await button("Close dialog").click();
      await dialog.waitFor({ state: "detached" });
    };
    const fits = async () => assert(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      "Unexpected horizontal overflow",
    );

    await visit("/#integrations");
    await button("Find local tools").click();
    await p.getByRole("button", { name: /^Review Codex.*CLI$/ }).click();
    await expect(p.getByRole("combobox", { name: "Session location" })).toHaveValue("cli");
    await checkManual();
    const codex = source("Codex");
    await expect(codex).toContainText("No session counters yet");
    await expect(codex).not.toContainText("Read verified");
    await shot("codex-empty");
    await codex.getByRole("button", { name: /^Manage / }).click();
    sql(fixture, "INSERT INTO threads VALUES ('private-id',unixepoch(),147)");
    await p.waitForTimeout(1100); // successful checks are coalesced for one second
    await button("Save and check").click();
    await expect(codex).toContainText("Read verified");
    await expect(codex).not.toContainText("No session counters yet");
    await button("Codex quota").click();
    await expect(dialog).toContainText("Review Codex setup");
    await expect(dialog).toContainText("It may differ from your desktop sessions");
    assert.deepEqual(reads, []);
    await button("Check Codex limits").click();
    await expect(dialog).toContainText("Couldn’t contact Codex");
    await expect(button("Enter an allowance manually")).toBeEnabled();
    await shot("codex-unavailable");
    assert.deepEqual(await check(p), []);
    quota = { status: "unsupported", at: Date.now(), windows: [] };
    await button("Check Codex limits").click();
    await expect(dialog).toContainText("No active Codex quota window");
    quota = {
      status: "ready", at: Date.now() - 11 * 60000,
      windows: [{ minutes: 10080, reset: Date.now() + 3600000, used: 26 }],
    };
    await button("Check Codex limits").click();
    await expect(dialog).toContainText("74% remaining");
    await expect(dialog).toContainText("Last known");
    assert.deepEqual(reads, ["quota", "quota", "quota"]);
    await close();

    await visit("/#integrations/connect%3Aclaude");
    await checkManual();
    await expect(dialog).toContainText(noReading);
    await expect(dialog).toContainText("No transcripts found");
    await button("Done").click();
    const claude = source("Claude Code");
    await expect(claude).toContainText("No transcripts found");
    writeFileSync(home + "/.claude/projects/example/entry.jsonl", JSON.stringify({
      type: "assistant", sessionId: "private-id", timestamp: new Date().toISOString(),
      message: { id: "private-key", role: "assistant", usage: { input_tokens: 17, output_tokens: 5 } },
    }));
    await p.waitForTimeout(1100);
    await claude.getByRole("button", { name: /^Refresh / }).click();
    await expect(claude.getByRole("button", { name: "View usage" })).toBeVisible();
    await expect(claude).not.toContainText("No transcripts found");
    await button("Claude Code quota").click();
    await expect(dialog).toContainText("Review Claude Code setup");
    assert.equal(reads.length, 3);
    quota = { status: "waiting", at: Date.now(), windows: [] };
    await button("Check Claude Code limits").click();
    await expect(dialog).toContainText("Waiting for a new window");
    await p.setViewportSize({ width: 320, height: 800 });
    await p.getByText("Review Claude Code setup").click();
    await expect(dialog).toContainText("--claude-setup");
    await fits();
    await shot("claude-recovery-mobile");
    assert.deepEqual(await check(p), []);
    quota = {
      status: "ready", at: Date.now(),
      windows: [{ minutes: 300, reset: Date.now() + 3600000, used: 19 }],
    };
    await button("Check Claude Code limits").click();
    await expect(dialog).toContainText("81% remaining");
    await expect(dialog).toContainText("Last reading");
    await close();
    await fits();

    await visit("/#integrations/connect%3Aopenclaw");
    await checkManual();
    await expect(dialog).toContainText("No OpenClaw job database");
    const { makeOpenClaw } = await import("../tests/openclaw-fixture.mjs");
    await makeOpenClaw(home);
    await button("Check again").click();
    await expect(dialog).toContainText("Read verified");
    await button("Done").click();
    await visit("/#integrations/connect%3Ahermes");
    await checkManual();
    await expect(dialog).toContainText("No readable Hermes data");
    writeFileSync(home + "/.hermes/cron/jobs.json", JSON.stringify({ jobs: [{ name: "Weekly", id: "private-id" }] }));
    await button("Check again").click();
    await expect(dialog).toContainText("Read verified");
    await expect(dialog).toContainText("No state.db found");
    await button("Done").click();
    assert.deepEqual(reads, ["quota", "quota", "quota", "claude-quota", "claude-quota"]);
    sql(".hermes/state.db", "CREATE TABLE sessions (id TEXT, input_tokens INTEGER, output_tokens INTEGER, started_at INTEGER);" +
      "INSERT INTO sessions VALUES ('private-id', 7, 18, unixepoch())");
    const hermes = p.locator(".st-source-card").filter({ hasText: /Hermes/ });
    await p.waitForTimeout(1100);
    await hermes.getByRole("button", { name: /^Refresh / }).click();
    await expect(hermes.getByRole("button", { name: "View usage" })).toBeVisible();
    const state = await get(ep("connections"));
    assert.equal(state.sources.length, 4);
    assert.ok(state.sources.every((s) => !s.error && s.updated && !s.config.minutes));
    assert.ok(!JSON.stringify(state).includes("private-id"));
    for (const width of [320, 390, 768, 1440, 2560]) {
      await p.setViewportSize({ width, height: width < 600 ? 800 : 960 });
      await fits();
      if (width === 1440) {
        await p.getByLabel("Find integration", { exact: true }).scrollIntoViewIfNeeded();
        await shot("connected");
      }
    }
    // Each card should open just that source, even with overlapping private session IDs.
    await p.setViewportSize({ width: 1440, height: 960 });
    for (const [source, card] of [
      ["codex", codex], ["claude", claude], ["hermes", hermes],
      ["openclaw", p.locator(".st-source-card").filter({ hasText: /OpenClaw/ })],
    ]) {
      const current = state.sources.find((s) => s.config.source === source);
      const count = current.usageSummary?.count ?? current.data.usage.length;
      assert.ok(count > 0);
      await card.getByRole("button", { name: "View usage" }).click();
      await expect(p.locator(".st-ledger")).toHaveCount(count);
      assert.ok(p.url().includes(current.config.id));
      await visit("/#integrations");
    }
    console.log("Four synthetic local readers, empty reads, recovery, quota opt-in, stale labels and accessible guidance passed.");
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
