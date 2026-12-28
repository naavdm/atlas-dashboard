const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, shot, post, ep, get, ready, restart }) => {
  const today = await p.evaluate(() => new Date().toLocaleDateString("en-CA"));
  let revision = 0;
  for (const [title, project, stage, priority] of [
    ["Ship desktop installers", "Orbit", "doing", "high"],
    ["Review accessibility report", "Studio", "queue", "normal"],
    ["Approve new icon set", "Studio", "waiting", "urgent"],
    ["Test Android sync", "Orbit", "queue", "low"],
    ["Update the README", "Orbit", "doing", "normal"],
  ]) {
    await post(ep("todos"), {
      action: "create",
      title,
      project,
      dueDate: today,
      meta: { stage, priority },
      id: id(),
      requestId: id(),
      expectedRevision: revision++,
    });
  }
  await post(ep("deadlines"), {
    action: "create",
    title: "Preview release",
    dueDate: today,
    id: id(),
    requestId: id(),
    expectedRevision: 0,
  });
  await visit("/#tasks");
  await button("New task").click();
  await label("Task title").fill("Verify onboarding");
  const modal = p.getByRole("dialog");
  await modal.getByLabel("Project", { exact: true }).fill("Orbit");
  await modal.getByRole("combobox", { name: "Priority", exact: true }).selectOption("urgent");
  await modal.getByText("Today", { exact: true }).click();
  await modal.locator("input[type=time]").fill("12:30");
  await modal.getByLabel("Description").fill("Verify keyboard flows");
  await modal.getByText("Planning, labels and goal").click();
  await modal.getByLabel("Labels").fill("UX, beta");
  await modal.getByLabel("Estimate in minutes").fill("45");
  await button("Add subtask").click();
  await label("Subtask 1").fill("Check focus");
  await button("Create task").click();
  await button("Edit Verify onboarding").waitFor();
  await button("Board").click();
  await shot("board");
  await button("Select tasks").click();
  await label("Select Verify onboarding").check();
  await p.getByRole("combobox", { name: "Change", exact: true }).selectOption("stage:doing");
  await button("Apply to 1").click();
  await expect(p.locator(".st-kanban section").nth(1)).toContainText("Verify onboarding");
  await button("Open").click();
  await shot("tasks");
  await button("Calendar").click();
  await p.locator(".cal-agenda").getByText("Preview release", { exact: true }).waitFor();
  await button("New event").click();
  await label("Event title").fill("Product sync");
  await label("From").fill("13:30");
  await label("Until").fill("14:00");
  await button("Add event").click();
  await p.locator(".cal-agenda").getByText("Product sync", { exact: true }).waitFor();
  await shot("month");
  await p.getByRole("checkbox", { name: "Complete Verify onboarding" }).click();
  await expect(p.getByRole("checkbox", { name: "Complete Verify onboarding" })).toHaveCount(0);
  await restart();
  await p.reload();
  await ready();
  const task = (await get(ep("todos"))).items.find((t) => t.title === "Verify onboarding");
  assert(task.completedAt);
  assert.equal(task.meta.stage, "doing");
  await p.getByRole("link", { name: "Home", exact: true }).click();
  // Agenda hides finished appointments. Today also includes earlier events.
  await p.locator(".cal-panel .cal-views").getByText("Today", { exact: true }).click();
  await p.locator(".cal-panel").getByText("Product sync", { exact: true }).first().waitFor();
  await p.locator(".cal-panel").getByRole("checkbox").first().click();
  await p.getByRole("link", { name: "Tasks", exact: true }).click();
  await button("Done").click();
  await button("Edit Verify onboarding").click();
  await expect(p.getByRole("textbox", { name: "Description", exact: true })).toHaveValue(
    "Verify keyboard flows",
  );
  await expect(label("Subtask 1")).toHaveValue("Check focus");
  await button("Close dialog").click();
  await p.getByRole("checkbox", { name: "Verify onboarding", exact: true }).click();
  await expect(button("Edit Verify onboarding")).toHaveCount(0);
  console.log(
    "Advanced task CRUD, board, bulk edit, local event, deadline, calendar check, Home sync, restart and reopen passed",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
