const { desktop, desktopSizes } = require("./review-screens.cjs");
const { run, assert, expect } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
const { check } = require("./audit.cjs");

run(async ({ p, visit, button, shot, restart, ready, get, ep, post }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const now = new Date();
  const today = now.toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const task = id();
  const write = async (kind, body) =>
    post(ep(kind), {
      expectedRevision: (await get(ep(kind))).revision,
      requestId: id(),
      ...body,
    });
  await write("todos", {
    action: "create",
    id: task,
    title: "Review schema",
    dueDate: today,
    project: "Orbit",
  });
  const tasks = await get(ep("todos"));
  const row = (title, project, minutes, taskId) =>
    write("planner", {
      change: {
        action: "time",
        data: { id: id(), kind: "manual", at: now.toISOString(), minutes, title, project, taskId },
      },
    });
  await visit();
  const review = p.getByRole("dialog", { name: "Review today", exact: true });
  const editor = p.getByRole("dialog", { name: "Log time", exact: true });
  const open = async () => {
    await button("Plan my day").click();
    await p.getByLabel("Task 1", { exact: true }).fill("Do not submit my plan");
    await button("Review today").click();
  };
  await open();
  await expect(review).toContainText("No time logged");
  await button("Log time").click();
  await editor.getByLabel("Activity").fill("Canceled session");
  await p.keyboard.press("Escape");
  await expect(review).toBeVisible();
  assert.equal((await get(ep("planner"))).time.length, 0);
  await p.keyboard.press("Escape");
  await row("Planning", "Orbit", 60, task);
  await row("Test mobile checkout", "Storefront", 46);
  await row("Inbox cleanup", "", 15);
  await row("Check migrations", "Orbit", 20);
  await visit();
  await open();
  const tracked = review.getByRole("region", { name: "Tracked time" });
  const pick = review.getByRole("checkbox", { name: /Review schema/ });
  await expect(tracked).toContainText("2h 21m tracked");
  await pick.check();
  await button("Log time").click();
  await editor.locator("summary").filter({ hasText: "Link to work" }).click();
  await editor.getByLabel("Linked task").selectOption(task);
  await expect(editor.getByLabel("Activity")).toHaveValue("Review schema");
  await editor.getByLabel("Minutes").fill("25");
  await button("Save entry").click();
  await expect(editor).toHaveCount(0);
  await expect(tracked).toContainText("2h 46m tracked");
  await expect(pick).toBeChecked();
  assert.deepEqual(await get(ep("todos")), tasks);
  await p.keyboard.press("Escape");
  await expect(p.getByLabel("Task 1", { exact: true })).toHaveValue("Do not submit my plan");
  await restart();
  await visit("/#tasks");
  await button("My Day").click();
  await button("Review today").click();
  await expect(tracked).toContainText("2h 46m tracked");
  const project = (name) => tracked.locator("details").filter({ hasText: name });
  await expect(project("Orbit").locator("summary")).toContainText("1h 45m");
  await project("Unassigned").locator("summary").click();
  await expect(tracked.getByText("Inbox cleanup")).toBeVisible();
  await project("Unassigned").locator("summary").click();
  await project("Orbit").locator("summary").press("Enter");
  await expect(project("Orbit")).toContainText("2 entries");
  await expect(project("Orbit")).toContainText("1h 25m");
  await project("Orbit").locator("summary").blur();
  await shot("breakdown");
  assert.deepEqual(await check(p), []);
  for (const [width, height] of desktop
    ? desktopSizes
    : [
        [320, 568],
        [390, 844],
        [768, 1024],
        [1440, 940],
      ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(140);
    assert(
      await review.evaluate((el) =>
        [el, el.querySelector(".dp-body"), el.querySelector(".dr-time")].every(
          (e) => e.scrollWidth <= e.clientWidth + 1,
        ),
      ),
      "Overflow " + width,
    );
    if (desktop && width === 1850) await shot("breakdown-tv");
    if (width === (desktop ? 2515 : 390)) {
      await shot(desktop ? "breakdown-monitor" : "phone");
      assert.deepEqual(await check(p), []);
      await project("Orbit").locator("summary").click();
      await project("Orbit").locator("summary").blur();
      await shot("summary");
    }
  }
  assert.equal((await get(ep("planner"))).time.length, 5);
  await p.keyboard.press("Escape");
  const longName = "X".repeat(48);
  for (const project of ["Studio", "Docs", "CI", "Tools", longName]) await row("Y".repeat(120), project, 18);
  // The added fixtures bypass the UI cache. Navigating to the same hash
  // would leave the existing document and its refresh interval in place.
  assert.equal((await get(ep("planner"))).time.length, 10);
  await p.reload();
  await ready();
  await button("My Day").click();
  await button("Review today").click();
  await expect(project("Unassigned").locator("summary")).toBeVisible();
  await expect(tracked).toContainText("4h 16m tracked");
  await tracked.getByRole("button", { name: /Show more projects/ }).click();
  await p.setViewportSize(desktop ? { width: 1366, height: 768 } : { width: 320, height: 568 });
  await project(longName).locator("summary").click();
  await expect(tracked.getByText("Y".repeat(120))).toHaveCount(5);
  await expect(project(longName).getByRole("listitem")).toBeVisible();
  assert(await tracked.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  assert.equal(await tracked.locator(".dr-time-bar i").count(), 7);
  await button("Log time").click();
  await editor.getByLabel("Activity").fill("Yesterday’s notes");
  await editor
    .getByLabel("Day", { exact: true })
    .fill(new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10));
  await button("Save entry").click();
  await expect(tracked).toContainText("Saved for");
  await expect(tracked).toContainText("4h 16m tracked");
  assert.deepEqual(await get(ep("todos")), tasks);
  console.log(
    "Review time, cancel, manual linked save, independent plan, restart, attribution, keyboard and responsive layouts passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
