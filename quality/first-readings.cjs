// Real file readers against an isolated, generated profile. No provider account.
const { run, expect, assert, scratch } = require("./harness.cjs");
const { check } = require("./audit.cjs");
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const home = mkdtempSync(scratch + "/ai-");
mkdirSync(home + "/.codex");
function sql(statement) {
  const db = new DatabaseSync(home + "/.codex/state_5.sqlite");
  try {
    db.exec(statement);
  } finally {
    db.close();
  }
}
sql("CREATE TABLE threads(id TEXT, updated_at INTEGER, tokens_used INTEGER)");
const env = { ATLAS_USER_HOME: home, ATLAS_CODEX_BIN: home + "/absent/codex", ATLAS_CLAUDE: "1" };
async function start({ p, button, visit }) {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const calls = [];
  p.on("request", (r) => {
    const route = r.url().match(/owner\/(quota|claude-quota)\//);
    if (route) calls.push(route[1]);
  });
  await visit();
  await p.getByRole("button", { name: /Guide me/ }).click();
  await p.getByRole("button", { name: /Track AI usage/ }).click();
  await button("Continue").click();
  await button("Continue").click();
  return calls;
}
async function recover(ctx) {
  const { p, button, shot, root, restart, visit } = ctx;
  const calls = await start(ctx);
  const wizard = p.locator(".az-wizard");
  await button("Codex").click();
  const codex = wizard.getByRole("region", { name: "Codex tracking" });
  await codex.getByRole("button", { name: "Connect", exact: true }).click();
  await p.getByRole("combobox", { name: "Session location" }).selectOption("cli");
  await p.getByRole("combobox", { name: "Refresh while open" }).selectOption("0");
  await button("Connect and check").click();
  await expect(button("Done")).toBeVisible();
  await button("Done").click();
  await expect(codex).toContainText("No counters yet");
  await button("Review Home").click();
  await expect(wizard.locator(".az-map")).not.toContainText("AI Usage");
  await expect(wizard.getByText(/Remember unconnected/)).toBeVisible();
  await button("Back").click();
  await button("Claude Code").click();
  const claude = wizard.getByRole("region", { name: "Claude Code tracking" });
  await claude.getByRole("button", { name: "Quota setup" }).click();
  assert.deepEqual(calls, []);
  await button("Check Claude Code limits").click();
  await expect(p.getByRole("dialog", { name: "AI quota setup" })).toContainText("Waiting for");
  await button("Back to setup").click();
  await expect(claude).toContainText("Waiting for a report");
  await codex.scrollIntoViewIfNeeded();
  await shot("waiting");
  await expect(button("Check again")).toBeEnabled();
  sql("INSERT INTO threads VALUES ('test-id',unixepoch(),147)");
  await p.waitForTimeout(1100); // Server coalesces consecutive successes for one second.
  await button("Check again").click();
  await expect(codex).toContainText("1 usage record");
  const snapshot = { at: Date.now(), windows: [{ minutes: 300, reset: Date.now() + 3600000, used: 19 }] };
  writeFileSync(root + "/claude-quota.json", JSON.stringify(snapshot), { mode: 0o600 });
  await claude.getByRole("button", { name: "Quota setup" }).click();
  await button("Check Claude Code limits").click();
  await expect(p.getByRole("dialog", { name: "AI quota setup" })).toContainText("81% remaining");
  await button("Back to setup").click();
  await expect(claude).toContainText("5h · 81% left");
  await expect(codex).toContainText("Ready to check");
  for (const [width, height] of [[320, 670], [390, 844], [768, 940], [1440, 960]]) {
    await p.setViewportSize({ width, height });
    await claude.scrollIntoViewIfNeeded();
    await p.evaluate(() => document.fonts.ready);
    assert(await wizard.evaluate((w) =>
      [...w.querySelectorAll(".az-stage,.az-reader,.az-reading")].every((n) => n.scrollWidth <= n.clientWidth + 1)
    ));
    await shot("readings-" + width);
  }
  assert.deepEqual(await check(p), []);
  await button("Review Home").click();
  await expect(wizard.locator(".az-map")).toContainText("AI Usage");
  await expect(wizard.locator(".az-map")).toContainText("AI quota");
  await expect(wizard.getByText(/Remember unconnected/)).toHaveCount(0);
  await button("Live preview").click();
  await expect(p.locator('.az-grid [data-widget="quota"]')).toContainText("81%");
  await button("Back to review").click();
  assert.deepEqual(calls, ["claude-quota", "claude-quota"]);
  await button("Apply changes").click();
  await button("Open Home").click();
  const widget = p.locator('[data-widget="quota"]');
  await expect(widget).toContainText("81%");
  await expect(widget.getByLabel("Quota provider")).toHaveValue("claude");
  await restart();
  await visit("/");
  await expect(widget).toContainText("81%");
  assert(!calls.includes("quota"));
  console.log("Empty Codex database, missing Claude snapshot, explicit retry, verified preview and restart passed.");
}
async function manual(ctx) {
  const { p, button, restart, visit, get } = ctx;
  const calls = await start(ctx);
  await button("Back").click();
  await p.getByRole("button", { name: /By hand/ }).click();
  await button("Review Home").click();
  await button("Manual allowance").click();
  const dialog = p.getByRole("dialog", { name: "Add manual allowance" });
  await dialog.getByLabel("Plan or provider").fill("Personal meter");
  await dialog.getByLabel("Remaining (%)").fill("68");
  await button("Save reading").click();
  await expect(p.locator(".az-map")).toContainText("AI quota");
  await button("Live preview").click();
  await expect(p.locator('.az-grid [data-widget="quota"]')).toContainText("68%");
  await button("Back to review").click();
  const key = "atlas.quota.provider:" + (await get("/api/companies"))[0].id;
  assert.equal(await p.evaluate((k) => localStorage.getItem(k), key), null);
  await button("Apply changes").click();
  await button("Open Home").click();
  const widget = p.locator('[data-widget="quota"]');
  await expect(widget).toContainText("68%");
  await restart();
  await visit("/");
  await expect(widget).toContainText("68%");
  assert.deepEqual(calls, []);
  console.log("Manual preview, apply and restart passed with both readers enabled and zero quota requests.");
}

// A saved widget choice on the same device wins over a different new suggestion.
// Simulate the CLI transport only. Claude uses the snapshot reader above.
async function previousChoice(ctx) {
  const { p, button, root, get } = ctx;
  let result = { status: "unavailable" };
  await p.route("**/api/workspace/atlas/owner/quota/**", (r) => r.fulfill({ json: result }));
  const calls = await start(ctx);
  const preference = "atlas.quota.provider:" + (await get("/api/companies"))[0].id;
  await p.evaluate((k) => localStorage.setItem(k, "claude"), preference);
  writeFileSync(root + "/claude-quota.json", JSON.stringify({
    at: Date.now(), windows: [{ minutes: 300, reset: Date.now() + 3600000, used: 15 }],
  }), { mode: 0o600 });
  await button("Codex").click();
  const panel = p.getByRole("region", { name: "Codex tracking" });
  async function checkLimits(message) {
    await button("Quota setup").click();
    await button("Check Codex limits").click();
    await expect(p.getByRole("dialog", { name: "AI quota setup" })).toContainText(message);
    await button("Back to setup").click();
  }
  await checkLimits("Couldn’t contact Codex");
  await expect(panel).toContainText("Check failed");
  result = { status: "unavailable", reason: "login" };
  await checkLimits("codex login status");
  await expect(panel).toContainText("Check Codex sign-in");
  result = { status: "unavailable", reason: "launch" };
  await checkLimits("Atlas couldn’t start Codex");
  await expect(panel).toContainText("Check CLI installation");
  result = { status: "ready", at: Date.now(), windows: [{ minutes: 300, used: 31, reset: Date.now() - 1 }] };
  await checkLimits("No active Codex");
  await expect(panel).toContainText("Window ended");
  result = { status: "ready", at: Date.now(), windows: [{ minutes: 300, used: 31, reset: Date.now() + 3600000 }] };
  await checkLimits("69% remaining");
  await expect(panel).toContainText("69% left");
  await button("Review Home").click();
  await button("Live preview").click();
  await expect(p.locator('.az-grid [data-widget="quota"] [aria-label="Quota provider"]')).toHaveValue("claude");
  await button("Back to review").click();
  assert.deepEqual(calls, Array(5).fill("quota"));
  await button("Apply changes").click();
  await button("Open Home").click();
  await expect(p.locator('[data-widget="quota"]')).toContainText("85%");
  assert.equal(await p.evaluate((k) => localStorage.getItem(k), preference), "claude");
  console.log("Failed and expired limits, recovery, preview isolation and prior provider preference passed.");
}

(async () => {
  await run(recover, { empty: true, env });
  await run(manual, { empty: true, env });
  await run(previousChoice, { empty: true, env });
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
