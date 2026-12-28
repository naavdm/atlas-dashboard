const { desktopSizes } = require("./review-screens.cjs");
const { run, assert, expect } = require("./harness.cjs");
const { randomUUID: id } = require("node:crypto");
const { check } = require("./audit.cjs");

run(async ({ p, visit, button, shot, restart, get, ep, post }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const now = new Date();
  const day = now.toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const write = async (kind, body) =>
    post(ep(kind), { expectedRevision: (await get(ep(kind))).revision, requestId: id(), ...body });
  const create = async (title, minutes, project, planned = day) => {
    const key = id();
    await write("todos", {
      action: "create",
      id: key,
      title,
      meta: { minutes, planned },
      dueDate: null,
      project,
    });
    return key;
  };
  const log = async (title, minutes, taskId, project = "") => {
    await write("planner", {
      change: {
        action: "time",
        data: { id: id(), title, minutes, project, taskId, kind: "manual", at: now.toISOString() },
      },
    });
  };
  const first = await create("Review pull requests", 45, "Orbit");
  const second = await create("Polish the launch page", 60, "Website");
  const third = await create("Write release notes", 30, "Orbit");
  const other = await create("Team sync", 0, "Orbit");
  const support = await create("Support request", 45, "", null);
  const review = p.getByRole("dialog", { name: "Review today", exact: true });
  const comparison = review.locator(".dr-comparison");
  const summary = comparison.locator(":scope > summary");
  const open = async () => {
    await visit();
    await button("Plan my day").click();
    await button("Review today").click();
  };
  await open();
  await expect(summary).toContainText("2h 15m planned · 0 min on estimated tasks");
  await log("Review", 65, first, "Orbit");
  await log("Launch", 50, second, "Website");
  await log("Notes", 20, third, "Orbit");
  await log("Sync", 15, other, "Orbit");
  await log("Support", 25, support);
  await log("Follow up", 10);
  await write("todos", { action: "complete", id: third, done: true });
  const original = await get(ep("todos"));
  await open();
  await expect(summary).toContainText("2h 15m planned · 2h 15m on estimated tasks");
  await expect(summary).toContainText("1 task over");
  await expect(review).toContainText("3h 5m tracked");
  await summary.press("Enter");
  const rows = comparison.getByRole("listitem");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("20 min over");
  await expect(rows.nth(1)).toContainText("10 min left");
  await expect(rows.nth(2)).toContainText("10 min under");
  for (const [label, value] of [
    ["Outside My Day", "25 min"],
    ["No linked task", "10 min"],
  ]) {
    await expect(comparison.locator(".dp-between").filter({ hasText: label })).toContainText(value);
  }
  const missing = comparison.locator(".dr-missing summary");
  await expect(missing).toContainText("15 min");
  await missing.press("Enter");
  await expect(comparison.getByText("Team sync", { exact: true })).toBeVisible();
  await missing.press("Enter");
  await missing.blur();
  await summary.blur();
  for (const [width, height] of desktopSizes) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(150);
    const rect = await review.boundingBox();
    assert(rect && rect.y >= -1 && rect.y + rect.height <= height + 1);
    assert(
      await review.evaluate((el) =>
        [el, ...el.querySelectorAll(".dp-body,.dr-comparison,.dr-breakdown,.dr-breakdown li")].every(
          (node) => node.scrollWidth <= node.clientWidth + 1,
        ),
      ),
      "overflow at " + width,
    );
    if (width === 1850 || width === 2515) {
      await shot(width === 1850 ? "tv" : "monitor");
      assert.deepEqual(await check(p), []);
    }
  }
  await summary.click();
  await summary.blur();
  await shot("summary");
  await button("Log time").click();
  const edit = p.getByRole("dialog", { name: "Log time", exact: true });
  await edit.locator("summary").filter({ hasText: "Link to work" }).click();
  await edit.getByLabel("Linked task").selectOption(second);
  await edit.getByLabel("Minutes").fill("15");
  await button("Save entry").click();
  await expect(summary).toContainText("2h 30m on estimated tasks");
  await expect(summary).toContainText("2 tasks over");
  await restart();
  await open();
  await expect(summary).toContainText("2h 30m on estimated tasks");
  await summary.click();
  await expect(rows.nth(1)).toContainText("5 min over");
  assert.deepEqual(await get(ep("todos")), original);
  await p.keyboard.press("Escape");
  await p.keyboard.press("Escape");
  await p.getByRole("link", { name: "Settings", exact: true }).click();
  await p.getByLabel("Text size").selectOption("large");
  await p.reload();
  await expect(p.getByLabel("Text size")).toHaveValue("large");
  await p.setViewportSize({ width: 1850, height: 896 });
  await open();
  await summary.click();
  await summary.blur();
  await expect(rows.nth(1)).toContainText("5 min over");
  await shot("tv-large");
  assert.deepEqual(await check(p), []);
  for (let n = 0; n < 4; n++) await create("Z".repeat(155) + n, 10080, "W".repeat(48));
  await open();
  await summary.click();
  await comparison.getByRole("button", { name: /More estimates/ }).click();
  await expect(rows).toHaveCount(7);
  await expect(rows.last()).toContainText("No time logged");
  assert(await comparison.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  console.log(
    "Plan comparison, exact credits, disclosure, task links, desktop layouts, accessibility, restart and large lists passed.",
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
