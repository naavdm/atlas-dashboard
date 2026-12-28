const { run, expect, assert } = require("./harness.cjs");
const { populate } = require("./populated.cjs");

run(
  async (ctx) => {
    const { p, button, ep, visit, shot } = ctx;
    await populate(ctx);
    const stage = p.locator(".tw-stage");
    const motion = (on) => expect(stage).toHaveAttribute("data-motion", String(on));
    const notice = p.locator('.task-feedback[role="status"]');
    const task = p.locator('.tasks-panel [role="checkbox"]').first();
    await motion(true);
    const name = await task.getAttribute("aria-label");
    // A failed save must leave the row in place without reporting success.
    await p.route("**" + ep("todos"), async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({ status: 409, json: { error: "Test conflict" } });
      } else await route.continue();
    });
    await task.click();
    await p.locator(".tasks-panel [role=alert]").first().waitFor();
    await expect(notice).toBeEmpty();
    await expect(task).toHaveAttribute("aria-checked", "false");
    await p.unroute("**" + ep("todos"));
    await task.click();
    await expect(notice).toHaveText(/Completed/);
    await shot("home-complete");
    await visit("/#tasks");
    await button("Done").click();
    await p.getByRole("checkbox", { name, exact: true }).click();
    await expect(notice).toHaveText(/Reopened/);
    await expect(notice).toBeEmpty();
    await button("Open").click();
    const row = p.locator(".st-task-content").first();
    const chevron = row.locator(".st-chevron");
    await row.hover();
    await expect(chevron).toHaveCSS("transform", /matrix\(1, 0, 0, 1, 2, 0\)/);
    await shot("task-hover");
    const active = () =>
      p.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
    await expect.poll(active).toBe(0);
    await button("New task").hover();
    await p.mouse.down();
    await expect(button("New task")).toHaveCSS("scale", "none");
    await expect(button("New task")).toHaveCSS("transform", /matrix\(0.97,/);
    await p.mouse.up();
    await p.getByRole("dialog").first().waitFor();
    await p.keyboard.press("Escape");
    await p.emulateMedia({ reducedMotion: "reduce" });
    await row.hover();
    await expect(chevron).toHaveCSS("transform", "none");
    await visit("/#home");
    await motion(false);
    await p.emulateMedia({ reducedMotion: "no-preference" });
    await motion(true);

    // Advance the one-shot inactivity deadline, including an intervening input.
    await p.clock.install();
    await visit("/#tasks");
    await visit("/#home");
    await motion(true);
    await p.clock.fastForward(40000);
    await p.mouse.move(31, 35);
    await p.clock.fastForward(30000);
    await motion(true);
    await p.clock.fastForward(31000);
    await motion(false);
    await p.keyboard.press("Shift");
    await motion(true);
    await button("Pause motion").click();
    await p.mouse.move(33, 34);
    await motion(false);
    await button("Play motion").click();
    await motion(true);
    await visit("/#settings/resources");
    const rest = p.getByRole("checkbox", { name: /Rest the Digital Twin/ });
    await expect(rest).toBeChecked();
    await rest.uncheck();
    await visit("/#home");
    await motion(true);
    await p.clock.fastForward(61000);
    await motion(true);
    await visit("/#settings/resources");
    await expect(rest).not.toBeChecked();
    await p.getByLabel("Performance mode").selectOption("still");
    await visit("/#tasks");
    await row.hover();
    await expect(chevron).toHaveCSS("transform", "none");
    assert(await p.evaluate(() => document.getAnimations().every((a) => a.effect.getTiming().duration < 1)));
    await expect.poll(active).toBe(0);
    console.log("Save feedback, hover, press, reduced motion, idle rest, wake and opt-out passed");
  },
  { starter: "developer", motion: "no-preference" },
).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
