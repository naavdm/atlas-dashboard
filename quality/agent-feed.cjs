const { run, expect, assert } = require("./harness.cjs");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const home = mkdtempSync(require("./harness.cjs").scratch + "/test-local-");
mkdirSync(home + "/.atlas-agents", { recursive: true });
const at = new Date().toISOString();
const doc = JSON.stringify({
  version: 1,
  at,
  agent: "Test agent",
  status: "Available",
  jobs: [
    {
      id: "one",
      name: "Review workflow",
      last: at,
      next: null,
      schedule: "Weekdays",
      status: "success",
      enabled: true,
    },
  ],
  usage: [
    { id: "sensitive", at, provider: "Offline assistant", total: 310, input: 250, output: 60, job: "one" },
  ],
  tasks: [{ id: "improve", title: "Consider feedback" }],
  reports: [{ project: "Fixture", observedAt: at, percent: 20, summary: "Inspected", evidence: ["Example"] }],
});
writeFileSync(home + "/.atlas-agents/developer.json", doc);
run(
  async ({ p, visit, button, label, shot, get, post, ep, ready, restart }) => {
    await visit("/#integrations");
    await button("Connect Local agent feed").click();
    await label("Feed name").fill("developer");
    await p.getByLabel("Keep local result history").check();
    await button("Connect and check").click();
    await button("Browse 1 item").waitFor();
    await button("Browse 1 item").click();
    await expect(p.getByRole("dialog")).toContainText("Consider feedback");
    await p.keyboard.press("Escape");
    const go = async (name) => p.getByRole("link", { name, exact: true }).click();
    await go("Automations");
    await p.getByText("Review workflow", { exact: true }).click();
    await expect(p.getByRole("dialog")).toContainText("310");
    await p.keyboard.press("Escape");
    await go("Agents");
    await p.getByText(/Last recorded state · Available/).waitFor();
    await p.getByText("Test agent", { exact: true }).waitFor();
    await go("Tasks");
    await button("Connected tasks").click();
    await p.getByText("Consider feedback", { exact: true }).waitFor();
    assert.deepEqual((await get(ep("todos"))).items, []);
    assert.equal(readFileSync(home + "/.atlas-agents/developer.json", "utf8"), doc);
    console.log("Agent feed, suggested task list, automation, usage, read-only evidence and status passed");
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
