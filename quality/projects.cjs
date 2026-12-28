const { run, expect, assert } = require("./harness.cjs");
run(async ({ p, visit, button, label, shot, get, ep, ready, restart }) => {
  await visit("/#projects");
  await button("New project").click();
  await label("Project name").fill("Orbit API");
  await label("Release").fill("v1.0");
  await p.getByRole("combobox", { name: "Progress method" }).selectOption("weighted");
  await label("Objective").fill("Ship the first stable SDK and desktop installers.");
  for (const [i, title] of ["API contract", "Linux packaging", "Windows smoke tests"].entries()) {
    await button("Add milestone").click();
    await label("Milestone " + (i + 1)).fill(title);
  }
  await label("Weight 1").fill("3");
  await button("Save project").click();
  await p.getByRole("checkbox", { name: /API contract/ }).click();
  await p.getByText("60%", { exact: true }).first().waitFor();
  await p.locator(".project-reports > summary").click();
  await button("Import report").click();
  await label("Report JSON").fill(
    JSON.stringify({
      project: "Orbit API",
      agent: "Fixture",
      observedAt: new Date().toISOString(),
      summary: "Two builds passed",
      percent: 75,
      evidence: ["Linux and Windows compiled"],
    }),
  );
  await button("Add for review").click();
  await label("Approved %").fill("70");
  await button("Approve").click();
  await button("Edit project").click();
  await p.getByRole("combobox", { name: "Progress method" }).selectOption("hybrid");
  await button("Save project").click();
  await p.getByText("65%", { exact: true }).first().waitFor();
  await restart();
  await p.reload();
  await ready();
  await p.getByText("65%", { exact: true }).first().waitFor();
  await shot("project");
  const state = await get(ep("todos"));
  assert.equal(state.history[0].percent, 65);
  assert.equal(state.reports[0].approved, 70);
  await p.getByRole("link", { name: "Home", exact: true }).click();
  await expect(p.locator(".pr-panel")).toContainText("65%");
  console.log(
    "Weighted milestones, project editor, pending report, approval, hybrid, restart, Home verified",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
