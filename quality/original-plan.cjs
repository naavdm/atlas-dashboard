const { run, assert, expect, save } = require("./harness.cjs");
const { desktopSizes } = require("./review-screens.cjs");
const { randomUUID: id } = require("node:crypto");
const { check } = require("./audit.cjs");

run(async ({ p, visit, button, shot, restart, get, ep, post }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const now = new Date();
  const day = now.toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" });
  const tomorrow = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
  const write = async (kind, body) =>
    post(ep(kind), { expectedRevision: (await get(ep(kind))).revision, requestId: id(), ...body });
  const task = async (title, minutes, planned = day, project = "Orbit") => {
    const row = { title, project, id: id(), dueDate: null, meta: { minutes, planned } };
    await write("todos", { action: "create", ...row });
    return row;
  };
  const build = await task("Review pull requests", 45);
  const notes = await task("Write release notes", 30);
  const design = await task("Polish the launch page", 60, day, "Website");
  await task("Review accessibility report", 25, null);
  await task("Plan next sprint", 30, null);
  const modal = (name) => p.getByRole("dialog", { name, exact: true });
  const plan = modal("Plan my day"),
    review = modal("Review today");
  const sizes = {};
  async function measure(el, key, min) {
    await expect(el).toBeVisible();
    await p.evaluate(() => document.fonts.ready);
    const result = await el.evaluate((e) => {
      const r = e.getBoundingClientRect();
      return {
        width: Math.round(r.width),
        height: Math.round(r.height),
        fits:
          r.top >= -1 &&
          r.bottom <= innerHeight + 1 &&
          [e, ...e.querySelectorAll(".dp-body,.dp-columns,.dp-columns > div,.dr-breakdown,.dp-entry")].every(
            (n) => n.scrollWidth <= n.clientWidth + 1,
          ),
      };
    });
    sizes[key] = result;
    save("widths.json", sizes);
    assert(result.fits && result.width >= min, key + " " + JSON.stringify(result));
  }
  await p.setViewportSize({ width: 2515, height: 1283 });
  await visit();
  await button("Plan my day").click();
  await measure(plan, "planner", 1100);
  await plan.locator("summary").filter({ hasText: "Already in My Day" }).click();
  await shot("planner");
  await button("Save plan").click();
  await expect(plan).toHaveCount(0);
  const first = (await get(ep("todos"))).originalDays;
  assert.equal(first[0].tasks.length, 3);
  await write("todos", { ...build, action: "edit", meta: { planned: day, minutes: 75 } });
  await write("todos", { ...notes, action: "edit", meta: { planned: tomorrow, minutes: 30 } });
  const added = await task("Investigate sync failure", 20);
  for (const [row, minutes] of [
    [build, 65],
    [design, 50],
    [added, 15],
  ]) {
    await write("planner", {
      change: {
        action: "time",
        data: {
          id: id(),
          title: row.title,
          minutes,
          taskId: row.id,
          project: row.project,
          at: now.toISOString(),
          kind: "manual",
        },
      },
    });
  }
  await write("todos", { action: "complete", id: design.id, done: true });
  await restart();
  await visit();
  await button("Plan my day").click();
  await expect(button("Save plan")).toBeDisabled();
  await button("Review today").click();
  const summary = review.locator(".dr-comparison > summary");
  await expect(button("Original plan")).toHaveAttribute("aria-pressed", "true");
  await expect(summary).toContainText("2h 15m planned · 1h 55m on estimated tasks");
  await expect(review.locator(".dr-original-meter")).toContainText("1 of 3");
  const changes = review.getByRole("region", { name: "Original plan changes" });
  await expect(changes).toContainText("Postponed");
  await expect(changes).toContainText("Added");
  await expect(changes).toContainText("45 min → 1h 15m");
  for (const [width, height] of desktopSizes) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(140);
    await measure(review, "review-" + width, 980);
    assert(
      await review.evaluate(
        (el) =>
          el.querySelector(".dr-today").getBoundingClientRect().right <=
          el.querySelector(".dr-next").getBoundingClientRect().left,
      ),
    );
    if (width === 1850 || width === 2515) {
      await shot(width === 1850 ? "tv" : "monitor");
      assert.deepEqual(await check(p), []);
    }
  }
  await button("Current plan").press("Enter");
  await expect(summary).toContainText("2h 35m planned · 2h 10m on estimated tasks");
  await button("Original plan").click();
  await expect(summary).toContainText("2h 15m planned");
  await button("Log time").click();
  await measure(modal("Log time"), "log", 750);
  await p.keyboard.press("Escape");
  await p.keyboard.press("Escape");
  await plan.getByLabel("Task 1", { exact: true }).fill("Do not save");
  await button("Cancel").click();
  await measure(modal("Discard this plan?"), "discard", 400);
  assert(sizes.discard.width <= 550);
  await button("Discard plan").click();
  assert.deepEqual((await get(ep("todos"))).originalDays, first);
  await visit("/#tasks");
  await button("New task").click();
  await measure(p.locator("dialog[open]").last(), "new-task", 900);
  await shot("task");
  console.log(
    "Original estimate, changes, current plan, restart, keyboard, accessibility and desktop sizes passed",
    JSON.stringify(sizes),
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
