const { run, expect, assert, preload, scratch } = require("./harness.cjs");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const home = mkdtempSync(scratch + "/qa-billing-");
mkdirSync(home + "/.atlas-usage");
const date = new Date().toISOString();
const file = home + "/.atlas-usage/cursor.csv";
const cursorCSV =
  "Date,User,Model,Input (w/ Cache Write),Input (w/o Cache Write),Cache Read,Output Tokens,Total Tokens,Cost\r\n" +
  date +
  ",private-identity,QA-editor,10,40,60,55,165,Included";
writeFileSync(file, cursorCSV);
run(
  async ({ p, visit, button, label, shot, get, ep, restart }) => {
    await visit("/#integrations");
    await button("Connect Cursor CSV").click();
    await button("Connect and check").click();
    await button("Manage Cursor CSV").waitFor();
    await button("Connect GitHub Copilot credits").click();
    await label("GitHub username").fill("atlas-test");
    await label("API token").fill("fixture-only-token");
    await p.getByLabel("Read the previous month").check();
    await button("Connect and check").click();
    await button("Manage GitHub Copilot credits").waitFor();
    const conn = await get(ep("connections"));
    const report = conn.sources.find((s) => s.config.source === "copilot");
    assert(!report.error, report.error);
    const d = new Date();
    assert.equal(report.data.credits.month, d.getUTCMonth() || 12);
    assert(!JSON.stringify(conn).includes("private-identity"));
    assert(!JSON.stringify(conn).includes("fixture-only-token"));
    assert.equal(report.data.usage.length, 0);
    await p.getByRole("link", { name: "AI Usage", exact: true }).click();
    await p.getByText("165", { exact: true }).first().waitFor();
    const b = p.locator(".st-panel").filter({ hasText: "Copilot credits · " });
    await expect(b).toContainText("198");
    await b.getByText(/QA model A · 123 credits/).click();
    await expect(b).toContainText("12,345");
    await label("Filter credit lines").fill("model b");
    await expect(b).toContainText("1 of 1 lines priced");
    await expect(b).not.toContainText("QA model A");
    await p.setViewportSize({ width: 320, height: 680 });
    await label("Filter credit lines").scrollIntoViewIfNeeded();
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot("credit-lines");
    const download = p.waitForEvent("download");
    await p.locator(".usage-tools > summary").click();
    await button("Export CSV").click();
    const value = readFileSync(await (await download).path(), "utf8");
    assert(value.includes("Cursor") && value.includes("165"));
    assert(!/private-identity|fixture-only-token|QA model/.test(value));
    await restart();
    await visit("/#usage");
    await p.getByText("165", { exact: true }).first().waitFor({ timeout: 30000 });
    const state = await get(ep("connections"));
    assert.equal(state.sources.find((s) => s.config.source === "copilot").auth, "needed");
    assert.equal(readFileSync(file, "utf8"), cursorCSV);
    console.log(
      "Cursor export, Copilot billing filters and month, scoped session CSV, secret redaction, small screen and restart passed.",
    );
  },
  { env: { ATLAS_USER_HOME: home, NODE_OPTIONS: preload("billing-source.mjs") } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
