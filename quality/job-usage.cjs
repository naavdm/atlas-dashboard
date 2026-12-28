const { run, expect, assert } = require("./harness.cjs");
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const home = mkdtempSync(require("./harness.cjs").scratch + "/test-job-usage-");
mkdirSync(home + "/.hermes/cron", { recursive: true });
const now = new Date();
writeFileSync(
  home + "/.hermes/cron/jobs.json",
  JSON.stringify({
    jobs: [
      {
        id: "one",
        name: "Review pull requests",
        last_run_at: now.toISOString(),
        last_status: "ok",
        enabled: true,
      },
    ],
  }),
);
const db = new DatabaseSync(home + "/.hermes/state.db");
db.exec("CREATE TABLE sessions (id,input_tokens,started_at,ended_at)");
db.prepare("INSERT INTO sessions VALUES (?,?,?,?)").run(
  "cron_one_20260101_060000",
  1250,
  Math.floor(+now / 1000) - 192,
  Math.floor(+now / 1000),
);
db.close();
run(
  async ({ p, visit, button, label, shot, get, post, ep, ready, restart }) => {
    await post(ep("connections"), {
      action: "connect",
      config: {
        id: crypto.randomUUID(),
        source: "hermes",
        target: "",
        label: "Developer",
        minutes: 15,
        enabled: true,
        history: true,
      },
    });
    await visit("/#automations");
    await p.getByText("Review pull requests", { exact: true }).click();
    await expect(p.getByRole("dialog")).toContainText("1 of 1 · 100%");
    // This synthetic Hermes run only reports input tokens.
    await expect(p.getByRole("dialog")).toContainText("≥");
    await p.getByText("Inspect usage", { exact: false }).click();
    await expect(p.locator(".usage-trend-summary")).toContainText("≥");
    await expect(p.locator(".usage-values")).toContainText("≥");
    await expect(p.locator(".st-chart-interact").first()).toHaveAttribute("aria-valuetext", /at least/);
    await expect(p.locator(".usage-share")).toHaveCount(0);
    await label("Group by").selectOption("job");
    await p.locator(".st-rank").filter({ hasText: "Review pull requests" }).waitFor();
    await expect(p.locator(".st-rank").first()).toContainText("≥");
    await p.locator(".usage-analysis > summary").click();
    await expect(label("Recorded weekday and hour")).toHaveAttribute("aria-valuetext", /At least/);
    await button("Inspect hour").click();
    const grid = label("Recorded weekday and hour");
    await grid.press("Home");
    assert.equal(await grid.getAttribute("aria-valuenow"), "1");
    await grid.press("End");
    assert.equal(await grid.getAttribute("aria-valuenow"), "168");
    await p.locator(".st-ledger").first().click();
    await expect(p.getByRole("dialog")).toContainText("3.2 min");
    await button("Close dialog").click();
    await button("Clear filters").click();
    await shot("job-usage");
    await visit("/#widgets");
    await button("Create widget").click();
    const modal = p.getByRole("dialog");
    const choose = (name, value) => modal.getByRole("combobox", { name, exact: true }).selectOption(value);
    await choose("Visualization", "number");
    await choose("Data source", "automated");
    await expect(modal.locator(".st-design-total")).toContainText("≥");
    await choose("Visualization", "heat");
    await expect(modal.locator(".st-design-heat")).toHaveAttribute("aria-valuetext", /At least/);
    await choose("Visualization", "bar");
    await expect(modal.locator(".st-chart-interact")).toHaveAttribute("aria-valuetext", /at least/);
    console.log("Run history, job consumption, hour filter, keyboard and session span verified");
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
