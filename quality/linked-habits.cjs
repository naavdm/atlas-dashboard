const { run, expect, assert, save } = require("./harness.cjs");
const { check } = require("./audit.cjs");
run(async ({ p, visit, button, label, shot, get, ep, ready, restart }) => {
  await p.addInitScript({ path: require.resolve("axe-core") });
  const audits = {};
  const scan = async (prefix) => {
    for (const [width, height] of [
      [320, 700],
      [390, 844],
      [768, 980],
      [1440, 970],
    ]) {
      await p.setViewportSize({ width, height });
      const widthOK = await p.evaluate(() =>
        [
          document.body,
          document.querySelector("#main-content"),
          document.querySelector("dialog[open]"),
        ].every((el) => !el || el.clientWidth + 1 >= el.scrollWidth),
      );
      assert(widthOK, "overflow " + prefix + width);
      if (prefix === "week") {
        const heat = p.locator(".st-heat");
        await heat.scrollIntoViewIfNeeded();
        await expect
          .poll(() =>
            heat
              .locator("button")
              .first()
              .evaluate((el) => el.getBoundingClientRect().width),
          )
          .toBeGreaterThanOrEqual(24);
        if (width === 320) await shot("check-targets");
        await p.locator(".routine-title").first().scrollIntoViewIfNeeded();
      }
      audits[prefix + width] = await check(p);
      await shot(prefix + "-" + width);
    }
    save("audit.json", audits);
  };
  const nav = (name) => p.getByRole("link", { name, exact: true }).click();
  const combo = (name) => p.getByRole("combobox", { name, exact: true });
  await visit("/#routines");
  await button("New routine").click();
  await label("Routine name").fill("Walk outdoors");
  await label("Start date").fill("2026-03-01");
  await button("Flexible week").click();
  await combo("Days per week").selectOption("1");
  await button("Save routine").click();
  await button("Check Walk outdoors").click();
  await expect(p.locator(".routine-list")).toContainText("1 of 1 day this week");
  await button("History and notes for Walk outdoors").click();
  await scan("week");
  await button("Create linked goal").click();
  await expect(combo("How to measure")).toHaveValue("habit");
  await label("Goal title").fill("Take four walks");
  await label("Target").fill("4");
  await button("Save goal").click();
  await expect(p.locator(".st-metrics")).toContainText("25%");
  await button("All goals").click();
  await button("New goal").click();
  await label("Goal title").fill("Complete the launch");
  await combo("How to measure").selectOption("subgoals");
  await button("Save goal").click();
  await expect(p.locator(".st-metrics")).toContainText("Add a subgoal");
  await button("Add subgoal").click();
  await label("Goal title").fill("Final review");
  await combo("How to measure").selectOption("linkedTime");
  await label("Target").fill("2");
  await button("Save goal").click();
  await button("Track time").click();
  await button("Log time").click();
  await expect(combo("Linked goal")).toHaveValue(
    (await get(ep("planner"))).goals.find((g) => g.data.title === "Final review").data.id,
  );
  await label("Day").fill("2026-06-02");
  await label("Start time").fill("10:00");
  await label("Minutes").fill("60");
  await button("Save entry").click();
  await p.getByRole("dialog").waitFor({ state: "detached" });
  await nav("Goals");
  await p.locator(".st-goal").filter({ hasText: "Complete the launch" }).click();
  await expect(p.locator(".st-metrics")).toContainText("50%");
  await button("Add subgoal").click();
  await label("Goal title").fill("Test the installer");
  await combo("How to measure").selectOption("linked");
  await label("Target").fill("1");
  await button("Save goal").click();
  await button("Add task").click();
  await label("Task title").fill("Start clean");
  await button("Create task").click();
  await nav("Tasks");
  await p.getByRole("checkbox", { name: "Start clean", exact: true }).click();
  await expect(p.getByRole("checkbox", { name: "Start clean", exact: true })).toHaveCount(0);
  await nav("Goals");
  await p.locator(".st-goal").filter({ hasText: "Complete the launch" }).click();
  await expect(p.locator(".st-metrics")).toContainText("75%");
  await restart();
  await p.reload();
  await ready();
  await expect(p.locator(".st-metrics")).toContainText("75%");
  await scan("subgoals");
  await button("Edit goal").click();
  await expect(combo("Parent goal").locator("option")).toHaveCount(2);
  assert.deepEqual(
    Object.values(audits)
      .flat()
      .filter((x) => ["serious", "critical"].includes(x.impact)),
    [],
  );
  console.log(
    "Flexible target, linked checks, two nested units, timer and task updates, restart and cycle protection passed.",
  );
});
