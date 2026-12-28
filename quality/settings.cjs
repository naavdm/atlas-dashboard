const { run, expect, assert } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
run(async ({ p, visit, button, label, shot, post, ep, get, ready, restart }) => {
  const today = await p.evaluate(() => new Date().toLocaleDateString("en-CA"));
  await post(ep("todos"), {
    action: "create",
    title: "Test privacy cover",
    project: "Inbox",
    dueDate: today,
    id: id(),
    requestId: id(),
    expectedRevision: 0,
  });
  await p.clock.install();
  await visit("/#settings");
  await label("Workspace name").fill("Test workspace");
  await button("Rename").click();
  const brand = p.locator(".atlas-local-brand");
  await expect(brand).toContainText("Test workspace");
  await p.getByLabel("Open Atlas on").selectOption("tasks");
  await p.getByLabel("Hide workspace name").check();
  await expect(brand).not.toContainText("Test workspace");
  await p.getByLabel("In-app reminders").check();
  await p.getByLabel("Quiet from").selectOption("0");
  await p.getByLabel("Quiet until").selectOption("0");
  await p.getByLabel("Cover when idle").selectOption("1");
  await p.getByLabel("Workspace refresh").selectOption("manual");
  await p.getByLabel("Higher contrast text").check();
  await expect(button("Notifications")).toBeVisible();
  await button("Notifications").click();
  const modal = p.getByRole("dialog", { name: "Notifications", exact: true });
  await expect(modal).toContainText("Test privacy cover");
  await button("Snooze 1 hour").click();
  await button("Resume").click();
  await button("Dismiss for today").click();
  await expect(modal).not.toContainText("Test privacy cover");
  await button("Restore dismissed").click();
  await expect(modal).toContainText("Test privacy cover");
  await p.keyboard.press("Escape");
  await restart();
  await visit();
  await expect(button("New task")).toBeVisible();
  await button("New task").click();
  await label("Task title").fill("Unfinished draft");
  await p.clock.fastForward(61000);
  await expect(button("Reveal workspace")).toBeVisible();
  await p.keyboard.press("Escape");
  await expect(button("Reveal workspace")).toBeVisible();
  await button("Reveal workspace").click();
  await expect(label("Task title")).toHaveValue("Unfinished draft");
  await p.keyboard.press("Escape");
  await expect(button("New task")).toBeVisible();
  await expect(brand).not.toContainText("Test workspace");
  await p.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(label("Workspace name")).toHaveValue("Test workspace");
  console.log(
    "Settings, startup, workspace rename, reminders, snooze, dismiss, idle cover and unsaved draft passed",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
