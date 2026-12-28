const { run, expect, assert } = require("./harness.cjs");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const home = mkdtempSync(require("./harness.cjs").scratch + "/test-agents-");
mkdirSync(home + "/.hermes/cron", { recursive: true });
const jobs = JSON.stringify({
  jobs: [
    {
      id: "one",
      name: "Review pull requests",
      last_run_at: new Date().toISOString(),
      last_status: "ok",
      enabled: true,
    },
    {
      id: "two",
      name: "Sync milestones",
      last_status: "error",
      enabled: false,
      paused_at: new Date().toISOString(),
    },
  ],
});
writeFileSync(home + "/.hermes/cron/jobs.json", jobs);
writeFileSync(
  home + "/.hermes/gateway_state.json",
  JSON.stringify({ active_agents: 2, gateway_state: "running", updated_at: new Date().toISOString() }),
);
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
      },
    });
    await visit("/#agents");
    await p.getByText(/2 active agents/).waitFor();
    await button("Track agent").click();
    await label("Agent name").fill("QA");
    await label("Role").fill("Release checks");
    await button("Save profile").click();
    await button("Edit profile").waitFor();
    await button("Schedules").click();
    await p.getByText("Review pull requests", { exact: true }).click();
    await expect(p.getByRole("dialog")).toContainText("Hermes reports");
    await button("Close dialog").click();
    await button("Paused").click();
    await p.getByText("Sync milestones", { exact: true }).waitFor();
    assert.equal(await p.getByText("Review pull requests", { exact: true }).count(), 0);
    await button("All").click();
    await button("Add tracker").click();
    await label("Automation name").fill("Package build");
    await label("Agent").fill("QA");
    await label("Schedule label").fill("Mondays");
    await button("Save tracker").click();
    await button("Log result").click();
    await p.getByRole("combobox", { name: "Result", exact: true }).selectOption("failed");
    await label("Run note").fill("Timeout");
    await button("Record result").click();
    await p.getByRole("dialog").waitFor({ state: "detached" });
    await expect.poll(async () => (await get(ep("planner"))).jobs[0].data.history[0]?.result).toBe("failed");
    await button("Log result").waitFor();
    await restart();
    await p.reload();
    await ready();
    await p.getByText("Sync milestones", { exact: true }).waitFor();
    await button("Failed").click();
    await p.getByText("Package build", { exact: true }).waitFor();
    await shot("automations");
    await button("Log result").click();
    await p.getByText("Timeout", { exact: true }).waitFor();
    assert.equal(readFileSync(home + "/.hermes/cron/jobs.json", "utf8"), jobs);
    const state = await get(ep("planner"));
    assert.equal(state.jobs[0].data.history[0].result, "failed");
    assert.equal(state.agents[0].data.title, "QA");
    console.log(
      "Agent, Hermes fixture gateway and jobs, local run history, paused and failed filters, no external writes, restart passed",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
