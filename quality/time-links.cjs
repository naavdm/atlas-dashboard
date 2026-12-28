const { desktop, desktopSizes } = require("./review-screens.cjs");
const { run, assert, expect } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
const { check } = require("./audit.cjs");

run(async ({ p, visit, button, shot, post, get, ep, restart, ready }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const now = new Date();
  const day = now.toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const taskId = id(),
    free = id();
  async function write(kind, body) {
    return post(ep(kind), { expectedRevision: (await get(ep(kind))).revision, requestId: id(), ...body });
  }
  for (const [key, title, project] of [
    [taskId, "Review the build", "Orbit"],
    [free, "Read notes", ""],
  ])
    await write("todos", { action: "create", id: key, title, project, dueDate: day, meta: { minutes: key === taskId ? 60 : 0 } });
  const tasks = await get(ep("todos"));
  const time = async (title, minutes, project = "", kind = "manual") => {
    await write("planner", {
      change: { action: "time", data: { id: id(), title, minutes, project, kind, at: now.toISOString() } },
    });
  };
  await time("Build dashboard", 70, "Studio");
  await time("Planning", 15);
  await time("Planning", 25, "", "focus");
  await time("Review changes", 40);
  const original = await get(ep("planner"));
  const dialog = (name) => p.getByRole("dialog", { name, exact: true });
  const review = dialog("Review today"),
    modal = dialog("Assign time");
  const area = review.getByRole("region", { name: "Tracked time" });
  const unassigned = area.locator(".dr-unassigned");
  const expand = () => unassigned.locator("summary").click();
  const pick = (name) => unassigned.getByRole("checkbox", { name });
  const assign = () => unassigned.getByRole("button", { name: /^Assign/ }).click();
  const submit = () => modal.getByRole("button", { name: /^Assign/ }).click();
  const task = modal.getByRole("combobox", { name: /Task/ });
  const myDay = () =>
    desktop
      ? button("My Day").click()
      : p.getByRole("combobox", { name: "Task view", exact: true }).selectOption("day");
  const widths = async (el) => {
    for (const [width, height] of desktop
      ? desktopSizes
      : [
          [320, 568],
          [768, 1024],
          [1440, 940],
          [390, 844],
        ]) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(100);
      if (desktop) {
        const bounds = await el.boundingBox();
        assert(bounds && bounds.y >= -1 && bounds.y + bounds.height <= height + 1, "Dialog clipped " + width);
        if (width === 1850) await shot(el === review ? "selection-tv" : "confirm-tv");
      }
      assert(
        await el.evaluate((node) =>
          [node, ...node.querySelectorAll(".dp-body,.dr-select,.dr-destination")].every(
            (e) => e.scrollWidth <= e.clientWidth + 1,
          ),
        ),
        "overflow " + width,
      );
    }
  };
  await visit();
  await button("Plan my day").click();
  await button("Review today").click();
  await expect(area).toContainText("2h 30m tracked");
  const carry = review.getByRole("checkbox", { name: /Review the build/ });
  await carry.check();
  await expand();
  await expect(pick(/Planning/)).toHaveCount(2);
  await pick(/Planning.*Focus timer/).check();
  await assign();
  await expect(modal).toContainText("25 min today");
  await p.keyboard.press("Escape");
  assert.deepEqual(await get(ep("planner")), original);
  await pick(/Review changes/).check();
  await expect(unassigned).toContainText("1h 5m");
  await shot("selection");
  assert.deepEqual(await check(p), []);
  await widths(review);
  await shot(desktop ? "selection-monitor" : "selection-phone");
  await assign();
  await task.selectOption(taskId);
  await expect(modal).toContainText("Also counted toward Orbit");
  await widths(modal);
  await shot(desktop ? "confirm-monitor" : "confirm-phone");
  assert.deepEqual(await check(p), []);
  await submit();
  await expect(modal).toHaveCount(0);
  await expect(area).toContainText("Assigned to Review the build");
  const plan = review.locator(".dr-comparison > summary");
  await expect(plan).toContainText("1h planned · 1h 5m on estimated tasks");
  await expect(plan).toContainText("1 task over");
  await expect(carry).toBeChecked();
  await expect(area).toContainText("2h 30m tracked");
  await expect(unassigned.locator("summary")).toContainText("15 min");
  await expect(area.locator(".dr-time-bar i")).toHaveCount(3);
  assert.deepEqual(await get(ep("todos")), tasks);
  await shot("assigned");
  await area.getByRole("button", { name: "Undo" }).click();
  await expect(area).toContainText("Time returned");
  await expect(plan).toContainText("1h planned · 0 min on estimated tasks");
  await expect(plan).not.toContainText("task over");
  const snapshot = async () => (await get(ep("planner"))).time.map((r) => r.data);
  assert.deepEqual(
    await snapshot(),
    original.time.map((r) => r.data),
  );
  await expand();
  await pick(/Review changes/).check();
  await assign();
  await task.selectOption(free);
  await submit();
  await expect(area.locator("summary").filter({ hasText: "Task only" })).toContainText("40 min");
  await expand();
  await unassigned.getByRole("button", { name: "Select all" }).click();
  await assign();
  await modal.getByRole("combobox", { name: "Project", exact: true }).selectOption("Orbit");
  const calls = [];
  await p.route("**/planner/*", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    calls.push(route.request().postDataJSON());
    if (calls.length === 1) {
      assert.equal((await route.fetch()).status(), 200);
      return route.abort();
    }
    await route.continue();
  });
  await submit();
  await button("Retry original save").click();
  await expect(area).toContainText("Assigned to Orbit");
  assert.deepEqual(calls[0], calls[1]);
  await expect(unassigned).toHaveCount(0);
  const final = await snapshot();
  assert.equal(final.filter((e) => e.project === "Orbit").length, 2);
  assert.equal(final.filter((e) => e.taskId === free).length, 1);
  assert.deepEqual(await get(ep("todos")), tasks);
  await restart();
  await visit("/#tasks");
  await myDay();
  await button("Review today").click();
  await expect(area).toContainText("2h 30m tracked");
  await expect(unassigned).toHaveCount(0);
  assert.deepEqual(await snapshot(), final);
  // A small assignment stays identifiable even on a day with many larger projects.
  const destination = "Tiny workload";
  await write("todos", {
    action: "create",
    title: "Fix typo",
    id: id(),
    project: destination,
    dueDate: null,
  });
  for (const name of ["Audit", "Editor", "Data", "Docs"]) await time("Prepare", 25, name);
  await time("Small change", 2);
  await p.reload();
  await ready();
  await myDay();
  await button("Review today").click();
  await expand();
  await pick(/Small change/).check();
  await assign();
  await modal.getByRole("combobox", { name: "Project", exact: true }).selectOption(destination);
  await submit();
  await expect(area.locator("summary").filter({ hasText: destination })).toContainText("2 min");
  await expect(area).toContainText("4h 12m tracked");
  await area.getByRole("button", { name: "Undo" }).click();
  await expect(unassigned.locator("summary")).toContainText("2 min");
  await expect(area).toContainText("4h 12m tracked");
  // The same review stays open through undo, logging and reassignment.
  await area.getByRole("button", { name: "Log time" }).click();
  const log = dialog("Log time");
  await log.getByLabel("Activity").fill("Follow-up");
  await log.getByLabel("Minutes").fill("10");
  await log.getByRole("button", { name: "Save entry" }).click();
  await expect(area.getByRole("status")).toHaveCount(1);
  await expect(area.getByRole("status")).toContainText("10 min counted today");
  await expand();
  await pick(/Follow-up/).check();
  await assign();
  await modal.getByRole("combobox", { name: "Project", exact: true }).selectOption(destination);
  await submit();
  await expect(area).toContainText("Assigned to " + destination);
  await expect(area.getByRole("status")).toHaveCount(1);
  await expect(area).toContainText("4h 22m tracked");
  console.log(
    "Per-entry selection, task, project, undo, task-only, batch retry, draft, charts, accessibility, restart and four viewports passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
