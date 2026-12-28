const { run, expect, assert, save } = require("./harness.cjs");
const { randomUUID: uuid } = require("node:crypto");
const { check } = require("./audit.cjs");

run(
  async ({ p, visit, button, label, post, get, ep, shot, restart, ready }) => {
    await p.addInitScript({ path: require.resolve("axe-core") });
    const nav = (name) => p.getByRole("link", { name, exact: true }).click();
    const checkbox = (name) => p.getByRole("checkbox", { name, exact: true });
    const combo = (name) => p.getByRole("combobox", { name, exact: true });
    const [today, tomorrow, later, past, start, yesterday] = await p.evaluate(() =>
      [0, 1, 7, -53, -145, -1].map((n) => {
        const d = new Date();
        d.setDate(d.getDate() + n);
        return d.toLocaleDateString("en-CA");
      }),
    );
    const audits = {};
    async function capture(name) {
      for (const [width, height] of [
        [320, 568],
        [390, 844],
        [768, 1024],
        [1440, 940],
        [2560, 1440],
      ]) {
        await p.setViewportSize({ width, height });
        await p.evaluate(() => document.fonts.ready);
        if (name === "history") await p.locator(".routine-calendar").scrollIntoViewIfNeeded();
        const overflow = await p.evaluate(() =>
          [
            document.body,
            ...document.querySelectorAll(
              "dialog[open],#main-content,.goal-options,.goal-tasks,.routine-calendar,.st-heat",
            ),
          ]
            .filter((e) => e.scrollWidth > e.clientWidth + 1)
            .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
        );
        assert.deepEqual(overflow, [], name + " at " + width + "px " + JSON.stringify(overflow));
        if (width === 390 || width === 1440) audits[name + "-" + width] = await check(p);
        await shot(name + "-" + width);
      }
      await p.setViewportSize({ width: 1440, height: 940 });
      save("audit.json", audits);
    }
    const metrics = p.locator(".st-metrics");
    const gauge = p.locator("[data-widget=goalGauge]");
    const dialog = p.getByRole("dialog");
    const taskNames = ["Review the new build", "Write release notes"];
    const project = "Orbit";
    const parent = "Launch week";
    const focus = "Deep work";
    const routine = "Walk outside";
    const openGoal = async (name) => {
      await nav("Goals");
      await p.locator(".st-goal").filter({ hasText: name }).click();
    };
    const saveGoal = async (title, source, target) => {
      await label("Goal title").fill(title);
      if ((await combo("How to measure").inputValue()) !== source)
        await combo("How to measure").selectOption(source);
      if (target) await label("Target").fill(String(target));
      await label("Target date").fill(later);
      await button("Save goal").click();
      await expect(dialog).toHaveCount(0);
      await expect(p.getByRole("heading", { name: title, exact: true })).toBeVisible();
    };
    await visit();
    await button("Plan my day").click();
    await button("Plan tomorrow").click();
    await label("Project for new tasks").selectOption("new");
    await label("Project name").fill(project);
    for (const [i, title] of taskNames.entries()) {
      if (i) await button("Add another task").click();
      await label("Task " + (i + 1)).fill(title);
      await label("Estimate for task " + (i + 1) + " in minutes").fill(String(45 - i * 15));
    }
    await button("Find time").click();
    await button("Save plan + 2 blocks").click();
    await button("Done").click();
    const before = await get(ep("todos"));
    assert.equal(before.projects[0].name, project);
    assert(
      before.items.every((t) => !t.dueDate && t.meta.planned === tomorrow && t.meta.block.day === tomorrow),
    );
    await nav("Goals");
    await button("New goal").click();
    await saveGoal(parent, "subgoals");
    await button("Pin to Home").click();
    await button("Place on Home").click();
    await button("Save").click();
    await expect(gauge).toContainText("No reading");
    await openGoal(parent);
    await button("Add subgoal").click();
    await saveGoal("Prepare release", "linked", 2);
    await button("Link tasks").click();
    await label("Find tasks to link").fill("Orbit");
    await checkbox(taskNames[0]).focus();
    await p.keyboard.press("Space");
    await label("Find tasks to link").fill("notes");
    await checkbox(taskNames[1]).check();
    await combo("Show tasks").selectOption("changes");
    await expect(dialog.getByRole("checkbox")).toHaveCount(2);
    await expect(dialog).toContainText("Link 2");
    await capture("links");
    // A second tab changes just one of the proposed tasks in flight.
    let conflict = true;
    const target = before.items.find((t) => t.title === taskNames[0]);
    await p.route("**/todos/*", async (route) => {
      if (
        conflict &&
        route.request().method() === "POST" &&
        route.request().postDataJSON().patch?.toggleGoal
      ) {
        conflict = false;
        await post(ep("todos"), {
          action: "batch",
          expectedRevision: before.revision,
          requestId: uuid(),
          ids: [target.id],
          patch: { priority: "high" },
        });
      }
      await route.continue();
    });
    await button("Save links").click();
    await expect(dialog).toContainText("Saved tasks or goals changed");
    assert((await get(ep("todos"))).items.every((t) => !t.meta.goal));
    await button("Refresh and drop changed selections").click();
    await expect(checkbox(taskNames[1])).toBeChecked();
    await expect(checkbox(taskNames[0])).not.toBeChecked();
    await checkbox(taskNames[0]).check();
    await button("Save links").click();
    await expect(dialog).toHaveCount(0);
    const assigned = await get(ep("todos"));
    const child = (await get(ep("planner"))).goals.find((t) => t.data.source === "linked").data.id;
    assert(assigned.items.every((t) => t.meta.goal === child && !t.dueDate && t.meta.planned === tomorrow));
    assert.deepEqual(
      assigned.items.map((t) => t.meta.block),
      before.items.map((t) => t.meta.block),
    );
    await button("Add task").click();
    await expect(combo("Goal")).toBeVisible();
    await expect(combo("Goal")).toHaveValue(child);
    await button("Close dialog").click();
    await nav("Home");
    await p.locator(".tasks-panel [data-view=open]").click();
    await checkbox(taskNames[0]).click();
    await expect(dialog).toHaveCount(0);
    await expect(gauge).toContainText("50%");
    await p.locator(".tasks-panel [data-view=done]").click();
    await checkbox(taskNames[0]).click();
    await expect(gauge).toContainText("0%");
    await p.locator(".tasks-panel [data-view=open]").click();
    await checkbox(taskNames[0]).click();
    await expect(gauge).toContainText("50%");
    await nav("Routines");
    await button("New routine").click();
    await label("Routine name").fill(routine);
    await label("Start date").fill(start);
    await button("Flexible week").click();
    await combo("Days per week").selectOption("2");
    await button("Save routine").click();
    await button("Place on Home").click();
    await button("Save").click();
    await expect(p.locator("[data-widget=habits]")).toContainText(routine);
    await nav("Routines");
    await button("History and notes for " + routine).click();
    await button("Create linked goal").click();
    await expect(combo("Routine").locator("option:checked")).toHaveText(routine);
    await combo("Parent goal").selectOption({ label: parent });
    await saveGoal("Two walks", "habit", 2);
    await nav("Home");
    await expect(gauge).toContainText("25%");
    await p.locator("[data-widget=habits]").getByRole("checkbox", { name: routine, exact: true }).click();
    await expect(gauge).toContainText("50%");
    await nav("Routines");
    await button("History and notes for " + routine).click();
    await button("Previous 28 days").click();
    const history = p.getByRole("group", { name: routine + " history" });
    await history.getByRole("button", { name: routine + " " + past + " Optional" }).click();
    await button("Completed").click();
    await expect(history.getByRole("button", { name: routine + " " + past + " Done" })).toBeVisible();
    await expect(p.locator(".routine-title")).toContainText("1 of 2 days this week");
    await capture("history");
    await button("Show today’s history").click();
    await expect(label("History through")).toHaveValue(today);
    await label("History through").fill(past);
    await history.getByRole("button", { name: routine + " " + past + " Done" }).click();
    await dialog.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(history.getByRole("button", { name: routine + " " + past + " Skipped" })).toBeVisible();
    await openGoal("Two walks");
    await expect(metrics).toContainText("50%");
    await button("Open routine").click();
    await button("History and notes for " + routine).click();
    await label("History through").fill(past);
    await history.getByRole("button", { name: routine + " " + past + " Skipped" }).click();
    await button("Completed").click();
    await expect(history.getByRole("button", { name: routine + " " + past + " Done" })).toBeVisible();
    await openGoal(parent);
    await expect(metrics).toContainText("75%");
    await button("Add subgoal").click();
    await saveGoal(focus, "linkedTime", 1);
    await button("Track time").click();
    await button("Log time").click();
    await label("Day").fill(yesterday);
    await label("Start time").fill("10:00");
    await label("Minutes").fill("30");
    await combo("Linked routine").selectOption({ label: routine });
    await button("Save entry").click();
    await expect(dialog).toHaveCount(0);
    await nav("Routines");
    await button("History and notes for " + routine).click();
    await expect(p.locator(".routine-range")).toContainText("30m logged");
    await expect(p.locator(".routine-title")).toContainText("1 of 2 days this week");
    await openGoal(parent);
    await expect(metrics).toContainText("67%");
    await expect(p.getByText("30m / 1h", { exact: true })).toBeVisible();
    await capture("summary");
    await nav("Home");
    await expect(gauge).toContainText("67%");
    await shot("home");
    const persisted = await get(ep("planner"));
    assert.equal(persisted.checks.length, 2);
    assert.equal(persisted.time[0].data.goalId, persisted.goals.find((t) => t.data.title === focus).data.id);
    await restart();
    await p.reload();
    await ready();
    await expect(gauge).toContainText("67%");
    await expect(p.locator("[data-widget=habits]").getByRole("checkbox")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    assert.deepEqual(await get(ep("planner")), persisted);
    await p.locator(".tasks-panel [data-view=open]").click();
    await checkbox(taskNames[1]).click();
    await expect(gauge).toContainText("83%");
    await openGoal("Prepare release");
    await expect(metrics).toContainText("Target reached");
    await button("Link tasks").click();
    await checkbox(taskNames[0]).uncheck();
    await expect(dialog).toContainText("Unlink 1");
    await expect(dialog).toContainText("1 / 2 completed");
    await button("Save links").click();
    await expect(metrics).toContainText("50%");
    const after = await get(ep("todos"));
    assert(after.items.every((t) => t.completedAt && t.project === project));
    assert.equal(after.items.find((t) => t.id === target.id).meta.goal, null);
    assert.deepEqual(
      Object.values(audits)
        .flat()
        .filter((v) => ["serious", "critical"].includes(v.impact)),
      [],
    );
    console.log(
      "New project, planned blocks, safe task links, Home check-offs, long habit history, measured time, parent progress, restart and unlinking passed.",
    );
  },
  { starter: "full" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
