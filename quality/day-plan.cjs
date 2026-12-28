const { run, assert, expect } = require("./harness.cjs");
const { check } = require("./audit.cjs");
(async () => {
  await run(
    async ({ p, visit, button, label, shot, ready, get, restart }) => {
      await p.addInitScript({ path: require.resolve("axe-core") });
      await visit();
    await p.getByRole("button",{name:/Choose a layout/}).click();
      await p.locator("input[value=developer]").check({ force: true });
      await button("Create dashboard").click();
      await p.waitForURL("**/LOCAL/workspace/home");
      await ready();
      const dialog = p.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await shot("welcome");
      await button("Maybe later").click();
      await button("Plan my day").click();
      await label("Project name").fill("Atlas release");
      await label("Task 1").fill("Check Windows installer");
      await button("Due date for task 1").click();
      const [today, later] = await p.evaluate(() =>
        [0, 4].map((n) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA")),
      );
      await dialog.getByLabel("Due date", { exact: true }).fill(later);
      await button("Add another task").click();
      await label("Task 2").fill("Write launch notes");
      await label("Task 2").press("Enter");
      await label("Task 3").fill("Record demo");
      await button("Plan task 3 today").click();
      for (const [width, height] of [
        [320, 568],
        [390, 844],
        [768, 1024],
        [1440, 940],
      ]) {
        await p.setViewportSize({ width, height });
        await p.waitForTimeout(140);
        await shot("plan-" + width);
        assert(
          await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          "Dialog overflow " + width,
        );
        assert(
          await p.locator("header.atlas-local-header").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          "Header overflow " + width,
        );
      }
      const findings = await check(p);
      assert.deepEqual(
        findings.filter((x) => ["serious", "critical"].includes(x.impact)),
        [],
      );
      await button("Save plan").click();
      const day = p.locator('.tasks-panel [data-view="day"]');
      const tasks = p.locator(".tasks-panel");
      await expect(day).toHaveAttribute("aria-pressed", "true");
      await expect(day).toContainText("My Day 2");
      await expect(tasks.locator('[data-view="today"]')).toContainText("Due today 0");
      const projects = p.locator("[data-widget=projects]");
      await expect(projects).toContainText("Atlas release");
      await shot("home");
      await tasks.getByRole("checkbox", { name: "Check Windows installer" }).click();
      await expect(day).toContainText("My Day 1");
      await expect(dialog).toHaveCount(0);
      await expect(projects).toContainText("33%");
      await expect(p.locator("[data-widget=activity]")).toContainText("Changed completion");
      await shot("progress");
      await button("Plan my day").click();
      await dialog.getByRole("checkbox", { name: /Record demo/ }).check();
      await shot("return");
      await button("Save plan").click();
      await expect(day).toContainText("My Day 2");
      await button("Edit Record demo").click();
      await button("Clear plan").click();
      await tasks.getByRole("button", { name: "Save", exact: true }).click();
      await expect(day).toContainText("My Day 1");
      await day.click();
      await button("Add to-do").click();
      await tasks.getByLabel("Task", { exact: true }).fill("Proofread");
      await button("Add task").click();
      await expect(day).toContainText("My Day 2");
      await restart();
      await p.reload();
      await ready();
      await expect(dialog).toHaveCount(0);
      await day.click();
      await expect(day).toContainText("My Day 2");
      await expect(projects).toContainText("33%");
      const id = (await get("/api/companies"))[0].id;
      const data = await get("/api/workspace/atlas/owner/todos/" + id);
      assert.equal(data.items.length, 4);
      const completed = data.items.find((t) => t.completedAt);
      assert.equal(completed.dueDate, later);
      assert.equal(completed.meta.planned, today);
      await visit("/#tasks");
      await button("My Day").click();
      await expect(button("Edit Proofread")).toBeVisible();
      await expect(button("Edit Write launch notes")).toBeVisible();
      await expect(button("Edit Record demo")).toHaveCount(0);
      console.log(
        "New workspace, manual return, day plan, project progress, planning vs due, activity, restart, Tasks and Home passed",
      );
    },
    { empty: true },
  );
  await run(
    async ({ p, visit, button, label, get, ep }) => {
      await visit();
      await button("Plan my day").click();
      await label("Project name").fill("Launch");
      await label("Task 1").fill("Read brief");
      await button("Save plan").click();
      await p.getByRole("checkbox", { name: /Read brief/ }).click();
      await expect(p.getByText("Read brief", { exact: true })).toHaveCount(0);
      assert((await get(ep("todos"))).items[0].completedAt);
      await button("Done").click();
      await expect(p.locator(".tasks-panel")).toHaveCount(0);
      console.log("Focus layout completion without adding widgets passed");
    },
    { starter: "focus", viewport: { width: 390, height: 844 }, touch: true },
  );
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
