const { run, expect, assert } = require("./harness.cjs");
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const home = mkdtempSync(require("./harness.cjs").scratch + "/fakehome-");
mkdirSync(home + "/.atlas-reports");
writeFileSync(
  home + "/.atlas-reports/check.json",
  JSON.stringify({
    project: "Orbit",
    agent: "Fixture",
    percent: 70,
    observedAt: new Date().toISOString(),
    summary: "All builds complete",
    evidence: ["Signed artifact exists"],
  }),
);
run(
  async ({ p, visit, button, label, shot, get, ep, ready, restart }) => {
    await visit("/#integrations");
    await button("Connect GitHub").waitFor();
    await shot("integrations");
    await button("Connect GitHub").click();
    await label("Owner/repository").fill("octocat/Hello-World");
    await button("Connect and check").click();
    await p.getByRole("button", { name: /Browse \d+ items/ }).click({ timeout: 22000 });
    await p.getByRole("button", { name: "Copy to Tasks" }).first().click();
    const name = await label("Task title").inputValue();
    await button("Create task").click();
    await p.getByText("Copied", { exact: true }).first().waitFor();
    await button("Close dialog").click();
    await p.getByRole("link", { name: "Tasks", exact: true }).click();
    await button("Edit " + name).waitFor();
    await button("Connected tasks").click();
    await p.getByText("Copied", { exact: true }).first().waitFor();
    await button("Manage integrations").click();
    await button("Manage GitHub").click();
    await label("Enable connection").uncheck();
    await button("Save changes").click();
    await p.getByText("Paused", { exact: true }).waitFor();
    await button("Manage GitHub").click();
    await button("Disconnect").click();
    await button("Confirm disconnect").click();
    await button("Manage GitHub").waitFor({ state: "detached" });
    await button("Manage wearables").click();
    await p.getByRole("dialog", { name: "Digital Twin settings" }).waitFor();
    await button("Close settings").click();
    await button("Manage calendars").click();
    await p.getByRole("dialog").waitFor();
    await p.keyboard.press("Escape");
    await button("Connect Agent reports").click();
    await button("Connect and check").click();
    await p.getByText(/1 project report available for review/).waitFor();
    await p.getByRole("link", { name: "Projects", exact: true }).click();
    await button("New project").click();
    await label("Project name").fill("Orbit");
    await button("Save project").click();
    await p
      .getByText(/Orbit · Fixture/)
      .first()
      .click();
    await button("Add for review").click();
    await button("Approve").click();
    await button("Approve").waitFor({ state: "detached" });
    await restart();
    await p.reload();
    await ready();
    const state = await get(ep("todos"));
    assert.equal(state.items[0].title, name);
    assert.equal(state.items[0].external.kind, "github");
    assert.equal(state.reports[0].approved, 70);
    assert.equal((await get(ep("connections"))).sources.length, 1);
    console.log(
      "GitHub read, task copy, pause, disconnect, calendar & Twin settings, fixture report + restart passed",
    );
  },
  { env: { ATLAS_USER_HOME: home } },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
